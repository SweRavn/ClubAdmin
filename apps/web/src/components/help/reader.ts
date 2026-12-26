// SPDX-License-Identifier: AGPL-3.0-only
// What the reader may do and their clubs (P3.14), for their own guides
// first and for whom to ask. The help's pages know nothing about their
// reader: this runs in the browser, after the page is shown, and only when
// someone is logged in. It is kept in the page's memory and nowhere else.
"use client";

import { useEffect, useState } from "react";

import { CSRF_COOKIE } from "../../server/cookies.ts";

export interface Reader {
  /** Permissions held in any club or group. */
  held: ReadonlySet<string>;
  clubs: {
    id: string;
    name: string;
    /** The reader may write to the support for it. */
    support: boolean;
  }[];
}

interface Clubs {
  clubs: { club: { id: string; name: string }; permissions: string[] }[];
}
interface Permissions {
  permissions: string[];
  groups: { permissions: string[] }[];
}

/** Most people have one or two; more would only cost requests. */
const CLUBS_ASKED = 5;

async function get<T>(path: string): Promise<T | null> {
  const res = await fetch(path, { headers: { accept: "application/json" } });
  return res.ok ? ((await res.json()) as T) : null;
}

async function askReader(): Promise<Reader | null> {
  // The script-readable half of a login: without it nobody is logged in, and nothing is asked.
  if (!document.cookie.split("; ").some((c) => c.startsWith(`${CSRF_COOKIE}=`))) return null;
  const mine = await get<Clubs>("/api/v1/me/clubs");
  if (!mine) return null;
  const inGroups = await Promise.all(
    mine.clubs
      .slice(0, CLUBS_ASKED)
      .map((c) => get<Permissions>(`/api/v1/me/permissions?clubId=${c.club.id}`)),
  );
  return {
    held: new Set([
      ...mine.clubs.flatMap((c) => c.permissions),
      ...inGroups.flatMap((p) =>
        p ? [...p.permissions, ...p.groups.flatMap((g) => g.permissions)] : [],
      ),
    ]),
    clubs: mine.clubs.map((c) => ({
      id: c.club.id,
      name: c.club.name,
      support: c.permissions.includes("club.support.manage"),
    })),
  };
}

let asked: Promise<Reader | null> | undefined;

/** Null for a visitor, and until the answer has come. */
export function useReader(): Reader | null {
  const [reader, setReader] = useState<Reader | null>(null);
  useEffect(() => {
    let shown = true;
    asked ??= askReader().catch(() => null);
    void asked.then((r) => {
      if (shown) setReader(r);
    });
    return () => {
      shown = false;
    };
  }, []);
  return reader;
}
