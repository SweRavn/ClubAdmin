# 0066 — Automations and applets: declarations without code, a curated trigger catalogue, closed actions, run as the installer

**Status:** Accepted (2026-12-12, P3.18; maintainer's decisions of
2026-12-08). Amends ADR 0039 (the category "Från föreningen") and ADR 0052
(the task kind `automation`).

**Context.** Clubs repeat the same small chores by hand: a welcome letter
to every new member, a task for the registrar when someone joins the
board, a friendly word a week after an invoice falls due. Before P3.18
nothing in ClubAdmin said "when this happens, do that", and there was no
welcome message at all. The system already had what such reactions need:
about ninety domain events written through the outbox in the same
transaction as the change (payloads with IDs only), time-based jobs in the
worker, notifications (ADR 0039), announcements (ADR 0053), group chats,
assigned tasks (ADR 0052) and documents with audiences (ADR 0049). Plugins
(ADR 0051) are trusted code installed by the operator; untrusted code waits
for the out-of-process transport (#23). The scope is
`docs/prompts/P3.18-automations-and-applets.md`.

**Decision.**
1. **Applets are declarations, not code.** An applet is a versioned JSON
   manifest (`AppletManifestSchema`, `packages/shared/src/domain/automations.ts`):
   a trigger from the catalogue with its filters, conditions from a closed
   list (`in_group`, `not_in_group`, `age`, `has_role`), up to ten steps
   from a closed list of actions, texts in sv, en and nb, and up to twenty
   parameters the installer fills in (text, Markdown, yes/no, a group, a
   role, documents, an offset in days, a weekday, a day of the month, a
   time). Templates are ICU messages with the trigger's variables only
   (and `plural`/`select`) and Markdown bodies. No scripts, no expressions,
   no outbound HTTP, no email to outside addresses, no actions that change
   data. A manifest that uses anything outside the catalogues, a variable
   the trigger does not offer or a parameter it does not declare is
   refused (`manifestProblem`). Code is plugins (ADR 0051, #23).
2. **The package model** (migration 0075):
   - `applets` (global, RLS through `app.can_read_applet`, ADR 0023): a
     key, the publishing club (null for official ones), the status
     (`private`, `submitted`, `approved`, `rejected`, `withdrawn`,
     `blocked`) and the trigger key. Official and approved applets are read
     by everyone, a club's own only by that club.
   - `applet_versions` (global): the manifest as `jsonb` with its SHA-256,
     semver, immutable once written; the review note and reviewer.
   - **Official applets** live in the repository under
     `applets/<name>/applet.json` with keys `clubadmin.<name>`, reviewed in
     pull requests like code. The API checks and loads them when it starts
     (`loadOfficialApplets`); a broken one fails the start. A changed
     manifest needs a higher version, added beside the old ones, so a
     self-hosted installation gets them with its next deploy.
   - **A club's own applets** are built in the editor and stay private.
     Offering one to the catalogue is a choice: it becomes a review case
     for operators, who approve it (listed for all clubs with the
     publishing club named), reject it or ask for changes with a note, and
     can **block** an applet later, which pauses every installation of it.
     A rejected or withdrawn applet stays installed where it was.
   - **Installations** (`automation_installations`, club-owned): a pinned
     version, the parameter values (texts and IDs of groups, roles and
     documents only), on or off, a name, the person it runs as, and why it
     is paused (`permission_lapsed`, `failures`, `blocked`,
     `not_entitled`). A newer version is offered as an update with what
     changed; nothing updates by itself.
   - Export and import of a manifest as a file is left for later (#34).
3. **Triggers are a curated catalogue, not raw events**
   (`AUTOMATION_TRIGGERS`): each has a key, a category, its subject (a
   person, payment, invoice, claim, event, activity, document or the
   club), the variables it offers, its filters, the permission an
   installer needs to use it and whether it repeats. Labels and help texts
   come from the `automations` namespace in sv, en and nb. Three kinds:
   - **Event triggers**, mapped from domain events by the outbox handler
     `automations` in the worker: a new member, a member leaving, someone
     added to a group (new event `group.member.added`), a role given, a
     join request approved, a person turning 18, a waiting-list offer or
     admission, a payment received, an expense claim, an event
     registration, a cancelled activity, a document published or waiting
     for a signature.
   - **Date triggers**, "N days before or after" a date the system knows
     (an invoice's due date, a background check's expiry), N from 1, 7, 14
     or 30 days.
   - **Schedules**: every week on a weekday or every month on a day, at a
     time in the club's time zone.
   Both kinds of timed triggers are raised by `automations:timed` every 15
   minutes, club by club, from the date column's index. Triggers left from
   the first catalogue (P3.19's watched sources, a leader lacking a
   required check, grant deadlines) are #33; "Ledare utan giltigt utdrag"
   is therefore built on the expiry date for now.
4. **Actions are a closed list**, each done through the owning module's
   exported service: `message` (to the subject, or a child's guardians as
   notifications do), `notify` (the holders of a role or the owners of a
   group), `announcement` (a draft by default, or sent), `chat_post` (the
   club speaking in a group's own channel: chat messages of kind `club`,
   no sender), `task` (ADR 0052, kind `automation`, about the subject, for a
   person or a role's holders, due relative to the trigger) and `wait` (the
   next step after hours or days, or the next day at a time). A message
   may attach up to ten documents from the archive; their audience is
   checked for the recipient.
5. **Messages.** A message step writes `automation_messages` (club-owned):
   the club's texts with the variables unfilled, the run, whom it is about
   and the documents. The notice links to `/me/messages/{clubId}/{id}`
   (web and app), which renders the text for the reader
   (`GET /me/automation-messages/{clubId}/{messageId}`): variables are
   filled when read, names through `PersonVisibility` for the reader, in
   their language when the applet has it, else the club's. Names are never
   stored in a manifest, an installation, a run or a message.
6. **"Från föreningen"** is a new notification category `club`. Messages
   follow the person's settings (`automation.message`), except the welcome
   (`automation.welcome`, one per membership), which is emailed whatever
   the settings (maintainer decision 3). A `notify` step's notice to role
   holders or group owners (`automation.notice`) and the notice that an
   installation was paused (`automation.paused`) are in `club_admin`.
7. **Who an automation acts as.** An installation runs as the person who
   installed or last changed it. Every run checks first that the club is
   entitled, the installation is on, and that person still holds
   `club.automations.manage`, the trigger's permission and each action's
   own permission (for example `club.announcements.send`). If not, the
   installation is paused with the reason and the club's managers are
   told. A run happens in one tenant transaction as that person, audited
   as `automation.run` on their behalf. Runs are carried out by the job
   `automations:run` **in the API process** (as member imports and
   exports, ADR 0033), because the actions go through the API's module
   services; the worker inserts the runs and wakes it.
8. **Safety rails.**
   - **Idempotency:** one run per installation and occurrence
     (`automation_runs.occurrence_key`, unique per installation), so a
     retried event or job never acts twice.
   - **No chains:** everything a run writes carries
     `outbox.events.caused_by = automation:<run id>` (from the setting
     `app.caused_by`), and the handler ignores such events (depth 1).
     Bulk changes (imports, roll-overs) mark their events `bulk:…` and
     reach only installations whose installer turned that on.
   - **Limits:** a run that would reach more than 50 people waits for a
     manager's confirmation; at most 500 runs per club and day (beyond it
     `daily_limit`); three failures in a row pause the installation.
   - **Preview and test:** the editor renders a message as a chosen person
     would get it without sending; "Testa" sends it, with its documents,
     to the editor only (reason `test`).
   - **The run log** (`automation_runs`): when, the subject by ID (shown
     through the presenter), the status (`scheduled`,
     `waiting_confirmation`, `done`, `skipped`, `failed`) and a reason
     code. Runs and messages are logs without record history (listed in
     `history-exclusions.ts`) and deleted 90 days after the run started by
     `automations:retention` (maintainer decision 5).
9. **Protected people and children.** A message to a protected person
   themselves is sent; a step that would show them to others (a chat
   greeting, an announcement naming them, a task about them for someone
   who cannot see them) is skipped as `skipped_protected`. A chat greeting
   naming a child is posted only in the child's own group's channel
   (`skipped_child_channel` otherwise). Health, dietary needs,
   background-check details, personal identity numbers and contact details
   are never variables; the background-check trigger offers the expiry
   date and the person, never a result (ADR 0051 decision 6).
10. **Built-in reminders stay built in.** Reminders that rules or the law
    require (background checks, grant deadlines, invoice reminders) belong
    to their features and cannot be switched off by an automation, which
    can only add to them.
11. **The first official applets:** "Välkommen till föreningen"
    (`clubadmin.welcome-club`), "Välkommen till gruppen"
    (`clubadmin.welcome-group`, with an optional chat greeting, off by
    default), "Ny styrelseledamot" (`clubadmin.new-board-member`: a task
    for the registrar, a welcome with the governing documents), "Påminn om
    förfallen avgift" (`clubadmin.overdue-fee-reminder`), "Utdrag går snart
    ut" (`clubadmin.background-check-expiring`) and "Veckobrev"
    (`clubadmin.weekly-letter`, an announcement draft every Monday). Each is
    rendered in sv, en and nb by a test.
12. **Permissions and entitlement.** `club.automations.manage` (in the
    club manager template) installs, changes and builds applets and reads
    the run log. Operators review with **`ops.applets.review`**: the prompt
    named it `platform.applets.review`, but operator permissions are
    `ops.*` (`ops.plugins.manage`, `ops.backup.read`), and the review pages
    are under `/ops/applet-reviews` beside the other operator pages.
    Operators see manifests and texts, never a club's data. Automations
    are the feature `automations` of the plans that include it when
    billing is on, checked through the `entitlements` service at every
    run; with `BILLING_ENABLED=false` they are always available.

**API** (`/api/v1`): `GET /automations/triggers`; `GET /applets` (the
catalogue, keyset); `GET|POST /clubs/:clubId/applets[/:appletId]`,
`POST …/versions`, `…/submit`, `…/withdraw`;
`GET|POST|PATCH|DELETE /clubs/:clubId/automations[/:automationId]`,
`POST …/preview`, `POST …/test`, `GET …/runs`,
`POST …/runs/:runId/confirm`; `GET /ops/applet-reviews[/:appletId]` and
`POST /ops/applet-reviews/:appletId/decision`;
`GET /me/automation-messages/:clubId/:messageId`. "Mina uppgifter"
(`GET /me/tasks`) returns whom an automation's task is about (`about`,
through the presenter; migration 0076 adds `about_person_id` to
`app.my_tasks`).

**UI.** Web: Administration → Automatiseringar (each installation as a
sentence, "När en ny medlem går med → Välkommen till föreningen", on or
off with one tap, ADR 0055), an automation's page (settings with a preview
in each language, "Testa", the run log, updating to a new version,
removing), the catalogue with categories and search, the editor in three
steps När, Om and Gör, the operators' review queue with a diff against the
previous version, and a member's message page. App: the list with on or
off and the run log for managers, the message page, and the task's
subject in "Mina uppgifter"; applets are built on the web only.

**Consequences.**
- No request gets slower: an event finds its installations in the worker
  with one lookup on (`club_id`, `trigger_key`) among the enabled ones,
  and timed triggers start from the club and the date column's index.
- Club-written applets are safe to run in a multi-tenant service with
  children's data because they can only do what the closed lists allow,
  with the permissions of a named person, audited.
- A new trigger needs its occurrence in the worker
  (`apps/worker/src/tasks/automations.ts`), its entry in the catalogue,
  its labels in three languages and tests; a new action needs the owning
  module's service, its permission and a review of what it may reveal.
- Left for later: the deferred triggers (#33); export and import of
  manifests and the list of automations in the notification settings
  (#34).

## Amendment (P3.19 part A, ADR 0067, 2026-12-12)

- New trigger `watch.item` (category `sources`, subject the club, filters
  `source` and `keyword`, variables `item.title`, `item.summary`,
  `item.link`, `source.name`, permission `club.watches.read`), mapped from
  `watch.item.new`; one of the triggers deferred in #33.
- New parameter kind `watch_source`, checked against the club's
  subscriptions.
- In an `announcement` step, an optional group parameter left empty means
  the whole club (the official applet `clubadmin.forward-federation-news`
  lets the club choose a group or none).

## Amendment (P3.8, ADR 0068, 2026-12-12)

- New event trigger `cash_desk.contribution_paid` (category `money`,
  subject a share of a contribution, the new subject type
  `cash_desk_contribution`, about the payer when one is chosen, else the
  person; filter `group`; variables `person.givenName`, `club.name`,
  `group.name`, `link`), mapped from the domain event of the same name.
- New date trigger `cash_desk.contribution_due`: the unpaid shares of an
  open contribution N days before or after its due date (filters `group`
  and `offset`, variables as above plus `date`). The trigger config gains
  **`offsetBefore`** (a boolean or a `boolean` parameter): the days are
  before the date, not after it; occurrences carry it so an installation
  only matches its own side. `automations:timed` reads the shares from the
  open contributions' due date index (`cash_desk_contributions_due_idx`).
- Both need **`club.cash_desks.manage`** to install and on every run,
  besides `club.automations.manage` (maintainer's decision of 2026-12-13,
  #39). Decision 7 checks permissions in the club: the treasurer, who
  reaches every cash desk, installs them, and the built-in Treasurer
  template gains `club.automations.manage` (migration 0079 adds it to
  existing clubs' built-in treasurer roles). Installing still needs every
  permission the applet needs, so the treasurer installs only automations
  within their own area. A team's keepers keep their desk through group
  roles (`group.cash_desk.manage`); a keeper installing an automation for
  their own desk only waits for group-scoped automations (P3.10). The link of a
  contribution's occurrence leads to "Avgifter och betalningar".
- The official applet `clubadmin.cash-desk-contribution-reminder`
  ("Påminnelse om lagbidrag"): a message to the payer (a child's
  guardians, as notifications do) a chosen number of days (default 3)
  before or after the due date, for one team or every team with a cash
  desk. It adds to the keepers' own reminder (once a day), which stays
  built in.

## Amendment (P3.10 part B, 2026-12-25): one group's automations, #33 and #34

Closes [#33](https://github.com/SweRavn/Laganda/issues/33) and
[#34](https://github.com/SweRavn/Laganda/issues/34). Migration 0123.

**For one group.** `automation_installations.group_id` amends decision 7.
- Each trigger says whether it can be a group's and what that takes there
  (`groupPermission`: `group.lead`, or `group.cash_desk.manage` for the
  contributions). `group.automations.manage` (derived from `group.lead`,
  never on behalf of someone, never in a collection) or the desk's keeper
  opens the group's page; the trigger's own permission is asked besides.
- It takes only what happens in the group or below it. It may message the
  person it is about, tell the group's owners, draft an announcement to the
  group, and wait. Anything that would reach others (`club`, a role, a chat,
  another group, the club's documents) is refused when it is installed
  (`automation_group_scope`) and checked again at every run. A group setting
  left open is the group itself.
- It runs as the leader who installed it and pauses when they no longer may.
  The club's managers see it and can turn it off without taking it over;
  turning it on or changing it needs what installing it needs. When it is
  paused its installer is told, as the club's managers are.
- At most 10 per group, besides the club's 50. The daily limits stay per club.

**A permission is asked through its policy.** `Holds` asked whether a role
held the trigger's permission by name. Several (`club.background_checks.read`,
`club.expenses.read`) are derived from others, so nobody could install those
applets, the official "Utdrag går snart ut" among them. They are now
evaluated as an endpoint's permission is.

**New triggers.** `group.leader.added_without_check` (event),
`background_check.missing_before_season` and `grant.deadline` (dates), with
the official applet "Påminnelse om bidragsansökan". The first is not known
from the event of a new member alone: the club's rules decide which roles
need a check. The worker therefore asks only clubs where an automation wants
to know, and the API's jobs (`automations:leader_added`, `automations:dates`)
answer through the background-check, season and plugin modules as events with
IDs. What a check said is never in them, nor in a run's log for those who may
not read checks.

**Applets as files.** A version is downloaded as its manifest. A file is
untrusted: at most 128 KB, validated as an own applet is, refused if it names
groups, roles or documents by ID, given a key under the club's prefix, and
kept as a private draft (`needsReview`) that can neither be installed nor
offered until someone who holds everything it needs has read that version and
approved it. The approval names the version, so a newer one is read too.

**"Från föreningen" lists the automations.** The notification settings (web
and app) name the enabled automations that message the reader or the children
they receive messages for, by club; a group's only for those in the group.
`app.my_message_automations()` reads them club by club, starting from the
memberships of the reader and their children. They have an endpoint of their
own, `GET /me/message-automations`: the settings never wait for them, and are
shown also when it does not answer.
