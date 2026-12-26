// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the joining pages (server/actions.ts): session and CSRF
// check, one API call, then a redirect. Failures go back to the form with
// the problem's detail code (?error=...), which the page translates.

import { CHALLENGE_SOLUTION_HEADER, challengeOf } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { type ApiCall, FORM_ACTIONS } from "../../../server/actions.ts";
import { apiFetch } from "../../../server/api.ts";
import { checkoutOrigins } from "../../../server/config.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../server/cookies.ts";
import { checkCsrf } from "../../../server/csrf.ts";
import { inlineTextFiles } from "../../../server/file-fields.ts";
import { clearFormDraft, KEEP_VALUES_ACTIONS, saveFormDraft } from "../../../server/form-drafts.ts";
import { formFieldOf } from "../../../server/form-fields.ts";
import {
  ENHANCED_HEADER,
  formText,
  problem,
  redirectTo as redirectToPage,
  siteOrigin,
} from "../../../server/http.ts";
import { safeReturnTo } from "../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../server/sessions.ts";
import { saveUndelivered, UNDELIVERED_PARAM, undeliveredIn } from "../../../server/undelivered.ts";

export const dynamic = "force-dynamic";

/**
 * Back to the form with the error's code, and (P2.7c) which form failed
 * (`invalid`, the action's name) with each field's code (`fields`:
 * `name:code;name:code`): the form shows them next to its fields. Codes and
 * field names only, never values.
 */
function withError(
  path: string,
  code: string,
  invalid?: { action: string; fields: Record<string, string> },
): string {
  const url = new URL(path, "https://internal.invalid");
  url.searchParams.set("error", code);
  const fields = Object.entries(invalid?.fields ?? {}).filter(
    ([name, field]) => FIELD_NAME.test(name) && FIELD_CODE.test(field),
  );
  if (invalid && fields.length > 0) {
    url.searchParams.set("invalid", invalid.action);
    url.searchParams.set("fields", fields.map(([n, c]) => `${n}:${c}`).join(";"));
  }
  return `${url.pathname}${url.search}`;
}

/** Also names with an ID in them (`name.<uuid>`). */
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,60}$/;
const FIELD_CODE = /^[a-z][a-z_]{0,60}$/;

/**
 * The form fields of the API's validation issues (`errors[].path` of the
 * body, through `formFieldOf`) and of domain codes that are about one field.
 */
function fieldsOfProblem(
  body: unknown,
  code: string,
  apiFields: Record<string, string>,
  formNames: ReadonlySet<string>,
): Record<string, string> {
  const fields: Record<string, string> = {};
  const issues = (body as { errors?: unknown } | null)?.errors;
  if (Array.isArray(issues)) {
    for (const issue of issues as { location?: string; path?: string; code?: string }[]) {
      if (issue.location !== "body" || typeof issue.path !== "string") continue;
      const name = formFieldOf(issue.path, apiFields, formNames);
      if (name && !(name in fields)) fields[name] = issue.code ?? "invalid";
    }
  }
  const field = DOMAIN_CODE_FIELDS[code];
  const name = field ? formFieldOf(field, apiFields, formNames) : null;
  if (name) fields[name] = code;
  return fields;
}

/** Domain codes about one request field (the API's name; mapped like the issues). */
const DOMAIN_CODE_FIELDS: Record<string, string> = {
  event_period_invalid: "endsAt",
  respond_by_after_start: "respondBy",
  location_name_taken: "name",
  group_name_taken: "name",
  role_names_required: "names",
};

const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

/** One more row of a list (`more` = its query parameter, e.g. "qrows"), counted from the form. */
function withMoreRows(path: string, form: FormData): string {
  const more = formText(form, "more");
  if (!/^[a-z]{1,10}rows$/.test(more)) return path;
  const url = new URL(path, "https://internal.invalid");
  const current = Number(formText(form, more) || "1");
  url.searchParams.set(more, String(Math.min((Number.isFinite(current) ? current : 1) + 1, 50)));
  return `${url.pathname}${url.search}`;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ action: string }> },
): Promise<NextResponse> {
  const enhanced = request.headers.get(ENHANCED_HEADER) === "1";
  // Where to go next: a 303 for a plain form post, JSON for the enhanced form,
  // which updates the page in place or navigates without a reload (ADR 0055).
  // `unfinished`: the API answered without saving, so the form stays as it is.
  const redirectTo = (path: string, unfinished = false) =>
    enhanced
      ? NextResponse.json(
          { redirect: path, ...(unfinished ? { unfinished } : {}) },
          { headers: { "cache-control": "no-store" } },
        )
      : redirectToPage(path);
  const name = (await params).action;
  const action = FORM_ACTIONS[name];
  if (!action) return problem("not-found");
  const form = await request.formData();
  // A certificate or key chosen as a file (P3.6) becomes its text field.
  await inlineTextFiles(form);
  const back = safeReturnTo(formText(form, "back"));
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  if (
    !checkCsrf({
      method: "POST",
      origin: request.headers.get("origin"),
      expectedOrigin: siteOrigin(),
      submitted: formText(form, "csrf"),
      cookie: request.cookies.get(CSRF_COOKIE)?.value ?? null,
      session: loaded.record.csrf,
    })
  ) {
    return problem("forbidden", "csrf");
  }
  const session = await freshSession(loaded);
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  const keepValues = KEEP_VALUES_ACTIONS.has(name);
  // "Add a row" without JavaScript (P1.6b): nothing is saved; the form comes
  // back with what was typed and one more row.
  if (keepValues && formText(form, "more")) {
    await saveFormDraft(session.id, name, form);
    return redirectTo(
      safeReturnTo(withMoreRows(`${back}${back.includes("?") ? "&" : "?"}draft=1`, form)),
    );
  }
  const call = action.call(form);
  if (!call || ("invalid" in call && !Array.isArray(call))) {
    if (keepValues) await saveFormDraft(session.id, name, form);
    return redirectTo(
      withError(back, call ? call.invalid : "invalid_input", {
        action: name,
        fields: call?.fields ?? {},
      }),
    );
  }
  // Several calls in order (P2.7c: "Kommer" with a seat in a car): each must
  // succeed; the first that fails stops, and what came before stays done.
  const calls: readonly ApiCall[] = Array.isArray(call) ? call : [call as ApiCall];
  // A challenge on suspicious joining (S.1): the enhanced form solves it and
  // posts again with the solution; a plain form has a small budget instead.
  const solution = enhanced ? request.headers.get(CHALLENGE_SOLUTION_HEADER) : null;
  const challenge = solution ? { solution } : enhanced ? null : ("unavailable" as const);
  let res: Response | null = null;
  let body: unknown = null;
  let failedAt: string | null = null;
  const answers: unknown[] = [];
  for (const one of calls) {
    const sent = one.bodyFrom ? one.bodyFrom(body) : one.body;
    const path = one.pathFrom ? one.pathFrom(body) : one.path;
    if (!path) continue;
    failedAt = one.failedAt?.(body) ?? null;
    res = await apiFetch(path, session.record, {
      method: one.method,
      ...(sent !== undefined
        ? { headers: { "content-type": "application/json" }, body: JSON.stringify(sent) }
        : {}),
      forwardedFor: request.headers.get("x-forwarded-for"),
      challenge,
    });
    body = res.headers.get("content-type")?.includes("json")
      ? await res.json().catch(() => null)
      : null;
    if (!res.ok) break;
    answers.push(body);
  }
  // Nothing was changed (P3.10: a budget's rows): done, without a call.
  if (!res) return redirectTo(safeReturnTo(action.done(form, null)));
  if (res.ok) {
    const unfinished = action.unfinished?.(body) ?? false;
    if (keepValues) {
      if (unfinished) await saveFormDraft(session.id, name, form);
      else await clearFormDraft(session.id, name);
    }
    // A payment provider's hosted page (P1.13): only to an allowed origin.
    const external = externalRedirect(body);
    if (external) {
      if (enhanced) return NextResponse.json({ external });
      const response = NextResponse.redirect(external, 303);
      response.headers.set("cache-control", "no-store");
      response.headers.set("referrer-policy", "no-referrer");
      return response;
    }
    // Invitations whose email is not sent here: their links, on the next page (ADR 0075).
    const undelivered = undeliveredIn(body, formText(form, "email"));
    if (undelivered.length > 0) await saveUndelivered(session.id, undelivered);
    const next = action.done(form, body, answers);
    return redirectTo(
      safeReturnTo(undelivered.length > 0 ? withParam(next, UNDELIVERED_PARAM, "1") : next),
      unfinished,
    );
  }
  const puzzle = enhanced && !solution ? challengeOf(body) : null;
  if (puzzle) {
    return NextResponse.json({ challenge: puzzle }, { headers: { "cache-control": "no-store" } });
  }
  const detail = (body as { detail?: unknown } | null)?.detail;
  const type = (body as { type?: string } | null)?.type ?? "";
  const code =
    res.status === 403 && type.endsWith("#mfa-required")
      ? "mfa_required"
      : res.status === 403 && type.endsWith("#reauthentication-required")
        ? "reauthentication_required"
        : typeof detail === "string" && /^[a-z_]+$/.test(detail)
          ? detail
          : res.status === 429
            ? "rate_limited"
            : "failed";
  // What came before is saved: on to where the rest can be chosen again.
  if (failedAt) return redirectTo(withError(failedAt, code, { action: name, fields: {} }));
  if (keepValues) await saveFormDraft(session.id, name, form);
  return redirectTo(
    withError(back, code, {
      action: name,
      fields: fieldsOfProblem(body, code, action.apiFields ?? {}, new Set(form.keys())),
    }),
  );
}

/**
 * The provider page an action answered with (`redirectUrl`), when its origin
 * is one of BILLING_CHECKOUT_ORIGINS; otherwise null (the action's own page).
 * The same origins are allowed as form targets in the CSP.
 */
function externalRedirect(body: unknown): string | null {
  const url = (body as { redirectUrl?: unknown } | null)?.redirectUrl;
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && checkoutOrigins().includes(parsed.origin) ? url : null;
  } catch {
    return null;
  }
}
