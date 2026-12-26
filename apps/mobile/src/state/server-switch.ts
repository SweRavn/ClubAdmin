// SPDX-License-Identifier: AGPL-3.0-only
// Changing between production and the test server (S.4, ADR 0086 decision 3):
// the choice is written and the app starts again, as if it had been closed.
// What is not sent stays on the phone under its own server's name.

import { reloadAppAsync } from "expo";
import * as Notifications from "expo-notifications";

import type { TokenManager } from "../auth/tokens.ts";
import { wipeTestData } from "../cache/test-data.ts";
import { HAS_TEST_SERVER, ON_TEST_SERVER, serverState } from "../server.ts";
import { keepLink } from "./kept-link.ts";
import { holdProductionLogin, resumeProductionLogin } from "./production-check.ts";

/** A refresh of production's login: worth waiting for, since the login is lost without it. */
const WAIT_MS = 20_000;
/** The test server may hang: that keeps nobody there. */
const TEST_WAIT_MS = 5_000;

const atMost = (work: Promise<unknown>, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    work.then(done, done);
  });

/** The phone tells of the last tapped notice again after a restart: this one has been dealt with. */
async function forgetLastNotice(): Promise<void> {
  const last = await Notifications.getLastNotificationResponseAsync().catch(() => null);
  if (last) serverState.setSeenNotice(last.notification.request.identifier);
  await Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
}

export type ToTest = "changed" | "no-right" | "failed";
let changing = false;

/**
 * To the test server. `mayUse` asks production now: the row in the settings
 * may be shown from what was kept on the phone.
 */
export async function toTestServer(
  tokens: TokenManager,
  mayUse: () => Promise<boolean>,
): Promise<ToTest> {
  if (!HAS_TEST_SERVER || ON_TEST_SERVER || changing) return "failed";
  changing = true;
  try {
    if (!(await mayUse())) return "no-right";
    // What an earlier right has left goes before there is something new.
    if (serverState.wipeWaits() && !(await wipeTestData())) return "failed";
    // Production's login is lost if the app stops in the middle of a refresh.
    if (!(await atMost(tokens.hold(), WAIT_MS))) throw new Error("the login is being refreshed");
    await forgetLastNotice();
    serverState.chooseTest(Date.now());
    await reloadAppAsync("test server");
    return "changed";
  } catch {
    serverState.chooseProduction();
    tokens.resume();
    return "failed";
  } finally {
    changing = false;
  }
}

type Held = Pick<TokenManager, "hold" | "resume">;

/** Back to production. `path`: to open there; `wipe`: the right is gone, and so is all test data. */
export async function toProduction(
  tokens: Held,
  { path, wipe = false }: { path?: string; wipe?: boolean } = {},
): Promise<void> {
  if (!ON_TEST_SERVER) return;
  // First, so that a phone that dies from now on starts in production.
  if (wipe) serverState.wipeAtStart();
  serverState.chooseProduction();
  if (path) await keepLink(path).catch(() => undefined);
  if (changing) return;
  changing = true;
  try {
    await Promise.all([
      atMost(tokens.hold(), TEST_WAIT_MS),
      atMost(holdProductionLogin(), WAIT_MS),
    ]);
    await forgetLastNotice();
    await reloadAppAsync("production");
  } catch {
    // Still here: "Back" can be pressed again, and the next start is production's.
    tokens.resume();
    resumeProductionLogin();
  } finally {
    changing = false;
  }
}
