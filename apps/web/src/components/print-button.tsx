// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Opens the browser's print dialog. Without JavaScript there is no button:
// the browser's own menu prints the same page.
import { useEffect, useState } from "react";

export function PrintButton({ label, className }: { label: string; className?: string }) {
  const [scripted, setScripted] = useState(false);
  useEffect(() => setScripted(true), []);
  return scripted ? (
    <button type="button" className={className} onClick={() => window.print()}>
      {label}
    </button>
  ) : null;
}
