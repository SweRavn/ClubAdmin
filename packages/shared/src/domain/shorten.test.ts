// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { ANNOUNCEMENT_TITLE_MAX, CreateAnnouncementSchema } from "./announcements.ts";
import { clipText, shorten } from "./shorten.ts";

describe("shortening a text with emoji", () => {
  it("leaves a text that fits", () => {
    expect(shorten("Träning 🏐", 10)).toBe("Träning 🏐");
  });

  it("never cuts an emoji in two", () => {
    expect(clipText("Hej 🎉", 5)).toBe("Hej ");
    expect(clipText("a👨‍👩‍👧‍👦b", 8)).toBe("a");
    expect(clipText("a👍🏽b", 4)).toBe("a");
    expect(clipText("🇸🇪🇳🇴", 6)).toBe("🇸🇪");
    expect(clipText("🇸🇪🇳🇴", 3)).toBe("");
    expect(clipText("❤️❤️", 3)).toBe("❤️");
    for (let max = 0; max < 30; max++) {
      const text = clipText("Årsfest 🎉👨‍👩‍👧‍👦 👍🏽 🇸🇪 ❤️", max);
      expect(text.length).toBeLessThanOrEqual(max);
      // Half a character cannot be encoded.
      expect(() => encodeURIComponent(text)).not.toThrow();
    }
  });

  it("puts the dots after a whole word or character", () => {
    expect(shorten("Vi ses på lördag", 8)).toBe("Vi ses…");
    expect(shorten("Fest 🎉🎉", 7)).toBe("Fest…");
  });
});

describe("an announcement with emoji", () => {
  it("is accepted as written, and counted in characters", () => {
    const input = { title: "Årsfest 🎉", body: "Alla 👨‍👩‍👧‍👦 är välkomna ❤️", channels: ["board"] };
    expect(CreateAnnouncementSchema.parse(input)).toMatchObject({
      title: input.title,
      body: input.body,
    });
    const full = "🎉".repeat(ANNOUNCEMENT_TITLE_MAX);
    expect(CreateAnnouncementSchema.safeParse({ ...input, title: full }).success).toBe(true);
    expect(CreateAnnouncementSchema.safeParse({ ...input, title: `${full}🎉` }).success).toBe(
      false,
    );
  });
});
