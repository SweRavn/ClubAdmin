// SPDX-License-Identifier: AGPL-3.0-only
// The bottom of every page: who runs the installation, what the product is
// for (one sentence, with its mark and name) and, for AGPL-3.0 section 13, the
// exact source of the running version (docs/licensing.md). The version and
// the licences are on the About page. Its data is kept in the web server
// (server/installation.ts), so it adds no request to a page view.

import { helpHome } from "@laganda/help";
import { TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { getSource } from "../server/installation.ts";
import { HostingNotice } from "./hosting-notice.tsx";

export async function Footer() {
  const [t, locale, source] = await Promise.all([getTranslations(), getLocale(), getSource()]);
  return (
    <footer className="mt-auto border-t border-border bg-surface">
      <div className="mx-auto max-w-5xl space-y-3 px-4 py-4 text-sm text-muted">
        <HostingNotice />
        <div className="space-y-2">
          <p
            className="flex items-center gap-2 text-2xl font-extrabold text-fg"
            data-testid="footer-logo"
          >
            {/* A picture, not a drawing: this is on every page, and pages have a budget. */}
            <span className="product-mark size-8" />
            {t("common.appName")}
          </p>
          <p className="max-w-prose" data-testid="philosophy">
            {t("footer.philosophy")}
          </p>
        </div>
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <TextLink href="/about" data-testid="about-link">
            {t("footer.about")}
          </TextLink>
          <TextLink href={helpHome(locale)} data-testid="help-link">
            {t("footer.help")}
          </TextLink>
          <TextLink href="/privacy" data-testid="privacy-link">
            {t("footer.privacy")}
          </TextLink>
          <TextLink
            href={source?.url ?? "/api/v1/meta/source"}
            data-testid="source-link"
            rel="noopener"
          >
            {t("footer.source")}
          </TextLink>
        </p>
      </div>
    </footer>
  );
}
