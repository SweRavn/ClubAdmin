// SPDX-License-Identifier: AGPL-3.0-only
// What operators have done and why (P3.26 part B), newest first. A club sees
// what concerned it in its own log, with the explanation written for it and
// without the internal reason.
import { LinkButton } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { one, OperatorActionList, type OpsPageProps } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getOpsOperatorActions } from "../../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.log.title") };
}

export default async function OpsLogPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const [t, page] = await Promise.all([
    getTranslations(),
    getOpsOperatorActions(one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  return (
    <div className="space-y-4" data-testid="ops-log">
      <PageHeading helpTopic="ops.log">{t("ops.log.title")}</PageHeading>
      {page.items.length === 0 ? (
        <p className="text-muted">{t("ops.log.empty")}</p>
      ) : (
        <OperatorActionList actions={page.items} />
      )}
      {page.nextCursor ? (
        <LinkButton href={`/ops/operators/log?cursor=${page.nextCursor}`}>
          {t("ops.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
