// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { PERMISSIONS } from "../permissions.ts";
import {
  AppletManifestSchema,
  AUTOMATION_TRIGGERS,
  AUTOMATION_VARIABLES,
  automationArgument,
  automationTrigger,
} from "./automations.ts";

const welcome = {
  schemaVersion: 1,
  key: "se.clubadmin.welcome-club",
  version: "1.0.0",
  name: { sv: "Välkommen till föreningen", en: "Welcome to the club" },
  description: { sv: "Ett brev till nya medlemmar.", en: "A letter to new members." },
  trigger: { key: "member.joined" },
  parameters: [
    { key: "text", kind: "markdown", label: { sv: "Text", en: "Text" } },
    { key: "nextDay", kind: "boolean", label: { sv: "Nästa dag", en: "The next day" } },
  ],
  steps: [
    { action: "wait", days: 1, at: "18:00", when: "nextDay" },
    {
      action: "message",
      to: "subject",
      welcome: true,
      title: { sv: "Välkommen till {club_name}" },
      body: { param: "text" },
    },
  ],
};

describe("the applet manifest", () => {
  it("accepts a declaration from the catalogues", () => {
    expect(AppletManifestSchema.parse(welcome).steps).toHaveLength(2);
  });

  it("refuses a trigger outside the catalogue", () => {
    const manifest = { ...welcome, trigger: { key: "people.all_changed" } };
    expect(AppletManifestSchema.safeParse(manifest).success).toBe(false);
  });

  it("refuses an action outside the closed list (no code, no webhooks)", () => {
    const manifest = {
      ...welcome,
      steps: [{ action: "webhook", url: "https://example.test", body: { sv: "x" } }],
    };
    expect(AppletManifestSchema.safeParse(manifest).success).toBe(false);
  });

  it("refuses unknown fields anywhere (a script hidden in a step)", () => {
    const manifest = {
      ...welcome,
      steps: [{ ...welcome.steps[1], script: "fetch('https://example.test')" }],
    };
    expect(AppletManifestSchema.safeParse(manifest).success).toBe(false);
  });

  it("needs a text in one language at least", () => {
    const manifest = { ...welcome, name: {} };
    expect(AppletManifestSchema.safeParse(manifest).success).toBe(false);
  });

  it("takes semantic versions and dotted keys only", () => {
    expect(AppletManifestSchema.safeParse({ ...welcome, version: "1.0" }).success).toBe(false);
    expect(AppletManifestSchema.safeParse({ ...welcome, key: "Welcome" }).success).toBe(false);
  });
});

describe("the trigger catalogue", () => {
  it("has unique keys, known variables and permissions", () => {
    const keys = AUTOMATION_TRIGGERS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const trigger of AUTOMATION_TRIGGERS) {
      expect(PERMISSIONS).toContain(trigger.permission);
      for (const variable of trigger.variables) expect(AUTOMATION_VARIABLES).toContain(variable);
      expect(automationTrigger(trigger.key)).toBe(trigger);
    }
  });

  it("offers a person's name only for triggers about a person", () => {
    for (const trigger of AUTOMATION_TRIGGERS) {
      if (!trigger.personSubject) expect(trigger.variables).not.toContain("person.givenName");
    }
  });

  it("writes variables as ICU argument names", () => {
    expect(automationArgument("person.givenName")).toBe("person_givenName");
  });
});
