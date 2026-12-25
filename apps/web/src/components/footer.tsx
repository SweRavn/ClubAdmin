// SPDX-License-Identifier: AGPL-3.0-only
// The bottom of every page: who runs the installation, what the product is
// for (the manifesto's first sentence) and, for AGPL-3.0 section 13, the
// exact source of the running version (docs/licensing.md). The version and
// the licences are on the About page. Its data is kept in the web server
// (server/installation.ts), so it adds no request to a page view.

import { helpHome } from "@laganda/help";
import { getLocale, getTranslations } from "next-intl/server";

import { getSource } from "../server/installation.ts";
import { HostingNotice } from "./hosting-notice.tsx";

export async function Footer() {
  const [t, locale, source] = await Promise.all([getTranslations(), getLocale(), getSource()]);
  const link = "text-accent underline";
  return (
    <footer className="mt-auto border-t border-border bg-surface">
      <div className="mx-auto max-w-5xl space-y-3 px-4 py-4 text-sm text-muted">
        <HostingNotice />
        <p className="max-w-prose" data-testid="philosophy">
          {t("footer.philosophy")}
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <a href="/about" className={link} data-testid="about-link">
            {t("footer.about")}
          </a>
          <a href={helpHome(locale)} className={link} data-testid="help-link">
            {t("footer.help")}
          </a>
          <a href="/privacy" className={link} data-testid="privacy-link">
            {t("footer.privacy")}
          </a>
          <a
            href={source?.url ?? "/api/v1/meta/source"}
            className={link}
            data-testid="source-link"
            rel="noopener"
          >
            {t("footer.source")}
          </a>
        </p>
      </div>
    </footer>
  );
}
