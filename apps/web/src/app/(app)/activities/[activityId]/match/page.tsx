// SPDX-License-Identifier: AGPL-3.0-only
// A match afterwards (P3.22, ADR 0072): the score, how long each player
// played, the timeline with corrections, and notes, each for those who have
// the tool. The match itself is documented in the app.
import { MATCH_NOTE_RETENTION_DAYS, MATCH_NOTE_TEXT_MAX } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { BackLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import { ClubTime } from "../../../../../components/club-time.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import {
  clockText,
  matchPlayerName,
  MatchScoreTable,
  MatchTimeline,
  matchView,
} from "../../../../../components/match-log.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getActivity, getMatch, getMatchNotes } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ activityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matches.title") };
}

export default async function MatchPage({ params, searchParams }: Props) {
  const [{ activityId }, query] = await Promise.all([params, searchParams]);
  const [t, activity, doc] = await Promise.all([
    getTranslations(),
    getActivity(activityId),
    getMatch(activityId),
  ]);
  if (!doc) notFound();
  const withNotes = doc.tools.includes("notes");
  const notes = withNotes ? (await getMatchNotes(activityId)).items : [];
  const view = matchView(doc);
  const played = [...(view?.state.players ?? [])]
    .filter(([, p]) => p.ms > 0 || p.periods > 0)
    .sort(([a, x], [b, y]) => x.ms - y.ms || (a < b ? -1 : 1));
  const sets = view?.periodSeconds === null;

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <BackLink href={`/activities/${activity.id}`}>{activity.title}</BackLink>
        {" · "}
        <ClubTime
          value={activity.startsAt}
          timeZone={activity.timeZone}
          dateStyle="full"
          timeStyle="short"
        />
      </p>
      <PageHeading helpTopic="matches.record">{t("matches.title")}</PageHeading>
      {query.saved ? <Notice>{t("matches.timeline.saved")}</Notice> : null}
      <FormError code={query.error} />
      {doc.tools.length === 0 ? (
        <p className="text-muted">{t("matches.off")}</p>
      ) : (
        <>
          {doc.tools.includes("clock") && !view ? (
            <p className="text-muted">{t("matches.timeline.notStarted")}</p>
          ) : null}
          {view?.score && doc.record ? (
            <MatchScoreTable
              score={view.score}
              format={doc.record.format}
              opponent={activity.opponent}
            />
          ) : null}
          {view && played.length > 0 ? (
            <section aria-labelledby="match-played" className="space-y-2">
              <h2 id="match-played" className="text-lg font-semibold">
                {t("matches.season.title")}
              </h2>
              <p className="text-sm text-muted">{t("matches.season.intro")}</p>
              <table className="w-full max-w-md text-sm" data-testid="match-played">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="py-1 pr-3">{t("matches.season.columns.player")}</th>
                    <th className="py-1 text-right">
                      {t(sets ? "matches.season.columns.sets" : "matches.season.columns.time")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {played.map(([personId, p]) => {
                    const player = view.players.get(personId);
                    return (
                      <tr key={personId}>
                        <td className="py-1 pr-3">
                          {player?.person ? (
                            <PersonName
                              avatar="xs"
                              person={player.person}
                              protectedLabel={t("protected.tooltip")}
                            />
                          ) : (
                            matchPlayerName(t, player)
                          )}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {sets ? p.periods : clockText(p.ms)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          ) : null}
          <section aria-labelledby="match-timeline" className="space-y-2">
            <h2 id="match-timeline" className="text-lg font-semibold">
              {t(view ? "matches.timeline.title" : "matches.notes.title")}
            </h2>
            {view ? (
              <p className="text-sm text-muted">
                {t(
                  view.state.clock.status === "finished"
                    ? "matches.timeline.webHelp"
                    : "matches.timeline.inApp",
                )}
              </p>
            ) : null}
            {view || withNotes ? (
              <MatchTimeline
                activityId={activity.id}
                timeZone={activity.timeZone}
                view={view}
                notes={notes}
              />
            ) : null}
          </section>
          {withNotes ? (
            <section aria-labelledby="match-note-new" className="max-w-xl space-y-2">
              <h2 id="match-note-new" className="text-lg font-semibold">
                {t("matches.notes.new")}
              </h2>
              {/* A new form for the next note: an added one never stays in the field. */}
              <ActionForm
                key={notes.length}
                action="match-note-add"
                className="space-y-2"
                testId="match-note-new"
              >
                <input type="hidden" name="activityId" value={activity.id} />
                <label className="block space-y-1">
                  <span className="block text-sm">{t("matches.notes.text")}</span>
                  <textarea
                    name="text"
                    rows={3}
                    maxLength={MATCH_NOTE_TEXT_MAX}
                    className={inputClass}
                  />
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="shared" />
                  {t("matches.notes.share")}
                </label>
                <button type="submit" className={buttonClass}>
                  {t("matches.notes.save")}
                </button>
              </ActionForm>
              <p className="text-sm text-muted">
                {t("matches.notes.noHealth")} {t("matches.notes.onlyApp")}{" "}
                {t("matches.notes.kept", { days: MATCH_NOTE_RETENTION_DAYS })}
              </p>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
