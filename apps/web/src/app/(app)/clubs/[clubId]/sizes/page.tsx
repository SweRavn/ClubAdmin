// SPDX-License-Identifier: AGPL-3.0-only
// "Föreningens storlekar" (P2.11, ADR 0058): every active member's clothing
// sizes for the club's kit manager (club.sizes.read), one group's with its
// jersey numbers, exported as CSV; for those who change the club's settings
// also when the sizes are checked and from which age a child is asked.
import { formatDateTime, personLabel, PersonName } from "@laganda/ui";
import { LinkButton } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getClub, getClubGroups, getClubSizes, getMyClubs } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("sizes.clubTitle") };
}

export default async function ClubSizesPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const groupId =
    typeof query.groupId === "string" && /^[0-9a-f-]{36}$/.test(query.groupId)
      ? query.groupId
      : null;
  const cursor =
    typeof query.after === "string" && /^[0-9a-f-]{36}$/.test(query.after) ? query.after : null;
  const [t, locale, club, groups, list, mine] = await Promise.all([
    getTranslations(),
    getLocale(),
    getClub(clubId),
    getClubGroups(clubId),
    getClubSizes(clubId, groupId, cursor),
    getMyClubs(),
  ]);
  if (!list) notFound();
  const permissions = mine.clubs.find((c) => c.club.id === clubId)?.permissions ?? [];
  const mayConfigure = permissions.includes("club.settings.update") && club.sizeCheck;
  const protectedLabel = t("protected.tooltip");
  const monthName = (m: number) =>
    new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
      new Date(Date.UTC(2026, m - 1, 1)),
    );
  const items = [...list.items].sort((a, b) =>
    personLabel(a.person).localeCompare(personLabel(b.person), locale),
  );
  const exportUrl = `/api/v1/clubs/${clubId}/sizes/export${groupId ? `?groupId=${groupId}` : ""}`;
  return (
    <div className="space-y-6">
      <PageHeading helpTopic="sizes.club">{t("sizes.clubTitle")}</PageHeading>
      <p className="max-w-prose text-sm text-muted">{t("sizes.clubIntro")}</p>
      {query.saved ? <Notice>{t("sizes.saved")}</Notice> : null}
      <FormError code={query.error} />
      <form method="get" className="flex flex-wrap items-end gap-2">
        <select
          name="groupId"
          defaultValue={groupId ?? ""}
          className={inputClass}
          data-testid="sizes-group"
        >
          <option value="">{t("sizes.allGroups")}</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <button type="submit" className={secondaryButtonClass}>
          {t("sizes.show")}
        </button>
      </form>
      <LinkButton href={exportUrl} data-testid="sizes-export">
        {t("sizes.export")}
      </LinkButton>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="sizes-table">
          <thead>
            <tr className="text-left">
              {groupId ? <th className="p-2">{t("sizes.number")}</th> : null}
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
                {groupId ? <td className="p-2">{i.jerseyNumber ?? "–"}</td> : null}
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
      {list.nextCursor ? (
        <LinkButton
          href={`/clubs/${clubId}/sizes?${new URLSearchParams({
            ...(groupId ? { groupId } : {}),
            after: list.nextCursor,
          })}`}
        >
          {t("sizes.more")}
        </LinkButton>
      ) : null}

      {mayConfigure && club.sizeCheck ? (
        <section aria-labelledby="size-check" className="space-y-3">
          <h2 id="size-check" className="text-lg font-semibold">
            {t("sizes.settingsTitle")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("sizes.settingsIntro")}</p>
          <ActionForm action="set-size-check" className="space-y-3" testId="size-check-form">
            <input type="hidden" name="clubId" value={clubId} />
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">
                {t("sizes.months", {
                  months: club.sizeCheck.countryMonths.map(monthName).join(", "),
                })}
              </legend>
              <div className="flex flex-wrap gap-3">
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <label key={m} className="flex items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      name="month"
                      value={m}
                      defaultChecked={(
                        club.sizeCheck!.months ?? club.sizeCheck!.countryMonths
                      ).includes(m)}
                    />
                    {monthName(m)}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="block space-y-1">
              <span className="text-sm font-medium">
                {t("sizes.childAge", { age: club.sizeCheck.countryChildAge })}
              </span>
              <input
                type="number"
                name="childAge"
                min={13}
                max={18}
                defaultValue={club.sizeCheck.childAge ?? ""}
                className={`${inputClass} w-24`}
              />
            </label>
            <button type="submit" className={buttonClass}>
              {t("sizes.saveSettings")}
            </button>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
