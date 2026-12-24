// SPDX-License-Identifier: AGPL-3.0-only
// What a module shows on a club's public page (P3.11, ADR 0077, decision 1).
// Each module that owns such data exports a provider from its index.ts, and
// the public-pages module lists them (as person references are): it reads no
// other module's tables. A provider asks a SECURITY DEFINER function
// (migration 0104) that decides what may be shown and returns a closed
// projection; the schema here refuses anything else.

import type { sql, Tx } from "@laganda/db";
import type { PublicItemKey, z } from "@laganda/shared";

export interface PublicContentScope {
  clubId: string;
  /** The team's address on the page; null: the club. */
  groupSlug: string | null;
  limit: number;
  cursor?: string | null;
}

export interface PublicContentProvider<T> {
  item: PublicItemKey;
  /** One jsonb value; null when the item is not shown. */
  select(scope: PublicContentScope): ReturnType<typeof sql>;
  /** The value's exact shape. People are `unknown` here: only PublicPersonPresenter reads them. */
  schema: z.ZodType<T>;
}

/** Things of a module that a club or team shows or hides one by one (`public_marks`). */
export interface PublicMarkSource {
  /**
   * The groups the thing belongs to; empty: the club's own; null: no such
   * thing in the club.
   */
  groupsOf(tx: Tx, clubId: string, sourceId: string): Promise<string[] | null>;
}
