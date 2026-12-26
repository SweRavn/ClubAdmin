// SPDX-License-Identifier: AGPL-3.0-only
// The text editor's words in one language (P3.28, ADR 0088): the same for
// everyone, asked for once per page, together with the editor.
import { localeOf } from "@laganda/i18n";
import { NextResponse } from "next/server";

import { editorTexts } from "../../../server/editor-texts.ts";
import { problem } from "../../../server/http.ts";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string }> },
): Promise<NextResponse> {
  const locale = localeOf((await params).locale);
  if (!locale) return problem("not-found");
  return NextResponse.json(await editorTexts(locale), {
    // A new version of the site has new words at once.
    headers: { "cache-control": "no-cache" },
  });
}
