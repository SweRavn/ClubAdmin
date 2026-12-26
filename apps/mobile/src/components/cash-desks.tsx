// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the team cash desk screens (P3.8): amounts as people type
// them, a category's name in the app's language, an entry with its receipt
// mark, one waiting in the outbox, a contribution and a share. Each row's
// state is in the testID of the element that carries its text (Maestro).

import { enumKey } from "@laganda/i18n";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useFormatter, useLocale, useTranslations } from "use-intl";

import {
  type CashDeskContribution,
  type CashDeskContributionSummary,
  type CashDeskEntry,
  useCashDeskSummary,
} from "../api/cash-desks.ts";
import { PersonName } from "./person-name.tsx";
import { Body, Muted, Row, Section } from "./ui.tsx";

export { todayDate } from "./today.ts";

/**
 * An amount as people write it ("1 234,50", "1234.5") in minor units (two
 * decimals); null when it is not a positive amount.
 */
export function parseAmountInput(value: string): number | null {
  const cleaned = value.replace(/\s/g, "").replace(",", ".");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole = "0", fraction = ""] = cleaned.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return minor > 0 ? minor : null;
}

export type EntryKind = "deposit" | "cost";

/** What is missing before the entry can be saved, by field. */
export function entryErrors(input: {
  kind: EntryKind;
  amount: string;
  categoryId: string;
  date: string;
  text: string;
  receipts: number;
  explanation: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (parseAmountInput(input.amount) === null) errors.amountMinor = "invalid";
  if (!input.categoryId) errors.categoryId = "required";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) errors.date = "invalid_date";
  if (!input.text.trim()) errors.text = "required";
  if (input.kind === "cost" && input.receipts === 0 && !input.explanation.trim()) {
    errors.explanation = "cash_desk_receipt_needed";
  }
  return errors;
}

type Names = { sv?: string; en?: string; nb?: string } | null | undefined;

/** A category's name in the app's language, else another one. */
export function categoryLabel(names: Names, locale: string): string {
  if (!names) return "";
  return names[locale as "sv"] ?? names.sv ?? names.nb ?? names.en ?? "";
}

/** Minor units in a currency, for the locale. */
export function useCashMoney() {
  const format = useFormatter();
  return (minor: number, currency: string) =>
    format.number(minor / 100, { style: "currency", currency });
}

/** A calendar date (YYYY-MM-DD) for the locale, without a time zone shift. */
export function useCalendarDate() {
  const format = useFormatter();
  return (date: string) =>
    format.dateTime(new Date(`${date}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
}

export function CashEntryRow({
  entry,
  category,
  last,
}: {
  entry: CashDeskEntry;
  category: string;
  last: boolean;
}) {
  const t = useTranslations();
  const money = useCashMoney();
  const date = useCalendarDate();
  const receipt =
    entry.kind === "cost" || entry.kind === "deposit"
      ? t(enumKey("cashDesks.receiptStates", entry.receiptStatus))
      : null;
  return (
    <Row last={last}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        <Body style={{ flex: 1, fontWeight: "600" }} testID={`cash-entry-${entry.kind}`}>
          {entry.text}
        </Body>
        <Body testID="cash-entry-amount">{money(entry.amountMinor, entry.currency)}</Body>
      </View>
      <Muted>
        {[
          `${entry.label} · ${date(entry.date)}`,
          t(enumKey("cashDesks.kinds", entry.kind)),
          category,
          entry.project ? t("expenses.project.is", { name: entry.project.name }) : "",
          entry.reversedByEntryId ? t("cashDesks.reversed") : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </Muted>
      {entry.person ? <PersonName person={entry.person} /> : null}
      {receipt ? (
        <Muted testID={`cash-entry-receipt-${entry.receiptStatus}`}>{receipt}</Muted>
      ) : null}
    </Row>
  );
}

/** An entry recorded on the phone and not yet sent (no coverage, or uploading its receipt). */
export function PendingEntryRow({
  text,
  amountMinor,
  currency,
  kind,
  receipts,
  last,
}: {
  text: string;
  amountMinor: number;
  currency: string;
  kind: "deposit" | "cost";
  receipts: number;
  last: boolean;
}) {
  const t = useTranslations();
  const money = useCashMoney();
  return (
    <Row last={last}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        <Body style={{ flex: 1, fontWeight: "600" }} testID="cash-entry-pending">
          {text}
        </Body>
        <Body>{money(kind === "cost" ? -amountMinor : amountMinor, currency)}</Body>
      </View>
      <Muted>
        {[
          t(enumKey("cashDesks.kinds", kind)),
          t("cashDesks.app.waiting"),
          receipts > 0 ? t("cashDesks.app.receiptsWaiting", { count: receipts }) : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </Muted>
    </Row>
  );
}

export function ContributionRow({
  contribution,
  last,
  onPress,
}: {
  contribution: CashDeskContributionSummary;
  last: boolean;
  onPress: () => void;
}) {
  const t = useTranslations();
  const money = useCashMoney();
  const date = useCalendarDate();
  const c = contribution;
  return (
    <Row last={last} onPress={onPress} accessibilityLabel={c.title}>
      <Body style={{ fontWeight: "600" }} testID={`cash-contribution-${c.status}`}>
        {c.title}
      </Body>
      <Muted>
        {[
          money(c.amountMinor, c.currency),
          t("cashDesks.contributions.due", { date: date(c.dueDate) }),
          t("cashDesks.contributions.counts", { paid: c.paid, open: c.open }),
        ].join(" · ")}
      </Muted>
    </Row>
  );
}

export function ShareRow({
  share,
  last,
  children,
}: {
  share: CashDeskContribution["shareList"][number];
  last: boolean;
  /** The keepers' "Makulera", on an unpaid share. */
  children?: ReactNode;
}) {
  const t = useTranslations();
  return (
    <Row last={last}>
      <PersonName person={share.person} />
      <Muted testID={`contribution-share-${share.status}`}>
        {t(enumKey("cashDesks.shareStates", share.status))}
      </Muted>
      {share.cancellationReason ? (
        <Muted>{t("cashDesks.contributions.reason", { reason: share.cancellationReason })}</Muted>
      ) : null}
      {children}
    </Row>
  );
}

/** The desk's summary for the group's families, when it is shared with them (P3.9). */
export function CashDeskSummarySection({ clubId, groupId }: { clubId: string; groupId: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const money = useCashMoney();
  const date = useCalendarDate();
  const summary = useCashDeskSummary(clubId, groupId, true).data;
  if (!summary) return null;
  const { currency } = summary;
  return (
    <Section title={t("cashDesks.groupTitle")} testID="cash-desk-summary">
      <Row last={summary.totals.length === 0}>
        <Body style={{ fontWeight: "600" }} testID="cash-desk-summary-balance">
          {`${t("cashDesks.balance")}: ${money(summary.balanceMinor, currency)}`}
        </Body>
        <Muted>
          {t("cashDesks.periodTitle", {
            from: date(summary.period.from),
            to: date(summary.period.to),
          })}
        </Muted>
      </Row>
      {(["income", "cost"] as const).map((kind) => {
        const totals = summary.totals.filter((x) => x.kind === kind);
        return totals.length === 0 ? null : (
          <Row key={kind} last={kind === "cost"}>
            <Body>{t(kind === "income" ? "cashDesks.income" : "cashDesks.costs")}</Body>
            {totals.map((x) => (
              <Muted key={x.categoryId ?? "none"}>
                {`${categoryLabel(x.names, locale)}: ${money(x.totalMinor, currency)}`}
              </Muted>
            ))}
          </Row>
        );
      })}
    </Section>
  );
}
