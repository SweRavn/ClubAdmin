// SPDX-License-Identifier: AGPL-3.0-only
// 404 for an address that is no page (page.tsx): with the menu for someone logged in.

import { getTranslations } from "next-intl/server";

import { ErrorPage } from "../../components/error-page.tsx";
import { signedInFrame } from "../../components/signed-in-frame.tsx";

export default async function NotFound() {
  const t = await getTranslations();
  const frame = await signedInFrame();
  const page = (
    <ErrorPage
      framed={frame !== null}
      testId="not-found"
      title={t("errors.notFound.title")}
      text={t("errors.notFound.text")}
    />
  );
  return frame ? frame(page) : page;
}
