// SPDX-License-Identifier: AGPL-3.0-only
// Who runs the installation, as the operators wrote it: the logo, the name
// with its link, and a short text (plain text; their own words). Nothing
// when nothing is set.
import { hasHostingOrganization, type HostingOrganization, hostingTextFor } from "@laganda/shared";
import { TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { getHosting } from "../server/installation.ts";

export const hostingLogoUrl = (logoId: string): string => `/api/v1/meta/hosting/logo/${logoId}`;

export function HostingLogo({
  logo,
  alt,
}: {
  logo: NonNullable<HostingOrganization["logo"]>;
  alt: string;
}) {
  return (
    <img
      src={hostingLogoUrl(logo.id)}
      alt={alt}
      width={logo.width}
      height={logo.height}
      className="h-auto max-h-10 w-auto max-w-40 shrink-0"
      data-testid="hosting-logo"
    />
  );
}

export async function HostingNotice() {
  const [t, locale, hosting] = await Promise.all([getTranslations(), getLocale(), getHosting()]);
  if (!hosting || !hasHostingOrganization(hosting)) return null;
  const text = hostingTextFor(hosting.texts, locale);
  const name = hosting.name;
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted"
      data-testid="hosting"
    >
      {/* The name stands beside it, when there is one. */}
      {hosting.logo ? <HostingLogo logo={hosting.logo} alt="" /> : null}
      <div className="min-w-0 flex-1 basis-60 space-y-0.5">
        {name ? (
          <p>
            {t("hostingOrganization.hostedBy")}{" "}
            {hosting.url ? (
              <TextLink href={hosting.url} rel="noopener">
                {name}
              </TextLink>
            ) : (
              name
            )}
          </p>
        ) : null}
        {text ? (
          <p
            className="max-w-prose break-words whitespace-pre-line"
            lang={text.locale === locale ? undefined : text.locale}
            data-testid="hosting-text"
          >
            {text.text}
          </p>
        ) : null}
      </div>
    </div>
  );
}
