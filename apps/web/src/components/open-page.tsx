// SPDX-License-Identifier: AGPL-3.0-only
// A page that is open to everyone but reached from the personal menu too:
// the menu stays for those who are signed in, and visitors see the page alone.
import type { ReactNode } from "react";

import { getSession } from "../server/data.ts";
import { AppFrame } from "./app-frame.tsx";

export async function OpenPage({ children }: { children: ReactNode }) {
  if (await getSession()) return <AppFrame>{children}</AppFrame>;
  return (
    <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      {children}
    </main>
  );
}
