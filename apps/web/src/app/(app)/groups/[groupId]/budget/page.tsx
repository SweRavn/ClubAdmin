// SPDX-License-Identifier: AGPL-3.0-only
// A group's budget for its leaders (P3.10, ADR 0076): the follow-up of the
// adopted budget, for the group and those below it, and for its cash
// keepers the drafts where they fill in its lines (`?draft=`, `?unit=` for
// a group below) until the treasurer has accepted them.
import { isUuid } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { formatDay } from "../../../../../components/accounting.tsx";
import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import {
  BudgetRows,
  FollowUpTable,
  itemKey,
  itemLabel,
  Tree,
  VersionStatus,
  whole,
} from "../../../../../components/budgets.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupBudget, getGroupBudgetLines } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("budgets.title") };
}

export default async function GroupBudgetPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const group = await getGroup(groupId);
  if (!group.canReadBudget) forbidden();
  const view = await getGroupBudget(group.id);
  const header = (
    <div className="space-y-1">
      <p className="text-sm text-muted">
        <a href={`/groups/${group.id}`} className="underline">
          {group.name}
        </a>
      </p>
      <PageHeading helpTopic="budgets.group">
        {t("budgets.groupTitle", { group: group.name })}
      </PageHeading>
    </div>
  );
  if (!view) {
    return (
      <div className="space-y-4" data-testid="group-budget-page">
        {header}
        <p className="text-muted">{t("budgets.unavailable")}</p>
      </div>
    );
  }
  const draft = view.drafts.find((d) => d.versionId === query.draft) ?? null;
  const lines = draft ? await getGroupBudgetLines(group.id, draft.versionId) : null;
  const asked = typeof query.unit === "string" && isUuid(query.unit) ? query.unit : group.id;
  const unit = lines?.groups.find((g) => g.id === asked) ?? null;
  const own = lines?.lines.filter((l) => l.groupId === unit?.id) ?? [];
  const here = `/groups/${group.id}/budget`;
  return (
    <div className="space-y-6" data-testid="group-budget-page">
      {header}
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("budgets.saved")}</Notice> : null}
      {view.drafts.length > 0 ? (
        <section className="space-y-2" aria-labelledby="group-drafts">
          <h2 id="group-drafts" className="text-lg font-semibold">
            {t("budgets.drafts")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("budgets.draftsHelp")}</p>
          <ul>
            {view.drafts.map((d) => (
              <li key={d.versionId}>
                <a
                  href={`${here}?draft=${d.versionId}`}
                  aria-current={d === draft ? "true" : undefined}
                  className={`inline-block py-1.5 text-accent underline ${d === draft ? "font-semibold" : ""}`}
                  data-testid="group-budget-draft"
                >
                  {d.name}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {draft && lines && unit ? (
        <section
          className="space-y-3 rounded-lg border border-border p-3"
          aria-labelledby="group-lines"
          data-testid="group-budget-lines"
        >
          <h2 id="group-lines" className="text-lg font-semibold">
            {draft.name}: {unit.name}
          </h2>
          {lines.groups.length > 1 ? (
            <nav aria-label={t("budgets.groups")} className="flex flex-wrap gap-x-4 gap-y-1">
              {lines.groups.map((g) => (
                <a
                  key={g.id}
                  href={`${here}?draft=${draft.versionId}&unit=${g.id}`}
                  aria-current={g.id === unit.id ? "true" : undefined}
                  className={g.id === unit.id ? "py-1 font-semibold" : "py-1 underline"}
                >
                  {g.name}
                </a>
              ))}
            </nav>
          ) : null}
          {unit.locked ? (
            <>
              <p className="text-sm" data-testid="group-budget-locked">
                {t("budgets.lockedHelp")}
              </p>
              <ul className="divide-y divide-border text-sm">
                {own.map((line) => {
                  const item = lines.items.find((i) => itemKey(i) === itemKey(line));
                  return (
                    <li key={line.id} className="flex justify-between gap-3 py-1.5">
                      <span className="min-w-0 break-words">
                        {item ? itemLabel(item, locale) : ""}
                      </span>
                      <span className="tabular-nums">
                        {item?.kind === "cost" ? "−" : "+"}
                        {whole(line.amountMinor, locale)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <ActionForm
              key={unit.id}
              action="budget-group-lines"
              className="space-y-4"
              testId="group-lines-form"
              guard
            >
              <input type="hidden" name="groupId" value={group.id} />
              <input type="hidden" name="unitId" value={unit.id} />
              <input type="hidden" name="versionId" value={draft.versionId} />
              <p className="text-sm text-muted">{t("budgets.linesHelp")}</p>
              <BudgetRows
                items={lines.items}
                lines={own}
                startsOn={draft.startsOn}
                endsOn={draft.endsOn}
              />
              <button type="submit" className={buttonClass}>
                {t("budgets.save")}
              </button>
            </ActionForm>
          )}
        </section>
      ) : null}
      <section className="space-y-3" aria-labelledby="group-follow-up">
        <h2 id="group-follow-up" className="text-lg font-semibold">
          {t("budgets.followUp")}
          {view.followUp ? `: ${view.followUp.name}` : ""}
        </h2>
        {view.followUp ? (
          <>
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <VersionStatus version={view.followUp.version} />
              {formatDay(view.followUp.startsOn, locale)} –{" "}
              {formatDay(view.followUp.endsOn, locale)}
            </p>
            <FollowUpTable view={view.followUp} />
            {view.followUp.nodes.length > 0 ? (
              <Tree
                nodes={view.followUp.nodes}
                className=""
                render={(n) => (
                  <p className="px-2 py-1.5">
                    {n.name}
                    <span className="block text-sm text-muted tabular-nums">
                      {t("budgets.nodeFigures", {
                        income: whole(n.income.outcomeMinor, locale),
                        incomeBudget: whole(n.income.budgetMinor, locale),
                        cost: whole(n.cost.outcomeMinor, locale),
                        costBudget: whole(n.cost.budgetMinor, locale),
                      })}
                    </span>
                  </p>
                )}
              />
            ) : null}
          </>
        ) : (
          <p className="text-muted" data-testid="group-budget-none">
            {t("budgets.noneAdopted")}
          </p>
        )}
      </section>
    </div>
  );
}
