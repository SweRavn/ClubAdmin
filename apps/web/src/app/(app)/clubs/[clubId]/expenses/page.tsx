// SPDX-License-Identifier: AGPL-3.0-only
// The attesters' queue (P2.5 part B, ADR 0048): claims of the groups the
// viewer attests (all of the club's for its attesters), approve or reject
// with a reason (never one's own; the page says so), with the purchases'
// receipts and whether a team's cash desk bears the cost (P3.9), and the CSV
// export of approved claims for the club's attesters. Those who pay claims
// go on to "Utbetalningar", or mark one paid by hand. In a club that keeps
// its books here, a claim's project and cost centre are chosen until it is
// booked, and the list can be one project's.
import { enumKey } from "@laganda/i18n";
import {
  type AccountingObjectName,
  EXPENSE_CLAIM_STATUSES,
  type ExpenseClaim,
  isUuid,
} from "@laganda/shared";
import { formatDateTime, personLabel, RoleBadge } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { money } from "../../../../../components/billing.tsx";
import { calendarDate } from "../../../../../components/cash-desks.tsx";
import {
  ClaimBookedOn,
  ClaimFor,
  ClaimLines,
  ClaimReceipts,
} from "../../../../../components/expenses.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getExpenseClaimQueue, getMe, getMyClubs, requireId } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("expenses.queue") };
}

export default async function ExpenseQueuePage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  requireId(clubId);
  const status =
    typeof query.status === "string" &&
    (EXPENSE_CLAIM_STATUSES as readonly string[]).includes(query.status)
      ? query.status
      : "submitted";
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const projectId =
    typeof query.projectId === "string" && isUuid(query.projectId) ? query.projectId : null;
  const [t, locale, page, mine, me] = await Promise.all([
    getTranslations(),
    getLocale(),
    getExpenseClaimQueue(clubId, status, cursor, projectId),
    getMyClubs(),
    getMe(),
  ]);
  if (!page) notFound();
  const permissions = mine.clubs.find((c) => c.club.id === clubId)?.permissions ?? [];
  const canExport = permissions.includes("club.expenses.attest");
  const canPay = permissions.includes("club.expenses.pay");
  const list = (s: string) =>
    `/clubs/${clubId}/expenses?status=${s}${projectId ? `&projectId=${projectId}` : ""}`;
  const back = list(status);
  const projects = page.accounting?.projects ?? [];
  const timeZone = mine.clubs.find((c) => c.club.id === clubId)?.club.timeZone ?? "UTC";
  const day = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "medium" });
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date());
  const monthStart = `${today.slice(0, 8)}01`;

  return (
    <div className="space-y-6">
      <div>
        <PageHeading helpTopic="expenses.attest">{t("expenses.queue")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("expenses.queueIntro")}</p>
      </div>
      <FormError code={query.error} />
      {query.decided ? <Notice>{t("expenses.decided")}</Notice> : null}
      {query.accountingSaved ? <Notice>{t("expenses.booking.saved")}</Notice> : null}
      {query.claimPaid ? <Notice>{t("expenses.markedPaid")}</Notice> : null}
      {permissions.includes("club.payout_batches.read") ? (
        <p>
          <a
            href={`/clubs/${clubId}/payouts`}
            className={secondaryButtonClass}
            data-testid="expenses-payouts"
          >
            {t("payouts.title")}
          </a>
        </p>
      ) : null}
      <nav className="flex flex-wrap gap-4 text-sm">
        {EXPENSE_CLAIM_STATUSES.map((s) => (
          <a key={s} href={list(s)} className={s === status ? "font-semibold" : "underline"}>
            {t(enumKey("expenses.statuses", s))}
          </a>
        ))}
      </nav>
      {projects.length > 0 || projectId ? (
        <form method="get" className="flex flex-wrap items-end gap-3" data-testid="claims-project">
          <input type="hidden" name="status" value={status} />
          <label className="block space-y-1">
            <span className="text-sm">{t("expenses.project.label")}</span>
            <select name="projectId" defaultValue={projectId ?? ""} className={inputClass}>
              <option value="">{t("expenses.project.all")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={secondaryButtonClass}>
            {t("expenses.project.show")}
          </button>
        </form>
      ) : null}
      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="queue-empty">
          {t("expenses.queueEmpty")}
        </p>
      ) : (
        <ul className="divide-y divide-border" data-testid="claim-queue">
          {page.items.map((c) => (
            <li key={c.id} className="space-y-2 py-3" data-testid="queue-claim">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {c.claimant ? personLabel(c.claimant) : t("expenses.hiddenClaimant")}
                </span>
                <span className="tabular-nums">{money(locale, c.amountMinor, c.currency)}</span>
                <RoleBadge
                  label={
                    c.paidOn
                      ? t("expenses.paidOn", { date: calendarDate(locale, c.paidOn) })
                      : t(enumKey("expenses.statuses", c.status))
                  }
                />
              </p>
              <p className="text-sm text-muted">
                <ClaimFor groupName={c.groupName} /> · {day(c.createdAt)}
                {c.routedTo
                  ? ` · ${t("expenses.routedTo", { name: personLabel(c.routedTo) })}`
                  : ""}
              </p>
              <ClaimLines claim={c} />
              <ClaimBookedOn claim={c} />
              {c.canSetAccounting && page.accounting ? (
                <BookingForm
                  // Saved: what the server has now.
                  key={`${c.project?.id}/${c.costCentre?.id}`}
                  claim={c}
                  accounting={page.accounting}
                  back={back}
                />
              ) : null}
              <ClaimReceipts claim={c} back={back} />
              {c.chargeCashDesk ? (
                <p className="text-sm text-muted" data-testid="claim-desk">
                  {t("expenses.desk.charged")}
                </p>
              ) : null}
              {c.reason ? <p className="text-sm">{c.reason}</p> : null}
              {c.canDecide ? (
                <div className="flex flex-wrap items-end gap-3">
                  <ActionForm action="expense-decide" className="flex flex-wrap items-center gap-3">
                    <input type="hidden" name="clubId" value={clubId} />
                    <input type="hidden" name="claimId" value={c.id} />
                    <input type="hidden" name="decision" value="approve" />
                    <input type="hidden" name="back" value={back} />
                    {c.cashDesk?.available ? (
                      <>
                        <input type="hidden" name="deskOffered" value="1" />
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            name="chargeCashDesk"
                            defaultChecked={c.cashDesk.suggested}
                            data-testid="claim-charge-desk"
                          />
                          {t("expenses.desk.charge")}
                        </label>
                      </>
                    ) : null}
                    <button type="submit" className={buttonClass} data-testid="claim-approve">
                      {t("expenses.approve")}
                    </button>
                  </ActionForm>
                  <ActionForm action="expense-decide" className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="clubId" value={clubId} />
                    <input type="hidden" name="claimId" value={c.id} />
                    <input type="hidden" name="decision" value="reject" />
                    <input type="hidden" name="back" value={back} />
                    <label className="block space-y-1">
                      <span className="text-sm">{t("expenses.reason")}</span>
                      <input name="reason" required maxLength={500} className={inputClass} />
                    </label>
                    <button
                      type="submit"
                      className={secondaryButtonClass}
                      data-testid="claim-reject"
                    >
                      {t("expenses.reject")}
                    </button>
                  </ActionForm>
                </div>
              ) : null}
              {c.claimant?.id === me.person.id &&
              (c.status === "submitted" || (canPay && c.status !== "paid")) &&
              c.status !== "rejected" ? (
                <p className="text-sm text-muted" data-testid="claim-own">
                  {t(c.status === "submitted" ? "expenses.ownAttest" : "expenses.ownPay")}
                </p>
              ) : null}
              {canPay &&
              c.claimant?.id !== me.person.id &&
              c.payoutBatchId === null &&
              (c.status === "approved" || c.status === "exported") ? (
                <details data-testid="claim-pay">
                  <summary className="cursor-pointer text-sm underline">
                    {t("expenses.pay.title")}
                  </summary>
                  <ActionForm
                    action="expense-paid"
                    className="mt-2 flex flex-wrap items-end gap-3"
                    testId="claim-pay-form"
                  >
                    <input type="hidden" name="clubId" value={clubId} />
                    <input type="hidden" name="claimId" value={c.id} />
                    <input type="hidden" name="back" value={back} />
                    <label className="block space-y-1">
                      <span className="text-sm">{t("expenses.pay.date")}</span>
                      <input
                        type="date"
                        name="paidOn"
                        defaultValue={today}
                        max={today}
                        required
                        className={inputClass}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-sm">{t("expenses.pay.from")}</span>
                      <select name="from" className={inputClass}>
                        <option value="bank">{t("expenses.pay.bank")}</option>
                        <option value="cash">{t("expenses.pay.cash")}</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-sm">{t("expenses.pay.note")}</span>
                      <input name="note" required maxLength={200} className={inputClass} />
                    </label>
                    <button type="submit" className={secondaryButtonClass}>
                      {t("expenses.pay.submit")}
                    </button>
                  </ActionForm>
                </details>
              ) : null}
              {c.payoutBatchId && permissions.includes("club.payout_batches.read") ? (
                <p className="text-sm">
                  <a
                    href={`/clubs/${clubId}/payouts/${c.payoutBatchId}`}
                    className="underline"
                    data-testid="claim-batch"
                  >
                    {t("expenses.inBatch")}
                  </a>
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <a href={`${back}&cursor=${page.nextCursor}`} className="text-sm underline">
          {t("announcements.more")}
        </a>
      ) : null}
      {canExport ? (
        <section aria-labelledby="export" className="space-y-2">
          <h2 id="export" className="text-lg font-semibold">
            {t("expenses.export")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("expenses.exportHint")}</p>
          <form
            method="get"
            action={`/api/v1/clubs/${clubId}/expense-claims/export`}
            className="flex flex-wrap items-end gap-3"
          >
            {projectId ? <input type="hidden" name="projectId" value={projectId} /> : null}
            <label className="block space-y-1">
              <span className="text-sm">{t("expenses.from")}</span>
              <input type="date" name="from" defaultValue={monthStart} className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">{t("expenses.to")}</span>
              <input type="date" name="to" defaultValue={today} className={inputClass} />
            </label>
            <button type="submit" className={secondaryButtonClass} data-testid="claims-export">
              {t("expenses.download")}
            </button>
          </form>
        </section>
      ) : null}
    </div>
  );
}

/** The project and the cost centre the claim is booked on, until it is. */
async function BookingForm({
  claim,
  accounting,
  back,
}: {
  claim: ExpenseClaim;
  accounting: { projects: AccountingObjectName[]; costCentres: AccountingObjectName[] };
  back: string;
}) {
  const t = await getTranslations();
  // One made inactive since it was chosen stays until another is.
  const options = (list: readonly AccountingObjectName[], chosen: AccountingObjectName | null) =>
    (chosen && !list.some((o) => o.id === chosen.id) ? [chosen, ...list] : list).map((o) => (
      <option key={o.id} value={o.id}>
        {o.name}
      </option>
    ));
  return (
    <details data-testid="claim-booking">
      <summary className="cursor-pointer text-sm underline">{t("expenses.booking.change")}</summary>
      <ActionForm
        action="expense-accounting"
        className="mt-2 flex flex-wrap items-end gap-3"
        testId="claim-booking-form"
      >
        <input type="hidden" name="clubId" value={claim.clubId} />
        <input type="hidden" name="claimId" value={claim.id} />
        <input type="hidden" name="back" value={back} />
        <label className="block space-y-1">
          <span className="text-sm">{t("expenses.booking.costCentre")}</span>
          <select
            name="costCentreId"
            defaultValue={claim.costCentre?.id ?? ""}
            className={inputClass}
            data-testid="booking-cost-centre"
          >
            <option value="">
              {claim.groupId
                ? t("expenses.booking.groupOwn", { group: claim.groupName })
                : t("expenses.booking.none")}
            </option>
            {options(accounting.costCentres, claim.costCentre)}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-sm">{t("expenses.project.label")}</span>
          <select
            name="projectId"
            defaultValue={claim.project?.id ?? ""}
            className={inputClass}
            data-testid="booking-project"
          >
            <option value="">{t("expenses.project.none")}</option>
            {options(accounting.projects, claim.project)}
          </select>
        </label>
        <button type="submit" className={secondaryButtonClass} data-testid="booking-save">
          {t("expenses.booking.save")}
        </button>
      </ActionForm>
    </details>
  );
}
