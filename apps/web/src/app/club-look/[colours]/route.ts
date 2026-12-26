// SPDX-License-Identifier: AGPL-3.0-only
// The style sheet with a club's colours for its members' pages (P3.32, server/club-look.ts).
import { lookStylesheet } from "../../../server/club-look.ts";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ colours: string }> },
): Promise<Response> {
  const css = lookStylesheet((await params).colours);
  if (!css) return new Response(null, { status: 404 });
  return new Response(css, {
    headers: {
      "content-type": "text/css; charset=utf-8",
      // The address is the content: a day is short enough to change the rules here.
      "cache-control": "public, max-age=86400",
    },
  });
}
