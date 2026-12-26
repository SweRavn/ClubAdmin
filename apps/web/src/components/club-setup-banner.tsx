// SPDX-License-Identifier: AGPL-3.0-only
// On the club page, for those who run a new club: the guide (ADR 0087), until
// it is finished or hidden.
import { CLUB_SETUP_STEPS } from "@laganda/shared";
import { LinkButton, quietButtonClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getClubSetup } from "../server/data.ts";
import { ActionForm } from "./action-form.tsx";

export async function ClubSetupBanner({ clubId }: { clubId: string }) {
  const [t, setup] = await Promise.all([getTranslations(), getClubSetup(clubId)]);
  if (setup?.state !== "open") return null;
  return (
    <section
      aria-labelledby="club-setup-title"
      className="space-y-2 rounded-lg border border-accent bg-accent-soft p-4"
      data-testid="club-setup-banner"
    >
      <h2 id="club-setup-title" className="text-lg font-semibold">
        {t("clubSetup.title")}
      </h2>
      <p>{t("clubSetup.banner")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <LinkButton
          href={`/clubs/${clubId}/setup`}
          look="primary"
          data-testid="club-setup-banner-open"
        >
          {t(setup.done.length > 0 ? "clubSetup.continue" : "clubSetup.start")}
        </LinkButton>
        <span className="text-sm">
          {t("clubSetup.progress", { done: setup.done.length, total: CLUB_SETUP_STEPS.length })}
        </span>
        <ActionForm action="club-setup-state">
          <input type="hidden" name="clubId" value={clubId} />
          <input type="hidden" name="state" value="dismissed" />
          <button type="submit" className={quietButtonClass} data-testid="club-setup-hide">
            {t("clubSetup.dismiss")}
          </button>
        </ActionForm>
      </div>
    </section>
  );
}
