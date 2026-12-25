// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The search in the top bar: a field on every page, so this file stays
// small. What answers (panel.tsx, with the matching and the lists) is
// fetched when the field is first used. "/" and Ctrl/Cmd+K go to the field.
// Without JavaScript the form leads to /search.

import { type ComponentType, type KeyboardEvent, useEffect, useRef, useState } from "react";

import type { PanelHandle, PanelProps } from "./panel.tsx";

export interface SearchTexts {
  label: string;
  placeholder: string;
  functions: string;
  help: string;
  loading: string;
  failed: string;
  none: string;
  /** The number of matches: none, one, and more with "#". */
  count: readonly [string, string, string];
}

export const LIST_ID = "function-search-list";

export function FunctionSearch({
  clubId,
  locale,
  texts,
}: {
  clubId: string | null;
  locale: string;
  texts: SearchTexts;
}) {
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLFormElement>(null);
  const handle = useRef<PanelHandle | null>(null);
  const [Panel, setPanel] = useState<ComponentType<PanelProps> | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);

  const load = () => {
    if (!Panel)
      void import("./panel.tsx").then(
        (m) => setPanel(() => m.SearchPanel),
        // The form still leads to the results' own page.
        () => undefined,
      );
  };
  const show = () => {
    load();
    setQuery(input.current?.value ?? "");
    setOpen(true);
  };

  useEffect(() => {
    const field = input.current!;
    // Written before this code had started.
    if (document.activeElement === field) show();
    const onKey = (event: globalThis.KeyboardEvent) => {
      const at = event.target as HTMLElement;
      const writing = at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName);
      const slash = event.key === "/" && !writing && !event.ctrlKey && !event.metaKey;
      const palette =
        event.key.toLowerCase() === "k" &&
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey;
      // An open dialog keeps the keyboard.
      if ((!slash && !palette) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      field.focus();
      field.select();
    };
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
    // Once, on hydration.
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter may be choosing a word in an input method, not a function.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (open && query) setOpen(false);
      else {
        input.current!.value = "";
        setQuery("");
        setOpen(false);
      }
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) show();
      else handle.current?.move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter" && open && handle.current?.choose()) event.preventDefault();
  };

  const expanded = open && query.trim() !== "";
  return (
    <form
      ref={root}
      action="/search"
      role="search"
      aria-label={texts.label}
      className="relative order-2 w-full min-w-0 sm:order-none sm:w-auto sm:min-w-40 sm:flex-1"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
      {clubId ? <input type="hidden" name="club" value={clubId} /> : null}
      <input
        ref={input}
        type="search"
        name="q"
        maxLength={100}
        autoComplete="off"
        enterKeyHint="go"
        role="combobox"
        aria-label={texts.label}
        aria-autocomplete="list"
        aria-expanded={expanded && Panel !== null}
        aria-controls={LIST_ID}
        aria-activedescendant={(expanded && active) || undefined}
        aria-keyshortcuts="/ Control+K Meta+K"
        placeholder={texts.placeholder}
        data-testid="function-search"
        className="block w-full rounded-md border border-border bg-bg px-3 py-1.5 text-base sm:text-sm"
        onFocus={show}
        onInput={show}
        onKeyDown={onKeyDown}
      />
      {Panel && expanded ? (
        <Panel
          query={query}
          clubId={clubId}
          locale={locale}
          texts={texts}
          handle={handle}
          onActive={setActive}
        />
      ) : null}
    </form>
  );
}
