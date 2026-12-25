// SPDX-License-Identifier: AGPL-3.0-only
// "Ny utbetalning" (P3.9): the approved claims ready to pay, one payment per
// person with its claims, the account (masked) and what to look at first;
// filters by group, kind and when they were approved. The boxes choose the
// claims; nothing is written before "Skapa utbetalning". One's own claims
// are left out, and the page says so. Seeing the preview takes a second
// factor, as paying does.
import { randomUUID } from "node:crypto";

import { enumKey } from "@laganda/i18n";
import { EXPENSE_CLAIM_KINDS, isUuid, type PayoutMethod } from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { ClaimFor, MaskedAccount } from "../../../../../../components/expenses.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { payoutAccess, PayoutNotes } from "../../../../../../components/payouts.tsx";
import { getClubGroups, previewPayoutBatch } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("payouts.new") };
}

/** The ways offered here; Swish payouts come with the club's agreement with its bank. */
const METHODS = ["bank_file", "manual"] as const satisfies readonly PayoutMethod[];
const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

export default async function NewPayoutPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const access = await payoutAccess(clubId);
  if (!access.pay) notFound();
  const { timeZone } = access.club;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date());
  const method = METHODS.find((m) => m === one(query.method)) ?? "bank_file";
  const payOn = isDate(one(query.payOn)) ? one(query.payOn) : today;
  const groupId = isUuid(one(query.groupId)) ? one(query.groupId) : "";
  const kind = EXPENSE_CLAIM_KINDS.find((k) => k === one(query.kind));
  const decidedBefore = isDate(one(query.decidedBefore)) ? one(query.decidedBefore) : "";
  const [t, locale, groups, preview] = await Promise.all([
    getTranslations(),
    getLocale(),
    getClubGroups(clubId),
    previewPayoutBatch(clubId, {
      method,
      payOn,
      ...(groupId ? { groupId } : {}),
      ...(kind ? { kind } : {}),
      ...(decidedBefore ? { decidedBefore } : {}),
    }),
  ]);
  const base = `/clubs/${clubId}/payouts`;
  const view = preview.ok ? preview.value : null;
  const protectedLabel = t("protected.tooltip");
  // A bank file cannot pay someone without an account.
  const blocked = (notes: readonly string[]) =>
    method === "bank_file" && notes.includes("no_account");
  return (
    <div className="space-y-6" data-testid="payout-new-page">
      <div className="space-y-1">
        <a href={base} className="text-sm underline">
          {t("payouts.back")}
        </a>
        <PageHeading helpTopic="payouts.new">{t("payouts.new")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("payouts.newIntro")}</p>
      </div>
      <FormError code={query.error ?? (preview.ok ? undefined : preview.code)} />

      <form
        method="get"
        action={`${base}/new`}
        className="grid max-w-2xl gap-3 sm:grid-cols-2"
        data-testid="payout-filters"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium">{t("payouts.method")}</span>
          <select
            name="method"
            defaultValue={method}
            className={inputClass}
            data-testid="payout-method"
          >
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {t(enumKey("payouts.methods", m))}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium">{t("payouts.payOnLabel")}</span>
          <input
            type="date"
            name="payOn"
            defaultValue={payOn}
            min={today}
            className={inputClass}
            data-testid="payout-pay-on"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-sm">{t("payouts.group")}</span>
          <select name="groupId" defaultValue={groupId} className={inputClass}>
            <option value="">{t("payouts.all")}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm">{t("payouts.kind")}</span>
          <select name="kind" defaultValue={kind ?? ""} className={inputClass}>
            <option value="">{t("payouts.all")}</option>
            {EXPENSE_CLAIM_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(enumKey("expenses.kinds", k))}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm">{t("payouts.decidedBefore")}</span>
          <input
            type="date"
            name="decidedBefore"
            defaultValue={decidedBefore}
            className={inputClass}
          />
        </label>
        <div className="self-end">
          <button type="submit" className={secondaryButtonClass} data-testid="payout-show">
            {t("payouts.show")}
          </button>
        </div>
      </form>

      {view && view.ownClaims > 0 ? (
        <p className="rounded-md bg-accent-soft px-3 py-2 text-sm" data-testid="payout-own">
          {t("payouts.ownClaims", { count: view.ownClaims })}
        </p>
      ) : null}
      {view && view.payments.length === 0 ? (
        <p className="text-muted" data-testid="payout-nothing">
          {t("payouts.nothing")}
        </p>
      ) : null}
      {view && view.payments.length > 0 ? (
        <ActionForm action="payout-create" className="space-y-3" testId="payout-form">
          <input type="hidden" name="clubId" value={clubId} />
          <input type="hidden" name="method" value={method} />
          <input type="hidden" name="payOn" value={payOn} />
          <input type="hidden" name="idempotencyKey" value={randomUUID()} />
          <p data-testid="payout-total">
            {t("payouts.previewTotal", {
              count: view.payments.length,
              total: money(locale, view.totalMinor, view.currency),
            })}
          </p>
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {view.payments.map((p, i) => (
              <li key={i} className="space-y-2 p-3" data-testid="payout-payment">
                <p className="flex flex-wrap items-center gap-x-3">
                  <span className="font-medium">
                    {p.claimant ? (
                      <PersonName person={p.claimant} protectedLabel={protectedLabel} />
                    ) : (
                      t("expenses.hiddenClaimant")
                    )}
                  </span>
                  <span className="tabular-nums">
                    {money(locale, p.amountMinor, view.currency)}
                  </span>
                  {p.account ? (
                    <span className="text-sm text-muted">
                      <MaskedAccount account={p.account} />
                    </span>
                  ) : null}
                </p>
                <PayoutNotes notes={p.notes} />
                <ul className="space-y-1 text-sm">
                  {p.claims.map((c) => (
                    <li key={c.claimId}>
                      <label className="flex min-h-11 items-center gap-2 sm:min-h-0">
                        <input
                          type="checkbox"
                          name="claimId"
                          value={c.claimId}
                          defaultChecked={!blocked(p.notes)}
                          disabled={blocked(p.notes)}
                          data-testid="payout-claim"
                        />
                        <span>
                          {t(enumKey("expenses.kinds", c.kind))} ·{" "}
                          <ClaimFor groupName={c.groupName} /> ·{" "}
                          {t("payouts.approvedOn", {
                            date: formatDateTime(c.decidedAt, {
                              locale,
                              timeZone,
                              dateStyle: "medium",
                            }),
                          })}{" "}
                          · {money(locale, c.amountMinor, view.currency)}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          {view.more ? <p className="text-sm text-muted">{t("payouts.moreThanFits")}</p> : null}
          {method === "bank_file" ? (
            <p
              className="max-w-prose rounded-md bg-accent-soft px-3 py-2 text-sm"
              data-testid="payout-try-first"
            >
              {t("payouts.tryFirst")}
            </p>
          ) : null}
          <button type="submit" className={buttonClass} data-testid="payout-create">
            {t("payouts.create")}
          </button>
        </ActionForm>
      ) : null}
    </div>
  );
}
