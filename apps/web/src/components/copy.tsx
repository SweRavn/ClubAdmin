// SPDX-License-Identifier: AGPL-3.0-only
// The copy button beside a link, a code, a number or an address that people
// hand on or type somewhere else (ADR 0055, rule 11). Only for what the page
// itself shows in full.
import { getTranslations } from "next-intl/server";

import { CopyButton } from "./copy-button.tsx";

export async function Copy({ text, what }: { text: string; what: string }) {
  const t = await getTranslations("forms");
  // `what` ("OCR-nummer") tells the buttons of a page apart.
  return <CopyButton text={text} label={t("copyWhat", { what })} done={t("copied")} />;
}
