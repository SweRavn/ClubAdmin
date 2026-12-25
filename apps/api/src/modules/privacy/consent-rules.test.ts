// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  consentRights,
  currentTextVersion,
  giveRefusal,
  mayConfirm,
  waitingFor,
} from "./consent-rules.ts";

const ageRules = { consentAge: 13, ownAccountMinAge: 13, adultAge: 18, publicationAge: 16 };
const now = new Date("2026-11-01T12:00:00Z");
const born = (age: number) => `${2026 - age}-06-01`;
const facts = (age: number | null, extra: Partial<Parameters<typeof consentRights>[1]> = {}) => ({
  purpose: "photo_publication" as const,
  asked: true,
  protected: false,
  birthDate: age === null ? null : born(age),
  ageRules,
  open: false,
  ...extra,
});

describe("consent rules", () => {
  it("a 12-year-old cannot give; their parent can", () => {
    expect(consentRights("self", facts(12), now).mayGive).toBe(false);
    expect(consentRights("guardian", facts(12), now).mayGive).toBe(true);
  });

  it("from 13 the young person decides; the parent may still withdraw until 18", () => {
    expect(consentRights("self", facts(14), now).mayGive).toBe(true);
    expect(consentRights("guardian", facts(14), now).mayGive).toBe(false);
    expect(consentRights("guardian", facts(14, { open: true }), now).mayWithdraw).toBe(true);
    expect(consentRights("guardian", facts(18, { open: true }), now).mayWithdraw).toBe(false);
  });

  it("an unknown birth date counts as an adult", () => {
    expect(consentRights("self", facts(null), now).mayGive).toBe(true);
    expect(consentRights("guardian", facts(null), now).mayGive).toBe(false);
  });

  it("refuses purposes the club does not ask for, and photos of a protected person", () => {
    expect(giveRefusal("self", facts(30, { asked: false }), now)).toBe("consent_purpose_not_asked");
    expect(giveRefusal("admin", facts(30, { protected: true }), now)).toBe(
      "consent_not_applicable",
    );
    expect(
      giveRefusal("self", facts(30, { protected: true, purpose: "marketing" }), now),
    ).toBeNull();
    expect(giveRefusal("self", facts(10), now)).toBe("consent_age_required");
  });

  it("administrators record and withdraw on request", () => {
    expect(consentRights("admin", facts(10), now)).toEqual({ mayGive: true, mayWithdraw: false });
    expect(consentRights("admin", facts(10, { open: true }), now).mayWithdraw).toBe(true);
  });

  it("names the club's latest text or the default", () => {
    expect(currentTextVersion("photo_publication", 2)).toBe("club:2");
    expect(currentTextVersion("photo_publication", null)).toBe("default:1");
  });
});

describe("publication on the club's page (ADR 0077, decision 5)", () => {
  const open = (
    source: "self" | "guardian" | "club_record",
    guardianConfirmed = false,
    withdrawnByGuardian = false,
  ) => ({ open: true, openConsent: { source, guardianConfirmed, withdrawnByGuardian } });
  const name = { purpose: "name_publication" as const };

  it("a guardian's yes from before waits for the young person's own from 13", () => {
    const f = facts(13, { ...name, ...open("guardian") });
    expect(waitingFor(f, now)).toBe("person");
    expect(consentRights("self", f, now)).toEqual({ mayGive: true, mayWithdraw: true });
    expect(consentRights("guardian", f, now).mayGive).toBe(false);
    expect(mayConfirm("guardian", f, now)).toBe(false);
  });

  it.each([
    [12, open("guardian"), null, false],
    [13, open("self"), "guardian", true],
    [15, open("self"), "guardian", true],
    [15, open("club_record"), "guardian", true],
    [15, open("self", true), null, false],
    [16, open("self"), null, false],
    [16, open("self", true, true), "guardian", true],
    [18, open("self", false, true), null, false],
    [18, open("guardian"), "person", false],
    [null, open("self"), "guardian", true],
  ] as const)("at %s with %o the yes missing is %s", (age, consent, missing, confirm) => {
    const f = facts(age, { ...name, ...consent });
    expect(waitingFor(f, now)).toBe(missing);
    expect(mayConfirm("guardian", f, now)).toBe(confirm);
    expect(mayConfirm("self", f, now)).toBe(false);
    expect(mayConfirm("admin", f, now)).toBe(false);
  });

  it("a protected person has nothing to say yes to", () => {
    const f = facts(14, { ...name, ...open("self"), protected: true });
    expect(mayConfirm("guardian", f, now)).toBe(false);
    expect(giveRefusal("self", { ...f }, now)).toBe("consent_not_applicable");
  });

  it("a function in the public contacts is an adult's", () => {
    const f = (age: number | null) => facts(age, { purpose: "contact_publication" });
    expect(giveRefusal("self", f(17), now)).toBe("consent_age_required");
    expect(giveRefusal("admin", f(17), now)).toBe("consent_age_required");
    expect(giveRefusal("self", f(null), now)).toBe("consent_age_required");
    expect(giveRefusal("self", f(18), now)).toBeNull();
  });

  it("the other purposes know no second yes", () => {
    const f = facts(14, { ...open("self"), purpose: "video_publication" });
    expect(waitingFor(f, now)).toBeNull();
  });
});
