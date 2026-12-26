// SPDX-License-Identifier: AGPL-3.0-only
// The pictures of training plans on the phone (P3.13 part B, ADR 0078): a
// drawing is fetched when its plan is near or opened, and shown from the
// phone after that, in a hall without coverage too. They are in the app's
// cache directory (never in a backup), a directory per account; a picture
// never changes, so its ID is its name whatever plans have it. Old ones go
// first when the pictures together are too large, and all of them with the
// account's cache at logout.

import { Directory, File, Paths } from "expo-file-system";

import { named } from "../server.ts";

/** A picture that nobody has fetched again for so long is deleted, as sheet music is. */
const KEPT_MS = 60 * 86_400_000;
/** What an account's pictures may take together. */
export const PICTURES_MAX_BYTES = 60 * 1024 * 1024;

export interface PictureFile {
  id: string;
  url: string;
}

const root = (personId: string) => new Directory(Paths.cache, named("training-pictures"), personId);
const local = (personId: string, id: string) => new File(root(personId), `${id}.webp`);

/** Where the picture is on the phone; null when it is not. */
export function keptPicture(personId: string, id: string): string | null {
  const file = local(personId, id);
  return file.exists ? file.uri : null;
}

/** One download per picture at a time. */
const running = new Map<string, Promise<void>>();

function fetched(personId: string, { id, url }: PictureFile): Promise<void> {
  const target = local(personId, id);
  if (target.exists) return Promise.resolve();
  const now = running.get(target.uri);
  if (now) return now;
  const download = (async () => {
    root(personId).create({ intermediates: true, idempotent: true });
    // Under another name until all of it is here.
    const part = new File(root(personId), `${id}.webp.part`);
    await File.downloadFileAsync(url, part, { idempotent: true });
    await part.move(target);
  })().finally(() => running.delete(target.uri));
  running.set(target.uri, download);
  return download;
}

/** Fetches what is missing. False when something is missing still. */
export async function keepTrainingPictures(
  personId: string,
  pictures: readonly PictureFile[],
): Promise<boolean> {
  let complete = true;
  for (const picture of pictures) {
    await fetched(personId, picture).catch(() => {
      complete = false;
    });
  }
  forgetTrainingPictures(personId, new Set(pictures.map((p) => `${p.id}.webp`)));
  return complete;
}

/** Deletes the old, and the oldest others while there is too much. */
function forgetTrainingPictures(personId: string, wanted: ReadonlySet<string>): void {
  const all = root(personId);
  if (!all.exists) return;
  const files = all
    .list()
    .filter((f): f is File => f instanceof File)
    .filter((f) => !running.has(f.uri.replace(/\.part$/, "")))
    .map((file) => ({ file, at: file.modificationTime ?? 0, size: file.size ?? 0 }))
    .sort((a, b) => a.at - b.at);
  let bytes = files.reduce((sum, f) => sum + f.size, 0);
  for (const { file, at, size } of files) {
    if (wanted.has(file.name)) continue;
    if (Date.now() - at <= KEPT_MS && bytes <= PICTURES_MAX_BYTES) continue;
    file.delete();
    bytes -= size;
  }
}

export function wipeTrainingPictures(personId: string): void {
  const all = root(personId);
  if (all.exists) all.delete();
}
