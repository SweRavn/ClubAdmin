// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P3.26, ADR 0084): only for platform operators acting
// as operators with a second factor; everyone else gets the forbidden page.
// The navigation shows what the operator's capabilities open; each page asks
// the API again. Clubs by name and state, never member data.
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { OpsNavigation } from "../../../components/ops.tsx";
import { getOpsOverview } from "../../../server/data.ts";

export default async function OpsLayout({ children }: { children: ReactNode }) {
  const [t, overview] = await Promise.all([getTranslations(), getOpsOverview()]);
  if (!overview) forbidden();
  return (
    <div className="space-y-6" data-testid="ops">
      <OpsNavigation overview={overview} />
      <p className="text-sm text-muted">{t("billing.ops.noMemberData")}</p>
      {children}
    </div>
  );
}
