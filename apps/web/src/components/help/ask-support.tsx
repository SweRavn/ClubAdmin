// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// "Write to the support" at the end of the help (P3.26 part D), for those who
// may, one link for each of their clubs. The page they came from follows by
// its kind: whatever is not a plain word of an address is taken out here,
// before it leaves the browser, and again on the server (supportPagePath).
import { RowLink } from "@laganda/ui/links";
import { useEffect, useState } from "react";

import { useReader } from "./reader.ts";

const KEPT = "help.from";

/** /groups/0198…/members → /groups/:id/members */
export const kindOfPage = (path: string): string =>
  path
    .split("/")
    .map((s) => (/^([a-z]+(-[a-z]+)*)?$/.test(s) ? s : ":id"))
    .join("/");

/** Where the reader was before the help; other help pages do not count. */
function cameFrom(): string | null {
  try {
    const before = document.referrer ? new URL(document.referrer) : null;
    if (before?.origin === location.origin && !before.pathname.startsWith("/help")) {
      sessionStorage.setItem(KEPT, kindOfPage(before.pathname));
    }
    return sessionStorage.getItem(KEPT);
  } catch {
    return null; // Storage is turned off: the case says nothing about the page.
  }
}

export function AskSupport({
  texts,
}: {
  texts: { title: string; body: string; write: string; /** Contains "#". */ writeFor: string };
}) {
  const clubs = useReader()?.clubs.filter((c) => c.support) ?? [];
  const [from, setFrom] = useState<string | null>(null);
  useEffect(() => setFrom(cameFrom()), []);
  if (clubs.length === 0) return null;
  return (
    <section
      className="mt-10 space-y-2 border-t border-border pt-6 print:hidden"
      data-testid="help-ask-support"
    >
      <h2 className="text-lg font-semibold">{texts.title}</h2>
      <p>{texts.body}</p>
      <ul>
        {clubs.map((club) => (
          <li key={club.id}>
            <RowLink
              href={`/clubs/${club.id}/support/new${from ? `?from=${encodeURIComponent(from)}` : ""}`}
            >
              {clubs.length === 1 ? texts.write : texts.writeFor.replace("#", club.name)}
            </RowLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
