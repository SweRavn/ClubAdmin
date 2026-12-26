// SPDX-License-Identifier: AGPL-3.0-only
// The club's settings that one tap turns on and off: on the settings page and
// in the guide for new clubs.
import { type ClubDetail, MATCH_NOTE_RETENTION_DAYS } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, secondaryButtonClass } from "./action-form.tsx";

type Props = { club: ClubDetail; back: string };

/** P3.22 (ADR 0072): the match tools. */
export async function ClubMatchSettings({ club, back }: Props) {
  if (!club.matchSettings) return null;
  const t = await getTranslations();
  return (
    <section className="space-y-3" data-testid="club-match-settings">
      <h2 className="text-lg font-semibold">{t("matches.admin.settingTitle")}</h2>
      {(
        [
          ["matchPlayingTime", "match-playing-time", null, t("matches.admin.settingIntro")],
          ["matchScore", "match-score", t("matches.score.title"), t("matches.admin.scoreIntro")],
          [
            "matchNotes",
            "match-notes",
            t("matches.admin.notesTitle"),
            t("matches.admin.notesIntro", { days: MATCH_NOTE_RETENTION_DAYS }),
          ],
        ] as const
      ).map(([name, testId, title, intro]) => (
        <div key={name} className="space-y-2">
          {title ? <h3 className="font-medium">{title}</h3> : null}
          <p className="max-w-prose text-sm text-muted">{intro}</p>
          <ActionForm action="update-club-match-settings" className="flex flex-wrap gap-2">
            <input type="hidden" name="clubId" value={club.id} />
            <input type="hidden" name="back" value={back} />
            {([true, false] as const).map((value) => {
              const on = club.matchSettings?.[name] === value;
              return (
                <button
                  key={String(value)}
                  type="submit"
                  name={name}
                  value={String(value)}
                  aria-pressed={on}
                  className={on ? buttonClass : secondaryButtonClass}
                  data-testid={`${testId}-${value ? "on" : "off"}`}
                >
                  {t(value ? "matches.admin.settingOn" : "matches.admin.settingOff")}
                </button>
              );
            })}
          </ActionForm>
        </div>
      ))}
    </section>
  );
}

/** P3.33 (ADR 0035): "Done" in attendance tells the parents of a child who did not come. */
export async function ClubAttendanceSettings({ club, back }: Props) {
  if (!club.attendanceSettings) return null;
  const t = await getTranslations("attendance.absence");
  return (
    <section className="space-y-3" data-testid="club-attendance-settings">
      <h2 className="text-lg font-semibold">{t("settingTitle")}</h2>
      <p className="text-sm text-muted">{t("settingIntro")}</p>
      <ActionForm action="update-club-attendance-settings" className="flex flex-wrap gap-2">
        <input type="hidden" name="clubId" value={club.id} />
        <input type="hidden" name="back" value={back} />
        {([true, false] as const).map((value) => {
          const on = club.attendanceSettings?.absenceNotices === value;
          return (
            <button
              key={String(value)}
              type="submit"
              name="absenceNotices"
              value={String(value)}
              aria-pressed={on}
              className={on ? buttonClass : secondaryButtonClass}
              data-testid={`absence-notices-${value ? "on" : "off"}`}
            >
              {t(value ? "on" : "off")}
            </button>
          );
        })}
      </ActionForm>
    </section>
  );
}

/** P3.33 (ADR 0047): "Write to the leaders" on the pages of groups and activities. */
export async function ClubChatSettings({ club, back }: Props) {
  if (!club.chatSettings) return null;
  const t = await getTranslations("chat.leadersChat");
  return (
    <section className="space-y-3" data-testid="club-chat-settings">
      <h2 className="text-lg font-semibold">{t("settingTitle")}</h2>
      <p className="text-sm text-muted">{t("settingIntro")}</p>
      <ActionForm action="update-club-chat-settings" className="flex flex-wrap gap-2">
        <input type="hidden" name="clubId" value={club.id} />
        <input type="hidden" name="back" value={back} />
        {([true, false] as const).map((value) => {
          const on = club.chatSettings?.writeToLeaders === value;
          return (
            <button
              key={String(value)}
              type="submit"
              name="writeToLeaders"
              value={String(value)}
              aria-pressed={on}
              className={on ? buttonClass : secondaryButtonClass}
              data-testid={`write-to-leaders-${value ? "on" : "off"}`}
            >
              {t(value ? "on" : "off")}
            </button>
          );
        })}
      </ActionForm>
    </section>
  );
}

/** P3.3 (ADR 0061): who sees children's profile pictures. */
export async function ClubPictureSettings({ club, back }: Props) {
  if (!club.pictureSettings) return null;
  const t = await getTranslations();
  return (
    <section className="space-y-3" data-testid="club-picture-settings">
      <h2 className="text-lg font-semibold">{t("pictures.settings.title")}</h2>
      <p className="text-sm text-muted">{t("pictures.settings.intro")}</p>
      <ActionForm action="update-club-picture-settings" className="flex flex-wrap gap-2">
        <input type="hidden" name="clubId" value={club.id} />
        <input type="hidden" name="back" value={back} />
        {([false, true] as const).map((hide) => {
          const on = club.pictureSettings?.hideMinorPictures === hide;
          return (
            <button
              key={String(hide)}
              type="submit"
              name="hideMinorPictures"
              value={String(hide)}
              aria-pressed={on}
              className={on ? buttonClass : secondaryButtonClass}
              data-testid={`minor-pictures-${hide ? "hidden" : "shown"}`}
            >
              {hide ? t("pictures.settings.hide") : t("pictures.settings.show")}
            </button>
          );
        })}
      </ActionForm>
    </section>
  );
}
