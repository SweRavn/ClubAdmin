// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The page's error (FormError), by the button that was pressed (P3.33). The
// server writes it where the page has it, so it is there without JavaScript;
// when a form on the page has just failed it is moved to that form's button,
// inside the screen, where it is read out (role="alert").
import { type ReactNode, useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { errorHost, onHostChange } from "./failed-at.ts";

const none = () => null;

export function ErrorAtButton({ children }: { children: ReactNode }) {
  const host = useSyncExternalStore(onHostChange, errorHost, none);
  useEffect(() => {
    // Newer browsers answer with a promise, which is no clean-up.
    void host?.scrollIntoView({ block: "nearest" });
  }, [host]);
  return host ? createPortal(children, host) : children;
}
