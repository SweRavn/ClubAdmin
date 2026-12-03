// SPDX-License-Identifier: AGPL-3.0-only
// Android App Links (P3.2): the app may open invitation links.
import { androidAssetLinks } from "../../../server/app-links.ts";
import { webConfig } from "../../../server/config.ts";

export const dynamic = "force-dynamic";

export function GET(): Response {
  const body = androidAssetLinks(webConfig());
  return body
    ? Response.json(body, { headers: { "cache-control": "public, max-age=3600" } })
    : new Response(null, { status: 404 });
}
