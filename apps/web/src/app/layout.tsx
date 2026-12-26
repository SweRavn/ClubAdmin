// SPDX-License-Identifier: AGPL-3.0-only
import "./globals.css";
import "../i18n/types.ts";

import { isProductLook } from "@laganda/shared";
import { DismissTooltips } from "@laganda/ui/dismiss-tooltips";
import { buttonClass } from "@laganda/ui/links";
import type { Viewport } from "next";
import { headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { BrowserTimeZone } from "../components/browser-time-zone.tsx";
import { ClientTextsProvider } from "../components/client-texts.tsx";
import { EarlySubmits } from "../components/early-submits.tsx";
import { Footer } from "../components/footer.tsx";
import { fontClass } from "../fonts/figtree.ts";
import { colourPair, lookClass, lookHref } from "../server/club-look.ts";
import { isTestServer } from "../server/config.ts";
import { getPageLook } from "../server/context.ts";
import { currentPath, getMe, getSession } from "../server/data.ts";
import { isHelpPath } from "../server/help-path.ts";
import { isPublicPage } from "../server/public-pages.ts";

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: { default: t("common.appName"), template: `%s · ${t("common.appName")}` } };
}

/** To the edges of the screen, so that the bar of a phone reaches its bottom (globals.css). */
export const viewport: Viewport = { viewportFit: "cover" };

async function theme(): Promise<"light" | "dark" | undefined> {
  // A club's public page (P3.11): its own colours on white, and nobody's session.
  if (await isPublicPage()) return "light";
  if (!(await getSession())) return undefined;
  try {
    const preference = (await getMe()).preferences.theme;
    return preference === "light" || preference === "dark" ? preference : undefined;
  } catch {
    return undefined;
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [locale, t, dataTheme, publicPage, look] = await Promise.all([
    getLocale(),
    getTranslations(),
    theme(),
    isPublicPage(),
    getPageLook(),
  ]);
  const colours = look && !isProductLook(look) ? colourPair(look) : null;
  // The request's own policy, from proxy.ts.
  const nonce = /'nonce-([^']+)'/.exec((await headers()).get("content-security-policy") ?? "")?.[1];
  // Client components get translated texts from the server, never the
  // catalogues (they stay out of the browser bundle).
  const texts = {
    errorTitle: t("errors.generic.title"),
    errorText: t("errors.generic.text"),
    errorReference: t.raw("errors.reference") as string,
    retry: t("common.retry"),
    copyErrorId: t("forms.copyWhat", { what: t("forms.errorId") }),
    copied: t("forms.copied"),
  };
  return (
    <html
      lang={locale}
      data-theme={dataTheme}
      className={colours ? `${fontClass} ${lookClass(colours)}` : fontClass}
    >
      {/* The club's colours (ADR 0092). In the head, so nothing is painted before they are there. */}
      {colours ? <link rel="stylesheet" href={lookHref(colours)} precedence="club" /> : null}
      <body className="flex min-h-dvh flex-col bg-bg text-fg antialiased">
        {/* A public page has no form that posts (ADR 0077). */}
        {publicPage ? null : <EarlySubmits nonce={nonce} />}
        {publicPage ? null : <DismissTooltips />}
        <a
          href="#main"
          className={`${buttonClass} sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50`}
        >
          {t("common.skipToContent")}
        </a>
        {isTestServer() ? (
          <p
            className="border-b border-border bg-surface px-4 py-2 text-center text-sm font-semibold"
            data-testid="test-server"
          >
            {t("common.testServer")}
          </p>
        ) : null}
        <ClientTextsProvider texts={texts}>{children}</ClientTextsProvider>
        {/* The public pages have a footer of their own and set no cookie (ADR 0077). */}
        {publicPage ? null : (
          <>
            <Footer />
            {/* It sets a cookie, which the help does without (P3.14). */}
            {isHelpPath(await currentPath()) ? null : <BrowserTimeZone />}
          </>
        )}
      </body>
    </html>
  );
}
