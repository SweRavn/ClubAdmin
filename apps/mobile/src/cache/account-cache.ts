// SPDX-License-Identifier: AGPL-3.0-only
// The persisted query cache (ADR 0028): one MMKV instance per account,
// encrypted with a random key kept in the secure store, in the app's cache
// directory (never in iCloud or Android backups). It holds names of
// protected people for viewers allowed to see them, so it is wiped with its
// key on logout and when another account logs in, and it is never logged.

import { getRandomBytes } from "expo-crypto";
import { Paths } from "expo-file-system";
import { createMMKV, deleteMMKV, type MMKV } from "react-native-mmkv";

import type { SecureStorage } from "../auth/tokens.ts";
import { named, ON_TEST_SERVER, type Server, serverState } from "../server.ts";
import { wipeSheetMusic } from "./sheet-music.ts";
import { wipeTrainingPictures } from "./training-pictures.ts";

/** Bump when the cached data's shape changes so old caches are discarded. */
export const CACHE_SCHEMA_VERSION = 1;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const instanceId = (personId: string, server?: Server) => named(`query-cache-${personId}`, server);
export const cacheKeyName = (personId: string, server?: Server) =>
  named(`laganda.cache-key.${personId}`, server);
const cacheDir = (server?: Server) =>
  `${Paths.cache.uri.replace(/^file:\/\//, "")}${named("mmkv", server)}`;

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

let open: { personId: string; mmkv: MMKV } | null = null;

export async function openAccountCache(
  personId: string,
  secure: SecureStorage,
): Promise<KeyValueStorage> {
  // Whose keys to delete when the test server's data goes (test-data.ts).
  if (ON_TEST_SERVER) serverState.rememberTestPerson(personId);
  let key = await secure.get(cacheKeyName(personId));
  if (!key) {
    // 24 random bytes → 32 characters: the AES-256 key size.
    key = toBase64Url(getRandomBytes(24));
    await secure.set(cacheKeyName(personId), key);
  }
  const mmkv = createMMKV({
    id: instanceId(personId),
    path: cacheDir(),
    encryptionKey: key,
    encryptionType: "AES-256",
  });
  open = { personId, mmkv };
  return {
    getItem: (k) => mmkv.getString(k) ?? null,
    setItem: (k, value) => mmkv.set(k, value),
    removeItem: (k) => {
      mmkv.remove(k);
    },
  };
}

/** Deletes an account's cache and its key, its sheet music and its training pictures. */
export async function wipeAccountCache(personId: string, secure: SecureStorage): Promise<void> {
  if (open?.personId === personId) {
    open.mmkv.clearAll();
    open = null;
  }
  deleteMMKV(instanceId(personId));
  wipeSheetMusic(personId);
  wipeTrainingPictures(personId);
  await secure.delete(cacheKeyName(personId));
}

/**
 * A test server's cache, from production (S.4). Emptied and not only deleted
 * with its file: the native library keeps what it has opened until the
 * process ends, also when the app's JavaScript starts again.
 */
export async function wipeTestCache(personId: string, secure: SecureStorage): Promise<void> {
  const key = await secure.get(cacheKeyName(personId, "test"));
  if (!key) return;
  createMMKV({
    id: instanceId(personId, "test"),
    path: cacheDir("test"),
    encryptionKey: key,
    encryptionType: "AES-256",
  }).clearAll();
  await secure.delete(cacheKeyName(personId, "test"));
}

// --- Recordings that are not sent yet (P3.22 part B) -----------------------------------

/** Apart from the queries' key, which is written again at every change. */
const RECORDING = "recording:";

/** Keeps a recording encrypted until it is sent; false when no account's cache is open. */
export function keepRecording(id: string, bytes: ArrayBuffer): boolean {
  if (!open) return false;
  open.mmkv.set(RECORDING + id, bytes);
  return true;
}
export const keptRecording = (id: string): ArrayBuffer | null =>
  open?.mmkv.getBuffer(RECORDING + id) ?? null;
export const dropRecording = (id: string): void => {
  open?.mmkv.remove(RECORDING + id);
};
export const keptRecordings = (): string[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(RECORDING))
    .map((k) => k.slice(RECORDING.length));

// --- What a match has recorded and not sent (P3.22) --------------------------------------

/**
 * Apart from the queries' key, which is written at most once a second: a tap
 * just before the app dies would be lost there.
 */
const UNSENT = "unsent:";

export interface Unsent {
  /** The query that holds it. */
  key: readonly string[];
  data: unknown;
}

/** Written at once; nothing when another account's cache is open, or none. */
export function keepUnsent(personId: string, unsent: Unsent): void {
  if (open?.personId !== personId) return;
  open.mmkv.set(UNSENT + JSON.stringify(unsent.key), JSON.stringify(unsent.data));
}
export const dropUnsent = (key: readonly string[]): void => {
  open?.mmkv.remove(UNSENT + JSON.stringify(key));
};
export const keptUnsent = (): Unsent[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(UNSENT))
    .map((k) => ({
      key: JSON.parse(k.slice(UNSENT.length)) as string[],
      data: JSON.parse(open?.mmkv.getString(k) ?? "null") as unknown,
    }));

// --- Writes of the outbox that are not sent (P1.5) -----------------------------------------

/** Each by itself and at once, for the same reason. */
const WRITE = "write:";

export function keepWrite(write: { key: string }): void {
  open?.mmkv.set(WRITE + write.key, JSON.stringify(write));
}
export const dropWrite = (key: string): void => {
  open?.mmkv.remove(WRITE + key);
};
export const keptWrites = (): unknown[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(WRITE))
    .map((k) => JSON.parse(open?.mmkv.getString(k) ?? "null") as unknown)
    .filter((write) => write !== null);
