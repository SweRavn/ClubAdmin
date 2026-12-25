// SPDX-License-Identifier: AGPL-3.0-only
// The tree in the budget's editor (P3.10), as a pure function: the club
// itself, its groups and (with books) the cost centres that are not a
// group's. A group is there before it has a cost centre or a line; an
// archived one only while it has lines.

import type { BudgetKind, BudgetUnit } from "@laganda/shared";

export interface UnitsInput {
  groups: readonly { id: string; parentId: string | null; name: string; archived: boolean }[];
  centres: readonly {
    id: string;
    parentId: string | null;
    groupId: string | null;
    name: string;
  }[];
  /** Per account or category. */
  kinds: ReadonlyMap<string, BudgetKind>;
  lines: readonly {
    groupId: string | null;
    costCentreId: string | null;
    itemId: string;
    amountMinor: number;
    locked: boolean;
  }[];
}

const field = { income: "incomeMinor", cost: "costMinor" } as const;

export function budgetUnits(input: UnitsInput): {
  units: BudgetUnit[];
  totals: { incomeMinor: number; costMinor: number };
  /** Per account or category, in the whole club. */
  amounts: Map<string, number>;
} {
  const centreOfGroup = new Map<string, string>();
  const groupOfCentre = new Map<string, string>();
  for (const c of input.centres) {
    if (!c.groupId) continue;
    centreOfGroup.set(c.groupId, c.id);
    groupOfCentre.set(c.id, c.groupId);
  }
  const unit = (u: Pick<BudgetUnit, "id" | "parentId" | "groupId" | "costCentreId" | "name">) => ({
    ...u,
    locked: false,
    lineCount: 0,
    own: { incomeMinor: 0, costMinor: 0 },
    total: { incomeMinor: 0, costMinor: 0 },
  });
  const club = unit({ id: null, parentId: null, groupId: null, costCentreId: null, name: "" });
  const all = new Map<string, BudgetUnit>();
  for (const g of input.groups) {
    const costCentreId = centreOfGroup.get(g.id) ?? null;
    all.set(
      g.id,
      unit({ id: g.id, parentId: g.parentId, groupId: g.id, costCentreId, name: g.name }),
    );
  }
  for (const c of input.centres) {
    if (c.groupId) continue;
    const parentId = c.parentId ? (groupOfCentre.get(c.parentId) ?? c.parentId) : null;
    all.set(c.id, unit({ id: c.id, parentId, groupId: null, costCentreId: c.id, name: c.name }));
  }

  const totals = { incomeMinor: 0, costMinor: 0 };
  const amounts = new Map<string, number>();
  for (const l of input.lines) {
    const kind = input.kinds.get(l.itemId);
    if (!kind) continue;
    const id = l.groupId ?? l.costCentreId;
    const at = id ? all.get(id) : club;
    totals[field[kind]] += l.amountMinor;
    amounts.set(l.itemId, (amounts.get(l.itemId) ?? 0) + l.amountMinor);
    if (!at) continue;
    at.own[field[kind]] += l.amountMinor;
    at.lineCount++;
    at.locked ||= l.locked;
  }

  // Each amount into its own unit and every one above it.
  for (const u of [club, ...all.values()]) {
    const seen = new Set<BudgetUnit>();
    for (
      let at: BudgetUnit | undefined = u;
      at && !seen.has(at);
      at = at.parentId ? all.get(at.parentId) : undefined
    ) {
      seen.add(at);
      at.total.incomeMinor += u.own.incomeMinor;
      at.total.costMinor += u.own.costMinor;
    }
  }

  const archived = new Set(input.groups.filter((g) => g.archived).map((g) => g.id));
  const shown = (u: BudgetUnit) => !archived.has(u.id!) || u.lineCount > 0;
  const units = [...all.values()].filter(shown).map((u) => {
    // Under the nearest one that is shown.
    let parent = u.parentId ? all.get(u.parentId) : undefined;
    for (let n = 0; parent && !shown(parent) && n < all.size; n++) {
      parent = parent.parentId ? all.get(parent.parentId) : undefined;
    }
    return { ...u, parentId: parent?.id ?? null };
  });
  units.sort((a, b) => a.name.localeCompare(b.name, "sv") || a.id!.localeCompare(b.id!));
  return { units: [club, ...units], totals, amounts };
}
