// SPDX-License-Identifier: AGPL-3.0-only
// News from the club (P3.11 part B), perhaps from an announcement.
import { isUuid, uuidv7 } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { PostEditor } from "../../../../../../components/post-editor.tsx";
import { getAnnouncement, getClubPosts } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicPosts.new.news") };
}

export default async function NewClubPostPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, posts] = await Promise.all([
    getTranslations("publicPosts"),
    getClubPosts(clubId, "limit=1"),
  ]);
  if (!posts) forbidden();
  const { announcementId } = query;
  const from =
    typeof announcementId === "string" && isUuid(announcementId)
      ? (await getAnnouncement(clubId, announcementId)).announcement
      : null;
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <p className="text-sm">
          <a href={`/clubs/${clubId}/public-posts`} className="text-accent underline">
            {t("title")}
          </a>
        </p>
        <PageHeading helpTopic="public-site.posts">{t("new.news")}</PageHeading>
        <FormError code={query.error} />
        {from ? <Notice>{t("fromAnnouncementHint")}</Notice> : null}
      </div>
      <PostEditor
        postId={uuidv7()}
        scope={{ clubId }}
        kind="news"
        activityId={null}
        announcementId={from?.id ?? null}
        title={from?.title ?? ""}
        body={from?.body ?? ""}
        roster={[]}
        send="new"
      />
    </div>
  );
}
