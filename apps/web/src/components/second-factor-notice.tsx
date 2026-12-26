// SPDX-License-Identifier: AGPL-3.0-only
// Said before a form is filled in whose saving needs a second factor, to
// whoever has logged in without one (P3.33). Once per page and `about` (a
// list with a form per row says it at the first).
import { getTranslations } from "next-intl/server";
import { cache } from "react";

import { getMe } from "../server/data.ts";
import { SecondFactorLink } from "./second-factor-link.tsx";

const said = cache(() => new Set<string>());

export async function SecondFactorNotice({ about }: { about: string }) {
  const [t, me] = await Promise.all([getTranslations(), getMe()]);
  if (me.mfa || said().has(about)) return null;
  said().add(about);
  return (
    <div
      className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
      data-testid="second-factor-needed"
    >
      {t("secondFactor.needed")}
      <SecondFactorLink />
    </div>
  );
}
