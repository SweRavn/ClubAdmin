// SPDX-License-Identifier: AGPL-3.0-only
// The stylesheet with a public page's colours (P3.11, server/public-theme.ts).
import { themeStylesheet } from "../../../server/public-theme.ts";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ colours: string }> },
): Promise<Response> {
  const css = themeStylesheet((await params).colours);
  if (!css) return new Response(null, { status: 404 });
  return new Response(css, {
    headers: {
      "content-type": "text/css; charset=utf-8",
      // The address is the content: a day is short enough to change the rules here.
      "cache-control": "public, max-age=86400",
    },
  });
}
