// SPDX-License-Identifier: AGPL-3.0-only
// A form's rule card on the web (P3.24, ADR 0073 decision 7): the facts, the
// club's own words, the rules under their headings, and where they are from.
// The search is a plain form, so it works without JavaScript.
import { enumKey, formFacts, ruleTexts } from "@laganda/i18n";
import {
  type MatchFormatCopy,
  type MatchRuleNote,
  RULE_CARDS,
  ruleCard,
  shippedMatchFormat,
} from "@laganda/shared";
import { getFormatter, getTranslations } from "next-intl/server";

import { formatReference } from "../server/match-actions.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { matchFormatName, referenceOf } from "./matches.tsx";

const shippedForm = (key: string): MatchFormatCopy | null => {
  const shipped = shippedMatchFormat(key);
  return shipped ? { id: null, key: shipped.key, ...shipped.format } : null;
};
const CARD_FORMS = RULE_CARDS.flatMap((c) => shippedForm(c.format) ?? []);

/** What `?format=` names: a shipped form, or one of those the page has. */
export function wantedForm(
  value: string | string[] | undefined,
  own: readonly MatchFormatCopy[],
): MatchFormatCopy | null {
  const reference = typeof value === "string" ? formatReference(value) : null;
  if (!reference) return null;
  return "id" in reference
    ? (own.find((f) => f.id === reference.id) ?? null)
    : shippedForm(reference.key);
}

/** The forms that have a card, by series. */
export async function RuleForms({ base }: { base: string }) {
  const t = await getTranslations();
  const series = [...new Set(CARD_FORMS.flatMap((f) => f.series ?? []))];
  return (
    <div className="grid gap-4 sm:grid-cols-2" data-testid="rule-forms">
      {series.map((key) => (
        <section key={key} className="space-y-1">
          <h2 className="font-semibold">{t(enumKey("matches.series", key))}</h2>
          <ul className="space-y-1">
            {CARD_FORMS.filter((f) => f.series === key).map((f) => (
              <li key={f.key}>
                <a
                  className="text-accent underline"
                  href={`${base}?format=${encodeURIComponent(referenceOf(f))}`}
                >
                  {matchFormatName(t, f)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export async function RuleCardView({
  form,
  note,
  search,
  base,
  clubId,
}: {
  form: MatchFormatCopy;
  note: MatchRuleNote | null;
  search: string;
  /** This page, without a query. */
  base: string;
  clubId: string;
}) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const texts = (key: string, values?: Record<string, string | number>) =>
    t(key as never, values as never);
  const card = ruleCard(form.key);
  const sections = card ? ruleTexts(texts, card, search) : [];
  const here = `${base}?format=${encodeURIComponent(referenceOf(form))}`;
  return (
    <article className="max-w-3xl space-y-6" data-testid="rule-card">
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">{matchFormatName(t, form)}</h2>
        <table className="w-full text-sm" data-testid="rule-facts">
          <caption className="sr-only">{t("matchRules.facts")}</caption>
          <tbody>
            {formFacts(texts, form).map((fact) => (
              <tr key={fact.key} className="border-b border-border align-top">
                <th scope="row" className="py-1.5 pr-4 text-left font-medium">
                  {fact.label}
                </th>
                <td className="py-1.5">
                  {fact.values.map((value) => (
                    <span key={value} className="block">
                      {value}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {note?.note ? (
        <section className="rounded-lg border border-border bg-raised p-3" data-testid="rule-note">
          <h3 className="font-semibold">{t("matchRules.clubNotes")}</h3>
          <p className="mt-1 whitespace-pre-line">{note.note}</p>
        </section>
      ) : null}
      {card ? (
        <>
          <form method="get" action={base} role="search" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="format" value={referenceOf(form)} />
            <label className="min-w-0 flex-1 space-y-1">
              <span className="block text-sm">{t("matchRules.search")}</span>
              <input type="search" name="q" defaultValue={search} className={inputClass} />
            </label>
            <button type="submit" className={secondaryButtonClass}>
              {t("matchRules.searchButton")}
            </button>
            {search ? (
              <a className="pb-2 text-sm text-accent underline" href={here}>
                {t("matchRules.backToAll")}
              </a>
            ) : null}
          </form>
          {sections.length === 0 ? <p>{t("matchRules.noMatches")}</p> : null}
          {sections.map((section) => (
            <section key={section.key} className="space-y-1" data-testid={`rules-${section.key}`}>
              <h3 className="font-semibold">{section.title}</h3>
              <ul className="list-disc space-y-1 pl-5">
                {section.rules.map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
            </section>
          ))}
          <footer className="space-y-1 text-sm text-muted" data-testid="rule-source">
            <p>{t("matchRules.intro")}</p>
            <p>
              {t("matchRules.source", {
                source: card.source,
                version: card.version,
                date: format.dateTime(new Date(`${card.checkedOn}T12:00:00Z`), {
                  dateStyle: "long",
                  timeZone: "UTC",
                }),
              })}
            </p>
            <a className="text-accent underline" href={card.url} rel="noreferrer">
              {t("matchRules.official")}
            </a>
          </footer>
        </>
      ) : (
        <p className="text-muted">{t("matchRules.none")}</p>
      )}
      {note?.canManage ? (
        <details>
          <summary className="cursor-pointer text-accent underline" data-testid="rule-note-edit">
            {t("matchRules.note")}
          </summary>
          <ActionForm action="match-rule-note" className="mt-2 space-y-2">
            <input type="hidden" name="clubId" value={clubId} />
            <input type="hidden" name="format" value={referenceOf(form)} />
            <input type="hidden" name="back" value={here} />
            <label className="block space-y-1">
              <span className="block text-sm text-muted">{t("matchRules.noteHelp")}</span>
              <textarea
                name="note"
                rows={4}
                maxLength={2000}
                defaultValue={note.note ?? ""}
                className={inputClass}
              />
            </label>
            <button type="submit" className={buttonClass}>
              {t("matchRules.saveNote")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </article>
  );
}
