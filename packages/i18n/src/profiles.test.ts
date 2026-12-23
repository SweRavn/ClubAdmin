// SPDX-License-Identifier: AGPL-3.0-only
import { isOwnProfileKey, OwnProfileContentSchema, SHIPPED_PROFILES } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { format, SUPPORTED_LOCALES } from "./index.ts";
import {
  activityKindName,
  copiedProfile,
  fieldValueText,
  profileName,
  profileWord,
} from "./profiles.ts";

const say = (locale: (typeof SUPPORTED_LOCALES)[number]) => (key: string) =>
  format(locale, key as Parameters<typeof format>[1]);

describe.each(SUPPORTED_LOCALES)("activity profiles in %s", (locale) => {
  const t = say(locale);
  it("has texts for every shipped profile, and a copy is the club's own", () => {
    for (const { key, content } of SHIPPED_PROFILES) {
      // The fallback shows when a text is missing.
      const missing = "missing!";
      expect(profileName(t, { key, name: missing })).not.toBe(missing);
      for (const kind of content.kinds) {
        const name = activityKindName(t, {
          kind: kind.base,
          kindLabel: missing,
          profileKind: kind.key,
        });
        expect(name, `${key}.${kind.key}`).not.toBe(missing);
      }
      const copy = copiedProfile(t, { key, content });
      expect(OwnProfileContentSchema.safeParse(copy).success, key).toBe(true);
      expect([...copy.kinds, ...copy.fields].every((x) => isOwnProfileKey(x.key))).toBe(true);
    }
  });
});

it("a club's own texts are shown as written, and an unknown kind as it came", () => {
  const t = say("en");
  expect(profileName(t, { key: null, name: "Boule" })).toBe("Boule");
  expect(
    profileWord(
      t,
      { member: { key: null, one: "Kastare", many: "Kastare" }, leader: null, part: null },
      "member",
    ),
  ).toEqual({ one: "Kastare", many: "Kastare" });
  expect(
    activityKindName(t, { kind: "other", kindLabel: "Framtid", profileKind: "not_known_yet" }),
  ).toBe("Framtid");
  expect(activityKindName(t, { kind: "match" })).toBe("Match");
});

it("a detail as text", () => {
  const t = say("en");
  const field = {
    key: "own_a",
    name: "A",
    on: "member",
    type: "choice",
    readers: "group",
    choices: [{ key: "own_x", name: "Höger" }],
  } as const;
  const text = (type: string, value: string | number | boolean) =>
    fieldValueText(
      t,
      { ...field, choices: [...field.choices], type: type as "choice" },
      value,
      (d) => `d${d}`,
    );
  expect(text("choice", "own_x")).toBe("Höger");
  expect(text("yes_no", true)).toBe("Yes");
  expect(text("date", "2027-01-02")).toBe("d2027-01-02");
  expect(text("number", 7)).toBe("7");
});
