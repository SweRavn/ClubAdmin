// SPDX-License-Identifier: AGPL-3.0-only
// A team's playing time over a season (P3.22 part B, ADR 0072): minutes (or
// sets) per player, least played first. For the team's coaches. The period
// defaults to the team's season.
import { PersonName } from "@laganda/ui";
import { getTranslations } from "next-intl/server";

import { buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import { clockText, matchPlayerName } from "../../../../../components/match-log.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getPlayingTime, requireId } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const isDate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value));

export async function generateMetadata() {
  return { title: (await getTranslations())("matches.season.title") };
}

export default async function PlayingTimePage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const asked = new URLSearchParams();
  // A period that ends before it begins is not asked for: the season instead.
  const wrong = isDate(query.from) && isDate(query.to) && query.from > query.to;
  if (!wrong && isDate(query.from)) asked.set("from", query.from);
  if (!wrong && isDate(query.to)) asked.set("to", query.to);
  if (typeof query.cursor === "string") asked.set("cursor", requireId(query.cursor));
  const [t, group, summary] = await Promise.all([
    getTranslations(),
    getGroup(groupId),
    getPlayingTime(groupId, asked),
  ]);
  const { period, items } = summary;
  const sets = summary.unit === "set";
  const amount = (total: number) => (sets ? String(total) : clockText(total * 1000));
  const number = "py-1 pr-3 text-right tabular-nums";

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <a href={`/groups/${group.id}`} className="underline">
          {group.name}
        </a>
      </p>
      <PageHeading helpTopic="matches.playing-time">{t("matches.season.title")}</PageHeading>
      <form method="get" className="flex flex-wrap items-end gap-3" data-testid="season-period">
        {(["from", "to"] as const).map((name) => (
          <label key={name} className="space-y-1">
            <span className="block text-sm">{t(`matches.season.${name}`)}</span>
            <input
              type="date"
              name={name}
              key={period[name]}
              defaultValue={period[name]}
              className={inputClass}
            />
          </label>
        ))}
        <button type="submit" className={buttonClass}>
          {t("matches.season.show")}
        </button>
      </form>
      <p className="text-sm text-muted" data-testid="season-matches">
        {t("matches.season.matches", { count: summary.matches })}. {t("matches.season.intro")}
      </p>
      {items.length === 0 ? (
        <p className="text-muted">{t("matches.season.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="season-players">
            <thead className="text-left text-muted">
              <tr>
                <th className="py-1 pr-3">{t("matches.season.columns.player")}</th>
                <th className="py-1 pr-3 text-right">
                  {t(sets ? "matches.season.columns.sets" : "matches.season.columns.time")}
                </th>
                <th className="py-1 pr-3 text-right">{t("matches.season.columns.matches")}</th>
                <th className="py-1 pr-3 text-right">{t("matches.season.columns.started")}</th>
                <th className="py-1 pr-3 text-right">{t("matches.season.columns.average")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((item) => {
                const total = sets ? item.periods : item.seconds;
                const average = item.matches === 0 ? 0 : total / item.matches;
                return (
                  <tr key={item.personId}>
                    <td className="py-1 pr-3">
                      {item.person ? (
                        <PersonName
                          avatar="xs"
                          person={item.person}
                          protectedLabel={t("protected.tooltip")}
                        />
                      ) : (
                        matchPlayerName(t, item)
                      )}
                    </td>
                    <td className={number}>{amount(total)}</td>
                    <td className={number}>{item.matches}</td>
                    <td className={number}>{item.started}</td>
                    <td className={number}>
                      {item.matches === 0
                        ? "–"
                        : amount(sets ? Math.round(average * 10) / 10 : Math.round(average))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {summary.nextCursor ? (
        <a
          href={`/groups/${group.id}/playing-time?from=${period.from}&to=${period.to}&cursor=${summary.nextCursor}`}
          className="text-sm underline"
        >
          {t("matches.season.more")}
        </a>
      ) : null}
    </div>
  );
}
