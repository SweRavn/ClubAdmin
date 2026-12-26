// SPDX-License-Identifier: AGPL-3.0-only
// Sheet music on the phone (P3.23 part B): a concert's files are fetched
// when it is near or opened, so that they open without coverage. They are in
// the app's cache directory (never in a backup), a directory per account and
// per concert or group. What is no longer in the list is deleted when the
// list is fetched, everything with the account's cache at logout.

import type { ApiClient } from "@laganda/api-client";
import { DOCUMENT_FILE_TYPES } from "@laganda/shared";
import { Directory, File, Paths } from "expo-file-system";
import { startActivityAsync } from "expo-intent-launcher";
import { shareAsync } from "expo-sharing";
import { Platform } from "react-native";

import { data } from "../api/response.ts";
import { named } from "../server.ts";

/** A file that nobody has fetched again for so long is deleted. */
const KEPT_MS = 60 * 86_400_000;
/** Android: the app that opens the file may read it. */
const GRANT_READ = 1;

export interface SheetFile {
  id: string;
  versionId: string;
  contentType: string | null;
}
/** The files the viewer may open now. */
export const sheetFiles = (
  documents: readonly { id: string; versionId: string | null; contentType: string | null }[],
): SheetFile[] => documents.flatMap((d) => (d.versionId ? [{ ...d, versionId: d.versionId }] : []));

/** Whose list it is: an account (and the child it is viewed as), and a concert or a group. */
export interface SheetPlace {
  personId: string;
  viewing: string;
  listId: string;
}

const root = (personId: string) => new Directory(Paths.cache, named("sheet-music"), personId);
const directory = (place: SheetPlace) =>
  new Directory(root(place.personId), `${place.viewing}.${place.listId}`);
const nameOf = (file: SheetFile) => {
  const type = Object.entries(DOCUMENT_FILE_TYPES).find(([, t]) => t === file.contentType);
  return `${file.versionId}.${type?.[0] ?? "bin"}`;
};
const local = (place: SheetPlace, file: SheetFile) => new File(directory(place), nameOf(file));

export const isKept = (place: SheetPlace, file: SheetFile): boolean => local(place, file).exists;

/** One download per file at a time. */
const running = new Map<string, Promise<File>>();

function fetched(
  api: ApiClient,
  clubId: string,
  place: SheetPlace,
  file: SheetFile,
): Promise<File> {
  const target = local(place, file);
  if (target.exists) return Promise.resolve(target);
  const now = running.get(target.uri);
  if (now) return now;
  const download = (async () => {
    const { url } = data(
      await api.GET("/api/v1/clubs/{clubId}/documents/{documentId}/versions/{versionId}/download", {
        params: { path: { clubId, documentId: file.id, versionId: file.versionId } },
      }),
    );
    directory(place).create({ intermediates: true, idempotent: true });
    // Under another name until all of it is here.
    const part = new File(directory(place), `${nameOf(file)}.part`);
    await File.downloadFileAsync(url, part, { idempotent: true });
    await part.move(target);
    return local(place, file);
  })().finally(() => running.delete(target.uri));
  running.set(target.uri, download);
  return download;
}

/** Fetches what is missing and deletes what is no longer in the list. False when something is missing still. */
export async function keepSheetMusic(
  api: ApiClient,
  clubId: string,
  place: SheetPlace,
  files: readonly SheetFile[],
): Promise<boolean> {
  forgetSheetMusic(place, files);
  let complete = true;
  for (const file of files) {
    await fetched(api, clubId, place, file).catch(() => {
      complete = false;
    });
  }
  return complete;
}

/** Deletes what the list no longer has, and other lists' files that are old. */
export function forgetSheetMusic(place: SheetPlace, files: readonly SheetFile[]): void {
  const all = root(place.personId);
  if (!all.exists) return;
  const wanted = new Set(files.map(nameOf));
  const own = directory(place).uri;
  for (const entry of all.list()) {
    if (!(entry instanceof Directory)) continue;
    const mine = entry.uri.replace(/\/$/, "") === own.replace(/\/$/, "");
    for (const file of entry.list()) {
      if (!(file instanceof File) || running.has(file.uri.replace(/\.part$/, ""))) continue;
      const old = Date.now() - (file.modificationTime ?? 0) > KEPT_MS;
      if (mine ? !wanted.has(file.name) : old) file.delete();
    }
  }
}

export function wipeSheetMusic(personId: string): void {
  const all = root(personId);
  if (all.exists) all.delete();
}

/** Opens the file in the phone's own viewer, from the phone when it is there. */
export async function openSheetMusic(
  api: ApiClient,
  clubId: string,
  place: SheetPlace,
  sheet: SheetFile,
): Promise<void> {
  const file = await fetched(api, clubId, place, sheet);
  const type = sheet.contentType ?? "application/octet-stream";
  if (Platform.OS === "android") {
    try {
      await startActivityAsync("android.intent.action.VIEW", {
        data: file.contentUri,
        flags: GRANT_READ,
        type,
      });
      return;
    } catch {
      // No app on the phone shows this type: offer to send it to one instead.
    }
  }
  await shareAsync(file.uri, { mimeType: type });
}
