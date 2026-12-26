// SPDX-License-Identifier: AGPL-3.0-only
// The pictures of a text (P3.28, ADR 0088): those the page came with and those
// uploaded since, which are shown from this browser until the server has made
// its images.
import type { EditorPictures } from "./types.ts";

export interface KnownPicture {
  id: string;
  alt: string;
  /** Where its image is; null: it is being checked, or could not be used. */
  src: string | null;
}

/** By where they are uploaded: a club has its own. */
const uploads = new Map<string, Map<string, KnownPicture>>();
const uploadsTo = (address: string): Map<string, KnownPicture> => {
  let mine = uploads.get(address);
  if (!mine) uploads.set(address, (mine = new Map<string, KnownPicture>()));
  return mine;
};

export function knownPictures({ upload, pictures }: EditorPictures): KnownPicture[] {
  const mine = uploadsTo(upload);
  const known = pictures.map((p) => mine.get(p.id) ?? p);
  const here = new Set(pictures.map((p) => p.id));
  return [...known, ...[...mine.values()].filter((p) => !here.has(p.id))];
}
export const knownPicture = (config: EditorPictures, id: string): KnownPicture | undefined =>
  knownPictures(config).find((p) => p.id === id);

/** Keeps what the writer says that a picture shows, for the next text. */
export function describePicture(config: EditorPictures, id: string, alt: string): void {
  const mine = uploadsTo(config.upload);
  const known = knownPicture(config, id);
  if (known) mine.set(id, { ...known, alt });
}

const PICTURE = /\]\(picture:([0-9a-f-]{36})\)/g;
/** The pictures the form would save: those in its list and those in its texts. */
function picturesIn(form: HTMLFormElement): number {
  const ids = new Set<string>();
  for (const el of Array.from(form.elements)) {
    if (el instanceof HTMLInputElement && el.name === "picture") ids.add(el.value);
    if (el instanceof HTMLTextAreaElement)
      for (const [, id] of el.value.matchAll(PICTURE)) ids.add(id!);
  }
  return ids.size;
}
export const isFull = (config: EditorPictures, form: HTMLFormElement | null): boolean =>
  form !== null && picturesIn(form) >= config.max;

/** Sends the image; the answer is its ID, or the code of what was wrong. */
export async function uploadPicture(
  config: EditorPictures,
  csrf: string,
  file: File,
): Promise<{ id: string } | { error: string }> {
  if (!config.types.includes(file.type)) return { error: "picture_type_not_allowed" };
  if (file.size > config.maxBytes) return { error: "picture_too_large" };
  const body = new FormData();
  body.set("csrf", csrf);
  body.set("file", file);
  try {
    const res = await fetch(config.upload, { method: "POST", body, credentials: "same-origin" });
    const answer = (await res.json()) as { pictureId?: string; error?: string };
    if (!answer.pictureId) return { error: answer.error ?? "picture_upload_failed" };
    const { pictureId: id } = answer;
    uploadsTo(config.upload).set(id, { id, alt: "", src: URL.createObjectURL(file) });
    return { id };
  } catch {
    return { error: "picture_upload_failed" };
  }
}
