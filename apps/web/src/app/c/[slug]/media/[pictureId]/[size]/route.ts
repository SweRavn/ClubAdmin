// SPDX-License-Identifier: AGPL-3.0-only
// A picture of a club's public page (P3.11, ADR 0077).
import { isSlug } from "../../../../../../server/public-pages.ts";
import { publicPicture } from "../../../../../../server/public-picture.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string; pictureId: string; size: string }> },
): Promise<Response> {
  const { slug, pictureId, size } = await params;
  if (!isSlug(slug)) return new Response(null, { status: 404 });
  return publicPicture(
    request,
    `clubs/${slug}/media/${encodeURIComponent(pictureId)}/${encodeURIComponent(size)}`,
  );
}
