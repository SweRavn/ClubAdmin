// SPDX-License-Identifier: AGPL-3.0-only
// Match documentation (P3.22, ADR 0072): what the API takes and answers.
// The event types and everything computed from them are in src/matches.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { MATCH_TOOL_KEYS } from "../matches/events.ts";
import {
  MatchFormatContentSchema,
  MatchFormatCopySchema,
  MatchFormationContentSchema,
  MatchFormationCopySchema,
  MatchPositionsSchema,
} from "../matches/formats.ts";
import { z } from "../zod.ts";

/** How many formats, and formations per format, a club can have. */
export const MATCH_FORMATS_MAX = 50;
export const MATCH_FORMATIONS_MAX = 300;
/** Events in one request, and in one match. */
export const MATCH_EVENT_BATCH_MAX = 200;
export const MATCH_EVENTS_MAX = 3000;

// --- Formats and formations -------------------------------------------------------

export const MatchFormationSchema = MatchFormationCopySchema.extend({
  /** The team whose own it is; null: the club's, or a shipped one. */
  groupId: z.uuid().nullable(),
  archived: z.boolean(),
}).openapi("MatchFormation");
export type MatchFormation = z.infer<typeof MatchFormationSchema>;

export const MatchFormatSchema = z
  .object({
    format: MatchFormatCopySchema,
    archived: z.boolean(),
    formations: z.array(MatchFormationSchema),
  })
  .openapi("MatchFormat");
export type MatchFormat = z.infer<typeof MatchFormatSchema>;

/** Shipped formats first, then the club's own; bounded by the limits above. */
export const MatchFormatListSchema = z
  .object({ items: z.array(MatchFormatSchema) })
  .openapi("MatchFormatList");
export type MatchFormatList = z.infer<typeof MatchFormatListSchema>;

export const MatchFormatsQuerySchema = z.object({
  archived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true")
    .describe("Also archived formats and formations"),
});
export type MatchFormatsQuery = z.infer<typeof MatchFormatsQuerySchema>;

export const CreateMatchFormatSchema = MatchFormatContentSchema;
export type CreateMatchFormatInput = z.input<typeof CreateMatchFormatSchema>;
export const UpdateMatchFormatSchema = z
  .object({ format: MatchFormatContentSchema, archived: z.boolean() })
  .partial()
  .strict();
export type UpdateMatchFormatInput = z.input<typeof UpdateMatchFormatSchema>;

/** One of the club's own (id) or a shipped one (key). */
const reference = z.union([
  z.object({ id: z.uuid() }).strict(),
  z.object({ key: z.string().max(60) }).strict(),
]);
export const MatchFormatReferenceSchema = reference.openapi("MatchFormatReference");
export type MatchFormatReference = z.infer<typeof MatchFormatReferenceSchema>;

export const CreateMatchFormationSchema = MatchFormationContentSchema.extend({
  format: MatchFormatReferenceSchema,
});
export type CreateMatchFormationInput = z.input<typeof CreateMatchFormationSchema>;
export const UpdateMatchFormationSchema = z
  .object({
    name: MatchFormationContentSchema.shape.name,
    positions: MatchPositionsSchema,
    archived: z.boolean(),
  })
  .partial()
  .strict();
export type UpdateMatchFormationInput = z.input<typeof UpdateMatchFormationSchema>;

// --- The match ----------------------------------------------------------------------

export const MatchEventDtoSchema = z
  .object({
    id: z.uuid(),
    tool: z.string(),
    type: z.string(),
    /** IDs and numbers; the shape by tool and type (MATCH_TOOLS). */
    payload: z.record(z.string(), z.unknown()),
    occurredAt: z.iso.datetime(),
    /** When it was recorded; later than `occurredAt` for a correction. */
    madeAt: z.iso.datetime(),
    deviceId: z.uuid(),
    replacesEventId: z.uuid().nullable(),
  })
  .openapi("MatchEvent");
export type MatchEventDto = z.infer<typeof MatchEventDtoSchema>;

export const MatchPlayerSchema = z
  .object({
    personId: z.uuid(),
    /** Null when the caller may not see who it is (ADR 0022): a protected player. */
    person: PersonSummarySchema.nullable(),
    jerseyNumber: z.number().int().nullable(),
    /** In the squad from the start: marked present, otherwise answered yes. */
    expected: z.boolean(),
  })
  .openapi("MatchPlayer");
export type MatchPlayer = z.infer<typeof MatchPlayerSchema>;

export const MatchDocumentationSchema = z
  .object({
    activityId: z.uuid(),
    /** The team whose match it is. */
    groupId: z.uuid(),
    /** The tools the caller may use here (MATCH_TOOLS); unknown ones are ignored. */
    tools: z.array(z.string()),
    /** Null until a format and formation are chosen. */
    record: z
      .object({
        format: MatchFormatCopySchema,
        formation: MatchFormationCopySchema,
        status: z.enum(["not_started", "running", "stopped", "break", "finished"]),
        startedAt: z.iso.datetime().nullable(),
        finishedAt: z.iso.datetime().nullable(),
      })
      .nullable(),
    /** Those of the caller's tools only, oldest first. */
    events: z.array(MatchEventDtoSchema),
    /** Empty for someone who may not see who plays. */
    players: z.array(MatchPlayerSchema),
    /** What the team played last time, while it can still be chosen. */
    previous: z
      .object({ format: MatchFormatReferenceSchema, formation: MatchFormatReferenceSchema })
      .nullable(),
    serverTime: z.iso.datetime(),
  })
  .openapi("MatchDocumentation");
export type MatchDocumentation = z.infer<typeof MatchDocumentationSchema>;

export const SetMatchSchema = z
  .object({
    /** For an activity with several groups: whose match it is. */
    groupId: z.uuid().optional(),
    format: MatchFormatReferenceSchema,
    formation: MatchFormatReferenceSchema,
  })
  .strict();
export type SetMatchInput = z.input<typeof SetMatchSchema>;

export const RecordMatchEventsSchema = z
  .object({
    /** Made by the app once per installation; says which device keeps a tool. */
    deviceId: z.uuid(),
    /** The device's clock when it sends, so that the server corrects a wrong one. */
    sentAt: z.iso.datetime(),
    events: z
      .array(
        z
          .object({
            id: z.uuidv7(),
            tool: z.string().max(40),
            type: z.string().max(40),
            occurredAt: z.iso.datetime().describe("By the device's clock"),
            payload: z.record(z.string(), z.unknown()).default({}),
            replacesEventId: z.uuidv7().nullable().default(null),
          })
          .strict(),
      )
      .min(1)
      .max(MATCH_EVENT_BATCH_MAX),
  })
  .strict();
export type RecordMatchEventsInput = z.input<typeof RecordMatchEventsSchema>;

export const MATCH_EVENT_REFUSALS = [
  /** The tool or type does not exist, or the payload does not fit it. */
  "invalid",
  /** Not one of the caller's tools, or the club does not use it. */
  "not_allowed",
  /** Someone who is neither on the activity's list nor an active member. */
  "person_unknown",
  /** More than a day before the match, or long after it. */
  "out_of_range",
  /** The match has too many events. */
  "full",
] as const;
export type MatchEventRefusal = (typeof MATCH_EVENT_REFUSALS)[number];

export const RecordMatchEventsResultSchema = z
  .object({
    results: z.array(
      z.object({
        id: z.uuid(),
        status: z.enum(["stored", "known", "refused"]),
        reason: z.enum(MATCH_EVENT_REFUSALS).optional(),
      }),
    ),
    /** What the server added to the device's times. */
    clockOffsetMs: z.number().int(),
  })
  .openapi("RecordMatchEventsResult");
export type RecordMatchEventsResult = z.infer<typeof RecordMatchEventsResultSchema>;

export const isMatchToolKey = (key: string): key is (typeof MATCH_TOOL_KEYS)[number] =>
  (MATCH_TOOL_KEYS as readonly string[]).includes(key);
