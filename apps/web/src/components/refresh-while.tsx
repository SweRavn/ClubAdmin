// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Asks the server for the page again while something is being made (a
// picture's check, a post on its way out): a few seconds apart, for a
// minute. Without JavaScript the page is as fresh as when it was opened.
import { useRouter } from "next/navigation";
import { useEffect } from "react";

const EVERY_MS = 2_500;
const TIMES = 24;

export function RefreshWhile() {
  const router = useRouter();
  useEffect(() => {
    let left = TIMES;
    const timer = setInterval(() => {
      if (left-- <= 0) clearInterval(timer);
      else if (document.visibilityState === "visible") router.refresh();
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
