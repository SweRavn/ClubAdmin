// SPDX-License-Identifier: AGPL-3.0-only
// The translated error of a joining action (?error=<detail code>).
import { enumKey } from "@laganda/i18n";
import { TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { webConfig } from "../server/config.ts";
import { currentPath } from "../server/data.ts";
import { loginAgainPath } from "../server/return-to.ts";
import { ErrorAtButton } from "./error-at-button.tsx";
import { SecondFactorLink } from "./second-factor-link.tsx";

export async function FormError({
  code,
  returnTo,
}: {
  code: string | string[] | undefined;
  /** Where to go on after logging in again (reauthentication_required); default: this page. */
  returnTo?: string | undefined;
}) {
  if (typeof code !== "string" || code === "") return null;
  const t = await getTranslations();
  const key = enumKey("joinErrors", code);
  // Fields marked in the form (P2.7c): the summary says how many, the form
  // shows each next to its field.
  const marked = (
    new URL(await currentPath(), "https://internal.invalid").searchParams.get("fields") ?? ""
  )
    .split(";")
    .filter(Boolean).length;
  const again = code === "reauthentication_required";
  const back = again ? new URL(await currentPath(), "https://internal.invalid") : null;
  back?.searchParams.delete("error");
  return (
    <ErrorAtButton>
      <p role="alert" className="rounded-md bg-protected-soft px-3 py-2" data-testid="form-error">
        {/* The error's own text when it has one; the general one counts the marked fields. */}
        {key !== "common.other" && code !== "invalid_input"
          ? t(key)
          : marked > 0
            ? t("fieldErrors.summary", { count: marked })
            : key === "common.other"
              ? t("joinErrors.failed")
              : t(key)}
        {code === "club_creation_domain_limit" && webConfig().OPERATOR_CONTACT_EMAIL ? (
          <TextLink href={`mailto:${webConfig().OPERATOR_CONTACT_EMAIL}`} className="mt-1 text-sm">
            {t("joinErrors.contactOperators")}
          </TextLink>
        ) : null}
        {code === "mfa_required" ? <SecondFactorLink /> : null}
        {again && back ? (
          <TextLink
            href={loginAgainPath(
              returnTo ?? `${back.pathname}${back.search}`,
              webConfig().DEV_AUTH,
            )}
            className="mt-1 text-sm"
            data-testid="login-again"
          >
            {t("joinErrors.loginAgain")}
          </TextLink>
        ) : null}
      </p>
    </ErrorAtButton>
  );
}

export function Notice({ children }: { children: string }) {
  return (
    <p role="status" className="rounded-md bg-accent-soft px-3 py-2" data-testid="notice">
      {children}
    </p>
  );
}
