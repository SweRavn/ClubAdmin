// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// What the search in the top bar answers: the functions the person may use
// (from the server once per page, already chosen for them) and the help's
// pages (the same for everyone). Matching is done here, so nothing typed is
// sent anywhere. The field keeps the focus; the arrows move through the
// options, which are links and can be opened in a new tab too.

import { helpAddress, type HelpIndex, helpIndexJson, searchHelp } from "@laganda/help";
import type { Locale } from "@laganda/i18n";
import { type RefObject, useEffect, useImperativeHandle, useMemo, useState } from "react";

import { findFunctions, type FunctionIndex, respelled } from "./match.ts";
import { LIST_ID, type SearchTexts } from "./texts.ts";

export interface PanelHandle {
  move: (by: 1 | -1) => void;
  /** Opens the marked option; false when there is none (the form is then sent). */
  choose: () => boolean;
}
export interface PanelProps {
  query: string;
  clubId: string | null;
  locale: string;
  texts: SearchTexts;
  handle: RefObject<PanelHandle | null>;
  onActive: (id: string | null) => void;
}

const HELP_SHOWN = 3;

/** Kept while the page is open; a failure is asked again the next time. */
const lists = new Map<string, Promise<unknown>>();
function list<T>(url: string): Promise<T> {
  let read = lists.get(url);
  if (!read) {
    read = fetch(url, { credentials: "same-origin" }).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<unknown>;
    });
    read.catch(() => lists.delete(url));
    lists.set(url, read);
  }
  return read as Promise<T>;
}

export function SearchPanel({ query, clubId, locale, texts, handle, onActive }: PanelProps) {
  const [index, setIndex] = useState<FunctionIndex | null>(null);
  const [help, setHelp] = useState<HelpIndex | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let here = true;
    list<FunctionIndex>(`/search/functions${clubId ? `?club=${clubId}` : ""}`).then(
      (got) => here && setIndex(got),
      () => here && setFailed(true),
    );
    list<HelpIndex>(helpIndexJson(locale as Locale)).then(
      (got) => here && setHelp(got),
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, [clubId, locale]);

  const options = useMemo(() => {
    const functions = index
      ? findFunctions(index, query).map((hit) => ({ ...hit, id: `fs-${hit.key}` }))
      : [];
    let about = help && query.trim().length > 1 ? searchHelp(help, query) : [];
    if (help && index && about.length === 0) about = searchHelp(help, respelled(index, query));
    const pages = about.slice(0, HELP_SHOWN).map(({ page, section }) => ({
      id: `fs-help-${page.id}`,
      title: page.title,
      about: section?.title ?? "",
      href: helpAddress(locale as Locale, page.id, section?.id),
    }));
    return { functions, pages, all: [...functions, ...pages] };
  }, [index, help, query, locale]);

  // The first match is marked, so that Enter goes there; a new question starts over.
  const [marked, setMarked] = useState<{ query: string; id: string } | null>(null);
  const activeId =
    (marked?.query === query && options.all.some((o) => o.id === marked.id) ? marked.id : null) ??
    options.all[0]?.id ??
    null;
  useEffect(() => {
    onActive(activeId);
    document.getElementById(activeId ?? "")?.scrollIntoView({ block: "nearest" });
  }, [activeId, onActive]);
  useEffect(() => () => onActive(null), [onActive]);

  useImperativeHandle(handle, () => ({
    move: (by) => {
      const { all } = options;
      if (all.length === 0) return;
      const at = all.findIndex((o) => o.id === activeId);
      setMarked({ query, id: all[(at + by + all.length) % all.length]!.id });
    },
    choose: () => {
      const link = activeId ? document.getElementById(activeId) : null;
      // A click, so that a form with unsaved changes asks first.
      link?.click();
      return link !== null;
    },
  }));

  const count = options.all.length;
  const status =
    !index && !failed
      ? texts.loading
      : count > 0
        ? texts.count[count === 1 ? 1 : 2].replace("#", String(count))
        : failed
          ? texts.failed
          : texts.none;
  const group = (title: string, id: string, found: typeof options.all) =>
    found.length === 0 ? null : (
      <div role="group" aria-labelledby={id}>
        <div id={id} className="px-3 pt-2 pb-1 text-xs font-semibold text-muted">
          {title}
        </div>
        {found.map((o) => (
          <a
            key={o.id}
            id={o.id}
            href={o.href}
            role="option"
            aria-selected={o.id === activeId}
            tabIndex={-1}
            data-testid="function-search-option"
            className="flex min-h-11 items-baseline justify-between gap-3 px-3 py-2.5 hover:bg-accent-soft aria-selected:bg-accent-soft"
          >
            <span>{o.title}</span>
            <span className="max-w-[45%] shrink-0 truncate text-sm text-muted">{o.about}</span>
          </a>
        ))}
      </div>
    );
  return (
    <div
      className="absolute inset-x-0 top-full z-50 mt-1 max-h-[70dvh] overflow-y-auto rounded-md border border-border bg-raised pb-1 text-fg shadow-lg sm:min-w-96"
      data-testid="function-search-panel"
    >
      <div id={LIST_ID} role="listbox" aria-label={texts.label}>
        {group(texts.functions, "fs-functions", options.functions)}
        {group(texts.help, "fs-help", options.pages)}
      </div>
      <p role="status" className={count > 0 ? "sr-only" : "px-3 py-2 text-sm text-muted"}>
        {status}
      </p>
    </div>
  );
}
