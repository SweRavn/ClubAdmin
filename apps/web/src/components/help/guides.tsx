// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The guides on the help's start page (P3.14), complete from the server.
// The reader's own come first when the browser knows what they may do.
import { helpAddress, type HelpIndex, ownGuidesFirst } from "@laganda/help";
import type { Locale } from "@laganda/i18n";

import { useReader } from "./reader.ts";

type Guide = HelpIndex["guides"][number];

export function HelpGuides({
  locale,
  guides,
  titles,
  texts,
}: {
  locale: Locale;
  guides: readonly Guide[];
  /** The pages' titles by ID. */
  titles: Readonly<Record<string, string>>;
  texts: { all: string; own: string; others: string };
}) {
  const reader = useReader();
  const { own, others } = ownGuidesFirst(guides, reader?.held ?? new Set());
  const list = (items: readonly Guide[]) => (
    <ul className="grid gap-4 sm:grid-cols-2">
      {items.map((guide) => (
        <li
          key={guide.id}
          className="space-y-2 rounded-lg border border-border bg-raised p-4"
          data-testid="help-guide"
          data-guide={guide.id}
        >
          <h3 className="text-lg font-semibold">{guide.title}</h3>
          <p>{guide.text}</p>
          <ol className="list-decimal pl-6">
            {guide.pages.map((page) => (
              <li key={page}>
                <a
                  href={helpAddress(locale, page)}
                  className="inline-flex min-h-11 items-center text-accent underline"
                >
                  {titles[page]}
                </a>
              </li>
            ))}
          </ol>
        </li>
      ))}
    </ul>
  );
  if (own.length === 0) {
    return (
      <section className="space-y-3" data-testid="help-guides">
        <h2 className="text-2xl font-semibold">{texts.all}</h2>
        {list(others)}
      </section>
    );
  }
  return (
    <div className="space-y-8" data-testid="help-guides">
      <section className="space-y-3" data-testid="help-own-guides">
        <h2 className="text-2xl font-semibold">{texts.own}</h2>
        {list(own)}
      </section>
      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">{texts.others}</h2>
        {list(others)}
      </section>
    </div>
  );
}
