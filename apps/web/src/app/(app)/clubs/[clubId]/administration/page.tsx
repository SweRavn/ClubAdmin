// SPDX-License-Identifier: AGPL-3.0-only
// The club's administration in one place (P2.7c): members, roles and
// permissions (the role matrix, giving a role), the club and what it does,
// activities and places, money, tools, and privacy and logs. Each link only
// for those who hold its permission (components/administration.ts); the
// pages themselves check again.
import { RowLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ADMINISTRATION_PERMISSIONS,
  administrationFor,
} from "../../../../../components/administration.ts";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getEntitlements, getMyClubs, getWatchUnreadCount } from "../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("administration.title") };
}

export default async function AdministrationPage({ params }: Props) {
  const { clubId } = await params;
  const [t, mine, entitlements] = await Promise.all([
    getTranslations(),
    getMyClubs(),
    getEntitlements(clubId),
  ]);
  const club = mine.clubs.find((c) => c.club.id === clubId);
  const permissions: readonly string[] = club?.permissions ?? [];
  if (!club || !permissions.some((p) => ADMINISTRATION_PERMISSIONS.has(p))) notFound();
  const sections = administrationFor(permissions, (feature) =>
    feature === "billing"
      ? entitlements?.billingEnabled === true
      : entitlements?.features[feature] === true,
  );
  // Watches (P3.19): the unread news as a badge on its entry.
  const unreadWatches = permissions.includes("club.watches.read")
    ? await getWatchUnreadCount(clubId)
    : null;
  const badges: Record<string, string | undefined> = unreadWatches
    ? { watches: unreadWatches >= 100 ? t("watches.manyUnread") : String(unreadWatches) }
    : {};

  return (
    <div className="space-y-6" data-testid="administration">
      <PageHeading helpTopic="club.administration">{t("administration.title")}</PageHeading>
      <p className="text-muted">{t("administration.intro")}</p>
      <p className="flex flex-wrap gap-3 text-sm" data-testid="administration-legend">
        <KindBadge kind="manage" label={t("administration.kindManage")} />
        <span className="text-muted">{t("administration.kindManageHint")}</span>
        <KindBadge kind="view" label={t("administration.kindView")} />
        <span className="text-muted">{t("administration.kindViewHint")}</span>
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {sections.map((section) => (
          <section
            key={section.key}
            aria-labelledby={`admin-${section.key}`}
            className="min-w-0 rounded-lg border border-border bg-raised p-4"
            data-testid={`administration-${section.key}`}
          >
            <h2 id={`admin-${section.key}`} className="mb-2 font-semibold">
              {t(section.title)}
            </h2>
            <ul className="space-y-1">
              {section.links.map((l) => (
                <li key={l.key} className="flex items-center gap-2" data-kind={l.kind}>
                  <KindBadge
                    kind={l.kind}
                    label={
                      l.kind === "manage"
                        ? t("administration.kindManage")
                        : t("administration.kindView")
                    }
                  />
                  <RowLink
                    href={`/clubs/${clubId}${l.path}`}
                    className="min-w-0 break-words"
                    data-testid={`administration-link-${l.key}`}
                  >
                    {t(l.label)}
                  </RowLink>
                  {badges[l.key] ? (
                    <span
                      className="rounded-full bg-accent px-1.5 text-xs text-accent-fg"
                      aria-label={t("watches.unreadCount", { count: unreadWatches ?? 0 })}
                      data-testid={`administration-badge-${l.key}`}
                    >
                      {badges[l.key]}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Pages that change something and overviews that are only read look apart (P2.7c). */
function KindBadge({ kind, label }: { kind: "manage" | "view"; label: string }) {
  return (
    <span
      className={`inline-flex w-24 shrink-0 justify-center rounded px-1.5 py-0.5 text-xs ${
        kind === "manage" ? "bg-accent-soft text-fg" : "border border-border text-muted"
      }`}
      data-testid={`kind-${kind}`}
    >
      {kind === "manage" ? "⚙ " : "👁 "}
      {label}
    </span>
  );
}
