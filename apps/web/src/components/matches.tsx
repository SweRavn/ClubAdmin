// SPDX-License-Identifier: AGPL-3.0-only
// Parts of the match documentation pages (P3.22): what the viewer may do
// with the sports and formations, their texts, and a sport's fields.
import { enumKey } from "@laganda/i18n";
import {
  MATCH_PERIOD_KINDS,
  MATCH_PITCHES,
  type MatchFormatCopy,
  type MatchFormationCopy,
  type MatchPosition,
  MAX_ON_PITCH,
} from "@laganda/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getMyClubs, getMyGroups, getMyPermissions } from "../server/data.ts";
import { inputClass } from "./action-form.tsx";

type Translator = Awaited<ReturnType<typeof getTranslations<never>>>;

/** Managers keep the club's sports and formations; coaches their teams' formations. */
export async function matchFormatAccess(clubId: string) {
  const mine = await getMyClubs();
  if (!mine.clubs.some((c) => c.club.id === clubId)) notFound();
  const [permissions, groups] = await Promise.all([getMyPermissions(clubId), getMyGroups()]);
  const coached = new Set(
    permissions.groups
      .filter((g) => g.permissions.includes("group.playing_time.manage"))
      .map((g) => g.groupId),
  );
  return {
    manage: (permissions.permissions as readonly string[]).includes("club.match_formats.manage"),
    /** The teams whose formations the viewer keeps. */
    teams: groups.groups
      .filter((g) => coached.has(g.group.id))
      .map((g) => ({ id: g.group.id, name: g.group.name })),
  };
}

export const referenceOf = (copy: { id: string | null; key: string | null }) =>
  copy.id ? `id:${copy.id}` : `key:${copy.key ?? ""}`;

/** A built-in sport is translated by key; a club's own is as written. */
export function matchFormatName(t: Translator, format: Pick<MatchFormatCopy, "key" | "name">) {
  const key = format.key ? enumKey("matches.formats", format.key) : "common.other";
  return key === "common.other" ? format.name : t(key);
}

export function matchPositionTexts(
  t: Translator,
  formation: Pick<MatchFormationCopy, "key">,
  position: MatchPosition,
): { label: string; name: string } {
  if (!formation.key) return position;
  const label = enumKey("matches.positionLabels", position.id);
  const name = enumKey("matches.positionNames", position.id);
  return {
    label: label === "common.other" ? position.label : t(label),
    name: name === "common.other" ? position.name : t(name),
  };
}

export async function MatchFormatFields({ format }: { format?: MatchFormatCopy }) {
  const t = await getTranslations();
  const way = format?.ways?.find((w) => w.periodKind === "set");
  const field = (
    name:
      | "name"
      | "sport"
      | "periodCount"
      | "periodMinutes"
      | "playersOnPitch"
      | "minOnPitch"
      | "points"
      | "lastPoints"
      | "lead",
    value: string | number,
    more: { max?: number; required?: boolean; length?: number },
  ) => (
    <label className="space-y-1">
      <span className="block text-sm">{t(`matches.admin.${name}`)}</span>
      <input
        name={name}
        defaultValue={value}
        required={more.required}
        {...(more.max
          ? { type: "number", min: 1, max: more.max, step: 1 }
          : { maxLength: more.length })}
        className={inputClass}
      />
    </label>
  );
  return (
    <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
      {field("name", format?.name ?? "", { required: true, length: 60 })}
      {field("sport", format?.sport ?? "", { length: 50 })}
      <label className="space-y-1">
        <span className="block text-sm">{t("matches.admin.periodKind")}</span>
        <select
          name="periodKind"
          defaultValue={format?.periodKind ?? "time"}
          className={inputClass}
        >
          {MATCH_PERIOD_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`matches.admin.periodKinds.${k}`)}
            </option>
          ))}
        </select>
      </label>
      {field("periodCount", format?.periodCount ?? 2, { required: true, max: 12 })}
      {field("periodMinutes", format?.periodSeconds ? Math.round(format.periodSeconds / 60) : "", {
        max: 180,
      })}
      {field("playersOnPitch", format?.playersOnPitch ?? "", { required: true, max: MAX_ON_PITCH })}
      {field("minOnPitch", format?.minOnPitch ?? "", { max: MAX_ON_PITCH })}
      <label className="space-y-1">
        <span className="block text-sm">{t("matches.admin.pitch")}</span>
        <select name="pitch" defaultValue={format?.pitch ?? "plain"} className={inputClass}>
          {MATCH_PITCHES.map((p) => (
            <option key={p} value={p}>
              {t(enumKey("matches.admin.pitches", p))}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input type="checkbox" name="clockStops" defaultChecked={format?.clockStops ?? false} />
        {t("matches.admin.clockStops")}
      </label>
      <fieldset className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
        <legend className="mb-1 text-sm font-medium">{t("matches.admin.setFields")}</legend>
        {field("points", way?.points ?? "", { max: 99 })}
        {field("lastPoints", way?.lastPoints ?? "", { max: 99 })}
        {field("lead", way?.lead ?? "", { max: 9 })}
        <label className="flex items-center gap-2 text-sm sm:col-span-3">
          <input
            type="checkbox"
            name="allSets"
            defaultChecked={way !== undefined && way.setsToWin === null}
          />
          {t("matches.admin.allSets")}
        </label>
      </fieldset>
    </div>
  );
}
