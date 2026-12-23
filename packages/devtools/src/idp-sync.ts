// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm dev:idp-sync` (P1.6b): every demo persona with an account becomes a
// user of the local Zitadel with a verified email and the documented
// password `demo-password-123`, so the real login can be tried as Anna and
// the others. Idempotent: existing users get the password again. The
// persona's account is linked to the Zitadel user (accounts.idp_subject),
// since the API finds accounts by subject, never by email. Development
// only: refuses unless NODE_ENV=development and the issuer is local, or the
// installation was made for testing with `scripts/install.sh --demo`
// (DEMO_INSTALL=true, P3.16), which never holds real members.
//
// A test server on the internet (`install.sh --test-server`, ADR 0075) has no
// shared password: syncTestLogins gives chosen personas a tester's own
// address and a one-time password, and nobody else can log in.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { AdminQuery } from "@laganda/db/admin";

import { oneTimePassword } from "./operator.ts";
import { repoRoot } from "./paths.ts";
import { ZitadelError } from "./zitadel.ts";

export const DEMO_PASSWORD = "demo-password-123";

/**
 * DEMO_PASSWORD as a hash (bcrypt, the only format Zitadel takes by
 * default), sent as an import would: the breached-password check (ADR 0005)
 * sees plain passwords and would refuse this one, which is public.
 */
export const DEMO_PASSWORD_HASH = "$2a$12$1cCIwlarvzWoaNrfer5e4uPyOvXNLmfArJyR8SLwZ2pBQo6r4iv.K";

export interface IdpPersona {
  /** The person's fixed ID in the demo scenario. */
  id: string;
  key: string;
  givenName: string;
  familyName: string;
  email: string;
}

/** The personas that log in themselves (login "account" with an email). */
export function idpPersonas(
  file = join(repoRoot, "docs", "demodata", "personas.json"),
): IdpPersona[] {
  const { personas } = JSON.parse(readFileSync(file, "utf8")) as {
    personas: {
      id: string;
      key: string;
      givenName: string;
      familyName: string;
      login?: string;
      email?: string;
    }[];
  };
  return personas.flatMap((p) =>
    p.login === "account" && p.email
      ? [{ id: p.id, key: p.key, givenName: p.givenName, familyName: p.familyName, email: p.email }]
      : [],
  );
}

/** Development only: the local issuer and NODE_ENV=development, or a demo installation. */
export function idpSyncRefusal(env: ReadonlyMap<string, string>): string | null {
  if (env.get("TEST_SERVER") === "true") return "a test server has its testers' own logins";
  if (env.get("DEMO_INSTALL") === "true") return null;
  if (env.get("NODE_ENV") !== "development") return "NODE_ENV must be development";
  const issuer = env.get("AUTH_ISSUER");
  if (!issuer || !new URL(issuer).hostname.endsWith(".localhost")) {
    return "AUTH_ISSUER must be the local Zitadel (*.localhost)";
  }
  return null;
}

/**
 * TEST_LOGINS, "anna=you@example.org,erik=you+erik@example.org": which
 * persona each tester's address logs in as. An address is one login, so each
 * persona needs its own (most providers deliver you+erik@ to you@).
 */
export function parseTestLogins(
  value: string,
  personas: readonly IdpPersona[],
): { persona: IdpPersona; email: string }[] {
  const seen = new Set<string>();
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const at = entry.indexOf("=");
      const key = entry.slice(0, at).trim();
      const email = entry.slice(at + 1).trim();
      const persona = personas.find((p) => p.key === key);
      if (at < 1 || !persona) {
        const keys = personas.map((p) => p.key).join(", ");
        throw new Error(`"${at < 1 ? entry : key}" is not a persona with a login. Choose: ${keys}`);
      }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
        throw new Error(`${key}: not an email address`);
      if (/\.(test|example|invalid|localhost)$/i.test(email)) {
        throw new Error(`${key}: needs an address that receives email`);
      }
      for (const unique of [key, email.toLowerCase()]) {
        if (seen.has(unique)) throw new Error(`${key}: the persona or its address is there twice`);
        seen.add(unique);
      }
      return { persona, email };
    });
}

/**
 * The testers' logins. A login that exists keeps its password and its second
 * factor; a persona whose address has changed gets a new login, and the old
 * address no longer leads to it.
 */
export async function syncTestLogins(options: {
  baseUrl: string;
  token: string;
  logins: readonly { persona: IdpPersona; email: string }[];
  /** Everyone who can have a login. */
  personas: readonly IdpPersona[];
  query: AdminQuery;
  fetch?: typeof fetch;
  password?: () => string;
}): Promise<{ key: string; email: string; initialPassword: string | null }[]> {
  const api = zitadelApi(options);
  const results = [];
  for (const { persona, email } of options.logins) {
    let userId = await findUser(api, email);
    let initialPassword: string | null = null;
    if (!userId) {
      initialPassword = (options.password ?? oneTimePassword)();
      ({ userId } = await api<{ userId: string }>("POST", "/v2/users/human", {
        username: email,
        profile: { givenName: persona.givenName, familyName: persona.familyName },
        email: { email, isVerified: true },
        password: { password: initialPassword, changeRequired: true },
      }));
    }
    // An address that moves from one persona to another: only ever a persona's.
    await options.query(
      `UPDATE public.accounts SET idp_subject = NULL, email = person_id || '@released.test'
       WHERE person_id = ANY ($1::uuid[]) AND person_id <> $2
         AND (idp_subject = $3 OR lower(email) = lower($4))`,
      [options.personas.map((p) => p.id), persona.id, userId, email],
    );
    // By the persona's fixed person: the account's address is what changes.
    const { rows } = await options.query<{ id: string }>(
      "UPDATE public.accounts SET idp_subject = $1, email = $2 WHERE person_id = $3 RETURNING id",
      [userId, email, persona.id],
    );
    if (rows.length !== 1) {
      throw new Error(
        `${persona.key} has no account in the database (is the demo scenario loaded?)`,
      );
    }
    results.push({ key: persona.key, email, initialPassword });
  }
  return results;
}

type ZitadelApi = <T>(method: string, path: string, body?: unknown) => Promise<T>;

function zitadelApi(options: { baseUrl: string; token: string; fetch?: typeof fetch }): ZitadelApi {
  const base = options.baseUrl.replace(/\/$/, "");
  const doFetch = options.fetch ?? fetch;
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await doFetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${options.token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (!res.ok) throw new ZitadelError(method, path, res.status, text);
    return (text ? JSON.parse(text) : {}) as T;
  };
}

async function findUser(api: ZitadelApi, email: string): Promise<string | undefined> {
  const found = await api<{ result?: { id: string }[] }>("POST", "/management/v1/users/_search", {
    queries: [
      {
        emailQuery: { emailAddress: email, method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE" },
      },
    ],
  });
  return found.result?.[0]?.id;
}

export async function syncPersonas(options: {
  baseUrl: string;
  token: string;
  personas: readonly IdpPersona[];
  /** Superuser connection to the development database. */
  query: AdminQuery;
  fetch?: typeof fetch;
  log?: (message: string) => void;
}): Promise<{ created: number; updated: number; linked: number }> {
  const api = zitadelApi(options);
  let created = 0;
  let updated = 0;
  let linked = 0;
  const hashedPassword = { hash: DEMO_PASSWORD_HASH, changeRequired: false };
  for (const persona of options.personas) {
    let userId = await findUser(api, persona.email);
    if (userId) {
      await api("PUT", `/v2/users/human/${userId}`, { password: { hashedPassword } });
      updated++;
    } else {
      ({ userId } = await api<{ userId: string }>("POST", "/v2/users/human", {
        username: persona.email,
        profile: { givenName: persona.givenName, familyName: persona.familyName },
        email: { email: persona.email, isVerified: true },
        hashedPassword,
      }));
      created++;
    }
    // Link the persona's account to the Zitadel user (the API resolves logins by subject).
    const { rows } = await options.query<{ id: string }>(
      `UPDATE public.accounts SET idp_subject = $1
       WHERE lower(email) = lower($2) AND (idp_subject IS NULL OR idp_subject <> $1)
       RETURNING id`,
      [userId, persona.email],
    );
    linked += rows.length;
    options.log?.(`${persona.key}: ${persona.email}`);
  }
  return { created, updated, linked };
}
