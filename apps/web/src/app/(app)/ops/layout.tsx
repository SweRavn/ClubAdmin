// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P1.13; club types P1.15 B): only for platform
// operators acting as operators with a second factor; everyone else gets the
// forbidden page. Club name and country only, never member data. Billing
// shows only with BILLING_ENABLED; the installed plugins (P2.7); the
// watched sources (P3.19); suspicious networks (S.1); the hosting
// organisation shown at the bottom of every page.
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getOpsClubTypes, getOpsSubscriptions } from "../../../server/data.ts";

export default async function OpsLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations();
  const [types, billing] = await Promise.all([
    getOpsClubTypes(),
    // Billing routes exist only with BILLING_ENABLED.
    getOpsSubscriptions("limit=1").catch(() => null),
  ]);
  if (!types) forbidden();
  return (
    <div className="space-y-6" data-testid="ops">
      <nav className="flex flex-wrap gap-x-4 gap-y-2 border-b border-border pb-2 text-sm">
        <a href="/ops/club-types" className="font-medium underline">
          {t("clubTypes.title")}
        </a>
        <a href="/ops/plugins" className="font-medium underline">
          {t("plugins.opsTitle")}
        </a>
        <a href="/ops/applet-reviews" className="font-medium underline">
          {t("automations.review.title")}
        </a>
        <a href="/ops/watch-sources" className="font-medium underline">
          {t("watches.ops.title")}
        </a>
        <a href="/ops/suspicious-networks" className="font-medium underline">
          {t("suspiciousNetworks.title")}
        </a>
        <a href="/ops/hosting" className="font-medium underline">
          {t("hostingOrganization.title")}
        </a>
        {billing ? (
          <a href="/ops/billing" className="font-medium underline">
            {t("billing.ops.title")}
          </a>
        ) : null}
      </nav>
      <p className="text-sm text-muted">{t("billing.ops.noMemberData")}</p>
      {children}
    </div>
  );
}
