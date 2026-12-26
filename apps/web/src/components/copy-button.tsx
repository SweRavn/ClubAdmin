// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Copies a text people are to hand on or type somewhere else (ADR 0055,
// rule 11): two overlapping squares next to it, a tick and "Kopierad" once it
// is copied. Without JavaScript it is not shown, and without clipboard access
// it is not seen but keeps its place; the text can always be selected. Server
// components use `Copy` (copy.tsx), which has the texts.
import { useEffect, useRef, useState } from "react";

import { announce } from "./announce.ts";

const SHOWN_MS = 2500;

export function CopyButton({ text, label, done }: { text: string; label: string; done: string }) {
  const [copied, setCopied] = useState(false);
  const [possible, setPossible] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setPossible(Boolean(navigator.clipboard));
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // The browser said no: the text stays to be selected.
      return;
    }
    setCopied(true);
    announce(done);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), SHOWN_MS);
  };
  return (
    <span
      className={`needs-script relative inline-block align-middle ${possible ? "" : "invisible"}`}
    >
      <button
        type="button"
        aria-label={label}
        title={label}
        className="-my-1.5 inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-fg"
        data-testid="copy-button"
        onClick={() => void copy()}
      >
        <svg
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {copied ? (
            <path d="M5 13l4 4L19 7" />
          ) : (
            <>
              <rect x="9" y="9" width="12" height="12" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </>
          )}
        </svg>
      </button>
      {copied ? (
        <span
          className="absolute bottom-full left-1/2 z-20 mb-1 -translate-x-1/2 rounded bg-fg px-2 py-1 font-sans text-xs whitespace-nowrap text-bg"
          data-testid="copied"
          // Read out by the page's live region.
          aria-hidden="true"
        >
          {done}
        </span>
      ) : null}
    </span>
  );
}
