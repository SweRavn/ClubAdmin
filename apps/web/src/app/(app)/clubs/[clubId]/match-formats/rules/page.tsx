// SPDX-License-Identifier: AGPL-3.0-only
// A form's rule card from the club's formats (P3.24), where the club
// managers write the club's own words on it.
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { RuleCardView, wantedForm } from "../../../../../../components/match-rules.tsx";
import { matchFormatAccess } from "../../../../../../components/matches.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getMatchFormats, getRuleNote } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matchRules.title") };
}

export default async function ClubRulesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const access = await matchFormatAccess(clubId);
  if (!access.manage && access.teams.length === 0) notFound();
  const formats = await getMatchFormats(clubId, true);
  const form = wantedForm(query.format, formats?.items.map((i) => i.format) ?? []);
  if (!form) notFound();
  const note = await getRuleNote(clubId, form.id ?? form.key ?? "");
  const base = `/clubs/${clubId}/match-formats`;
  return (
    <div className="space-y-6" data-testid="club-rules">
      <div>
        <p className="text-sm">
          <a className="text-accent underline" href={base}>
            {t("matches.admin.title")}
          </a>
        </p>
        <PageHeading helpTopic="matches.rules">{t("matchRules.title")}</PageHeading>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("matchRules.savedNote")}</Notice> : null}
      <RuleCardView
        form={form}
        note={note}
        search={typeof query.q === "string" ? query.q.slice(0, 60) : ""}
        base={`${base}/rules`}
        clubId={clubId}
      />
    </div>
  );
}
