// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Searching the help (P3.14): the index is fetched when the field is used,
// and what is typed never leaves the browser (no form, no address). Without
// JavaScript the field is not shown (globals.css); the guides hold every page.
import { helpAddress, type HelpIndex, helpIndexJson, searchHelp } from "@laganda/help";
import type { Locale } from "@laganda/i18n";
import { useMemo, useRef, useState } from "react";

import { useReader } from "./reader.ts";

const SHOWN = 10;

export function HelpSearch({
  locale,
  texts,
}: {
  locale: Locale;
  texts: {
    label: string;
    none: string;
    one: string;
    /** Contains "#". */
    other: string;
    tryAnother: string;
    askClub: string;
    askAnyone: string;
    failed: string;
  };
}) {
  const reader = useReader();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<HelpIndex | null>(null);
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);
  const load = () => {
    if (index || loading.current) return;
    loading.current = true;
    fetch(helpIndexJson(locale))
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setIndex((await res.json()) as HelpIndex);
        setFailed(false);
      })
      .catch(() => setFailed(true))
      .finally(() => {
        loading.current = false;
      });
  };
  const hits = useMemo(() => (index ? searchHelp(index, query) : []), [index, query]);
  const searched = index !== null && query.trim().length > 1;
  const count =
    hits.length === 0
      ? texts.none
      : hits.length === 1
        ? texts.one
        : texts.other.replace("#", String(hits.length));
  return (
    <div role="search" className="needs-script space-y-3" data-testid="help-search">
      <label className="block space-y-1">
        <span className="font-semibold">{texts.label}</span>
        <input
          type="search"
          value={query}
          autoComplete="off"
          onFocus={load}
          onChange={(event) => {
            load();
            setQuery(event.target.value);
          }}
          className="block w-full rounded-md border border-border bg-bg px-3 py-3 text-lg"
          data-testid="help-query"
        />
      </label>
      <p role="status" className="text-sm text-muted">
        {failed ? texts.failed : searched ? count : ""}
      </p>
      {searched && hits.length > 0 ? (
        <ol className="space-y-3" data-testid="help-hits">
          {hits.slice(0, SHOWN).map(({ page, section }) => (
            <li key={page.id}>
              <a
                href={helpAddress(locale, page.id, section?.id)}
                className="text-lg font-semibold text-accent underline"
              >
                {page.title}
                {section ? ` · ${section.title}` : null}
              </a>
              <p>{page.summary}</p>
            </li>
          ))}
        </ol>
      ) : null}
      {searched && hits.length === 0 ? (
        <div className="space-y-2" data-testid="help-nothing">
          <p>{texts.tryAnother}</p>
          {reader && reader.clubs.length > 0 ? (
            <>
              <p>{texts.askClub}</p>
              <ul className="list-disc pl-6">
                {reader.clubs.map((club) => (
                  <li key={club.id}>
                    <a href={`/clubs/${club.id}`} className="text-accent underline">
                      {club.name}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{texts.askAnyone}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
