// SPDX-License-Identifier: AGPL-3.0-only
// Opening a club's public document (P2.2, P3.11): the API gives a
// short-lived link, and the browser goes there.
import { z } from "@laganda/shared";

import { apiFetch } from "../../../../../server/api.ts";
import { isSlug } from "../../../../../server/public-pages.ts";

export const dynamic = "force-dynamic";

const Link = z.object({ url: z.url() });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string; documentId: string }> },
): Promise<Response> {
  const { slug, documentId } = await params;
  if (!isSlug(slug)) return new Response(null, { status: 404 });
  const res = await apiFetch(
    `/api/v1/public/clubs/${slug}/documents/${encodeURIComponent(documentId)}/download`,
    null,
    { forwardedFor: request.headers.get("x-forwarded-for") },
  );
  const link = res.ok ? Link.safeParse(await res.json()) : null;
  if (!link?.success) return new Response(null, { status: res.status === 429 ? 429 : 404 });
  return new Response(null, {
    status: 303,
    headers: { location: link.data.url, "cache-control": "no-store" },
  });
}
