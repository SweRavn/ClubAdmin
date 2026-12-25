// SPDX-License-Identifier: AGPL-3.0-only
// A new match report or post of a team (P3.11 part B). A report starts with
// its match; an announcement may be the start of a post, to be rewritten.
import { isUuid, type PublicPostKind, uuidv7 } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { forbidden } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { PostEditor, rosterOf } from "../../../../../../components/post-editor.tsx";
import {
  getAnnouncement,
  getGroup,
  getGroupCalendarIfAllowed,
  getGroupMembers,
  getGroupPosts,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
const DAY_MS = 86_400_000;

export async function generateMetadata() {
  return { title: (await getTranslations())("publicPosts.new.blog") };
}

export default async function NewGroupPostPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const idOf = (name: string) => {
    const value = query[name];
    return typeof value === "string" && isUuid(value) ? value : null;
  };
  const kind: PublicPostKind = query.kind === "match_report" ? "match_report" : "blog";
  const activityId = kind === "match_report" ? idOf("activityId") : null;
  const announcementId = kind === "blog" ? idOf("announcementId") : null;
  const [t, group, posts, members] = await Promise.all([
    getTranslations("publicPosts"),
    getGroup(groupId),
    getGroupPosts(groupId, "limit=1"),
    getGroupMembers(groupId, 200),
  ]);
  if (!posts) forbidden();
  const from = announcementId
    ? (await getAnnouncement(group.clubId, announcementId)).announcement
    : null;
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <p className="text-sm">
          <a href={`/groups/${groupId}/public-posts`} className="text-accent underline">
            {t("title")}
          </a>
        </p>
        <PageHeading helpTopic="public-site.posts">{t(`new.${kind}`)}</PageHeading>
        <FormError code={query.error} />
        {from ? <Notice>{t("fromAnnouncementHint")}</Notice> : null}
      </div>
      {!posts.kinds.includes(kind) ? (
        <p>{t("nothingOn")}</p>
      ) : kind === "match_report" && !activityId ? (
        <ChooseMatch groupId={groupId} />
      ) : (
        <PostEditor
          postId={uuidv7()}
          scope={{ groupId }}
          kind={kind}
          activityId={activityId}
          announcementId={from?.id ?? null}
          title={from?.title ?? ""}
          body={from?.body ?? ""}
          roster={rosterOf(members?.items ?? [])}
          send="new"
        />
      )}
    </div>
  );
}

async function ChooseMatch({ groupId }: { groupId: string }) {
  const now = Date.now();
  const [t, locale, timeZone, calendar] = await Promise.all([
    getTranslations("publicPosts"),
    getLocale(),
    getTimeZone(),
    getGroupCalendarIfAllowed(
      groupId,
      new Date(now - 30 * DAY_MS).toISOString(),
      new Date(now).toISOString(),
    ),
  ]);
  const matches = (calendar?.items ?? [])
    .filter((a) => a.kind === "match" && a.status !== "cancelled")
    .toReversed();
  return (
    <section aria-labelledby="choose-match" className="space-y-3">
      <h2 id="choose-match" className="text-lg font-semibold">
        {t("chooseMatch")}
      </h2>
      {matches.length === 0 ? (
        <p>{t("noMatches")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised px-4">
          {matches.map((m) => (
            <li key={m.id} className="py-3">
              <a
                href={`/groups/${groupId}/public-posts/new?kind=match_report&activityId=${m.id}`}
                className="text-accent underline"
                data-testid="report-match"
              >
                {m.opponent ?? m.title}
              </a>{" "}
              <span className="text-sm text-muted">
                {formatDateTime(m.startsAt, { locale, timeZone, dateStyle: "medium" })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
