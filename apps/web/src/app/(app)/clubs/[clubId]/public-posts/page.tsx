// SPDX-License-Identifier: AGPL-3.0-only
// The club's news and its teams' posts (P3.11 part B): what waits for
// somebody to read it first.
import { isUuid } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PostRows } from "../../../../../components/post-list.tsx";
import { getClubPosts } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicPosts.title") };
}

export default async function ClubPostsPage({ params, searchParams }: Props) {
  const [{ clubId }, { cursor }] = await Promise.all([params, searchParams]);
  const after = typeof cursor === "string" && isUuid(cursor) ? `cursor=${cursor}` : "";
  const [t, waiting, posts] = await Promise.all([
    getTranslations("publicPosts"),
    getClubPosts(clubId, "status=waiting"),
    getClubPosts(clubId, after),
  ]);
  if (!posts || !waiting) forbidden();
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="public-site.posts">{t("title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("clubIntro")}</p>
        <p>
          <a
            href={`/clubs/${clubId}/public-posts/new`}
            className={secondaryButtonClass}
            data-testid="new-news"
          >
            {t("new.news")}
          </a>
        </p>
      </div>
      <section aria-labelledby="posts-waiting" className="space-y-2">
        <h2 id="posts-waiting" className="text-lg font-semibold">
          {t("waiting")}
        </h2>
        {waiting.items.length > 0 ? (
          <PostRows posts={waiting.items} group testId="posts-waiting" />
        ) : (
          <p className="text-muted">{t("waitingNone")}</p>
        )}
      </section>
      <section aria-labelledby="posts-all" className="space-y-2">
        <h2 id="posts-all" className="text-lg font-semibold">
          {t("all")}
        </h2>
        {posts.items.length > 0 ? (
          <PostRows posts={posts.items} group testId="posts-all" />
        ) : (
          <p className="text-muted">{t("none")}</p>
        )}
        {posts.nextCursor ? (
          <a href={`?cursor=${posts.nextCursor}`} className="text-accent underline">
            {t("older")}
          </a>
        ) : null}
      </section>
    </div>
  );
}
