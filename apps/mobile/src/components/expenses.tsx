// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the expense claim screens (P3.9): a claim's lines (drives
// or purchases), its receipts as links, what a new claim still lacks, and
// one waiting in the outbox.
import { enumKey } from "@laganda/i18n";
import { Linking, View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { type MyClaim, useClaimReceipt } from "../api/expenses.ts";
import type { PurchaseClaimWrite } from "../api/purchase-claims.ts";
import { categoryLabel, parseAmountInput, useCalendarDate, useCashMoney } from "./cash-desks.tsx";
import { Choice, FormError, formErrorsOf, useOnline } from "./form.tsx";
import { Body, LinkButton, Muted, Row } from "./ui.tsx";

type Claim = Pick<
  MyClaim,
  "id" | "clubId" | "currency" | "lines" | "receipts" | "receiptStatus" | "explanation"
>;

/** "No project" among the choices. */
const NO_PROJECT = "none";

/** The project a claim or a cash desk entry belongs to, by name; nothing in a club without projects. */
export function ProjectChoice({
  projects,
  value,
  onChange,
}: {
  /** Missing in what an app update finds in the phone's cache. */
  projects: readonly { id: string; name: string }[] | undefined;
  value: string | null;
  onChange: (projectId: string | null) => void;
}) {
  const t = useTranslations();
  if (!projects || projects.length === 0) return null;
  return (
    <Choice<string>
      label={t("expenses.project.label")}
      hint={t("expenses.project.hint")}
      name="expense-project"
      value={value ?? NO_PROJECT}
      onChange={(next) => onChange(next === NO_PROJECT ? null : next)}
      options={[
        { value: NO_PROJECT, label: t("expenses.project.none") },
        ...projects.map((p) => ({ value: p.id, label: p.name })),
      ]}
    />
  );
}

export function ClaimLines({ claim }: { claim: Claim }) {
  const t = useTranslations();
  const locale = useLocale();
  const money = useCashMoney();
  const date = useCalendarDate();
  return claim.lines.map((l) => (
    <Muted key={l.id}>
      {[
        l.kind === "purchase" && l.spentOn ? date(l.spentOn) : null,
        l.description,
        l.kind === "purchase"
          ? categoryLabel(l.categoryNames, locale)
          : t("expenses.km", { km: l.quantity }),
        money(l.amountMinor, claim.currency),
      ]
        .filter(Boolean)
        .join(" · ")}
    </Muted>
  ));
}

/** The receipts open in the browser through a short-lived link; none: the explanation. */
export function ClaimReceipts({ claim }: { claim: Claim }) {
  const t = useTranslations();
  const online = useOnline();
  const receipt = useClaimReceipt();
  // What an app update finds in the phone's cache may lack them.
  const receipts = claim.receipts ?? [];
  if (receipts.length === 0) {
    return claim.receiptStatus === "explained" && claim.explanation ? (
      <Muted testID="claim-explanation">
        {t("expenses.noReceipt", { explanation: claim.explanation })}
      </Muted>
    ) : null;
  }
  return (
    <View>
      {receipts.map((r, i) =>
        r.ready ? (
          <LinkButton
            key={r.documentId}
            label={t("expenses.receiptLink", { number: i + 1 })}
            onPress={() => {
              if (!online || receipt.isPending) return;
              receipt.mutate(
                { clubId: claim.clubId, claimId: claim.id, documentId: r.documentId },
                { onSuccess: (link) => void Linking.openURL(link.url) },
              );
            }}
            testID="claim-receipt"
          />
        ) : (
          <Muted key={r.documentId} testID="claim-receipt-pending">
            {t("expenses.receiptScanning")}
          </Muted>
        ),
      )}
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      <FormError errors={formErrorsOf(receipt.error)} />
    </View>
  );
}

/** A claim made on the phone and not sent yet (no coverage, or uploading its receipts). */
export function PendingClaimRow({
  claim,
  last,
}: {
  claim: Pick<PurchaseClaimWrite, "lines" | "currency" | "receipts">;
  last: boolean;
}) {
  const t = useTranslations();
  const money = useCashMoney();
  const total = claim.lines.reduce((sum, l) => sum + l.amountMinor, 0);
  return (
    <Row last={last}>
      <Body style={{ fontWeight: "600" }} testID="claim-pending">
        {`${claim.lines.map((l) => l.description).join(", ")} · ${money(total, claim.currency)}`}
      </Body>
      <Muted>
        {[
          t(enumKey("expenses.kinds", "purchase")),
          t("cashDesks.app.waiting"),
          claim.receipts.length > 0
            ? t("cashDesks.app.receiptsWaiting", { count: claim.receipts.length })
            : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </Muted>
    </Row>
  );
}

export interface TypedLine {
  description: string;
  amount: string;
  spentOn: string;
  categoryId: string;
}

/** What is missing before a claim can be filed, by field (`amount-0`, `explanation`). */
export function claimErrors(input: {
  lines: readonly TypedLine[];
  receipts: number;
  explanation: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [i, l] of input.lines.entries()) {
    if (!l.description.trim()) errors[`text-${i}`] = "required";
    if (parseAmountInput(l.amount) === null) errors[`amount-${i}`] = "invalid";
    if (!l.categoryId) errors[`category-${i}`] = "required";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.spentOn)) errors[`date-${i}`] = "invalid_date";
  }
  if (input.receipts === 0 && !input.explanation.trim()) {
    errors.explanation = "claim_receipt_needed";
  }
  return errors;
}
