// SPDX-License-Identifier: AGPL-3.0-only
// The way from a match or an announcement to a post on the club's public
// page (P3.11 part B): shown to those who may write it, where it is on.
import type { PublicPostKind } from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getEntitlements, getGroupPosts, getMyPermissions } from "../server/data.ts";

/** Whether the viewer may write a post of the kind now: in the team, or news for the club. */
async function mayWrite(clubId: string, groupId: string | null, kind: PublicPostKind) {
  if ((await getEntitlements(clubId))?.features.public_pages !== true) return false;
  if (groupId) return (await getGroupPosts(groupId, "limit=1"))?.kinds.includes(kind) === true;
  return (await getMyPermissions(clubId)).permissions.some(
    (p) => p === "club.public_posts.publish",
  );
}

export async function WriteReportLink({
  clubId,
  groupIds,
  activityId,
}: {
  clubId: string;
  groupIds: readonly string[];
  activityId: string;
}) {
  // A match is one team's; a friendly between two of the club's has two.
  const teams = (
    await Promise.all(
      groupIds
        .slice(0, 2)
        .map(async (id) => ((await mayWrite(clubId, id, "match_report")) ? [id] : [])),
    )
  ).flat();
  if (!teams[0]) return null;
  const t = await getTranslations("publicPosts.new");
  return (
    <p>
      <LinkButton
        href={`/groups/${teams[0]}/public-posts/new?kind=match_report&activityId=${activityId}`}
        data-testid="write-match-report"
      >
        {t("match_report")}
      </LinkButton>
    </p>
  );
}

export async function ShowOnWebsiteLink({
  clubId,
  groupId,
  announcementId,
}: {
  clubId: string;
  groupId: string | null;
  announcementId: string;
}) {
  if (!(await mayWrite(clubId, groupId, groupId ? "blog" : "news"))) return null;
  const t = await getTranslations("publicPosts");
  const path = groupId ? `/groups/${groupId}/public-posts` : `/clubs/${clubId}/public-posts`;
  return (
    <p>
      <LinkButton
        href={`${path}/new?kind=${groupId ? "blog" : "news"}&announcementId=${announcementId}`}
        data-testid="announcement-to-website"
      >
        {t("fromAnnouncement")}
      </LinkButton>
    </p>
  );
}
