// SPDX-License-Identifier: AGPL-3.0-only
// A help page or the index as JSON (P3.14), reached as /help/<locale>/<page>.json
// and /help/<locale>/index.json (next.config.ts). For the app and the search.
import { helpFile } from "../../../../server/help.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ locale: string; file: string }> },
): Promise<Response> {
  const { locale, file } = await params;
  return helpFile(request, locale, file);
}
