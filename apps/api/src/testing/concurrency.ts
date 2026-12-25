// SPDX-License-Identifier: AGPL-3.0-only
// Concurrency integration tests (P3.16 decision 9): an API on a fresh
// database whose requests run at the same time, each in its own transaction
// on its own pooled connection, so the races are the database's real ones.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll } from "vitest";

import { FieldEncryption } from "../platform/crypto/field-encryption.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "./oidc.ts";
import { type CoreServices, createCoreServices } from "./services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "./test-app.ts";

export type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

export interface ApiResponse {
  statusCode: number;
  body: string;
  json<T = unknown>(): T;
}

export interface ConcurrencyTest {
  t: TestDatabase;
  s: CoreServices;
  app: TestApp;
  api(
    personId: string | null,
    method: Method,
    url: string,
    options?: { body?: unknown; mfa?: boolean },
  ): Promise<ApiResponse>;
}

/** Registers beforeAll/afterAll hooks; read the fields inside tests. */
export function useConcurrencyTest(env: NodeJS.ProcessEnv = {}): ConcurrencyTest {
  const holder = {} as ConcurrencyTest;
  beforeAll(async () => {
    holder.t = await createTestDatabase();
    // One set of keys for the app and the services (both read sealed fields).
    const keys = { masterKeys: `test:${generateKeyBase64()}`, blindIndexKey: generateKeyBase64() };
    holder.s = createCoreServices(holder.t.db, {
      encryption: new FieldEncryption(
        createKeyring({
          masterKeys: parseMasterKeys(keys.masterKeys),
          blindIndexKey: keys.blindIndexKey,
        }),
      ),
    });
    holder.app = await createTestApp({
      ENCRYPTION_MASTER_KEYS: keys.masterKeys,
      BLIND_INDEX_KEY: keys.blindIndexKey,
      NODE_ENV: "development",
      DATABASE_URL: holder.t.url("app"),
      // Enough connections for every request of a race to hold its own.
      DATABASE_POOL_MAX: "20",
      DEV_AUTH: "true",
      DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
      ...NO_RATE_LIMITS,
      ...env,
    });
    holder.api = async (personId, method, url, options = {}) =>
      holder.app.app
        .getHttpAdapter()
        .getInstance()
        .inject({
          method,
          url: `/api/v1${url}`,
          // Each person from their own address, as from their own phone: the
          // per-address limits of the routes count each client alone.
          remoteAddress: addressOf(personId),
          headers: personId
            ? {
                authorization: `Bearer ${await devToken(personId, { mfa: options.mfa ?? false })}`,
              }
            : {},
          ...(options.body !== undefined
            ? { payload: options.body as Record<string, unknown> }
            : {}),
        } satisfies InjectOptions);
  });
  afterAll(async () => {
    await holder.app?.close();
    await holder.t?.drop();
  });
  return holder;
}

function addressOf(personId: string | null): string {
  if (!personId) return "127.0.0.1";
  const hex = personId.replace(/-/g, "").slice(-6);
  return `10.${parseInt(hex.slice(0, 2), 16)}.${parseInt(hex.slice(2, 4), 16)}.${parseInt(hex.slice(4, 6), 16)}`;
}

/** Status codes of responses, counted ("200": 3, "409": 1). */
export function statuses(responses: readonly ApiResponse[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of responses) counts[r.statusCode] = (counts[r.statusCode] ?? 0) + 1;
  return counts;
}

/** The problem detail (domain error code) of a response. */
export const detailOf = (res: ApiResponse): string | undefined =>
  res.json<{ detail?: string }>().detail;

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const at = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();
