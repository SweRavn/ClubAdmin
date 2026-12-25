// SPDX-License-Identifier: AGPL-3.0-only
// The registry of tools (P3.23, ADR 0073 decision 4): functions that suit
// some activities and that a club turns on and off per profile. A tool is
// code; what it says here is what the rest of the product asks about it.

import type { RolePermission } from "../authorization/permission-catalogue.ts";
import { MATCH_TOOLS, type MatchToolKey } from "../matches/events.ts";
import { z } from "../zod.ts";

export interface ActivityTool {
  /** Where it is used from. */
  attachesTo: "group" | "activity" | "match";
  /** What someone needs to use it; reading may be open to more. Null: everyone who sees the group. */
  permission: RolePermission | null;
  /** What a club sets for it. */
  settings: z.ZodType<Record<string, unknown>>;
  /** Which profiles may offer it. */
  families: readonly string[];
}

const noSettings = z.object({}).strict();
/** The tools of the match documentation (ADR 0072), without the clock they share. */
const match = (tool: Exclude<MatchToolKey, "clock">) =>
  ({
    attachesTo: "match",
    permission: MATCH_TOOLS[tool].permission,
    settings: noSettings,
    families: ["general", "sport"],
  }) as const;

export const ACTIVITY_TOOLS = {
  playing_time: match("playing_time"),
  score: match("score"),
  notes: match("notes"),
  /** Rule cards for the forms the team plays (P3.24, ADR 0073 decision 7): read, never recorded. */
  rules: {
    attachesTo: "group",
    permission: null,
    settings: noSettings,
    families: ["general", "sport"],
  },
  /** What a choir or an orchestra plays: the works, their sheet music, a concert's order. */
  repertoire: {
    attachesTo: "activity",
    permission: "group.activities.manage",
    settings: noSettings,
    families: ["general", "music"],
  },
  /** What a scout troop gives its scouts: the club's own list. */
  badges: {
    attachesTo: "group",
    permission: "group.badges.award",
    settings: noSettings,
    families: ["general", "scouting"],
  },
  /** Exercises and session plans from the training library on activities and series (P3.13). */
  training_plans: {
    attachesTo: "activity",
    permission: "group.activities.manage",
    settings: noSettings,
    families: ["general", "sport", "music", "scouting"],
  },
} as const satisfies Record<string, ActivityTool>;
export type ActivityToolKey = keyof typeof ACTIVITY_TOOLS;
export const ACTIVITY_TOOL_KEYS = Object.keys(ACTIVITY_TOOLS) as [
  ActivityToolKey,
  ...ActivityToolKey[],
];

/** What a club has said about a tool: for one profile, or for all (`profile` null). */
export interface ToolSwitch {
  tool: string;
  profile: { key: string } | { id: string } | null;
  enabled: boolean;
}

/**
 * The tools in use for a profile. What the club says about the profile
 * decides; otherwise the tool is on when the profile offers it, unless the
 * club has turned it off for all.
 */
export function enabledActivityTools(
  offered: readonly ActivityToolKey[],
  profile: { key: string } | { id: string },
  switches: readonly ToolSwitch[],
): ActivityToolKey[] {
  const same = (p: ToolSwitch["profile"]) =>
    p !== null &&
    ("key" in p
      ? "key" in profile && p.key === profile.key
      : "id" in profile && p.id === profile.id);
  return ACTIVITY_TOOL_KEYS.filter((tool) => {
    const mine = switches.filter((s) => s.tool === tool);
    const own = mine.find((s) => same(s.profile));
    if (own) return own.enabled;
    return offered.includes(tool) && (mine.find((s) => s.profile === null)?.enabled ?? true);
  });
}
