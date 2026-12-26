// SPDX-License-Identifier: AGPL-3.0-only
// Which server the app talks to (S.4, ADR 0086): production, or, for the few
// with the right, the test server whose addresses were built in. Read once
// when the app starts; changing it writes the choice and starts the app again
// (state/server-switch.ts), so no code runs with two servers at once except
// the check in state/production-check.ts.
//
// Everything the app keeps on the phone gets its name from `named`, so that
// nothing of one server is read, or sent, with the other. Production's names
// are what they always were: another name would log everybody out.
// server-names.test.ts finds names made without it.

import Constants from "expo-constants";
import { createMMKV } from "react-native-mmkv";

import type { AppExtra, ServerAddresses } from "../app.config.ts";

export type Server = "production" | "test";

const extra = (Constants.expoConfig?.extra ?? {}) as Partial<AppExtra>;
const trimmed = (server: ServerAddresses): ServerAddresses => ({
  ...server,
  apiUrl: server.apiUrl.replace(/\/$/, ""),
  authIssuer: server.authIssuer.replace(/\/$/, ""),
});

const production = trimmed({
  apiUrl: extra.apiUrl ?? "https://api.laganda.localhost",
  authIssuer: extra.authIssuer ?? "https://auth.laganda.localhost",
  authClientId: extra.authClientId ?? "",
  authProjectId: extra.authProjectId ?? "",
});

/** Built in and whole (app.config.ts checked it), or none: nothing else can give the app an address. */
const test =
  (extra.variant ?? "production") === "production" && extra.testServer
    ? trimmed(extra.testServer)
    : null;

export const HAS_TEST_SERVER = test !== null;

/** Names by server; `production` keeps the names the app has always had. */
export function named(name: string, server: Server = SERVER): string {
  return server === "test" ? `test.${name}` : name;
}

/**
 * Production's own settings, whichever server is chosen: the choice itself and
 * what belongs to changing it. Never read for anything that is sent.
 */
const phone = createMMKV({ id: "settings" });
const CHOSEN = "server.chosen";
const CONFIRMED_AT = "server.confirmed-at";
const HAS_DATA = "server.test-data";
const PEOPLE = "server.test-people";
const WIPE = "server.wipe";
const SEEN_NOTICE = "server.seen-notice";

export const SERVER: Server =
  HAS_TEST_SERVER && phone.getString(CHOSEN) === "test" ? "test" : "production";
export const ON_TEST_SERVER = SERVER === "test";

/** The chosen server's addresses. */
export const server: ServerAddresses = ON_TEST_SERVER && test ? test : production;
/** For the check while on the test server; the same as `server` otherwise. */
export const productionServer: ServerAddresses = production;

export const serverState = {
  /** At the next start. The test data is remembered from the first moment there can be any. */
  chooseTest: (confirmedAt: number) => {
    phone.set(HAS_DATA, true);
    phone.set(CONFIRMED_AT, confirmedAt);
    phone.set(CHOSEN, "test");
  },
  chooseProduction: () => {
    phone.remove(CHOSEN);
  },
  /** When production last said that the person has the right (epoch ms). */
  confirmedAt: () => phone.getNumber(CONFIRMED_AT) ?? 0,
  confirm: (at: number) => phone.set(CONFIRMED_AT, at),
  /** Something of the test server is, or may be, on the phone. */
  hasTestData: () => phone.getBoolean(HAS_DATA) ?? false,
  /**
   * To be deleted at the next start, before anything else (cache/test-data.ts).
   * Stays until it has been done, so a phone that dies meanwhile tries again.
   */
  wipeAtStart: () => phone.set(WIPE, true),
  wipeWaits: () => phone.getBoolean(WIPE) ?? false,
  wiped: () => {
    phone.remove(HAS_DATA);
    phone.remove(PEOPLE);
    phone.remove(CONFIRMED_AT);
    phone.remove(WIPE);
  },
  /** The test server's people who have logged in on this phone: each has a key in the secure store. */
  testPeople: () => (phone.getString(PEOPLE) ?? "").split(",").filter((id) => id !== ""),
  rememberTestPerson: (personId: string) => {
    const people = serverState.testPeople();
    if (!people.includes(personId)) phone.set(PEOPLE, [...people, personId].join(","));
  },
  /** The last notice tapped before the change: the phone tells of it again after a restart. */
  seenNotice: () => phone.getString(SEEN_NOTICE) ?? null,
  setSeenNotice: (id: string) => phone.set(SEEN_NOTICE, id),
};
