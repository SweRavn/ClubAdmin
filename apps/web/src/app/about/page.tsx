// SPDX-License-Identifier: AGPL-3.0-only
// About the product and this installation, also without a login: the running
// version and its exact source (AGPL-3.0 section 13), the licences, who runs
// the service, and the manifesto.
import { helpHome } from "@laganda/help";
import { hasHostingOrganization } from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { HostingNotice } from "../../components/hosting-notice.tsx";
import { Markdown } from "../../components/markdown.tsx";
import { OpenPage } from "../../components/open-page.tsx";
import licences from "../../licenses.json";
import { webConfig } from "../../server/config.ts";
import { getVersion } from "../../server/data.ts";
import { getHosting, getSource } from "../../server/installation.ts";
import { manifesto } from "../../server/manifesto.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("aboutPage.title") };
}

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default async function AboutPage() {
  const [t, locale, source, version, hosting] = await Promise.all([
    getTranslations(),
    getLocale(),
    getSource(),
    getVersion(),
    getHosting(),
  ]);
  const sourceUrl = source?.url ?? webConfig().SOURCE_URL;
  const link = "text-accent underline";
  return (
    <OpenPage>
      <div className="max-w-2xl space-y-8" data-testid="about">
        <h1 className="text-2xl font-semibold">{t("aboutPage.title")}</h1>

        <Part id="version" title={t("aboutPage.version")}>
          {version ? (
            <p className="break-words" data-testid="version">
              {version.commit === "unknown"
                ? version.version
                : t("aboutPage.versionText", {
                    version: version.version,
                    commit: version.commit.slice(0, 12),
                  })}
            </p>
          ) : null}
          <p>
            {t("aboutPage.sourceText")}{" "}
            <a href={sourceUrl} rel="noopener" className={link} data-testid="about-source">
              {t("aboutPage.source")}
            </a>
          </p>
        </Part>

        <Part id="licence" title={t("aboutPage.licence")}>
          <p>{t("aboutPage.licenceText")}</p>
          <p>
            <a href={`${sourceUrl}/LICENSE`} rel="noopener" className={link}>
              {t("aboutPage.licenceLink")}
            </a>
          </p>
          <h3 className="pt-2 font-semibold">{t("aboutPage.thirdParty")}</h3>
          <p>{t("aboutPage.thirdPartyText")}</p>
          <p>
            <a href="/about/licences" className={link} data-testid="third-party">
              {t("aboutPage.thirdPartyLink", { count: licences.packages.length })}
            </a>
          </p>
        </Part>

        {hosting && hasHostingOrganization(hosting) ? (
          <Part id="hosting" title={t("aboutPage.hosting")}>
            <HostingNotice />
          </Part>
        ) : null}

        <Part id="more" title={t("aboutPage.more")}>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            <li>
              <a href={helpHome(locale)} className={link}>
                {t("footer.help")}
              </a>
            </li>
            <li>
              <a href="/privacy" className={link}>
                {t("footer.privacy")}
              </a>
            </li>
          </ul>
        </Part>

        <Part id="manifesto" title={t("aboutPage.manifesto")}>
          <Markdown source={manifesto(locale, sourceUrl)} testId="manifesto" />
        </Part>
      </div>
    </OpenPage>
  );
}
