// SPDX-License-Identifier: AGPL-3.0-only
// Cancelling an activity, opened from the menu by its heading (P3.33, ADR
// 0055): how many people are told, before it is done; a count, never who.
import { NOTICE_HORIZON_DAYS } from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getCancellation } from "../server/data.ts";
import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";

export async function CancelActivity({ activityId }: { activityId: string }) {
  const [t, { recipients, untold }] = await Promise.all([
    getTranslations("activities"),
    getCancellation(activityId),
  ]);
  return (
    <section
      aria-labelledby="activity-cancel-title"
      className="space-y-3 rounded-lg border border-border p-3"
    >
      <h2 id="activity-cancel-title" className="text-lg font-semibold">
        {t("cancelTitle")}
      </h2>
      <p data-testid="activity-cancel-told">
        {untold === "started"
          ? t("cancelStarted")
          : untold === "far_ahead"
            ? t("cancelFarAhead", { days: NOTICE_HORIZON_DAYS })
            : t("cancelTold", { count: recipients })}
      </p>
      <ActionForm
        action="cancel-activity"
        back={`/activities/${activityId}`}
        className="space-y-3"
        testId="activity-cancel-form"
      >
        <input type="hidden" name="activityId" value={activityId} />
        <label className="block max-w-xl space-y-1">
          <span className="text-sm">{t("cancelReason")}</span>
          <input
            name="reason"
            maxLength={300}
            className={inputClass}
            data-testid="activity-cancel-reason"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={buttonClass} data-testid="activity-cancel">
            {t("cancel")}
          </button>
          <LinkButton href={`/activities/${activityId}`}>{t("cancelKeep")}</LinkButton>
        </div>
      </ActionForm>
    </section>
  );
}
