// SPDX-License-Identifier: AGPL-3.0-only
// "Avgifter" for a group's leaders (P3.7, decision 7): whether each
// player's fees are paid, open or overdue, never the amounts. Only when
// the club lets leaders see it (off by default); the counts include the
// protected players the leader may not see by name (ADR 0022).
import { enumKey } from "@laganda/i18n";
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupFees } from "../../../../../server/data.ts";

type Props = { params: Promise<{ groupId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.groupTitle") };
}

export default async function GroupFeesPage({ params }: Props) {
  const { groupId } = await params;
  const [t, group] = await Promise.all([getTranslations(), getGroup(groupId)]);
  if (!group.canReadFees) notFound();
  const fees = await getGroupFees(group.clubId, group.id);
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="space-y-6" data-testid="group-fees-page">
      <p className="text-sm text-muted">
        <a href={`/groups/${group.id}`} className="underline">
          {group.name}
        </a>
      </p>
      <PageHeading helpTopic="fees.group">{t("fees.groupTitle")}</PageHeading>
      {fees === null ? (
        <p className="text-muted" data-testid="group-fees-off">
          {t("fees.groupOff")}
        </p>
      ) : (
        <>
          <p data-testid="group-fees-counts">{t("fees.groupCounts", fees.counts)}</p>
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {fees.items.map((i) => (
              <li
                key={i.person.id}
                className="flex items-center justify-between gap-3 p-3 text-sm"
                data-testid="group-fee"
                data-state={i.state}
              >
                <PersonName person={i.person} protectedLabel={protectedLabel} />
                <span>{t(enumKey("fees.groupStates", i.state))}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
