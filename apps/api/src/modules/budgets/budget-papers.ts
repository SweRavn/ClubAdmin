// SPDX-License-Identifier: AGPL-3.0-only
// The figures of a budget's papers (P3.10 decision 8), put together when
// they are asked for: the proposal and the follow-up for the club and each
// section (every group when the teams are included), and the closed year's
// income statement and balance sheet. Amounts and names of groups,
// accounts and categories, never people.

import type {
  BalanceSheet,
  BudgetFollowUpLine,
  BudgetPaperContent,
  BudgetPaperLabel,
  IncomeStatement,
} from "@laganda/shared";

import { budgetFigures, type FiguresInput, type FiguresResult } from "./budget-figures.ts";

type Section = BudgetPaperContent["sections"][number];
type Row = Section["rows"][number];

const labelOf = (line: BudgetFollowUpLine): BudgetPaperLabel => {
  if (!line.item) return { key: "unassigned" };
  return line.item.number
    ? { text: `${line.item.number} ${line.item.names.sv}` }
    : { names: line.item.names };
};

type Figures = FiguresResult["totals"]["income"];

function section(
  heading: BudgetPaperLabel,
  figures: FiguresResult,
  values: (f: Figures, cost: boolean) => (number | null)[],
): Section | null {
  const rows: Row[] = [];
  for (const kind of ["income", "cost"] as const) {
    const lines = figures.lines
      .filter((l) => l.kind === kind)
      .map((l) => ({
        label: labelOf(l),
        style: "row" as const,
        values: values(l, kind === "cost"),
      }))
      .filter((r) => r.values.some((v) => v !== null && v !== 0));
    if (lines.length === 0) continue;
    rows.push({
      label: { key: kind === "income" ? "income" : "costs" },
      style: "heading",
      values: [],
    });
    rows.push(...lines);
    rows.push({
      label: { key: kind === "income" ? "incomeTotal" : "costsTotal" },
      style: "total",
      values: values(figures.totals[kind], kind === "cost"),
    });
  }
  if (rows.length === 0) return null;
  rows.push({
    label: { key: "result" },
    style: "total",
    values: values(figures.totals.result, false),
  });
  return { heading, rows };
}

/** The nodes below one, itself included. */
function subtree(input: FiguresInput, rootId: string): Set<string> {
  const ids = new Set([rootId]);
  for (let before = 0; before !== ids.size;) {
    before = ids.size;
    for (const n of input.nodes) if (n.parentId && ids.has(n.parentId)) ids.add(n.id);
  }
  return ids;
}

const only = (input: FiguresInput, holds: (nodeId: string | null) => boolean): FiguresInput => ({
  ...input,
  nodes: [],
  lines: input.lines.filter((l) => holds(l.nodeId)),
  outcomes: input.outcomes.filter((o) => holds(o.nodeId)),
});

/** The club, the club's own lines, and the chosen nodes with everything below them. */
export function budgetSections(
  input: FiguresInput,
  shown: ReadonlySet<string>,
  followUp: boolean,
): Section[] {
  const values = (f: Figures) =>
    followUp ? [f.budgetMinor, f.outcomeMinor, f.differenceMinor] : [f.budgetMinor];
  const all = budgetFigures(followUp ? input : { ...input, outcomes: [] });
  const sections = [section({ key: "wholeClub" }, all, values)];
  if (all.nodes.length > 0) {
    const base = followUp ? input : { ...input, outcomes: [] };
    sections.push(
      section({ key: "clubItself" }, budgetFigures(only(base, (n) => n === null)), values),
    );
    for (const n of all.nodes) {
      if (!shown.has(n.id)) continue;
      const below = subtree(input, n.id);
      sections.push(
        section(
          { text: n.name },
          budgetFigures(only(base, (id) => id !== null && below.has(id))),
          values,
        ),
      );
    }
  }
  return sections.filter((s): s is Section => s !== null);
}

export function incomeStatementPaper(statement: IncomeStatement): BudgetPaperContent {
  const compared = statement.comparison !== null;
  const values = (now: number, before: number | null) => (compared ? [now, before] : [now]);
  const rows: Row[] = [];
  for (const s of statement.sections) {
    if (s.accounts.length === 0) continue;
    rows.push({ label: { text: s.name }, style: "heading", values: [] });
    for (const a of s.accounts) {
      rows.push({
        label: { text: `${a.account.number} ${a.account.name}` },
        style: "row",
        values: values(a.amountMinor, a.comparisonMinor),
      });
    }
    rows.push({
      label: { text: s.name },
      style: "total",
      values: values(s.totalMinor, s.comparisonMinor),
    });
  }
  rows.push({
    label: { key: "resultForYear" },
    style: "total",
    values: values(statement.resultMinor, statement.comparisonResultMinor),
  });
  return {
    kind: "income_statement",
    title: null,
    versionNumber: null,
    from: statement.from,
    to: statement.to,
    through: null,
    currency: statement.currency,
    columns: compared ? ["current", "previous"] : ["current"],
    sections: [{ heading: { key: "wholeClub" }, rows }],
  };
}

export function balanceSheetPaper(sheet: BalanceSheet, from: string): BudgetPaperContent {
  const side = (which: "assets" | "equity_liabilities"): { rows: Row[]; opening: number } => {
    const rows: Row[] = [];
    let opening = 0;
    for (const s of sheet.sections.filter((x) => x.side === which && x.accounts.length > 0)) {
      rows.push({ label: { text: s.name }, style: "heading", values: [] });
      for (const a of s.accounts) {
        rows.push({
          label: { text: `${a.account.number} ${a.account.name}` },
          style: "row",
          values: [a.comparisonMinor ?? 0, a.amountMinor],
        });
      }
      opening += s.comparisonMinor ?? 0;
      rows.push({
        label: { text: s.name },
        style: "total",
        values: [s.comparisonMinor ?? 0, s.totalMinor],
      });
    }
    return { rows, opening };
  };
  const assets = side("assets");
  const rest = side("equity_liabilities");
  if (sheet.yearResultMinor !== 0) {
    rest.rows.push({
      label: { key: "resultForYear" },
      style: "row",
      values: [0, sheet.yearResultMinor],
    });
  }
  return {
    kind: "balance_sheet",
    title: null,
    versionNumber: null,
    from,
    to: sheet.date,
    through: null,
    currency: sheet.currency,
    columns: ["opening", "closing"],
    sections: [
      {
        heading: { key: "assets" },
        rows: [
          ...assets.rows,
          {
            label: { key: "assetsTotal" },
            style: "total",
            values: [assets.opening, sheet.assetsMinor],
          },
        ],
      },
      {
        heading: { key: "equityAndLiabilities" },
        rows: [
          ...rest.rows,
          {
            label: { key: "equityAndLiabilitiesTotal" },
            style: "total",
            values: [rest.opening, sheet.equityLiabilitiesMinor],
          },
        ],
      },
    ],
  };
}
