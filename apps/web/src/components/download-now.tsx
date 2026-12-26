// SPDX-License-Identifier: AGPL-3.0-only
// After logging in again for a download: the page starts it by itself (also
// without JavaScript), and offers the link should the browser not.
import { TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

export async function DownloadNow({ href }: { href: string }) {
  const t = await getTranslations();
  return (
    <p role="status" className="rounded-md bg-accent-soft px-3 py-2" data-testid="download-now">
      <meta httpEquiv="refresh" content={`0;url=${href}`} />
      {t("downloads.starting")} <TextLink href={href}>{t("downloads.link")}</TextLink>
    </p>
  );
}
