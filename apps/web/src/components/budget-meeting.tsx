// SPDX-License-Identifier: AGPL-3.0-only
// The budget on a meeting's agenda (P3.10, ADR 0076), for those who read or
// keep the club's budgets: the version up for adoption with a link, its
// papers for this meeting and, for whoever keeps the budgets, "Fastställ
// budget": the decision is written on the budget's item and the version is
// adopted, together. Whoever may not edit the agenda picks the decision
// that is written there. Shown when the agenda has an item for the budget.
import type { Agenda, Budget } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { getBudgets, getBudgetSettings, getMyClubs } from "../server/data.ts";
import { formatDay } from "./accounting.tsx";
import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";
import { AdoptionBodies, BudgetPapers, PapersForm } from "./budget-forms.tsx";
import { VersionStatus } from "./budgets.tsx";
import { Notice } from "./form-error.tsx";

/** The budget a meeting is about: a proposed version, else a draft, else the latest. */
function current(budgets: readonly Budget[]) {
  const versions = budgets.flatMap((budget) =>
    budget.versions.map((version) => ({ budget, version })),
  );
  return (
    versions.find((x) => x.version.status === "proposed") ??
    versions.find((x) => x.version.status === "draft") ??
    versions.find((x) => x.version.status === "adopted") ??
    null
  );
}

export async function MeetingBudget({
  agenda,
  clubId,
  startsAt,
  query,
}: {
  agenda: Agenda;
  clubId: string;
  startsAt: string;
  query: Record<string, string | string[] | undefined>;
}) {
  const item = agenda.items.find((i) => i.key === "budget");
  if (!item) return null;
  const mine = await getMyClubs();
  const permissions = (mine.clubs.find((c) => c.club.id === clubId)?.permissions ??
    []) as readonly string[];
  const manage = permissions.includes("club.budget.manage");
  if (!manage && !permissions.includes("club.budget.read")) return null;
  const [t, locale, timeZone, page] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getBudgets(clubId, null),
  ]);
  const found = page ? current(page.items) : null;
  if (!found) return null;
  const { budget, version } = found;
  const settings = manage && version.status === "proposed" ? await getBudgetSettings(clubId) : null;
  const meeting = `${agenda.meeting.kind}:${agenda.meeting.id}`;
  const held = formatDateTime(startsAt, {
    locale: "sv-SE",
    timeZone,
    dateStyle: "short",
  });
  // The decision already on the item, unless this meeting adopted another version with it.
  const taken = (page?.items ?? []).some((b) => b.versions.some((v) => v.adoptedOn === held));
  const written = taken ? undefined : item.decisions[0]?.text;
  const today = formatDateTime(new Date(), { locale: "sv-SE", timeZone, dateStyle: "short" });
  const hidden = (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="versionId" value={version.id} />
      <input type="hidden" name="meeting" value={meeting} />
    </>
  );
  return (
    <section
      aria-labelledby="meeting-budget"
      className="space-y-3 rounded-md border border-border p-3"
      data-testid="meeting-budget"
    >
      <h2 id="meeting-budget" className="flex flex-wrap items-center gap-2 font-semibold">
        <a href={`/clubs/${clubId}/budget/versions/${version.id}`} className="underline">
          {budget.name}
        </a>
        <VersionStatus version={version} />
      </h2>
      {query.adopted ? <Notice>{t("budgets.adoptedNotice")}</Notice> : null}
      {query.requested ? <Notice>{t("budgets.papersNotice")}</Notice> : null}
      {version.status === "draft" ? (
        <p className="text-sm text-muted">{t("budgets.meeting.notProposed")}</p>
      ) : null}
      <BudgetPapers clubId={clubId} versionId={version.id} meetingId={agenda.meeting.id} />
      {manage && version.status !== "draft" ? (
        <details>
          <summary className="cursor-pointer text-accent underline">
            {t("budgets.papers.make")}
          </summary>
          <PapersForm clubId={clubId} versionId={version.id} meeting={meeting} />
        </details>
      ) : null}
      {settings ? (
        held > today ? (
          <p className="text-sm text-muted">
            {t("budgets.meeting.notYet", { date: formatDay(held, locale) })}
          </p>
        ) : (
          <ActionForm action="budget-adopt" className="max-w-lg space-y-3" testId="meeting-adopt">
            {hidden}
            <h3 className="font-semibold">{t("budgets.adopt.title")}</h3>
            <p className="text-sm text-muted">{t("budgets.meeting.adoptHelp")}</p>
            <AdoptionBodies chosen={settings.adoptingBody} />
            <input type="hidden" name="adoptedOn" value={held} />
            {agenda.canEdit ? (
              <>
                <input type="hidden" name="agendaItemId" value={item.id} />
                <label className="block space-y-1">
                  <span className="text-sm font-medium">{t("budgets.meeting.decision")}</span>
                  <textarea
                    name="decisionText"
                    rows={2}
                    required
                    maxLength={5000}
                    defaultValue={
                      written ?? t("budgets.meeting.decisionText", { name: budget.name })
                    }
                    className={inputClass}
                  />
                </label>
              </>
            ) : (
              <label className="block space-y-1">
                <span className="text-sm font-medium">{t("budgets.meeting.decision")}</span>
                <select name="decisionId" className={inputClass}>
                  {item.decisions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.text}
                    </option>
                  ))}
                  <option value="">{t("budgets.meeting.noDecision")}</option>
                </select>
              </label>
            )}
            <button type="submit" className={buttonClass}>
              {t("budgets.adopt.submit")}
            </button>
          </ActionForm>
        )
      ) : null}
    </section>
  );
}
