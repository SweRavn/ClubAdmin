// SPDX-License-Identifier: AGPL-3.0-only
// Sends a visitor's report on (P3.11 part B). No cookie is read or set; the
// API limits how many come from an address. The page has no script, so the
// browser cannot solve a challenge: the API is told, and is stricter (S.1).
import { CreatePublicReportSchema, PublicReportReceiptSchema } from "@laganda/shared";

import { apiFetch } from "../../../../../server/api.ts";
import { formText, siteOrigin } from "../../../../../server/http.ts";
import { isSlug } from "../../../../../server/public-pages.ts";
import { publicPath } from "../../../../../server/public-path.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  if (!isSlug(slug)) return new Response(null, { status: 404 });
  // Another site must not make its visitors report things here.
  const origin = request.headers.get("origin");
  if (origin && origin !== siteOrigin()) return new Response(null, { status: 403 });
  const form = await request.formData();
  const input = CreatePublicReportSchema.safeParse({
    postSlug: formText(form, "post"),
    pictureId: formText(form, "picture") || null,
    reason: formText(form, "reason"),
    message: formText(form, "message") || null,
  });
  const back = (answer: string) => {
    const query = new URLSearchParams({ answer });
    const lang = new URL(request.url).searchParams.get("lang");
    if (lang) query.set("lang", lang);
    // What is left of the post is still there to go back to, unless it is gone.
    if (input.success && answer !== "gone") query.set("post", input.data.postSlug);
    return new Response(null, {
      status: 303,
      headers: { location: `${publicPath(slug, "report")}?${query.toString()}` },
    });
  };
  if (!input.success) return back("failed");
  const res = await apiFetch(`/api/v1/public/clubs/${slug}/reports`, null, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input.data),
    forwardedFor: request.headers.get("x-forwarded-for"),
    challenge: "unavailable",
  });
  if (res.ok) {
    return back(PublicReportReceiptSchema.parse(await res.json()).hidden ? "hidden" : "sent");
  }
  // Read, not cancelled (see media/[pictureId]/[size]/route.ts).
  await res.arrayBuffer();
  return back(res.status === 404 ? "gone" : res.status === 429 ? "many" : "failed");
}
