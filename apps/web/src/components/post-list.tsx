// SPDX-License-Identifier: AGPL-3.0-only
// The posts of a team or the club, for those who write and publish them.
import { enumKey } from "@laganda/i18n";
import type { Post } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

export async function PostRows({
  posts,
  group,
  testId,
}: {
  posts: readonly Post[];
  /** Say which team each is from (the club's list). */
  group: boolean;
  testId: string;
}) {
  const [t, locale, timeZone] = await Promise.all([getTranslations(), getLocale(), getTimeZone()]);
  const when = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "medium" });
  return (
    <ul
      className="divide-y divide-border rounded-lg border border-border bg-raised px-4"
      data-testid={testId}
    >
      {posts.map((post) => {
        const status = post.pending?.status ?? post.status;
        return (
          <li key={post.id} className="space-y-1 py-3" data-status={post.status}>
            <a
              href={`/public-posts/${post.id}`}
              className="font-medium break-words text-accent underline"
            >
              {post.pending?.title ?? post.title}
            </a>
            <p className="text-sm text-muted">
              {[
                ...(group && post.group ? [post.group.name] : []),
                t(enumKey("publicSite.kinds", post.kind)),
                t(enumKey("publicPosts.statuses", status)),
                ...(post.publishedAt ? [when(post.publishedAt)] : []),
                ...(post.author ? [personLabel(post.author)] : []),
              ].join(" · ")}
            </p>
            {post.reports.length > 0 ? (
              <p className="text-sm font-medium">
                {t("publicPosts.reportedCount", { count: post.reports.length })}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
