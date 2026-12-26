// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Follows work the server does by itself (P3.10): while it is on the page,
// the page is fetched again in place every `everyMs`, not while the tab is
// hidden. Without JavaScript the reader reloads the page.
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function RefreshWhile({ everyMs }: { everyMs: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [router, everyMs]);
  return null;
}
