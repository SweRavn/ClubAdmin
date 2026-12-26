// SPDX-License-Identifier: AGPL-3.0-only
// The training library (P3.13 part A) through the HTTP API: a draft is its
// author's alone, versions never change, a session keeps the exercise it was
// given, the club's leaders read and copy, and an erasure leaves the club's
// exercises without their author.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type PictureUploadStarted,
  type TrainingItem,
  type TrainingItemList,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildClub, buildPerson } from "../../testing/builders.ts";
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
    // Links are only signed here; nothing is uploaded.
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

/** A club with a manager, two leaders of a team and a player. */
async function setting() {
  const club = await buildClub(s);
  const team = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
  const join = async (fn: "member" | "head_coach" | "assistant_coach") => {
    const p = await buildPerson(s);
    await s.memberships.addMember(club.ctx, p.id);
    await s.memberships.addToGroup(club.ctx, team.id, p.id, fn);
    return p;
  };
  const manager = await buildPerson(s);
  await s.memberships.addMember(club.ctx, manager.id);
  await s.roles.assignRole(club.ctx, manager.id, "club_manager");
  const [author, colleague, player] = [
    await join("head_coach"),
    await join("assistant_coach"),
    await join("member"),
  ];
  const items = `/clubs/${club.id}/training-items`;
  const exercise = (title = "Fingerslag", more: object = {}, by: Person = author) =>
    ok<TrainingItem>(by, "POST", items, {
      kind: "exercise",
      title,
      language: "sv",
      instructions: "Slå bollen till varandra.",
      ...more,
    });
  const session = (blocks: object[], by: Person = author) =>
    ok<TrainingItem>(by, "POST", items, {
      kind: "session",
      title: "Tisdag",
      language: "sv",
      minutes: 60,
      blocks,
    });
  const save = (item: TrainingItem, change: object, by: Person = author) =>
    [by, "PUT", `${items}/${item.id}`, { ...bodyOf(item), ...change }] as const;
  const show = (item: TrainingItem, by: Person = author) =>
    ok<TrainingItem>(by, "PATCH", `${items}/${item.id}`, { status: "club" });
  const picture = async (by: Person = author) => {
    const started = await ok<PictureUploadStarted>(
      by,
      "POST",
      `/clubs/${club.id}/training-pictures`,
      {
        contentType: "image/png",
        size: 1000,
      },
    );
    return started.pictureId;
  };
  const uploaded = async (id: string, by: Person = author) =>
    ok(by, "POST", `/clubs/${club.id}/training-pictures/${id}/uploaded`);
  return {
    club,
    manager,
    author,
    colleague,
    player,
    items,
    exercise,
    session,
    save,
    show,
    picture,
    uploaded,
  };
}
/** What the editor sends back: the item as it is. */
const bodyOf = (item: TrainingItem) => ({
  ifVersion: item.versionId,
  ...item.version.content,
  pictures: item.version.pictures.map(({ id, alt }) => ({ id, alt })),
  blocks: item.version.blocks.map((b) => ({
    minutes: b.minutes,
    text: b.text,
    exerciseVersionId: b.exercise?.versionId ?? null,
  })),
});
const audited = async (action: string, resourceId: string) => {
  const { rows } = await t.query<{ n: number }>(
    "admin",
    "SELECT count(*)::int AS n FROM audit.events WHERE action = $1 AND resource_id = $2",
    [action, resourceId],
  );
  return rows[0]!.n;
};
const scalar = async <T>(text: string, values: unknown[] = []) =>
  (await t.query<{ v: T }>("admin", text, values)).rows[0]!.v;

describe("the training library", () => {
  it("keeps a draft to its author until it is shown to the club's leaders", async () => {
    const { author, colleague, manager, player, items, exercise, show, save } = await setting();
    const draft = await exercise();
    expect(draft).toMatchObject({ status: "draft", own: true, canEdit: true });
    expect(draft.author?.id).toBe(author.id);
    // Not even a club manager.
    for (const other of [colleague, manager]) {
      await refused(404, "", other, "GET", `${items}/${draft.id}`);
      await refused(404, "", other, "POST", `${items}/${draft.id}/copies`, {});
      expect((await ok<TrainingItemList>(other, "GET", items)).items).toEqual([]);
    }
    await show(draft);
    expect(await audited("training_item.shown", draft.id)).toBe(1);
    const seen = await ok<TrainingItem>(colleague, "GET", `${items}/${draft.id}`);
    expect(seen).toMatchObject({ status: "club", own: false, canEdit: false });
    // Another leader reads and copies; the author and a manager change it.
    await refused(403, "not_allowed", ...save(seen, { title: "Mitt" }, colleague));
    await refused(403, "not_allowed", colleague, "DELETE", `${items}/${draft.id}`);
    expect((await ok<TrainingItem>(...save(seen, { title: "Bättre" }, manager))).title).toBe(
      "Bättre",
    );
    await refused(403, "", player, "GET", items);
    await refused(403, "", player, "POST", items, { kind: "exercise", title: "X", language: "sv" });
  });

  it("writes a version per save, refuses an old one, and never changes a version", async () => {
    const { exercise, save, items, author } = await setting();
    const first = await exercise();
    const second = await ok<TrainingItem>(...save(first, { instructions: "Räkna slagen." }));
    expect(second.version.number).toBe(2);
    expect(second.versionId).not.toBe(first.versionId);
    await refused(409, "item_changed", ...save(first, { title: "För sent" }));
    expect(
      await scalar<string>(
        "SELECT content->>'instructions' AS v FROM training_item_versions WHERE id = $1",
        [first.versionId],
      ),
    ).toBe("Slå bollen till varandra.");
    // The app's own role cannot change or delete one.
    for (const statement of [
      "UPDATE training_item_versions SET content = '{}'",
      "DELETE FROM training_item_versions",
      "UPDATE training_session_blocks SET minutes = 1",
      "DELETE FROM training_version_pictures",
    ])
      await expect(t.query("app", statement)).rejects.toThrow(/permission denied/);
    // An exercise has no blocks, a session no instructions.
    await refused(
      400,
      "training_parts_invalid",
      ...save(second, { blocks: [{ minutes: 5, text: "Vila" }] }),
    );
    await refused(400, "", author, "POST", items, {
      kind: "session",
      title: "X",
      language: "sv",
      instructions: "X",
    });
  });

  it("keeps the exercise a session was given, and offers the newer one", async () => {
    const { exercise, session, save, show, items, author, colleague } = await setting();
    const first = await exercise();
    const plan = await session([
      { minutes: 10, text: "Samling" },
      { minutes: 20, exerciseVersionId: first.versionId },
    ]);
    const changed = await ok<TrainingItem>(...save(first, { instructions: "Nytt" }));
    const kept = await ok<TrainingItem>(author, "GET", `${items}/${plan.id}`);
    expect(kept.version.blocks).toMatchObject([
      { minutes: 10, text: "Samling", exercise: null },
      {
        minutes: 20,
        exercise: {
          versionId: first.versionId,
          content: { instructions: "Slå bollen till varandra." },
          newerVersionId: changed.versionId,
        },
      },
    ]);
    expect(changed.usedIn).toEqual([{ id: plan.id, title: "Tisdag" }]);
    // Shown: its exercises are shown with it.
    await show(plan);
    expect(await audited("training_item.shown", first.id)).toBe(1);
    expect((await ok<TrainingItem>(colleague, "GET", `${items}/${first.id}`)).status).toBe("club");
    // Somebody else's draft, or a session, is no block.
    const secret = await exercise("Hemlig", {}, colleague);
    for (const exerciseVersionId of [secret.versionId, plan.versionId, uuidv7()])
      await refused(
        400,
        "training_exercise_unknown",
        ...save(kept, { blocks: [{ minutes: 5, exerciseVersionId }] }),
      );
  });

  it("copies to a draft of one's own, with the exercises and pictures", async () => {
    const { exercise, session, show, items, colleague, picture, uploaded } = await setting();
    const id = await picture();
    await uploaded(id);
    const drawn = await exercise("Med bild", { pictures: [{ id, alt: "En triangel" }] });
    const plan = await session([{ minutes: 20, exerciseVersionId: drawn.versionId }]);
    await show(plan);
    const copy = await ok<TrainingItem>(colleague, "POST", `${items}/${plan.id}/copies`, {
      title: "Min tisdag",
    });
    expect(copy).toMatchObject({ status: "draft", own: true, canEdit: true, title: "Min tisdag" });
    expect(copy.version.blocks[0]!.exercise!.versionId).toBe(drawn.versionId);
    const copied = await ok<TrainingItem>(colleague, "POST", `${items}/${drawn.id}/copies`, {});
    expect(copied.version.pictures).toMatchObject([{ id, alt: "En triangel" }]);
  });

  it("deletes an unused draft, archives the rest and takes it back into use", async () => {
    const { exercise, session, show, items, author, colleague } = await setting();
    const unused = await exercise();
    await ok(author, "DELETE", `${items}/${unused.id}`);
    await refused(404, "", author, "GET", `${items}/${unused.id}`);
    expect(await audited("training_item.deleted", unused.id)).toBe(1);

    const used = await exercise();
    const plan = await session([{ minutes: 20, exerciseVersionId: used.versionId }]);
    await ok(author, "DELETE", `${items}/${used.id}`);
    expect(await audited("training_item.archived", used.id)).toBe(1);
    const kept = await ok<TrainingItem>(author, "GET", `${items}/${plan.id}`);
    expect(kept.version.blocks[0]!.exercise!.content.title).toBe("Fingerslag");
    // Archived before anybody else saw it: still the author's alone.
    await refused(404, "", colleague, "GET", `${items}/${used.id}`);
    const list = await ok<TrainingItemList>(author, "GET", items);
    expect(list.items.map((i) => i.id)).toEqual([plan.id]);
    const archive = await ok<TrainingItemList>(author, "GET", `${items}?status=archived`);
    expect(archive.items.map((i) => i.id)).toEqual([used.id]);
    expect((await show(used)).status).toBe("club");
  });

  it("filters and pages the list", async () => {
    const { exercise, show, items, author, colleague } = await setting();
    const young = await exercise("Lek 100%", {
      purpose: "Uppvärmning",
      ageFrom: 6,
      ageTo: 9,
      playersFrom: 4,
      playersTo: 8,
      minutes: 10,
      tags: ["warm_up"],
      profileKey: "volleyball",
    });
    const old = await exercise("Smash", { ageFrom: 13, minutes: 30, language: "en" });
    for (const item of [young, old]) await show(item);
    const ids = async (query: string, by: Person = colleague) =>
      (await ok<TrainingItemList>(by, "GET", `${items}?${query}`)).items.map((i) => i.id);
    expect(await ids("")).toEqual([old.id, young.id]);
    expect(await ids("q=uppvärm")).toEqual([young.id]);
    expect(await ids(`q=${encodeURIComponent("0%")}`)).toEqual([young.id]);
    expect(await ids(`q=${encodeURIComponent("a%h")}`)).toEqual([]);
    expect(await ids("tag=warm_up")).toEqual([young.id]);
    expect(await ids("language=en")).toEqual([old.id]);
    expect(await ids("profileKey=volleyball")).toEqual([young.id]);
    expect(await ids("ageFrom=9&ageTo=10")).toEqual([young.id]);
    expect(await ids("players=12")).toEqual([old.id]);
    expect(await ids("maxMinutes=15")).toEqual([young.id]);
    expect(await ids("kind=session")).toEqual([]);
    const draft = await exercise("Utkast");
    expect(await ids("status=draft")).toEqual([]);
    expect(await ids("status=draft", author)).toEqual([draft.id]);
    const page = await ok<TrainingItemList>(author, "GET", `${items}?limit=2`);
    expect(page.items.map((i) => i.id)).toEqual([draft.id, old.id]);
    expect(await ids(`limit=2&cursor=${page.nextCursor}`, author)).toEqual([young.id]);
  });

  it("takes only one's own uploaded pictures", async () => {
    const { club, items, author, colleague, exercise, picture, uploaded } = await setting();
    const id = await picture();
    const body = {
      kind: "exercise",
      title: "Bild",
      language: "sv",
      pictures: [{ id, alt: "Tre spelare" }],
    };
    // Not uploaded yet.
    await refused(400, "training_picture_unknown", author, "POST", items, body);
    await refused(404, "", colleague, "POST", `/clubs/${club.id}/training-pictures/${id}/uploaded`);
    await uploaded(id);
    await uploaded(id);
    expect(
      await scalar<number>(
        `SELECT count(*)::int AS v FROM outbox.events
         WHERE type = 'training.picture.uploaded' AND payload->>'pictureId' = $1`,
        [id],
      ),
    ).toBe(1);
    await refused(400, "training_picture_unknown", colleague, "POST", items, body);
    const made = await ok<TrainingItem>(author, "POST", items, body);
    expect(made.version.pictures).toMatchObject([
      { id, alt: "Tre spelare", status: "processing", images: null },
    ]);
    const unused = () =>
      scalar<boolean>("SELECT unused_since IS NOT NULL AS v FROM training_pictures WHERE id = $1", [
        id,
      ]);
    expect(await unused()).toBe(false);
    await t.query(
      "admin",
      "UPDATE training_pictures SET status = 'ready', width = 800, height = 500 WHERE id = $1",
      [id],
    );
    const ready = await ok<TrainingItem>(author, "GET", `${items}/${made.id}`);
    expect(ready.version.pictures[0]).toMatchObject({ width: 800, height: 500 });
    expect(ready.version.pictures[0]!.images!.small).toContain(id);
    await ok(author, "DELETE", `${items}/${made.id}`);
    expect(await unused()).toBe(true);
    await exercise();
  });

  it("shows in its texts only the exercise's own pictures (ADR 0088)", async () => {
    const { items, author, colleague, player, exercise, show, save, picture, uploaded } =
      await setting();
    const [id, other] = [await picture(), await picture()];
    await uploaded(id);
    await uploaded(other);
    const inText = (picture: string) => `Så här:\n\n![Två lag](picture:${picture})`;
    // The text and the list say the same, or nothing is saved.
    const body = { kind: "exercise", title: "Bild", language: "sv" };
    const without = await call(author, "POST", items, { ...body, instructions: inText(id) });
    expect(without.statusCode).toBe(400);
    expect(without.json()).toMatchObject({ errors: [{ path: "instructions", code: "custom" }] });
    const made = await exercise("Bild", { instructions: inText(id), pictures: [{ id }] });
    expect(made.version.content.instructions).toBe(inText(id));
    // What the text says is the picture's description too.
    expect(made.version.pictures).toMatchObject([{ id, alt: "Två lag" }]);
    await refused(400, "instructions", ...save(made, { pictures: [] }));
    await refused(400, "variations", ...save(made, { variations: inText(other) }));

    // Another exercise's picture, that this person cannot see, and another club's.
    await refused(400, "training_picture_unknown", colleague, "POST", items, {
      ...body,
      instructions: inText(id),
      pictures: [{ id }],
    });
    const elsewhere = await setting();
    const theirs = await elsewhere.picture();
    await elsewhere.uploaded(theirs);
    await refused(
      400,
      "training_picture_unknown",
      ...save(made, { instructions: inText(theirs), pictures: [{ id: theirs }] }),
    );

    // Whoever may read the exercise gets the picture's links with it; nobody else.
    await t.query(
      "admin",
      "UPDATE training_pictures SET status = 'ready', width = 800, height = 500 WHERE id = $1",
      [id],
    );
    await refused(404, "", colleague, "GET", `${items}/${made.id}`);
    await show(made);
    const read = await ok<TrainingItem>(colleague, "GET", `${items}/${made.id}`);
    expect(read.version.pictures[0]!.images!.large).toContain(id);
    await refused(403, "", player, "GET", `${items}/${made.id}`);
    await refused(
      404,
      "",
      elsewhere.author,
      "GET",
      `/clubs/${elsewhere.club.id}/training-items/${made.id}`,
    );
  });

  it("searches the words of a formatted purpose, not its signs", async () => {
    const { items, author, exercise } = await setting();
    const made = await exercise("Lek", { purpose: "Bli **varma** och glada" });
    const found = await ok<TrainingItemList>(
      author,
      "GET",
      `${items}?status=draft&q=${encodeURIComponent("varma och")}`,
    );
    expect(found.items.map((i) => i.id)).toEqual([made.id]);
  });

  it("forgets the author when the person is erased, and what only they saw", async () => {
    const { exercise, session, show, items, author, colleague } = await setting();
    const shown = await exercise("Klubbens");
    await show(shown);
    const draft = await exercise("Bara min");
    const plan = await session([{ minutes: 20, exerciseVersionId: draft.versionId }]);
    await t.query("admin", "SELECT privacy.erase_person($1, 'test')", [author.id]);
    const left = await ok<TrainingItem>(colleague, "GET", `${items}/${shown.id}`);
    expect(left).toMatchObject({ title: "Klubbens", author: null });
    expect(
      await scalar<number>("SELECT count(*)::int AS v FROM training_items WHERE id = ANY ($1)", [
        [draft.id, plan.id],
      ]),
    ).toBe(0);
    expect(
      await scalar<number>(
        "SELECT count(*)::int AS v FROM training_item_versions WHERE created_by_person_id = $1",
        [author.id],
      ),
    ).toBe(0);
  });
});
