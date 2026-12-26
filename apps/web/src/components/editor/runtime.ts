// SPDX-License-Identifier: AGPL-3.0-only
// Everything the editor needs once it is used, fetched by itself: never part
// of a page's initial JavaScript (ADR 0027, ADR 0088).
import type { Words } from "./types.ts";

export { EditorSurface } from "./surface.tsx";

export async function wordsIn(locale: string): Promise<Words> {
  const res = await fetch(`/editor-texts/${locale}`);
  if (!res.ok) throw new Error("editor texts");
  return (await res.json()) as Words;
}
