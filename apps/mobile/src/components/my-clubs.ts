// SPDX-License-Identifier: AGPL-3.0-only
// The family's clubs: mine and those of the children I act for, by ID.
import { useMyClubs, useMyWards } from "../api/queries.ts";

export function useFamilyClubs(): ReadonlyMap<string, string> {
  const clubs = useMyClubs();
  const wards = useMyWards();
  const names = new Map<string, string>();
  for (const c of clubs.data?.clubs ?? []) names.set(c.club.id, c.club.name);
  for (const w of wards.data?.wards ?? []) {
    if (!w.rights.includes("act_on_behalf")) continue;
    for (const c of w.clubs ?? []) if (!names.has(c.id)) names.set(c.id, c.name);
  }
  return names;
}
