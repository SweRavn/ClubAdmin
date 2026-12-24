// SPDX-License-Identifier: AGPL-3.0-only
// "Kost och allergier" (P3.4, ADR 0062): my and my children's dietary
// choices and allergies, each allergy optionally severe, and a short note.
// Saving needs the explicit consent (the person from the consent age, a
// guardian for a younger child); "Ta bort uppgifterna" withdraws it and
// deletes them. Shown to the team's leaders and to the organisers of an
// event that serves food, never to teammates.
import {
  DIETARY_ALLERGIES,
  DIETARY_NOTE_MAX,
  DIETARY_PREFERENCES,
  type MyDietary,
} from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { dietaryLabels } from "../../../../components/dietary.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getMyDietary } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
type Item = MyDietary["items"][number];

export async function generateMetadata() {
  return { title: (await getTranslations())("dietary.title") };
}

export default async function MyDietaryPage({ searchParams }: Props) {
  const query = await searchParams;
  const [t, locale, mine, { dietaryText }] = await Promise.all([
    getTranslations(),
    getLocale(),
    getMyDietary(),
    dietaryLabels(),
  ]);
  const protectedLabel = t("protected.tooltip");
  const date = (value: string) =>
    formatDateTime(value, { locale, timeZone: "UTC", dateStyle: "medium" });
  return (
    <div className="space-y-6">
      <div>
        <PageHeading helpTopic="dietary.mine">{t("dietary.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("dietary.intro")}</p>
      </div>
      {query.saved ? <Notice>{t("dietary.saved")}</Notice> : null}
      {query.withdrawn ? <Notice>{t("dietary.withdrawn")}</Notice> : null}
      <FormError code={query.error} />
      <ul className="space-y-4">
        {mine.items.map((item) => (
          <li
            key={item.person.id}
            className="space-y-3 rounded-lg border border-border bg-raised p-4"
            data-testid="dietary-person"
            data-person-id={item.person.id}
          >
            <h2 className="text-lg font-semibold">
              <PersonName person={item.person} protectedLabel={protectedLabel} />
            </h2>
            {item.needs ? (
              <p data-testid="dietary-current">
                {item.needs.choices.length > 0 ? dietaryText(item.needs) : t("dietary.noChoices")}
                {item.needs.note ? (
                  <span className="block text-sm text-muted">{item.needs.note}</span>
                ) : null}
                <span className="block text-sm text-muted">
                  {t("dietary.consentedAt", { date: date(item.needs.consentedAt) })}
                </span>
              </p>
            ) : (
              <p className="text-sm text-muted" data-testid="dietary-none">
                {t("dietary.none")}
              </p>
            )}
            {item.canEdit ? (
              <DietaryForm item={item} />
            ) : (
              <p className="text-sm text-muted">{t("dietary.cannotEdit")}</p>
            )}
            {item.needs && item.canWithdraw ? (
              <ActionForm action="withdraw-dietary">
                <input type="hidden" name="personId" value={item.person.id} />
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  data-testid="dietary-withdraw"
                >
                  {t("dietary.withdraw")}
                </button>
              </ActionForm>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

async function DietaryForm({ item }: { item: Item }) {
  const [t, { choiceName }] = await Promise.all([getTranslations(), dietaryLabels()]);
  const chosen = new Set(item.needs?.choices ?? []);
  const severe = new Set(item.needs?.severe ?? []);
  return (
    <ActionForm action="set-dietary" className="space-y-4" testId="dietary-form">
      <input type="hidden" name="personId" value={item.person.id} />
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t("dietary.preferences")}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {DIETARY_PREFERENCES.map((c) => (
            <label key={c} className="flex items-center gap-2">
              <input
                type="checkbox"
                name="choice"
                value={c}
                defaultChecked={chosen.has(c)}
                data-testid={`dietary-${c}`}
              />
              {choiceName(c)}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t("dietary.allergies")}</legend>
        <p className="text-sm text-muted">{t("dietary.severeHint")}</p>
        <ul className="space-y-1">
          {DIETARY_ALLERGIES.map((c) => (
            <li key={c} className="flex flex-wrap items-center gap-x-4">
              <label className="flex min-w-56 items-center gap-2">
                <input
                  type="checkbox"
                  name="choice"
                  value={c}
                  defaultChecked={chosen.has(c)}
                  data-testid={`dietary-${c}`}
                />
                {choiceName(c)}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="severe"
                  value={c}
                  defaultChecked={severe.has(c)}
                  data-testid={`dietary-severe-${c}`}
                />
                {t("dietary.severe")}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("dietary.note")}</span>
        <textarea
          name="note"
          rows={2}
          maxLength={DIETARY_NOTE_MAX}
          defaultValue={item.needs?.note ?? ""}
          className={inputClass}
          data-testid="dietary-note"
        />
        <span className="block text-sm text-muted">{t("dietary.noteHint")}</span>
      </label>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          name="consent"
          value="true"
          required
          className="mt-1"
          data-testid="dietary-consent"
        />
        <span className="text-sm">{t("dietary.consent")}</span>
      </label>
      <button type="submit" className={buttonClass} data-testid="dietary-save">
        {t("dietary.save")}
      </button>
    </ActionForm>
  );
}
