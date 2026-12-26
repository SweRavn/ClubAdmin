// SPDX-License-Identifier: AGPL-3.0-only
// What the field (box.tsx) and its answers (panel.tsx) share.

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
