// SPDX-License-Identifier: AGPL-3.0-only
// The software by others that the web, the API and the worker run, with its
// licences (src/licenses.json: `pnpm --filter @laganda/web licenses:generate`).
import { BackLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { OpenPage } from "../../../components/open-page.tsx";
import licences from "../../../licenses.json";

export async function generateMetadata() {
  return { title: (await getTranslations())("aboutPage.thirdParty") };
}

export default async function LicencesPage() {
  const t = await getTranslations();
  return (
    <OpenPage>
      <div className="max-w-2xl space-y-4">
        <p className="text-sm">
          <BackLink href="/about">← {t("aboutPage.back")}</BackLink>
        </p>
        <h1 className="text-2xl font-semibold">{t("aboutPage.thirdParty")}</h1>
        <p>{t("aboutPage.thirdPartyText")}</p>
        <table className="w-full table-fixed text-left text-sm" data-testid="licences">
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className="w-2/3 py-2 pr-3">
                {t("aboutPage.package")}
              </th>
              <th scope="col" className="py-2">
                {t("aboutPage.licence")}
              </th>
            </tr>
          </thead>
          <tbody>
            {licences.packages.map(([name, version, licence]) => (
              <tr key={`${name}@${version}`} className="border-b border-border align-top">
                <td className="py-1.5 pr-3 break-words">{`${name} ${version}`}</td>
                <td className="py-1.5 break-words">{licence}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </OpenPage>
  );
}
