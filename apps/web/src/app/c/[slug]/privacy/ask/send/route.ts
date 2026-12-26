// SPDX-License-Identifier: AGPL-3.0-only
// Sends a visitor's question about personal data on (P3.31 part A). As the
// form "Anmäl innehåll": no cookie is read or set, the page has no script,
// so the API is told that the browser cannot solve a challenge and is
// stricter (S.1). The address and the text are never in the answer's URL.
import { AskPrivacyQuestionPubliclySchema, PrivacyQuestionReceiptSchema } from "@laganda/shared";

import { apiFetch } from "../../../../../../server/api.ts";
import { formText, siteOrigin } from "../../../../../../server/http.ts";
import { isSlug } from "../../../../../../server/public-pages.ts";
import { publicPath } from "../../../../../../server/public-path.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  if (!isSlug(slug)) return new Response(null, { status: 404 });
  // Another site must not make its visitors ask things here.
  const origin = request.headers.get("origin");
  if (origin && origin !== siteOrigin()) return new Response(null, { status: 403 });
  const form = await request.formData();
  const asked = new URL(request.url).searchParams.get("lang");
  // Goes into a header: nothing but a language.
  const lang = asked && /^[a-z]{2}(-[A-Z]{2})?$/.test(asked) ? asked : null;
  const back = (answer: Record<string, string>) => {
    const query = new URLSearchParams(answer);
    if (lang) query.set("lang", lang);
    return new Response(null, {
      status: 303,
      headers: { location: `${publicPath(slug, "privacy/ask")}?${query.toString()}` },
    });
  };
  const input = AskPrivacyQuestionPubliclySchema.safeParse({
    email: formText(form, "email"),
    kind: formText(form, "kind"),
    text: formText(form, "text"),
    aboutContact: formText(form, "aboutContact") === "1",
  });
  if (!input.success) return back({ answer: "invalid" });
  const res = await apiFetch(`/api/v1/public/clubs/${slug}/privacy`, null, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // The answer comes in the language the visitor reads.
      "accept-language": lang ?? request.headers.get("accept-language") ?? "",
    },
    body: JSON.stringify(input.data),
    forwardedFor: request.headers.get("x-forwarded-for"),
    challenge: "unavailable",
  });
  if (res.ok) {
    return back({ reference: PrivacyQuestionReceiptSchema.parse(await res.json()).reference });
  }
  // Read, not cancelled (see media/[pictureId]/[size]/route.ts).
  await res.arrayBuffer();
  return back({ answer: res.status === 429 ? "many" : "failed" });
}
