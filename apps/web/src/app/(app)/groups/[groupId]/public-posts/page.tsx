// SPDX-License-Identifier: AGPL-3.0-only
// A team's match reports and posts (P3.11 part B): what waits first, for
// those who publish; for a writer, their own.
import { isUuid } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PostRows } from "../../../../../components/post-list.tsx";
import { getGroup, getGroupPosts } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicPosts.title") };
}

export default async function GroupPostsPage({ params, searchParams }: Props) {
  const [{ groupId }, { cursor }] = await Promise.all([params, searchParams]);
  const after = typeof cursor === "string" && isUuid(cursor) ? `cursor=${cursor}` : "";
  const [t, group, waiting, posts] = await Promise.all([
    getTranslations("publicPosts"),
    getGroup(groupId),
    getGroupPosts(groupId, "status=waiting"),
    getGroupPosts(groupId, after),
  ]);
  if (!posts || !waiting) forbidden();
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="public-site.posts">{t("title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("groupIntro", { group: group.name })}</p>
      </div>
      {posts.kinds.length > 0 ? (
        <ul className="flex flex-wrap gap-3">
          {posts.kinds.map((kind) => (
            <li key={kind}>
              <a
                href={`/groups/${groupId}/public-posts/new?kind=${kind}`}
                className={secondaryButtonClass}
                data-testid={`new-${kind}`}
              >
                {t(`new.${kind}`)}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("nothingOn")}</p>
      )}
      {waiting.items.length > 0 ? (
        <section aria-labelledby="posts-waiting" className="space-y-2">
          <h2 id="posts-waiting" className="text-lg font-semibold">
            {t("waiting")}
          </h2>
          <PostRows posts={waiting.items} group={false} testId="posts-waiting" />
        </section>
      ) : null}
      <section aria-labelledby="posts-all" className="space-y-2">
        <h2 id="posts-all" className="text-lg font-semibold">
          {t("all")}
        </h2>
        {posts.items.length > 0 ? (
          <PostRows posts={posts.items} group={false} testId="posts-all" />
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
