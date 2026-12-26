// SPDX-License-Identifier: AGPL-3.0-only
// A picture of a shared exercise's public page (P3.13 part D): gone as soon
// as the exercise is hidden or no longer shared with everyone.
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
    `training-items/${slug}/pictures/${encodeURIComponent(pictureId)}/${encodeURIComponent(size)}`,
  );
}
