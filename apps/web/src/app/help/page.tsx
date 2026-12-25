// SPDX-License-Identifier: AGPL-3.0-only
// /help: the help in the reader's language, as the browser asks for it.
import { helpHome } from "@laganda/help";
import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

export const dynamic = "force-dynamic";

export default async function HelpInMyLanguagePage(): Promise<never> {
  redirect(helpHome(await getLocale()));
}
