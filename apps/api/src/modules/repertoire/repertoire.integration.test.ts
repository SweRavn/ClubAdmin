// SPDX-License-Identifier: AGPL-3.0-only
// Repertoire (P3.23 part B) through the HTTP API: whose works a group uses,
// sheet music only for those who may open it, the order at a concert, and
// what stays when a work is taken out or the tool is off.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type Activity,
  type ActivityDetail,
  type ActivityWorks,
  type AudienceEntryInput,
  uuidv7,
  type Work,
  type WorkList,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { actor, buildClub, buildPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

async function call(
  person: { id: string },
  method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(person.id, { mfa: true })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
async function ok<T>(...args: Parameters<typeof call>): Promise<T> {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return (res.body === "" ? null : res.json()) as T;
}
async function refused(status: number, detail: string, ...args: Parameters<typeof call>) {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBe(status);
  expect(res.body).toContain(detail);
}

/** A section of choirs with one choir in it. */
async function setting() {
  const club = await buildClub(s);
  const manager = await buildPerson(s);
  await s.memberships.addMember(club.ctx, manager.id);
  await s.roles.assignRole(club.ctx, manager.id, "club_manager");
  const section = await s.groups.createGroup(club.ctx, { name: "Körerna", kind: "section" });
  const choir = await s.groups.createGroup(club.ctx, {
    name: "Strandkören",
    kind: "training_group",
    parentGroupId: section.id,
  });
  const join = async (fn: "member" | "head_coach") => {
    const person = await buildPerson(s);
    await s.memberships.addMember(club.ctx, person.id);
    await s.memberships.addToGroup(club.ctx, choir.id, person.id, fn);
    return person;
  };
  const [leader, singer] = [await join("head_coach"), await join("member")];
  await ok(manager, "PUT", `/groups/${section.id}/profile`, { profile: { key: "choir" } });
  const works = `/groups/${choir.id}/works`;
  const add = (title: string, more = {}) => ok<Work>(leader, "POST", works, { title, ...more });
  const concert = () =>
    ok<Activity>(leader, "POST", `/groups/${choir.id}/activities`, {
      kind: "other",
      profileKind: "concert",
      title: "Vårkonsert",
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 90_000_000).toISOString(),
    });
  return { club, manager, section, choir, leader, singer, works, add, concert };
}

describe("a group's works", () => {
  it("are its own and those of the groups above it, in pages; only its own are changed there", async () => {
    const x = await setting();
    const shared = await ok<Work>(x.manager, "POST", `/groups/${x.section.id}/works`, {
      title: "Uti vår hage",
      arranger: "Hugo Alfvén",
      minutes: 3,
    });
    const own = await x.add("Sommarpsalm");
    const first = await ok<WorkList>(x.singer, "GET", `${x.works}?limit=1`);
    expect(first.items.map((w) => w.id)).toEqual([own.id]);
    const second = await ok<WorkList>(
      x.singer,
      "GET",
      `${x.works}?limit=1&cursor=${first.nextCursor}`,
    );
    expect(second).toMatchObject({
      items: [{ id: shared.id, groupId: x.section.id, composer: null, minutes: 3 }],
      nextCursor: null,
    });

    await ok(x.leader, "PATCH", `${x.works}/${own.id}`, { composer: "Waldemar Åhlén" });
    const [changed] = (await ok<WorkList>(x.leader, "GET", x.works)).items;
    expect(changed).toMatchObject({ title: "Sommarpsalm", composer: "Waldemar Åhlén" });
    expect(
      (await call(x.leader, "PATCH", `${x.works}/${shared.id}`, { title: "X" })).statusCode,
    ).toBe(404);
    expect((await call(x.singer, "POST", x.works, { title: "X" })).statusCode).toBe(403);
    const other = await setting();
    expect((await call(other.leader, "GET", x.works)).statusCode).toBe(404);
  });

  it("name the sheet music only to those who may open it, and keep what the editor does not see", async () => {
    const x = await setting();
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "SELECT id FROM roles WHERE club_id = $1 AND template_key = 'club_manager'",
      [x.club.id],
    );
    const document = async (name: string, groupId: string | null, audience: AudienceEntryInput) => {
      const id = uuidv7();
      const folderId = await s.documents.createFolder(
        { ...x.club.ctx, ...actor(x.manager.id) },
        { groupId },
        { name, audience: [audience] },
      );
      await t.query(
        "admin",
        `INSERT INTO documents (id, club_id, folder_id, group_id, name, created_by_person_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, x.club.id, folderId, groupId, name, x.manager.id],
      );
      return id;
    };
    const open = await document("Noter.pdf", x.choir.id, { kind: "group", groupId: x.choir.id });
    const closed = await document("Avtal.pdf", null, {
      kind: "club_role",
      roleId: rows[0]!.id,
    });
    const url = `/groups/${x.choir.id}/works`;
    const work = await ok<Work>(x.manager, "POST", url, {
      title: "Gloria",
      documentIds: [open, closed],
    });
    expect(work.documents.map((d) => d.id).sort()).toEqual([open, closed].sort());
    const seen = async (p: { id: string }) =>
      (await ok<WorkList>(p, "GET", url)).items[0]!.documents.map((d) => d.name);
    expect(await seen(x.singer)).toEqual(["Noter.pdf"]);
    await ok(x.leader, "PATCH", `${url}/${work.id}`, { documentIds: [] });
    expect(await seen(x.manager)).toEqual(["Avtal.pdf"]);
    // Nobody attaches what they may not open.
    await refused(404, "not_found", x.leader, "POST", url, { title: "Y", documentIds: [closed] });
  });
});

describe("what is played at a concert", () => {
  it("has an order, the same work twice too, and keeps works taken out since", async () => {
    const x = await setting();
    const [a, b] = [await x.add("A"), await x.add("B")];
    const concert = await x.concert();
    expect(concert).toMatchObject({ kind: "other", profileKind: "concert" });
    const url = `/activities/${concert.id}/works`;
    const set = (person: { id: string }, ids: string[]) =>
      ok<ActivityWorks>(person, "PUT", url, { items: ids.map((workId) => ({ workId })) });
    await ok(x.leader, "PUT", url, {
      items: [{ workId: b.id }, { workId: a.id, note: "Solo: altarna" }, { workId: b.id }],
    });
    const order = await ok<ActivityWorks>(x.singer, "GET", url);
    expect(order.items.map((i) => [i.work.title, i.note])).toEqual([
      ["B", null],
      ["A", "Solo: altarna"],
      ["B", null],
    ]);
    expect((await call(x.singer, "PUT", url, { items: [] })).statusCode).toBe(403);

    expect((await call(x.leader, "DELETE", `${x.works}/${b.id}`)).statusCode).toBe(204);
    expect((await ok<WorkList>(x.singer, "GET", x.works)).items.map((w) => w.title)).toEqual(["A"]);
    const kept = await set(x.leader, [a.id, b.id]);
    expect(kept.items.map((i) => [i.work.title, i.work.archived])).toEqual([
      ["A", false],
      ["B", true],
    ]);
    await set(x.leader, [a.id]);
    const again = { items: [{ workId: b.id }] };
    await refused(400, "repertoire_work_unknown", x.leader, "PUT", url, again);
    const other = await setting();
    const foreign = { items: [{ workId: (await other.add("C")).id }] };
    await refused(400, "repertoire_work_unknown", x.leader, "PUT", url, foreign);
  });

  it("is still read when the club has turned the tool off, but no longer changed", async () => {
    const x = await setting();
    const work = await x.add("A");
    const concert = await x.concert();
    const url = `/activities/${concert.id}/works`;
    await ok(x.leader, "PUT", url, { items: [{ workId: work.id }] });
    const tools = async () =>
      (await ok<ActivityDetail>(x.singer, "GET", `/activities/${concert.id}`)).tools;
    expect(await tools()).toContain("repertoire");
    await ok(x.manager, "PUT", `/clubs/${x.club.id}/tools/repertoire`, {
      profile: null,
      enabled: false,
    });
    expect(await tools()).not.toContain("repertoire");
    await refused(409, "repertoire_off", x.leader, "PUT", url, { items: [] });
    await refused(409, "repertoire_off", x.leader, "POST", x.works, { title: "B" });
    expect((await ok<ActivityWorks>(x.singer, "GET", url)).items).toHaveLength(1);
  });
});
