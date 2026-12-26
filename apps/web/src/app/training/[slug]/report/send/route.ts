// SPDX-License-Identifier: AGPL-3.0-only
// Sends a visitor's report (P3.13 part D). There is no session to misuse:
// only the origin is checked, and the API limits how many an address sends.
import { negotiateLocale } from "@laganda/i18n";
import { CHALLENGE_SOLUTION_HEADER, challengeOf } from "@laganda/shared";
import { NextResponse } from "next/server";

import { apiFetch } from "../../../../../server/api.ts";
import { contentReportOf } from "../../../../../server/content-report.ts";
import { ENHANCED_HEADER, problem, redirectTo, siteOrigin } from "../../../../../server/http.ts";
import { isSlug } from "../../../../../server/public-pages.ts";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  if (!isSlug(slug)) return problem("not-found");
  if (request.headers.get("origin") !== siteOrigin()) return problem("forbidden", "origin");
  const enhanced = request.headers.get(ENHANCED_HEADER) === "1";
  const goTo = (path: string) =>
    enhanced ? NextResponse.json({ redirect: path }, { headers: NO_STORE }) : redirectTo(path);
  const again = (code: string) => goTo(`/training/${slug}/report?error=${code}`);
  const report = contentReportOf(
    await request.formData(),
    negotiateLocale(request.headers.get("accept-language") ?? undefined),
  );
  if ("invalid" in report) return again(report.invalid);
  const solution = enhanced ? request.headers.get(CHALLENGE_SOLUTION_HEADER) : null;
  const res = await apiFetch(`/api/v1/public/training-items/${slug}/reports`, null, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report.body),
    forwardedFor: request.headers.get("x-forwarded-for"),
    challenge: solution ? { solution } : enhanced ? null : "unavailable",
  });
  if (res.ok) return goTo(`/training/${slug}?reported=1`);
  const body: unknown = await res.json().catch(() => null);
  const puzzle = enhanced && !solution ? challengeOf(body) : null;
  if (puzzle) return NextResponse.json({ challenge: puzzle }, { headers: NO_STORE });
  return again(
    res.status === 429 ? "rate_limited" : res.status === 400 ? "invalid_input" : "failed",
  );
}
