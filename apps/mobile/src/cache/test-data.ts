// SPDX-License-Identifier: AGPL-3.0-only
// Everything the test server has left on the phone, deleted (S.4, ADR 0086
// decision 5): when the right is taken back, when production logs out, and
// when an app without a test server finds something. Runs on production only,
// so none of it is in use.

import { Directory, Paths } from "expo-file-system";
import { Image } from "expo-image";
import { createMMKV, deleteMMKV } from "react-native-mmkv";

import { secureStorage } from "../auth/secure-storage.ts";
import { TEST_LOGIN_KEY } from "../auth/tokens.ts";
import { named, ON_TEST_SERVER, serverState } from "../server.ts";
import { wipeTestCache } from "./account-cache.ts";

/** Directories by the names production uses for them. */
const CACHED = ["mmkv", "sheet-music", "training-pictures", "match-notes"];
const KEPT = ["cash-desk-receipts"];
/** What the picker and the resizing leave: whose it is cannot be told, and nothing waits there. */
const TEMPORARY = ["ImagePicker", "ImageManipulator"];

const remove = (directory: Directory) => {
  if (directory.exists) directory.delete();
};

let running: Promise<boolean> | null = null;

/**
 * Whether all of it is gone; what is left is tried again at the next start.
 * `inUse`: somebody is using the app, and may be choosing a picture now. The
 * temporary pictures then wait for the next start.
 */
export function wipeTestData({ inUse = false } = {}): Promise<boolean> {
  if (ON_TEST_SERVER) return Promise.resolve(false);
  if (!serverState.hasTestData()) return Promise.resolve(true);
  serverState.wipeAtStart();
  running ??= wipe(inUse)
    .then(
      () => {
        if (!inUse) serverState.wiped();
        return !inUse;
      },
      () => false,
    )
    .finally(() => {
      running = null;
    });
  return running;
}

async function wipe(inUse: boolean): Promise<void> {
  // The login first, then each cache and the key it is noise without.
  await secureStorage.delete(TEST_LOGIN_KEY);
  for (const personId of serverState.testPeople()) {
    await wipeTestCache(personId, secureStorage);
  }
  for (const name of CACHED) remove(new Directory(Paths.cache, named(name, "test")));
  for (const name of KEPT) remove(new Directory(Paths.document, named(name, "test")));
  if (!inUse) for (const name of TEMPORARY) remove(new Directory(Paths.cache, name));
  const settings = named("settings", "test");
  createMMKV({ id: settings }).clearAll();
  deleteMMKV(settings);
  // Pictures by address, both servers' together: production's are fetched again.
  await Image.clearDiskCache();
}
