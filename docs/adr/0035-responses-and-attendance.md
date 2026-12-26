# 0035 — Responses and attendance: separate records, a roster by date, an offline outbox

**Status:** Accepted (P1.5).

**Context.** P1.5 lets members and guardians answer whether they are coming
to an activity, and leaders record who was there, also in a hall without
coverage. Answer links in calendar feeds (P1.11) and notifications (P1.7)
build on the answers; LOK-stöd reporting (Phase 2) on the attendance. Both
are personal data about children and must never reveal a protected member
(ADR 0022).

**Decision.**

- **Two records, not one.** `activity_responses` is intent (attending, not
  attending, a note to the leaders, who answered and when);
  `attendance_records` is fact (present, absent, excused; participant or
  leader; guest; who recorded it, when on the device, and the reason of a
  correction). One row per activity and person in each. An answer never
  becomes attendance by itself: the attendance screen suggests marks from
  the answers (attending → present, not attending → excused) and nothing
  is saved until the leader sends it (the app: amended by P3.34 below).
- **The roster is who was in the activity's groups on its start**
  (`group_memberships` valid at `starts_at`): members are participants, the
  other functions leaders. Someone who joined later or left earlier is not
  on it; their answers are kept and not counted. Answers are only accepted
  for people on the roster (participants, and since P2.7b leaders too: see
  "Leaders answer too"). Guests (not on the roster) must be
  active members of the club; their mark says so.
- **Response modes and deadlines.** `response_mode` (`none`, `optional`,
  `requested`; by kind: trainings optional, matches and meetings requested,
  other none) and `respond_by` on activities; a series has the mode and a
  deadline in minutes before each session, copied to its sessions and
  changed with the series rules of ADR 0034. Neither bumps `sequence` or
  `changed_at`: calendars do not show them. Until the deadline any answer;
  after it only "not attending" (illness), and withdrawing is closed.
  Cancelled activities keep their answers and take no new answers or
  marks; an activity that has ended takes no answers.
- **Who answers.** The member, and guardians with `sign_up` (full
  guardians hold every right); relatives with only `view_schedule` see the
  schedule without buttons. The policy (`activity.respond`) allows anyone
  who is a member of one of the activity's groups or a guardian with
  `sign_up` of one; the controller limits `personId` to the caller and
  those wards (404 otherwise), the service to the roster. A guardian's
  answer is recorded as on behalf of the ward in audit and history.
- **Who sees what.** Counts (attending, not attending, not answered,
  roster) for everyone who may read the activity, protected members
  included. Names of those attending for viewers who may read the group's
  roster, through the person presenter, so protected members are counted
  and never named for them. Notes only to leaders and to the person and
  their guardians. Leaders (`activity.responses.read`: those who manage
  the activity and `other_leader`, not physios) see every answer with its
  note; the group calendar carries the counts for those who manage.
- **The lock and corrections.** Leaders record from an hour before the
  start until `clubs.attendance_lock_days` (default 30) after it. Later,
  club managers and registrars correct, with a reason kept on the mark
  (`attendance.corrected` per mark). Attendance is never deleted (the app
  roles have no DELETE on the table).
- **Offline outbox and ordering.** The app's writes are TanStack Query
  mutations in one scope: while offline they pause, are persisted with the
  account's encrypted cache (ADR 0028) and run in order when online. Each
  carries an `Idempotency-Key` and the time it was made. The API needs no
  key store: its writes are **idempotent by content** (the same answer or
  mark again changes nothing and writes no audit event), so a resend after
  a lost response is harmless. Marks are ordered by the device's time
  (`recordedAt`, at most 7 days old and 5 minutes ahead of the server):
  an older mark than the stored one is not applied and comes back in the
  answer's `stale` list (the request succeeds for the others; one
  conflicting mark does not refuse a whole roster). Answers are ordered by
  arrival and the deadline is checked against the server's clock, never
  the device's. A refused write (deadline, lock) is shown in the app with
  its reason until dismissed.
- **Deleting and series changes.** An activity with answers or attendance
  cannot be deleted (`activity_has_responses`; cancel it). A series change
  that drops such a session cancels it instead of deleting it (ADR 0034
  amended); past sessions are never rewritten anyway.
- **Module boundary.** Responses and attendance live in the activities
  module (`attendance.*` files) rather than a separate `attendance`
  module: the delete check, series changes, the calendar counts and "My
  schedule" need them in the same transaction as the activities, and a
  separate module would need a dependency cycle.
- **"My schedule"** gets each person's answer in the same statement (a
  subquery on `activity_responses (person_id, activity_id)`, readable
  across clubs through an `own_read` policy for the actor and their wards)
  and whether the viewer may answer for them.
- **Grant rules in the country pack.** `CountryPack.grantRules` checks a
  recorded session: `se` has LOK-stöd's per-session rules (RF:s
  föreskrifter, version of 15 January 2023: at least 45 minutes, three
  participants aged 7–25 in the calendar year, a leader of 13 or more);
  `no` has none. The leaders see the codes as hints; reporting is Phase 2.
- **Events.** `activity.response.changed` and `attendance.recorded` (IDs
  only); P1.7 may tell leaders of a late "not attending". Answer links in
  feeds (P1.11) will call the same service as the API, with the deadline
  and roster rules above.

**Consequences.**

- **Retention** (decided after P1.5, [#18](https://github.com/SweRavn/ClubAdmin/issues/18)):
  answers and attendance are kept at least 12 months after the activity
  ended. The period is the club's `attendance_retention_months` (default
  12, at most 120; a club setting that no page sets yet), so a club that reports grants
  from its attendance can keep it as long as the grant rules require, and
  the default can change later without a migration of the data. The
  worker's `attendance:retention` job deletes both, club by club, through
  `app.purge_expired_attendance()`, the only way attendance is deleted (the
  app roles have no DELETE on it); the activities stay, and record history
  keeps the deleted rows for its own period (ADR 0017). Erasure
  (`privacy.erase_person`) already removes the notes on a person's answers
  and scrubs them from the history.
- Each write is on the phone's disk before the tap is over (2026-12-23), by
  itself in the account's encrypted store, until the API has answered. The
  cached queries and paused mutations are written at most once a second and
  discarded by an app update; a write they lack is put back in the queue at
  the next start. Signing out with unsent writes asks first.
- Guests are added on the web; the app takes attendance for the roster.
- Call-ups (inviting only some members to a match) came afterwards: with
  one, the roster's participants are those called up (ADR 0036,
  [#19](https://github.com/SweRavn/ClubAdmin/issues/19)).

**Amendment (P1.6b): leaders answer for participants.** Leaders of an
activity's groups (those who lead its activities, `canLeadGroupActivities`)
may set a participant's answer (`activity.respond`), from the answers table
on the web and the leader's list in the app: a parent calls to say the child
is ill. The deadline binds members and guardians only; leaders answer also
after it. The answer records the leader as `responded_by_person_id` (shown
as "answered by …") and is audited as `activity.response.set_by_leader`,
not on behalf of anyone. Leaders do not withdraw answers (the person or a
guardian does). Leaving out the note when answering keeps the current note;
`null` clears it, so answering again never loses a note.

## Leaders answer too (decided 2026-11-19, P2.7b)

Everyone called to an activity answers whether they are coming, in any
role and for every kind, when the activity asks for answers: the roster's
leaders (group roles with `group.lead`: coaches, team managers, …) answer
for themselves like participants (a guardian for a young leader with
`sign_up`). The summary counts participants as before and the leaders apart
(`counts.leaders`, an added field, ADR 0029); the leaders' list shows every
answer with the person's role; "My schedule" offers the answer to leaders;
the answer requests and reminders go to leaders who have not answered; a
leader's answer pre-fills their attendance mark. A call-up (ADR 0036) still
selects participants only; the leaders stay on the roster. Grant reports
read marks, not answers, and are unchanged.

Leaders are not given the participating role as well (considered and
rejected): a participating role (`group.participate`) means *participant*,
and places and waiting lists (only participating roles take a place),
grant reports (participants by age; a session needs a leader), attendance
statistics per member, call-ups and duty and car-pool quotas all rely on
that; a second group role per leader would also have to be kept in step.
*Who is asked* is separated from *the role on the roster* instead. In a
board or committee group where everyone is an equal member, the members
simply hold a participating role.

## Attendance is never lost (decided 2026-12-26, P3.34 part A)

In the app the marks were only in the screen's memory until "Save" was
pressed: going back, a killed app or a phone put away lost them. Now
(`apps/mobile/src/api/attendance-outbox.ts`):

- **Each tap is in the outbox, on the disk, before it is over**: one waiting
  write per activity, which a new tap joins. Every mark carries the time it
  was made and is sent with it as `recordedAt`; the write's own time is only
  used for marks an earlier version of the app stored. The write gets a new
  idempotency key whenever its content changes, and keeps it when it is only
  tried again.
- **It is sent 4 seconds after the last tap**, at once when the leader
  leaves the screen or the app, and when there is coverage. One write per
  activity is sent at a time; what is tapped meanwhile is the next one. A
  request takes at most 200 marks, so a larger group goes in parts.
- **Only a refusal ends a write.** No network, a 5xx, 401, 408 or 429 puts
  the marks back to wait, under what was tapped since, and they are tried
  again after a minute, at the next tap, when the app is opened and after a
  restart. Other outbox writes still give up after their retries and say so.
  A refusal is shown with its reason and the marks are undone. A mark in
  `stale` shows the newer value, and the row says so.
- **An answer is not shown as a mark.** With every tap saved, a prefilled
  "present" would look saved and not be. The app shows the answer beside the
  name, and a button marks everyone who answered yes and has no mark that
  this phone knows of. The API's `suggested` is unchanged.
- **Corrections after the lock** are collected on the screen and sent with
  their reason by a button, only those changed.
- After signing out nothing is sent any more, also not from timers and
  retries already running: the marks are erased with the account's store.

## Attendance without a fresh list (decided 2026-12-26, P3.34)

**An activity waits for attendance until everyone on its sheet has a mark or
it is locked.** `GET /groups/{id}/attendance` gives each session `unmarked`:
how many people on the roster, leaders too, that the viewer may see have no
mark; null once locked. `recorded` still means "any mark", so older apps are
unchanged, and an app whose server lacks the field uses the sheet it has, or
`recorded`. The app counts marks that wait on the phone as made and takes the
newer of the list and the sheet. A session that opened after the list was read
comes from the schedule. The list goes back as far as the club's lock
(`lockDays`).

**When attendance opens is one function**, `attendanceWindow` in
`packages/shared` (an hour before the start, until the club's lock). The API
decides with it. The sheet carries what the rule needs in `window` (start, lock
days, cancelled, and whether the viewer may record and correct), so the app
computes "open" by the time now instead of the answer it stored. Without
`window` (an older server) the stored answer is believed.

**The sheets are on the phone beforehand**: with the schedule, the app fetches
in the background those of at most 6 scheduled activities in the next 3 days
in the groups the person leads, at most hourly, and at once if the schedule
says that the activity moved. More would keep more names on the phone than are
needed. Someone who does not open the app in those days has no sheet.

**The server stays the judge.** What happens when the phone is wrong:

- *The clock is ahead or behind.* Each answer of the API carries the server's
  time (`Date`). A difference of more than ten seconds corrects when the sheet
  opens and the marks' `recordedAt`. A mark is never sent with a time later
  than now. If marks are refused for their times before the phone knew this,
  they are sent once more, corrected. The phone knows it only since the app
  started: without network its own clock is all there is, so the sheet may
  open too early or too late until then.
- *Not open yet* (`activity_not_started`: the clock, or the activity was
  moved later). The marks stay on the phone, the screen says so, and they are
  tried again every five minutes, at the next tap, when the app is opened and
  when the sheet opens. They keep the time they were made; if that is more than
  7 days ago when it opens, they are refused as today.
- *Moved earlier.* The phone opens the sheet by the old time until it has the
  new one; the marks are accepted.
- *Cancelled meanwhile.* The marks are refused with that reason, shown and
  removed: a cancelled activity has no attendance.
- *Locked meanwhile.* As before: refused with its reason.

## "Done" tells the parents of a child who did not come (decided 2026-12-26, P3.33)

A leader who has taken attendance presses "Done"; then, and never on a tap,
the guardians of a child who was expected and is marked absent are told
(`POST /activities/{id}/attendance/done`, permission
`activity.attendance.manage`). A slip of the finger tells nobody. It is off
until the club turns it on (`clubs.absence_notices`, a manager setting).

- **Expected** is someone on the roster (not a guest) who answered yes, or was
  asked to answer (`response_mode = requested`) and did not say no.
- **Only the mark "absent" tells.** "Excused" is known already. Someone not
  marked is unknown, not absent: nobody is told, and the page says how many
  are unmarked before "Done".
- **Only about children.** Never about anyone of age, as elsewhere. Where the
  birth date is unknown, someone with an active guardian counts as a child.
- **Who hears it:** the rule for the schedule. Each active guardian with
  `view_schedule` and `receive_messages` and an account, each for themselves,
  so in a split family both hear it and neither sees the other. Not the child
  and not the person who pressed. A child nobody is told about is named to
  the leader, who calls. The leader is not told which guardians hear it.
- **Once.** What has been told is kept on the mark (`guardians_told`,
  `guardians_told_at`). Pressing twice, or two leaders pressing, tells once
  (the marks are locked). If the mark is corrected to "present" and "Done" is
  pressed again, the guardians are told that the child came after all; marked
  absent once more, they are told again. Changed to "excused": nothing.
- **From the start until 24 hours after the end** (`ABSENCE_NOTICE_HOURS`).
  Later the news helps nobody. A cancelled or locked activity tells nobody.
- **The notice** (`attendance.absent`, `attendance.arrived`) names neither the
  child nor the place, also not in the email: it can be read on a locked
  phone. It follows the person's settings for the schedule. An email goes at
  once, not in the daily one. Quiet hours hold the push, except while the
  activity is still going on, when a missing child matters most. Unlike other
  notices about an activity it is not dropped because the activity started.
- **Protected identity:** the text never names anyone, and names on the page
  go through the presenter.
- **Audit and retention:** one event `attendance.guardians_told` per press
  that told somebody (IDs only). What was told is part of the mark: it is
  deleted, erased and exported with it. The setting's change is audited with
  the club's settings.
- `GET /activities/{id}/attendance` gives those who lead the activity
  `absenceNotices` (counts, and whom nobody hears about) when the club has it
  on. Older apps ignore it.
- **"Done" in the app** (P3.34) says the same as on the web before it is
  pressed. Pressing it first sends the marks that wait on the phone; while
  one is unsent, on its way or refused, nobody is told and the screen says
  why. It needs a connection and never goes through the outbox: a notice sent
  by itself hours later would be wrong. Two quick taps are one request.
