// SPDX-License-Identifier: AGPL-3.0-only
// The catalogue's automations for operators (P3.26 part B): how many clubs
// have each and how often it fails. One that misbehaves is paused for
// everyone; the clubs then turn theirs on again themselves.
import { GoLink, LinkButton, openerClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../components/action-form.tsx";
import { localized } from "../../../../components/automations.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { one, opsFormats, type OpsPageProps, ReasonField } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsApplets } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.applets.title") };
}

export default async function OpsAppletsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const [t, locale, format, page] = await Promise.all([
    getTranslations(),
    getLocale(),
    opsFormats(),
    getOpsApplets(one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  return (
    <div className="space-y-4" data-testid="ops-applets">
      <PageHeading helpTopic="ops.applets">{t("ops.applets.title")}</PageHeading>
      <p className="max-w-prose text-sm text-muted">{t("ops.applets.intro")}</p>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("ops.applets.saved")}</Notice> : null}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {page.items.map((a) => (
          <li key={a.id} className="space-y-1 p-3" data-testid="ops-applet">
            <p className="font-medium">
              <GoLink href={`/ops/applet-reviews/${a.id}`}>{localized(a.name, locale)}</GoLink>
              {a.blocked ? ` · ${t("ops.applets.paused")}` : ""}
            </p>
            <p className="text-sm text-muted">
              {a.publisherName
                ? t("automations.publisher", { club: a.publisherName })
                : t("ops.applets.official")}
              {" · "}
              {a.numbers
                ? t("ops.applets.numbers", {
                    clubs: a.numbers.clubs,
                    runs: a.numbers.runs,
                    failed: a.numbers.failed,
                    share: format.percent(a.numbers.runs ? a.numbers.failed / a.numbers.runs : 0),
                  })
                : t("ops.applets.unused")}
            </p>
            <details>
              <summary className={openerClass}>
                {t(a.blocked ? "ops.applets.allow" : "ops.applets.pause")}
              </summary>
              <ActionForm action="ops-applet-pause" className="mt-2 space-y-2">
                <input type="hidden" name="appletId" value={a.id} />
                <input type="hidden" name="decision" value={a.blocked ? "unblock" : "block"} />
                <ReasonField help={a.publisherName ? t("ops.applets.reasonShown") : undefined} />
                <button type="submit" className={secondaryButtonClass}>
                  {t(a.blocked ? "ops.applets.allow" : "ops.applets.pause")}
                </button>
              </ActionForm>
            </details>
          </li>
        ))}
      </ul>
      {page.nextCursor ? (
        <LinkButton href={`/ops/applets?cursor=${page.nextCursor}`}>{t("ops.more")}</LinkButton>
      ) : null}
    </div>
  );
}
