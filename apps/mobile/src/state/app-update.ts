// SPDX-License-Identifier: AGPL-3.0-only
// When the app changes to a downloaded update (P3.17, ADR 0028). An ordinary
// one is used the next time the app starts. A critical one, and the way back
// to the app's own bundle, are used the next time the app comes to the
// foreground, if nothing can be lost.

import type { UpdateInfo } from "expo-updates";

/** How often a check may be made when the app comes to the foreground. */
export const CHECK_EVERY_MS = 15 * 60_000;

/** Is this update to be used at once by an app from `runningSince`? */
export function isCritical(
  update: Pick<UpdateInfo, "type" | "manifest"> | undefined,
  runningSince: Date | null | undefined,
): boolean {
  if (!update) return false;
  // Nobody publishes the way back to the app's own bundle for any other reason.
  if (update.type === ("rollback" as UpdateInfo["type"])) return true;
  return criticalManifest(update.manifest, runningSince);
}

/** `extra.update.criticalSince`: apps older than that need it at once (packages/ops). */
export function criticalManifest(
  manifest: unknown,
  runningSince: Date | null | undefined,
): boolean {
  const since = (manifest as { extra?: { update?: { criticalSince?: unknown } } } | undefined)
    ?.extra?.update?.criticalSince;
  if (typeof since !== "string" || !runningSince) return false;
  return new Date(since) > runningSince;
}

/** The tabs: they show things and have no fields. Everything else may hold unsaved work. */
const CALM_ROUTES = new Set(["/", "/schedule", "/chats", "/announcements", "/home"]);

/** Also calm: a team's budget (P3.10), which only shows figures; filling in its lines does not. */
const CALM_PAGES = [/^\/budget\/[0-9a-f-]{36}$/];

/** Whether restarting the app now loses nothing. */
export function nothingToLose(now: {
  route: string;
  /** Changes on their way to the server, or waiting for coverage. */
  unsent: number;
  typing: boolean;
}): boolean {
  const calm = CALM_ROUTES.has(now.route) || CALM_PAGES.some((page) => page.test(now.route));
  return calm && now.unsent === 0 && !now.typing;
}
