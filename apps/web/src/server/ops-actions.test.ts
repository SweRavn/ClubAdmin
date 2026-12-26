// SPDX-License-Identifier: AGPL-3.0-only
// The operator console's forms (P3.26 part B): what each sends to the API,
// that the reason always goes along, and that no address or reason ends up
// in a page's address.
import { describe, expect, it } from "vitest";

import { OPS_ACTIONS } from "./ops-actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const ID = "0199a000-0000-7000-8002-000000000001";
const REASON = "The board wrote on 3 December";
const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries({ reason: REASON, ...values })) {
    for (const v of [value].flat()) data.append(name, v);
  }
  return data;
};
const call = (action: string, values: Record<string, string | string[]>) =>
  OPS_ACTIONS[action]!.call(form(values));
const done = (action: string, values: Record<string, string | string[]>) =>
  OPS_ACTIONS[action]!.done(form(values), null);

describe("operator forms", () => {
  it("send the reason with every action", () => {
    const values = {
      clubId: CLUB,
      requestId: ID,
      invitationId: ID,
      operatorId: ID,
      appletId: ID,
      email: "a@example.org",
      messageId: ID,
      testUserId: ID,
      caseId: ID,
      suspensionId: ID,
    };
    // A draft to the clubs changes nothing for anybody: only sending it says why.
    // A note on a support case is the operators' own (part D).
    const without = [
      ...["create", "save", "clubs", "delete"].map((a) => `ops-message-${a}`),
      "ops-support-note",
    ];
    for (const action of Object.keys(OPS_ACTIONS).filter((a) => !without.includes(a))) {
      const sent = call(action, values) as { body: Record<string, unknown> };
      // A paused automation's reason is the note its maker sees.
      expect([sent.body.reason, sent.body.note], action).toContain(REASON);
    }
  });

  it("send nothing without a real ID", () => {
    for (const action of ["ops-club-access", "ops-club-manager", "ops-club-grace"]) {
      expect(call(action, { clubId: "../people" }), action).toBeNull();
    }
    expect(call("ops-club-manager-resend", { clubId: CLUB, invitationId: "x" })).toBeNull();
    expect(call("ops-operator-end", { operatorId: "x" })).toBeNull();
    expect(call("ops-applet-pause", { appletId: "" })).toBeNull();
  });

  it("never put an address or the reason in the next page's address", () => {
    const values = { clubId: CLUB, email: "anna@example.org" };
    for (const action of [
      "ops-club-manager",
      "ops-sessions-end",
      "ops-operator-appoint",
      "ops-test-user-add",
    ]) {
      expect(done(action, values), action).not.toMatch(/example|board/);
    }
  });

  it("runs failed jobs again, and drops them only with that button", () => {
    const values = { task: "events:deliver", event: "club.created", cause: "mail" };
    expect(call("ops-jobs", { ...values, do: "drop" })).toMatchObject({
      path: "/api/v1/ops/jobs/drop",
    });
    expect(call("ops-jobs", values)).toMatchObject({
      path: "/api/v1/ops/jobs/retry",
      body: { task: "events:deliver", event: "club.created", cause: "mail" },
    });
    expect(call("ops-jobs", { ...values, event: "" })).toMatchObject({ body: { event: null } });
  });

  it("writes a draft in the languages that are filled in, and opens it", () => {
    const values = {
      kind: "news",
      audience: "members",
      clubs: "chosen",
      "title.sv": "Rubrik",
      "body.sv": "Text",
      "title.nb": " ",
    };
    expect(call("ops-message-create", values)).toMatchObject({
      body: {
        kind: "news",
        audience: "members",
        allClubs: false,
        texts: { sv: { title: "Rubrik", body: "Text" } },
      },
    });
    const sent = call("ops-message-create", values) as { body: { texts: object } };
    expect(Object.keys(sent.body.texts)).toEqual(["sv"]);
    const next = (result: unknown) => OPS_ACTIONS["ops-message-create"]!.done(form({}), result);
    expect(next({ id: ID })).toBe(`/ops/messages/${ID}?done=saved`);
    expect(next({ id: "//example.org" })).toBe("/ops/messages");
  });

  it("adds and takes out one club at a time", () => {
    const clubs = (values: Record<string, string>) =>
      (
        call("ops-message-clubs", { messageId: ID, clubIds: CLUB, ...values }) as {
          body: { clubIds: string[] };
        }
      ).body.clubIds;
    expect(clubs({ add: ID })).toEqual([CLUB, ID]);
    expect(clubs({ add: CLUB })).toEqual([CLUB]);
    expect(clubs({ remove: CLUB })).toEqual([]);
  });

  it("sends the version and the numbers that the button showed", () => {
    const values = { messageId: ID, version: "3", clubs: "8", people: "11", concernsMembers: "on" };
    for (const action of ["send", "approve"]) {
      expect(call(`ops-message-${action}`, values)).toEqual({
        path: `/api/v1/ops/platform-messages/${ID}/${action}`,
        method: "POST",
        body: { version: 3, clubs: 8, people: 11, concernsMembers: true, reason: REASON },
      });
    }
  });

  it("gives a volunteer support only, whatever is ticked", () => {
    const values = { email: "a@example.org", label: "Support 2", capabilities: ["clubs", "x"] };
    expect(call("ops-operator-appoint", values)).toMatchObject({
      body: { volunteer: false, capabilities: ["clubs"], agreementSignedOn: null },
    });
    expect(
      call("ops-operator-appoint", {
        ...values,
        volunteer: "on",
        agreementSignedOn: "2026-12-01",
      }),
    ).toMatchObject({
      body: { volunteer: true, capabilities: ["support"], agreementSignedOn: "2026-12-01" },
    });
  });
});
