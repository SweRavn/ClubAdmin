// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P1.13; club types P1.15 B): only for platform
// operators acting as operators with a second factor; everyone else gets the
// forbidden page. Club name and country only, never member data. Billing
// shows only with BILLING_ENABLED; the installed plugins (P2.7); the
// watched sources (P3.19); reports of shared content (P3.13); suspicious
// networks (S.1); the hosting organisation shown at the bottom of every page.
import { Tabs } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { pathBelow } from "../../../components/thing-header.tsx";
import { getOpsClubTypes, getOpsSubscriptions } from "../../../server/data.ts";

export default async function OpsLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations();
  const [below, types, billing] = await Promise.all([
    pathBelow("/ops"),
    getOpsClubTypes(),
    // Billing routes exist only with BILLING_ENABLED.
    getOpsSubscriptions("limit=1").catch(() => null),
  ]);
  if (!types) forbidden();
  return (
    <div className="space-y-6" data-testid="ops">
      <Tabs
        label={t("nav.ops")}
        items={[
          ["club-types", t("clubTypes.title")] as const,
          ["plugins", t("plugins.opsTitle")] as const,
          ["applet-reviews", t("automations.review.title")] as const,
          ["shared-content-reports", t("training.review.title")] as const,
          ["watch-sources", t("watches.ops.title")] as const,
          ["suspicious-networks", t("suspiciousNetworks.title")] as const,
          ["hosting", t("hostingOrganization.title")] as const,
          ...(billing ? [["billing", t("billing.ops.title")] as const] : []),
        ].map(([key, label]) => ({
          key,
          href: `/ops/${key}`,
          label,
          current: below.split("/")[1] === key,
        }))}
      />
      <p className="text-sm text-muted">{t("billing.ops.noMemberData")}</p>
      {children}
    </div>
  );
}
