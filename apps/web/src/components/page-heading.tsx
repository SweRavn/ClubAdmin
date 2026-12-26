// SPDX-License-Identifier: AGPL-3.0-only
// A page's heading with its "?" (P3.14). Every page declares its topic
// (packages/help/src/topics.ts); src/help-topics.test.ts fails for a page
// without one. While the topic waits for its text there is no "?".
// Below the heading: the tabs of the club's part the page belongs to
// (sections.ts, ADR 0055 rule 12), also where the heading shares its row
// with buttons (links.css: a row of their own, last).
import { hasHelp, type HelpTopicId } from "@laganda/help";
import { Tabs } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import type { ComponentPropsWithoutRef } from "react";

import { currentPath, getEntitlements, getMyClubs } from "../server/data.ts";
import { HelpButton } from "./help-button.tsx";
import { partsFor, sectionOf } from "./sections.ts";

export async function PageHeading({
  helpTopic,
  tabs = true,
  className = "text-2xl font-semibold",
  children,
  ...rest
}: ComponentPropsWithoutRef<"h1"> & {
  helpTopic: HelpTopicId;
  /** Without the tabs: where the part is not in use yet. */
  tabs?: boolean;
}) {
  const heading = (
    <h1 className={`min-w-0 ${className}`} {...rest}>
      {children}
    </h1>
  );
  return (
    <>
      {hasHelp(helpTopic) ? (
        <div className="flex items-center gap-1">
          {heading}
          <HelpButton topic={helpTopic} />
        </div>
      ) : (
        heading
      )}
      {tabs ? await sectionTabs() : null}
    </>
  );
}

/** The tabs of the page's part of the club; null: it belongs to none, or there is nothing to choose. */
async function sectionTabs() {
  const pathname = new URL(await currentPath(), "https://internal.invalid").pathname;
  const [, clubId, path] = /^\/clubs\/([0-9a-f-]{36})(\/.+)$/.exec(pathname) ?? [];
  const here = path ? sectionOf(path) : null;
  if (!clubId || !here) return null;
  const mine = (await getMyClubs()).clubs.find((c) => c.club.id === clubId);
  if (!mine) return null;
  const features = here.section.parts.some((p) => p.feature)
    ? (await getEntitlements(clubId))?.features
    : null;
  const parts = partsFor(here.section, mine.permissions, (f) => features?.[f] === true);
  if (parts.length < 2) return null;
  const t = await getTranslations();
  return (
    <Tabs
      label={t(here.section.label)}
      testId={`tabs-${here.section.key}`}
      items={parts.map((p) => ({
        key: p.key,
        href: `/clubs/${clubId}${p.path}`,
        label: t(p.label),
        current: p === here.part,
        testId: p.testId ?? `${here.section.key}-tab-${p.key}`,
      }))}
    />
  );
}
