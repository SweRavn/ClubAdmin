// SPDX-License-Identifier: AGPL-3.0-only
// Writing to a group's leaders (P3.33, ADR 0047) through the API: one chat
// with all of them, reused; guardians when a child writes; background
// checks; protected leaders; the club's setting; who may; and "Send message"
// on a profile, which says what the direct chat's endpoint answers.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type ChatDetail,
  type ChatList,
  type ChatPage,
  type ChatSummary,
  type DirectChatAccess,
  type LeadersChat,
  ON_BEHALF_OF_HEADER,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildBackgroundCheck,
  buildClub,
  buildFamily,
  buildPerson,
  type BuiltClub,
  type BuiltFamily,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let club: BuiltClub;
let groupId: string;
let coach: BuiltPerson;
/** Leads the group without a background check. */
let unchecked: BuiltPerson;
/** Leads the group with protected identity. */
let hidden: BuiltPerson;
/** A child who helps to lead it. */
let youngLeader: BuiltFamily;
let kid: BuiltFamily;
let player: BuiltPerson;
let outsider: BuiltPerson;

async function api(
  personId: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  options: { body?: Record<string, unknown>; onBehalfOf?: string } = {},
) {
  const headers: Record<string, string> = { authorization: `Bearer ${await devToken(personId)}` };
  if (options.onBehalfOf) headers[ON_BEHALF_OF_HEADER] = options.onBehalfOf;
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers,
      ...(options.body ? { payload: options.body } : {}),
    } satisfies InjectOptions);
}
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;
const leadersUrl = (group = groupId) => `/clubs/${club.id}/groups/${group}/leaders-chat`;
const canWrite = async (personId: string, group = groupId) => {
  const res = await api(personId, "GET", leadersUrl(group));
  expect(res.statusCode, res.body).toBe(200);
  return res.json<LeadersChat>().canWrite;
};
const open = async (personId: string) => {
  const res = await api(personId, "POST", leadersUrl());
  expect(res.statusCode, res.body).toBe(201);
  return res.json<ChatSummary>();
};
const chatAs = async (personId: string, chatId: string) =>
  (await api(personId, "GET", `/clubs/${club.id}/chats/${chatId}`)).json<ChatDetail>();
/** Why each member the reader may see is in the chat. */
const reasons = (d: ChatDetail): Record<string, string> => {
  const found: Record<string, string> = {};
  for (const m of d.members) if (m.personId) found[m.personId] = m.reason;
  return found;
};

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
  club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["chat"]);
  groupId = (await s.groups.createGroup(club.ctx, { name: "F2015", kind: "team" })).id;
  [coach, unchecked, hidden, player, outsider] = await Promise.all([
    buildPerson(s),
    buildPerson(s),
    buildPerson(s),
    buildPerson(s),
    buildPerson(s),
  ]);
  for (const p of [coach, unchecked, hidden, player, outsider]) {
    await s.memberships.addMember(club.ctx, p.id);
  }
  kid = await buildFamily(s, { club, childBirthDate: "2015-04-01" });
  youngLeader = await buildFamily(s, { club, childBirthDate: "2010-04-01" });
  await s.memberships.addToGroup(club.ctx, groupId, coach.id, "head_coach");
  await s.memberships.addToGroup(club.ctx, groupId, unchecked.id, "assistant_coach");
  await s.memberships.addToGroup(club.ctx, groupId, hidden.id, "assistant_coach");
  await s.memberships.addToGroup(club.ctx, groupId, youngLeader.child.id, "assistant_coach");
  await s.memberships.addToGroup(club.ctx, groupId, player.id, "member");
  await s.memberships.addToGroup(club.ctx, groupId, kid.child.id, "member");
  await buildBackgroundCheck(s, club, coach.id);
  await buildBackgroundCheck(s, club, hidden.id);
  await buildBackgroundCheck(s, club, youngLeader.child.id);
  await t.query("admin", "UPDATE people SET protected_identity = true WHERE id = $1", [hidden.id]);
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

describe("write to the leaders", () => {
  it("a parent reaches every adult leader in one chat, which is used again", async () => {
    expect(await canWrite(kid.guardian.id)).toBe(true);
    const chat = await open(kid.guardian.id);
    expect(chat).toMatchObject({
      kind: "channel",
      name: "Ledarna i F2015",
      visibility: "closed",
      leadersOfGroupId: groupId,
      counterpart: null,
      hasChildren: false,
    });
    const d = await chatAs(kid.guardian.id, chat.id);
    expect(reasons(d)).toEqual({
      [kid.guardian.id]: "creator",
      [coach.id]: "group_leader",
      [unchecked.id]: "group_leader",
    });
    // The protected leader is offered it and not shown; the young leader is
    // not written to by someone else's parent.
    expect(d.hiddenMembers).toBe(1);
    expect(d.can).toMatchObject({ post: true, manage: false });
    expect((await open(kid.guardian.id)).id).toBe(chat.id);

    // Two at the same time make one chat.
    const both = await Promise.all([open(player.id), open(player.id)]);
    expect(both[0].id).toBe(both[1].id);
    expect(both[0].id).not.toBe(chat.id);
  });

  it("the leaders see who writes, cannot leave or manage it, and it is not listed for the group", async () => {
    const chat = await open(kid.guardian.id);
    const mine = (await api(coach.id, "GET", "/me/chats")).json<ChatPage>().items;
    const seen = mine.find((c) => c.id === chat.id)!;
    expect(seen.counterpart).toMatchObject({ kind: "person", person: { id: kid.guardian.id } });
    const d = await chatAs(coach.id, chat.id);
    expect(d.can).toMatchObject({ post: true, leave: false, manage: false });
    const url = `/clubs/${club.id}/chats/${chat.id}`;
    expect(detail(await api(coach.id, "POST", `${url}/leave`))).toBe("chat_default_channel");
    expect((await api(coach.id, "PATCH", url, { body: { name: "Annat" } })).statusCode).toBe(403);
    for (const p of [coach.id, kid.guardian.id]) {
      const list = (
        await api(p, "GET", `/clubs/${club.id}/groups/${groupId}/chats`)
      ).json<ChatList>();
      expect(list.items.map((c) => c.id)).not.toContain(chat.id);
    }
    // Nobody else in the group sees it.
    expect((await api(player.id, "GET", url)).statusCode).toBe(404);
  });

  it("a protected leader is offered what was written, and answers without being named", async () => {
    const chat = await open(kid.guardian.id);
    const mine = (await api(hidden.id, "GET", "/me/chats")).json<ChatPage>().items;
    expect(mine.find((c) => c.id === chat.id)?.membership?.status).toBe("offered");
    const url = `/clubs/${club.id}/chats/${chat.id}`;
    expect((await api(hidden.id, "POST", `${url}/join`)).statusCode).toBe(201);
    const d = await chatAs(kid.guardian.id, chat.id);
    expect(d.members.filter((m) => m.person.kind === "protected")).toEqual([
      expect.objectContaining({ personId: null, reason: "group_leader" }),
    ]);
  });

  it("when a child writes, the guardians join, and leaders without a check are left out", async () => {
    const chat = await open(kid.child.id);
    const d = await chatAs(kid.child.id, chat.id);
    expect(reasons(d)).toMatchObject({
      [kid.child.id]: "creator",
      [coach.id]: "group_leader",
      [youngLeader.child.id]: "group_leader",
      [kid.guardian.id]: "guardian_auto",
      [kid.coGuardian.id]: "guardian_auto",
    });
    expect(reasons(d)[unchecked.id]).toBeUndefined();
    // Every child in it has their guardians in it (rule 1).
    expect(reasons(d)[youngLeader.guardian.id]).toBe("guardian_auto");
    // The leader without a check sees that it exists (rule 4) but does not come in.
    const join = await api(unchecked.id, "POST", `/clubs/${club.id}/chats/${chat.id}/join`);
    expect(detail(join)).toBe("chat_background_check");
  });

  it("follows who leads the group the next time it is opened", async () => {
    const chat = await open(player.id);
    const late = await buildPerson(s);
    await s.memberships.addMember(club.ctx, late.id);
    await s.memberships.addToGroup(club.ctx, groupId, late.id, "assistant_coach");
    await open(player.id);
    expect(reasons(await chatAs(player.id, chat.id))[late.id]).toBe("group_leader");
    await t.query(
      "admin",
      "UPDATE group_memberships SET valid_to = now() WHERE group_id = $1 AND person_id = $2",
      [groupId, late.id],
    );
    await open(player.id);
    expect(reasons(await chatAs(player.id, chat.id))[late.id]).toBeUndefined();
  });

  it("is for those in the group and their guardians, never on behalf of a child", async () => {
    expect(await canWrite(coach.id)).toBe(false);
    expect((await api(coach.id, "POST", leadersUrl())).statusCode).toBe(403);
    expect((await api(outsider.id, "POST", leadersUrl())).statusCode).toBe(403);
    const onBehalf = await api(kid.guardian.id, "POST", leadersUrl(), {
      onBehalfOf: kid.child.id,
    });
    expect(onBehalf.statusCode).toBe(403);
    // Another club's group does not exist here.
    const other = await buildClub(s);
    await subscribeToFeatures(t, [other.id], ["chat"]);
    const theirs = await s.groups.createGroup(other.ctx, { name: "P2015", kind: "team" });
    expect((await api(player.id, "POST", leadersUrl(theirs.id))).statusCode).toBe(404);
    expect(
      (await api(player.id, "POST", `/clubs/${other.id}/groups/${groupId}/leaders-chat`))
        .statusCode,
    ).toBe(404);
  });

  it("is refused for a group without leaders, and when the club has turned it off", async () => {
    const empty = await s.groups.createGroup(club.ctx, { name: "Ny grupp", kind: "team" });
    await s.memberships.addToGroup(club.ctx, empty.id, player.id, "member");
    expect(await canWrite(player.id, empty.id)).toBe(false);
    expect(detail(await api(player.id, "POST", leadersUrl(empty.id)))).toBe(
      "leaders_chat_no_leaders",
    );

    const chat = await open(player.id);
    await s.clubs.updateSettings(club.ctx, { writeToLeaders: false });
    expect(await canWrite(player.id)).toBe(false);
    expect(detail(await api(player.id, "POST", leadersUrl()))).toBe("leaders_chat_off");
    // What was started goes on.
    expect((await chatAs(player.id, chat.id)).can.post).toBe(true);
    await s.clubs.updateSettings(club.ctx, { writeToLeaders: true });
  });

  it("an unused one does not keep a group from being deleted", async () => {
    const wrong = await s.groups.createGroup(club.ctx, { name: "Felskapad", kind: "team" });
    await s.memberships.addToGroup(club.ctx, wrong.id, player.id, "member");
    await s.memberships.addToGroup(club.ctx, wrong.id, coach.id, "head_coach");
    expect((await api(player.id, "POST", leadersUrl(wrong.id))).statusCode).toBe(201);
    await t.query("admin", "DELETE FROM group_memberships WHERE group_id = $1", [wrong.id]);
    await s.groups.deleteGroup(club.ctx, wrong.id);
  });
});

describe("send message on a profile", () => {
  const access = (viewer: string, person: string, onBehalfOf?: string) =>
    api(
      viewer,
      "GET",
      `/clubs/${club.id}/direct-chats/${person}`,
      onBehalfOf ? { onBehalfOf } : {},
    );
  const canWrite = async (viewer: string, person: string) =>
    (await access(viewer, person)).json<DirectChatAccess>().canWrite;
  const direct = async (from: string, to: string) =>
    (await api(from, "POST", `/clubs/${club.id}/direct-chats`, { body: { personId: to } }))
      .statusCode === 201;

  it("says what the API allows", async () => {
    for (const [viewer, person, allowed] of [
      // A parent who is not a member themselves writes to the coach.
      [kid.guardian.id, coach.id, true],
      [coach.id, kid.child.id, true],
      [kid.guardian.id, kid.child.id, true],
      // A leader without a valid check does not write to a child.
      [unchecked.id, kid.child.id, false],
      // An adult who leads nothing does not write to someone else's child.
      [player.id, kid.child.id, false],
    ] as const) {
      expect(await canWrite(viewer, person), `${viewer} → ${person}`).toBe(allowed);
      expect(await direct(viewer, person)).toBe(allowed);
    }
    expect(await canWrite(coach.id, coach.id)).toBe(false);
  });

  it("is never offered on behalf of a child", async () => {
    expect((await access(kid.guardian.id, coach.id, kid.child.id)).statusCode).toBe(403);
  });
});
