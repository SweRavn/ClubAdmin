// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles (P3.23, ADR 0073): what is special about an activity.
// The shipped ones are JSON files with exactly the schema of a club's own.
// Their words, kinds and names are translated by key (profiles.*), and the
// text in the files is what a reader without the translation sees. A club's
// own texts are in one language, as the club wrote them, and their keys start
// with `own_`, so that they are never mistaken for a shipped one's.

import { ACTIVITY_KINDS } from "../domain/activities.ts";
import { z } from "../zod.ts";
import { PROFILE_FIELDS_MAX, ProfileFieldSchema } from "./fields.ts";
import basketball from "./shipped/basketball.json" with { type: "json" };
import choir from "./shipped/choir.json" with { type: "json" };
import floorball from "./shipped/floorball.json" with { type: "json" };
import football from "./shipped/football.json" with { type: "json" };
import general from "./shipped/general.json" with { type: "json" };
import handball from "./shipped/handball.json" with { type: "json" };
import iceHockey from "./shipped/ice_hockey.json" with { type: "json" };
import musicTeaching from "./shipped/music_teaching.json" with { type: "json" };
import orchestra from "./shipped/orchestra.json" with { type: "json" };
import scoutTroop from "./shipped/scout_troop.json" with { type: "json" };
import sport from "./shipped/sport.json" with { type: "json" };
import volleyball from "./shipped/volleyball.json" with { type: "json" };
import { ACTIVITY_TOOL_KEYS } from "./tools.ts";

/** What profiles have in common; the order the lists show them in. */
export const PROFILE_FAMILIES = ["general", "sport", "music", "scouting"] as const;
export type ProfileFamily = (typeof PROFILE_FAMILIES)[number];

/** Everyone's profile until another is chosen. */
export const GENERAL_PROFILE = "general";

/** How many profiles a club can make, and what one can hold. */
export const CLUB_PROFILES_MAX = 50;
export const PROFILE_KINDS_MAX = 12;

const OWN = "own_";
/** A key of a club's own profile; its text is shown as it is. */
export const isOwnProfileKey = (key: string): boolean => key.startsWith(OWN);

const key = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
const text = (max: number) => z.string().trim().min(1).max(max);

/** `key`: the shipped word it is (profiles.wordOne, profiles.wordMany); null in a club's own. */
export const ProfileWordSchema = z
  .object({ key: key.nullable(), one: text(30), many: text(30) })
  .strict()
  .openapi("ProfileWord");
export type ProfileWord = z.infer<typeof ProfileWordSchema>;

/** What a member, a leader and a part of the group are called; null: the common word. */
export const PROFILE_WORDS = ["member", "leader", "part"] as const;
export const ProfileWordsSchema = z
  .object({
    member: ProfileWordSchema.nullable(),
    leader: ProfileWordSchema.nullable(),
    part: ProfileWordSchema.nullable(),
  })
  .strict()
  .openapi("ProfileWords");
export type ProfileWords = z.infer<typeof ProfileWordsSchema>;

/** An activity kind of its own. The base kind decides how it behaves. */
export const ProfileKindSchema = z
  .object({ key, name: text(60), base: z.enum(ACTIVITY_KINDS) })
  .strict()
  .openapi("ProfileKind");
export type ProfileKind = z.infer<typeof ProfileKindSchema>;

const once = (items: readonly { key: string }[]) =>
  new Set(items.map((i) => i.key)).size === items.length;

export const ActivityProfileContentSchema = z
  .object({
    family: z.enum(PROFILE_FAMILIES),
    name: text(60),
    /** The text `groups.sport` gets when the profile is chosen; null: left alone. */
    sport: text(50).nullable().default(null),
    words: ProfileWordsSchema,
    kinds: z.array(ProfileKindSchema).max(PROFILE_KINDS_MAX).refine(once, "a kind once"),
    fields: z.array(ProfileFieldSchema).max(PROFILE_FIELDS_MAX).refine(once, "a field once"),
    /** The tools it offers. A club turns each on and off. */
    tools: z
      .array(z.enum(ACTIVITY_TOOL_KEYS))
      .refine((t) => new Set(t).size === t.length, "a tool once"),
  })
  .strict()
  .openapi("ActivityProfileContent");
export type ActivityProfileContent = z.infer<typeof ActivityProfileContentSchema>;

/** A club's own: no key and no word of it can be taken for a shipped one. */
export const OwnProfileContentSchema = ActivityProfileContentSchema.refine(
  (c) =>
    [...c.kinds, ...c.fields, ...c.fields.flatMap((f) => f.choices)].every((x) =>
      isOwnProfileKey(x.key),
    ) && PROFILE_WORDS.every((w) => !c.words[w]?.key),
  "a club's own keys start with own_",
);
export type OwnProfileContent = z.infer<typeof OwnProfileContentSchema>;

export const ShippedProfileSchema = z
  .object({ key, content: ActivityProfileContentSchema })
  .strict()
  .refine(
    (p) =>
      ![p.key, ...[...p.content.kinds, ...p.content.fields].map((x) => x.key)].some(
        isOwnProfileKey,
      ) && PROFILE_WORDS.every((w) => p.content.words[w]?.key !== null),
    "shipped texts have keys of their own",
  );
export type ShippedProfile = z.infer<typeof ShippedProfileSchema>;

/** In the order the lists show them. */
export const SHIPPED_PROFILES: readonly ShippedProfile[] = [
  general,
  sport,
  football,
  floorball,
  handball,
  iceHockey,
  basketball,
  volleyball,
  choir,
  orchestra,
  musicTeaching,
  scoutTroop,
].map((file) => ShippedProfileSchema.parse(file));

export const shippedProfile = (profileKey: string): ShippedProfile | undefined =>
  SHIPPED_PROFILES.find((p) => p.key === profileKey);

/** Which profile: a shipped one's key or a club's own by ID. */
export const ProfileReferenceSchema = z
  .union([z.object({ key }).strict(), z.object({ id: z.uuid() }).strict()])
  .openapi("ProfileReference");
export type ProfileReference = z.infer<typeof ProfileReferenceSchema>;
