// SPDX-License-Identifier: AGPL-3.0-only
// Dietary choices and allergies (P3.4, ADR 0062): a person's needs as text
// ("Vegetarian, Nut allergy (severe)") and the list a group's leaders or an
// event's organisers see: the counts over every participant first, then
// the people with needs by name (protected ones only counted).
import { enumKey } from "@laganda/i18n";
import { type DietaryList, type DietaryNeeds, isDietaryChoice } from "@laganda/shared";
import { personLabel, PersonName } from "@laganda/ui";
import { LinkButton } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

/** A choice's name (a value from a newer catalogue is "Other") and the needs as one line. */
export async function dietaryLabels() {
  const t = await getTranslations();
  const choiceName = (choice: string): string =>
    t(enumKey("dietary.choices", isDietaryChoice(choice) ? choice : "other"));
  const dietaryText = (needs: Pick<DietaryNeeds, "choices" | "severe">): string => {
    const severe = new Set(needs.severe);
    return needs.choices
      .map((c) =>
        severe.has(c) ? t("dietary.severeChoice", { choice: choiceName(c) }) : choiceName(c),
      )
      .join(", ");
  };
  return { choiceName, dietaryText };
}

export async function DietaryListView({
  list,
  exportHref,
}: {
  list: DietaryList;
  exportHref: string;
}) {
  const [t, locale, { choiceName, dietaryText }] = await Promise.all([
    getTranslations(),
    getLocale(),
    dietaryLabels(),
  ]);
  const protectedLabel = t("protected.tooltip");
  const items = [...list.items].sort((a, b) =>
    personLabel(a.person).localeCompare(personLabel(b.person), locale),
  );
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted" data-testid="dietary-summary">
        {t("dietary.summary", { withNeeds: list.withNeeds, participants: list.participants })}
      </p>
      {list.counts.length > 0 ? (
        <section aria-labelledby="dietary-counts" className="space-y-2">
          <h2 id="dietary-counts" className="text-lg font-semibold">
            {t("dietary.counts")}
          </h2>
          <ul className="space-y-1" data-testid="dietary-counts">
            {list.counts.map((c) => (
              <li key={c.choice} data-testid={`dietary-count-${c.choice}`}>
                <span className="font-medium">{c.count}</span> {choiceName(c.choice)}
                {c.severe > 0 ? (
                  <span className="text-danger">
                    {" "}
                    {t("dietary.severeCount", { count: c.severe })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-muted">{t("dietary.noneRecorded")}</p>
      )}
      {items.length > 0 ? (
        <section aria-labelledby="dietary-people" className="space-y-2">
          <h2 id="dietary-people" className="text-lg font-semibold">
            {t("dietary.people")}
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="dietary-table">
              <thead>
                <tr className="text-left">
                  <th className="p-2">{t("dietary.csv.name")}</th>
                  <th className="p-2">{t("dietary.csv.choices")}</th>
                  <th className="p-2">{t("dietary.csv.note")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr
                    key={i.person.id}
                    className="border-t border-border"
                    data-testid="dietary-row"
                  >
                    <td className="p-2">
                      <PersonName person={i.person} protectedLabel={protectedLabel} />
                    </td>
                    <td className="p-2">{dietaryText(i.needs)}</td>
                    <td className="p-2">{i.needs.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      {list.hiddenCount > 0 ? (
        <p className="text-sm text-muted">{t("dietary.hidden", { count: list.hiddenCount })}</p>
      ) : null}
      {list.withNeeds > 0 ? (
        <p className="space-y-1">
          <LinkButton href={exportHref} data-testid="dietary-export">
            {t("dietary.export")}
          </LinkButton>
          <span className="block text-sm text-muted">{t("dietary.exportHint")}</span>
        </p>
      ) : null}
    </div>
  );
}
