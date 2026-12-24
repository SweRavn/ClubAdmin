// SPDX-License-Identifier: AGPL-3.0-only
// "Storlekar och nummer" (P2.11, ADR 0058): the group's players with their
// clothing sizes, when they were last confirmed and their jersey numbers,
// for the team's leaders. A number is changed in place (taken numbers are
// refused next to the field); the list is exported as CSV for kit orders.
import { formatDateTime, personLabel, PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupSizes } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("sizes.groupTitle") };
}

export default async function GroupSizesPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const [t, locale, group, list] = await Promise.all([
    getTranslations(),
    getLocale(),
    getGroup(groupId),
    getGroupSizes(groupId),
  ]);
  if (!list) notFound();
  const protectedLabel = t("protected.tooltip");
  const items = [...list.items].sort(
    (a, b) =>
      (a.jerseyNumber ?? 1000) - (b.jerseyNumber ?? 1000) ||
      personLabel(a.person).localeCompare(personLabel(b.person), locale),
  );
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <a href={`/groups/${group.id}`} className="underline">
          {group.name}
        </a>
      </p>
      <PageHeading helpTopic="sizes.group">{t("sizes.groupTitle")}</PageHeading>
      <p className="max-w-prose text-sm text-muted">{t("sizes.groupIntro")}</p>
      {query.saved ? <Notice>{t("sizes.numberSaved")}</Notice> : null}
      <FormError code={query.error} />
      <a
        href={`/api/v1/groups/${group.id}/sizes/export`}
        className="text-sm underline"
        data-testid="sizes-export"
      >
        {t("sizes.export")}
      </a>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="sizes-table">
          <thead>
            <tr className="text-left">
              <th className="p-2">{t("sizes.number")}</th>
              <th className="p-2">{t("sizes.person")}</th>
              <th className="p-2">{t("sizes.garments.top")}</th>
              <th className="p-2">{t("sizes.garments.bottom")}</th>
              <th className="p-2">{t("sizes.garments.shoe")}</th>
              <th className="p-2">{t("sizes.confirmedColumn")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.person.id} className="border-t border-border" data-testid="sizes-row">
                <td className="p-2">
                  {group.canSetJerseyNumbers && i.membershipId ? (
                    <ActionForm action="set-jersey-number" className="flex gap-1">
                      <input type="hidden" name="groupId" value={group.id} />
                      <input type="hidden" name="membershipId" value={i.membershipId} />
                      <input
                        type="number"
                        name="jerseyNumber"
                        min={0}
                        max={99}
                        defaultValue={i.jerseyNumber ?? ""}
                        aria-label={t("sizes.numberFor", { name: personLabel(i.person) })}
                        className={`${inputClass} w-16`}
                        data-testid="sizes-number"
                      />
                      <button
                        type="submit"
                        className={secondaryButtonClass}
                        data-testid="sizes-number-save"
                      >
                        {t("sizes.saveNumber")}
                      </button>
                    </ActionForm>
                  ) : (
                    (i.jerseyNumber ?? "–")
                  )}
                </td>
                <td className="p-2">
                  <PersonName person={i.person} protectedLabel={protectedLabel} />
                </td>
                <td className="p-2">{i.sizes.top ?? "–"}</td>
                <td className="p-2">{i.sizes.bottom ?? "–"}</td>
                <td className="p-2">{i.sizes.shoe ?? "–"}</td>
                <td className="p-2 text-muted">
                  {i.sizes.confirmedAt
                    ? formatDateTime(i.sizes.confirmedAt, {
                        locale,
                        timeZone: "UTC",
                        dateStyle: "medium",
                      })
                    : "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.hiddenCount > 0 ? (
        <p className="text-sm text-muted">{t("sizes.hidden", { count: list.hiddenCount })}</p>
      ) : null}
    </div>
  );
}
