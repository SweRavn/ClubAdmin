// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the budget screens (P3.10): names, whole kronor, the
// lines of a follow-up, and which lines a form has changed.

import { scaleMonths } from "@laganda/shared";
import { View } from "react-native";
import { useFormatter, useLocale, useTranslations } from "use-intl";

import type {
  BudgetFollowUp,
  BudgetItem,
  BudgetLine,
  GroupBudgetLines,
  LineChange,
} from "../api/budgets.ts";
import { useTheme } from "../theme.ts";
import { categoryLabel } from "./cash-desks.tsx";
import { Body, Muted, Row, Section } from "./ui.tsx";

export const itemKey = (item: Pick<BudgetItem, "accountId" | "categoryId">) =>
  item.accountId ?? item.categoryId ?? "";

/** "3020 Träningsavgifter", or a category's name. */
export const itemLabel = (item: Pick<BudgetItem, "number" | "names">, locale: string) =>
  `${item.number ? `${item.number} ` : ""}${categoryLabel(item.names, locale)}`;

/** An amount as typed, in minor units: null when empty, undefined when it is not one. */
export function typedAmount(value: string): number | null | undefined {
  const cleaned = value.replace(/\s/g, "").replace("\u2212", "-").replace(",", ".");
  if (cleaned === "") return null;
  if (!/^-?\d{1,9}(\.\d{1,2})?$/.test(cleaned)) return undefined;
  return Math.round(Number(cleaned) * 100) + 0;
}

/** A line's amount as the field shows it: öre only when there are any. */
export const amountText = (minor: number | undefined) =>
  minor === undefined
    ? ""
    : (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2)).replace(".", ",");

/**
 * What a form changed among a group's own lines: per account or category
 * the typed amount; an emptied one removes the line, a new amount keeps the
 * months' shares. `invalid`: the fields that are not amounts.
 */
export function changedLines(
  view: Pick<GroupBudgetLines, "items" | "lines">,
  groupId: string,
  typed: Readonly<Record<string, string>>,
): { changes: LineChange[]; invalid: string[] } {
  const changes: LineChange[] = [];
  const invalid: string[] = [];
  const own = new Map<string, BudgetLine>(
    view.lines.filter((l) => l.groupId === groupId).map((l) => [itemKey(l), l]),
  );
  for (const item of view.items) {
    if (!item) continue;
    const key = itemKey(item);
    const text = typed[key];
    if (text === undefined) continue;
    const amountMinor = typedAmount(text);
    if (amountMinor === undefined) {
      invalid.push(key);
      continue;
    }
    const line = own.get(key);
    if (amountMinor === (line?.amountMinor ?? null)) continue;
    changes.push({
      ...(item.accountId ? { accountId: item.accountId } : { categoryId: key }),
      amountMinor,
      months: line?.months && amountMinor !== null ? scaleMonths(line.months, amountMinor) : null,
    });
  }
  return { changes, invalid };
}

/** Whole kronor; "–" when nobody knows. */
export function useWholeAmount() {
  const format = useFormatter();
  return (minor: number | null) =>
    minor === null ? "–" : format.number(Math.round(minor / 100) + 0, { maximumFractionDigits: 0 });
}

/** The follow-up: totals, then income and costs per account or category. */
export function FollowUpLines({ view }: { view: BudgetFollowUp }) {
  const t = useTranslations();
  const locale = useLocale();
  const theme = useTheme();
  const whole = useWholeAmount();
  const figures = (label: string, f: { outcomeMinor: number | null; budgetMinor: number }) => (
    <View
      // One stop for screen readers: what it is and its figures.
      accessible
      style={{ flexDirection: "row", gap: theme.space(2), justifyContent: "space-between" }}
    >
      <Body style={{ flexShrink: 1 }}>{label}</Body>
      <Body style={{ fontVariant: ["tabular-nums"], textAlign: "right" }}>
        {t("budgets.app.figures", {
          outcome: whole(f.outcomeMinor),
          budget: whole(f.budgetMinor),
        })}
      </Body>
    </View>
  );
  return (
    <>
      <Muted>{t("budgets.amountsIn", { currency: view.currency })}</Muted>
      {(["income", "cost"] as const).map((kind) => {
        const lines = view.lines.filter((l) => l.kind === kind);
        const total = view.totals[kind];
        return (
          <Section key={kind} title={t(`budgets.${kind}`)} testID={`budget-${kind}`}>
            {lines.map((line) => (
              <Row key={line.item ? itemKey(line.item) : "none"}>
                {figures(line.item ? itemLabel(line.item, locale) : t("budgets.unassigned"), line)}
              </Row>
            ))}
            <Row last testID={`budget-total-${kind}`}>
              {figures(t(`budgets.total.${kind}`), total)}
              {total.usedPercent === null ? null : (
                <Muted>
                  {t("budgets.columns.used")}:{" "}
                  {t("budgets.percent", { percent: total.usedPercent })}
                </Muted>
              )}
            </Row>
          </Section>
        );
      })}
      <Row last testID="budget-result">
        {figures(t("budgets.result"), view.totals.result)}
      </Row>
    </>
  );
}
