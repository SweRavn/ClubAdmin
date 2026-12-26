// SPDX-License-Identifier: AGPL-3.0-only
// Who may switch the app to the test server (S.4, ADR 0086): give the right
// by exact login address, and take it back. The console never says why an
// address did not work, nor whose it is.
import { enumKey } from "@laganda/i18n";
import { LinkButton, openerClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { one, opsFormats, type OpsPageProps, ReasonField } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsTestUsers } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.testUsers.title") };
}

export default async function OpsTestUsersPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const [t, format, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsTestUsers(one(query.cursor)),
  ]);
  if (!page) forbidden();
  const done = ["added", "ended"].find((k) => query[k]);
  return (
    <div className="space-y-6" data-testid="ops-test-users">
      <PageHeading helpTopic="ops.testUsers">{t("ops.testUsers.title")}</PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(enumKey("ops.testUsers.done", done))}</Notice> : null}
      <p className="max-w-prose text-sm text-muted">{t("ops.testUsers.intro")}</p>
      {page.switchedOn ? null : <Notice>{t("ops.testUsers.off")}</Notice>}
      {page.items.length === 0 ? (
        <p className="text-sm">{t("ops.testUsers.empty")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {page.items.map((u) => (
            <li key={u.id} className="space-y-2 p-3" data-testid="ops-test-user">
              <p className="font-medium">{u.label}</p>
              <p className="text-sm text-muted">
                {u.reason} ·{" "}
                {u.givenBy
                  ? t("ops.testUsers.given", { date: format.day(u.since), operator: u.givenBy })
                  : t("ops.testUsers.givenOnServer", { date: format.day(u.since) })}
              </p>
              <details>
                <summary className={openerClass}>{t("ops.testUsers.end")}</summary>
                <ActionForm action="ops-test-user-end" className="mt-2 space-y-3">
                  <input type="hidden" name="testUserId" value={u.id} />
                  <p className="max-w-prose text-sm text-muted">{t("ops.testUsers.endHelp")}</p>
                  <ReasonField />
                  <button type="submit" className={secondaryButtonClass}>
                    {t("ops.testUsers.end")}
                  </button>
                </ActionForm>
              </details>
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton href={`/ops/test-users?cursor=${page.nextCursor}`}>{t("ops.more")}</LinkButton>
      ) : null}

      <section aria-labelledby="ops-test-user-add" className="space-y-3">
        <h2 id="ops-test-user-add" className="text-lg font-semibold">
          {t("ops.testUsers.add")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("ops.testUsers.addIntro")}</p>
        <ActionForm action="ops-test-user-add" className="max-w-prose space-y-3" guard>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("ops.testUsers.email")}</span>
            <input name="email" type="email" required autoComplete="off" className={inputClass} />
          </label>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("ops.testUsers.label")}</span>
            <input name="label" required maxLength={80} className={inputClass} />
            <span className="block text-xs text-muted">{t("ops.testUsers.labelHelp")}</span>
          </label>
          <ReasonField help={t("ops.testUsers.reasonHelp")} />
          <button type="submit" className={buttonClass}>
            {t("ops.testUsers.submit")}
          </button>
        </ActionForm>
      </section>
    </div>
  );
}
