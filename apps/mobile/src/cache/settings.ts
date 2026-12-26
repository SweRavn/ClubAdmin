// SPDX-License-Identifier: AGPL-3.0-only
// Small, non-sensitive app settings (IDs and flags only): the last club per
// person, biometric unlock, dismissed update notices, the layout's density
// and collapsed sections.

import { createMMKV } from "react-native-mmkv";

import { named } from "../server.ts";

const settings = createMMKV({ id: named("settings") });

export const appSettings = {
  lastClub: (personId: string) => settings.getString(`last-club.${personId}`) ?? null,
  setLastClub: (personId: string, clubId: string) => settings.set(`last-club.${personId}`, clubId),
  viewingAs: (personId: string) => settings.getString(`viewing-as.${personId}`) ?? null,
  setViewingAs: (personId: string, wardId: string | null) => {
    if (wardId) settings.set(`viewing-as.${personId}`, wardId);
    else settings.remove(`viewing-as.${personId}`);
  },
  biometricUnlock: () => settings.getBoolean("biometric-unlock") ?? false,
  setBiometricUnlock: (on: boolean) => settings.set("biometric-unlock", on),
  dismissedUpdate: () => settings.getString("dismissed-update") ?? null,
  setDismissedUpdate: (version: string) => settings.set("dismissed-update", version),
  /** "Kompakt" (the default) or "Luftigt" on this phone (P3.1, ADR 0059). */
  density: (): "compact" | "comfortable" =>
    settings.getString("density") === "comfortable" ? "comfortable" : "compact",
  setDensity: (density: "compact" | "comfortable") => settings.set("density", density),
  /** A section the user folded away (by its key, never personal data). */
  collapsed: (key: string) => settings.getBoolean(`collapsed.${key}`) ?? false,
  setCollapsed: (key: string, collapsed: boolean) => {
    if (collapsed) settings.set(`collapsed.${key}`, true);
    else settings.remove(`collapsed.${key}`);
  },
  /** This phone's push registration for a person (P1.7), removed on logout. */
  pushDevice: (personId: string) => settings.getString(`push-device.${personId}`) ?? null,
  setPushDevice: (personId: string, deviceId: string | null) => {
    if (deviceId) settings.set(`push-device.${personId}`, deviceId);
    else settings.remove(`push-device.${personId}`);
  },
  /** This installation in the matches' logs (P3.22): which phone keeps the clock. */
  matchDevice: () => settings.getString("match-device") ?? null,
  setMatchDevice: (id: string) => settings.set("match-device", id),
  /** Forgets everything about a person (logout). */
  forget: (personId: string) => {
    settings.remove(`last-club.${personId}`);
    settings.remove(`viewing-as.${personId}`);
    settings.remove(`push-device.${personId}`);
  },
};
