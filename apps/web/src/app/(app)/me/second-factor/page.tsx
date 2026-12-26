// SPDX-License-Identifier: AGPL-3.0-only
// Two-step verification: add an authenticator app or a security key on
// Zitadel's page, then log in again with it. ?returnTo= is the page that
// asked for the second factor.
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { PageHeading } from "../../../../components/page-heading.tsx";
import { oidcConfigured, webConfig } from "../../../../server/config.ts";
import { getMe } from "../../../../server/data.ts";
import { safeReturnTo } from "../../../../server/return-to.ts";
import { addSecondFactorPath } from "../../../../server/second-factor.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("secondFactor.title") };
}

export default async function SecondFactorPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const [t, me, search] = await Promise.all([getTranslations(), getMe(), searchParams]);
  const returnTo = safeReturnTo(
    typeof search.returnTo === "string" ? search.returnTo : null,
    "/me/profile",
  );
  return (
    <div className="space-y-4">
      <PageHeading helpTopic="account.second-factor">{t("secondFactor.title")}</PageHeading>
      <p data-testid="second-factor-state">{me.mfa ? t("account.mfa.on") : t("account.mfa.off")}</p>
      <p>{t("secondFactor.intro")}</p>
      {oidcConfigured(webConfig()) ? (
        <ol className="list-inside list-decimal space-y-4">
          <li className="space-y-2">
            <span className="font-medium">{t("secondFactor.add.title")}</span>
            <p>{t("secondFactor.add.body")}</p>
            <LinkButton href={addSecondFactorPath(returnTo)} data-testid="add-second-factor">
              {t("secondFactor.add.button")}
            </LinkButton>
          </li>
          <li className="space-y-2">
            <span className="font-medium">{t("secondFactor.use.title")}</span>
            <p>{t("secondFactor.use.body")}</p>
            <LinkButton
              href={`/auth/login/start?returnTo=${encodeURIComponent(returnTo)}`}
              data-testid="use-second-factor"
            >
              {t("secondFactor.use.button")}
            </LinkButton>
          </li>
        </ol>
      ) : (
        <p className="text-muted">{t("login.notConfigured")}</p>
      )}
      <p className="text-sm text-muted">{t("secondFactor.lost")}</p>
    </div>
  );
}
