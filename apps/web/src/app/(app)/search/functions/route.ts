// SPDX-License-Identifier: AGPL-3.0-only
// GET /search/functions?club=<id>: what the person may do, for the search in
// the top bar, which reads it once when it is first used. `club` is the
// club of the menu on that page; without it, all the person's clubs.

import { type NextRequest, NextResponse } from "next/server";

import { getSession } from "../../../../server/data.ts";
import { functionIndex } from "../../../../server/functions.ts";
import { problem } from "../../../../server/http.ts";
import { idParam } from "../../../../server/return-to.ts";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!(await getSession())) return problem("unauthenticated");
  const index = await functionIndex(idParam(request.nextUrl.searchParams.get("club") ?? undefined));
  return NextResponse.json(index, { headers: { "cache-control": "private, no-store" } });
}
