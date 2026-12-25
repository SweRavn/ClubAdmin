// SPDX-License-Identifier: AGPL-3.0-only
// A version of a budget (P3.10, ADR 0076): the tree of the club, its groups
// and other cost centres with their sums, one unit's lines to fill in
// (`?unit=`), and the whole club per account or category as the meeting
// will see it. The treasurer accepts a group's lines with one tap, proposes
// the version, records its adoption and makes the papers. An adopted
// version is only shown.
import { enumKey } from "@laganda/i18n";
import { type BudgetUnit, isUuid } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { forbidden, notFound } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { formatDay } from "../../../../../../../components/accounting.tsx";
import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import {
  AdoptionBodies,
  BudgetPapers,
  PapersForm,
} from "../../../../../../../components/budget-forms.tsx";
import {
  budgetAccess,
  BudgetRows,
  BudgetTabs,
  itemKey,
  itemLabel,
  Tree,
  VersionStatus,
  whole,
} from "../../../../../../../components/budgets.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import {
  getBudgetSettings,
  getBudgetSheet,
  getBudgetVersions,
  getClubEvents,
} from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; versionId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("budgets.title") };
}

const DAY = 86_400_000;

export default async function BudgetVersionPage({ params, searchParams }: Props) {
  const [{ clubId, versionId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const access = await budgetAccess(clubId);
  if (!access.read) forbidden();
  const asked = typeof query.unit === "string" ? query.unit : null;
  const unitId = asked === "club" || (asked && isUuid(asked)) ? asked : null;
  const sheet = await getBudgetSheet(clubId, versionId, unitId);
  const { budget, version } = sheet;
  const versions = (await getBudgetVersions(clubId, budget.id)).items;
  const detail = versions.find((v) => v.id === version.id);
  if (!detail) notFound();
  const draft = version.status === "draft";
  const editable = access.manage && draft;
  const [settings, events] = await Promise.all([
    access.manage && version.status === "proposed"
      ? getBudgetSettings(clubId)
      : Promise.resolve(null),
    access.manage && !draft
      ? getClubEvents(clubId, new Date(Date.now() - 60 * DAY).toISOString())
      : Promise.resolve(null),
  ]);
  const meetings = (events?.items ?? []).map((e) => ({
    value: `event:${e.id}`,
    label: `${formatDateTime(e.startsAt, { locale, timeZone, dateStyle: "medium" })} ${e.title}`,
  }));
  const today = formatDateTime(new Date(), { locale: "sv-SE", timeZone, dateStyle: "short" });
  const base = `/clubs/${clubId}/budget`;
  const here = `${base}/versions/${version.id}`;
  const club = sheet.units[0]!;
  const nameOf = (u: BudgetUnit) => (u.id === null ? t("budgets.clubItself") : u.name);
  const unit = unitId ? (sheet.units.find((u) => (u.id ?? "club") === unitId) ?? null) : null;
  const older = versions.filter((v) => v.id !== version.id);
  const hidden = (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="versionId" value={version.id} />
    </>
  );
  const row = (u: BudgetUnit) => {
    const sums = u.id === null ? u.own : u.total;
    const open = u === unit;
    return (
      <a
        href={`${here}?unit=${u.id ?? "club"}#unit`}
        aria-current={open ? "true" : undefined}
        className={`flex min-h-11 flex-wrap items-center gap-x-3 rounded px-2 py-1.5 hover:bg-surface ${open ? "bg-accent-soft" : ""}`}
        data-testid="budget-unit"
      >
        <span className="min-w-0 flex-1 break-words underline">{nameOf(u)}</span>
        {u.locked ? (
          <span className="rounded-full bg-surface px-2 text-xs">{t("budgets.locked")}</span>
        ) : null}
        {u.lineCount === 0 && u.total.incomeMinor === 0 && u.total.costMinor === 0 ? (
          <span className="text-sm text-muted">{t("budgets.noLines")}</span>
        ) : (
          <span className="text-sm tabular-nums">
            <span className="sr-only">{t("budgets.income")} </span>+
            {whole(sums.incomeMinor, locale)}
            {" / "}
            <span className="sr-only">{t("budgets.cost")} </span>−{whole(sums.costMinor, locale)}
          </span>
        )}
      </a>
    );
  };
  return (
    <div className="space-y-6" data-testid="budget-version-page">
      <div className="space-y-1">
        <PageHeading
          helpTopic="budgets.version"
          className="flex flex-wrap items-center gap-2 text-2xl font-semibold"
        >
          {budget.name}
        </PageHeading>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <VersionStatus version={version} />
          {formatDay(budget.startsOn, locale)} – {formatDay(budget.endsOn, locale)}
        </p>
        {detail.note ? <p className="max-w-prose whitespace-pre-line">{detail.note}</p> : null}
        {detail.adoptedByBody && detail.adoptedOn ? (
          <p className="text-sm text-muted" data-testid="budget-adoption">
            {t("budgets.adoptedBy", {
              body: t(enumKey("budgets.bodies", detail.adoptedByBody)),
              date: formatDay(detail.adoptedOn, locale),
            })}
            {detail.adoptionRecordedBy
              ? ` ${t("budgets.recordedBy", { name: personLabel(detail.adoptionRecordedBy) })}`
              : ""}
            {detail.meeting ? (
              <>
                {" "}
                <a
                  href={`/${detail.meeting.kind === "event" ? "events" : "activities"}/${detail.meeting.id}/agenda`}
                  className="underline"
                  data-testid="budget-meeting-link"
                >
                  {t(detail.decisionId ? "budgets.meetingDecision" : "budgets.meetingLink")}
                </a>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      <BudgetTabs clubId={clubId} current={null} />
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {version.status === "adopted" || version.status === "superseded" ? (
          <a
            href={`${here}/follow-up`}
            className="text-accent underline"
            data-testid="budget-follow-up"
          >
            {t("budgets.followUp")}
          </a>
        ) : null}
        {older.map((v) => (
          <a
            key={v.id}
            href={`${base}/compare?a=${v.number < version.number ? v.id : version.id}&b=${v.number < version.number ? version.id : v.id}`}
            className="text-accent underline"
          >
            {t("budgets.compare.with", { number: v.number })}
          </a>
        ))}
      </p>
      <FormError code={query.error} />
      {query.created ? <Notice>{t("budgets.createdNotice")}</Notice> : null}
      {query.saved ? <Notice>{t("budgets.saved")}</Notice> : null}
      {query.adopted ? <Notice>{t("budgets.adoptedNotice")}</Notice> : null}
      {query.requested ? <Notice>{t("budgets.papersNotice")}</Notice> : null}

      <section className="space-y-2" aria-labelledby="budget-tree">
        <h2 id="budget-tree" className="text-lg font-semibold">
          {t("budgets.units")}
        </h2>
        <p className="text-sm text-muted">
          {t(editable ? "budgets.unitsHelp" : "budgets.unitsRead")}{" "}
          {t("budgets.amountsIn", { currency: budget.currency })}
        </p>
        <div data-testid="budget-tree">
          {row(club)}
          <Tree nodes={sheet.units} render={row} className="" />
        </div>
        <p className="px-2 font-semibold tabular-nums" data-testid="budget-total">
          {t("budgets.sum", {
            income: whole(sheet.totals.incomeMinor, locale),
            cost: whole(sheet.totals.costMinor, locale),
            result: whole(sheet.totals.incomeMinor - sheet.totals.costMinor, locale),
          })}
        </p>
      </section>

      {unit ? (
        <section
          id="unit"
          className="scroll-mt-4 space-y-3 rounded-lg border border-border p-3"
          aria-labelledby="unit-title"
          data-testid="budget-unit-lines"
        >
          <h2 id="unit-title" className="text-lg font-semibold">
            {nameOf(unit)}
          </h2>
          {unit.groupId && access.manage && (draft || version.status === "proposed") ? (
            <ActionForm action="budget-group-lock" className="space-y-1">
              {hidden}
              <input type="hidden" name="groupId" value={unit.groupId} />
              <input type="hidden" name="locked" value={unit.locked ? "false" : "true"} />
              {unit.lineCount > 0 ? (
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  data-testid="budget-group-lock"
                >
                  {t(unit.locked ? "budgets.unlock" : "budgets.lock")}
                </button>
              ) : null}
              <p className="text-xs text-muted">
                {t(unit.locked ? "budgets.unlockHelp" : "budgets.lockHelp")}
              </p>
            </ActionForm>
          ) : null}
          {editable ? (
            <ActionForm
              key={unit.id ?? "club"}
              action="budget-lines"
              className="space-y-4"
              testId="budget-lines"
              guard
            >
              {hidden}
              {unit.groupId ? (
                <input type="hidden" name="groupId" value={unit.groupId} />
              ) : unit.costCentreId ? (
                <input type="hidden" name="costCentreId" value={unit.costCentreId} />
              ) : null}
              <p className="text-sm text-muted">{t("budgets.linesHelp")}</p>
              <BudgetRows
                items={sheet.items}
                lines={sheet.lines}
                startsOn={budget.startsOn}
                endsOn={budget.endsOn}
              />
              <button type="submit" className={buttonClass}>
                {t("budgets.save")}
              </button>
            </ActionForm>
          ) : sheet.lines.length === 0 ? (
            <p className="text-muted">{t("budgets.noLines")}</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {sheet.items.flatMap((item) => {
                const line = sheet.lines.find((l) => itemKey(l) === itemKey(item));
                return line ? (
                  <li key={itemKey(item)} className="flex justify-between gap-3 py-1.5">
                    <span className="min-w-0 break-words">{itemLabel(item, locale)}</span>
                    <span className="tabular-nums">
                      {item.kind === "cost" ? "−" : "+"}
                      {whole(line.amountMinor, locale)}
                    </span>
                  </li>
                ) : (
                  []
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      <section className="space-y-2" aria-labelledby="budget-whole">
        <h2 id="budget-whole" className="text-lg font-semibold">
          {t("budgets.wholeClub")}
        </h2>
        <p className="text-sm text-muted">{t("budgets.wholeClubHelp")}</p>
        <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2" data-testid="budget-whole">
          {(["income", "cost"] as const).map((kind) => (
            <div key={kind}>
              <h3 className="font-medium">{t(`budgets.${kind}`)}</h3>
              <ul className="divide-y divide-border text-sm">
                {sheet.items
                  .filter((i) => i.kind === kind && i.amountMinor !== 0)
                  .map((i) => (
                    <li key={itemKey(i)} className="flex justify-between gap-3 py-1.5">
                      <span className="min-w-0 break-words">{itemLabel(i, locale)}</span>
                      <span className="tabular-nums">{whole(i.amountMinor, locale)}</span>
                    </li>
                  ))}
                <li className="flex justify-between gap-3 py-1.5 font-medium">
                  <span>{t(`budgets.total.${kind}`)}</span>
                  <span className="tabular-nums">
                    {whole(
                      kind === "income" ? sheet.totals.incomeMinor : sheet.totals.costMinor,
                      locale,
                    )}
                  </span>
                </li>
              </ul>
            </div>
          ))}
        </div>
      </section>

      {editable ? (
        <section className="space-y-2" aria-labelledby="budget-propose">
          <h2 id="budget-propose" className="text-lg font-semibold">
            {t("budgets.propose.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("budgets.propose.help")}</p>
          <ActionForm
            action="budget-propose"
            className="max-w-lg space-y-3"
            testId="budget-propose"
          >
            {hidden}
            <label className="block space-y-1">
              <span className="text-sm font-medium">{t("budgets.propose.note")}</span>
              <textarea
                name="note"
                rows={3}
                maxLength={2000}
                defaultValue={detail.note ?? ""}
                className={inputClass}
              />
            </label>
            <button type="submit" className={buttonClass}>
              {t("budgets.propose.submit")}
            </button>
          </ActionForm>
          <details>
            <summary className="cursor-pointer py-1 text-sm text-accent underline">
              {t("budgets.delete.title")}
            </summary>
            <ActionForm action="budget-version-delete" className="mt-2 space-y-2">
              {hidden}
              <p className="text-sm">{t("budgets.delete.help")}</p>
              <button type="submit" className={secondaryButtonClass}>
                {t("budgets.delete.submit")}
              </button>
            </ActionForm>
          </details>
        </section>
      ) : null}

      {settings ? (
        <section className="space-y-2" aria-labelledby="budget-adopt">
          <h2 id="budget-adopt" className="text-lg font-semibold">
            {t("budgets.adopt.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("budgets.adopt.help")}</p>
          <ActionForm action="budget-adopt" className="max-w-lg space-y-3" testId="budget-adopt">
            {hidden}
            <AdoptionBodies chosen={settings.adoptingBody} />
            <label className="block space-y-1">
              <span className="text-sm font-medium">{t("budgets.adopt.adoptedOn")}</span>
              <input
                type="date"
                name="adoptedOn"
                required
                max={today}
                defaultValue={today}
                className={inputClass}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium">{t("budgets.adopt.meeting")}</span>
              <select name="meeting" className={inputClass}>
                <option value="">{t("budgets.adopt.noMeeting")}</option>
                {(events?.items ?? [])
                  .filter((e) => new Date(e.startsAt).getTime() <= Date.now())
                  .map((e) => (
                    <option key={e.id} value={`event:${e.id}`}>
                      {formatDateTime(e.startsAt, { locale, timeZone, dateStyle: "medium" })}{" "}
                      {e.title}
                    </option>
                  ))}
              </select>
            </label>
            <button type="submit" className={buttonClass}>
              {t("budgets.adopt.submit")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      {access.manage && version.status === "adopted" && versions[0]?.id === version.id ? (
        <section className="space-y-2" aria-labelledby="budget-revise">
          <h2 id="budget-revise" className="text-lg font-semibold">
            {t("budgets.revise.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("budgets.revise.help")}</p>
          <ActionForm action="budget-version-create">
            <input type="hidden" name="clubId" value={clubId} />
            <input type="hidden" name="budgetId" value={budget.id} />
            <button type="submit" className={secondaryButtonClass} data-testid="budget-revise">
              {t("budgets.revise.submit")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      {!draft ? (
        <section className="space-y-2" aria-labelledby="budget-papers-title">
          <h2 id="budget-papers-title" className="text-lg font-semibold">
            {t("budgets.papers.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("budgets.papers.help")}</p>
          <BudgetPapers clubId={clubId} versionId={version.id} />
          {access.manage ? (
            <details>
              <summary className="cursor-pointer py-1 text-accent underline">
                {t("budgets.papers.make")}
              </summary>
              <PapersForm clubId={clubId} versionId={version.id} meetings={meetings} />
            </details>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
