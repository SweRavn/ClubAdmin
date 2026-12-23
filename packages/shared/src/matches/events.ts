// SPDX-License-Identifier: AGPL-3.0-only
// The match's event log (P3.22, ADR 0072 decisions 1, 2 and 5): the tools,
// their event types and what every tool shares: corrections and keepers.
// Everything a screen shows is computed from the events, by the same
// functions in the app and the API. Payloads hold IDs and numbers only.

import type { RolePermission } from "../authorization/permission-catalogue.ts";
import { z } from "../zod.ts";
import { MatchFormationCopySchema } from "./formats.ts";

const none = z.object({}).strict();
const placement = z.object({ positionId: z.string().max(40), personId: z.uuid() }).strict();
const onceEach =
  <T>(key: (item: T) => string | null) =>
  (items: readonly T[]) => {
    const keys = items.map(key).filter((k) => k !== null);
    return new Set(keys).size === keys.length;
  };

/**
 * Types every tool has. `voided` takes back the event it replaces.
 * `keeper_claimed` makes the device the tool's keeper: the first claim
 * counts, a later one only when it is a takeover. `accepted` lets an event
 * of a device that was not the keeper count after all, `dismissed` settles
 * that it does not.
 */
const COMMON_EVENTS = {
  voided: none,
  keeper_claimed: z.object({ takeover: z.boolean() }).strict(),
  accepted: z.object({ eventId: z.uuid() }).strict(),
  dismissed: z.object({ eventId: z.uuid() }).strict(),
} as const;

const CLOCK_EVENTS = {
  ...COMMON_EVENTS,
  period_started: z.object({ period: z.number().int().min(1).max(20) }).strict(),
  clock_stopped: none,
  clock_resumed: none,
  period_ended: none,
  match_finished: none,
} as const;

const PLAYING_TIME_EVENTS = {
  ...COMMON_EVENTS,
  /**
   * Who has these positions from now on (null: empty). Whoever had one is on
   * the bench unless the same event gives them another: one event covers
   * filling a position, a substitution, several at once and a swap.
   */
  lineup_changed: z
    .object({
      changes: z
        .array(z.object({ positionId: z.string().max(40), personId: z.uuid().nullable() }).strict())
        .min(1)
        .max(20)
        .refine(
          onceEach((c: { positionId: string }) => c.positionId),
          "a position once",
        )
        .refine(
          onceEach((c: { personId: string | null }) => c.personId),
          "a person once",
        ),
    })
    .strict(),
  /**
   * Who serves after whom in a set (P3.24 part B, rotation.ts), from the
   * first to serve: people, or six a side the positions. Given again during
   * the set it puts right who serves.
   */
  serving_order_set: z
    .object({
      period: z.number().int().min(1).max(20),
      /** Who serves at this moment. */
      serves: z.enum(["own", "opponent"]),
      personIds: z
        .array(z.uuid())
        .max(20)
        .refine(
          onceEach((id: string) => id),
          "a person once",
        ),
      positionIds: z
        .array(z.string().max(40))
        .max(20)
        .refine(
          onceEach((id: string) => id),
          "a position once",
        ),
    })
    .strict(),
  /**
   * Off without a replacement. Only whether they were sent off: that a player
   * was injured is health data and has no place here.
   */
  person_off: z.object({ personId: z.uuid(), sentOff: z.boolean() }).strict(),
  /** Another formation, with everyone's new position. */
  formation_changed: z
    .object({ formation: MatchFormationCopySchema, lineup: z.array(placement).max(20) })
    .strict(),
  squad_added: z.object({ personIds: z.array(z.uuid()).min(1).max(50) }).strict(),
  squad_removed: z.object({ personId: z.uuid() }).strict(),
} as const;

const SCORE_EVENTS = {
  ...COMMON_EVENTS,
  /** A goal, a point or a basket. For which team, never by whom. */
  scored: z
    .object({ side: z.enum(["own", "opponent"]), points: z.number().int().min(1).max(9) })
    .strict(),
} as const;

export interface MatchTool {
  /** Its event types with the payload each has. */
  events: Readonly<Record<string, z.ZodType>>;
  /** One device records at a time (ADR 0072 decision 5). */
  keeper: boolean;
  /**
   * To record and to read its events. "any_tool": whoever may use some tool
   * (the clock, which all tools share).
   */
  permission: RolePermission | "any_tool";
}

export const MATCH_TOOLS = {
  clock: { events: CLOCK_EVENTS, keeper: true, permission: "any_tool" },
  playing_time: {
    events: PLAYING_TIME_EVENTS,
    keeper: true,
    permission: "group.playing_time.manage",
  },
  score: { events: SCORE_EVENTS, keeper: true, permission: "group.match_score.record" },
  // Notes are their author's to change and delete, so they are rows of their
  // own (match_notes) and never events.
  notes: { events: {}, keeper: false, permission: "group.playing_time.manage" },
} as const satisfies Record<string, MatchTool>;
export type MatchToolKey = keyof typeof MATCH_TOOLS;
export const MATCH_TOOL_KEYS = Object.keys(MATCH_TOOLS) as [MatchToolKey, ...MatchToolKey[]];

/** What gives someone at least one tool. */
export const MATCH_TOOL_PERMISSIONS: readonly RolePermission[] = [
  ...new Set(
    Object.values(MATCH_TOOLS).flatMap((t) => (t.permission === "any_tool" ? [] : [t.permission])),
  ),
];

type EventsOf<K extends MatchToolKey> = (typeof MATCH_TOOLS)[K]["events"];
/** An event's tool, type and payload, narrowed together. */
export type MatchEventBody = {
  [K in MatchToolKey]: {
    [T in keyof EventsOf<K> & string]: {
      tool: K;
      type: T;
      payload: EventsOf<K>[T] extends z.ZodType<infer P> ? P : never;
    };
  }[keyof EventsOf<K> & string];
}[MatchToolKey];

export type MatchEvent = MatchEventBody & {
  /** UUIDv7 made on the device: also the order things were recorded in. */
  id: string;
  /** When it happened: epoch ms, in the reader's clock. */
  at: number;
  /** When it was recorded: `at`, except for corrections. */
  madeAt: number;
  deviceId: string;
  replacesEventId: string | null;
};

/** The body if the tool has the type and the payload fits it, else null. */
export function parseMatchEventBody(
  tool: string,
  type: string,
  payload: unknown,
): MatchEventBody | null {
  if (!Object.hasOwn(MATCH_TOOLS, tool)) return null;
  const events: MatchTool["events"] = MATCH_TOOLS[tool as MatchToolKey].events;
  if (!Object.hasOwn(events, type)) return null;
  const parsed = events[type]!.safeParse(payload);
  return parsed.success ? ({ tool, type, payload: parsed.data } as MatchEventBody) : null;
}

const byTime = (a: MatchEvent, b: MatchEvent) =>
  a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const byRecording = (a: MatchEvent, b: MatchEvent) =>
  a.madeAt - b.madeAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Say who records and what counts; nothing that happened in the match. */
const SETTLING: ReadonlySet<string> = new Set(["keeper_claimed", "accepted", "dismissed"]);

/**
 * Whether the event says when something happened in the match. The others
 * settle the log, which a coach may do any time afterwards.
 */
export const happensInMatch = (type: string): boolean => type !== "voided" && !SETTLING.has(type);

export interface ToolLog {
  /** What counts, by time: corrections applied, others' events left out. */
  events: MatchEvent[];
  /** Recorded by a device that was not the keeper, for the keeper to accept. */
  conflicts: MatchEvent[];
  /** The device that keeps the tool now. */
  keeper: string | null;
}

/** One tool's events with corrections and keepers applied. */
export function toolLog(all: readonly MatchEvent[], tool: MatchToolKey): ToolLog {
  const own = all.filter((e) => e.tool === tool);
  const byId = new Map(own.map((e) => [e.id, e]));

  const claims: { at: number; deviceId: string }[] = [];
  for (const event of [...own].sort(byRecording)) {
    if (event.type !== "keeper_claimed") continue;
    if (claims.length === 0 || event.payload.takeover) {
      claims.push({ at: event.madeAt, deviceId: event.deviceId });
    }
  }
  // Judged by when it was recorded: whoever keeps the tool may correct what
  // an earlier keeper recorded, and their corrections stay after a takeover.
  const byKeeper = (event: MatchEvent): boolean =>
    !MATCH_TOOLS[tool].keeper ||
    claims.length === 0 ||
    (claims.findLast((c) => c.at <= event.madeAt) ?? claims[0]!).deviceId === event.deviceId;
  const accepted = new Set(
    own.flatMap((e) => (e.type === "accepted" && byKeeper(e) ? [e.payload.eventId] : [])),
  );
  const dismissed = new Set(
    own.flatMap((e) => (e.type === "dismissed" && byKeeper(e) ? [e.payload.eventId] : [])),
  );
  const counts = (event: MatchEvent) => byKeeper(event) || accepted.has(event.id);

  // A chain of corrections has one root; the last one recorded stands.
  const rootOf = (event: MatchEvent): string => {
    let current = event;
    const seen = new Set<string>();
    while (current.replacesEventId && !seen.has(current.id)) {
      seen.add(current.id);
      const next = byId.get(current.replacesEventId);
      if (!next) return current.replacesEventId;
      current = next;
    }
    return current.id;
  };
  const standing = (events: MatchEvent[]) => {
    const last = new Map<string, MatchEvent>();
    for (const event of events) {
      if (SETTLING.has(event.type)) continue;
      const root = rootOf(event);
      const other = last.get(root);
      if (!other || byRecording(other, event) < 0) last.set(root, event);
    }
    return last;
  };

  const used = standing(own.filter(counts));
  const unused = standing(own.filter((e) => !counts(e)));
  return {
    events: [...used.values()].filter((e) => e.type !== "voided").sort(byTime),
    conflicts: [...unused]
      // Taking back one's own unused event leaves nothing to decide about.
      .filter(([root, e]) => e.type !== "voided" || used.has(root))
      .map(([, e]) => e)
      .filter((e) => !dismissed.has(e.id))
      .sort(byTime),
    keeper: claims.at(-1)?.deviceId ?? null,
  };
}
