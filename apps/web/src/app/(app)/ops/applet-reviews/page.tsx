// SPDX-License-Identifier: AGPL-3.0-only
// The operators' review queue of applets offered to the catalogue (P3.18,
// ADR 0066), oldest first. Operators see manifests and texts, never a
// club's data; the console asks for the second factor (the layout).
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { localized, triggerName } from "../../../../components/automations.tsx";
import { Notice } from "../../../../components/form-error.tsx";
import { getAppletReviews } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.review.title") };
}

export default async function AppletReviewsPage({ searchParams }: Props) {
  const [query, t, locale] = await Promise.all([searchParams, getTranslations(), getLocale()]);
  const queue = await getAppletReviews();
  if (!queue) forbidden();
  return (
    <div className="space-y-4" data-testid="applet-reviews">
      <h1 className="text-2xl font-semibold">{t("automations.review.title")}</h1>
      <p className="max-w-prose text-sm text-muted">{t("automations.review.intro")}</p>
      {typeof query.decided === "string" ? (
        <Notice>{t("automations.review.decided")}</Notice>
      ) : null}
      {queue.items.length === 0 ? (
        <p className="text-muted">{t("automations.review.empty")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {queue.items.map((a) => (
            <li key={a.id} className="p-3" data-testid="applet-review" data-applet-key={a.key}>
              <a href={`/ops/applet-reviews/${a.id}`} className="font-medium text-accent underline">
                {localized(a.name, locale)}
              </a>
              <p className="text-sm text-muted">
                {a.publisher ? t("automations.publisher", { club: a.publisher.name }) : ""} ·{" "}
                {triggerName(t, a.trigger)} ·{" "}
                {t("automations.version", { version: a.latestVersion })}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
