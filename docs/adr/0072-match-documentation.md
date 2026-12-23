# 0072 — Match documentation: one match, one clock, and tools that share them

**Status:** Accepted (the maintainer's decisions of 2026-12-22); built in
P3.22. Builds on ADR 0034 (activities), ADR 0035 (attendance and the
offline outbox), ADR 0028 (the mobile app) and ADR 0025 (authorization).
The Phase 4 match reports and tournaments use it.

**Context.** A coach wants to see during a match how long each player has
played, and to substitute in a second or two while watching the pitch. Other
needs concern the same match: starting and stopping the clock, a spoken
note to bring up at the next training, keeping the score, filming. As
separate small apps, each would have its own match, squad and clock, and
"the goal in minute 34" would not be the same moment in the film as in the
substitutions. Sports halls and pitches often have no network.

**Decision.**

1. **Tools are built in, in one frame.** Match documentation
   ("Matchdokumentation") is a function of Laganda on activities of kind
   `match`. Tools (playing time, notes, score, film) are screens and code in
   the same web and mobile apps, not separate apps or web views. A tool is
   an entry in a registry in `packages/shared` (`MATCH_TOOLS`): its key, its
   event types with their Zod schemas, the permission to record and the
   permission to read each type, and which sports it suits. A club turns
   tools on and off. Outside developers adding tools of their own (sandboxed
   web views) is a later decision; nothing here depends on it.

2. **One match record, an event log.** An activity has at most one
   `match_records` row. Everything that happens is an event in
   `match_events` (kick-off, end of period, substitution, note, goal):
   the ID is made on the device (UUIDv7), and it has the time it happened,
   the tool, the type and a payload of IDs and numbers. Events are never
   changed: a correction is a new event that replaces or voids another.
   What the screens show (who is on the pitch, minutes per player, the
   score) is computed from the events by one pure function per tool in
   `packages/shared`, the same code in the app and the API.

3. **One clock, from time stamps.** The clock is not a counter. It is the
   events `period_started`, `clock_stopped`, `clock_resumed` and
   `period_ended`; the time shown is computed from them and the device's
   clock. A locked phone, a closed app or a flat battery therefore loses no
   time. Every tool places its events on this clock, so a film's position is
   the event's time minus the time the recording started.

4. **Recording never needs a network.** The match, the squad and the
   formations are on the device before the match (prefetched the day
   before and when the activity is opened). Events go to local encrypted
   storage first and then to the outbox (ADR 0035); sending the same event
   again changes nothing.

5. **Several devices.** Devices with a network follow each other through the
   existing realtime channel. Without one, each records on its own and they
   are merged when they connect:
   - each batch carries the device's current time, so the server corrects a
     device whose clock is wrong before it orders the events;
   - **one device keeps the clock** at a time (whoever started the match;
     another can take it over). Clock events from a device that was not the
     keeper are kept but not used, and shown to the keeper to accept;
   - two devices that both record substitutions for the same team: the
     same, one keeper per tool. Notes, and films, have no keeper.
   Direct phone-to-phone synchronisation without a network is left out.

6. **Sports and formations are data.** A *sport format* says how a match is
   divided (halves, thirds, quarters or sets, their length, whether the clock
   stops), how many are on the pitch, whether playing time counts in minutes
   or in sets, and which pitch is drawn. A *formation* belongs to a format:
   positions with a name, a short label and a place on the pitch (`x`, `y`
   from 0 to 1). Those we ship are files in the repository with exactly the
   schema of a club's own. A club copies them or creates its own; a team's
   coaches can create formations for their team. A match keeps its own copy
   of what it used, so later changes never alter an old match.

7. **Playing time is for the coaches only.** Reading and recording playing
   time and line-ups needs `group.playing_time.manage`, which the templates
   head coach and assistant coach have. Team managers, club managers,
   players and guardians do not see it, and a group's owners do not get it
   through ownership. A club can give the permission to another role
   (ADR 0046), which is audited. The other tools do not leak it: a person
   who keeps the score gets the clock and the score, not the line-up.
   **The exception the law requires:** playing time is personal data, so a
   person's own export (GDPR article 15, P1.8b) contains their own minutes.
   There is no other view of it.

8. **Notes belong to who made them.** A note (spoken, at most 60 seconds, or
   written) is read by its author only, who may share it with the team's
   coaches. Notes are deleted 180 days after the match, or earlier by the
   author. The recording screen says not to record health information.
   Recordings are not transcribed.

9. **Film and score are tools of their own, later.** Score comes as the
   second tool (P3.22 part C) and later feeds match reports and tournaments.
   Filming records on the device without a network and uploads on Wi-Fi
   afterwards; its storage cost, the consents of those filmed (mostly
   children), opponents and players with protected identity need an ADR of
   their own (Phase 4, with streaming).

**Consequences.**
- The app gets native modules (microphone, keep the screen on), which need a
  new store build (ADR 0028).
- An event log means more rows than a table of totals: a match gives some
  hundred events. Season summaries read a derived table with one row per
  player and match, rewritten when a match's events change.
- Clubs that do not stop the clock get gross time, as the referee's watch
  shows. That is a setting of the format, not an error.

**Alternatives considered.**
- *Separate apps per tool:* own logins, squads and clocks; rejected above.
- *Totals saved by the app at the end:* simplest, but a crash loses the
  match, corrections cannot be traced and other tools have nothing to
  attach to.
- *Merging two devices' clocks automatically:* gives plausible but wrong
  times when both are offline. One keeper is easy to understand.

## As implemented, part A (P3.22, 2026-12-22)

- **Migration 0086** has the tables of `docs/domain-model.md`, "Match
  documentation". An event's payload names rows of `match_people`, never
  person IDs: merging duplicate people moves one column, erasure empties it.
- **Keeping the clock is events too.** Taking over the clock or a tool,
  accepting or ignoring what another device recorded, and voiding are events
  in the same log, so they work without a network. There is therefore no
  endpoint of its own for the keeper; a take-over is audited when the server
  stores it.
- **`match_events` and `match_playing_times` have no record history:** the
  first is never changed, the second is derived from it.
- **A formation has exactly as many positions as the format has players on
  the pitch.** Its names are translated for the shipped ones; copying one
  gives the texts in the user's language, which are then the club's own.
- **The format is chosen until the match starts;** after that the answer is
  `409 match_started`.
- **Off and on:** `clubs.match_playing_time` (on by default), one tap in the
  club's settings.
- **Retention:** `app.purge_expired_attendance` deletes the minutes, the
  line-up events and the people of a match with the attendance; the format
  and the clock stay.
- **The app is locked to portrait** (ADR 0028), so the landscape layout is
  seen on tablets only. The phone writes its log to encrypted storage at
  most once a second, as the outbox does: an app killed within a second of a
  tap can lose that tap.
- **The seed** has its matches in IK Norrbacka's P2012; SVK has no football
  team born 2015.

## As implemented, part B (P3.22, 2026-12-22)

- **Notes are rows in `match_notes`, not events** (this changes decision 2's
  "note"): the author changes and deletes them, and an append-only log keeps
  everything. They need no match record, so a club can have notes without
  playing time. The tool is in `MATCH_TOOLS` with no events of its own and no
  keeper; the clock belongs to the tools that have one.
- **A recording** is AAC in an MPEG-4 file, at most 60 seconds and 2 MiB. On
  the phone it lies in the account's encrypted store, as a file only while it
  is recorded, sent or played; files left by an app that was closed are
  deleted at the next start, and the recording itself once the server has it.
  It is scanned before anyone can hear it. An upload that never arrives is
  given up after 14 days.
- **No record history for notes,** since it would keep what the author
  deleted. Sharing a note is audited, without its text.
- **Off and on:** `clubs.match_notes` (on by default).
- **Corrections** are made with the same functions in the app and on the web
  (`packages/shared/src/matches/timeline.ts`): substitutions by the period's
  clock, the clock's own events by the time of day and never past the clock
  events around them. While the match runs only the phone that keeps it
  corrects it. On the web a correction takes the tool over (one device ID for
  the web), once the match is finished.
- **What happened in the match must be within a day of it;** taking over,
  accepting, ignoring and taking back may be done any time afterwards.
- **The season** defaults to the team's, else the calendar year, and reads
  `match_playing_times` only.
- **The web records no sound:** its microphone stays blocked
  (`Permissions-Policy`). Recordings are played there.

## As implemented, part C (P3.22, 2026-12-22)

- **The score** is `score` in `MATCH_TOOLS` with one event of its own,
  `scored` (which team, and one to nine points; the app offers one, two and
  three in basketball, else one), and one pure function (`matchScore`). It
  gives the total, each period's score and the sets won. It never says who
  scored: that would be a person in the answer of whoever keeps the score.
- **The frame held.** Neither the clock, the event table nor the playing time
  tool changed; the migration adds a club setting (`clubs.match_score`) and a
  permission. What changed is the app's screen: one phone can keep the clock
  and the score while another places the players, so each tool is followed or
  taken over by itself. Before, a screen that followed the clock could not
  substitute.
- **`group.match_score.record`** is given to head and assistant coaches and
  team managers. A club gives it to others, such as a parent, with a role of
  its own in the group. Owners appoint those who have it; owning a group does
  not give it.
- **Whoever only keeps the score** gets a screen with the clock and the score.
  Being first at the match, they choose the sport alone; the match then has
  the team's last formation, or the sport's first, which the coach changes.
- **The result stays with the match** and is read by those who have a match
  tool. Showing it to members, in match reports and in tournaments belongs to
  the Phase 4 packages.

## Changes after the first use (2026-12-23)

- **A position's list holds everyone who can be there**: "Empty" first (when
  someone has the position), then the bench, then the players on the pitch.
  Choosing one of those lets the two change places; to a position nobody
  has, the player moves and leaves the old one empty. Neither stops anyone's
  time. The separate "change places" and "take off" links are gone; holding a
  player and tapping another still changes their places.
- **The formation in use is on the button that changes it**, first below the
  pitch, during the match too. Everyone keeps their position where the new
  formation has it; the rest are placed from one's own goal outwards.
- **A tap is on the disk before it is over** (decision 4). The app's cached
  queries are written at most once a second, so a substitution made just
  before the app died was lost. A match's unsent events and notes are now
  also written at once, by themselves, to the same encrypted store, and go
  before the cached queries after a restart. They also survive an update of
  the app, which discards the cached queries.
