// SPDX-License-Identifier: AGPL-3.0-only
import { pickText, renderTemplate, variableValues } from "@laganda/server-kit/automations";
import { AUTOMATION_LOCALES, automationTrigger } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { appletsDir, readOfficialApplets } from "./automations.catalogue.ts";
import { Resolver } from "./automations.steps.ts";

const dir = appletsDir();
const applets = dir ? readOfficialApplets(dir) : [];

describe("the official applets", () => {
  it("are found and pass the manifest checks", () => {
    expect(dir).not.toBeNull();
    expect(applets.map((a) => a.key)).toEqual([
      "laganda.background-check-expiring",
      "laganda.cash-desk-contribution-reminder",
      "laganda.forward-federation-news",
      "laganda.grant-deadline-reminder",
      "laganda.new-board-member",
      "laganda.overdue-fee-reminder",
      "laganda.weekly-letter",
      "laganda.welcome-club",
      "laganda.welcome-group",
    ]);
  });

  it.each(applets.map((a) => [a.key, a] as const))(
    "%s has its name, description and every text in sv, en and nb, and they render",
    (_key, manifest) => {
      for (const locale of AUTOMATION_LOCALES) {
        expect(manifest.name[locale]).toBeTruthy();
        expect(manifest.description[locale]).toBeTruthy();
      }
      const resolver = new Resolver(manifest, {}, "sv");
      const vars = variableValues(
        {
          club: "Klubben",
          group: "P12",
          role: "Kassör",
          date: "2027-01-31",
          amountMinor: 50000,
          currency: "SEK",
          link: "/x",
          itemTitle: "Nyhet",
          itemSummary: "Sammanfattning",
          itemLink: "https://www.example.org/1",
          source: "RF",
        },
        "sv",
      );
      for (const step of manifest.steps) {
        const texts = [
          "title" in step ? step.title : undefined,
          "body" in step ? step.body : undefined,
          "description" in step ? step.description : undefined,
        ].filter((t) => t !== undefined);
        for (const text of texts) {
          const value = resolver.text(text);
          for (const locale of AUTOMATION_LOCALES) {
            const picked = pickText(value, locale);
            expect(picked?.locale, `${manifest.key} ${step.action} ${locale}`).toBe(locale);
            const out = renderTemplate(picked!.text, locale, {
              ...vars,
              "person.givenName": "Alva",
            });
            expect(out).not.toMatch(/[{}]/);
          }
        }
      }
      expect(automationTrigger(manifest.trigger.key)).toBeDefined();
    },
  );
});
