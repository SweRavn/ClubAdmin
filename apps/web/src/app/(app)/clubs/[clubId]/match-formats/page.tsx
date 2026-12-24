// SPDX-License-Identifier: AGPL-3.0-only
// The sports and formations of match documentation (P3.22, ADR 0072): the
// club's own first, then the built-in ones. Club managers add and change
// the club's sports and formations; a coach adds and changes the own team's
// formations. What is removed from the lists can be put back; matches keep
// their copy.
import { formatFacts, formationName } from "@laganda/i18n";
import { type MatchFormat, type MatchFormation, ruleCard } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import {
  matchFormatAccess,
  MatchFormatFields,
  matchFormatName,
  referenceOf,
} from "../../../../../components/matches.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getMatchFormats } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matches.admin.title") };
}

export default async function MatchFormatsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const access = await matchFormatAccess(clubId);
  if (!access.manage && access.teams.length === 0) notFound();
  const list = await getMatchFormats(clubId, true);
  if (!list) notFound();
  const base = `/clubs/${clubId}/match-formats`;
  const teamNames = new Map(access.teams.map((g) => [g.id, g.name]));

  const formation = (format: MatchFormat, f: MatchFormation) => {
    const mine = f.key ? false : f.groupId ? teamNames.has(f.groupId) : access.manage;
    const owner = f.key
      ? null
      : f.groupId
        ? (teamNames.get(f.groupId) ?? t("matches.admin.team"))
        : t("matches.admin.wholeClub");
    const query = `format=${encodeURIComponent(referenceOf(format.format))}&from=${encodeURIComponent(referenceOf(f))}`;
    return (
      <li
        key={referenceOf(f)}
        className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1 text-sm"
        data-testid="match-formation"
        data-archived={f.archived}
      >
        <span className={f.archived ? "text-muted line-through" : "font-medium"}>
          {formationName(t, f)}
        </span>
        {owner ? <span className="text-muted">{owner}</span> : null}
        {f.archived ? <span className="text-muted">{t("matches.admin.archived")}</span> : null}
        {mine && !f.archived ? (
          <a className="text-accent underline" href={`${base}/formation?${query}&edit=1`}>
            {t("matches.admin.editFormation")}
          </a>
        ) : null}
        {format.archived || f.archived ? null : (
          <a
            className="text-accent underline"
            href={`${base}/formation?${query}`}
            aria-label={`${t("matches.admin.copyFormation")}: ${formationName(t, f)}`}
          >
            {t("matches.admin.copyFormation")}
          </a>
        )}
        {mine ? (
          <ActionForm action="match-formation-archive">
            <input type="hidden" name="clubId" value={clubId} />
            <input type="hidden" name="groupId" value={f.groupId ?? ""} />
            <input type="hidden" name="formationId" value={f.id ?? ""} />
            <input type="hidden" name="archived" value={String(!f.archived)} />
            <button type="submit" className="text-accent underline">
              {t(f.archived ? "matches.admin.restore" : "matches.admin.archive")}
            </button>
          </ActionForm>
        ) : null}
      </li>
    );
  };

  const sport = (item: MatchFormat) => {
    const { format } = item;
    const own = format.key === null;
    return (
      <li key={referenceOf(format)} className="space-y-2 p-3" data-testid="match-format">
        <h3 className="flex flex-wrap items-baseline gap-2">
          <span className={item.archived ? "text-muted line-through" : "font-medium"}>
            {matchFormatName(t, format)}
          </span>
          <span className="text-sm text-muted">
            {formatFacts((key, values) => t(key as never, values as never), format)}
          </span>
          {ruleCard(format.key) || own ? (
            <a
              className="text-sm text-accent underline"
              href={`${base}/rules?format=${encodeURIComponent(referenceOf(format))}`}
              aria-label={`${t("matches.admin.rules")}: ${matchFormatName(t, format)}`}
              data-testid="match-format-rules"
            >
              {t("matches.admin.rules")}
            </a>
          ) : null}
        </h3>
        {item.formations.length === 0 ? (
          <p className="text-sm text-muted">{t("matches.admin.noFormations")}</p>
        ) : (
          <ul>{item.formations.map((f) => formation(item, f))}</ul>
        )}
        <div className="flex flex-wrap items-start gap-3">
          {item.archived ? null : (
            <a
              className={secondaryButtonClass}
              href={`${base}/formation?format=${encodeURIComponent(referenceOf(format))}`}
              data-testid="match-formation-new"
            >
              {t("matches.admin.newFormation")}
            </a>
          )}
          {own && access.manage ? (
            <>
              <ActionForm action="match-format-archive">
                <input type="hidden" name="clubId" value={clubId} />
                <input type="hidden" name="formatId" value={format.id ?? ""} />
                <input type="hidden" name="archived" value={String(!item.archived)} />
                <button type="submit" className={secondaryButtonClass}>
                  {t(item.archived ? "matches.admin.restore" : "matches.admin.archive")}
                </button>
              </ActionForm>
              <details className="w-full text-sm">
                <summary className="cursor-pointer text-accent underline">
                  {t("matches.admin.editSport")}
                </summary>
                <ActionForm action="match-format-update" className="mt-2 space-y-3">
                  <input type="hidden" name="clubId" value={clubId} />
                  <input type="hidden" name="formatId" value={format.id ?? ""} />
                  <MatchFormatFields format={format} />
                  <button type="submit" className={buttonClass}>
                    {t("matches.admin.save")}
                  </button>
                </ActionForm>
              </details>
            </>
          ) : null}
        </div>
      </li>
    );
  };

  const own = list.items.filter((i) => i.format.key === null);
  const listClass = "divide-y divide-border rounded-lg border border-border";
  return (
    <div className="space-y-6" data-testid="match-formats">
      <div>
        <PageHeading helpTopic="matches.formats">{t("matches.admin.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("matches.admin.intro")}</p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("matches.admin.saved")}</Notice> : null}
      <section className="space-y-2" data-testid="match-formats-club">
        <h2 className="text-lg font-semibold">{t("matches.admin.clubSports")}</h2>
        {own.length === 0 ? (
          <p className="text-sm text-muted">{t("matches.admin.noClubSports")}</p>
        ) : (
          <ul className={listClass}>{own.map(sport)}</ul>
        )}
        {access.manage ? (
          <details>
            <summary
              className="cursor-pointer text-accent underline"
              data-testid="match-format-new"
            >
              {t("matches.admin.newSport")}
            </summary>
            <ActionForm action="match-format-create" className="mt-2 space-y-3">
              <input type="hidden" name="clubId" value={clubId} />
              <MatchFormatFields />
              <button type="submit" className={buttonClass}>
                {t("matches.admin.addSport")}
              </button>
            </ActionForm>
          </details>
        ) : null}
      </section>
      <section className="space-y-2" data-testid="match-formats-shipped">
        <h2 className="text-lg font-semibold">{t("matches.admin.shippedSports")}</h2>
        <ul className={listClass}>{list.items.filter((i) => i.format.key !== null).map(sport)}</ul>
      </section>
    </div>
  );
}
