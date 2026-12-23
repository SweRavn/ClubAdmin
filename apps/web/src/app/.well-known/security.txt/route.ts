// SPDX-License-Identifier: AGPL-3.0-only
// Where to report a vulnerability (RFC 9116; S.3, docs/ncsc.md).
import { webConfig } from "../../../server/config.ts";
import { securityTxt } from "../../../server/security-txt.ts";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return new Response(securityTxt(webConfig(), new Date()), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
