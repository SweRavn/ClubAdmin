// SPDX-License-Identifier: AGPL-3.0-only
// A match's timeline on the web (P3.22 part B): what happened, by the match
// clock, with the notes where they were made. Once the match is finished an
// event opens to change its time or take it away; until then the phone that
// runs the match corrects it. The state is computed by the functions the
// app and the API use.
import { formationName } from "@laganda/i18n";
import {
  clockLimits,
  localTime,
  type MatchDocumentation,
  type MatchEvent,
  type MatchFormatCopy,
  type MatchFormationCopy,
  matchMinute,
  type MatchNote,
  type MatchScore,
  matchScore,
  matchTimeline,
  parseMatchEventBody,
  playedMs,
  type PlayingTime,
  playingTime,
  type TimelineEntry,
} from "@laganda/shared";
import { personLabel, PersonName } from "@laganda/ui";
import { openerClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { WEB_DEVICE_ID } from "../server/match-actions.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { matchPositionTexts } from "./matches.tsx";

type Translator = Awaited<ReturnType<typeof getTranslations<never>>>;
type MatchPlayer = Pick<MatchDocumentation["players"][number], "person" | "jerseyNumber">;
type Players = ReadonlyMap<string, MatchPlayer>;

/** "7:05"; minutes go on past an hour, as on a scoreboard. */
export function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function matchPlayerName(t: Translator, player: MatchPlayer | undefined): string {
  if (!player) return t("matches.formerPlayer");
  if (player.person) return personLabel(player.person);
  return player.jerseyNumber === null
    ? t("matches.protectedPlayer")
    : t("matches.protectedPlayerNumber", { number: player.jerseyNumber });
}

function eventText(
  t: Translator,
  event: MatchEvent,
  players: Players,
  formation: MatchFormationCopy,
): string {
  const name = (id: string) => matchPlayerName(t, players.get(id));
  switch (event.type) {
    case "period_started":
      return t("matches.events.period_started", { period: event.payload.period });
    case "lineup_changed":
      return event.payload.changes
        .map((c) => {
          const at = formation.positions.find((p) => p.id === c.positionId);
          const position = at ? matchPositionTexts(t, formation, at).name : c.positionId;
          return c.personId
            ? t("matches.events.playerIn", { player: name(c.personId), position })
            : t("matches.events.emptied", { position });
        })
        .join(", ");
    case "person_off":
      return t(event.payload.sentOff ? "matches.events.sent_off" : "matches.events.person_off", {
        player: name(event.payload.personId),
      });
    case "formation_changed":
      return t("matches.events.formation_changed", {
        formation: formationName(t, event.payload.formation),
      });
    case "squad_removed":
      return t("matches.events.squad_removed", { player: name(event.payload.personId) });
    case "scored":
      return t("matches.events.scored", event.payload);
    case "serving_order_set":
    case "clock_stopped":
    case "clock_resumed":
    case "period_ended":
    case "match_finished":
    case "squad_added":
      return t(`matches.events.${event.type}`);
    default:
      return "";
  }
}

export interface MatchView {
  state: PlayingTime;
  score: MatchScore | null;
  entries: TimelineEntry[];
  players: Players;
  periodSeconds: number | null;
}

/** The match computed from what the API stored; null before a sport is chosen. */
export function matchView(doc: MatchDocumentation): MatchView | null {
  if (!doc.record || !doc.tools.includes("clock")) return null;
  const events = doc.events.flatMap((e): MatchEvent[] => {
    const body = parseMatchEventBody(e.tool, e.type, e.payload);
    if (!body) return [];
    const { id, deviceId, replacesEventId } = e;
    const at = Date.parse(e.occurredAt);
    return [{ ...body, id, deviceId, replacesEventId, at, madeAt: Date.parse(e.madeAt) }];
  });
  const { format, formation } = doc.record;
  const squad = doc.players.filter((p) => p.expected).map((p) => p.personId);
  const state = playingTime(events, { format, formation, squad }, Date.parse(doc.serverTime));
  return {
    state,
    score: doc.tools.includes("score") ? matchScore(events, state.clock) : null,
    entries: matchTimeline(events, state.clock, format.periodSeconds),
    players: new Map(doc.players.map((p) => [p.personId, p])),
    periodSeconds: format.periodSeconds,
  };
}

/** The minute as people say it; the period's clock in sports without one. */
function momentText(
  t: Translator,
  entry: Pick<TimelineEntry, "period" | "periodMs" | "minute">,
): string {
  if (entry.period === 0) return t("matches.timeline.before");
  if (!entry.minute) return clockText(entry.periodMs);
  const { minute, added } = entry.minute;
  return added > 0
    ? t("matches.timeline.added", { minute, added })
    : t("matches.timeline.minute", { minute });
}

function noteMoment(t: Translator, view: MatchView, at: number): string {
  const { clock } = view.state;
  if (clock.finishedAt !== null && at > clock.finishedAt) return t("matches.timeline.after");
  const run = clock.runs.findLast((r) => r.from <= at);
  return momentText(t, {
    period: run?.period ?? 0,
    periodMs: run ? playedMs(clock, at, run.period) : 0,
    minute: matchMinute(clock, view.periodSeconds, at),
  });
}

/** The result, and each period's; in sets the sets won come first. */
export async function MatchScoreTable({
  score,
  format,
  opponent,
}: {
  score: MatchScore;
  format: MatchFormatCopy;
  opponent: string | null;
}) {
  const t = await getTranslations("matches");
  const sets = format.periodKind === "set";
  const kind = sets ? "set" : format.periodCount === 2 ? "half" : "period";
  const { own, opponent: other } = sets ? score.sets : score.total;
  return (
    <section aria-labelledby="match-score" className="space-y-2">
      <h2 id="match-score" className="text-lg font-semibold">
        {t("score.title")}
      </h2>
      <p>
        {t("score.own")}{" "}
        <strong className="text-2xl tabular-nums" data-testid="match-score">
          {t("score.result", { own, opponent: other })}
        </strong>{" "}
        {opponent ?? t("score.opponent")}
      </p>
      {score.periods.length > 1 ? (
        <ul className="text-sm text-muted">
          {score.periods.map((p) => (
            <li key={p.period} className="tabular-nums">
              {t("period", { kind, period: p.period })}:{" "}
              {t("score.result", { own: p.own, opponent: p.opponent })}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export async function MatchTimeline({
  activityId,
  timeZone,
  view,
  notes,
}: {
  activityId: string;
  timeZone: string;
  /** Null: only notes (the club does not use playing time, or nothing is documented). */
  view: MatchView | null;
  notes: readonly MatchNote[];
}) {
  const t = await getTranslations();
  const editable = view?.state.clock.status === "finished";
  const lines = [
    ...(view?.entries ?? []).map((entry) => ({ at: entry.event.at, id: entry.event.id, entry })),
    ...notes.map((note) => ({ at: Date.parse(note.occurredAt), id: note.id, note })),
  ].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  if (lines.length === 0) {
    return (
      <p className="text-muted">{t(view ? "matches.timeline.empty" : "matches.notes.none")}</p>
    );
  }
  return (
    <ol
      className="divide-y divide-border rounded-lg border border-border bg-raised"
      data-testid="match-log"
    >
      {lines.map((line) => (
        <li key={line.id} className="flex gap-3 px-3 py-2" data-testid="match-log-line">
          <span className="w-14 shrink-0 text-sm text-muted tabular-nums">
            {"note" in line
              ? view
                ? noteMoment(t, view, line.at)
                : localTime(new Date(line.at), timeZone).slice(0, 5)
              : momentText(t, line.entry)}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            {"note" in line ? (
              <Note activityId={activityId} note={line.note} />
            ) : (
              <>
                <p>
                  {eventText(t, line.entry.event, view!.players, view!.state.formation)}
                  {line.entry.event.replacesEventId ? (
                    <span className="ml-2 text-sm text-muted">
                      {t("matches.timeline.corrected")}
                    </span>
                  ) : null}
                </p>
                {editable ? (
                  <Correction
                    activityId={activityId}
                    timeZone={timeZone}
                    view={view}
                    entry={line.entry}
                  />
                ) : null}
              </>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

async function Correction({
  activityId,
  timeZone,
  view,
  entry,
}: {
  activityId: string;
  timeZone: string;
  view: MatchView;
  entry: TimelineEntry;
}) {
  const t = await getTranslations();
  const { event } = entry;
  const { clock } = view.state;
  const isClock = event.tool === "clock";
  const keeper = isClock
    ? clock.keeper
    : event.tool === "score"
      ? (view.score?.keeper ?? null)
      : view.state.keeper;
  const limits = isClock ? clockLimits(view.entries, event.id) : null;
  const shown = isClock ? timeOfDay(event.at, timeZone) : clockText(entry.periodMs);
  const runs = clock.runs
    .filter((r) => r.period === entry.period && r.to !== null)
    .map((r) => `${r.from}-${r.to}`)
    .join(",");
  return (
    <details>
      <summary className={openerClass} data-testid="match-correct">
        {t("matches.timeline.correct")}
      </summary>
      <ActionForm action="match-event-correct" className="mt-2 flex flex-wrap items-end gap-2">
        <input type="hidden" name="activityId" value={activityId} />
        <input type="hidden" name="eventId" value={event.id} />
        <input type="hidden" name="tool" value={event.tool} />
        <input type="hidden" name="type" value={event.type} />
        <input type="hidden" name="payload" value={JSON.stringify(event.payload)} />
        <input type="hidden" name="at" value={event.at} />
        <input type="hidden" name="shown" value={shown} />
        <input type="hidden" name="runs" value={runs} />
        <input type="hidden" name="after" value={limits?.after ?? ""} />
        <input type="hidden" name="before" value={limits?.before ?? ""} />
        <input
          type="hidden"
          name="claim"
          value={String(keeper !== null && keeper !== WEB_DEVICE_ID)}
        />
        {/* Before the match there is no match time to change. */}
        {isClock || entry.period > 0 ? (
          <>
            <label className="space-y-1">
              <span className="block text-sm">
                {t(isClock ? "matches.timeline.clockTime" : "matches.timeline.at")}
              </span>
              <input
                name="time"
                defaultValue={shown}
                maxLength={8}
                autoComplete="off"
                className={`${inputClass} max-w-28 tabular-nums`}
              />
            </label>
            <button type="submit" className={buttonClass}>
              {t("matches.timeline.save")}
            </button>
          </>
        ) : null}
        <button type="submit" name="remove" value="1" className={secondaryButtonClass}>
          {t("matches.timeline.remove")}
        </button>
      </ActionForm>
    </details>
  );
}

const timeOfDay = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone, timeStyle: "medium" }).format(new Date(at));

async function Note({ activityId, note }: { activityId: string; note: MatchNote }) {
  const t = await getTranslations();
  const fields = (text: string, shared: boolean) => (
    <>
      <input type="hidden" name="activityId" value={activityId} />
      <input type="hidden" name="noteId" value={note.id} />
      <input type="hidden" name="occurredAt" value={note.occurredAt} />
      <input type="hidden" name="shared" value={String(shared)} />
      {text ? <input type="hidden" name="text" value={text} /> : null}
    </>
  );
  return (
    <div className="space-y-1" data-testid="match-note">
      {note.text ? <p className="whitespace-pre-line">{note.text}</p> : null}
      {note.audio?.status === "ready" ? (
        <audio
          controls
          preload="none"
          src={`/activities/${activityId}/match/notes/${note.id}`}
          aria-label={t("matches.notes.play", { seconds: note.audio.seconds })}
          className="h-10 w-full max-w-sm"
        />
      ) : note.audio ? (
        <p className="text-sm text-muted">
          {t(note.audio.status === "failed" ? "matches.notes.failed" : "matches.notes.processing")}
        </p>
      ) : null}
      <p className="text-sm text-muted">
        {note.mine
          ? t(note.shared ? "matches.notes.shared" : "matches.notes.private")
          : note.author
            ? t.rich("matches.notes.from", {
                person: () => (
                  <PersonName
                    key="author"
                    person={note.author!}
                    protectedLabel={t("protected.tooltip")}
                  />
                ),
              })
            : t("matches.notes.fromSomeone")}
      </p>
      {note.mine ? (
        <details>
          <summary className={openerClass} data-testid="match-note-edit">
            {t("matches.timeline.correct")}
          </summary>
          <div className="mt-2 space-y-2">
            <ActionForm action="match-note-update" className="space-y-2">
              {fields("", note.shared)}
              <label className="block space-y-1">
                <span className="block text-sm">{t("matches.notes.text")}</span>
                <textarea
                  name="text"
                  rows={3}
                  defaultValue={note.text ?? ""}
                  className={inputClass}
                />
              </label>
              <button type="submit" className={buttonClass}>
                {t("matches.notes.save")}
              </button>
            </ActionForm>
            <div className="flex flex-wrap gap-2">
              <ActionForm action="match-note-update">
                {fields(note.text ?? "", !note.shared)}
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  data-testid="match-note-share"
                >
                  {t(note.shared ? "matches.notes.stopSharing" : "matches.notes.share")}
                </button>
              </ActionForm>
              <ActionForm action="match-note-delete">
                {fields("", note.shared)}
                <button type="submit" className={secondaryButtonClass}>
                  {t("matches.notes.delete")}
                </button>
              </ActionForm>
            </div>
          </div>
        </details>
      ) : null}
    </div>
  );
}
