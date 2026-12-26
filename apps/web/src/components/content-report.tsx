// SPDX-License-Identifier: AGPL-3.0-only
// What someone says is wrong with shared training content (P3.13 part D):
// the same questions with and without an account. An address only for those
// who want an answer; who reports is not recorded.
import { enumKey } from "@laganda/i18n";
import { SHARED_CONTENT_REASONS, SHARED_CONTENT_TEXT_MAX } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { buttonClass, inputClass } from "./action-form.tsx";

export async function ContentReportFields() {
  const t = await getTranslations();
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="font-medium">{t("training.report.what")}</legend>
        {SHARED_CONTENT_REASONS.map((reason) => (
          <label key={reason} className="flex items-start gap-2">
            <input
              type="radio"
              name="reason"
              value={reason}
              required
              className="mt-1"
              data-testid={`report-reason-${reason}`}
            />
            {t(enumKey("training.report.reasons", reason))}
          </label>
        ))}
      </fieldset>
      <label className="block text-sm">
        {t("training.report.text")}
        <textarea
          name="text"
          rows={4}
          maxLength={SHARED_CONTENT_TEXT_MAX}
          className={inputClass}
          aria-describedby="report-no-names"
        />
        <span id="report-no-names" className="text-muted">
          {t("training.report.noNames")}
        </span>
      </label>
      <label className="block text-sm">
        {t("training.report.email")}
        <input
          name="email"
          type="email"
          maxLength={254}
          autoComplete="email"
          className={inputClass}
          aria-describedby="report-email-hint"
        />
        <span id="report-email-hint" className="text-muted">
          {t("training.report.emailHint")}
        </span>
      </label>
      <p className="max-w-prose text-sm text-muted">{t("training.report.who")}</p>
      <button type="submit" className={buttonClass} data-testid="report-submit">
        {t("training.report.submit")}
      </button>
    </>
  );
}
