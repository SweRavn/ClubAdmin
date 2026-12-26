// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// A text field that suggests the team's names after "@" (P3.11 part B). The
// names are the form's own hidden fields; without JavaScript they are typed.
import { secondaryButtonClass } from "@laganda/ui/look";
import { useRef, useState } from "react";

export function MentionArea({
  names,
  suggestLabel,
  ...field
}: {
  names: readonly string[];
  /** What the list of suggestions is called for screen readers. */
  suggestLabel: string;
  name: string;
  rows: number;
  maxLength: number;
  defaultValue: string;
  className: string;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [found, setFound] = useState<{ from: number; to: number; names: string[] } | null>(null);
  const look = () => {
    const el = area.current;
    if (!el || names.length === 0) return;
    const to = el.selectionStart;
    const match = /(?:^|[\s(])@([^\s@]{0,30})$/u.exec(el.value.slice(0, to));
    if (!match) return setFound(null);
    const typed = match[1]!.toLocaleLowerCase();
    const fits = names.filter((n) =>
      n
        .toLocaleLowerCase()
        .split(" ")
        .some((part) => part.startsWith(typed)),
    );
    setFound(fits.length > 0 ? { from: to - match[1]!.length, to, names: fits.slice(0, 6) } : null);
  };
  const choose = (name: string) => {
    const el = area.current;
    if (!el || !found) return;
    el.focus();
    el.setRangeText(`${name} `, found.from, found.to, "end");
    // The form's guard and draft hear of it as if it were typed.
    el.dispatchEvent(new Event("input", { bubbles: true }));
    setFound(null);
  };
  return (
    <>
      <textarea
        ref={area}
        {...field}
        required
        onInput={look}
        onClick={look}
        onKeyDown={(event) => {
          if (event.key === "Escape") setFound(null);
        }}
        data-testid="post-body"
      />
      {found ? (
        <ul aria-label={suggestLabel} className="mt-1 flex flex-wrap gap-2">
          {found.names.map((n) => (
            <li key={n}>
              <button
                type="button"
                onClick={() => choose(n)}
                className={secondaryButtonClass}
                data-testid="mention-suggestion"
              >
                {n}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
