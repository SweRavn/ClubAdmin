// SPDX-License-Identifier: AGPL-3.0-only
// 404: also what a person sees for another club's pages or a person they
// may not see (the API answers 404, never revealing that it exists). This one
// is for addresses that are no page at all; (app)/not-found.tsx for the rest.

import { getTranslations } from "next-intl/server";

import { ErrorPage } from "../components/error-page.tsx";
import { signedInFrame } from "../components/signed-in-frame.tsx";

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
