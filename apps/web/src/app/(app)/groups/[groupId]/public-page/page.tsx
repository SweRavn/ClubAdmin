// SPDX-License-Identifier: AGPL-3.0-only
// "Lagets sida" (P3.11, ADR 0077): what a team shows on the club's public
// page, one tap each, among what the club allows. A children's team shows
// names or times, never both.
import { PUBLIC_INTRODUCTION_MAX, PUBLIC_SHOWS } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import { Copy } from "../../../../../components/copy.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import { getGroupPublicPage } from "../../../../../server/data.ts";
import { siteUrl } from "../../../../../server/http.ts";
import { isAvailableGroupItem } from "../../../../../server/public-items.ts";
import { publicPath } from "../../../../../server/public-path.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicSiteAdmin.team.title") };
}

export default async function GroupPublicPageSettings({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const [t, tAll, page] = await Promise.all([
    getTranslations("publicSiteAdmin"),
    getTranslations(),
    getGroupPublicPage(groupId),
  ]);
  const items = page.items.flatMap((i) =>
    isAvailableGroupItem(i.key) ? [{ ...i, key: i.key }] : [],
  );
  const on = items.filter((i) => i.on).map((i) => i.key);
  const visible = page.siteOn && page.shown;
  const address = publicPath(page.clubSlug, `teams/${page.slug}`);
  const hidden = <input type="hidden" name="groupId" value={groupId} />;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="public-site.team">{t("team.title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("team.intro")}</p>
        <FormError code={query.error} />
        <p data-testid="team-page-state">
          {visible ? (
            <>
              <a href={address} className="break-all text-accent underline">
                {address}
              </a>{" "}
              <Copy text={siteUrl(address)} what={tAll("forms.address")} />
            </>
          ) : page.siteOn ? (
            t("team.hidden")
          ) : (
            t("team.siteOff")
          )}
        </p>
      </div>

      {page.childrens ? (
        <section aria-labelledby="team-shows" className="space-y-2" data-testid="team-shows">
          <h2 id="team-shows" className="text-lg font-semibold">
            {t("team.shows.title")}
          </h2>
          <p className="text-sm">{t("team.shows.text")}</p>
          <ActionForm action="group-public-shows" className="flex flex-wrap gap-2">
            {hidden}
            {PUBLIC_SHOWS.map((value) => (
              <TapChoice
                key={value}
                name="shows"
                value={value}
                chosen={page.shows === value}
                testId={`shows-${value}`}
              >
                {t(`team.shows.${value}`)}
              </TapChoice>
            ))}
          </ActionForm>
        </section>
      ) : null}

      <section aria-labelledby="team-items" className="space-y-2">
        <h2 id="team-items" className="text-lg font-semibold">
          {t("team.items")}
        </h2>
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised px-4">
          {items.map((item) => (
            <li
              key={item.key}
              className="flex flex-wrap items-center gap-3 py-3"
              data-testid={`team-item-${item.key}`}
            >
              <div className="min-w-0 flex-1">
                <p>{t(`items.${item.key}.name`)}</p>
                <p className="text-sm text-muted">
                  {item.blockedBy ? t(`blocked.${item.blockedBy}`) : t(`items.${item.key}.hint`)}
                </p>
                {item.key === "results" && page.resultsHint ? (
                  <p className="text-sm">{t("team.resultsHint")}</p>
                ) : null}
                {item.key === "squad" && page.squad && !item.blockedBy ? (
                  <p className="text-sm" data-testid="squad-count">
                    {t("team.squadCount", page.squad)}{" "}
                    <a href={`/groups/${groupId}/consents`} className="text-accent underline">
                      {t("team.toConsents")}
                    </a>
                  </p>
                ) : null}
              </div>
              {item.blockedBy && !item.on ? null : (
                <ActionForm action="group-public-item">
                  {hidden}
                  {on.map((key) => (
                    <input key={key} type="hidden" name="current" value={key} />
                  ))}
                  <input type="hidden" name="item" value={item.key} />
                  <TapChoice
                    name="on"
                    value={item.on ? "false" : "true"}
                    chosen={item.on}
                    testId={`team-toggle-${item.key}`}
                  >
                    {item.on ? t("shown") : t("hidden")}
                  </TapChoice>
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      </section>

      {on.includes("match_reports") || on.includes("blog") ? (
        <section aria-labelledby="team-posts" className="space-y-2" data-testid="team-posts">
          <h2 id="team-posts" className="text-lg font-semibold">
            {t("team.posts.title")}
          </h2>
          <p>
            <a href={`/groups/${groupId}/public-posts`} className="text-accent underline">
              {t("team.posts.link")}
            </a>
          </p>
          <p>{t("team.posts.members")}</p>
          <p className="text-sm text-muted">{t("team.posts.membersHint")}</p>
          <ActionForm action="group-member-posts" className="flex flex-wrap gap-2">
            {hidden}
            {([true, false] as const).map((value) => (
              <TapChoice
                key={String(value)}
                name="on"
                value={String(value)}
                chosen={page.memberPosts === value}
                testId={`member-posts-${value}`}
              >
                {t(value ? "team.posts.yes" : "team.posts.no")}
              </TapChoice>
            ))}
          </ActionForm>
        </section>
      ) : null}

      <ActionForm action="group-public-introduction" className="space-y-2">
        {hidden}
        <label className="block space-y-1">
          <span className="font-medium">{t("team.introduction")}</span>
          <span className="block text-sm text-muted">{t("team.introductionHint")}</span>
          <textarea
            name="introduction"
            rows={4}
            maxLength={PUBLIC_INTRODUCTION_MAX}
            defaultValue={page.introduction ?? ""}
            className={inputClass}
            data-testid="team-introduction"
          />
        </label>
        <button type="submit" className={buttonClass} data-testid="team-introduction-save">
          {t("team.saveIntroduction")}
        </button>
      </ActionForm>
    </div>
  );
}
