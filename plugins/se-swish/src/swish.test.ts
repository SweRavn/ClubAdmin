// SPDX-License-Identifier: AGPL-3.0-only
// Swish Handel against recorded Swish Commerce API answers (src/recorded,
// the shapes of the Merchant Swish Simulator), and the conformance suite
// against a small simulator with the same answers. Checks the requests the
// plugin sends: the instruction ID, the amount, the message, the payer's
// number only when given, the club's certificate for every call, and the
// host of the chosen environment.

import { readFileSync } from "node:fs";

import type { PluginHttpRequest, PluginHttpResponse } from "@laganda/plugin-api";
import { checkConformance, testContext } from "@laganda/plugin-api/testing";
import { describe, expect, it } from "vitest";

import {
  errorKey,
  instructionId,
  seSwish,
  SWISH_HOSTS,
  swishAmount,
  swishMessage,
} from "./index.ts";

interface Recorded {
  request: { method: string; path: string };
  response: { status: number; headers: Record<string, string>; body: unknown };
}
const recorded = (name: string): Recorded =>
  JSON.parse(readFileSync(new URL(`./recorded/${name}.json`, import.meta.url), "utf8")) as Recorded;

const PAYMENT_ID = "0199a000-0000-7000-8000-00000000a1a1";
const REFUND_ID = "0199a000-0000-7000-8000-00000000b1b1";
const CONFIG = { payeeAlias: "1231181189", environment: "test" };
const SECRETS = {
  certificate: "-----BEGIN CERTIFICATE-----",
  privateKey: "-----BEGIN PRIVATE KEY-----",
};
const pay = seSwish.payments!;

interface Sent {
  url: string;
  init: PluginHttpRequest;
}

/** A context whose Swish answers with the recorded exchanges, in order. */
function replay(...names: string[]) {
  const sent: Sent[] = [];
  const queue = names.map(recorded);
  const ctx = testContext({
    config: CONFIG,
    secrets: SECRETS,
    network: seSwish.manifest.network,
    http: (url, init) => {
      sent.push({ url, init });
      const next = queue.shift();
      if (!next) throw new Error(`unexpected call ${init.method ?? "GET"} ${url}`);
      expect(`${init.method ?? "GET"} ${new URL(url).pathname}`).toBe(
        `${next.request.method} ${next.request.path}`,
      );
      const { status, headers, body } = next.response;
      return Promise.resolve({
        status,
        headers,
        body: typeof body === "string" ? body : JSON.stringify(body),
      });
    },
  });
  return { ctx, sent };
}

const input = (over: { payerPhone?: string | null; currency?: string; message?: string } = {}) => ({
  paymentId: PAYMENT_ID,
  amountMinor: 15_000,
  currency: over.currency ?? "SEK",
  message: over.message ?? "Höstcupen",
  callbackUrl: "https://laganda.localhost/api/v1/payments/callbacks/token",
  payerPhone: over.payerPhone ?? null,
});

describe("se.swish.handel against recorded answers", () => {
  it("starts a payment for the app: the token becomes the app switch; the club's certificate is used", async () => {
    const { ctx, sent } = replay("payment-created");
    expect(await pay.start(ctx, input())).toEqual({
      reference: "0199A00000007000800000000000A1A1",
      status: "pending",
      paymentReference: null,
      paidAmountMinor: null,
      errorCode: null,
      appSwitchUrl: "swish://paymentrequest?token=c28a4061470f4af48973bd2a4642b4fa",
    });
    const [put] = sent;
    expect(new URL(put!.url).hostname).toBe(SWISH_HOSTS.test);
    expect(put!.init.clientCertificate).toEqual({
      certSecret: "certificate",
      keySecret: "privateKey",
    });
    const body = JSON.parse(put!.init.body!) as Record<string, unknown>;
    expect(body).toEqual({
      payeePaymentReference: "0199A00000007000800000000000A1A1",
      callbackUrl: "https://laganda.localhost/api/v1/payments/callbacks/token",
      payeeAlias: "1231181189",
      amount: "150.00",
      currency: "SEK",
      message: "Höstcupen",
    });
  });

  it("starts a payment on the web with the payer's number (e-commerce)", async () => {
    const { ctx, sent } = replay("payment-created");
    await pay.start(ctx, input({ payerPhone: "46712345678" }));
    expect(JSON.parse(sent[0]!.init.body!)).toMatchObject({ payerAlias: "46712345678" });
  });

  it("maps Swish's refusal to a text of its own", async () => {
    const { ctx } = replay("payment-invalid");
    expect(await pay.start(ctx, input({ payerPhone: "46700000000" }))).toMatchObject({
      status: "error",
      errorCode: "swish.be18",
    });
  });

  it("reads paid, declined and timed-out payments", async () => {
    const reference = instructionId(PAYMENT_ID);
    const paid = replay("payment-paid");
    expect(await pay.status(paid.ctx, reference)).toMatchObject({
      status: "paid",
      paymentReference: "6D6CD7406ECE4542A80152D909EF9F6B",
      paidAmountMinor: 15_000,
    });
    expect(paid.sent[0]!.init.clientCertificate?.certSecret).toBe("certificate");
    const declined = replay("payment-declined");
    expect(await pay.status(declined.ctx, reference)).toMatchObject({
      status: "declined",
      errorCode: "swish.declined",
    });
    const late = replay("payment-timed-out");
    expect(await pay.status(late.ctx, reference)).toMatchObject({
      status: "error",
      errorCode: "swish.tm01",
    });
  });

  it("cancels a pending payment with a JSON Patch", async () => {
    const { ctx, sent } = replay("payment-cancelled");
    expect(await pay.cancel!(ctx, instructionId(PAYMENT_ID))).toMatchObject({
      status: "cancelled",
      errorCode: "swish.cancelled",
    });
    expect(sent[0]!.init.headers).toEqual({ "content-type": "application/json-patch+json" });
    expect(JSON.parse(sent[0]!.init.body!)).toEqual([
      { op: "replace", path: "/status", value: "cancelled" },
    ]);
  });

  it("refunds through Swish and reads the refund; too much is refused", async () => {
    const refund = {
      refundId: REFUND_ID,
      paymentReference: "6D6CD7406ECE4542A80152D909EF9F6B",
      providerReference: instructionId(PAYMENT_ID),
      amountMinor: 5_000,
      currency: "SEK",
      message: "Återbetalning: skadad",
      callbackUrl: "https://laganda.localhost/api/v1/payments/callbacks/refund",
    };
    const ok = replay("refund-created", "refund-paid");
    expect(await pay.refund(ok.ctx, refund)).toEqual({
      reference: "0199A00000007000800000000000B1B1",
      status: "pending",
      errorCode: null,
    });
    expect(JSON.parse(ok.sent[0]!.init.body!)).toEqual({
      originalPaymentReference: "6D6CD7406ECE4542A80152D909EF9F6B",
      callbackUrl: refund.callbackUrl,
      payerAlias: "1231181189",
      amount: "50.00",
      currency: "SEK",
      message: "Återbetalning: skadad",
    });
    expect(await pay.refundStatus(ok.ctx, "0199A00000007000800000000000B1B1")).toEqual({
      reference: "0199A00000007000800000000000B1B1",
      status: "refunded",
      errorCode: null,
    });
    const tooMuch = replay("refund-too-large");
    expect(await pay.refund(tooMuch.ctx, { ...refund, amountMinor: 50_000 })).toMatchObject({
      status: "failed",
      errorCode: "swish.rf08",
    });
  });

  it("calls nobody for another currency or without the club's settings", async () => {
    const { ctx, sent } = replay();
    expect(await pay.start(ctx, input({ currency: "NOK" }))).toMatchObject({
      status: "error",
      errorCode: "swish.currency",
    });
    const bare = testContext({ network: seSwish.manifest.network });
    expect(await pay.start(bare, input())).toMatchObject({ errorCode: "swish.not_configured" });
    expect(sent).toEqual([]);
  });

  it("throws when a status question has no usable answer (the host asks again)", async () => {
    for (const status of [200, 401, 403, 408, 429, 500, 503]) {
      const ctx = testContext({
        config: CONFIG,
        secrets: SECRETS,
        network: seSwish.manifest.network,
        http: () => Promise.resolve({ status, headers: {}, body: "" }),
      });
      const reference = instructionId(PAYMENT_ID);
      await expect(pay.status(ctx, reference)).rejects.toThrow();
      await expect(pay.cancel!(ctx, reference)).rejects.toThrow();
      await expect(pay.refundStatus(ctx, reference)).rejects.toThrow();
    }
  });

  /** A Swish that gives these answers in turn. */
  const answers = (...given: { status: number; body?: unknown }[]) =>
    testContext({
      config: CONFIG,
      secrets: SECRETS,
      network: seSwish.manifest.network,
      http: () => {
        const { status, body } = given.shift()!;
        return Promise.resolve({ status, headers: {}, body: body ? JSON.stringify(body) : "" });
      },
    });
  const reference = instructionId(PAYMENT_ID);
  const refund = {
    refundId: PAYMENT_ID,
    paymentReference: "P1",
    providerReference: reference,
    amountMinor: 100,
    currency: "SEK",
    message: "x",
    callbackUrl: "https://example.org",
  };

  it("keeps refused, unknown and undecided apart (FIN-001)", async () => {
    expect(pay.reference(PAYMENT_ID)).toBe(reference);
    expect(await pay.status(answers({ status: 404 }), reference)).toMatchObject({
      status: "unknown",
    });
    expect(await pay.refundStatus(answers({ status: 404 }), reference)).toMatchObject({
      status: "unknown",
    });
    const ds24 = { status: 200, body: { status: "ERROR", errorCode: "DS24" } };
    expect(await pay.status(answers(ds24), reference)).toMatchObject({
      status: "pending",
      errorCode: "swish.ds24",
    });
    expect(await pay.refundStatus(answers(ds24), reference)).toMatchObject({ status: "pending" });
    expect(await pay.start(answers({ status: 403 }), input())).toMatchObject({
      status: "error",
      errorCode: "swish.not_authorised",
    });
    for (const status of [429, 500, 504]) {
      await expect(pay.start(answers({ status }), input())).rejects.toThrow();
      await expect(pay.refund(answers({ status }), refund)).rejects.toThrow();
    }
  });

  it("reads the status when the ID was used already: an earlier request arrived (RP09)", async () => {
    const used = { status: 422, body: [{ errorCode: "RP09" }] };
    const paid = { status: "PAID", amount: 150, paymentReference: "P1" };
    expect(await pay.start(answers(used, { status: 200, body: paid }), input())).toMatchObject({
      status: "paid",
      paidAmountMinor: 15_000,
    });
    expect(
      await pay.refund(answers(used, { status: 200, body: { status: "PAID" } }), refund),
    ).toMatchObject({ status: "refunded" });
  });

  it("uses the live host by default", async () => {
    const urls: string[] = [];
    const ctx = testContext({
      config: { payeeAlias: "1231181189" },
      secrets: SECRETS,
      network: seSwish.manifest.network,
      http: (url) => {
        urls.push(url);
        return Promise.resolve({ status: 201, headers: {}, body: "" });
      },
    });
    await pay.start(ctx, input());
    expect(new URL(urls[0]!).hostname).toBe(SWISH_HOSTS.production);
  });
});

describe("helpers", () => {
  it("formats amounts, IDs, messages and error codes as Swish wants them", () => {
    expect(swishAmount(15_000)).toBe("150.00");
    expect(swishAmount(105)).toBe("1.05");
    expect(swishAmount(1)).toBe("0.01");
    expect(instructionId(PAYMENT_ID)).toBe("0199A00000007000800000000000A1A1");
    expect(swishMessage("Cup & läger — P2015 <final>")).toBe("Cup läger P2015 final");
    expect(swishMessage("x".repeat(80))).toHaveLength(50);
    expect(errorKey("RF07")).toBe("swish.rf07");
    expect(errorKey("BANKIDCL")).toBe("swish.bankidcl");
    expect(errorKey("XX99")).toBe("swish.error");
    expect(errorKey(null)).toBe("swish.error");
  });
});

/** A small Swish simulator for the conformance suite (the recorded answers' shapes). */
function simulator() {
  const payments = new Map<string, { amount: number; refunded: number; reference: string }>();
  const refunds = new Map<string, number>();
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    Promise.resolve<PluginHttpResponse>({
      status,
      headers: { "content-type": "application/json", ...headers },
      body: body === "" ? "" : JSON.stringify(body),
    });
  return (url: string, init: PluginHttpRequest): Promise<PluginHttpResponse> => {
    if (!init.clientCertificate) return json(401, "");
    const path = new URL(url).pathname.replace("/swish-cpcapi/api", "");
    const id = path.split("/").pop()!;
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (init.method === "PUT" && path.startsWith("/v2/paymentrequests/")) {
      payments.set(id, { amount: Number(body.amount), refunded: 0, reference: `P${id.slice(1)}` });
      return json(201, "", body.payerAlias ? {} : { paymentrequesttoken: `t${id}` });
    }
    if (path.startsWith("/v1/paymentrequests/")) {
      const p = payments.get(id);
      if (!p) return json(404, "");
      return json(200, { id, status: "PAID", paymentReference: p.reference, amount: p.amount });
    }
    if (init.method === "PUT" && path.startsWith("/v2/refunds/")) {
      const original = [...payments.values()].find(
        (p) => p.reference === body.originalPaymentReference,
      );
      const amount = Number(body.amount);
      if (!original) return json(422, [{ errorCode: "RF02" }]);
      if (original.refunded + amount > original.amount) return json(422, [{ errorCode: "RF08" }]);
      original.refunded += amount;
      refunds.set(id, amount);
      return json(201, "");
    }
    if (path.startsWith("/v1/refunds/")) {
      return refunds.has(id) ? json(200, { id, status: "PAID" }) : json(404, "");
    }
    return json(404, "");
  };
}

describe("conformance", () => {
  it("passes the conformance suite against the simulator", async () => {
    expect(
      await checkConformance(seSwish, {
        config: CONFIG,
        secrets: SECRETS,
        http: simulator(),
        payments: {
          start: [
            input(),
            { ...input({ payerPhone: "46712345678" }), paymentId: `${PAYMENT_ID.slice(0, -1)}2` },
          ],
        },
      }),
    ).toEqual([]);
  });
});
