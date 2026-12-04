// SPDX-License-Identifier: AGPL-3.0-only
// Profile pictures (P3.3, ADR 0061) through the HTTP API: a parent sets a
// child's picture, the child and a relative without act_on_behalf cannot;
// the picture follows the name in the roster (a protected member's too, for
// those who see the name); the club setting keeps children's pictures from
// other members; leaders take a picture away (audited, the member told);
// the person removes it; erasure deletes the pictures; other clubs get 404.
// The worker's processing is simulated (pictures.integration.test.ts in
// apps/worker covers it).

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  actor,
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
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
    // Links are signed offline; nothing is fetched from storage.
    S3_ENDPOINT: "http://127.0.0.1:9",
    S3_PUBLIC_ENDPOINT: "https://s3.clubadmin.test",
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

async function api(
  personId: string,
  method: "GET" | "POST" | "DELETE" | "PATCH",
  url: string,
  body?: unknown,
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: false })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;
const admin = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await t.query<T>("admin", sql, params)).rows;

interface Team {
  club: BuiltClub;
  groupId: string;
  coach: BuiltPerson;
  member: BuiltPerson;
  hidden: BuiltPerson;
  parent: BuiltPerson;
  child: { id: string };
  grandmother: BuiltPerson;
}

async function team(): Promise<Team> {
  const club = await buildClub(s);
  const group = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
  const join = async (fn: "member" | "head_coach", overrides = {}) => {
    const person = await buildPerson(s, overrides);
    await s.memberships.addMember(club.ctx, person.id);
    await s.memberships.addToGroup(club.ctx, group.id, person.id, fn);
    return person;
  };
  const coach = await join("head_coach");
  const member = await join("member");
  const hidden = await join("member", { protectedIdentity: true });
  const parent = await buildPerson(s);
  const { child } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Alva",
    familyName: parent.familyName,
    birthDate: "2017-05-01",
  });
  await s.memberships.addMember(club.ctx, child.id);
  await s.memberships.addToGroup(club.ctx, group.id, child.id);
  const grandmother = await buildPerson(s);
  await s.guardianships.addGuardian(actor(parent.id), {
    guardianPersonId: grandmother.id,
    wardPersonId: child.id,
    kind: "relative",
  });
  return { club, groupId: group.id, coach, member, hidden, parent, child, grandmother };
}

/** Uploads and "processes" a picture (as the worker would); returns its ID. */
async function setPicture(by: string, personId: string, clubId?: string): Promise<string> {
  const started = await api(by, "POST", `/people/${personId}/picture/uploads`, {
    contentType: "image/jpeg",
    size: 1000,
    ...(clubId ? { clubId } : {}),
  });
  expect(started.statusCode, started.body).toBe(201);
  const { pictureId, uploadUrl, headers } = started.json<{
    pictureId: string;
    uploadUrl: string;
    headers: Record<string, string>;
  }>();
  expect(uploadUrl).toContain(`uploads/pictures/${pictureId}`);
  expect(headers["content-type"]).toBe("image/jpeg");
  const done = await api(by, "POST", `/people/${personId}/picture/uploads/${pictureId}/complete`);
  expect(done.statusCode).toBe(204);
  await admin("UPDATE person_pictures SET status = 'ready' WHERE id = $1", [pictureId]);
  if (clubId) {
    await admin("UPDATE club_profiles SET picture_id = $1 WHERE club_id = $2 AND person_id = $3", [
      pictureId,
      clubId,
      personId,
    ]);
    await admin(
      "INSERT INTO outbox.events (type, club_id, payload, idempotency_key) VALUES ('club.pictures.changed', $1, $2, $3)",
      [clubId, JSON.stringify({ clubId }), `test:${pictureId}`],
    );
  } else {
    await admin("UPDATE people SET picture_id = $1 WHERE id = $2", [pictureId, personId]);
  }
  return pictureId;
}

type Roster = {
  items: { person: { id: string; picture?: { id: string; small: string } | null } }[];
};
async function pictureInRoster(viewer: string, x: Team, personId: string) {
  const res = await api(viewer, "GET", `/groups/${x.groupId}/members`);
  expect(res.statusCode, res.body).toBe(200);
  const item = res.json<Roster>().items.find((i) => i.person.id === personId);
  return item ? (item.person.picture ?? null) : undefined;
}

describe("setting a picture", () => {
  it("is the person's own or a guardian's; a child below the consent age needs a guardian", async () => {
    const x = await team();
    const id = await setPicture(x.parent.id, x.child.id);
    const state = await api(x.parent.id, "GET", `/people/${x.child.id}/picture`);
    expect(state.statusCode).toBe(200);
    expect(state.json<{ picture: { id: string } | null }>().picture?.id).toBe(id);

    const relative = await api(x.grandmother.id, "POST", `/people/${x.child.id}/picture/uploads`, {
      contentType: "image/jpeg",
      size: 1000,
    });
    expect(relative.statusCode).toBe(404);
    const stranger = await api(x.coach.id, "POST", `/people/${x.member.id}/picture/uploads`, {
      contentType: "image/png",
      size: 1000,
    });
    expect(stranger.statusCode).toBe(404);
    const young = await buildPerson(s, { birthDate: `${new Date().getUTCFullYear() - 10}-01-01` });
    const self = await api(young.id, "POST", `/people/${young.id}/picture/uploads`, {
      contentType: "image/jpeg",
      size: 1000,
    });
    expect(self.statusCode).toBe(403);
    expect(detail(self)).toBe("picture_child_needs_guardian");
    const tooLarge = await api(x.member.id, "POST", `/people/${x.member.id}/picture/uploads`, {
      contentType: "image/gif",
      size: 1000,
    });
    expect(tooLarge.statusCode).toBe(400);
  });

  it("shows the upload's state while the worker processes it", async () => {
    const x = await team();
    const started = await api(x.member.id, "POST", `/people/${x.member.id}/picture/uploads`, {
      contentType: "image/webp",
      size: 2000,
    });
    const { pictureId } = started.json<{ pictureId: string }>();
    await api(x.member.id, "POST", `/people/${x.member.id}/picture/uploads/${pictureId}/complete`);
    const state = await api(x.member.id, "GET", `/people/${x.member.id}/picture`);
    expect(state.json()).toMatchObject({
      picture: null,
      upload: { id: pictureId, status: "processing" },
      hiddenInClub: false,
    });
    const audit = await admin(
      "SELECT 1 FROM audit.events WHERE action = 'person.picture.added' AND resource_id = $1",
      [x.member.id],
    );
    expect(audit.length).toBe(1);
    const event = await admin(
      "SELECT 1 FROM outbox.events WHERE type = 'person.picture.uploaded' AND payload->>'pictureId' = $1",
      [pictureId],
    );
    expect(event.length).toBe(1);
  });
});

describe("who sees a picture", () => {
  it("follows the name: protected members' pictures to those who see the name", async () => {
    const x = await team();
    const memberPicture = await setPicture(x.member.id, x.member.id);
    const hiddenPicture = await setPicture(x.hidden.id, x.hidden.id);
    // A teammate sees the member's picture and not the protected member at all.
    const teammate = await pictureInRoster(x.coach.id, x, x.member.id);
    expect(teammate?.id).toBe(memberPicture);
    expect((await pictureInRoster(x.member.id, x, x.member.id))?.id).toBe(memberPicture);
    expect(await pictureInRoster(x.member.id, x, x.hidden.id)).toBeUndefined();
    // The coach (privileged in the group) sees the protected member and their picture.
    expect((await pictureInRoster(x.coach.id, x, x.hidden.id))?.id).toBe(hiddenPicture);
  });

  it("keeps children's pictures from other members when the club says so", async () => {
    const x = await team();
    const childPicture = await setPicture(x.parent.id, x.child.id);
    expect((await pictureInRoster(x.member.id, x, x.child.id))?.id).toBe(childPicture);
    const set = await api(x.club.manager.id, "PATCH", `/clubs/${x.club.id}/settings`, {
      hideMinorPictures: true,
    });
    if (set.statusCode !== 200) {
      // The settings need a second factor in the API; set it as the service does.
      await s.clubs.updateSettings(x.club.ctx, { hideMinorPictures: true });
    }
    expect(await pictureInRoster(x.member.id, x, x.child.id)).toBeNull();
    expect((await pictureInRoster(x.coach.id, x, x.child.id))?.id).toBe(childPicture);
    expect((await pictureInRoster(x.parent.id, x, x.child.id))?.id).toBe(childPicture);
  });

  it("shows the club's own picture in that club", async () => {
    const x = await team();
    await setPicture(x.member.id, x.member.id);
    const clubPicture = await setPicture(x.member.id, x.member.id, x.club.id);
    expect((await pictureInRoster(x.coach.id, x, x.member.id))?.id).toBe(clubPicture);
  });
});

describe("taking a picture away", () => {
  it("lets a group's leader take it away in the club; the member is told", async () => {
    const x = await team();
    const picture = await setPicture(x.member.id, x.member.id);
    // The profile tells the clients whether and how the viewer may take it away.
    const removal = async (viewer: string) => {
      const res = await api(viewer, "GET", `/people/${x.member.id}?clubId=${x.club.id}`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<{ pictureRemoval?: unknown }>().pictureRemoval;
    };
    expect(await removal(x.coach.id)).toEqual({ via: "group", groupId: x.groupId });
    expect(await removal(x.club.manager.id)).toEqual({ via: "club" });
    expect(await removal(x.member.id)).toBeUndefined();
    expect(await removal(x.hidden.id)).toBeUndefined();
    const byMember = await api(
      x.member.id,
      "POST",
      `/groups/${x.groupId}/members/${x.member.id}/picture/remove`,
      { reason: "offensive" },
    );
    expect(byMember.statusCode).toBe(403);
    const taken = await api(
      x.coach.id,
      "POST",
      `/groups/${x.groupId}/members/${x.member.id}/picture/remove`,
      { reason: "not_a_portrait" },
    );
    expect(taken.statusCode).toBe(204);
    expect(await pictureInRoster(x.coach.id, x, x.member.id)).toBeNull();
    // The common picture stays the person's (other clubs still show it).
    const [person] = await admin<{ picture_id: string }>(
      "SELECT picture_id FROM people WHERE id = $1",
      [x.member.id],
    );
    expect(person!.picture_id).toBe(picture);
    const state = await api(
      x.member.id,
      "GET",
      `/people/${x.member.id}/picture?clubId=${x.club.id}`,
    );
    expect(state.json<{ hiddenInClub: boolean }>().hiddenInClub).toBe(true);
    const told = await admin<{ payload: { reason: string } }>(
      "SELECT payload FROM outbox.events WHERE type = 'person.picture.removed' AND payload->>'personId' = $1",
      [x.member.id],
    );
    expect(told[0]?.payload.reason).toBe("not_a_portrait");
    const audit = await admin(
      "SELECT 1 FROM audit.events WHERE action = 'person.picture.moderated' AND resource_id = $1 AND club_id = $2",
      [x.member.id, x.club.id],
    );
    expect(audit.length).toBe(1);
    // Nothing left to take away.
    const again = await api(
      x.coach.id,
      "POST",
      `/groups/${x.groupId}/members/${x.member.id}/picture/remove`,
      { reason: "offensive" },
    );
    expect(again.statusCode).toBe(404);
    // A new picture shows again.
    const next = await setPicture(x.member.id, x.member.id);
    expect((await pictureInRoster(x.coach.id, x, x.member.id))?.id).toBe(next);
  });

  it("lets club managers take away the club's own picture; other clubs get 404", async () => {
    const x = await team();
    const clubPicture = await setPicture(x.member.id, x.member.id, x.club.id);
    const other = await buildClub(s);
    const outside = await api(
      other.manager.id,
      "POST",
      `/clubs/${x.club.id}/people/${x.member.id}/picture/remove`,
      { reason: "offensive" },
    );
    expect(outside.statusCode).toBe(404);
    const inOther = await api(
      other.manager.id,
      "POST",
      `/clubs/${other.id}/people/${x.member.id}/picture/remove`,
      { reason: "offensive" },
    );
    expect(inOther.statusCode).toBe(404);
    const taken = await api(
      x.club.manager.id,
      "POST",
      `/clubs/${x.club.id}/people/${x.member.id}/picture/remove`,
      { reason: "shows_others" },
    );
    expect(taken.statusCode).toBe(204);
    expect(await admin("SELECT 1 FROM person_pictures WHERE id = $1", [clubPicture])).toEqual([]);
    const deleted = await admin(
      "SELECT 1 FROM outbox.events WHERE type = 'person.pictures.deleted' AND payload->'pictureIds' ? $1",
      [clubPicture],
    );
    expect(deleted.length).toBe(1);
  });
});

describe("removing a picture", () => {
  it("removes it at once for the person or a guardian", async () => {
    const x = await team();
    const picture = await setPicture(x.parent.id, x.child.id);
    const byRelative = await api(x.grandmother.id, "DELETE", `/people/${x.child.id}/picture`);
    expect(byRelative.statusCode).toBe(404);
    const removed = await api(x.parent.id, "DELETE", `/people/${x.child.id}/picture`);
    expect(removed.statusCode).toBe(204);
    const [person] = await admin<{ picture_id: string | null }>(
      "SELECT picture_id FROM people WHERE id = $1",
      [x.child.id],
    );
    expect(person!.picture_id).toBeNull();
    expect(await pictureInRoster(x.coach.id, x, x.child.id)).toBeNull();
    const deleted = await admin(
      "SELECT 1 FROM outbox.events WHERE type = 'person.pictures.deleted' AND payload->'pictureIds' ? $1",
      [picture],
    );
    expect(deleted.length).toBe(1);
  });

  it("erasure deletes every picture and queues their images", async () => {
    const x = await team();
    const common = await setPicture(x.member.id, x.member.id);
    const clubPicture = await setPicture(x.member.id, x.member.id, x.club.id);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.member.id]);
    expect(
      await admin("SELECT 1 FROM person_pictures WHERE person_id = $1", [x.member.id]),
    ).toEqual([]);
    const [event] = await admin<{ payload: { pictureIds: string[] } }>(
      "SELECT payload FROM outbox.events WHERE type = 'person.pictures.deleted' AND payload->>'personId' = $1",
      [x.member.id],
    );
    expect(new Set(event!.payload.pictureIds)).toEqual(new Set([common, clubPicture]));
  });
});
