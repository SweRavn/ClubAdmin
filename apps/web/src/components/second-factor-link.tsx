// SPDX-License-Identifier: AGPL-3.0-only
// Shown where something needs a second factor: how to add and use one, and
// back to this page afterwards. In development (DEV_AUTH, P1.6b): how to log
// in with it.
import { TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { webConfig } from "../server/config.ts";
import { currentPath } from "../server/data.ts";
import { secondFactorPage } from "../server/second-factor.ts";

export async function SecondFactorLink() {
  const [t, path] = await Promise.all([getTranslations(), currentPath()]);
  const back = new URL(path, "https://internal.invalid");
  back.searchParams.delete("error");
  const here = `${back.pathname}${back.search}`;
  if (webConfig().DEV_AUTH) {
    return (
      <span className="mt-1 block text-sm" data-testid="dev-mfa-hint">
        {t("joinErrors.devMfaHint")}{" "}
        <TextLink href={`/login?mfa=1&returnTo=${encodeURIComponent(here)}`}>
          {t("joinErrors.devMfaLink")}
        </TextLink>
      </span>
    );
  }
  return (
    <TextLink
      href={secondFactorPage(here)}
      className="mt-1 text-sm"
      data-testid="second-factor-link"
    >
      {t("secondFactor.how")}
    </TextLink>
  );
}
