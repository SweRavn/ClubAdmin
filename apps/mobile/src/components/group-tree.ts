// SPDX-License-Identifier: AGPL-3.0-only
// The club's groups as a tree for display.

import type { Group } from "../api/queries.ts";

/** Depth-first order with each group's depth, children after their parent. */
export function groupTree(groups: Group[]): { group: Group; depth: number }[] {
  const children = new Map<string | null, Group[]>();
  const ids = new Set(groups.map((g) => g.id));
  for (const group of groups) {
    // A parent the viewer cannot see makes the group a root here.
    const parent = group.parentGroupId && ids.has(group.parentGroupId) ? group.parentGroupId : null;
    children.set(parent, [...(children.get(parent) ?? []), group]);
  }
  const out: { group: Group; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    const list = [...(children.get(parent) ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    for (const group of list) {
      out.push({ group, depth });
      walk(group.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/**
 * A section's subtree from the club's list (P3.20): the group as the root
 * and every active group below it, for `groupTree`.
 */
export function subtreeOf(groups: readonly Group[], rootId: string): Group[] {
  const children = new Map<string, Group[]>();
  for (const g of groups) {
    if (g.archived || !g.parentGroupId) continue;
    children.set(g.parentGroupId, [...(children.get(g.parentGroupId) ?? []), g]);
  }
  const root = groups.find((g) => g.id === rootId);
  if (!root) return [];
  const out: Group[] = [{ ...root, parentGroupId: null }];
  const walk = (id: string, depth: number) => {
    for (const g of children.get(id) ?? []) {
      out.push(g);
      // At most five levels below the club (ADR 0069); a cycle cannot loop here.
      if (depth < 6) walk(g.id, depth + 1);
    }
  };
  walk(rootId, 1);
  return out;
}
