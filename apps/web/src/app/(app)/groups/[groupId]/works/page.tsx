// SPDX-License-Identifier: AGPL-3.0-only
// A group's repertoire (P3.23 part B, ADR 0073): its works and those of the
// groups above it, with their sheet music. Everyone who sees the group's
// activities reads; those who plan them add works and change them.
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { SheetMusic, workDetails, WorkFields } from "../../../../../components/repertoire.tsx";
import { getGroup, getGroupWorks } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("profiles.toolNames.repertoire") };
}

export default async function GroupWorksPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const [group, works] = await Promise.all([getGroup(groupId), getGroupWorks(groupId)]);
  if (!works) notFound();
  return (
    <div className="space-y-6" data-testid="group-works">
      <div className="space-y-1">
        <PageHeading helpTopic="repertoire.works">{t("profiles.toolNames.repertoire")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("repertoire.intro")}</p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("repertoire.saved")}</Notice> : null}
      {works.items.length === 0 ? (
        <p className="text-muted">{t("repertoire.none")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
          {works.items.map((work) => {
            const details = workDetails(t, work);
            const own = work.groupId === group.id;
            return (
              <li key={work.id} className="space-y-1 px-3 py-2" data-testid="work">
                <p>
                  {works.canManage && own ? (
                    <a
                      href={`/groups/${group.id}/works/${work.id}`}
                      className="font-medium underline"
                    >
                      {work.title}
                    </a>
                  ) : (
                    <span className="font-medium">{work.title}</span>
                  )}
                  {details ? <span className="block text-sm text-muted">{details}</span> : null}
                </p>
                {work.notes ? <p className="whitespace-pre-line text-sm">{work.notes}</p> : null}
                {own ? null : <p className="text-sm text-muted">{t("repertoire.fromAbove")}</p>}
                <SheetMusic clubId={group.clubId} work={work} t={t} />
              </li>
            );
          })}
        </ul>
      )}
      {works.canManage && !group.archived ? (
        <section aria-labelledby="new-work" className="max-w-xl space-y-3">
          <h2 id="new-work" className="text-lg font-semibold">
            {t("repertoire.new")}
          </h2>
          <ActionForm action="work" className="space-y-3" testId="new-work-form">
            <input type="hidden" name="groupId" value={group.id} />
            <WorkFields />
            <button type="submit" className={buttonClass} data-testid="work-add">
              {t("repertoire.create")}
            </button>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
