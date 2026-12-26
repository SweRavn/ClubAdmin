// SPDX-License-Identifier: AGPL-3.0-only
// One applet under review (P3.18): the manifest rendered for reading (När /
// Om / Gör with every language's texts), what changed since the previous
// version, and the decision: approve, reject or ask for changes (with a
// note to the club), block one found harmful (pauses every installation)
// or lift the block.
import { enumKey } from "@laganda/i18n";
import { BackLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import {
  localized,
  ManifestDiff,
  manifestDiff,
  ManifestView,
} from "../../../../../components/automations.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { getAppletReview } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ appletId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.review.title") };
}

const DECISIONS = ["approve", "request_changes", "reject", "block", "unblock"] as const;

export default async function AppletReviewPage({ params, searchParams }: Props) {
  const [{ appletId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const applet = await getAppletReview(appletId);
  const decisions = DECISIONS.filter((d) =>
    applet.status === "blocked" ? d === "unblock" : d !== "unblock",
  );
  return (
    <div className="space-y-6" data-testid="applet-review-detail">
      <p className="text-sm">
        <BackLink href="/ops/applet-reviews">{t("automations.review.title")}</BackLink>
      </p>
      <div>
        <h1 className="text-2xl font-semibold">{localized(applet.name, locale)}</h1>
        <p className="text-sm text-muted">
          {applet.publisher ? t("automations.publisher", { club: applet.publisher.name }) : ""} ·{" "}
          <span className="font-mono">{applet.key}</span> ·{" "}
          {t("automations.version", { version: applet.latestVersion })} ·{" "}
          {t(enumKey("automations.appletStatus", applet.status))}
        </p>
        <p className="mt-1 max-w-prose">{localized(applet.description, locale)}</p>
      </div>
      <FormError code={query.error} />
      <section className="rounded-lg border border-border p-4">
        <ManifestView manifest={applet.manifest} />
      </section>
      <section className="space-y-2" aria-labelledby="review-diff">
        <h2 id="review-diff" className="text-lg font-semibold">
          {t("automations.review.diff")}
        </h2>
        {applet.previousManifest ? (
          <ManifestDiff lines={manifestDiff(applet.previousManifest, applet.manifest)} />
        ) : (
          <p className="text-sm text-muted" data-testid="review-first-version">
            {t("automations.review.firstVersion")}
          </p>
        )}
      </section>
      <section className="space-y-2" aria-labelledby="review-decision">
        <h2 id="review-decision" className="text-lg font-semibold">
          {t("automations.review.decision")}
        </h2>
        <ActionForm action="decide-applet" className="space-y-3" testId="review-form">
          <input type="hidden" name="appletId" value={applet.id} />
          <fieldset className="space-y-1">
            {decisions.map((d, i) => (
              <label key={d} className="flex items-center gap-2 text-sm">
                <input type="radio" name="decision" value={d} defaultChecked={i === 0} />
                {t(enumKey("automations.decisions", d))}
              </label>
            ))}
          </fieldset>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("automations.review.note")}</span>
            <textarea name="note" rows={3} maxLength={500} className={inputClass} />
          </label>
          <button type="submit" className={buttonClass} data-testid="review-submit">
            {t("automations.review.submit")}
          </button>
        </ActionForm>
      </section>
    </div>
  );
}
