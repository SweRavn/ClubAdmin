// SPDX-License-Identifier: AGPL-3.0-only
// Who wants to start a club here (P1.1; its page P3.26 part B): approve or
// refuse, with a message to the applicant and a reason for the operators.
import { LinkButton } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { one, opsFormats, type OpsPageProps, ReasonField } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsClubRequests } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.requests.title") };
}

export default async function OpsCreationRequestsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const [t, format, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsClubRequests("pending", one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  return (
    <div className="space-y-4" data-testid="ops-creation-requests">
      <PageHeading helpTopic="ops.requests">{t("ops.requests.title")}</PageHeading>
      <FormError code={query.error} />
      {query.decided ? <Notice>{t("ops.requests.decided")}</Notice> : null}
      {page.items.length === 0 ? (
        <p className="text-muted">{t("ops.requests.empty")}</p>
      ) : (
        <ul className="space-y-4">
          {page.items.map((r) => (
            <li
              key={r.id}
              className="space-y-3 rounded-lg border border-border p-4"
              data-testid="ops-creation-request"
            >
              <div>
                <h2 className="text-lg font-semibold">
                  {r.name} <span className="text-sm text-muted">{r.country}</span>
                </h2>
                <p className="text-sm text-muted">
                  {t("ops.requests.asked", { date: format.day(r.createdAt), address: r.slug })}
                </p>
              </div>
              <ActionForm action="ops-club-request" className="space-y-3">
                <input type="hidden" name="requestId" value={r.id} />
                <label className="block space-y-1">
                  <span className="block text-sm font-medium">{t("ops.requests.message")}</span>
                  <input
                    name="message"
                    required
                    minLength={5}
                    maxLength={500}
                    className={inputClass}
                  />
                  <span className="block text-xs text-muted">{t("ops.requests.messageHelp")}</span>
                </label>
                <ReasonField />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    name="decision"
                    value="approve"
                    className={secondaryButtonClass}
                  >
                    {t("ops.requests.approve")}
                  </button>
                  <button
                    type="submit"
                    name="decision"
                    value="reject"
                    className={secondaryButtonClass}
                  >
                    {t("ops.requests.reject")}
                  </button>
                </div>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton href={`/ops/creation-requests?cursor=${page.nextCursor}`}>
          {t("ops.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
