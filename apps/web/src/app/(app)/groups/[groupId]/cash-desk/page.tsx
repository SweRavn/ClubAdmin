// SPDX-License-Identifier: AGPL-3.0-only
// A group's team cash desk (P3.8): the balance, money held for the desk in
// the club's account, the period's income and costs per category, the
// ledger (L-1, L-2, …) with filters, receipts and the voucher of each entry,
// and the open contributions. Keepers (group.cash_desk.manage) record a
// deposit or a cost with receipt files (JPEG, PNG or PDF) or an
// explanation, add a receipt later, reverse their own entry on the day and
// ask for a contribution; the group's other leaders and the club's readers
// see the same, read only. The treasurer (club.cash_desks.manage) also
// changes where the money is, shares the families' summary (one tap),
// reconciles and closes the desk. Entries never carry names.
import { randomUUID } from "node:crypto";

import { enumKey } from "@laganda/i18n";
import {
  CASH_DESK_ENTRY_KINDS,
  type CashDeskEntry,
  cashDeskEntryLabel,
  isUuid,
} from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import {
  activeCategories,
  amount,
  amountInput,
  calendarDate,
  cashDeskAccess,
  categoryName,
  ReceiptState,
} from "../../../../../components/cash-desks.tsx";
import { ProjectField } from "../../../../../components/expenses.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  currentPath,
  getCashDeskEntries,
  getCashDeskReconciliations,
  getGroup,
  getGroupCashDesk,
  requireSession,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("cashDesks.groupTitle") };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");
const dateOrNull = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

const NOTICES = ["created", "saved", "uploaded", "reversal", "closed"] as const;

export default async function GroupCashDeskPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const group = await getGroup(groupId);
  const from = dateOrNull(one(query.from));
  const to = dateOrNull(one(query.to));
  const [view, access, session, path] = await Promise.all([
    getGroupCashDesk(group.clubId, group.id, from, to),
    cashDeskAccess(group.clubId),
    requireSession(),
    currentPath(),
  ]);
  const header = (
    <p className="text-sm text-muted">
      <a href={`/groups/${group.id}`} className="underline">
        {group.name}
      </a>
      {group.canReadBudget ? (
        <>
          {" · "}
          <a
            href={`/groups/${group.id}/budget`}
            className="underline"
            data-testid="cash-desk-budget-link"
          >
            {t("budgets.title")}
          </a>
        </>
      ) : null}
    </p>
  );
  if (!view) {
    return (
      <div className="space-y-4" data-testid="group-cash-desk">
        {header}
        <PageHeading helpTopic="cash-desks.group">{t("cashDesks.groupTitle")}</PageHeading>
        <p className="text-muted" data-testid="group-cash-desk-none">
          {t("cashDesks.noDesk")}
          {access.manage ? (
            <>
              {" "}
              <a href={`/clubs/${group.clubId}/cash-desks`} className="text-accent underline">
                {t("cashDesks.create.title")}
              </a>
            </>
          ) : null}
        </p>
      </div>
    );
  }
  const { desk } = view;
  const clubId = group.clubId;
  const open = desk.status === "active";
  const keeper = view.canManage && open;
  const treasurer = access.manage && open;
  // The ledger's filters (as in the URL; "show more" keeps them).
  const kind = CASH_DESK_ENTRY_KINDS.find((k) => k === one(query.kind)) ?? null;
  const categoryId = isUuid(one(query.category)) ? one(query.category) : null;
  const missing = one(query.missing) === "true";
  const cursor = isUuid(one(query.cursor)) ? one(query.cursor) : null;
  // Only one entry, from its voucher (P3.9).
  const entryId = isUuid(one(query.entry)) ? one(query.entry) : null;
  const entriesQuery = new URLSearchParams({ limit: "50" });
  if (from) entriesQuery.set("from", from);
  if (to) entriesQuery.set("to", to);
  if (kind) entriesQuery.set("kind", kind);
  if (categoryId) entriesQuery.set("categoryId", categoryId);
  if (missing) entriesQuery.set("missingReceipt", "true");
  if (entryId) entriesQuery.set("entryId", entryId);
  if (cursor) entriesQuery.set("cursor", cursor);
  const [entries, reconciliations] = await Promise.all([
    getCashDeskEntries(clubId, desk.id, entriesQuery.toString()).then(
      (page) => page ?? { items: [], nextCursor: null },
    ),
    access.read ? getCashDeskReconciliations(clubId, desk.id) : Promise.resolve(null),
  ]);
  const back = new URL(path, "https://internal.invalid");
  for (const key of ["error", "invalid", "fields", ...NOTICES]) back.searchParams.delete(key);
  const backPath = `${back.pathname}${back.search}`;
  const m = (minor: number) => amount(locale, minor, desk.currency);
  const categories = new Map(view.categories.map((c) => [c.id, c]));
  const income = view.totals.filter((x) => x.kind === "income");
  const costs = view.totals.filter((x) => x.kind === "cost");
  const today = formatDateTime(new Date(), { locale: "sv-SE", timeZone, dateStyle: "short" });
  const base = `/groups/${group.id}/cash-desk`;
  const filterHref = (change: Record<string, string | null>) => {
    const next = new URLSearchParams();
    const values: Record<string, string | null> = {
      from,
      to,
      kind,
      category: categoryId,
      missing: missing ? "true" : null,
      ...change,
    };
    for (const [k, v] of Object.entries(values)) if (v) next.set(k, v);
    const q = next.toString();
    return q ? `${base}?${q}` : base;
  };

  return (
    <div className="space-y-6" data-testid="group-cash-desk" data-desk-id={desk.id}>
      {header}
      <div>
        <PageHeading helpTopic="cash-desks.group">{t("cashDesks.groupTitle")}</PageHeading>
        <p className="text-sm text-muted">
          {t(enumKey("cashDesks.holdings", desk.holding))}
          {desk.assetAccountNumber
            ? ` · ${t("cashDesks.categories.account", { account: desk.assetAccountNumber })}`
            : ""}
          {open ? "" : ` · ${t("cashDesks.closedDesk")}`}
        </p>
      </div>
      <FormError code={query.error} />
      {NOTICES.map((n) =>
        one(query[n]) ? <Notice key={n}>{t(`cashDesks.notices.${n}`)}</Notice> : null,
      )}

      <section className="flex flex-wrap gap-4" aria-label={t("cashDesks.balance")}>
        <div className="rounded-lg border border-border p-4">
          <p className="text-sm text-muted">{t("cashDesks.balance")}</p>
          <p className="text-2xl font-semibold" data-testid="cash-desk-balance">
            {m(desk.balanceMinor)}
          </p>
        </div>
        {desk.heldMinor !== 0 ? (
          <div className="rounded-lg border border-border p-4">
            <p className="text-sm text-muted">{t("cashDesks.held")}</p>
            <p className="text-lg" data-testid="cash-desk-held">
              {m(desk.heldMinor)}
            </p>
            <p className="max-w-xs text-xs text-muted">{t("cashDesks.heldHelp")}</p>
          </div>
        ) : null}
        {view.lastReconciliation ? (
          <div className="rounded-lg border border-border p-4 text-sm">
            <p className="text-muted">{t("cashDesks.reconciled")}</p>
            <p data-testid="cash-desk-reconciled">
              {t("cashDesks.reconciledThrough", {
                date: calendarDate(locale, view.lastReconciliation.throughDate),
                difference: m(view.lastReconciliation.differenceMinor),
              })}
            </p>
          </div>
        ) : null}
      </section>

      <section className="space-y-2" aria-labelledby="cash-desk-period">
        <h2 id="cash-desk-period" className="text-lg font-semibold">
          {t("cashDesks.periodTitle", {
            from: calendarDate(locale, view.period.from),
            to: calendarDate(locale, view.period.to),
          })}
        </h2>
        <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
          <label className="space-y-1">
            <span className="block">{t("cashDesks.from")}</span>
            <input type="date" name="from" defaultValue={view.period.from} className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="block">{t("cashDesks.to")}</span>
            <input type="date" name="to" defaultValue={view.period.to} className={inputClass} />
          </label>
          <button type="submit" className={secondaryButtonClass}>
            {t("cashDesks.showPeriod")}
          </button>
        </form>
        <div className="grid gap-4 sm:grid-cols-2 text-sm" data-testid="cash-desk-totals">
          {(
            [
              ["income", income],
              ["costs", costs],
            ] as const
          ).map(([key, list]) => (
            <div key={key}>
              <h3 className="font-medium">{t(`cashDesks.${key}`)}</h3>
              {list.length === 0 ? (
                <p className="text-muted">{t("cashDesks.none")}</p>
              ) : (
                <ul>
                  {list.map((x) => (
                    <li key={x.categoryId ?? "none"} className="flex justify-between gap-3">
                      <span>{categoryName(x.names, locale)}</span>
                      <span>{m(x.totalMinor)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>

      {keeper ? (
        <section className="space-y-3" aria-labelledby="cash-desk-record">
          <h2 id="cash-desk-record" className="text-lg font-semibold">
            {t("cashDesks.record.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("cashDesks.record.intro")}</p>
          <form
            method="post"
            action={`/clubs/${clubId}/cash-desks/${desk.id}/entries`}
            encType="multipart/form-data"
            className="grid max-w-2xl gap-3 sm:grid-cols-2"
            data-testid="cash-entry-form"
          >
            <input type="hidden" name="csrf" value={session.record.csrf} />
            <input type="hidden" name="back" value={backPath} />
            <input type="hidden" name="idempotencyKey" value={randomUUID()} />
            <fieldset className="flex gap-4 sm:col-span-2">
              <legend className="sr-only">{t("cashDesks.record.kind")}</legend>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="kind"
                  value="cost"
                  defaultChecked
                  data-testid="entry-kind-cost"
                />
                {t("cashDesks.record.cost")}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="kind" value="deposit" data-testid="entry-kind-deposit" />
                {t("cashDesks.record.deposit")}
              </label>
            </fieldset>
            <label className="space-y-1">
              <span className="block text-sm">{t("cashDesks.amount")}</span>
              <input
                name="amount"
                inputMode="decimal"
                required
                className={inputClass}
                data-testid="entry-amount"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("cashDesks.date")}</span>
              <input
                type="date"
                name="date"
                defaultValue={today}
                required
                className={inputClass}
                data-testid="entry-date"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-sm">{t("cashDesks.category")}</span>
              <select
                name="categoryId"
                required
                className={inputClass}
                data-testid="entry-category"
              >
                <optgroup label={t("cashDesks.record.costCategories")}>
                  {activeCategories(view.categories, "cost").map((c) => (
                    <option key={c.id} value={c.id} data-pack-key={c.packKey ?? undefined}>
                      {categoryName(c.names, locale)}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={t("cashDesks.record.incomeCategories")}>
                  {activeCategories(view.categories, "income").map((c) => (
                    <option key={c.id} value={c.id} data-pack-key={c.packKey ?? undefined}>
                      {categoryName(c.names, locale)}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-sm">{t("cashDesks.text")}</span>
              <input
                name="text"
                required
                maxLength={200}
                className={inputClass}
                data-testid="entry-text"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-sm">{t("cashDesks.record.payee")}</span>
              <input name="payee" maxLength={100} className={inputClass} />
              <span className="block text-xs text-muted">{t("cashDesks.record.payeeHelp")}</span>
            </label>
            {view.projects.length > 0 ? (
              <div className="sm:col-span-2">
                <ProjectField projects={view.projects} />
              </div>
            ) : null}
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-sm">{t("cashDesks.record.receipt")}</span>
              <input
                type="file"
                name="receipt"
                accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf"
                multiple
                data-testid="entry-receipt"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-sm">{t("cashDesks.record.explanation")}</span>
              <textarea
                name="explanation"
                rows={2}
                maxLength={1000}
                className={inputClass}
                data-testid="entry-explanation"
              />
              <span className="block text-xs text-muted">
                {t("cashDesks.record.explanationHelp")}
              </span>
            </label>
            <div className="sm:col-span-2">
              <button type="submit" className={buttonClass} data-testid="entry-submit">
                {t("cashDesks.record.submit")}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="space-y-2" aria-labelledby="cash-desk-contributions">
        <h2 id="cash-desk-contributions" className="text-lg font-semibold">
          {t("cashDesks.contributions.title")}
        </h2>
        {view.openContributions.length === 0 ? (
          <p className="text-sm text-muted">{t("cashDesks.contributions.none")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {view.openContributions.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap justify-between gap-3 p-3"
                data-testid="cash-contribution"
              >
                <a
                  href={`${base}/contributions/${c.id}`}
                  className="font-medium text-accent underline"
                >
                  {c.title}
                </a>
                <span>
                  {amount(locale, c.amountMinor, c.currency)} ·{" "}
                  {t("cashDesks.contributions.counts", { paid: c.paid, open: c.open })} ·{" "}
                  {t("cashDesks.contributions.due", { date: calendarDate(locale, c.dueDate) })}
                </span>
              </li>
            ))}
          </ul>
        )}
        {keeper ? (
          <a
            href={`${base}/contributions/new`}
            className={secondaryButtonClass}
            data-testid="cash-contribution-new"
          >
            {t("cashDesks.contributions.ask")}
          </a>
        ) : null}
      </section>

      <section className="space-y-2" aria-labelledby="cash-desk-entries">
        <h2 id="cash-desk-entries" className="text-lg font-semibold">
          {t("cashDesks.entries")}
        </h2>
        <form
          method="get"
          className="flex flex-wrap items-end gap-3 text-sm"
          data-testid="cash-entry-filters"
        >
          {from ? <input type="hidden" name="from" value={from} /> : null}
          {to ? <input type="hidden" name="to" value={to} /> : null}
          <label className="space-y-1">
            <span className="block">{t("cashDesks.kind")}</span>
            <select name="kind" defaultValue={kind ?? ""} className={inputClass}>
              <option value="">{t("cashDesks.all")}</option>
              {CASH_DESK_ENTRY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(enumKey("cashDesks.kinds", k))}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block">{t("cashDesks.category")}</span>
            <select name="category" defaultValue={categoryId ?? ""} className={inputClass}>
              <option value="">{t("cashDesks.all")}</option>
              {view.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {categoryName(c.names, locale)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="missing" value="true" defaultChecked={missing} />
            {t("cashDesks.onlyMissing")}
          </label>
          <button type="submit" className={secondaryButtonClass}>
            {t("cashDesks.filter")}
          </button>
          {kind || categoryId || missing || entryId ? (
            <a
              href={filterHref({ kind: null, category: null, missing: null })}
              className="underline"
            >
              {t("cashDesks.clearFilter")}
            </a>
          ) : null}
        </form>
        {entries.items.length === 0 ? (
          <p className="text-sm text-muted" data-testid="cash-entries-empty">
            {t("cashDesks.noEntries")}
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {entries.items.map((e) => (
              <EntryRow
                key={e.id}
                entry={e}
                clubId={clubId}
                backPath={backPath}
                csrf={session.record.csrf}
                category={e.categoryId ? (categories.get(e.categoryId)?.names ?? null) : null}
                locale={locale}
                keeper={keeper}
                treasurer={treasurer}
                accounting={access.read}
                today={today}
                timeZone={timeZone}
              />
            ))}
          </ul>
        )}
        {entries.nextCursor ? (
          <a
            href={filterHref({ cursor: entries.nextCursor })}
            className="text-sm text-accent underline"
          >
            {t("cashDesks.more")}
          </a>
        ) : null}
      </section>

      {access.manage ? (
        <section className="space-y-4" aria-labelledby="cash-desk-treasurer">
          <h2 id="cash-desk-treasurer" className="text-lg font-semibold">
            {t("cashDesks.treasurer.title")}
          </h2>
          {open ? (
            <>
              <ActionForm action="cash-desk-share" testId="cash-desk-share">
                <input type="hidden" name="clubId" value={clubId} />
                <input type="hidden" name="deskId" value={desk.id} />
                <input
                  type="hidden"
                  name="sharesSummary"
                  value={desk.sharesSummary ? "false" : "true"}
                />
                <p className="flex flex-wrap items-center gap-3 text-sm">
                  <span>
                    {desk.sharesSummary ? t("cashDesks.shared") : t("cashDesks.notShared")}
                  </span>
                  <button type="submit" className={secondaryButtonClass}>
                    {desk.sharesSummary ? t("cashDesks.stopSharing") : t("cashDesks.startSharing")}
                  </button>
                </p>
              </ActionForm>
              <ActionForm action="cash-desk-update" className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="clubId" value={clubId} />
                <input type="hidden" name="deskId" value={desk.id} />
                <label className="space-y-1">
                  <span className="block text-sm">{t("cashDesks.holding")}</span>
                  <select name="holding" defaultValue={desk.holding} className={inputClass}>
                    {(["club_account", "own_account", "cash"] as const).map((h) => (
                      <option key={h} value={h}>
                        {t(enumKey("cashDesks.holdings", h))}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="block text-sm">{t("cashDesks.account")}</span>
                  <input
                    name="assetAccountNumber"
                    inputMode="numeric"
                    maxLength={10}
                    defaultValue={desk.assetAccountNumber ?? ""}
                    className={inputClass}
                  />
                </label>
                <button type="submit" className={secondaryButtonClass}>
                  {t("cashDesks.save")}
                </button>
              </ActionForm>
              <div className="space-y-2">
                <h3 className="font-medium">{t("cashDesks.reconcile.title")}</h3>
                <p className="max-w-prose text-sm text-muted">{t("cashDesks.reconcile.intro")}</p>
                <ActionForm
                  action="cash-desk-reconcile"
                  className="grid max-w-xl gap-3 sm:grid-cols-2"
                  testId="cash-desk-reconcile-form"
                >
                  <input type="hidden" name="clubId" value={clubId} />
                  <input type="hidden" name="deskId" value={desk.id} />
                  <label className="space-y-1">
                    <span className="block text-sm">{t("cashDesks.reconcile.through")}</span>
                    <input
                      type="date"
                      name="throughDate"
                      defaultValue={today}
                      required
                      className={inputClass}
                      data-testid="reconcile-date"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-sm">{t("cashDesks.reconcile.statement")}</span>
                    <input
                      name="statement"
                      inputMode="decimal"
                      required
                      defaultValue={amountInput(desk.balanceMinor)}
                      className={inputClass}
                      data-testid="reconcile-statement"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="block text-sm">{t("cashDesks.reconcile.note")}</span>
                    <input name="note" maxLength={1000} className={inputClass} />
                  </label>
                  <div className="sm:col-span-2">
                    <button type="submit" className={buttonClass} data-testid="reconcile-submit">
                      {t("cashDesks.reconcile.submit")}
                    </button>
                  </div>
                </ActionForm>
              </div>
            </>
          ) : null}
          {reconciliations && reconciliations.items.length > 0 ? (
            <ul
              className="divide-y divide-border rounded-lg border border-border text-sm"
              data-testid="cash-desk-reconciliations"
            >
              {reconciliations.items.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-wrap justify-between gap-3 p-3"
                  data-testid="cash-desk-reconciliation"
                >
                  <span>
                    {t("cashDesks.reconcile.row", {
                      date: calendarDate(locale, r.throughDate),
                      statement: m(r.statementMinor),
                      balance: m(r.deskBalanceMinor),
                      difference: m(r.differenceMinor),
                    })}
                    {r.note ? ` · ${r.note}` : ""}
                  </span>
                  {r.by ? (
                    <PersonName person={r.by} protectedLabel={t("protected.tooltip")} />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {open ? (
            <ActionForm action="cash-desk-close" testId="cash-desk-close">
              <input type="hidden" name="clubId" value={clubId} />
              <input type="hidden" name="deskId" value={desk.id} />
              <p className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-muted">{t("cashDesks.closeHelp")}</span>
                <button type="submit" className={secondaryButtonClass}>
                  {t("cashDesks.close")}
                </button>
              </p>
            </ActionForm>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

async function EntryRow({
  entry: e,
  clubId,
  backPath,
  csrf,
  category,
  locale,
  keeper,
  treasurer,
  accounting,
  today,
  timeZone,
}: {
  entry: CashDeskEntry;
  clubId: string;
  backPath: string;
  csrf: string;
  category: { sv: string; en: string; nb: string } | null;
  locale: string;
  keeper: boolean;
  treasurer: boolean;
  accounting: boolean;
  today: string;
  timeZone: string;
}) {
  const t = await getTranslations();
  const recordedToday =
    formatDateTime(e.createdAt, { locale: "sv-SE", timeZone, dateStyle: "short" }) === today;
  const reversible =
    ["deposit", "cost", "opening"].includes(e.kind) &&
    e.reversedByEntryId === null &&
    (treasurer || (keeper && recordedToday));
  const receiptLater = keeper && (e.kind === "deposit" || e.kind === "cost");
  return (
    <li
      className="space-y-1 p-3"
      data-testid="cash-entry"
      data-entry-id={e.id}
      data-kind={e.kind}
      data-receipt={e.receiptStatus}
    >
      <p className="flex flex-wrap items-baseline justify-between gap-3">
        <span>
          <span className="font-mono text-xs text-muted">{cashDeskEntryLabel(e.number)}</span>{" "}
          {calendarDate(locale, e.date)} · <span className="font-medium">{e.text}</span>
          {e.payee ? ` · ${e.payee}` : ""}
        </span>
        <span
          className={e.amountMinor < 0 ? "font-medium" : "font-medium text-accent"}
          data-testid="cash-entry-amount"
        >
          {amount(locale, e.amountMinor, e.currency)}
        </span>
      </p>
      <p className="flex flex-wrap gap-x-3 text-muted">
        <span>{t(enumKey("cashDesks.kinds", e.kind))}</span>
        {category ? <span>{categoryName(category, locale)}</span> : null}
        {e.project ? (
          <span data-testid="cash-entry-project">
            {t("expenses.project.is", { name: e.project.name })}
          </span>
        ) : null}
        <ReceiptState entry={e} clubId={clubId} back={backPath} />
        {e.person ? (
          <span>
            {t("cashDesks.forPerson")}{" "}
            <PersonName person={e.person} protectedLabel={t("protected.tooltip")} />
          </span>
        ) : null}
        {e.voucherId && accounting ? (
          <a
            href={`/clubs/${clubId}/accounting/vouchers/${e.voucherId}`}
            className="text-accent underline"
            data-testid="cash-entry-voucher"
          >
            {t("cashDesks.voucher")}
          </a>
        ) : null}
        {e.reversedByEntryId ? <span>{t("cashDesks.reversed")}</span> : null}
        {e.reversalReason ? (
          <span>{t("cashDesks.reversalReason", { reason: e.reversalReason })}</span>
        ) : null}
      </p>
      {e.explanation ? <p className="text-muted">{e.explanation}</p> : null}
      {receiptLater || reversible ? (
        <div className="flex flex-wrap gap-4">
          {receiptLater && e.receiptStatus !== "attached" ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-accent underline">
                {t("cashDesks.addReceipt")}
              </summary>
              <form
                method="post"
                action={`/clubs/${clubId}/cash-desks/${e.deskId}/entries`}
                encType="multipart/form-data"
                className="mt-2 flex flex-wrap items-end gap-2"
              >
                <input type="hidden" name="csrf" value={csrf} />
                <input type="hidden" name="back" value={backPath} />
                <input type="hidden" name="entryId" value={e.id} />
                <input
                  type="file"
                  name="receipt"
                  required
                  accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf"
                />
                <button type="submit" className={secondaryButtonClass}>
                  {t("cashDesks.upload")}
                </button>
              </form>
              {e.receiptStatus === "missing" ? (
                <ActionForm
                  action="cash-desk-explain"
                  className="mt-2 flex flex-wrap items-end gap-2"
                >
                  <input type="hidden" name="clubId" value={clubId} />
                  <input type="hidden" name="deskId" value={e.deskId} />
                  <input type="hidden" name="entryId" value={e.id} />
                  <label className="space-y-1">
                    <span className="block">{t("cashDesks.record.explanation")}</span>
                    <input name="explanation" required maxLength={1000} className={inputClass} />
                  </label>
                  <button type="submit" className={secondaryButtonClass}>
                    {t("cashDesks.save")}
                  </button>
                </ActionForm>
              ) : null}
            </details>
          ) : null}
          {reversible ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-accent underline">
                {t("cashDesks.reverse")}
              </summary>
              <ActionForm
                action="cash-desk-reverse"
                className="mt-2 flex flex-wrap items-end gap-2"
              >
                <input type="hidden" name="clubId" value={clubId} />
                <input type="hidden" name="deskId" value={e.deskId} />
                <input type="hidden" name="entryId" value={e.id} />
                <label className="space-y-1">
                  <span className="block">{t("cashDesks.reverseReason")}</span>
                  <input name="reason" required maxLength={200} className={inputClass} />
                </label>
                <button type="submit" className={secondaryButtonClass}>
                  {t("cashDesks.reverse")}
                </button>
              </ActionForm>
            </details>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
