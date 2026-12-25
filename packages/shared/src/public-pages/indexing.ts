// SPDX-License-Identifier: AGPL-3.0-only
// What search engines may index (P3.11, ADR 0077, decision 22): one rule for
// the pages' robots tags, the site map and the link previews.

export const PUBLIC_PAGE_KINDS = [
  "home",
  "teams",
  "team",
  "squad",
  "events",
  "documents",
  "contact",
  "privacy",
  "news",
  "post",
] as const;
export type PublicPageKind = (typeof PUBLIC_PAGE_KINDS)[number];

export interface IndexablePage {
  kind: PublicPageKind;
  /** The club's choice for its own pages. */
  siteIndexed: boolean;
  /** The page is about a children's group. */
  childrens?: boolean;
  /** A child is named or pictured on it (a post). */
  showsChild?: boolean;
}

export function isIndexable(page: IndexablePage): boolean {
  if (!page.siteIndexed) return false;
  if (page.kind === "squad" || page.kind === "post") return !page.childrens && !page.showsChild;
  return true;
}
