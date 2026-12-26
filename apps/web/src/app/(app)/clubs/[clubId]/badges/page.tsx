// SPDX-License-Identifier: AGPL-3.0-only
// The club's badges (P3.23 part C, ADR 0073): club managers add, change and
// stop using them; everyone in the club reads what they are and take.
import type { Badge } from "@laganda/shared";
import { openerClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getClubBadges } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("badges.title") };
}

export default async function ClubBadgesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const list = await getClubBadges(clubId);
  const fields = (badge?: Badge) => (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      {badge ? <input type="hidden" name="badgeId" value={badge.id} /> : null}
      <label className="block text-sm">
        {t("badges.name")}
        <input
          name="name"
          required
          maxLength={60}
          defaultValue={badge?.name}
          className={inputClass}
        />
      </label>
      <label className="block text-sm">
        {t("badges.description")}
        <textarea
          name="description"
          maxLength={500}
          rows={2}
          defaultValue={badge?.description ?? ""}
          className={inputClass}
        />
      </label>
    </>
  );
  return (
    <div className="space-y-6" data-testid="club-badges">
      <div className="space-y-1">
        <PageHeading helpTopic="badges.catalogue">{t("badges.title")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("badges.clubIntro")}</p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("badges.saved")}</Notice> : null}
      {list.items.length === 0 ? (
        <p className="text-muted">{t("badges.none")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
          {list.items.map((badge) => (
            <li key={badge.id} className="space-y-1 px-3 py-2" data-testid="badge">
              <p>
                <span className={badge.archived ? "text-muted" : "font-medium"}>{badge.name}</span>
                {badge.archived ? (
                  <span className="text-sm text-muted">{` · ${t("badges.archived")}`}</span>
                ) : null}
              </p>
              {badge.description ? <p className="text-sm text-muted">{badge.description}</p> : null}
              {list.canManage ? (
                <details>
                  <summary
                    className={openerClass}
                    aria-label={`${t("badges.change")}: ${badge.name}`}
                  >
                    {t("badges.change")}
                  </summary>
                  <div className="max-w-xl space-y-3 py-2">
                    <ActionForm action="badge" className="space-y-3">
                      {fields(badge)}
                      <button type="submit" className={buttonClass}>
                        {t("badges.save")}
                      </button>
                    </ActionForm>
                    <ActionForm
                      action="badge-archive"
                      className="flex flex-wrap items-center gap-2 text-sm"
                    >
                      <input type="hidden" name="clubId" value={clubId} />
                      <input type="hidden" name="badgeId" value={badge.id} />
                      <input type="hidden" name="archived" value={String(!badge.archived)} />
                      <button
                        type="submit"
                        className={secondaryButtonClass}
                        data-testid="badge-archive"
                      >
                        {t(badge.archived ? "badges.restore" : "badges.archive")}
                      </button>
                      {badge.archived ? null : (
                        <span className="text-muted">{t("badges.archiveHint")}</span>
                      )}
                    </ActionForm>
                  </div>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {list.canManage ? (
        <section aria-labelledby="new-badge" className="max-w-xl space-y-3">
          <h2 id="new-badge" className="text-lg font-semibold">
            {t("badges.new")}
          </h2>
          <ActionForm action="badge" className="space-y-3" testId="new-badge-form">
            {fields()}
            <button type="submit" className={buttonClass} data-testid="badge-add">
              {t("badges.add")}
            </button>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
