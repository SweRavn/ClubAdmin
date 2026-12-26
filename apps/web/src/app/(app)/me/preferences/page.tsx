// SPDX-License-Identifier: AGPL-3.0-only
// Language and time zone of the account (null: the club's, then the browser's),
// and whether each club has its own colours or all the product's (P3.32).
// The time zone is a list with "The club's time zone" first (P1.6b).
import { enumKey } from "@laganda/i18n";
import { UI_LOCALES } from "@laganda/shared";
import { buttonClass, LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm } from "../../../../components/action-form.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../components/tap-choice.tsx";
import { TimeZoneSelect } from "../../../../components/time-zone-select.tsx";
import { getMe, requireSession } from "../../../../server/data.ts";

/** Errors of the save (each its own message, P1.6b). */
const ERRORS = ["timeZone", "locale", "rate_limited", "failed"] as const;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("preferences.title") };
}

export default async function PreferencesPage({ searchParams }: Props) {
  const [t, me, session, params] = await Promise.all([
    getTranslations(),
    getMe(),
    requireSession(),
    searchParams,
  ]);
  const { locale, timeZone } = me.preferences;
  return (
    <div className="max-w-lg space-y-4">
      <PageHeading helpTopic="account.language">{t("preferences.title")}</PageHeading>
      {params.saved ? (
        <p role="status" className="rounded-md bg-accent-soft px-3 py-2">
          {t("preferences.saved")}
        </p>
      ) : null}
      {params.error ? (
        <p role="alert" className="rounded-md bg-protected-soft px-3 py-2" data-testid="form-error">
          {t(`preferences.errors.${ERRORS.find((e) => e === params.error) ?? "failed"}`)}
        </p>
      ) : null}
      <form method="post" action="/me/preferences/save" className="space-y-4">
        <input type="hidden" name="csrf" value={session.record.csrf} />
        <div className="space-y-1">
          <label htmlFor="locale" className="block font-medium">
            {t("preferences.language")}
          </label>
          <select
            id="locale"
            name="locale"
            defaultValue={locale ?? ""}
            className="w-full rounded-md border border-border bg-bg px-3 py-2"
          >
            <option value="">{t("preferences.automatic")}</option>
            {UI_LOCALES.map((l) => (
              <option key={l} value={l} lang={l}>
                {t(enumKey("locales", l))}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="timeZone" className="block font-medium">
            {t("preferences.timeZone")}
          </label>
          <TimeZoneSelect
            id="timeZone"
            name="timeZone"
            value={timeZone}
            clubOption={t("preferences.clubTimeZone")}
            testId="preferences-timeZone"
          />
          <p id="timeZone-hint" className="text-sm text-muted">
            {t("preferences.timeZoneHint")}
          </p>
        </div>
        <button type="submit" className={buttonClass}>
          {t("common.save")}
        </button>
      </form>
      {/* One tap (ADR 0055): the product's colours instead of each club's (ADR 0092). */}
      <ActionForm action="same-colours" className="space-y-2" testId="same-colours-form">
        <TapChoice
          name="on"
          value={me.preferences.sameColours ? "false" : "true"}
          chosen={me.preferences.sameColours === true}
          testId="same-colours"
        >
          {t("preferences.sameColours")}
        </TapChoice>
        <p className="text-sm text-muted">{t("preferences.sameColoursHint")}</p>
      </ActionForm>
      <p>
        <LinkButton href="/me/calendar">{t("calendar.ui.subscribe")}</LinkButton>
      </p>
    </div>
  );
}
