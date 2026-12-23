// SPDX-License-Identifier: AGPL-3.0-only
// A form of a sport in words (P3.24), for the web and the app: how it is
// played, its facts, and its rule card's texts by their keys.

import type { MatchFormatCopy, MatchWay, RuleCard } from "@laganda/shared";

import { enumKey, type MessageKey } from "./messages.ts";

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/**
 * A formation's name. The shipped ones are called by their numbers ("2-1-2"),
 * or have a word for the only way to stand.
 */
export function formationName(
  t: Translate,
  formation: { key?: string | null | undefined; name: string },
): string {
  if (!formation.key?.endsWith("-basic")) return formation.name;
  return t(`matches.formationNames.${formation.key.includes("beach") ? "beach" : "basic"}`);
}

/** "Best of 3 sets, to 25 points, the last to 15", "2 × 12 min". */
export function wayText(t: Translate, way: MatchWay): string {
  if (way.periodSeconds !== null) {
    const length = t("matches.minutes", { minutes: Math.round(way.periodSeconds / 60) });
    return t("matches.ways.timed", { count: way.periodCount, length });
  }
  const sets = t(way.setsToWin === null ? "matches.ways.sets" : "matches.ways.best_of", {
    count: way.periodCount,
  });
  if (way.points === null) return sets;
  const points =
    way.setsToWin === null || way.lastPoints === null || way.lastPoints === way.points
      ? t("matches.ways.points", { points: way.points })
      : t("matches.ways.pointsLast", { points: way.points, last: way.lastPoints });
  return `${sets}, ${points}`;
}

type Players = Pick<MatchFormatCopy, "playersOnPitch" | "minOnPitch">;
const playersText = (t: Translate, format: Players): string =>
  format.minOnPitch && format.minOnPitch < format.playersOnPitch
    ? t("matchRules.playersFrom", { count: format.playersOnPitch, min: format.minOnPitch })
    : String(format.playersOnPitch);

/** One line in a list of formats: the players and how long it is. */
export function formatFacts(t: Translate, format: MatchFormatCopy): string {
  if (format.ways) {
    const players = `${t("matchRules.players")}: ${playersText(t, format)}`;
    const only = format.ways.length === 1 ? format.ways[0] : undefined;
    return only ? `${players}. ${wayText(t, only)}` : players;
  }
  const facts = { players: format.playersOnPitch, count: format.periodCount };
  return format.periodSeconds === null
    ? t("matches.setFacts", facts)
    : t("matches.formatFacts", {
        ...facts,
        length: t("matches.minutes", { minutes: Math.round(format.periodSeconds / 60) }),
      });
}

const range = (t: Translate, { min, max }: { min: number; max: number }) =>
  min === max ? String(min) : t("matchRules.range", { min, max });

/** The card's table: what it says, and one or more lines. */
export function formFacts(
  t: Translate,
  format: MatchFormatCopy,
): { key: string; label: string; values: string[] }[] {
  const { facts, teamSize, ways } = format;
  const rows = [
    { key: "players", label: t("matchRules.players"), values: [playersText(t, format)] },
    { key: "team", label: t("matchRules.team"), values: teamSize ? [range(t, teamSize)] : [] },
    {
      key: "court",
      label: t("matchRules.court"),
      values: (facts?.courts ?? []).map((court) =>
        court === "badminton"
          ? t("matchRules.badminton")
          : t("matchRules.courtSize", { width: court.width, length: court.length }),
      ),
    },
    {
      key: "net",
      label: t("matchRules.net"),
      values: (facts?.net ?? []).map(({ group, cm }) => {
        const height = t("matchRules.cm", { cm });
        const who = enumKey("matchRules.groups", group);
        return group === "all" ? height : `${t(who)}: ${height}`;
      }),
    },
    {
      key: "ball",
      label: t("matchRules.ball"),
      values: (facts?.balls ?? []).map((ball) => t("matchRules.grams", { weight: range(t, ball) })),
    },
    { key: "ways", label: t("matchRules.ways"), values: (ways ?? []).map((w) => wayText(t, w)) },
  ];
  return rows.filter((r) => r.values.length > 0);
}

export interface RuleTexts {
  key: string;
  title: string;
  rules: string[];
}
/** The card's headings with their rules, and last what is new; those with the words sought. */
export function ruleTexts(t: Translate, card: RuleCard, search = ""): RuleTexts[] {
  const wanted = search.trim().toLowerCase();
  const texts = (keys: readonly string[]) => keys.map((k) => t(enumKey("matchRules.texts", k)));
  const all = [
    ...card.sections.map(({ heading, rules }) => ({
      key: heading,
      title: t(enumKey("matchRules.headings", heading)),
      rules: texts(rules),
    })),
    { key: "news", title: t("matchRules.news"), rules: texts(card.news) },
  ];
  return all.flatMap((s) => {
    // A heading that has the word shows all of its rules.
    const rules =
      !wanted || s.title.toLowerCase().includes(wanted)
        ? s.rules
        : s.rules.filter((r) => r.toLowerCase().includes(wanted));
    return rules.length > 0 ? [{ ...s, rules }] : [];
  });
}
