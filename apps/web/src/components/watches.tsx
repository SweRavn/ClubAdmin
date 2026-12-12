// SPDX-License-Identifier: AGPL-3.0-only
// Watches on the web (P3.19 part A): who may read or manage the club's
// watches, a source's name in the reader's language, its health as a word,
// and the tabs Inkorg / Källor. Items are public news of organisations,
// never personal data.
import type { WatchSource } from "@clubadmin/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getMyClubs } from "../server/data.ts";

type Names = { sv?: string | undefined; en?: string | undefined; nb?: string | undefined };

/** The club and what the caller may do with its watches (the API decides in the end). */
export async function watchAccess(clubId: string) {
  const mine = await getMyClubs();
  const found = mine.clubs.find((c) => c.club.id === clubId);
  if (!found) notFound();
  const permissions = found.permissions as readonly string[];
  return {
    club: found.club,
    read: permissions.includes("club.watches.read"),
    manage: permissions.includes("club.watches.manage"),
    // Forwarding makes the club's announcement draft (its sender's permission too).
    forward:
      permissions.includes("club.watches.manage") &&
      permissions.includes("club.announcements.send"),
  };
}

/** A source's name in the reader's language, else another one given. */
export function sourceName(names: Names, locale: string): string {
  return names[locale as "sv"] ?? names.sv ?? names.nb ?? names.en ?? "";
}

/** A source's health: not fetched yet, OK, failing, not responding or switched off. */
export function sourceStatus(
  source: Pick<WatchSource, "status" | "lastFetchedAt">,
): "pending" | WatchSource["status"] {
  if (source.status === "disabled") return "disabled";
  return source.lastFetchedAt === null ? "pending" : source.status;
}

const STATUS_CLASS: Record<ReturnType<typeof sourceStatus>, string> = {
  pending: "border border-border text-muted",
  active: "bg-accent-soft text-fg",
  failing: "bg-protected-soft text-fg",
  dead: "bg-protected-soft text-fg",
  disabled: "border border-border text-muted",
};

export async function SourceStatus({
  source,
}: {
  source: Pick<WatchSource, "status" | "lastFetchedAt">;
}) {
  const t = await getTranslations();
  const status = sourceStatus(source);
  return (
    <span
      className={`inline-block rounded px-1.5 py-0.5 text-xs ${STATUS_CLASS[status]}`}
      data-testid="watch-source-status"
      data-status={status}
    >
      {t(`watches.status.${status}`)}
    </span>
  );
}

export async function WatchesNav({
  clubId,
  current,
}: {
  clubId: string;
  current: "inbox" | "sources";
}) {
  const t = await getTranslations();
  const tabs = [
    ["inbox", `/clubs/${clubId}/watches`],
    ["sources", `/clubs/${clubId}/watches/sources`],
  ] as const;
  return (
    <nav className="flex flex-wrap gap-2 border-b border-border pb-2 text-sm">
      {tabs.map(([key, href]) => (
        <a
          key={key}
          href={href}
          aria-current={key === current ? "page" : undefined}
          className={
            key === current ? "rounded bg-accent-soft px-2 py-1 font-medium" : "px-2 py-1 underline"
          }
          data-testid={`watches-tab-${key}`}
        >
          {t(`watches.${key}`)}
        </a>
      ))}
    </nav>
  );
}
