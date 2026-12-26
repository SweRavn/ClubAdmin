// SPDX-License-Identifier: AGPL-3.0-only
// Training content shared between clubs (P3.13 part C, ADR 0078) through the
// HTTP API: every cell of the licence table, what a session takes with it,
// what stays when something is withdrawn, and that no club ever reads
// another's library.

import { sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type ActivityTrainingPlans,
  type PublicTrainingItem,
  type PublicTrainingItemList,
  type SeriesChangeResult,
  type SeriesTrainingPlans,
  type SharedContentReport,
  type SharedContentReportList,
  type SharedTrainingItem,
  type SharedTrainingItemList,
  type TrainingItem,
  type TrainingLicence,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildClub, buildPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { listShared, SHARED_SEARCH_WINDOW } from "./training-sharing.repository.ts";
import { SHARED_PER_DAY } from "./training-sharing.service.ts";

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
    PUBLIC_WEB_URL: "https://web.example.test",
    S3_ENDPOINT: "http://127.0.0.1:1",
    S3_REGION: "garage",
    S3_ACCESS_KEY_ID: "test",
    S3_SECRET_ACCESS_KEY: "test",
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Person = { id: string };
async function call(
  person: Person,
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
/** Somebody without an account. */
const visit = (method: "GET" | "POST", url: string, body?: object) =>
  app.app
    .getHttpAdapter()
    .getInstance()
    .inject({ method, url: `/api/v1${url}`, ...(body ? { payload: body } : {}) } as InjectOptions);
const visited = async <T>(url: string) => {
  const res = await visit("GET", url);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<T>();
};
const visitStatus = async (url: string) => (await visit("GET", url)).statusCode;
const scalar = async <T>(text: string, values: unknown[] = []) =>
  (await t.query<{ v: T }>("admin", text, values)).rows[0]!.v;

/** The database as the club's head coach. */
const as = (x: { club: { id: string }; coach: Person }) =>
  ({ actorKind: "person", clubId: x.club.id, personId: x.coach.id }) as const;
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
/** 1 is Monday. */
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;

/** A club with a head coach, an assistant and a player of a team with a training. */
async function buildSharer() {
  const club = await buildClub(s);
  const team = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
  const join = async (fn: "member" | "head_coach" | "assistant_coach") => {
    const p = await buildPerson(s);
    await s.memberships.addMember(club.ctx, p.id);
    await s.memberships.addToGroup(club.ctx, team.id, p.id, fn);
    return p;
  };
  const [coach, assistant, player] = [
    await join("head_coach"),
    await join("assistant_coach"),
    await join("member"),
  ];
  const items = `/clubs/${club.id}/training-items`;
  const write = (body: object, by: Person = coach) =>
    ok<TrainingItem>(by, "POST", items, { language: "sv", ...body });
  const exercise = (title: string, more: object = {}, by?: Person) =>
    write({ kind: "exercise", title, instructions: "Slå bollen.", ...more }, by);
  const session = (versionIds: string[], title = "Tisdag") =>
    write({
      kind: "session",
      title,
      blocks: versionIds.map((exerciseVersionId) => ({ minutes: 10, exerciseVersionId })),
    });
  const terms = (item: TrainingItem, licence: TrainingLicence) => ({
    ifVersion: item.versionId,
    reach: "clubs",
    licence,
    confirmRights: true,
    confirmNoNames: true,
    confirmPicturesShowNobody: true,
  });
  const sharing = (item: TrainingItem, licence: TrainingLicence, by: Person = coach) =>
    [by, "POST", `${items}/${item.id}/publication`, terms(item, licence)] as const;
  const share = (item: TrainingItem, licence: TrainingLicence = "cc-by-4.0") =>
    ok<TrainingItem>(...sharing(item, licence));
  const withdraw = (item: TrainingItem) => ok(coach, "DELETE", `${items}/${item.id}/publication`);
  const save = (item: TrainingItem, change: object) =>
    ok<TrainingItem>(coach, "PUT", `${items}/${item.id}`, {
      ifVersion: item.versionId,
      ...item.version.content,
      pictures: item.version.pictures.map(({ id, alt }) => ({ id, alt })),
      blocks: item.version.blocks.map((b) => ({
        minutes: b.minutes,
        text: b.text,
        exerciseVersionId: b.exercise?.versionId ?? b.goneVersionId ?? null,
      })),
      ...change,
    });
  const read = (item: { id: string }) => ok<TrainingItem>(coach, "GET", `${items}/${item.id}`);
  const copy = (sharedVersionId: string) =>
    ok<TrainingItem>(coach, "POST", `${items}/from-shared`, { sharedVersionId });
  /** A picture as the worker has made it. */
  const picture = (status = "ready") =>
    scalar<string>(
      `INSERT INTO training_pictures (club_id, content_type, size, status, width, height, uploaded_by_person_id)
       VALUES ($1, 'image/png', 10, $2, 800, 500, $3) RETURNING id AS v`,
      [club.id, status, coach.id],
    );
  const { series } = await ok<SeriesChangeResult>(
    coach,
    "POST",
    `/groups/${team.id}/activity-series`,
    {
      kind: "training",
      title: "Träning",
      startsOn: day(1),
      endsOn: day(60),
      slots: [{ weekday: weekday(day(1)), startTime: "17:00", durationMinutes: 90 }],
    },
  );
  const activityId = await scalar<string>(
    "SELECT id AS v FROM activities WHERE series_id = $1 ORDER BY starts_at LIMIT 1",
    [series.id],
  );
  const plan = `/activities/${activityId}/training-plans`;
  return {
    club,
    series,
    coach,
    assistant,
    player,
    items,
    exercise,
    session,
    terms,
    sharing,
    share,
    withdraw,
    save,
    read,
    copy,
    picture,
    plan,
  };
}
type Sharer = Awaited<ReturnType<typeof buildSharer>>;
const sharedOf = (item: TrainingItem, by: Person) =>
  ok<SharedTrainingItem>(by, "GET", `/shared-training-items/${item.publication!.sharedItemId}`);

describe("sharing training content between clubs", () => {
  it("shows a snapshot to other clubs, and nothing that changes later", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const secret = await a.exercise("Bara för oss");
    const first = await a.exercise("Fingerslag", { purpose: "Riktning" });
    const shared = await a.share(first);
    // Sharing shows a draft to the club's leaders too.
    expect(shared).toMatchObject({
      status: "club",
      canShare: true,
      publication: {
        status: "listed",
        reach: "clubs",
        licence: "cc-by-4.0",
        versionId: first.versionId,
      },
    });
    const seen = await sharedOf(shared, b.coach);
    expect(seen).toMatchObject({
      title: "Fingerslag",
      publisher: a.club.name,
      licence: "cc-by-4.0",
      version: { content: { instructions: "Slå bollen." }, credits: [{ credit: a.club.name }] },
    });
    // No person in it, and neither the club's own item nor its version.
    const text = JSON.stringify(seen);
    for (const id of [a.coach.id, first.id, first.versionId, a.club.id])
      expect(text).not.toContain(id);
    // A changed text is not seen before it is shared again.
    const changed = await a.save(shared, { instructions: "Hemligt" });
    expect(changed.publication!.versionId).toBe(first.versionId);
    expect(JSON.stringify(await sharedOf(shared, b.coach))).not.toContain("Hemligt");
    await refused(409, "item_changed", ...a.sharing(first, "cc-by-4.0"));
    const again = await a.share(changed, "view-only");
    expect(again.publication!.sharedItemId).toBe(shared.publication!.sharedItemId);
    const newer = await sharedOf(shared, b.coach);
    expect(newer).toMatchObject({ licence: "view-only", version: { number: 2 } });
    // The same once more writes nothing.
    await a.share(again, "view-only");
    expect((await sharedOf(shared, b.coach)).versionId).toBe(newer.versionId);
    // Club B's leaders have no way to the item itself.
    for (const id of [first.id, secret.id])
      await refused(404, "", b.coach, "GET", `/clubs/${a.club.id}/training-items/${id}`);
    const rows = await t.db.withTenant(as(b), async (tx) => ({
      items: (await tx.execute(sql`SELECT id FROM training_items WHERE club_id = ${a.club.id}`))
        .rows,
      publications: (
        await tx.execute(sql`SELECT id FROM training_publications WHERE club_id = ${a.club.id}`)
      ).rows,
    }));
    expect(rows).toEqual({ items: [], publications: [] });
  });

  it("lets head coaches and managers share, not other leaders or members", async () => {
    const a = await buildSharer();
    const item = await a.exercise("Kull");
    await a.share(item);
    expect((await ok<TrainingItem>(a.assistant, "GET", `${a.items}/${item.id}`)).canShare).toBe(
      false,
    );
    for (const by of [a.assistant, a.player]) {
      await refused(403, "", ...a.sharing(item, "cc-by-4.0", by));
      await refused(403, "", by, "DELETE", `${a.items}/${item.id}/publication`);
    }
    // Not without the confirmations.
    const body = a.terms(item, "cc-by-4.0");
    for (const change of [
      { confirmRights: false },
      { confirmNoNames: false },
      { reach: "everywhere" },
    ])
      await refused(400, "", a.coach, "POST", `${a.items}/${item.id}/publication`, {
        ...body,
        ...change,
      });
    // Somebody else's draft is not found, whoever asks.
    const draft = await a.exercise("Johans utkast", {}, a.assistant);
    await refused(404, "", ...a.sharing(draft, "cc-by-4.0"));
  });

  it("lets CC BY be read, attached, copied and shared again under any licence", async () => {
    const [a, b, c] = [await buildSharer(), await buildSharer(), await buildSharer()];
    const original = await a.share(await a.exercise("Fingerslag"), "cc-by-4.0");
    const source = await sharedOf(original, b.coach);
    const plan = await ok<ActivityTrainingPlans>(b.coach, "PUT", b.plan, {
      items: [{ versionId: source.versionId, note: "Två nät" }],
    });
    expect(plan.items).toMatchObject([
      {
        note: "Två nät",
        version: {
          id: source.versionId,
          content: { title: "Fingerslag" },
          shared: { publisher: a.club.name, licence: "cc-by-4.0" },
        },
      },
    ]);
    const copy = await b.copy(source.versionId);
    expect(copy).toMatchObject({ status: "draft", own: true, canEdit: true });
    expect(copy.version.credits).toEqual([
      {
        sharedVersionId: source.versionId,
        title: "Fingerslag",
        credit: a.club.name,
        licence: "cc-by-4.0",
        url: `https://web.example.test/shared-training/${source.id}`,
        changed: false,
      },
    ]);
    const changed = await b.save(copy, { title: "Fingerslag för äldre" });
    expect(changed.version.credits).toMatchObject([{ credit: a.club.name, changed: true }]);
    for (const licence of ["cc-by-4.0", "cc-by-sa-4.0", "view-only"] as const) {
      const theirs = await b.share(changed, licence);
      const seen = await sharedOf(theirs, c.coach);
      expect(seen.licence).toBe(licence);
      // The credit is kept, and the club that changed it comes last.
      expect(seen.version.credits).toMatchObject([
        { credit: a.club.name, changed: true },
        { credit: b.club.name, licence },
      ]);
    }
  });

  it("lets CC BY-SA be copied and changed, and shared again under itself only", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const source = await sharedOf(
      await a.share(await a.exercise("Bagger"), "cc-by-sa-4.0"),
      b.coach,
    );
    await ok(b.coach, "PUT", b.plan, { items: [{ versionId: source.versionId }] });
    const copy = await b.save(await b.copy(source.versionId), { title: "Min bagger" });
    for (const licence of ["cc-by-4.0", "view-only"] as const)
      await refused(409, "licence_requires_share_alike", ...b.sharing(copy, licence));
    expect((await b.share(copy, "cc-by-sa-4.0")).publication!.licence).toBe("cc-by-sa-4.0");
  });

  it("lets a view-only item be read and attached, not copied or shared on", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const original = await a.share(await a.exercise("Serve"), "view-only");
    const source = await sharedOf(original, b.coach);
    await ok(b.coach, "PUT", b.plan, { items: [{ versionId: source.versionId }] });
    await refused(409, "licence_forbids_copy", b.coach, "POST", `${b.items}/from-shared`, {
      sharedVersionId: source.versionId,
    });
    // In a session of one's own as a reference, which then stays in the club.
    const session = await b.session([source.versionId]);
    expect(session.version.blocks).toMatchObject([
      { exercise: { itemId: null, content: { title: "Serve" }, shared: { licence: "view-only" } } },
    ]);
    await refused(409, "training_share_part_not_allowed", ...b.sharing(session, "cc-by-4.0"));
    // Taken back: the plan and the session say that it is gone, and keep their place.
    await a.withdraw(original);
    const plan = await ok<ActivityTrainingPlans>(b.coach, "GET", b.plan);
    expect(plan).toMatchObject({ source: "activity", items: [], gone: 1 });
    const left = await b.read(session);
    expect(left.version.blocks).toEqual([
      { minutes: 10, text: null, exercise: null, goneVersionId: source.versionId },
    ]);
    const saved = await b.save(left, { title: "Onsdag" });
    expect(saved.version.blocks[0]!.goneVersionId).toBe(source.versionId);
  });

  it("keeps copies and CC plans when an item is withdrawn, and offers it to nobody else", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const original = await a.share(await a.exercise("Kull"), "cc-by-4.0");
    const source = await sharedOf(original, b.coach);
    const copy = await b.copy(source.versionId);
    await ok(b.coach, "PUT", b.plan, { items: [{ versionId: source.versionId }] });
    await a.withdraw(original);
    await a.withdraw(original);
    expect(
      await scalar<number>(
        `SELECT count(*)::int AS v FROM audit.events
         WHERE action = 'training_item.withdrawn' AND resource_id = $1`,
        [original.id],
      ),
    ).toBe(1);
    expect((await a.read(original)).publication!.status).toBe("withdrawn");
    await refused(404, "", b.coach, "GET", `/shared-training-items/${source.id}`);
    await refused(404, "", b.coach, "POST", `${b.items}/from-shared`, {
      sharedVersionId: source.versionId,
    });
    const other = await b.session([]);
    await refused(400, "training_exercise_unknown", b.coach, "PUT", `${b.items}/${other.id}`, {
      ifVersion: other.versionId,
      title: "X",
      language: "sv",
      blocks: [{ minutes: 5, exerciseVersionId: source.versionId }],
    });
    expect((await b.read(copy)).title).toBe("Kull");
    const plan = await ok<ActivityTrainingPlans>(b.coach, "GET", b.plan);
    expect(plan.items[0]!.version.content.title).toBe("Kull");
    // Offered again as it was.
    await a.share(await a.read(original), "cc-by-4.0");
    expect((await sharedOf(original, b.coach)).versionId).toBe(source.versionId);
  });

  it("shares a session with its own exercises, each under its own licence", async () => {
    const [a, b, c] = [await buildSharer(), await buildSharer(), await buildSharer()];
    const alike = await sharedOf(await a.share(await a.exercise("Lika"), "cc-by-sa-4.0"), b.coach);
    // B's session: an exercise of B's own, a changed copy of A's, and A's as it is.
    const own = await b.exercise("Egen");
    const changed = await b.save(await b.copy(alike.versionId), { title: "Lika, ändrad" });
    const session = await b.session([own.versionId, changed.versionId, alike.versionId]);
    const shared = await b.share(session, "view-only");
    const seen = await sharedOf(shared, c.coach);
    expect(seen).toMatchObject({ kind: "session", licence: "view-only" });
    // The share-alike exercises do not decide the session's licence.
    expect(
      seen.version.blocks.map((block) => [
        block.exercise!.content.title,
        block.exercise!.shared!.publisher,
        block.exercise!.shared!.licence,
      ]),
    ).toEqual([
      ["Egen", b.club.name, "view-only"],
      ["Lika, ändrad", b.club.name, "cc-by-sa-4.0"],
      ["Lika", a.club.name, "cc-by-sa-4.0"],
    ]);
    expect(seen.version.blocks[1]!.exercise!.credits).toMatchObject([
      { credit: a.club.name, changed: true },
      { credit: b.club.name },
    ]);
    // Freed: what was view-only only because of the session follows it.
    const free = await b.share(await b.read(session), "cc-by-4.0");
    const freed = await sharedOf(free, c.coach);
    expect(freed.version.blocks.map((x) => x.exercise!.shared!.licence)).toEqual([
      "cc-by-4.0",
      "cc-by-sa-4.0",
      "cc-by-sa-4.0",
    ]);
    // A copy refers to the exercises, and each can be opened and copied.
    const copy = await c.copy(freed.versionId);
    expect(copy.version.blocks.map((x) => x.exercise!.shared!.publisher)).toEqual([
      b.club.name,
      b.club.name,
      a.club.name,
    ]);
    expect(copy.version.credits).toMatchObject([{ title: "Tisdag", credit: b.club.name }]);
    await c.share(copy, "cc-by-4.0");
  });

  it("does not let an earlier version of an exercise replace a later one", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const first = await a.exercise("Kull");
    const old = await a.session([first.versionId]);
    const second = await a.save(first, { instructions: "Bättre" });
    const both = await a.session([second.versionId, first.versionId], "Båda");
    const seen = await sharedOf(await a.share(both), b.coach);
    const [newer, earlier] = seen.version.blocks.map((x) => x.exercise!);
    expect(newer!.shared!.itemId).toBe(earlier!.shared!.itemId);
    expect(earlier!.content.instructions).toBe("Slå bollen.");
    const item = await a.read(first);
    expect((await sharedOf(item, b.coach)).version.content.instructions).toBe("Bättre");
    expect(earlier!.newerVersionId).toBeNull();
    await a.share(old);
    expect((await sharedOf(item, b.coach)).version.content.instructions).toBe("Bättre");
  });

  it("shares pictures only when they are ready and described, as copies of their own", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const [ready, waiting] = [await a.picture(), await a.picture("processing")];
    const item = await a.exercise("Med bild", { pictures: [{ id: ready }] });
    await refused(409, "training_share_alt_missing", ...a.sharing(item, "cc-by-4.0"));
    const checked = await a.save(item, { pictures: [{ id: waiting, alt: "En triangel" }] });
    await refused(409, "training_share_picture_not_ready", ...a.sharing(checked, "cc-by-4.0"));
    const session = await a.session([checked.versionId]);
    await refused(409, "training_share_picture_not_ready", ...a.sharing(session, "cc-by-4.0"));
    // The picture stands in the text too (ADR 0088): it follows with an ID of its own.
    const inText = (id: string) => `Så här:\n\n![En triangel](picture:${id})`;
    const described = await a.save(checked, {
      purpose: "Bli **varma**",
      instructions: inText(ready),
      pictures: [{ id: ready, alt: "En triangel" }],
    });
    const source = await sharedOf(await a.share(described), b.coach);
    expect(source.version.pictures).toMatchObject([
      { alt: "En triangel", status: "processing", width: 800, images: null },
    ]);
    const sharedPicture = source.version.pictures[0]!.id;
    expect(sharedPicture).not.toBe(ready);
    expect(source.version.content.instructions).toBe(inText(sharedPicture));
    // Searched by its words, not their signs.
    const found = await ok<SharedTrainingItemList>(
      b.coach,
      "GET",
      `/shared-training-items?q=${encodeURIComponent("bli varma")}`,
    );
    expect(found.items.map((i) => i.id)).toEqual([source.id]);
    const copy = await b.copy(source.versionId);
    const copied = copy.version.pictures[0]!;
    expect(copied).toMatchObject({ alt: "En triangel", status: "processing" });
    expect(copy.version.content.instructions).toBe(inText(copied.id));
    const events = await t.query<{ payload: unknown }>(
      "admin",
      `SELECT payload FROM outbox.events WHERE type = 'training.pictures.copied'
       AND payload->>'clubId' = ANY ($1) ORDER BY id`,
      [[a.club.id, b.club.id]],
    );
    expect(events.rows.map((r) => r.payload)).toEqual([
      { clubId: a.club.id, to: "shared", pictures: [{ from: ready, id: sharedPicture }] },
      { clubId: b.club.id, to: "club", pictures: [{ from: sharedPicture, id: copied.id }] },
    ]);
    // Once copied, the shared picture has links of its own.
    await t.query("admin", "UPDATE shared_training_pictures SET status = 'ready' WHERE id = $1", [
      sharedPicture,
    ]);
    const again = await sharedOf(described.publication ? described : await a.read(item), b.coach);
    expect(again.version.pictures[0]!.images!.small).toContain(
      `shared-training-pictures/${sharedPicture}/`,
    );
  });

  it("offers a newer shared version to plans, a series' too, and never applies it", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const shared = await a.share(await a.exercise("Kull"), "view-only");
    const source = await sharedOf(shared, b.coach);
    const url = `/activity-series/${b.series.id}/training-plans`;
    await ok(b.coach, "PUT", url, {
      fromDate: day(1),
      items: [{ versionId: source.versionId }],
    });
    const changed = await a.share(await a.save(shared, { title: "Kull med boll" }), "view-only");
    const plans = await ok<SeriesTrainingPlans>(b.coach, "GET", url);
    const newer = (await sharedOf(changed, b.coach)).versionId;
    expect(plans.periods).toMatchObject([
      { items: [{ versionId: source.versionId, title: "Kull", newerVersionId: newer }] },
    ]);
    await a.withdraw(changed);
    expect((await ok<SeriesTrainingPlans>(b.coach, "GET", url)).periods).toEqual([
      { fromDate: day(1), items: [], gone: 1 },
    ]);
  });

  it("does not let a club show again what an operator has hidden", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const item = await a.share(await a.exercise("Olämplig"));
    const source = await sharedOf(item, b.coach);
    await ok(b.coach, "PUT", b.plan, { items: [{ versionId: source.versionId }] });
    await t.query(
      "admin",
      `UPDATE shared_training_items SET status = 'hidden', hidden_from = 'listed',
         hidden_at = now(), hidden_ground = 'offensive', hidden_reason = 'Kränkande' WHERE id = $1`,
      [source.id],
    );
    // Gone everywhere, also where a Creative Commons licence would have kept it.
    expect(await ok<ActivityTrainingPlans>(b.coach, "GET", b.plan)).toMatchObject({ gone: 1 });
    await refused(404, "", b.coach, "GET", `/shared-training-items/${source.id}`);
    const seen = await a.read(item);
    expect(seen.publication!.status).toBe("hidden");
    await refused(409, "training_share_hidden", ...a.sharing(seen, "cc-by-4.0"));
    // The database refuses it too.
    const { rows } = await t.db.withTenant(as(a), (tx) =>
      tx.execute(sql`
        UPDATE shared_training_items SET status = 'listed' WHERE id = ${source.id} RETURNING id`),
    );
    expect(rows).toEqual([]);
  });

  it("never lets a snapshot be changed, or another club's be written", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const source = await sharedOf(await a.share(await a.exercise("Kull")), b.coach);
    for (const statement of [
      "UPDATE shared_training_versions SET content = '{}'",
      "DELETE FROM shared_training_versions",
      "DELETE FROM shared_training_items",
      "UPDATE shared_training_pictures SET alt = 'X'",
      "UPDATE training_publications SET version_id = id",
    ])
      await expect(t.query("app", statement)).rejects.toThrow(/permission denied/);
    const asB = as(b);
    const { rows } = await t.db.withTenant(asB, (tx) =>
      tx.execute(sql`
        UPDATE shared_training_items SET status = 'withdrawn' WHERE id = ${source.id} RETURNING id`),
    );
    expect(rows).toEqual([]);
    await expect(
      t.db.withTenant(asB, (tx) =>
        tx.execute(sql`
          INSERT INTO shared_training_versions (item_id, number, licence, content, checksum)
          VALUES (${source.id}, 9, 'cc-by-4.0', '{}', repeat('a', 64))`),
      ),
    ).rejects.toThrow();
  });

  it("lists what is shared with filters, a page at a time", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const word = `Zebra${uuidv7().slice(-6)}`;
    const young = await a.share(await a.exercise(`${word} lek`, { ageFrom: 6, ageTo: 9 }));
    const old = await a.share(await a.exercise(`${word} smash`, { ageFrom: 13, language: "en" }));
    const gone = await a.share(await a.exercise(`${word} borta`));
    await a.withdraw(gone);
    const list = (query: string) =>
      ok<SharedTrainingItemList>(b.player, "GET", `/shared-training-items?${query}`);
    const ids = async (query: string) => (await list(query)).items.map((i) => i.id);
    const [youngId, oldId] = [young, old].map((i) => i.publication!.sharedItemId);
    expect(await ids(`q=${word}`)).toEqual([oldId, youngId]);
    expect(await ids(`q=${word}&language=en`)).toEqual([oldId]);
    expect(await ids(`q=${word}&ageFrom=8&ageTo=8`)).toEqual([youngId]);
    expect(await ids("limit=2")).toEqual([oldId, youngId]);
    const page = await list(`q=${word}&limit=1`);
    expect(page.items.map((i) => i.id)).toEqual([oldId]);
    expect(await ids(`q=${word}&limit=1&cursor=${page.nextCursor}`)).toEqual([youngId]);
  });

  it("looks through a bounded number of items, and says where to go on", async () => {
    const a = await buildSharer();
    const source = await sharedOf(await a.share(await a.exercise("Mall")), a.coach);
    const word = "sällsynt";
    // One that matches, below more than a window of others.
    await t.query(
      "admin",
      `WITH n AS (SELECT n, uuidv7() AS id, uuidv7() AS version
                  FROM generate_series(0, $2::int) n),
       v AS (INSERT INTO shared_training_versions (id, item_id, number, licence, content, checksum)
             SELECT version, id, 1, 'cc-by-4.0', '{}', repeat('a', 64) FROM n)
       INSERT INTO shared_training_items (id, publisher_club_id, publisher_name, kind, reach,
         current_version_id, licence, title, language)
       SELECT id, $1, 'Test', 'exercise', 'clubs', version, 'cc-by-4.0',
         CASE WHEN n = 0 THEN 'Sällsynt' ELSE 'Vanlig' END, 'sv' FROM n`,
      [a.club.id, SHARED_SEARCH_WINDOW + 5],
    );
    const search = (cursor?: string | null) =>
      ok<SharedTrainingItemList>(
        a.coach,
        "GET",
        `/shared-training-items?q=${encodeURIComponent(word)}${cursor ? `&cursor=${cursor}` : ""}`,
      );
    const first = await search();
    expect(first.items).toEqual([]);
    expect(first.nextCursor).not.toBeNull();
    const second = await search(first.nextCursor);
    expect(second.items.map((i) => i.title)).toEqual(["Sällsynt"]);
    expect(second.nextCursor).toBeNull();
    // Without a filter a page is read by the index alone.
    const { items } = await t.db.withActor({ actorKind: "person", personId: a.coach.id }, (tx) =>
      listShared(tx, { limit: 2 }, 3),
    );
    expect(items).toHaveLength(3);
    // The day's limit is per club.
    await t.query(
      "admin",
      `WITH v AS (INSERT INTO shared_training_versions (item_id, number, licence, content, checksum)
         SELECT $2, n + 1, 'cc-by-4.0', '{}', repeat('a', 64) FROM generate_series(1, $5::int) n RETURNING id)
       INSERT INTO training_publications (club_id, item_id, version_id, shared_item_id, shared_version_id)
       SELECT $1, i.id, i.current_version_id, $2, v.id FROM v, training_items i
       WHERE i.club_id = $1 AND i.title = $3 AND i.kind = $4`,
      [a.club.id, source.id, "Mall", "exercise", SHARED_PER_DAY - 1],
    );
    await refused(
      429,
      "training_share_limit",
      ...a.sharing(await a.exercise("En till"), "cc-by-4.0"),
    );
  });
});

describe("shared with everyone (part D)", () => {
  const PUBLIC = "/public/training-items";
  let operator: Person;
  beforeAll(async () => {
    operator = await buildPerson(s);
    await t.query("admin", "INSERT INTO platform_operators (person_id) VALUES ($1)", [operator.id]);
    await t.query(
      "admin",
      "INSERT INTO platform_operator_capabilities (person_id, capability) VALUES ($1, 'maintenance')",
      [operator.id],
    );
  });
  const sharePublicly = (a: Sharer, item: TrainingItem, more: object = {}) =>
    ok<TrainingItem>(a.coach, "POST", `${a.items}/${item.id}/publication`, {
      ...a.terms(item, "cc-by-4.0"),
      reach: "public",
      ...more,
    });
  const pageOf = (item: TrainingItem) => `${PUBLIC}/${item.publication!.slug!}`;
  const QUEUE = "/ops/shared-content-reports";
  /** The open report about an item. */
  const reportOf = async (item: TrainingItem) =>
    `${QUEUE}/${await scalar<string>(
      "SELECT id AS v FROM shared_content_reports WHERE shared_item_id = $1 AND status = 'open' LIMIT 1",
      [item.publication!.sharedItemId],
    )}`;
  const decide = (url: string, body: object) =>
    ok(operator, "POST", `${url}/decision`, { reason: "En förklaring", ...body });
  const hiddenEvents = (sharedItemId: string, type: string) =>
    scalar<number>(
      "SELECT count(*)::int AS v FROM outbox.events WHERE type = $2 AND payload->>'sharedItemId' = $1",
      [sharedItemId, type],
    );

  it("is read without an account, and what is for clubs is not", async () => {
    const a = await buildSharer();
    const forClubs = await a.share(await a.exercise("Bara föreningar"));
    expect(forClubs.publication!.slug ?? null).toBeNull();
    const exercise = await a.exercise("Fingerslag på Åsen", { purpose: "Riktning" });
    const session = await sharePublicly(a, await a.session([exercise.versionId], "Öppen tisdag"));
    expect(session.publication).toMatchObject({
      reach: "public",
      slug: expect.stringMatching(/^oppen-tisdag-[0-9a-f]{8}$/) as string,
    });
    const seen = await visited<PublicTrainingItem>(pageOf(session));
    expect(seen).toMatchObject({
      title: "Öppen tisdag",
      publisher: a.club.name,
      licence: "cc-by-4.0",
      version: { blocks: [{ exercise: { content: { title: "Fingerslag på Åsen" } } }] },
    });
    // Neither a person nor the club's own item.
    const text = JSON.stringify(seen);
    for (const id of [a.coach.id, a.club.id, session.id, exercise.id, exercise.versionId])
      expect(text).not.toContain(id);
    // Its exercise has a page of its own.
    const own = await a.read(exercise);
    expect(own.publication).toMatchObject({ reach: "public" });
    expect(await visitStatus(pageOf(own))).toBe(200);
    const { items } = await visited<PublicTrainingItemList>(`${PUBLIC}?limit=50`);
    const titles = items.map((i) => i.title);
    expect(titles).toEqual(expect.arrayContaining(["Öppen tisdag", "Fingerslag på Åsen"]));
    expect(titles).not.toContain("Bara föreningar");
    // The database shows a visitor no more than the pages do.
    const rows = await t.db.withActor({ actorKind: "anonymous" }, async (tx) => ({
      reach: (await tx.execute(sql`SELECT DISTINCT reach FROM shared_training_items`)).rows,
      reports: (await tx.execute(sql`SELECT id FROM shared_content_reports`)).rows,
    }));
    expect(rows).toEqual({ reach: [{ reach: "public" }], reports: [] });
    // Taken back, or for clubs only again, it has no page; the address is the same later.
    await a.share(session);
    expect(await visitStatus(pageOf(session))).toBe(404);
    // Its exercise was shared with everyone, and stays so.
    expect(await visitStatus(pageOf(own))).toBe(200);
    const again = await sharePublicly(a, await a.read(session));
    expect(again.publication!.slug).toBe(session.publication!.slug);
    await a.withdraw(again);
    expect(await visitStatus(pageOf(session))).toBe(404);
  });

  it("does not take another club's exercise further than that club shares it", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const theirs = await a.share(await a.exercise("Kull"));
    const source = await sharedOf(theirs, b.coach);
    const session = await b.session([source.versionId]);
    await refused(
      409,
      "training_share_part_not_public",
      b.coach,
      "POST",
      `${b.items}/${session.id}/publication`,
      { ...b.terms(session, "cc-by-4.0"), reach: "public" },
    );
    await b.share(session);
    await sharePublicly(a, theirs);
    const shared = await sharePublicly(b, await b.read(session));
    // Its credit leads to the page everyone can open.
    const seen = await visited<PublicTrainingItem>(pageOf(shared));
    expect(JSON.stringify(seen.version)).not.toContain("/shared-training/");
  });

  it("asks that pictures show nobody, only when there are pictures", async () => {
    const a = await buildSharer();
    await sharePublicly(a, await a.exercise("Utan bild"), {
      confirmPicturesShowNobody: undefined,
    });
    const pictures = [{ id: await a.picture(), alt: "En triangel" }];
    const drawn = await a.exercise("Med bild", { pictures });
    const session = await a.session([drawn.versionId]);
    for (const item of [drawn, session])
      await refused(
        400,
        "training_share_pictures_unconfirmed",
        a.coach,
        "POST",
        `${a.items}/${item.id}/publication`,
        { ...a.terms(item, "cc-by-4.0"), confirmPicturesShowNobody: undefined },
      );
    const shared = await sharePublicly(a, session, { confirmPicturesShowNobody: true });
    const fields = await scalar<string[]>(
      `SELECT changed_fields AS v FROM audit.events WHERE resource_id = $1
       AND action = 'training_item.shared'`,
      [session.id],
    );
    expect(fields).toContain("confirm_pictures_show_nobody");
    // The page has its own address for the picture; hidden, that is gone at once.
    await t.query("admin", "UPDATE shared_training_pictures SET status = 'ready'");
    const seen = await visited<PublicTrainingItem>(pageOf(shared));
    const [picture] = seen.version.blocks[0]!.exercise!.pictures;
    const at = `/training/${shared.publication!.slug!}/media/${picture!.id}`;
    expect(picture!.images).toEqual({
      small: `https://web.example.test${at}/small`,
      large: `https://web.example.test${at}/large`,
    });
    const file = `${pageOf(shared)}/pictures/${picture!.id}/small`;
    const known = () =>
      app.app
        .getHttpAdapter()
        .getInstance()
        .inject({
          method: "GET",
          url: `/api/v1${file}`,
          headers: { "if-none-match": `"${picture!.id}-small"` },
        });
    const kept = await known();
    expect(kept.statusCode).toBe(304);
    expect(kept.headers["cache-control"]).toBe("no-cache");
    expect(kept.headers["x-robots-tag"]).toContain("noindex");
    // Nor through another item's page.
    const other = await sharePublicly(a, await a.exercise("En annan"));
    expect(await visitStatus(`${pageOf(other)}/pictures/${picture!.id}/small`)).toBe(404);
    const part = await a.read(drawn);
    await ok(a.coach, "POST", `/shared-training-items/${part.publication!.sharedItemId}/reports`, {
      reason: "people",
    });
    await decide(await reportOf(part), { decision: "hide", ground: "people" });
    expect((await known()).statusCode).toBe(404);
    // The session stays, without the exercise.
    const left = await visited<PublicTrainingItem>(pageOf(shared));
    expect(left.version.blocks[0]!.exercise).toBeNull();
  });

  it("lets anyone report, without saying who, and hides nothing by itself", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const item = await sharePublicly(a, await a.exercise("Anmäld"));
    const sharedId = item.publication!.sharedItemId;
    const report = (body: object) => visit("POST", `${pageOf(item)}/reports`, body);
    expect((await report({ reason: "other" })).statusCode).toBe(400);
    expect(
      (await visit("POST", `${PUBLIC}/finns-inte/reports`, { reason: "people" })).statusCode,
    ).toBe(404);
    expect(
      (await report({ reason: "copyright", text: "Min bild", email: "me@example.test" }))
        .statusCode,
    ).toBe(204);
    await ok(b.coach, "POST", `/shared-training-items/${sharedId}/reports`, {
      reason: "dangerous",
    });
    // What is for clubs only is not reported, or found, without an account.
    const { rows } = await t.query<Record<string, unknown>>(
      "admin",
      "SELECT * FROM shared_content_reports WHERE shared_item_id = $1 ORDER BY id",
      [sharedId],
    );
    expect(rows).toMatchObject([
      { reason: "copyright", text: "Min bild", email: "me@example.test", status: "open" },
      { reason: "dangerous", text: null, email: null, status: "open" },
    ]);
    expect(JSON.stringify(rows)).not.toContain(b.coach.id);
    expect(await visitStatus(pageOf(item))).toBe(200);
    // A flood about one item is dropped; the sender is not told.
    await t.query(
      "admin",
      `INSERT INTO shared_content_reports (shared_item_id, reason, locale)
       SELECT $1, 'people', 'sv' FROM generate_series(1, 18)`,
      [sharedId],
    );
    expect((await report({ reason: "people" })).statusCode).toBe(204);
    expect(
      await scalar<number>(
        "SELECT count(*)::int AS v FROM shared_content_reports WHERE shared_item_id = $1",
        [sharedId],
      ),
    ).toBe(20);
    // The operators' queue says that an answer is wanted, not the address.
    const list = await ok<SharedContentReportList>(operator, "GET", `${QUEUE}?limit=50`);
    expect(list.items.find((r) => r.id === rows[0]!.id)).toMatchObject({
      reason: "copyright",
      wantsAnswer: true,
      item: { title: "Anmäld", publisher: a.club.name },
    });
    expect(JSON.stringify(list)).not.toContain("me@example.test");
  });

  it("is hidden with a reason that the club reads, and shown again", async () => {
    const [a, b] = [await buildSharer(), await buildSharer()];
    const exercise = await a.exercise("Fel övning");
    const item = await sharePublicly(a, await a.session([exercise.versionId], "Fel pass"));
    const sharedId = item.publication!.sharedItemId;
    const copy = await b.copy((await sharedOf(item, b.coach)).versionId);
    for (const reason of ["people", "copyright"])
      await visit("POST", `${pageOf(item)}/reports`, { reason, email: "me@example.test" });
    const url = await reportOf(item);
    const detail = await ok<SharedContentReport>(operator, "GET", url);
    expect(detail).toMatchObject({
      openReports: 2,
      item: { title: "Fel pass", hidden: null },
      parts: [{ title: "Fel övning" }],
    });
    await refused(403, "", a.coach, "GET", url);
    // Always a reason, and a ground to hide; nothing outside the session.
    for (const body of [
      { decision: "hide", reason: "Därför" },
      { decision: "hide", ground: "people", reason: " " },
      { decision: "hide", ground: "people", reason: "Därför", itemIds: [uuidv7()] },
    ])
      await refused(400, "", operator, "POST", `${url}/decision`, body);
    await decide(url, {
      decision: "hide",
      ground: "people",
      itemIds: [sharedId, detail.parts[0]!.id],
    });
    await refused(409, "shared_report_decided", operator, "POST", `${url}/decision`, {
      decision: "keep",
      reason: "Nej",
    });
    expect(await visitStatus(pageOf(item))).toBe(404);
    await refused(404, "", b.coach, "GET", `/shared-training-items/${sharedId}`);
    // The club keeps its own, reads why, and cannot share it again.
    const own = await a.read(item);
    expect(own.publication).toMatchObject({
      status: "hidden",
      hidden: { ground: "people", reason: "En förklaring" },
    });
    await refused(409, "training_share_hidden", ...a.sharing(own, "cc-by-4.0"));
    // Another club's copy is its own.
    expect((await b.read(copy)).version.content.title).toBe("Fel pass");
    expect(await hiddenEvents(sharedId, "shared_content.hidden")).toBe(1);
    // Both reports are answered with the decision.
    expect(
      await scalar<number>(
        `SELECT count(*)::int AS v FROM shared_content_reports WHERE shared_item_id = $1
         AND status = 'decided' AND decision = 'hide' AND decision_reason = 'En förklaring'`,
        [sharedId],
      ),
    ).toBe(2);
    expect(
      await scalar<number>(
        `SELECT count(*)::int AS v FROM audit.events
         WHERE action = 'shared_content.hidden' AND resource_id = ANY ($1::uuid[])`,
        [[sharedId, detail.parts[0]!.id]],
      ),
    ).toBe(2);

    // The club objects and is right: as before, for everyone.
    await decide(url, { decision: "restore" });
    expect(await visitStatus(pageOf(item))).toBe(200);
    expect((await a.read(item)).publication).toMatchObject({ status: "listed" });
    expect(await hiddenEvents(sharedId, "shared_content.restored")).toBe(1);
    // The exercise was not chosen, and stays hidden.
    expect((await a.read(exercise)).publication!.status).toBe("hidden");
  });

  it("is kept with a reason, and what a club has taken back stays so when shown again", async () => {
    const a = await buildSharer();
    const item = await sharePublicly(a, await a.exercise("I sin ordning"));
    await visit("POST", `${pageOf(item)}/reports`, { reason: "offensive" });
    await decide(await reportOf(item), { decision: "keep" });
    expect(await visitStatus(pageOf(item))).toBe(200);
    expect(await hiddenEvents(item.publication!.sharedItemId, "shared_content.hidden")).toBe(0);
    await visit("POST", `${pageOf(item)}/reports`, { reason: "dangerous" });
    await a.withdraw(item);
    const url = await reportOf(item);
    await decide(url, { decision: "hide", ground: "dangerous" });
    await decide(url, { decision: "restore" });
    expect((await a.read(item)).publication!.status).toBe("withdrawn");
  });
});
