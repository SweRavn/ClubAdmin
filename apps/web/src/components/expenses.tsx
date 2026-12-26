// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims on the web (P2.5, P3.9): a claim's lines (drives in
// kilometres, purchases with their category), its receipts or explanation,
// and an account as it is shown everywhere but in a batch's payment list
// ("Bankkonto •••• 1234"). Claimants are shown by the pages, through the
// presenter (ADR 0022).
import { enumKey } from "@laganda/i18n";
import type { ExpenseClaim, PayoutAccountKind } from "@laganda/shared";
import { TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { money } from "./billing.tsx";
import { calendarDate, categoryName } from "./cash-desks.tsx";

/** What the claim is for: the drives, or the purchases. */
export async function ClaimLines({ claim }: { claim: ExpenseClaim }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return (
    <ul className="text-sm" data-testid="claim-lines">
      {claim.lines.map((l) => (
        <li key={l.id}>
          {l.kind === "purchase" ? (
            <>
              {l.spentOn ? `${calendarDate(locale, l.spentOn)} · ` : ""}
              {l.description}
              {l.categoryNames ? ` · ${categoryName(l.categoryNames, locale)}` : ""}
              {l.vatMinor > 0
                ? ` · ${t("expenses.vatOf", { amount: money(locale, l.vatMinor, claim.currency) })}`
                : ""}
            </>
          ) : (
            <>
              {l.description} · {t("expenses.km", { km: l.quantity })}
            </>
          )}{" "}
          · {money(locale, l.amountMinor, claim.currency)}
        </li>
      ))}
    </ul>
  );
}

/** The receipts as links, or why there is none. */
export async function ClaimReceipts({ claim, back }: { claim: ExpenseClaim; back: string }) {
  if (claim.kind !== "purchase") return null;
  const t = await getTranslations();
  if (claim.receipts.length === 0) {
    return (
      <p className="text-sm text-muted" data-testid="claim-explanation">
        {t("expenses.noReceipt", { explanation: claim.explanation ?? "" })}
      </p>
    );
  }
  return (
    <p className="flex flex-wrap gap-3 text-sm" data-testid="claim-receipts">
      {claim.receipts.map((r, i) =>
        r.ready ? (
          <TextLink
            key={r.documentId}
            href={`/clubs/${claim.clubId}/expenses/${claim.id}/receipts/${r.documentId}?back=${encodeURIComponent(back)}`}
            data-testid="claim-receipt"
          >
            {t("expenses.receiptLink", { number: i + 1 })}
          </TextLink>
        ) : (
          <span key={r.documentId} className="text-muted">
            {t("expenses.receiptScanning")}
          </span>
        ),
      )}
    </p>
  );
}

/** "För F2017", or "För föreningen" when no group is named. */
export async function ClaimFor({ groupName }: { groupName: string }) {
  const t = await getTranslations();
  return <>{groupName || t("expenses.forClub")}</>;
}

/** "Bankkonto •••• 1234": the kind and the last digits, never the number. */
export async function MaskedAccount({
  account,
}: {
  account: { kind: PayoutAccountKind; lastDigits: string };
}) {
  const t = await getTranslations();
  return (
    <span className="tabular-nums" data-testid="masked-account">
      {t(enumKey("expenses.account.kinds", account.kind))} •••• {account.lastDigits}
    </span>
  );
}
