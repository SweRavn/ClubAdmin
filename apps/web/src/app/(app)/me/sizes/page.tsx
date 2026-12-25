// SPDX-License-Identifier: AGPL-3.0-only
// "Storlekar" (P2.11, ADR 0058): my and my children's clothing sizes, for
// the club's kit orders. Saving confirms them; twice a year until 20 the
// club asks whether they are still right ("Ja, stämmer"). The sizes are
// shown to the team's leaders and the club's kit manager, never to others.
import { CLOTHING_GARMENTS, GARMENT_SIZES, SHOE_SIZES } from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getMySizes } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("sizes.title") };
}

export default async function MySizesPage({ searchParams }: Props) {
  const query = await searchParams;
  const [t, locale, mine] = await Promise.all([getTranslations(), getLocale(), getMySizes()]);
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="space-y-6">
      <div>
        <PageHeading helpTopic="sizes.mine">{t("sizes.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("sizes.intro")}</p>
      </div>
      {query.saved ? <Notice>{t("sizes.saved")}</Notice> : null}
      {query.confirmed ? <Notice>{t("sizes.confirmedNotice")}</Notice> : null}
      <FormError code={query.error} />
      <ul className="space-y-4">
        {mine.items.map((item) => (
          <li
            key={item.person.id}
            className="space-y-3 rounded-lg border border-border bg-raised p-4"
            data-testid="sizes-person"
          >
            <h2 className="text-lg font-semibold">
              <PersonName person={item.person} protectedLabel={protectedLabel} />
            </h2>
            {item.dueForCheck ? (
              <div
                className="flex flex-wrap items-center gap-3 rounded-md border border-amber-500 p-3"
                data-testid="sizes-due"
              >
                <span>{t("sizes.dueQuestion")}</span>
                <ActionForm action="confirm-sizes">
                  <input type="hidden" name="personId" value={item.person.id} />
                  <button
                    type="submit"
                    className={secondaryButtonClass}
                    data-testid="sizes-confirm"
                  >
                    {t("sizes.confirm")}
                  </button>
                </ActionForm>
              </div>
            ) : null}
            <ActionForm action="set-sizes" className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="personId" value={item.person.id} />
              {CLOTHING_GARMENTS.map((garment) => (
                <label key={garment} className="space-y-1">
                  <span className="block text-sm font-medium">
                    {t(`sizes.garments.${garment}`)}
                  </span>
                  <select
                    name={garment}
                    defaultValue={item.sizes[garment] ?? ""}
                    className={inputClass}
                    data-testid={`sizes-${garment}`}
                  >
                    <option value="">{t("sizes.none")}</option>
                    {(garment === "shoe" ? SHOE_SIZES : GARMENT_SIZES).map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <button type="submit" className={buttonClass} data-testid="sizes-save">
                {t("sizes.save")}
              </button>
            </ActionForm>
            <p className="text-sm text-muted" data-testid="sizes-confirmed-at">
              {item.sizes.confirmedAt
                ? t("sizes.lastConfirmed", {
                    date: formatDateTime(item.sizes.confirmedAt, {
                      locale,
                      timeZone: "UTC",
                      dateStyle: "medium",
                    }),
                  })
                : t("sizes.never")}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
