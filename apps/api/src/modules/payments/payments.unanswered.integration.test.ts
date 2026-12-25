// SPDX-License-Identifier: AGPL-3.0-only
// Calls to a payment provider that get no answer (FIN-001, ADR 0064
// "Unanswered calls"), by fault injection: the Swish plugin against a small
// Swish that can take a request and lose the answer, answer late, be
// unreachable, or answer 429 and 5xx. Whatever happens, a payment and a
// refund end only by a certain answer, under their first ID, and are booked
// once with the right vouchers.

import type { TenantContext } from "@laganda/db";
import type { PluginHttpResponse } from "@laganda/plugin-api";
import { PAYMENT_ATTENTION_MINUTES, type PaymentRequest, uuidv7, z } from "@laganda/shared";
import { beforeEach, describe, expect, it } from "vitest";

import { bundledPlugins } from "../../plugins.ts";
import { useConcurrencyTest } from "../../testing/concurrency.ts";
import { moneyClub } from "../../testing/money.ts";
import {
  type HostHttpRequest,
  PluginRegistry,
  PluginsService,
  RequestNotSentError,
} from "../plugins/index.ts";
import { PaymentsService } from "./index.ts";

const c = useConcurrencyTest();
const MINUTE = 60_000;
const SWISH = "se.swish.handel";
const TIMEOUT_MS = 400;

/** What happens to a request: `lost` and `late` are processed first, `unsent` never leaves. */
type Fault = "lost" | "late" | "dropped" | "unsent" | "garbled" | number;

interface Instruction {
  status: string;
  amount: number;
  errorCode?: string;
  reference: string;
  callbackUrl: string;
}

/** Swish as its API is published: PUT creates once, GET reads, PATCH cancels what is not paid. */
class FakeSwish {
  payments = new Map<string, Instruction>();
  refunds = new Map<string, Instruction>();
  calls: string[] = [];
  /** Faults for the next requests of a method, in order; then `always`. */
  faults: Partial<Record<string, Fault[]>> = {};
  always: Fault | null = null;

  send = async (url: string, init: HostHttpRequest): Promise<PluginHttpResponse> => {
    const method = init.method ?? "GET";
    const fault = this.faults[method]?.shift() ?? this.always;
    if (fault === "unsent") throw new RequestNotSentError("not connected");
    this.calls.push(method);
    if (fault === "dropped") throw new Error("socket hang up");
    if (typeof fault === "number") return { status: fault, headers: {}, body: "" };
    const answer = this.answer(method, new URL(url).pathname, init.body);
    if (fault === "lost") throw new Error("socket hang up");
    if (fault === "garbled") return { status: 200, headers: {}, body: "<html>Bad gateway</html>" };
    if (fault === "late") await new Promise((r) => setTimeout(r, TIMEOUT_MS * 2));
    return answer;
  };

  private answer(method: string, path: string, raw?: string): PluginHttpResponse {
    const json = (status: number, body: unknown) => ({
      status,
      headers: {},
      body: body === "" ? "" : JSON.stringify(body),
    });
    const id = path.split("/").pop()!;
    const rows = path.includes("/refunds/") ? this.refunds : this.payments;
    const body = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const row = rows.get(id);
    if (method === "PUT") {
      if (row) return json(422, [{ errorCode: "RP09" }]);
      rows.set(id, {
        status: "CREATED",
        amount: Number(body.amount),
        reference: `R${id.slice(1)}`,
        callbackUrl: body.callbackUrl!,
      });
      return json(201, "");
    }
    if (!row) return json(404, "");
    if (method === "PATCH") {
      if (row.status !== "CREATED") return json(422, [{ errorCode: "RP07" }]);
      row.status = "CANCELLED";
    }
    return json(200, {
      id,
      status: row.status,
      amount: row.amount,
      errorCode: row.errorCode ?? null,
      paymentReference: row.status === "PAID" ? row.reference : null,
    });
  }
}

async function setup() {
  const club = await moneyClub(c, { books: "cash" });
  const swish = new FakeSwish();
  const clock = { offset: 0 };
  const now = () => new Date(Date.now() + clock.offset);
  const registry = new PluginRegistry(bundledPlugins(false));
  const plugins = new PluginsService(c.t.db, {
    registry,
    clubs: c.s.clubs,
    encryption: c.s.encryption,
    send: (url, init) => swish.send(url, init),
    timeoutMs: TIMEOUT_MS,
  });
  const payments = new PaymentsService(
    c.t.db,
    {
      plugins,
      registry,
      accounting: c.s.accounting,
      publicApiUrl: "https://api.laganda.localhost",
    },
    now,
  );
  const as = (personId: string): TenantContext => ({
    actorKind: "person",
    personId,
    clubId: club.club.id,
    requestId: "unanswered",
  });
  const configure = (over: { enabled?: boolean; environment?: string } = {}) =>
    plugins.putClubPlugin(as(club.club.manager.id), SWISH, {
      enabled: over.enabled ?? true,
      config: { payeeAlias: "1231181189", environment: over.environment ?? "test" },
      secrets: { certificate: "cert", privateKey: "key" },
    });
  await configure();
  const request = async () => {
    const id = uuidv7();
    await c.t.db.withTenant(as(club.treasurer.id), (tx) =>
      // Without its module's handler, payments books it itself (event fees).
      payments.openRequestsInTx(tx, "duty_buyout", [
        {
          id,
          clubId: club.club.id,
          resourceId: uuidv7(),
          personId: club.child.id,
          payerPersonId: club.parent.id,
          amountMinor: 15_000,
          currency: "SEK",
          description: "Höstcupen",
          dueAt: null,
        },
      ]),
    );
    return id;
  };
  const payer = as(club.parent.id);
  const treasurer = as(club.treasurer.id);
  const requestId = await request();
  const start = (id = requestId) =>
    payments.start(payer, id, { method: "swish", payerPhone: "0701234567" });
  const only = <T>(rows: Map<string, T>) => {
    expect(rows.size).toBe(1);
    return [...rows.values()][0]!;
  };
  /** The attempts, receipts and vouchers as stored. */
  const stored = async () => {
    const { rows } = await c.t.query<{
      status: string;
      error_code: string | null;
      receipt_number: number | null;
      told: boolean;
      next: boolean;
    }>(
      "admin",
      `SELECT status, error_code, receipt_number, attention_at IS NOT NULL AS told,
              next_check_at IS NOT NULL AS next
         FROM payments WHERE club_id = $1 ORDER BY id`,
      [club.club.id],
    );
    return rows;
  };
  const refunds = async () => {
    const { rows } = await c.t.query<{ status: string; error_code: string | null }>(
      "admin",
      "SELECT status, error_code FROM payment_refunds WHERE club_id = $1 ORDER BY id",
      [club.club.id],
    );
    return rows;
  };
  /** The vouchers' bank lines by source: money in is positive. */
  const booked = async () => {
    const { rows } = await c.t.query<{ source: string; amount: number }>(
      "admin",
      `SELECT v.source, l.amount_minor::int AS amount
         FROM accounting_vouchers v JOIN accounting_voucher_lines l ON l.voucher_id = v.id
        WHERE v.club_id = $1 AND v.source IN ('payment', 'payment_refund') AND l.position = 1
        ORDER BY v.id`,
      [club.club.id],
    );
    return rows.map((r) => [r.source, r.amount]);
  };
  const callback = (i: Instruction) => payments.callback(i.callbackUrl.split("/").pop()!);
  /** The job after this long. */
  const later = async (minutes: number) => {
    clock.offset += minutes * MINUTE;
    await payments.refreshDue();
  };
  const paid = async () => {
    const view = await start();
    only(swish.payments).status = "PAID";
    await payments.refresh(payer, view.payment!.id);
    return view.payment!.id;
  };
  return {
    club,
    swish,
    payments,
    plugins,
    configure,
    payer,
    treasurer,
    requestId,
    request,
    start,
    only,
    stored,
    refunds,
    booked,
    callback,
    later,
    paid,
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;
let x: Setup;
beforeEach(async () => {
  // The job asks across clubs: not about what earlier tests left.
  for (const table of ["payments", "payment_refunds"]) {
    await c.t.query("admin", `UPDATE ${table} SET next_check_at = NULL`);
  }
  x = await setup();
});

const events = async (clubId: string) => {
  const { rows } = await c.t.query<{ payload: Record<string, string | null> }>(
    "admin",
    `SELECT payload FROM outbox.events
      WHERE type = 'payment.needs_attention' AND payload->>'clubId' = $1`,
    [clubId],
  );
  return rows.map((r) => r.payload);
};

describe("a payment whose start got no answer", () => {
  it.each(["lost", "late", "garbled", 500, 429] as const)(
    "stays pending (%s), blocks a second one, and is booked once when the callback says paid",
    async (fault) => {
      x.swish.faults.PUT = [fault];
      const view = await x.start();
      expect(view.payment).toMatchObject({ status: "pending", errorCode: "payment.no_answer" });
      await expect(x.start()).rejects.toMatchObject({ code: "payment_pending" });
      expect(x.swish.calls).toEqual(["PUT"]);
      if (typeof fault === "number") return;
      const instruction = x.only(x.swish.payments);
      instruction.status = "PAID";
      // Two callbacks, the job and the payer at once.
      await Promise.all([
        x.callback(instruction),
        x.callback(instruction),
        x.payments.refreshForPayer(x.payer, view.payment!.id),
        x.later(1),
      ]);
      expect(await x.stored()).toEqual([
        { status: "paid", error_code: null, receipt_number: 1, told: false, next: false },
      ]);
      expect(await x.booked()).toEqual([["payment", 15_000]]);
    },
  );

  it("ends as declined when the job hears so, and can be paid again", async () => {
    x.swish.faults.PUT = ["lost"];
    await x.start();
    x.only(x.swish.payments).status = "DECLINED";
    await x.later(1);
    expect(await x.stored()).toMatchObject([{ status: "declined", next: false }]);
    expect((await x.start()).payment).toMatchObject({ status: "pending", errorCode: null });
  });

  it("goes on waiting while Swish does, and is cancelled there after ten minutes", async () => {
    x.swish.faults.PUT = ["lost"];
    await x.start();
    await x.later(1);
    expect(await x.stored()).toMatchObject([{ status: "pending", error_code: null }]);
    await x.later(10);
    expect(x.only(x.swish.payments).status).toBe("CANCELLED");
    expect(await x.stored()).toMatchObject([{ status: "cancelled" }]);
  });

  it("is failed at once when the request never left the server", async () => {
    x.swish.faults.PUT = ["unsent"];
    await expect(x.start()).rejects.toMatchObject({ code: "payment_provider_unavailable" });
    expect(await x.stored()).toMatchObject([
      { status: "error", error_code: "payment.provider_unavailable", next: false },
    ]);
    expect((await x.start()).payment!.status).toBe("pending");
  });

  it("is refused at once when Swish does not accept the certificate", async () => {
    x.swish.faults.PUT = [403];
    expect((await x.start()).payment).toMatchObject({
      status: "error",
      errorCode: "swish.not_authorised",
    });
  });
});

describe("a payment that never reached Swish", () => {
  it("ends once Swish has not known it for ten minutes, not before", async () => {
    x.swish.faults.PUT = ["dropped"];
    await x.start();
    await x.later(5);
    expect(await x.stored()).toMatchObject([{ status: "pending" }]);
    await x.later(6);
    expect(await x.stored()).toMatchObject([
      { status: "error", error_code: "payment.not_received", told: false },
    ]);
    expect((await x.start()).payment!.status).toBe("pending");
    // The first PUT was never sent again: one attempt, one instruction.
    expect(x.swish.calls.filter((m) => m === "PUT")).toHaveLength(2);
    expect(x.swish.payments.size).toBe(1);
  });

  it("does not end when Swish has had it, or when the settings are others", async () => {
    await x.start();
    x.swish.payments.clear();
    await x.later(11);
    expect(await x.stored()).toMatchObject([{ status: "pending" }]);

    const second = await x.request();
    x.swish.faults.PUT = ["dropped"];
    await x.start(second);
    await x.configure({ environment: "production" });
    await x.later(25);
    expect(await x.stored()).toMatchObject([{ status: "pending" }, { status: "pending" }]);
  });

  it("is booked all the same should Swish report it paid later; twice paid goes to the treasurer", async () => {
    x.swish.faults.PUT = ["lost"];
    const view = await x.start();
    const id = [...x.swish.payments.keys()][0]!;
    const instruction = x.only(x.swish.payments);
    x.swish.payments.clear();
    await x.later(11);
    expect(await x.stored()).toMatchObject([{ error_code: "payment.not_received", next: true }]);
    x.swish.payments.set(id, { ...instruction, status: "PAID" });

    const again = await x.start();
    const newest = [...x.swish.payments.values()].at(-1)!;
    newest.status = "PAID";
    await x.payments.refresh(x.payer, again.payment!.id);
    await x.callback(instruction);
    expect(await x.stored()).toMatchObject([
      { status: "error", error_code: "payment.paid_late", told: true, next: false },
      { status: "paid", receipt_number: 1 },
    ]);
    expect(await x.booked()).toEqual([["payment", 15_000]]);
    expect(await events(x.club.club.id)).toMatchObject([{ paymentId: view.payment!.id }]);
    // Looked at: no longer on the treasurer's list.
    await x.payments.settlePayment(x.treasurer, view.payment!.id, { outcome: "not_paid" });
    expect(await x.stored()).toMatchObject([{ status: "error", told: false }, { status: "paid" }]);
    expect(await x.booked()).toHaveLength(1);
  });
});

describe("a call into a plugin", () => {
  it("can send nothing once it has ended, and says whether anything was sent", async () => {
    let refused: unknown;
    const url = "https://mss.cpc.getswish.net/swish-cpcapi/api/v2/paymentrequests/X";
    const slow = await x.plugins.run(
      x.treasurer,
      SWISH,
      async (_plugin, ctx) => {
        await new Promise((r) => setTimeout(r, TIMEOUT_MS * 1.5));
        refused = await ctx.http
          .request(url, { method: "PUT", body: "{}" })
          .catch((e: unknown) => e);
      },
      z.any(),
    );
    expect(slow).toMatchObject({ ok: false, error: "plugin_timeout", sent: false });
    await expect.poll(() => refused).toBeInstanceOf(RequestNotSentError);
    expect(x.swish.calls).toEqual([]);
    x.swish.faults.PUT = ["dropped"];
    const dropped = await x.plugins.run(
      x.treasurer,
      SWISH,
      (_plugin, ctx) => ctx.http.request(url, { method: "PUT", body: "{}" }),
      z.any(),
    );
    expect(dropped).toMatchObject({ ok: false, sent: true });
  });
});

describe("a pending payment while Swish has trouble", () => {
  it.each(["dropped", "garbled", 500, 503, 429, 401] as const)(
    "is not ended by %s, before or after ten minutes",
    async (fault) => {
      const view = await x.start();
      x.swish.always = fault;
      await x.payments.refresh(x.payer, view.payment!.id);
      await x.later(11);
      expect(await x.stored()).toMatchObject([
        { status: "pending", error_code: "payment.no_answer", receipt_number: null },
      ]);
      x.swish.always = null;
      x.only(x.swish.payments).status = "PAID";
      await x.later(5);
      expect(await x.stored()).toMatchObject([{ status: "paid" }]);
      expect(await x.booked()).toEqual([["payment", 15_000]]);
    },
  );

  it("is not ended when cancelling it has no certain answer", async () => {
    await x.start();
    x.swish.faults.PATCH = ["lost"];
    await x.later(11);
    expect(await x.stored()).toMatchObject([{ status: "pending" }]);
    await x.later(3);
    expect(await x.stored()).toMatchObject([{ status: "cancelled" }]);
  });

  it("follows an outcome Swish does not know itself (DS24)", async () => {
    await x.start();
    Object.assign(x.only(x.swish.payments), { status: "ERROR", errorCode: "DS24" });
    await x.later(1);
    expect(await x.stored()).toMatchObject([{ status: "pending", error_code: "swish.ds24" }]);
  });

  it("is followed to its end when the club turns Swish off", async () => {
    await x.start();
    await x.configure({ enabled: false });
    x.only(x.swish.payments).status = "PAID";
    await x.later(1);
    expect(await x.stored()).toMatchObject([{ status: "paid" }]);
  });

  it("is asked about ever more seldom", async () => {
    await x.start();
    x.swish.always = 503;
    const asked = async (minutes: number) => {
      const before = x.swish.calls.length;
      await x.later(minutes);
      return x.swish.calls.length > before;
    };
    expect(await asked(1)).toBe(true);
    expect(await asked(60 * 25)).toBe(true);
    expect(await asked(30)).toBe(false);
    expect(await asked(31)).toBe(true);
  });
});

describe("the treasurer", () => {
  const waiting = async () => {
    x.swish.faults.PUT = ["lost"];
    const view = await x.start();
    x.swish.always = 503;
    return view.payment!.id;
  };

  it("is told once after half an hour, and only then may end the payment", async () => {
    const id = await waiting();
    await expect(
      x.payments.settlePayment(x.treasurer, id, { outcome: "not_paid" }),
    ).rejects.toMatchObject({ code: "payment_answer_expected" });
    await x.later(PAYMENT_ATTENTION_MINUTES + 1);
    await x.later(5);
    expect(await events(x.club.club.id)).toEqual([
      { clubId: x.club.club.id, paymentId: id, refundId: null },
    ]);
    await x.payments.settlePayment(x.treasurer, id, { outcome: "not_paid" });
    expect(await x.stored()).toMatchObject([
      { status: "error", error_code: "payment.settled_unpaid", next: true },
    ]);
    x.swish.always = null;
    expect((await x.start()).payment!.status).toBe("pending");
  });

  it("says it was paid: booked once with a receipt, whatever Swish says after that", async () => {
    const id = await waiting();
    await x.later(PAYMENT_ATTENTION_MINUTES + 1);
    await x.payments.settlePayment(x.treasurer, id, {
      outcome: "paid",
      paymentReference: "ABC123",
    });
    x.swish.always = null;
    const instruction = x.only(x.swish.payments);
    instruction.status = "PAID";
    await x.callback(instruction);
    await x.later(5);
    expect(await x.stored()).toMatchObject([{ status: "paid", receipt_number: 1 }]);
    expect(await x.booked()).toEqual([["payment", 15_000]]);
  });

  it("is overruled by Swish's own answer, before and after", async () => {
    const id = await waiting();
    await x.later(PAYMENT_ATTENTION_MINUTES + 1);
    await x.payments.settlePayment(x.treasurer, id, { outcome: "not_paid" });
    x.swish.always = null;
    x.only(x.swish.payments).status = "PAID";
    await x.later(3);
    expect(await x.stored()).toMatchObject([{ status: "paid", receipt_number: 1 }]);
    expect(await x.booked()).toEqual([["payment", 15_000]]);
  });

  it("is told at once of another amount, which is not booked and blocks a new payment", async () => {
    const view = await x.start();
    Object.assign(x.only(x.swish.payments), { status: "PAID", amount: 100 });
    await x.payments.refresh(x.payer, view.payment!.id);
    expect(await x.stored()).toMatchObject([
      { status: "pending", error_code: "payment.amount_mismatch", told: true },
    ]);
    expect(await events(x.club.club.id)).toHaveLength(1);
    expect(await x.booked()).toEqual([]);
    await expect(x.start()).rejects.toMatchObject({ code: "payment_pending" });
    await x.payments.settlePayment(x.treasurer, view.payment!.id, { outcome: "not_paid" });
    expect(await x.stored()).toMatchObject([{ status: "error", next: false }]);
    expect((await x.start()).payment!.status).toBe("pending");
  });
});

describe("a refund whose call got no answer", () => {
  const give = (paymentId: string, amountMinor = 15_000) =>
    x.payments.refund(x.treasurer, paymentId, { amountMinor, reason: "Injured" });

  it.each(["lost", "late", "garbled"] as const)(
    "stays pending (%s), counts as given back, and is booked once",
    async (fault) => {
      const id = await x.paid();
      x.swish.faults.PUT = [fault];
      const view = await give(id);
      expect(view.refunds).toMatchObject([{ status: "pending", errorCode: "payment.no_answer" }]);
      expect(view.refundedMinor).toBe(15_000);
      await expect(give(id, 100)).rejects.toMatchObject({ code: "refund_too_large" });
      const instruction = x.only(x.swish.refunds);
      x.swish.always = 500;
      await x.later(1);
      expect(await x.refunds()).toMatchObject([{ status: "pending" }]);
      x.swish.always = null;
      instruction.status = "PAID";
      await Promise.all([x.callback(instruction), x.callback(instruction), x.later(3)]);
      expect(await x.refunds()).toEqual([{ status: "refunded", error_code: null }]);
      expect(await x.booked()).toEqual([
        ["payment", 15_000],
        ["payment_refund", 15_000],
      ]);
    },
  );

  it("fails when Swish says so, and may then be tried again", async () => {
    const id = await x.paid();
    x.swish.faults.PUT = ["lost"];
    await give(id);
    Object.assign(x.only(x.swish.refunds), { status: "ERROR", errorCode: "RF07" });
    await x.later(1);
    expect(await x.refunds()).toEqual([{ status: "failed", error_code: "swish.rf07" }]);
    expect((await give(id)).refunds.map((r) => r.status)).toEqual(["failed", "pending"]);
  });

  it("that never reached Swish fails after an hour, not before; unsent at once", async () => {
    const id = await x.paid();
    x.swish.faults.PUT = ["dropped", "unsent"];
    await give(id, 5_000);
    await expect(give(id, 5_000)).rejects.toMatchObject({ code: "payment_provider_unavailable" });
    await x.later(PAYMENT_ATTENTION_MINUTES + 1);
    expect(await x.refunds()).toMatchObject([
      { status: "pending" },
      { status: "failed", error_code: "payment.provider_unavailable" },
    ]);
    await x.later(35);
    expect(await x.refunds()).toMatchObject([
      { status: "failed", error_code: "payment.not_received" },
      { status: "failed" },
    ]);
    expect(await x.booked()).toEqual([["payment", 15_000]]);
  });

  it("is ended by the treasurer when Swish never answers; a late answer is still booked", async () => {
    const id = await x.paid();
    x.swish.faults.PUT = ["lost"];
    const refundId = (await give(id)).refunds[0]!.id;
    x.swish.always = 503;
    const settle = (outcome: "refunded" | "not_refunded") =>
      x.payments.settleRefund(x.treasurer, id, refundId, { outcome });
    await expect(settle("not_refunded")).rejects.toMatchObject({ code: "payment_answer_expected" });
    await x.later(PAYMENT_ATTENTION_MINUTES + 1);
    expect(await events(x.club.club.id)).toEqual([
      { clubId: x.club.club.id, paymentId: id, refundId },
    ]);
    await settle("not_refunded");
    expect(await x.refunds()).toMatchObject([{ status: "failed" }]);
    x.swish.always = null;
    x.only(x.swish.refunds).status = "PAID";
    await x.later(3);
    expect(await x.refunds()).toMatchObject([{ status: "refunded" }]);
    expect(await x.booked()).toHaveLength(2);
  });

  it("given back twice after all is not booked but shown to the treasurer", async () => {
    const id = await x.paid();
    x.swish.faults.PUT = ["lost"];
    const refundId = (await give(id)).refunds[0]!.id;
    const first = x.only(x.swish.refunds);
    x.swish.always = 503;
    await x.later(PAYMENT_ATTENTION_MINUTES + 1);
    await x.payments.settleRefund(x.treasurer, id, refundId, { outcome: "not_refunded" });
    x.swish.always = null;
    await give(id);
    for (const r of x.swish.refunds.values()) r.status = "PAID";
    await x.callback(first);
    await x.later(3);
    expect(await x.refunds()).toEqual([
      { status: "failed", error_code: "payment.paid_late" },
      { status: "refunded", error_code: null },
    ]);
    expect(await x.booked()).toHaveLength(2);
  });
});

describe("over HTTP", () => {
  it("a treasurer with a second factor ends a payment; the payer sees why it waits", async () => {
    const { club } = x;
    const requestId = await x.request();
    const started = await c.api(
      club.parent.id,
      "POST",
      `${club.url}/payment-requests/${requestId}/payments`,
      { body: { method: "fake" } },
    );
    expect(started.statusCode, started.body).toBe(201);
    const id = started.json<PaymentRequest>().payment!.id;
    // The provider has lost it: it had it once, so that is no answer.
    await c.t.query("admin", "DELETE FROM plugin_state WHERE club_id = $1", [club.club.id]);
    const url = `${club.url}/payments/${id}/settle`;
    const settle = (personId: string, mfa: boolean) =>
      c.api(personId, "POST", url, { body: { outcome: "not_paid" }, mfa });
    expect((await settle(club.treasurer.id, false)).statusCode).toBe(403);
    expect((await settle(club.parent.id, true)).statusCode).toBe(403);
    expect((await settle(club.treasurer.id, true)).statusCode).toBe(409);
    await c.t.query("admin", "UPDATE payments SET attention_at = now() WHERE id = $1", [id]);
    const seen = await c.api(club.parent.id, "GET", `${club.url}/payment-requests/${requestId}`);
    expect(seen.json<PaymentRequest>()).toMatchObject({
      canPay: false,
      payment: { status: "pending", errorCode: "payment.no_answer" },
    });
    const settled = await settle(club.treasurer.id, true);
    expect(settled.statusCode, settled.body).toBe(200);
    expect(settled.json()).toMatchObject({ status: "error", needsAttention: false });
  });
});
