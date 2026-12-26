// SPDX-License-Identifier: AGPL-3.0-only
// A new season of the club (P1.10a), on a group's settings and in the guide
// for new clubs, there with this year filled in.
import { getTranslations } from "next-intl/server";

import { ActionForm, inputClass, secondaryButtonClass } from "./action-form.tsx";

export async function SeasonForm({ clubId, year }: { clubId: string; year?: number }) {
  const t = await getTranslations();
  return (
    <ActionForm
      action="create-season"
      className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3"
      testId="season-form"
    >
      <input type="hidden" name="clubId" value={clubId} />
      <span className="w-full font-medium">{t("groupAdmin.newSeason")}</span>
      <label className="space-y-1 text-sm">
        <span>{t("groupAdmin.seasonName")}</span>
        <input name="name" required maxLength={50} defaultValue={year} className={inputClass} />
      </label>
      <label className="space-y-1 text-sm">
        <span>{t("groupAdmin.seasonStart")}</span>
        <input
          type="date"
          name="startsOn"
          required
          defaultValue={year ? `${year}-01-01` : undefined}
          className={inputClass}
        />
      </label>
      <label className="space-y-1 text-sm">
        <span>{t("groupAdmin.seasonEnd")}</span>
        <input
          type="date"
          name="endsOn"
          required
          defaultValue={year ? `${year}-12-31` : undefined}
          className={inputClass}
        />
      </label>
      <button type="submit" className={secondaryButtonClass}>
        {t("groupAdmin.createSeason")}
      </button>
    </ActionForm>
  );
}
