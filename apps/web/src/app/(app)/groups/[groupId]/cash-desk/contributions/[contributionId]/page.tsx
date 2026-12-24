// SPDX-License-Identifier: AGPL-3.0-only
// A contribution (lagbidrag, P3.8): who has paid and who has not (people
// the reader may not see are counted, ADR 0022), the reminder to those
// who have not paid (once a day, a notice without amounts), cancelling one
// person's share with a reason (only keepers and the treasurer see it: it
// may reveal hardship) or the whole contribution. Readers see the shares
// read only.
import { enumKey } from "@laganda/i18n";
import { personLabel } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { amount, calendarDate } from "../../../../../../../components/cash-desks.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import {
  getCashDeskContribution,
  getGroup,
  getGroupCashDesk,
  requireId,
} from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string; contributionId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("cashDesks.contributions.title") };
}

const ORDER = { open: 0, paid: 1, refunded: 2, cancelled: 3 } as const;

export default async function ContributionPage({ params, searchParams }: Props) {
  const [{ groupId, contributionId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const group = await getGroup(groupId);
  const view = await getGroupCashDesk(group.clubId, group.id, null, null);
  if (!view) notFound();
  const desk = view.desk;
  const c = await getCashDeskContribution(group.clubId, desk.id, requireId(contributionId));
  const keeper = view.canManage && desk.status === "active" && c.status === "open";
  const protectedLabel = t("protected.tooltip");
  const shares = [...c.shareList].sort(
    (a, b) =>
      (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) ||
      personLabel(a.person).localeCompare(personLabel(b.person)),
  );
  const notice = query.created
    ? t("cashDesks.notices.contributed")
    : query.resent
      ? t("cashDesks.notices.reminded")
      : query.updated
        ? t("cashDesks.notices.cancelled")
        : null;
  return (
    <div className="space-y-6" data-testid="cash-contribution-page">
      <p className="text-sm text-muted">
        <a href={`/groups/${group.id}/cash-desk`} className="underline">
          {t("cashDesks.groupTitle")} · {group.name}
        </a>
      </p>
      <div>
        <PageHeading helpTopic="cash-desks.contributions">{c.title}</PageHeading>
        <p className="text-sm text-muted">
          {amount(locale, c.amountMinor, c.currency)} ·{" "}
          {t("cashDesks.contributions.due", { date: calendarDate(locale, c.dueDate) })} ·{" "}
          {t(enumKey("cashDesks.contributionStatuses", c.status))}
        </p>
        {c.description ? <p className="mt-2 max-w-prose">{c.description}</p> : null}
      </div>
      <FormError code={query.error} />
      {notice ? <Notice>{notice}</Notice> : null}
      <p data-testid="contribution-counts">
        {t("cashDesks.contributions.counts", { paid: c.paid, open: c.open })}
        {c.cancelled > 0
          ? ` · ${t("cashDesks.contributions.cancelledCount", { count: c.cancelled })}`
          : ""}
      </p>
      {keeper && c.open > 0 ? (
        <ActionForm action="cash-desk-remind" testId="contribution-remind">
          <input type="hidden" name="clubId" value={group.clubId} />
          <input type="hidden" name="deskId" value={desk.id} />
          <input type="hidden" name="contributionId" value={c.id} />
          <p className="flex flex-wrap items-center gap-3 text-sm">
            <button
              type="submit"
              className={secondaryButtonClass}
              data-testid="contribution-remind-submit"
            >
              {t("cashDesks.contributions.remind")}
            </button>
            <span className="text-muted">
              {c.lastRemindedOn
                ? t("cashDesks.contributions.lastReminded", {
                    date: calendarDate(locale, c.lastRemindedOn),
                  })
                : t("cashDesks.contributions.remindHelp")}
            </span>
          </p>
        </ActionForm>
      ) : null}
      <ul className="divide-y divide-border rounded-lg border border-border text-sm">
        {shares.map((s) => (
          <li
            key={s.id}
            className="space-y-1 p-3"
            data-testid="contribution-share"
            data-state={s.status}
          >
            <p className="flex flex-wrap items-center justify-between gap-3">
              <PersonName person={s.person} protectedLabel={protectedLabel} />
              <span data-testid="contribution-share-state">
                {t(enumKey("cashDesks.shareStates", s.status))}
              </span>
            </p>
            {s.cancellationReason ? (
              <p className="text-muted">
                {t("cashDesks.contributions.reason", { reason: s.cancellationReason })}
              </p>
            ) : null}
            {keeper && s.status === "open" ? (
              <details>
                <summary className="cursor-pointer text-accent underline">
                  {t("cashDesks.contributions.cancelShare")}
                </summary>
                <ActionForm
                  action="cash-desk-cancel"
                  className="mt-2 flex flex-wrap items-end gap-2"
                >
                  <input type="hidden" name="clubId" value={group.clubId} />
                  <input type="hidden" name="deskId" value={desk.id} />
                  <input type="hidden" name="contributionId" value={c.id} />
                  <input type="hidden" name="shareId" value={s.id} />
                  <label className="space-y-1">
                    <span className="block">{t("cashDesks.contributions.cancelReason")}</span>
                    <input name="reason" required maxLength={500} className={inputClass} />
                  </label>
                  <button type="submit" className={secondaryButtonClass}>
                    {t("cashDesks.contributions.cancelShare")}
                  </button>
                </ActionForm>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
      {c.hidden > 0 ? (
        <p className="text-sm text-muted">
          {t("cashDesks.contributions.hidden", { count: c.hidden })}
        </p>
      ) : null}
      {keeper ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-accent underline">
            {t("cashDesks.contributions.cancelAll")}
          </summary>
          <ActionForm action="cash-desk-cancel" className="mt-2 space-y-2">
            <input type="hidden" name="clubId" value={group.clubId} />
            <input type="hidden" name="deskId" value={desk.id} />
            <input type="hidden" name="contributionId" value={c.id} />
            <p className="max-w-prose text-muted">{t("cashDesks.contributions.cancelAllHelp")}</p>
            <button type="submit" className={secondaryButtonClass}>
              {t("cashDesks.contributions.cancelAll")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
