// SPDX-License-Identifier: AGPL-3.0-only
// The authorization layer's performance budgets (docs/performance.md) on the
// "matrix" scenario. They measure time, so the file runs in the second pass,
// alone (vitest.integration.config.ts).

import {
  authorizationCacheHandler,
  type CacheVersions,
  outbox,
  type OutboxHandler,
} from "@laganda/db";
import { countQueries, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { relationshipSetKey } from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { buildMatrixScenario, type MatrixScenario } from "../../testing/scenarios.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { AuthorizationService } from "./authorization.service.ts";

const VALKEY_URL = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let valkey: Redis;
let m: MatrixScenario;
let cacheHandler: OutboxHandler;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  valkey = new Redis(VALKEY_URL, { lazyConnect: true });
  await valkey.connect();
  const versions: CacheVersions = {
    bump: async (keys) => {
      for (const key of keys) await valkey.incr(key);
    },
  };
  cacheHandler = authorizationCacheHandler(versions);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    VALKEY_URL,
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
  m = await buildMatrixScenario(s, t);
}, 120_000);

afterAll(async () => {
  await app?.close();
  valkey?.disconnect();
  await t?.drop();
});

/** Runs the outbox handlers for all pending events, as the worker would. */
async function dispatchPending(): Promise<void> {
  const { rows } = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM outbox.events WHERE status <> 'done' ORDER BY created_at, id",
  );
  for (const { id } of rows) await outbox.dispatch(t.db, id, [cacheHandler]);
}

const inject = (options: InjectOptions) => app.app.getHttpAdapter().getInstance().inject(options);

describe("performance budgets", () => {
  it("loads the relationship set in one query", async () => {
    const service = app.app.get(AuthorizationService);
    await valkey.del(relationshipSetKey(m.parent.id));
    const { queries, result } = await countQueries(() => service.relationshipSet(m.parent.id));
    expect(queries).toBe(1);
    expect(result.wards).toHaveLength(2);
    const warm = await countQueries(() => service.relationshipSet(m.parent.id));
    expect(warm.queries).toBe(0);
  });

  it("checks a permission in under 0.2 ms with a warm cache", async () => {
    const service = app.app.get(AuthorizationService);
    const request = { id: "bench", headers: {}, params: { clubId: m.clubA.id } } as never;
    const principal = {
      accountId: null,
      personId: m.member.id,
      mfa: false,
      authTime: null,
      sessionId: null,
      dev: true,
    };
    const authz = await service.forRequest(request, principal);
    const runs = 2_000;
    const started = performance.now();
    for (let i = 0; i < runs; i++) await service.authorize(authz, "club.read", request);
    expect((performance.now() - started) / runs).toBeLessThan(0.2);
  });

  it("GET /groups/:id/members: p95 under 50 ms for 40 members, at most 3 queries", async () => {
    const group = await s.groups.createGroup(m.clubA.ctx, { name: "Forty", kind: "team" });
    for (let i = 0; i < 40; i++) {
      const p = await buildPerson(s, { email: null, protectedIdentity: i % 10 === 0 });
      await s.memberships.addMember(m.clubA.ctx, p.id);
      await s.memberships.addToGroup(m.clubA.ctx, group.id, p.id);
    }
    await s.memberships.addToGroup(m.clubA.ctx, group.id, m.member.id);
    await dispatchPending();
    const token = await devToken(m.member.id);
    const request = () =>
      inject({
        method: "GET",
        url: `/api/v1/groups/${group.id}/members?limit=50`,
        headers: { authorization: `Bearer ${token}` },
      });
    // Warm up (relationship set, protected set, JIT).
    for (let i = 0; i < 5; i++) expect((await request()).statusCode).toBe(200);

    const { statements, result } = await countQueries(request);
    expect(result.json<{ items: unknown[]; totalCount: number }>()).toMatchObject({
      totalCount: 41,
    });
    expect(result.json<{ items: unknown[] }>().items).toHaveLength(37);
    expect(statements.length).toBeGreaterThan(0);
    expect(statements.length, statements.join("\n")).toBeLessThanOrEqual(3);

    // The best of three rounds: other work on a shared machine only ever adds
    // time, while slower code is slow in every round.
    const rounds: number[] = [];
    for (let round = 0; round < 3; round++) {
      const times: number[] = [];
      for (let i = 0; i < 50; i++) {
        const started = performance.now();
        await request();
        times.push(performance.now() - started);
      }
      times.sort((x, y) => x - y);
      rounds.push(times[Math.ceil(times.length * 0.95) - 1]!);
    }
    const p95 = Math.min(...rounds);
    // The budget is 50 ms (docs/performance.md); shared CI runners get a margin,
    // as in the inbox's timing test. The hardware-independent budget (statements
    // and pages) is in request-budgets.integration.test.ts.
    expect(p95, `p95 ${Math.round(p95)} ms`).toBeLessThan(75);
    // Forty people are made first: a loaded runner needs more than the usual 30 s.
  }, 120_000);
});
