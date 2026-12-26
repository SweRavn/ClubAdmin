// SPDX-License-Identifier: AGPL-3.0-only
// Shared by the load scenarios (load/README.md): settings, development
// tokens, requests tagged by route and budget, and the users file.
//
// k6 runs this (it is not Node): `open()` only in the init stage, `k6/*`
// modules only, no npm packages.

import crypto from "k6/crypto";
import encoding from "k6/encoding";
import http from "k6/http";

export const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:4000").replace(/\/$/, "");
const DEV_AUTH_KEY = __ENV.DEV_AUTH_KEY || "";
/** Budgets times this factor (GitHub's runner is not the reference machine). */
export const FACTOR = Number(__ENV.THRESHOLD_FACTOR || "1");
/** Every scenario's arrival rate times this. */
export const RATE = Number(__ENV.RATE || "1");

/** IDs from load/users.sql (never names). */
export const users = JSON.parse(open(__ENV.USERS_FILE || "./.data/users.json"));

/**
 * Budgets from docs/performance.md (p95 server time; k6 measures the round
 * trip, so a little more than the server's time).
 */
export const BUDGETS = {
  fast: 50,
  read: 100,
  write: 200,
  report: 1000,
  export: 3000,
};

/** Every route the scenarios call, with its budget: one threshold and one summary row each. */
export const ROUTES = {
  "GET /me": "read",
  "GET /me/schedule": "fast",
  "GET /me/events": "read",
  "GET /me/notifications": "read",
  "GET /me/notifications/unread-count": "fast",
  "GET /me/chats": "read",
  "PUT /activities/{id}/responses/{personId}": "write",
  "GET /activities/{id}/attendance": "read",
  "PUT /activities/{id}/attendance": "write",
  "GET /clubs/{id}/chats/{id}/messages": "read",
  "POST /clubs/{id}/chats/{id}/messages": "write",
  "POST /realtime/tickets": "write",
  "GET /events/{id}": "read",
  "PUT /events/{id}/registrations/{personId}": "write",
  "GET /me/payments": "read",
  "POST /clubs/{id}/payment-requests/{id}/payments": "write",
  "GET /public/clubs/{slug}/posts/{slug}": "fast",
  "GET /public/clubs/{slug}/site": "fast",
  "GET /clubs/{id}/members": "read",
  "GET /clubs/{id}/members/facets": "read",
  "GET /events/{id}/registrations.csv": "export",
  "GET /clubs/{id}/accounting/reports/trial-balance": "report",
  "GET /clubs/{id}/accounting/reports/income-statement": "report",
  "GET /clubs/{id}/accounting/fiscal-years/{id}/sie": "export",
};

const b64url = (value) => encoding.b64encode(value, "rawurl");

/**
 * A development token (DEV_AUTH, server-kit's mintDevToken): HS256 with the
 * stack's DEV_AUTH_KEY. The API accepts it only with DEV_AUTH on, which a
 * production stack allows only under LOAD_TEST with URLs that are not public.
 */
export function devToken(personId, { mfa = false, sid } = {}) {
  if (!DEV_AUTH_KEY) throw new Error("DEV_AUTH_KEY is not set");
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({
      iss: "laganda-dev",
      aud: "laganda-api",
      sub: `dev:${personId}`,
      iat: now,
      exp: now + 600,
      auth_time: now,
      amr: mfa ? ["pwd", "mfa", "otp"] : ["pwd"],
      sid: sid || uuid(),
    }),
  );
  const signature = crypto.hmac("sha256", DEV_AUTH_KEY, `${header}.${payload}`, "base64rawurl");
  return `${header}.${payload}.${signature}`;
}

/** Tokens are kept per VU and person for five minutes (one session each, as an app keeps it). */
const tokens = {};
export function tokenFor(personId, mfa = false) {
  const key = `${personId}:${mfa}`;
  const held = tokens[key];
  if (held && held.until > Date.now()) return held.token;
  const token = devToken(personId, { mfa });
  tokens[key] = { token, until: Date.now() + 300_000 };
  return token;
}

export function uuid() {
  const b = new Uint8Array(crypto.randomBytes(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * One request as `person`, tagged with its route (`name`) and budget so
 * the thresholds and the summary group by route, not by URL.
 */
export function call(person, method, route, path, body, { mfa = false, expect = [200] } = {}) {
  if (!(route in ROUTES)) throw new Error(`unknown route ${route}`);
  const params = {
    headers: {
      authorization: `Bearer ${tokenFor(person, mfa)}`,
      "content-type": "application/json",
      "accept-language": "sv",
      // One client per person: the stack (LOAD_TEST) counts IP rate limits by it.
      "x-load-client": person,
    },
    tags: { name: route, budget: ROUTES[route] },
    responseCallback: http.expectedStatuses(...expect),
  };
  const payload = body === undefined ? null : JSON.stringify(body);
  return http.request(method, `${BASE_URL}/api/v1${path}`, payload, params);
}

/** One request by somebody who has not logged in: each visitor is a client of their own. */
export function visit(route, path) {
  if (!(route in ROUTES)) throw new Error(`unknown route ${route}`);
  return http.get(`${BASE_URL}/api/v1${path}`, {
    headers: { "x-load-client": uuid() },
    tags: { name: route, budget: ROUTES[route] },
  });
}

/** A request outside the measurements (setup and checks): not tagged with a route. */
export function setupCall(person, method, path, body, { mfa = false } = {}) {
  return http.request(
    method,
    `${BASE_URL}/api/v1${path}`,
    body === undefined ? null : JSON.stringify(body),
    {
      headers: {
        authorization: `Bearer ${tokenFor(person, mfa)}`,
        "content-type": "application/json",
        "x-load-client": person,
      },
      tags: { name: "setup" },
      responseCallback: http.expectedStatuses({ min: 200, max: 499 }),
    },
  );
}

export const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** All load clubs' teams, with their club. */
export const teams = users.clubs.flatMap((club) =>
  (club.teams || []).map((team) => ({ ...team, club: club.id })),
);
/** All families (a parent and a child) with the child's team. */
export const families = teams.flatMap((team) => (team.families || []).map((f) => ({ ...f, team })));
