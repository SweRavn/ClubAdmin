// SPDX-License-Identifier: AGPL-3.0-only
// Sport formats and formations (P3.22, ADR 0072 decision 6): how a match is
// divided, how many are on the pitch, and where. The shipped ones are JSON
// files with exactly the schema of a club's own; their names and positions
// are translated by key (matches.formats.*, matches.positions.*), and the
// text in the files is what a reader without the translation sees.

import { z } from "../zod.ts";
import basketball from "./formats/basketball.json" with { type: "json" };
import beachVolleyball from "./formats/beach_volleyball.json" with { type: "json" };
import floorball from "./formats/floorball.json" with { type: "json" };
import football5 from "./formats/football_5.json" with { type: "json" };
import football7 from "./formats/football_7.json" with { type: "json" };
import football9 from "./formats/football_9.json" with { type: "json" };
import football11 from "./formats/football_11.json" with { type: "json" };
import handball from "./formats/handball.json" with { type: "json" };
import iceHockey from "./formats/ice_hockey.json" with { type: "json" };
import juniorBeach4 from "./formats/junior_beach_4.json" with { type: "json" };
import juniorBeach5 from "./formats/junior_beach_5.json" with { type: "json" };
import kidsvolley1 from "./formats/kidsvolley_1.json" with { type: "json" };
import kidsvolley2 from "./formats/kidsvolley_2.json" with { type: "json" };
import kidsvolley3 from "./formats/kidsvolley_3.json" with { type: "json" };
import volleyball from "./formats/volleyball.json" with { type: "json" };
import volleyball4v4Level4 from "./formats/volleyball_4v4_4.json" with { type: "json" };
import volleyball4v4Level5 from "./formats/volleyball_4v4_5.json" with { type: "json" };
import volleyball4v4Level6 from "./formats/volleyball_4v4_6.json" with { type: "json" };
import volleyball4v4Level7 from "./formats/volleyball_4v4_7.json" with { type: "json" };

/** The drawings of a pitch the apps have. "plain" suits any other sport. */
export const MATCH_PITCHES = [
  "football",
  "floorball",
  "handball",
  "ice_hockey",
  "basketball",
  "volleyball",
  "badminton",
  "beach_volleyball",
  "plain",
] as const;
export type MatchPitch = (typeof MATCH_PITCHES)[number];

export const MATCH_PERIOD_KINDS = ["time", "set"] as const;
export type MatchPeriodKind = (typeof MATCH_PERIOD_KINDS)[number];

export const MAX_ON_PITCH = 20;

/** A place on the pitch: x from left to right, y from the opponent's goal to one's own. */
const place = z.number().min(0).max(1);

export const MatchPositionSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/)
      .describe("Unique in its formation; shipped formations use the position's key"),
    label: z.string().trim().min(1).max(4),
    name: z.string().trim().min(1).max(40),
    x: place,
    y: place,
    goalkeeper: z.boolean().default(false),
  })
  .strict()
  .openapi("MatchPosition");
export type MatchPosition = z.infer<typeof MatchPositionSchema>;

export const MatchPositionsSchema = z
  .array(MatchPositionSchema)
  .min(1)
  .max(MAX_ON_PITCH)
  .refine(
    (all) => new Set(all.map((p) => p.id)).size === all.length,
    "position IDs must be unique",
  );

/**
 * A way to play a form (P3.24): in sets or on time. A form with several asks
 * which one before the match; the match's copy has the one that was chosen,
 * and its periods are that way's.
 */
export const MatchWaySchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    periodKind: z.enum(MATCH_PERIOD_KINDS),
    periodCount: z.number().int().min(1).max(12),
    periodSeconds: z
      .number()
      .int()
      .min(60)
      .max(3 * 3600)
      .nullable(),
    /** What wins a set; null when the rules do not say. */
    points: z.number().int().min(1).max(99).nullable(),
    /** What wins the deciding set. */
    lastPoints: z.number().int().min(1).max(99).nullable(),
    /** By how many a set must be won. */
    lead: z.number().int().min(1).max(9).nullable(),
    /** The sets that win the match; null: all of them are played. */
    setsToWin: z.number().int().min(1).max(12).nullable(),
  })
  .strict()
  .refine((w) => (w.periodKind === "time") === (w.periodSeconds !== null), {
    path: ["periodSeconds"],
    message: "periods in time have a length, sets have none",
  })
  .openapi("MatchWay");
export type MatchWay = z.infer<typeof MatchWaySchema>;

/** Who serves, and how the players change places (P3.24 part B). */
const rotation = z
  .object({
    /** After this many serves in a row by one player the team rotates. */
    maxServes: z.number().int().min(1).max(20).nullable(),
    /** Whoever rests comes in at the serve; otherwise only by substitution. */
    restingRotateIn: z.boolean(),
    lastServerIsBackRow: z.boolean(),
  })
  .strict();

/** Short facts about a form: metres, centimetres and grams. */
const facts = z
  .object({
    courts: z
      .array(
        z.union([
          z.literal("badminton"),
          z
            .object({ length: z.number().min(1).max(200), width: z.number().min(1).max(200) })
            .strict(),
        ]),
      )
      .max(4),
    /** The net's height per class; "all" when there is one height. */
    net: z
      .array(
        z.object({ group: z.string().max(40), cm: z.number().int().min(50).max(400) }).strict(),
      )
      .max(12),
    balls: z
      .array(z.object({ min: z.number().int(), max: z.number().int() }).strict())
      .max(4)
      .describe("Weights in grams"),
  })
  .strict();

/**
 * What a form of a sport says beyond a format (P3.24, ADR 0073 decision 6).
 * All of it is optional: without it, a format is as it was in P3.22.
 */
const formFields = {
  /** The heading it stands under in lists: "kidsvolley", "beach". */
  series: z.string().max(40).optional(),
  /** Fewer than everyone on the court may play. */
  minOnPitch: z.number().int().min(1).max(MAX_ON_PITCH).optional(),
  teamSize: z
    .object({ min: z.number().int().min(1), max: z.number().int().max(50) })
    .strict()
    .optional(),
  /** What one score can be worth; left out: by the sport. */
  scores: z.array(z.number().int().min(1).max(9)).min(1).max(5).optional(),
  rotation: rotation.optional(),
  /** The teams change sides each time this many points have been played in a set. */
  sideChange: z
    .object({ points: z.number().int().min(1), lastPoints: z.number().int().min(1) })
    .strict()
    .optional(),
  facts: facts.optional(),
  /** "sets_only": no points and no tables may be shown in public. */
  publishResults: z.enum(["sets_only"]).optional(),
  /** The country whose federation it comes from. */
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  /** The first and last day it is offered for a match. */
  validFrom: z.iso.date().optional(),
  validUntil: z.iso.date().optional(),
  /** The key of the form that comes after it. */
  replacedBy: z.string().max(40).optional(),
};
const waysField = z
  .array(MatchWaySchema)
  .min(1)
  .max(6)
  .refine((all) => new Set(all.map((w) => w.key)).size === all.length, "a way's key once")
  .optional();

const formatFields = {
  name: z.string().trim().min(1).max(60),
  sport: z.string().trim().min(1).max(50),
  periodKind: z.enum(MATCH_PERIOD_KINDS),
  periodCount: z.number().int().min(1).max(12),
  /** A period's length; null for sets, which end when they are won. */
  periodSeconds: z
    .number()
    .int()
    .min(60)
    .max(3 * 3600)
    .nullable(),
  /** The clock stops at interruptions (net time). Otherwise it runs on, as the referee's. */
  clockStops: z.boolean(),
  playersOnPitch: z.number().int().min(1).max(MAX_ON_PITCH),
  pitch: z.enum(MATCH_PITCHES),
};

const lengthFitsKind = (f: { periodKind: MatchPeriodKind; periodSeconds: number | null }) =>
  (f.periodKind === "time") === (f.periodSeconds !== null);

/** What a format says, without where it came from. */
export const MatchFormatContentSchema = z
  .object({ ...formatFields, ...formFields, ways: waysField })
  .strict()
  .refine(lengthFitsKind, {
    path: ["periodSeconds"],
    message: "periods in time have a length, sets have none",
  })
  .refine(
    ({ ways, ...f }) =>
      !ways ||
      (ways[0]?.periodKind === f.periodKind &&
        ways[0].periodCount === f.periodCount &&
        ways[0].periodSeconds === f.periodSeconds),
    { path: ["ways"], message: "the first way is what the format itself says" },
  );
export type MatchFormatContent = z.infer<typeof MatchFormatContentSchema>;

export const MatchFormationContentSchema = z
  .object({ name: z.string().trim().min(1).max(60), positions: MatchPositionsSchema })
  .strict();
export type MatchFormationContent = z.infer<typeof MatchFormationContentSchema>;

/** A shipped file: a format with its formations, each with a key. */
export const ShippedMatchFormatSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    format: MatchFormatContentSchema,
    formations: z
      .array(
        MatchFormationContentSchema.extend({ key: z.string().regex(/^[a-z][a-z0-9_-]{1,59}$/) }),
      )
      .min(1),
  })
  .strict()
  .refine(
    (f) => f.formations.every((x) => x.positions.length === f.format.playersOnPitch),
    "a formation places everyone on the pitch",
  );
export type ShippedMatchFormat = z.infer<typeof ShippedMatchFormatSchema>;

/** In the order the lists show them. */
export const SHIPPED_MATCH_FORMATS: readonly ShippedMatchFormat[] = [
  football5,
  football7,
  football9,
  football11,
  floorball,
  handball,
  iceHockey,
  basketball,
  kidsvolley1,
  kidsvolley2,
  kidsvolley3,
  volleyball4v4Level4,
  volleyball4v4Level5,
  volleyball4v4Level6,
  volleyball4v4Level7,
  volleyball,
  beachVolleyball,
  juniorBeach4,
  juniorBeach5,
].map((file) => ShippedMatchFormatSchema.parse(file));

export const shippedMatchFormat = (key: string): ShippedMatchFormat | undefined =>
  SHIPPED_MATCH_FORMATS.find((f) => f.key === key);

/** A match's own copy: `key` when it is a shipped one (for translation). */
export const MatchFormatCopySchema = z
  .object({
    ...formatFields,
    ...formFields,
    /** In a list of formats; a match has the one it is played in. */
    ways: waysField,
    way: MatchWaySchema.optional(),
    id: z.uuid().nullable(),
    key: z.string().max(40).nullable(),
  })
  .strict()
  .refine(lengthFitsKind, { path: ["periodSeconds"], message: "periods in time have a length" })
  .openapi("MatchFormatCopy");
export type MatchFormatCopy = z.infer<typeof MatchFormatCopySchema>;

export const MatchFormationCopySchema = z
  .object({
    id: z.uuid().nullable(),
    key: z.string().max(60).nullable(),
    name: z.string().trim().min(1).max(60),
    positions: MatchPositionsSchema,
  })
  .strict()
  .openapi("MatchFormationCopy");
export type MatchFormationCopy = z.infer<typeof MatchFormationCopySchema>;

/**
 * A format played one way: what a match keeps. Without a key, the first
 * way; null when the format has no such way.
 */
export function inWay(format: MatchFormatCopy, key?: string | null): MatchFormatCopy | null {
  const { ways, ...rest } = format;
  if (!ways) return key ? null : format;
  const way = key ? ways.find((w) => w.key === key) : ways[0];
  if (!way) return null;
  const { periodKind, periodCount, periodSeconds } = way;
  return { ...rest, periodKind, periodCount, periodSeconds, way };
}

/** Whether a form can be chosen for a match that day (a replaced one cannot). */
export const offeredOn = (
  format: Pick<MatchFormatCopy, "validFrom" | "validUntil">,
  date: string,
): boolean =>
  (!format.validFrom || format.validFrom <= date) &&
  (!format.validUntil || date <= format.validUntil);

/** The form to choose instead of one that is no longer offered: the last in the chain that is. */
export function successorOf<T extends { format: MatchFormatCopy }>(
  all: readonly T[],
  format: MatchFormatCopy,
  date: string,
): T | null {
  const seen = new Set<string>();
  let next = format.replacedBy;
  while (next && !seen.has(next)) {
    seen.add(next);
    const entry = all.find((f) => f.format.key === next);
    if (!entry) return null;
    if (offeredOn(entry.format, date)) return entry;
    next = entry.format.replacedBy;
  }
  return null;
}
