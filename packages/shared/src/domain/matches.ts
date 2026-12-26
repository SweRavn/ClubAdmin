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
/** The forms one team plays, and the length of a club's note on a rule card. */
export const GROUP_MATCH_FORMATS_MAX = 12;
export const MATCH_RULE_NOTE_MAX = 2000;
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

// --- The forms a team plays, and a club's notes on the rules (P3.24) -----------------

export const GroupMatchFormatsSchema = z
  .object({
    /** In the team's order: the first is suggested at a match. Replaced ones are here too. */
    items: z.array(
      z.object({
        format: MatchFormatCopySchema,
        /** The club's own words on its rules. */
        note: z.string().nullable(),
      }),
    ),
    canManage: z.boolean(),
    /**
     * Whose choice it is: the group's own, the nearest group above that has
     * chosen (`from`), the sport's only form, or nobody's.
     */
    source: z.enum(["group", "above", "profile", "none"]).optional(),
    from: z.object({ id: z.uuid(), name: z.string() }).nullable().optional(),
  })
  .openapi("GroupMatchFormats");
export type GroupMatchFormats = z.infer<typeof GroupMatchFormatsSchema>;

export const SetGroupMatchFormatsSchema = z
  .object({ formats: z.array(MatchFormatReferenceSchema).max(GROUP_MATCH_FORMATS_MAX) })
  .strict();
export type SetGroupMatchFormatsInput = z.input<typeof SetGroupMatchFormatsSchema>;

/** `format`: a shipped form's key, or the ID of one of the club's own. */
export const MatchRulesParamsSchema = z.object({
  clubId: z.uuid(),
  format: z.string().min(1).max(60),
});
export const MatchRuleNoteSchema = z
  .object({ note: z.string().nullable(), canManage: z.boolean() })
  .openapi("MatchRuleNote");
export type MatchRuleNote = z.infer<typeof MatchRuleNoteSchema>;
export const PutMatchRuleNoteSchema = z
  .object({
    /** Null takes it away. */
    note: z.string().trim().min(1).max(MATCH_RULE_NOTE_MAX).nullable(),
  })
  .strict();
export type PutMatchRuleNoteInput = z.input<typeof PutMatchRuleNoteSchema>;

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
      .object({
        format: MatchFormatReferenceSchema,
        formation: MatchFormatReferenceSchema,
        /** The way it was played, for a form with several. */
        way: z.string().optional(),
      })
      .nullable(),
    /** The forms the team plays, to choose from first; empty once the match has its form. */
    teamFormats: z.array(MatchFormatReferenceSchema).optional(),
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
    /** One of the format's ways to play; left out: the first. */
    way: z.string().max(40).optional(),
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

// --- Notes (part B) ------------------------------------------------------------------

/** Notes of one person at one match, and how long a recording may be. */
export const MATCH_NOTES_MAX = 100;
export const MATCH_NOTE_TEXT_MAX = 2000;
export const MATCH_NOTE_SECONDS_MAX = 60;
export const MATCH_NOTE_BYTES_MAX = 2 * 1024 * 1024;
/** AAC in an MPEG-4 file: what both phones record and every browser plays. */
export const MATCH_NOTE_AUDIO_TYPE = "audio/mp4";
/** Deleted this long after the match (ADR 0072 decision 8). */
export const MATCH_NOTE_RETENTION_DAYS = 180;

/** Where a recording is stored; `uploads/` until it is scanned. */
export const matchNoteObjectKey = (noteId: string): string => `match-notes/${noteId}.m4a`;
export const matchNoteUploadKey = (noteId: string): string => `uploads/match-notes/${noteId}`;

export const MatchNoteParamsSchema = z.object({ activityId: z.uuid(), noteId: z.uuidv7() });

export const MatchNoteSchema = z
  .object({
    id: z.uuid(),
    mine: z.boolean(),
    /** Who made a note shared by someone else; null for one's own, or when they may not be seen. */
    author: PersonSummarySchema.nullable(),
    shared: z.boolean(),
    text: z.string().nullable(),
    occurredAt: z.iso.datetime(),
    /** It can be heard once it is "ready". */
    audio: z
      .object({
        status: z.enum(["uploading", "processing", "ready", "failed"]),
        seconds: z.number().int(),
      })
      .nullable(),
  })
  .openapi("MatchNote");
export type MatchNote = z.infer<typeof MatchNoteSchema>;

/** The caller's own and those shared with the team's coaches, in the match's order. */
export const MatchNoteListSchema = z
  .object({ items: z.array(MatchNoteSchema) })
  .openapi("MatchNoteList");
export type MatchNoteList = z.infer<typeof MatchNoteListSchema>;

export const PutMatchNoteSchema = z
  .object({
    text: z.string().trim().min(1).max(MATCH_NOTE_TEXT_MAX).nullable().default(null),
    shared: z.boolean().default(false),
    occurredAt: z.iso.datetime().describe("By the device's clock; kept from the first time"),
    /** The device's clock when it sends, so that the server corrects a wrong one. */
    sentAt: z.iso.datetime(),
    /** A recording to upload; left out when the note has none or already has it. */
    audio: z
      .object({
        seconds: z.number().int().min(1).max(MATCH_NOTE_SECONDS_MAX),
        size: z.number().int().min(1).max(MATCH_NOTE_BYTES_MAX),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
export type PutMatchNoteInput = z.input<typeof PutMatchNoteSchema>;

export const PutMatchNoteResultSchema = z
  .object({
    note: MatchNoteSchema,
    /** Where to send the recording, while it is not there yet. */
    upload: z.object({ url: z.string(), headers: z.record(z.string(), z.string()) }).nullable(),
  })
  .openapi("PutMatchNoteResult");
export type PutMatchNoteResult = z.infer<typeof PutMatchNoteResultSchema>;

export const MatchNoteAudioSchema = z
  .object({ url: z.string(), expiresAt: z.iso.datetime() })
  .openapi("MatchNoteAudio");
export type MatchNoteAudio = z.infer<typeof MatchNoteAudioSchema>;

// --- A season's playing time (part B) ------------------------------------------------

export const PlayingTimeQuerySchema = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    cursor: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "from after to", path: ["to"] });
export type PlayingTimeQuery = z.infer<typeof PlayingTimeQuerySchema>;

export const PlayingTimeSummarySchema = z
  .object({
    /** As asked for; left out: the team's season today, else the calendar year. */
    period: z.object({ from: z.iso.date(), to: z.iso.date() }),
    /** Matches with documented playing time in the period. */
    matches: z.number().int(),
    /** What the team's sport counts in; the order follows it. */
    unit: z.enum(["time", "set"]),
    /** The team's players and everyone who has played for it, least played first. */
    items: z.array(
      MatchPlayerSchema.pick({ personId: true, person: true, jerseyNumber: true }).extend({
        /** Matches they played in, and those they began. */
        matches: z.number().int(),
        started: z.number().int(),
        seconds: z.number().int(),
        periods: z.number().int(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("PlayingTimeSummary");
export type PlayingTimeSummary = z.infer<typeof PlayingTimeSummarySchema>;

export const isMatchToolKey = (key: string): key is (typeof MATCH_TOOL_KEYS)[number] =>
  (MATCH_TOOL_KEYS as readonly string[]).includes(key);
