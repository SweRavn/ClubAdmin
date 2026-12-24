// SPDX-License-Identifier: AGPL-3.0-only
// The help as it is served (P3.14): one JSON document per page and
// language, and one index per language. The app keeps them and may be older
// than the server: only add fields, never change what one means.

import type { Locale } from "@laganda/i18n";
import type { HelpBlock } from "@laganda/shared";

import type { HelpGuideId } from "./guides.ts";

/** A block as served: pictures have their size, so that nothing moves when they load. */
export type HelpPageBlock =
  | Exclude<HelpBlock, { type: "picture" }>
  | { type: "picture"; id: string; alt: string; width: number; height: number };

export interface HelpPage {
  id: string;
  locale: Locale;
  title: string;
  /** One sentence: what the page answers. */
  summary: string;
  guides: HelpGuideId[];
  /** Any one of them is enough; empty: everyone can do this. `name` as in the role editor. */
  permissions: { id: string; name: string }[];
  /** Other pages worth reading next. */
  related: { id: string; title: string }[];
  /** The day the content was last changed (YYYY-MM-DD). */
  updated: string;
  blocks: HelpPageBlock[];
}

export interface HelpIndexPage {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  sections: { id: string; title: string }[];
  updated: string;
}

export interface HelpIndex {
  locale: Locale;
  /** In reading order; guides without pages are left out. */
  guides: {
    id: HelpGuideId;
    title: string;
    text: string;
    /** Whoever holds one of these in a club or a group is a reader of the guide. */
    permissions: string[];
    pages: string[];
  }[];
  pages: HelpIndexPage[];
}

/** Everything, as the build writes it (dist/help.json), with `{product}` where a text names the product. */
export type HelpBuild = Record<Locale, { index: HelpIndex; pages: Record<string, HelpPage> }>;
