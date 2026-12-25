// SPDX-License-Identifier: AGPL-3.0-only
// The rules at hand (P3.24, ADR 0073 decision 7): the card of the form the
// group plays, or of another. Everyone who sees the group reads; the
// coaches choose the team's forms, and club managers add the club's words.
import { localDate, offeredOn, successorOf } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { RuleCardView, RuleForms, wantedForm } from "../../../../../components/match-rules.tsx";
import { matchFormatName, referenceOf } from "../../../../../components/matches.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  getGroup,
  getMatchFormats,
  getRuleNote,
  getTeamForms,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matchRules.title") };
}

export default async function GroupRulesPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const [group, team] = await Promise.all([getGroup(groupId), getTeamForms(groupId)]);
  if (!team) notFound();
  // To choose from: the coaches, who read the club's formats.
  const formats = team.canManage ? ((await getMatchFormats(group.clubId, false))?.items ?? []) : [];
  const mine = team.items.map((i) => i.format);
  const base = `/groups/${groupId}/rules`;
  const form = wantedForm(query.format, mine) ?? mine[0] ?? null;
  const note = form ? await getRuleNote(group.clubId, form.id ?? form.key ?? "") : null;
  const search = typeof query.q === "string" ? query.q.slice(0, 60) : "";
  // A form's dates are its federation's: all shipped ones are Swedish.
  const today = localDate(new Date(), "Europe/Stockholm");
  const references = mine.map(referenceOf);
  const others = formats
    .map((f) => f.format)
    .filter((f) => !references.includes(referenceOf(f)) && offeredOn(f, today));

  const change = (list: string[], label: string, testId: string) => (
    <ActionForm action="group-match-formats">
      <input type="hidden" name="groupId" value={groupId} />
      <input type="hidden" name="formats" value={list.join(" ")} />
      <button type="submit" className="text-sm text-accent underline" data-testid={testId}>
        {label}
      </button>
    </ActionForm>
  );
  return (
    <div className="space-y-6" data-testid="group-rules">
      <PageHeading helpTopic="matches.rules">{t("matchRules.title")}</PageHeading>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("matchRules.savedForms")}</Notice> : null}
      {mine
        .filter((f) => !offeredOn(f, today))
        .map((f) => {
          const next = successorOf(formats, f, today);
          const name = matchFormatName(t, f);
          return (
            <Notice key={referenceOf(f)}>
              {next
                ? t("matchRules.replaced", { form: name, next: matchFormatName(t, next.format) })
                : t("matchRules.ended", { form: name })}
            </Notice>
          );
        })}
      {mine.length > 0 || team.canManage ? (
        <section className="space-y-2" data-testid="team-forms">
          <h2 className="text-lg font-semibold">{t("matchRules.teamForms")}</h2>
          {mine.length === 0 ? <p className="text-muted">{t("matchRules.noForms")}</p> : null}
          <ol className="space-y-1">
            {mine.map((f, index) => {
              const reference = referenceOf(f);
              const name = matchFormatName(t, f);
              const rest = references.filter((r) => r !== reference);
              return (
                <li
                  key={reference}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
                  data-testid="team-form"
                >
                  <a
                    className="font-medium text-accent underline"
                    href={`${base}?format=${encodeURIComponent(reference)}`}
                    aria-current={form && referenceOf(form) === reference ? "page" : undefined}
                  >
                    {name}
                  </a>
                  {team.canManage ? (
                    <>
                      {index === 0 ? (
                        <span className="text-sm text-muted">{t("matchRules.suggested")}</span>
                      ) : (
                        change(
                          [reference, ...rest],
                          t("matchRules.firstForm", { form: name }),
                          "team-form-first",
                        )
                      )}
                      {change(rest, t("matchRules.removeForm", { form: name }), "team-form-remove")}
                    </>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {team.canManage && others.length > 0 ? (
            <details>
              <summary className="cursor-pointer text-accent underline" data-testid="team-form-new">
                {t("matchRules.addForm")}
              </summary>
              <p className="mt-1 text-sm text-muted">{t("matchRules.teamFormsHelp")}</p>
              <ActionForm action="group-match-formats-add" className="mt-2 flex flex-wrap gap-2">
                <input type="hidden" name="groupId" value={groupId} />
                <input type="hidden" name="formats" value={references.join(" ")} />
                <select
                  name="format"
                  className={`${inputClass} w-auto`}
                  aria-label={t("matchRules.chooseForm")}
                >
                  {others.map((f) => (
                    <option key={referenceOf(f)} value={referenceOf(f)}>
                      {matchFormatName(t, f)}
                    </option>
                  ))}
                </select>
                <button type="submit" className={buttonClass}>
                  {t("matchRules.addForm")}
                </button>
              </ActionForm>
            </details>
          ) : null}
        </section>
      ) : null}
      {form ? (
        <RuleCardView form={form} note={note} search={search} base={base} clubId={group.clubId} />
      ) : null}
      {form ? (
        <details>
          <summary className={`${secondaryButtonClass} cursor-pointer`}>
            {t("matchRules.chooseForm")}
          </summary>
          <div className="mt-3">
            <RuleForms base={base} />
          </div>
        </details>
      ) : (
        <RuleForms base={base} />
      )}
    </div>
  );
}
