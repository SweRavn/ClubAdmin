// SPDX-License-Identifier: AGPL-3.0-only
// The app's frame around a page outside (app) that people see with and
// without a login (the privacy page, an address that is no page): someone
// logged in keeps the menu and the chosen club.
import type { ReactElement, ReactNode } from "react";

import { getMe, getMyClubs, getMyWards, getSession } from "../server/data.ts";
import { AppFrame } from "./app-frame.tsx";

/** Puts a page in the frame; null for a visitor, or when the frame cannot be filled. */
export async function signedInFrame(): Promise<((page: ReactNode) => ReactElement) | null> {
  try {
    if (!(await getSession())) return null;
    // What the frame reads (once per request): an error page must not fail itself.
    await Promise.all([getMe(), getMyClubs(), getMyWards()]);
    return function framed(page) {
      return <AppFrame>{page}</AppFrame>;
    };
  } catch {
    return null;
  }
}
