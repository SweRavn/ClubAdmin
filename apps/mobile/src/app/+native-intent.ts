// SPDX-License-Identifier: AGPL-3.0-only
// Links that the phone opens in the app, before any screen sees them. On the
// test server they belong to production (S.4, ADR 0086 decision 6): the link
// is not opened, so its invitation or its IDs are never sent to the test
// server, and the app offers to go back (components/test-server.tsx).

import { ON_TEST_SERVER } from "../server.ts";
import { linkFromOutside, pathOfLink } from "../state/kept-link.ts";

/** The way back from the login's browser window. */
const LOGIN = /^\/auth\/(callback|logout)(\?|$)/;

export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  if (!ON_TEST_SERVER) return path;
  const inApp = pathOfLink(path);
  if (inApp === null || inApp === "/" || LOGIN.test(inApp)) return path;
  linkFromOutside.set(inApp);
  return initial ? "/" : null;
}
