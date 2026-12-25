// SPDX-License-Identifier: AGPL-3.0-only
// The first operator of an installation (scripts/install.sh, P3.16):
//  1. a Zitadel user with the operator's email and a one-time password that
//     must be changed at the first login;
//  2. once that person has logged in (the API creates the account and person
//     at the first login, ADR 0005), the platform operator role
//     (platform_operators), with an audit event in the same transaction.
// Both steps are idempotent; install.sh runs them on every run, so running
// it again after the first login finishes the job.

import { randomBytes } from "node:crypto";

import type { AdminQuery } from "@laganda/db/admin";
import { OPERATOR_GIVEN_NAME, PRODUCT_NAME } from "@laganda/shared/product-name";

import { ZitadelError } from "./zitadel.ts";

export interface OperatorLogin {
  userId: string;
  /** The one-time password when the user was created now; null when it existed. */
  initialPassword: string | null;
}

/** Meets infra/zitadel's password policy (10+ characters, lower case and a digit). */
export function oneTimePassword(): string {
  return `ca-${randomBytes(15).toString("base64url")}-7x`;
}

export async function ensureOperatorLogin(options: {
  baseUrl: string;
  token: string;
  email: string;
  fetch?: typeof fetch;
  password?: () => string;
}): Promise<OperatorLogin> {
  const base = options.baseUrl.replace(/\/$/, "");
  const doFetch = options.fetch ?? fetch;
  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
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

  const found = await api<{ result?: { id: string }[] }>("POST", "/management/v1/users/_search", {
    queries: [
      {
        emailQuery: {
          emailAddress: options.email,
          method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE",
        },
      },
    ],
  });
  const existing = found.result?.[0]?.id;
  if (existing) return { userId: existing, initialPassword: null };

  const password = (options.password ?? oneTimePassword)();
  // The profile's names are placeholders: the product asks for the real ones
  // at the first login (isPlaceholderName). The email is the installer's.
  const { userId } = await api<{ userId: string }>("POST", "/v2/users/human", {
    username: options.email,
    profile: { givenName: OPERATOR_GIVEN_NAME, familyName: PRODUCT_NAME },
    email: { email: options.email, isVerified: true },
    password: { password, changeRequired: true },
  });
  return { userId, initialPassword: password };
}

export type GrantResult = "granted" | "already" | "no_account";

/**
 * Makes the person whose account logs in as `subject` a platform operator.
 * "no_account" until that person has logged in once.
 */
export async function grantOperator(query: AdminQuery, subject: string): Promise<GrantResult> {
  const { rows } = await query<{ person_id: string }>(
    "SELECT person_id FROM public.accounts WHERE idp_subject = $1",
    [subject],
  );
  const personId = rows[0]?.person_id;
  if (!personId) return "no_account";
  await query("BEGIN");
  try {
    await query(
      `SELECT set_config('app.actor_kind', 'system_job', true),
              set_config('app.request_id', 'install:operator', true)`,
    );
    const inserted = await query<{ id: string }>(
      `INSERT INTO public.platform_operators (person_id) VALUES ($1)
       ON CONFLICT (person_id) WHERE valid_to IS NULL DO NOTHING
       RETURNING id`,
      [personId],
    );
    const id = inserted.rows[0]?.id;
    if (id) {
      await query(
        `INSERT INTO audit.events (actor_kind, action, resource_type, resource_id, changed_fields, request_id)
         VALUES ('system_job', 'platform.operator.added', 'platform_operator', $1, '{}', 'install:operator')`,
        [id],
      );
    }
    await query("COMMIT");
    return id ? "granted" : "already";
  } catch (error) {
    await query("ROLLBACK");
    throw error;
  }
}
