// SPDX-License-Identifier: AGPL-3.0-only
// "Mina utlägg" (P2.5 part B, P3.9, ADR 0048): in one club at a time a new
// purchase claim (what was bought, with its receipts or an explanation, for
// a group or the club itself), a mileage claim from one's drives (one group
// at a time, at the rate the board decided) and one's account for payouts
// (only ever shown masked; saving it takes a second factor); then the
// viewer's claims across clubs, from sent in to paid.
import { randomUUID } from "node:crypto";

import { enumKey } from "@laganda/i18n";
import type { ClaimableDrives, MyPayoutAccount } from "@laganda/shared";
import { formatDateTime, personLabel, RoleBadge } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { money } from "../../../../components/billing.tsx";
import { calendarDate, categoryName } from "../../../../components/cash-desks.tsx";
import {
  ClaimBookedOn,
  ClaimFor,
  ClaimLines,
  ClaimReceipts,
  MaskedAccount,
  ProjectField,
} from "../../../../components/expenses.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { HelpButton } from "../../../../components/help-button.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import {
  getClaimableDrives,
  getMyClubs,
  getMyExpenseClaims,
  getMyGroups,
  getMyPayoutAccount,
  getMyWards,
} from "../../../../server/data.ts";
import { PURCHASE_ROWS } from "../../../../server/payout-actions.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("expenses.mine") };
}

export default async function MyExpensesPage({ searchParams }: Props) {
  const query = await searchParams;
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, locale, page, clubs, wards, groups] = await Promise.all([
    getTranslations(),
    getLocale(),
    getMyExpenseClaims(cursor),
    getMyClubs(),
    getMyWards(),
    getMyGroups(),
  ]);
  // My clubs, and my children's: a guardian drives and buys things there too.
  const names = new Map(clubs.clubs.map((c) => [c.club.id, c.club.name]));
  for (const w of wards.wards) {
    for (const c of w.clubs ?? []) if (!names.has(c.id)) names.set(c.id, c.name);
  }
  const clubId =
    typeof query.clubId === "string" && names.has(query.clubId)
      ? query.clubId
      : names.size === 1
        ? [...names.keys()][0]!
        : null;
  const [claimable, payout] = clubId
    ? await Promise.all([getClaimableDrives(clubId), getMyPayoutAccount(clubId)])
    : [null, null];
  const myGroups = [...groups.groups, ...groups.wards.flatMap((w) => w.groups)];
  const groupName = new Map(myGroups.map((g) => [g.group.id, g.group.name]));
  // Where the claims are listed and a new one is filed: this club, kept.
  const here = clubId && query.clubId ? `/me/expenses?clubId=${clubId}` : "/me/expenses";
  const zone = new Map(clubs.clubs.map((c) => [c.club.id, c.club.timeZone]));
  // A child's club gives no time zone here: my own club's, as good as always the same.
  const zoneOf = (club: string | null) =>
    zone.get(club ?? "") ?? [...zone.values()][0] ?? "Europe/Stockholm";
  const day = (iso: string, inClub: string | null) =>
    formatDateTime(iso, { locale, timeZone: zoneOf(inClub), dateStyle: "medium" });
  const byGroup = new Map<string, NonNullable<typeof claimable>["drives"]>();
  for (const d of claimable?.drives ?? []) {
    for (const g of d.groupIds) {
      if (!groupName.has(g)) continue;
      byGroup.set(g, [...(byGroup.get(g) ?? []), d]);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <PageHeading helpTopic="expenses.claim">{t("expenses.mine")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("expenses.mineIntro")}</p>
      </div>
      <FormError code={query.error} />
      {query.submitted ? <Notice>{t("expenses.submitted")}</Notice> : null}
      {query.accountSaved ? <Notice>{t("expenses.account.saved")}</Notice> : null}
      {query.accountRemoved ? <Notice>{t("expenses.account.removed")}</Notice> : null}

      {names.size > 1 ? (
        <nav aria-label={t("expenses.chooseClub")} className="space-y-1 text-sm">
          <p className="text-muted">{t("expenses.chooseClub")}</p>
          <p className="flex flex-wrap gap-3">
            {[...names].map(([id, name]) => (
              <a
                key={id}
                href={`/me/expenses?clubId=${id}`}
                aria-current={id === clubId ? "page" : undefined}
                className={id === clubId ? "font-semibold" : "underline"}
              >
                {name}
              </a>
            ))}
          </p>
        </nav>
      ) : null}
      {clubId && !claimable ? (
        <p className="text-sm text-muted">{t("expenses.notInPlan")}</p>
      ) : null}

      {clubId && claimable ? (
        <PurchaseForm
          // A claim filed: the form starts over; an error keeps what was typed.
          key={page.items[0]?.id ?? "none"}
          clubId={clubId}
          back={here}
          today={new Intl.DateTimeFormat("sv-SE", { timeZone: zoneOf(clubId) }).format(new Date())}
          categories={claimable.categories}
          projects={claimable.projects}
          currency={claimable.currency}
          groups={[
            ...new Map(
              myGroups.filter((g) => g.group.clubId === clubId).map((g) => [g.group.id, g.group]),
            ).values(),
          ]}
        />
      ) : null}

      {claimable ? (
        <section aria-labelledby="new-claim" className="space-y-3">
          <h2 id="new-claim" className="text-lg font-semibold">
            {t("expenses.new")}
          </h2>
          {claimable && claimable.mileageRate === null ? (
            <p className="text-sm text-muted">{t("expenses.noRate")}</p>
          ) : null}
          {claimable && claimable.mileageRate !== null && byGroup.size === 0 ? (
            <p className="text-sm text-muted" data-testid="claimable-empty">
              {t("expenses.noDrives")}
            </p>
          ) : null}
          {claimable && claimable.mileageRate !== null
            ? [...byGroup].map(([groupId, drives]) => (
                <ActionForm
                  key={groupId}
                  action="expense-claim"
                  className="space-y-2 rounded-lg border border-border p-3"
                  testId="claim-form"
                >
                  <input type="hidden" name="clubId" value={clubId ?? ""} />
                  <input type="hidden" name="groupId" value={groupId} />
                  <input type="hidden" name="back" value={here} />
                  <p className="font-medium">{groupName.get(groupId)}</p>
                  <p className="text-sm text-muted">
                    {t("expenses.rate", {
                      rate: money(locale, claimable.mileageRate! * 10, claimable.currency),
                    })}
                  </p>
                  <ul className="space-y-1">
                    {drives.map((d) => (
                      <li key={d.offerId}>
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            name="offerId"
                            value={d.offerId}
                            defaultChecked={d.distanceKm !== null}
                            disabled={d.distanceKm === null}
                          />
                          {day(d.startsAt, clubId)} · {d.activityTitle} ·{" "}
                          {t(enumKey("carpool.directions", d.direction))} ·{" "}
                          {d.distanceKm === null
                            ? t("expenses.noDistance")
                            : t("expenses.km", { km: d.distanceKm })}
                        </label>
                      </li>
                    ))}
                  </ul>
                  <ProjectField projects={claimable.projects} />
                  <button type="submit" className={buttonClass} data-testid="claim-submit">
                    {t("expenses.submit")}
                  </button>
                </ActionForm>
              ))
            : null}
        </section>
      ) : null}

      {clubId && payout && payout.kinds.length > 0 ? (
        <AccountSection
          key={payout.account?.changedAt ?? "none"}
          clubId={clubId}
          payout={payout}
          back={here}
          changed={payout.account ? day(payout.account.changedAt, clubId) : ""}
        />
      ) : null}

      <section aria-labelledby="claims" className="space-y-2">
        <h2 id="claims" className="text-lg font-semibold">
          {t("expenses.claims")}
        </h2>
        {page.items.length === 0 ? (
          <p className="text-muted">{t("expenses.none")}</p>
        ) : (
          <ul className="divide-y divide-border" data-testid="my-claims">
            {page.items.map((c) => (
              <li key={c.id} className="space-y-1 py-3" data-testid="my-claim">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium tabular-nums">
                    {money(locale, c.amountMinor, c.currency)}
                  </span>
                  <RoleBadge
                    tone={c.status === "rejected" ? "accent" : "neutral"}
                    label={
                      c.status === "paid" && c.paidOn
                        ? t("expenses.paidOn", { date: calendarDate(locale, c.paidOn) })
                        : t(enumKey("expenses.statuses", c.status))
                    }
                  />
                </p>
                <p className="text-sm text-muted">
                  {c.clubName ? `${c.clubName} · ` : ""}
                  <ClaimFor groupName={c.groupName} /> · {day(c.createdAt, c.clubId)}
                  {c.decidedBy
                    ? ` · ${t("expenses.decidedBy", { name: personLabel(c.decidedBy) })}`
                    : ""}
                </p>
                <ClaimLines claim={c} />
                <ClaimBookedOn claim={c} />
                <ClaimReceipts claim={c} back={here} />
                {c.reason ? <p className="text-sm">{c.reason}</p> : null}
              </li>
            ))}
          </ul>
        )}
        {page.nextCursor ? (
          <a href={`/me/expenses?cursor=${page.nextCursor}`} className="text-sm underline">
            {t("announcements.more")}
          </a>
        ) : null}
      </section>
    </div>
  );
}

/** "Nytt utlägg": what was bought, for which group (or the club), with its receipts. */
async function PurchaseForm({
  clubId,
  back,
  today,
  categories,
  projects,
  currency,
  groups,
}: {
  clubId: string;
  back: string;
  today: string;
  categories: ClaimableDrives["categories"];
  projects: ClaimableDrives["projects"];
  currency: string;
  groups: readonly { id: string; name: string }[];
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  if (categories.length === 0) return null;
  const line = (n: number) => (
    <fieldset key={n} className="grid gap-3 sm:grid-cols-2" data-testid="purchase-line">
      <legend className="sr-only">{t("expenses.purchase.line", { number: n + 1 })}</legend>
      <label className="space-y-1 sm:col-span-2">
        <span className="block text-sm">{t("expenses.purchase.what")}</span>
        <input
          name={`line.${n}.description`}
          required={n === 0}
          maxLength={200}
          className={inputClass}
          data-testid={`purchase-what-${n}`}
        />
      </label>
      <label className="space-y-1">
        <span className="block text-sm">{t("expenses.purchase.amount", { currency })}</span>
        <input
          name={`line.${n}.amount`}
          inputMode="decimal"
          required={n === 0}
          className={inputClass}
          data-testid={`purchase-amount-${n}`}
        />
      </label>
      <label className="space-y-1">
        <span className="block text-sm">{t("expenses.purchase.vat")}</span>
        <input name={`line.${n}.vat`} inputMode="decimal" className={inputClass} />
      </label>
      <label className="space-y-1">
        <span className="block text-sm">{t("expenses.purchase.date")}</span>
        <input
          type="date"
          name={`line.${n}.spentOn`}
          defaultValue={today}
          max={today}
          className={inputClass}
          data-testid={`purchase-date-${n}`}
        />
      </label>
      <label className="space-y-1">
        <span className="block text-sm">{t("expenses.purchase.category")}</span>
        <select
          name={`line.${n}.categoryId`}
          className={inputClass}
          data-testid={`purchase-category-${n}`}
        >
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {categoryName(c.names, locale)}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
  return (
    <section aria-labelledby="new-purchase" className="space-y-3">
      <h2 id="new-purchase" className="text-lg font-semibold">
        {t("expenses.purchase.title")}
      </h2>
      <p className="max-w-prose text-sm text-muted">{t("expenses.purchase.intro")}</p>
      <ActionForm
        action="expense-purchase"
        to="/me/expenses/purchases"
        back={back}
        multipart
        guard
        className="max-w-2xl space-y-4 rounded-lg border border-border p-3"
        testId="purchase-form"
      >
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="idempotencyKey" value={randomUUID()} />
        <label className="block space-y-1">
          <span className="block text-sm">{t("expenses.purchase.for")}</span>
          <select name="groupId" className={inputClass} data-testid="purchase-group">
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
            <option value="">{t("expenses.purchase.club")}</option>
          </select>
        </label>
        <ProjectField projects={projects} />
        {line(0)}
        <details>
          <summary className="cursor-pointer text-sm underline" data-testid="purchase-more">
            {t("expenses.purchase.more")}
          </summary>
          <div className="mt-3 space-y-4">
            {Array.from({ length: PURCHASE_ROWS - 1 }, (_, i) => line(i + 1))}
          </div>
        </details>
        <label className="block space-y-1">
          <span className="block text-sm">{t("expenses.purchase.receipts")}</span>
          <input
            type="file"
            name="receipt"
            accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf"
            multiple
            data-testid="purchase-receipt"
          />
        </label>
        <label className="block space-y-1">
          <span className="block text-sm">{t("expenses.purchase.explanation")}</span>
          <textarea
            name="explanation"
            rows={2}
            maxLength={1000}
            className={inputClass}
            data-testid="purchase-explanation"
          />
        </label>
        <button type="submit" className={buttonClass} data-testid="purchase-submit">
          {t("expenses.submit")}
        </button>
      </ActionForm>
    </section>
  );
}

/** The account the club pays to: masked, replaced as a whole (a second factor). */
async function AccountSection({
  clubId,
  payout,
  back,
  changed,
}: {
  clubId: string;
  payout: MyPayoutAccount;
  back: string;
  changed: string;
}) {
  const t = await getTranslations();
  const form = (
    <ActionForm
      action="payout-account-save"
      back={back}
      className="grid max-w-2xl gap-3 sm:grid-cols-2"
      testId="payout-account-form"
    >
      <input type="hidden" name="clubId" value={clubId} />
      <label className="space-y-1">
        <span className="block text-sm">{t("expenses.account.kind")}</span>
        <select name="kind" className={inputClass} data-testid="payout-account-kind">
          {payout.kinds.map((k) => (
            <option key={k} value={k}>
              {t(enumKey("expenses.account.kinds", k))}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className="block text-sm">{t("expenses.account.number")}</span>
        <input
          name="number"
          required
          maxLength={50}
          autoComplete="off"
          className={inputClass}
          data-testid="payout-account-number"
        />
        <span className="block text-xs text-muted">{t("expenses.account.numberHint")}</span>
      </label>
      <label className="space-y-1 sm:col-span-2">
        <span className="block text-sm">{t("expenses.account.holder")}</span>
        <input
          name="holder"
          required
          maxLength={70}
          autoComplete="off"
          className={inputClass}
          data-testid="payout-account-holder"
        />
        <span className="block text-xs text-muted">{t("expenses.account.holderHint")}</span>
      </label>
      <div className="sm:col-span-2">
        <button type="submit" className={buttonClass} data-testid="payout-account-save">
          {t("expenses.account.save")}
        </button>
      </div>
    </ActionForm>
  );
  return (
    <section aria-labelledby="payout-account" className="space-y-3" data-testid="payout-account">
      <div className="flex items-center gap-1">
        <h2 id="payout-account" className="text-lg font-semibold">
          {t("expenses.account.title")}
        </h2>
        <HelpButton topic="expenses.account" about={t("expenses.account.title")} />
      </div>
      <p className="max-w-prose text-sm text-muted">{t("expenses.account.intro")}</p>
      {payout.account ? (
        <>
          <p data-testid="payout-account-current">
            <MaskedAccount account={payout.account} /> · {payout.account.holder} ·{" "}
            <span className="text-sm text-muted">
              {t("expenses.account.changed", { date: changed })}
            </span>
          </p>
          <details>
            <summary
              className="cursor-pointer text-sm underline"
              data-testid="payout-account-change"
            >
              {t("expenses.account.change")}
            </summary>
            <div className="mt-3 space-y-3">
              {form}
              <ActionForm action="payout-account-delete" back={back}>
                <input type="hidden" name="clubId" value={clubId} />
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  data-testid="payout-account-delete"
                >
                  {t("expenses.account.remove")}
                </button>
              </ActionForm>
            </div>
          </details>
        </>
      ) : (
        form
      )}
    </section>
  );
}
