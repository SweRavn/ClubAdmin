// SPDX-License-Identifier: AGPL-3.0-only
// Sport formats and formations (P3.22, ADR 0072 decision 6): how a match is
// divided, how many are on the pitch, and where. The shipped ones are JSON
// files with exactly the schema of a club's own; their names and positions
// are translated by key (matches.formats.*, matches.positions.*), and the
// text in the files is what a reader without the translation sees.

import { z } from "../zod.ts";
import basketball from "./formats/basketball.json" with { type: "json" };
import floorball from "./formats/floorball.json" with { type: "json" };
import football5 from "./formats/football_5.json" with { type: "json" };
import football7 from "./formats/football_7.json" with { type: "json" };
import football9 from "./formats/football_9.json" with { type: "json" };
import football11 from "./formats/football_11.json" with { type: "json" };
import handball from "./formats/handball.json" with { type: "json" };
import iceHockey from "./formats/ice_hockey.json" with { type: "json" };
import volleyball from "./formats/volleyball.json" with { type: "json" };

/** The drawings of a pitch the apps have. "plain" suits any other sport. */
export const MATCH_PITCHES = [
  "football",
  "floorball",
  "handball",
  "ice_hockey",
  "basketball",
  "volleyball",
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
  .object(formatFields)
  .strict()
  .refine(lengthFitsKind, {
    path: ["periodSeconds"],
    message: "periods in time have a length, sets have none",
  });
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
      .min(2),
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
  volleyball,
].map((file) => ShippedMatchFormatSchema.parse(file));

export const shippedMatchFormat = (key: string): ShippedMatchFormat | undefined =>
  SHIPPED_MATCH_FORMATS.find((f) => f.key === key);

/** A match's own copy: `key` when it is a shipped one (for translation). */
export const MatchFormatCopySchema = z
  .object({ ...formatFields, id: z.uuid().nullable(), key: z.string().max(40).nullable() })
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
