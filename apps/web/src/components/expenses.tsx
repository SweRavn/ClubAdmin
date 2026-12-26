// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims on the web (P2.5, P3.9): a claim's lines (drives in
// kilometres, purchases with their category), its receipts or explanation,
// and an account as it is shown everywhere but in a batch's payment list
// ("Bankkonto •••• 1234"). Claimants are shown by the pages, through the
// presenter (ADR 0022).
import { enumKey } from "@laganda/i18n";
import type { AccountingObjectName, ExpenseClaim, PayoutAccountKind } from "@laganda/shared";
import { TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass } from "./action-form.tsx";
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

/** The project a claim or a cash desk entry may name, by its name; nothing in a club without projects. */
export async function ProjectField({ projects }: { projects: readonly AccountingObjectName[] }) {
  if (projects.length === 0) return null;
  const t = await getTranslations();
  return (
    <label className="block space-y-1">
      <span className="block text-sm">{t("expenses.project.label")}</span>
      <select name="projectId" className={inputClass} data-testid="project-choice">
        <option value="">{t("expenses.project.none")}</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <span className="block text-sm text-muted">{t("expenses.project.hint")}</span>
    </label>
  );
}

/** What the claim is booked on, where that is more than its group. */
export async function ClaimBookedOn({ claim }: { claim: ExpenseClaim }) {
  if (!claim.project && !claim.costCentre) return null;
  const t = await getTranslations();
  return (
    <p className="text-sm text-muted" data-testid="claim-booked-on">
      {[
        claim.project ? t("expenses.project.is", { name: claim.project.name }) : "",
        claim.costCentre ? t("expenses.booking.costCentreIs", { name: claim.costCentre.name }) : "",
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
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
