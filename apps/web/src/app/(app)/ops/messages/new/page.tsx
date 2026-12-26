// SPDX-License-Identifier: AGPL-3.0-only
// A new message to the clubs (P3.26 part C), empty or from the template for a
// security incident (docs/operations/incident.md) in every language. Saving
// makes a draft; nothing is sent from here.
import { PLATFORM_MESSAGE_LOCALES } from "@laganda/shared";
import { BackLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import type { OpsPageProps } from "../../../../../components/ops.tsx";
import { MessageFields } from "../../../../../components/ops-messages.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getOpsOverview } from "../../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.messages.new") };
}

export default async function NewOpsMessagePage({ searchParams }: OpsPageProps) {
  const [query, t, overview] = await Promise.all([
    searchParams,
    getTranslations("ops.messages"),
    getOpsOverview(),
  ]);
  if (!overview?.capabilities.includes("messages")) forbidden();
  const incident = query.template === "incident";
  const texts = incident
    ? Object.fromEntries(
        await Promise.all(
          PLATFORM_MESSAGE_LOCALES.map(async (locale) => {
            const text = await getTranslations({ locale, namespace: "ops.messages.incident" });
            return [locale, { title: text("title"), body: text("body") }] as const;
          }),
        ),
      )
    : {};
  return (
    <div className="space-y-4" data-testid="ops-message-new">
      <BackLink href="/ops/messages">{t("title")}</BackLink>
      <PageHeading helpTopic="ops.message">{t("new")}</PageHeading>
      <FormError code={query.error} />
      <ActionForm action="ops-message-create" guard className="max-w-prose space-y-5">
        <MessageFields
          texts={texts}
          message={
            incident ? { kind: "security", audience: "managers", allClubs: true } : undefined
          }
        />
        <button type="submit" className={buttonClass}>
          {t("form.create")}
        </button>
      </ActionForm>
    </div>
  );
}
