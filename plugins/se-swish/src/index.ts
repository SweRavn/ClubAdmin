// SPDX-License-Identifier: AGPL-3.0-only
// Swish Handel (Swish Commerce API) as a payment plugin (P3.6, ADR 0064).
// Each club uses its own agreement: its Swish number (config) and its
// merchant certificate and key (secrets, PEM), sent as a client certificate
// over mutual TLS by the host. The plugin speaks Swish's protocol only; the
// host owns the requests, the books and who may do what.
// - A payment request is created with PUT …/v2/paymentrequests/{id}, where
//   the ID is the host's payment ID as Swish wants it (32 upper-case hex).
//   Without a phone number (the app) Swish answers with a token for the app
//   switch; with one (the web) the payer approves in their Swish app.
// - Its status is read with GET …/v1/paymentrequests/{id}; the host asks
//   after a callback (unsigned, so only a hint) and while it is pending.
// - A pending request is cancelled with a JSON Patch; a paid one is
//   refunded with PUT …/v2/refunds/{id} and read with GET …/v1/refunds/{id}.
// The plugin gets no names: the message is the host's label (an event's
// title), the payer's phone number only for the call that starts a payment
// on the web.

import {
  definePlugin,
  type PaymentState,
  type PluginContext,
  type PluginHttpRequest,
  type PluginHttpResponse,
  type RefundState,
} from "@clubadmin/plugin-api";

import { KNOWN_CODES, TEXTS } from "./texts.ts";

/** Swish's hosts: the live service and the Merchant Swish Simulator. */
export const SWISH_HOSTS = {
  production: "cpc.getswish.net",
  test: "mss.cpc.getswish.net",
} as const;

const base = (ctx: PluginContext) =>
  `https://${ctx.config.environment === "test" ? SWISH_HOSTS.test : SWISH_HOSTS.production}/swish-cpcapi/api`;

/** The host's UUID as Swish's instruction ID: 32 upper-case hexadecimal characters. */
export const instructionId = (uuid: string): string => uuid.replace(/-/g, "").toUpperCase();

/** Minor units as Swish's amount: "150.00". */
export function swishAmount(minor: number): string {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
}

/** Swish's amount (a number or a string) in minor units. */
export const minorOf = (amount: unknown): number | null => {
  const n = typeof amount === "string" ? Number(amount) : amount;
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n * 100) : null;
};

/** The message as Swish allows it: at most 50 of a-ö, A-Ö, 0-9 and :;.,?!()-" and space. */
export function swishMessage(text: string): string {
  return text
    .replace(/[^0-9A-Za-zÅÄÖåäöÉéÜü :;.,?!()"-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 50)
    .trim();
}

/** A Swish error code as one of the plugin's text keys. */
export function errorKey(code: unknown): string {
  return typeof code === "string" && KNOWN_CODES.has(code.toUpperCase())
    ? `swish.${code.toLowerCase()}`
    : "swish.error";
}

const header = (res: PluginHttpResponse, name: string): string | null => {
  const key = Object.keys(res.headers).find((k) => k.toLowerCase() === name);
  return key ? (res.headers[key] ?? null) : null;
};

const parse = (body: string): unknown => {
  try {
    return body ? (JSON.parse(body) as unknown) : null;
  } catch {
    return null;
  }
};

/** The first error code of a 4xx answer (Swish answers 422 with `[{ errorCode, errorMessage }]`). */
const firstError = (res: PluginHttpResponse): string => {
  const body = parse(res.body);
  const first = Array.isArray(body) ? (body[0] as { errorCode?: unknown } | undefined) : null;
  return errorKey(first?.errorCode);
};

/** A call to Swish with the club's certificate; anything but an answer Swish gives throws. */
async function call(
  ctx: PluginContext,
  method: NonNullable<PluginHttpRequest["method"]>,
  path: string,
  body?: unknown,
  contentType = "application/json",
): Promise<PluginHttpResponse> {
  const res = await ctx.http.request(`${base(ctx)}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": contentType },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    clientCertificate: {
      certSecret: "certificate",
      keySecret: "privateKey",
      ...(ctx.secrets.rootCa ? { caSecret: "rootCa" } : {}),
    },
  });
  if (res.status >= 500 || res.status === 401 || res.status === 403) {
    ctx.log.warn("swish.unavailable", { status: res.status });
    throw new Error(`Swish answered ${res.status}`);
  }
  return res;
}

const state = (
  reference: string,
  status: PaymentState["status"],
  over: Partial<PaymentState> = {},
): PaymentState => ({
  reference,
  status,
  paymentReference: null,
  paidAmountMinor: null,
  errorCode: null,
  appSwitchUrl: null,
  ...over,
});

interface SwishPayment {
  status?: string;
  paymentReference?: string | null;
  amount?: number | string;
  errorCode?: string | null;
}

/** Swish's view of a payment request as the host's. */
function paymentState(reference: string, p: SwishPayment): PaymentState {
  switch (p.status) {
    case "CREATED":
      return state(reference, "pending");
    case "PAID":
      return p.paymentReference
        ? state(reference, "paid", {
            paymentReference: p.paymentReference,
            paidAmountMinor: minorOf(p.amount),
          })
        : state(reference, "pending");
    case "DECLINED":
      return state(reference, "declined", {
        errorCode: p.errorCode ? errorKey(p.errorCode) : "swish.declined",
      });
    case "CANCELLED":
      return state(reference, "cancelled", { errorCode: "swish.cancelled" });
    default:
      return state(reference, "error", { errorCode: errorKey(p.errorCode) });
  }
}

const configured = (ctx: PluginContext) =>
  typeof ctx.config.payeeAlias === "string" &&
  Boolean(ctx.secrets.certificate) &&
  Boolean(ctx.secrets.privateKey);

export const seSwish = definePlugin({
  manifest: {
    id: "se.swish.handel",
    version: "1.0.0",
    publisher: "ClubAdmin",
    licence: "AGPL-3.0-only",
    pluginApi: "^1.1.0",
    capabilities: ["payments"],
    regions: ["SE"],
    data: ["payerPhone"],
    config: [
      {
        key: "payeeAlias",
        type: "text",
        label: "config.payeeAlias",
        required: true,
        pattern: "^123\\d{7}$",
        maxLength: 10,
      },
      {
        key: "environment",
        type: "choice",
        label: "config.environment",
        options: ["production", "test"],
      },
    ],
    secrets: ["certificate", "privateKey", "rootCa"],
    network: [SWISH_HOSTS.production, SWISH_HOSTS.test],
    texts: TEXTS,
  },
  payments: {
    method: "swish",
    start: async (ctx, input) => {
      const id = instructionId(input.paymentId);
      if (input.currency !== "SEK") return state(id, "error", { errorCode: "swish.currency" });
      if (!configured(ctx)) return state(id, "error", { errorCode: "swish.not_configured" });
      const res = await call(ctx, "PUT", `/v2/paymentrequests/${id}`, {
        payeePaymentReference: id.slice(0, 35),
        callbackUrl: input.callbackUrl,
        payeeAlias: ctx.config.payeeAlias,
        amount: swishAmount(input.amountMinor),
        currency: "SEK",
        message: swishMessage(input.message),
        // E-commerce (the web): the payer's number; m-commerce (the app): none, a token.
        ...(input.payerPhone ? { payerAlias: input.payerPhone } : {}),
      });
      if (res.status !== 201) return state(id, "error", { errorCode: firstError(res) });
      const token = header(res, "paymentrequesttoken");
      return state(id, "pending", {
        appSwitchUrl: token ? `swish://paymentrequest?token=${encodeURIComponent(token)}` : null,
      });
    },
    status: async (ctx, reference) => {
      const res = await call(ctx, "GET", `/v1/paymentrequests/${reference}`);
      if (res.status === 404) return state(reference, "error", { errorCode: "swish.unknown" });
      if (res.status !== 200) return state(reference, "error", { errorCode: firstError(res) });
      return paymentState(reference, parse(res.body) ?? {});
    },
    cancel: async (ctx, reference) => {
      const res = await call(
        ctx,
        "PATCH",
        `/v1/paymentrequests/${reference}`,
        [{ op: "replace", path: "/status", value: "cancelled" }],
        "application/json-patch+json",
      );
      if (res.status === 200) return paymentState(reference, parse(res.body) ?? {});
      // Too late to cancel (paid or ended meanwhile): what Swish says now.
      const now = await call(ctx, "GET", `/v1/paymentrequests/${reference}`);
      return now.status === 200
        ? paymentState(reference, parse(now.body) ?? {})
        : state(reference, "error", { errorCode: "swish.unknown" });
    },
    refund: async (ctx, input): Promise<RefundState> => {
      const id = instructionId(input.refundId);
      if (input.currency !== "SEK")
        return { reference: id, status: "failed", errorCode: "swish.currency" };
      const res = await call(ctx, "PUT", `/v2/refunds/${id}`, {
        originalPaymentReference: input.paymentReference,
        callbackUrl: input.callbackUrl,
        payerAlias: ctx.config.payeeAlias,
        amount: swishAmount(input.amountMinor),
        currency: "SEK",
        message: swishMessage(input.message),
      });
      if (res.status !== 201)
        return { reference: id, status: "failed", errorCode: firstError(res) };
      return { reference: id, status: "pending", errorCode: null };
    },
    refundStatus: async (ctx, reference): Promise<RefundState> => {
      const res = await call(ctx, "GET", `/v1/refunds/${reference}`);
      if (res.status !== 200) return { reference, status: "failed", errorCode: "swish.unknown" };
      const r = (parse(res.body) ?? {}) as { status?: string; errorCode?: string | null };
      switch (r.status) {
        case "PAID":
          return { reference, status: "refunded", errorCode: null };
        case "CREATED":
        case "VALIDATED":
        case "DEBITED":
          return { reference, status: "pending", errorCode: null };
        default:
          return { reference, status: "failed", errorCode: errorKey(r.errorCode) };
      }
    },
  },
});
