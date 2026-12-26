// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Escape closes the tooltip that is shown (WCAG 1.4.13), until the pointer or
// the focus has left it. One listener for the page, so that a tooltip on
// every row of a list needs no code of its own (.tooltip in links.css).

import { useEffect } from "react";

export function DismissTooltips() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      for (const tooltip of document.querySelectorAll<HTMLElement>(
        ".tooltip:is(:hover, :focus-within)",
      )) {
        tooltip.dataset.dismissed = "";
        const back = () => delete tooltip.dataset.dismissed;
        tooltip.addEventListener("pointerleave", back, { once: true });
        tooltip.addEventListener("focusout", back, { once: true });
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
