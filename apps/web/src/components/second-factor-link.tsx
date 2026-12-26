// SPDX-License-Identifier: AGPL-3.0-only
// Shown where something needs a second factor: how to add and use one, and
// back to this page afterwards.
import { TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { currentPath } from "../server/data.ts";
import { secondFactorPage } from "../server/second-factor.ts";

export async function SecondFactorLink() {
  const [t, path] = await Promise.all([getTranslations(), currentPath()]);
  const back = new URL(path, "https://internal.invalid");
  back.searchParams.delete("error");
  return (
    <TextLink
      href={secondFactorPage(`${back.pathname}${back.search}`)}
      className="mt-1 text-sm"
      data-testid="second-factor-link"
    >
      {t("secondFactor.how")}
    </TextLink>
  );
}
