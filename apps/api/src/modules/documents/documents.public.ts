// SPDX-License-Identifier: AGPL-3.0-only
// The newest public documents on the club's home page (P3.11, ADR 0077). The
// page of all of them reads GET /public/clubs/:slug/documents (ADR 0049).
import { sql } from "@laganda/db";
import { z } from "@laganda/shared";

import type { PublicContentProvider } from "../../platform/domain/public-content.ts";

export interface PublicSiteDocumentRow {
  id: string;
  name: string;
  publishedAt: string | null;
}
export const DOCUMENTS_PUBLIC_CONTENT: PublicContentProvider<PublicSiteDocumentRow[]> = {
  item: "documents",
  select: (scope) => sql`app.public_site_documents(${scope.clubId}::uuid, ${scope.limit}::int)`,
  schema: z.array(
    z.object({ id: z.uuid(), name: z.string(), publishedAt: z.string().nullable() }).strict(),
  ),
};
