// SPDX-License-Identifier: AGPL-3.0-only
// The hosting organisation: operators with a second factor set it, everyone
// reads it without a login, and a page view costs the database nothing. The
// logo goes to the object storage (the worker's part is simulated here;
// apps/worker/src/tasks/hosting.integration.test.ts covers it).

import { sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type {
  HostingLogoUploadStarted,
  HostingOrganization,
  OpsHostingOrganization,
} from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { actor, buildPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { HostingService } from "./hosting.service.ts";

let t: TestDatabase;
let app: TestApp;
let operator: string;
let other: string;

const NONE = { name: null, url: null, texts: { sv: null, en: null, nb: null } };

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  operator = (await buildPerson(s)).id;
  other = (await buildPerson(s)).id;
  await t.query("admin", "INSERT INTO platform_operators (person_id) VALUES ($1)", [operator]);
  await t.query(
    "admin",
    "INSERT INTO platform_operator_capabilities (person_id, capability) VALUES ($1, 'maintenance')",
    [operator],
  );
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    // Links are signed offline; nothing is fetched from storage.
    S3_ENDPOINT: "http://127.0.0.1:9",
    S3_PUBLIC_ENDPOINT: "https://s3.laganda.test",
    S3_REGION: "garage",
    S3_ACCESS_KEY_ID: "GKtest",
    S3_SECRET_ACCESS_KEY: "test-secret",
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "DELETE";
async function ops(method: Method, path = "", body?: object, personId = operator, mfa = true) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1/ops/hosting${path}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa })}` },
      ...(body ? { payload: body } : {}),
    });
}
const open = (path = "") =>
  app.app
    .getHttpAdapter()
    .getInstance()
    .inject({ method: "GET", url: `/api/v1/meta/hosting${path}` });
const seen = async () => (await open()).json<HostingOrganization>();
const admin = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await t.query<T>("admin", sql, params)).rows;

describe("the hosting organisation", () => {
  it("is empty until the operators set it, and open to read", async () => {
    const res = await open();
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("public, max-age=30");
    expect(res.json()).toEqual({ ...NONE, logo: null });
  });

  it("is set by operators with a second factor only", async () => {
    for (const [person, mfa] of [
      [other, true],
      [operator, false],
    ] as const) {
      expect((await ops("GET", "", undefined, person, mfa)).statusCode).toBe(403);
      expect((await ops("PUT", "", { ...NONE, name: "Nej" }, person, mfa)).statusCode).toBe(403);
    }
  });

  it("shows at once, trimmed, with an audit event of what changed", async () => {
    await seen();
    const saved = await ops("PUT", "", {
      name: "  Exempelföreningen ",
      url: "https://exempel.example",
      texts: { sv: "Vi driver tjänsten åt föreningar i kommunen.", en: null, nb: "" },
    });
    expect(saved.statusCode).toBe(200);
    expect(await seen()).toEqual({
      name: "Exempelföreningen",
      url: "https://exempel.example",
      texts: { sv: "Vi driver tjänsten åt föreningar i kommunen.", en: null, nb: null },
      logo: null,
    });
    // The same again changes nothing and writes no event.
    await ops("PUT", "", {
      name: "Exempelföreningen",
      url: "https://exempel.example",
      texts: { sv: "Vi driver tjänsten åt föreningar i kommunen.", en: null, nb: null },
    });
    const events = await admin<{ changed_fields: string[]; actor_person_id: string }>(
      `SELECT changed_fields, actor_person_id FROM audit.events
       WHERE action = 'hosting_organization.updated'`,
    );
    expect(events).toEqual([
      { changed_fields: ["name", "url", "text_sv"], actor_person_id: operator },
    ]);
    expect(await admin("SELECT 1 FROM public.hosting_organizations")).toHaveLength(1);
  });

  it.each([
    "http://exempel.example",
    "javascript:alert(1)",
    "exempel.example",
    "https://a:b@c.example",
  ])("refuses the link %s", async (url) => {
    expect((await ops("PUT", "", { ...NONE, url })).statusCode).toBe(400);
  });

  it("refuses a text that is too long", async () => {
    const texts = { sv: "a".repeat(301), en: null, nb: null };
    expect((await ops("PUT", "", { ...NONE, texts })).statusCode).toBe(400);
  });

  it("is kept in memory: many page views, one query", async () => {
    let queries = 0;
    const counting = {
      withSystem: (...args: Parameters<TestDatabase["db"]["withSystem"]>) => {
        queries += 1;
        return t.db.withSystem(...args);
      },
    } as unknown as TestDatabase["db"];
    const service = new HostingService(counting, null);
    await Promise.all([service.current(), service.current()]);
    await service.current();
    expect(queries).toBe(1);
    service.clearCache();
    await service.current();
    expect(queries).toBe(2);
  });
});

describe("its logo", () => {
  const start = (contentType = "image/png", size = 1000) =>
    ops("POST", "/logo/uploads", { contentType, size });

  it("takes pictures only, of a limited size", async () => {
    for (const [type, size] of [
      ["image/svg+xml", 1000],
      ["application/pdf", 1000],
      ["image/png", 2 * 1024 * 1024 + 1],
    ] as const) {
      expect((await start(type, size)).statusCode).toBe(400);
    }
  });

  it("is uploaded, handed to the worker, shown and removed", async () => {
    const res = await start();
    expect(res.statusCode).toBe(201);
    const { logoId, uploadUrl } = res.json<HostingLogoUploadStarted>();
    expect(uploadUrl).toMatch(/^https:\/\/s3\.laganda\.test\//);
    expect((await ops("GET")).json<OpsHostingOrganization>().upload).toEqual({
      id: logoId,
      status: "uploading",
    });
    expect((await ops("POST", `/logo/uploads/${operator}/complete`)).statusCode).toBe(404);
    expect((await ops("POST", `/logo/uploads/${logoId}/complete`)).statusCode).toBe(204);
    // Again: the same answer, one event.
    expect((await ops("POST", `/logo/uploads/${logoId}/complete`)).statusCode).toBe(204);
    expect(
      await admin(`SELECT payload FROM outbox.events WHERE type = 'hosting.logo.uploaded'`),
    ).toEqual([{ payload: { logoId } }]);
    // Not shown before the worker has checked it.
    expect((await seen()).logo).toBeNull();
    expect((await open(`/logo/${logoId}`)).statusCode).toBe(404);

    await admin(
      `UPDATE public.hosting_organizations SET logo_id = upload_id, logo_width = 480,
         logo_height = 120, upload_id = NULL, upload_status = NULL,
         upload_content_type = NULL, upload_size = NULL`,
    );
    expect((await ops("GET")).json<OpsHostingOrganization>()).toMatchObject({
      logo: { id: logoId, width: 480, height: 120 },
      upload: null,
    });

    expect((await ops("DELETE", "/logo")).statusCode).toBe(204);
    expect((await seen()).logo).toBeNull();
    expect(
      await admin(`SELECT payload FROM outbox.events WHERE type = 'hosting.logo.deleted'`),
    ).toEqual([{ payload: { logoId } }]);
    expect(
      (
        await admin<{ action: string }>(
          `SELECT action FROM audit.events WHERE action LIKE 'hosting_logo.%' ORDER BY id`,
        )
      ).map((e) => e.action),
    ).toEqual(["hosting_logo.added", "hosting_logo.removed"]);
  });

  it("is refused by row-level security for others", async () => {
    const refused = await t.db
      .withActor(actor(other), async (tx) => {
        const seenByOthers = await tx.execute(sql`SELECT 1 FROM public.hosting_organizations`);
        expect(seenByOthers.rows).toEqual([]);
        await tx.execute(sql`INSERT INTO public.hosting_organizations (name) VALUES ('x')`);
      })
      .then(
        () => null,
        (error: unknown) => error as Error,
      );
    expect(`${refused?.message} ${String(refused?.cause)}`).toContain("row-level security");
  });
});
