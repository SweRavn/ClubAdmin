// SPDX-License-Identifier: AGPL-3.0-only
// The operators' part of the two-person rule (P1.15 A3, ADR 0084): suspending
// an administrator in a club with only two. Which club and why, never who:
// the operator calls the club first.
import { GoLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { ClubNoteFields, opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsSuspensions } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.suspensions.title") };
}

export default async function OpsSuspensionsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const [t, format, list] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsSuspensions(),
  ]);
  if (!list) forbidden();
  return (
    <div className="space-y-6" data-testid="ops-suspensions">
      <PageHeading helpTopic="ops.suspensions">{t("ops.suspensions.title")}</PageHeading>
      <FormError code={query.error} />
      {query.done ? <Notice>{t("ops.suspensions.done")}</Notice> : null}
      <p className="max-w-prose">{t("ops.suspensions.intro")}</p>
      {list.items.length === 0 ? (
        <p className="text-muted">{t("ops.suspensions.empty")}</p>
      ) : (
        <ul className="space-y-4">
          {list.items.map((s) => (
            <li
              key={s.id}
              className="space-y-3 rounded-lg border border-border p-4"
              data-testid="ops-suspension"
            >
              <h2 className="text-lg font-semibold">
                <GoLink href={`/ops/clubs/${s.clubId}`}>{s.clubName}</GoLink>
              </h2>
              <p className="max-w-prose text-sm">
                {[
                  `${t(`administrators.reasons.${s.reason}`)}.`,
                  t("ops.suspensions.asked", {
                    when: format.time(s.requestedAt),
                    until: format.time(s.expiresAt),
                  }),
                  ...(s.demote ? [t("ops.suspensions.demote")] : []),
                  ...(s.reason === "compromised" ? [t("ops.suspensions.compromised")] : []),
                ].join(" ")}
              </p>
              <ActionForm action="ops-suspension-confirm" className="space-y-3">
                <input type="hidden" name="clubId" value={s.clubId} />
                <input type="hidden" name="suspensionId" value={s.id} />
                <ClubNoteFields />
                <button type="submit" className={buttonClass}>
                  {t("ops.suspensions.confirm")}
                </button>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
