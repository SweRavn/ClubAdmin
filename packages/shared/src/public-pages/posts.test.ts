// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  contactDetails,
  heldReasonShown,
  mentionedIds,
  mentionToken,
  type NamedPerson,
  phoneKey,
  type PictureFacts,
  pictureVerdict,
  possibleNames,
  type PostFacts,
  postVerdict,
  PUBLIC_HELD_REASONS,
  publishAfter,
  typedNames,
  withNames,
} from "./posts.ts";

const ELSA = "0198c8a4-0000-7000-8000-000000000001";
const ALVA = "0198c8a4-0000-7000-8000-000000000002";

describe("who publishes at once (decision 10)", () => {
  const facts: PostFacts = {
    submittedAs: "group",
    minorAuthor: false,
    clubApproves: false,
    approved: false,
    nameInText: false,
    matchNotOver: false,
  };
  it.each<[string, Partial<PostFacts>, string]>([
    ["a coach of the team", {}, "publish"],
    ["somebody who publishes for the club", { submittedAs: "club" }, "publish"],
    ["a score keeper or a member", { submittedAs: "writer" }, "needs_approval"],
    ["a young writer", { submittedAs: "writer", minorAuthor: true }, "minor_author"],
    ["a young leader", { minorAuthor: true }, "minor_author"],
    [
      "a young person with the club's permission",
      { submittedAs: "club", minorAuthor: true },
      "minor_author",
    ],
    ["a coach where the club approves everything", { clubApproves: true }, "club_approves"],
    [
      "the club's own where it approves everything",
      { submittedAs: "club", clubApproves: true },
      "publish",
    ],
    ["a coach who typed a name", { nameInText: true }, "name_in_text"],
    ["a coach during a children's match", { matchNotOver: true }, "match_not_over"],
    [
      "approved",
      {
        submittedAs: "writer",
        minorAuthor: true,
        clubApproves: true,
        nameInText: true,
        approved: true,
      },
      "publish",
    ],
    [
      "approved before the match is over",
      { submittedAs: "writer", approved: true, matchNotOver: true },
      "match_not_over",
    ],
  ])("%s", (_who, change, expected) => {
    const verdict = postVerdict({ ...facts, ...change });
    expect(verdict.result === "publish" ? "publish" : verdict.reason).toBe(expected);
  });
});

describe("what a picture needs (decision 14)", () => {
  const yes = { protected: false, mayBeShown: true, child: false };
  const facts: PictureFacts = {
    ready: true,
    recognisable: "nobody",
    picked: [],
    childPictures: "standing_consent",
    reviewed: false,
    needsApproval: false,
  };
  it.each<[string, Partial<PictureFacts>, string]>([
    ["nobody in it", {}, "show"],
    ["everyone has said yes", { recognisable: "picked", picked: [yes, yes] }, "show"],
    ["not processed", { ready: false }, "not_ready"],
    [
      "one has not said yes",
      { recognisable: "picked", picked: [yes, { ...yes, mayBeShown: false }] },
      "consent_missing",
    ],
    ["nobody left of those picked", { recognisable: "picked" }, "consent_missing"],
    [
      "one is protected",
      { recognisable: "picked", picked: [{ protected: true, mayBeShown: false, child: false }] },
      "protected",
    ],
    [
      "a review does not replace a yes",
      { recognisable: "picked", reviewed: true, picked: [{ ...yes, mayBeShown: false }] },
      "consent_missing",
    ],
    ["others in it", { recognisable: "others" }, "others_recognisable"],
    ["others, and somebody has confirmed", { recognisable: "others", reviewed: true }, "show"],
    [
      "a child where each picture needs a yes",
      { recognisable: "picked", childPictures: "unavailable", picked: [{ ...yes, child: true }] },
      "not_available_in_country",
    ],
    [
      "an adult there",
      { recognisable: "picked", childPictures: "unavailable", picked: [yes] },
      "show",
    ],
    ["the writer may not publish", { needsApproval: true }, "needs_approval"],
    ["and somebody has looked", { needsApproval: true, reviewed: true }, "show"],
  ])("%s", (_what, change, expected) => {
    const verdict = pictureVerdict({ ...facts, ...change });
    expect(verdict.result === "show" ? "show" : verdict.reason).toBe(expected);
  });

  it("nobody is told whether somebody is protected or has not said yes", () => {
    const shown = PUBLIC_HELD_REASONS.map(heldReasonShown);
    expect(shown).not.toContain("protected");
    expect(shown).not.toContain("consent_missing");
    expect(heldReasonShown("protected")).toBe(heldReasonShown("consent_missing"));
  });
});

describe("mentions", () => {
  it("are found once each, and only whole IDs", () => {
    const body = `${mentionToken(ELSA)} och ${mentionToken(ELSA)}, @{x} @{}`;
    expect(mentionedIds(body)).toEqual([ELSA]);
  });
  it("become names, or somebody", () => {
    expect(
      withNames(
        "Mål av @{0} och @{1}. @{1} gjorde två.\n@{} vilade, @{7} med.",
        ["Elsa", null],
        "en spelare",
      ),
    ).toBe(
      "Mål av Elsa och en spelare. En spelare gjorde två.\nEn spelare vilade, en spelare med.",
    );
  });
  it("a name is never markup", () => {
    expect(withNames("@{0}", ["*Elsa* [x](https://a.example)"], "en spelare")).toBe(
      "Elsa x https://a.example",
    );
  });
});

describe("names typed by hand (decision 9)", () => {
  const elsa: NamedPerson = {
    personId: ELSA,
    givenName: "Elsa",
    familyName: "Lindqvist",
    inTeam: true,
    child: true,
    mayBeShown: true,
  };
  const alva: NamedPerson = {
    ...elsa,
    personId: ALVA,
    givenName: "Alva",
    familyName: "Berg",
    mayBeShown: false,
  };
  const check = (body: string, people: NamedPerson[], others: string[] = []) =>
    typedNames({ body, others }, people);

  it("asks about words with a capital letter, with and without a genitive", () => {
    expect(possibleNames("Vi vann. Elsas mål, Anna-Karin räddade allt")).toEqual(
      expect.arrayContaining(["vi", "elsas", "elsa", "anna-karin", "anna", "karin"]),
    );
    expect(possibleNames("räddade allt")).toEqual([]);
  });
  it("holds whoever may not be shown, by one name in the team", () => {
    expect(check("Alva gjorde mål", [alva]).hold).toBe(true);
    expect(check("ALVA!", [alva]).hold).toBe(true);
    expect(check("Bergs mål", [alva]).hold).toBe(true);
    expect(check("Vi vann", [alva], ["Alva jublar"]).hold).toBe(true);
    expect(check("Vi spelade bra", [alva]).hold).toBe(false);
  });
  it("outside the team it takes both names, next to each other", () => {
    const other = { ...alva, inTeam: false };
    expect(check("Alva gjorde mål. Berg var tyst.", [other]).hold).toBe(false);
    expect(check("Tack till Alva Berg", [other]).hold).toBe(true);
    expect(check("Berg Alva", [other]).hold).toBe(true);
  });
  it("a child's family name is always held", () => {
    expect(check("Elsa Lindqvist gjorde mål", [elsa]).hold).toBe(true);
    expect(check("Lindqvist gjorde mål", [elsa]).hold).toBe(true);
    expect(check("Elsa Lindqvist", [{ ...elsa, inTeam: false }]).hold).toBe(true);
  });
  it("a child's first name becomes a mention, so that it can be taken away", () => {
    const found = check("Elsa gjorde mål, Elsas första.", [elsa]);
    expect(found).toEqual({
      hold: false,
      body: `${mentionToken(ELSA)} gjorde mål, ${mentionToken(ELSA)}s första.`,
      linked: [ELSA],
    });
  });
  it("held where that is not certain, or in a title", () => {
    expect(
      check("Elsa gjorde mål", [elsa, { ...elsa, personId: ALVA, familyName: "Ek" }]).hold,
    ).toBe(true);
    expect(check("Vi vann", [elsa], ["Elsa avgjorde"]).hold).toBe(true);
  });
  it("an adult who has said yes may be written", () => {
    const erik = { ...elsa, child: false, givenName: "Erik", familyName: "Ek" };
    expect(check("Erik Ek coachade", [erik])).toMatchObject({ hold: false, linked: [] });
  });
});

it("does not read a mention's ID as a phone number", () => {
  const mention = mentionToken("01a2adba-b3b3-7b19-918a-095800841eba");
  expect(contactDetails(`${mention} gjorde mål`)).toEqual({ emails: [], phones: [] });
  expect(contactDetails(`${mention} 070-123 45 67`).phones).toEqual(["01234567"]);
});

it("finds contact details, not scores or dates", () => {
  expect(
    contactDetails("Ring 070-123 45 67 eller +46 70 123 45 67, mejla Elsa.L@Example.com."),
  ).toEqual({
    emails: ["elsa.l@example.com"],
    phones: ["01234567"],
  });
  expect(phoneKey("+46701234567")).toBe(phoneKey("070-123 45 67"));
  expect(contactDetails("Vi vann 3-0 (0-1) 2026-12-24 kl 10.30")).toEqual({
    emails: [],
    phones: [],
  });
});

it("a children's match is told about when it is over", () => {
  const startsAt = new Date("2026-05-03T10:00:00Z");
  expect(publishAfter({ startsAt, endsAt: new Date("2026-05-03T11:15:00Z") }).toISOString()).toBe(
    "2026-05-03T11:15:00.000Z",
  );
  expect(publishAfter({ startsAt, endsAt: null }).toISOString()).toBe("2026-05-03T12:00:00.000Z");
});
