// SPDX-License-Identifier: AGPL-3.0-only
// iOS Universal Links (P3.2): the app may open invitation links.
import { appleAppSiteAssociation } from "../../../server/app-links.ts";
import { webConfig } from "../../../server/config.ts";

export const dynamic = "force-dynamic";

export function GET(): Response {
  const body = appleAppSiteAssociation(webConfig());
  return body
    ? Response.json(body, { headers: { "cache-control": "public, max-age=3600" } })
    : new Response(null, { status: 404 });
}
