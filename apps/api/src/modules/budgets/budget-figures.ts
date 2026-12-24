// SPDX-License-Identifier: AGPL-3.0-only
// Budget against outcome (P3.10, ADR 0076), as a pure function: lines and
// outcome rows on a tree of nodes (cost centres, or groups without books)
// become figures per account or category and per node with everything below
// it. A line or a row belongs to one node; a node's figures are its own
// plus its children's, so each amount counts once however deep the tree.

import {
  BUDGET_SOURCE_KINDS,
  type BudgetFigures,
  type BudgetFollowUpLine,
  type BudgetFollowUpNode,
  type BudgetItem,
  type BudgetKind,
  type BudgetSource,
  budgetToDate,
  endOfMonth,
} from "@laganda/shared";

/** A cost centre or a group in the scope. */
export interface FigureNode {
  id: string;
  parentId: string | null;
  groupId: string | null;
  costCentreId: string | null;
  name: string;
}

export interface FigureItem extends BudgetItem {
  /** The account's or the category's ID. */
  id: string;
  /** Whether the books or a module know its outcome. */
  known: boolean;
}

export interface FigureLine {
  /** Null: the club itself. */
  nodeId: string | null;
  itemId: string;
  amountMinor: number;
  months: readonly number[] | null;
}

export interface FigureOutcome {
  nodeId: string | null;
  /** Null: no category collects it. */
  itemId: string | null;
  kind: BudgetKind;
  month: string;
  amountMinor: number;
}

export interface FiguresInput {
  /** The period's months (first days). */
  months: readonly string[];
  /** How many of them have passed. */
  passed: number;
  nodes: readonly FigureNode[];
  items: readonly FigureItem[];
  lines: readonly FigureLine[];
  /** The first adopted version's lines, when it is another version. */
  firstLines: readonly FigureLine[] | null;
  outcomes: readonly FigureOutcome[];
  /** The scope's own node, left out of `nodes` (its figures are the totals). */
  rootId: string | null;
}

interface Sum {
  budget: number;
  toDate: number;
  first: number;
  outcome: number;
  outcomeToDate: number;
  /** Something whose outcome is known, and something whose is not. */
  known: boolean;
  unknown: boolean;
}
const zero = (): Sum => ({
  budget: 0,
  toDate: 0,
  first: 0,
  outcome: 0,
  outcomeToDate: 0,
  known: false,
  unknown: false,
});
function add(to: Sum, from: Sum, sign = 1): void {
  to.budget += sign * from.budget;
  to.toDate += sign * from.toDate;
  to.first += sign * from.first;
  to.outcome += sign * from.outcome;
  to.outcomeToDate += sign * from.outcomeToDate;
  to.known ||= from.known;
  to.unknown ||= from.unknown;
}

function figures(sum: Sum, withFirst: boolean): BudgetFigures {
  // Unknown only when nothing in the sum is known; an empty sum is zero.
  const outcome = sum.unknown && !sum.known ? null : sum.outcome;
  return {
    budgetMinor: sum.budget,
    outcomeMinor: outcome,
    differenceMinor: outcome === null ? null : sum.budget - outcome,
    usedPercent:
      outcome === null || sum.budget <= 0 ? null : Math.round((outcome * 100) / sum.budget) + 0,
    budgetToDateMinor: sum.toDate,
    outcomeToDateMinor: outcome === null ? null : sum.outcomeToDate,
    firstAdoptedMinor: withFirst ? sum.first : null,
  };
}

export interface FiguresResult {
  lines: BudgetFollowUpLine[];
  nodes: BudgetFollowUpNode[];
  totals: { income: BudgetFigures; cost: BudgetFigures; result: BudgetFigures };
}

/** The months of a period that have passed on a day: those whose last day is before it. */
export const monthsPassed = (months: readonly string[], today: string): number =>
  months.filter((m) => endOfMonth(m) < today).length;

export function budgetFigures(input: FiguresInput): FiguresResult {
  const items = new Map(input.items.map((i) => [i.id, i]));
  const nodes = new Map(input.nodes.map((n) => [n.id, n]));
  const passedMonths = new Set(input.months.slice(0, input.passed));
  const withFirst = input.firstLines !== null;

  // Per item (or kind without a category), and per node and kind, before the roll-up.
  const perItem = new Map<string, Sum>();
  const own = new Map<string, Record<BudgetKind, Sum>>();
  const totals: Record<BudgetKind, Sum> = { income: zero(), cost: zero() };

  const put = (nodeId: string | null, itemId: string | null, kind: BudgetKind, sum: Sum) => {
    const key = itemId ?? `unassigned:${kind}`;
    let item = perItem.get(key);
    if (!item) perItem.set(key, (item = zero()));
    add(item, sum);
    add(totals[kind], sum);
    if (nodeId === null || !nodes.has(nodeId)) return;
    let node = own.get(nodeId);
    if (!node) own.set(nodeId, (node = { income: zero(), cost: zero() }));
    add(node[kind], sum);
  };

  for (const [lines, first] of [
    [input.lines, false],
    [input.firstLines ?? [], true],
  ] as const) {
    for (const line of lines) {
      const item = items.get(line.itemId);
      if (!item) continue;
      const sum = { ...zero(), known: item.known, unknown: !item.known };
      if (first) sum.first = line.amountMinor;
      else {
        sum.budget = line.amountMinor;
        sum.toDate = budgetToDate(line, input.passed, input.months.length);
      }
      put(line.nodeId, line.itemId, item.kind, sum);
    }
  }
  for (const o of input.outcomes) {
    put(o.nodeId, o.itemId, o.kind, {
      ...zero(),
      outcome: o.amountMinor,
      outcomeToDate: passedMonths.has(o.month) ? o.amountMinor : 0,
      known: true,
    });
  }

  // The roll-up: children into parents, the deepest first.
  const depth = (id: string): number => {
    let n = 0;
    for (let at = nodes.get(id); at?.parentId && n <= nodes.size; at = nodes.get(at.parentId)) n++;
    return n;
  };
  const deepestFirst = input.nodes
    .map((n) => ({ node: n, depth: depth(n.id) }))
    .sort((a, b) => b.depth - a.depth);
  for (const { node } of deepestFirst) {
    const mine = own.get(node.id);
    if (!mine || !node.parentId || !nodes.has(node.parentId)) continue;
    let parent = own.get(node.parentId);
    if (!parent) own.set(node.parentId, (parent = { income: zero(), cost: zero() }));
    add(parent.income, mine.income);
    add(parent.cost, mine.cost);
  }

  const lines: BudgetFollowUpLine[] = [];
  for (const kind of ["income", "cost"] as const) {
    for (const item of input.items) {
      const sum = item.kind === kind ? perItem.get(item.id) : undefined;
      if (!sum || isNothing(sum)) continue;
      const { id: _, known: __, ...shown } = item;
      lines.push({ item: shown, kind, ...figures(sum, withFirst) });
    }
    const rest = perItem.get(`unassigned:${kind}`);
    if (rest && !isNothing(rest)) lines.push({ item: null, kind, ...figures(rest, withFirst) });
  }

  const result = zero();
  add(result, totals.income);
  add(result, totals.cost, -1);
  return {
    lines,
    nodes: input.nodes.flatMap((n) => {
      const sum = own.get(n.id);
      if (n.id === input.rootId || !sum) return [];
      const parentId =
        n.parentId && n.parentId !== input.rootId && nodes.has(n.parentId) ? n.parentId : null;
      return [
        {
          id: n.id,
          parentId,
          groupId: n.groupId,
          costCentreId: n.costCentreId,
          name: n.name,
          income: figures(sum.income, withFirst),
          cost: figures(sum.cost, withFirst),
        },
      ];
    }),
    totals: {
      income: figures(totals.income, withFirst),
      cost: figures(totals.cost, withFirst),
      result: { ...figures(result, withFirst), usedPercent: null },
    },
  };
}

const isNothing = (s: Sum) =>
  s.budget === 0 && s.first === 0 && s.outcome === 0 && s.outcomeToDate === 0 && s.toDate === 0;

/**
 * The category that collects each source and each account: an active one,
 * else one that was deactivated while it still did (old budgets use it).
 */
export function collectors(
  categories: readonly {
    id: string;
    active: boolean;
    sources: readonly BudgetSource[];
    accountNumbers: readonly string[];
  }[],
): { bySource: Map<BudgetSource, string>; byAccount: Map<string, string> } {
  const bySource = new Map<BudgetSource, string>();
  const byAccount = new Map<string, string>();
  for (const c of [...categories].sort((a, b) => Number(a.active) - Number(b.active))) {
    for (const s of c.sources) bySource.set(s, c.id);
    for (const a of c.accountNumbers) byAccount.set(a, c.id);
  }
  return { bySource, byAccount };
}

export const sourceKind = (source: BudgetSource): BudgetKind => BUDGET_SOURCE_KINDS[source];
