# Domain model (core)

This covers the core that everything else depends on: people, accounts, clubs,
groups, memberships, roles, guardianship, waiting lists and protected identity.
Feature modules (activities, chat, finance, …) document their own entities in
their prompts and extend this file.

## Key ideas

1. **A person exists once in the system.** One human = one `person` row, no
   matter how many clubs they belong to. Identified internally by a generated
   ID, never by email (ADR 0020).
2. **Email is the login, and only people who log in have one.** A login email
   is unique across the whole system. Children without a login have **no email
   at all**; their guardians are contacted instead.
3. **Everything a person *is* in a club is a relationship** with a validity
   period: membership, role, group function, employment, guardianship.
   Ending a relationship sets `valid_to`; history is kept (needed for LOK-stöd,
   annual reports, audit) until the retention period expires.
4. **Clubs see only what they need.** A club sees the person's profile fields
   that the person (or guardian) has shared with it.
5. **Groups, not just teams.** Clubs organise themselves differently: teams,
   training groups, age groups, sections, committees. All are `groups`
   (ADR 0019). The UI label is configurable per club and kind ("Lag",
   "Träningsgrupp", …).
6. **Protected identity overrides visibility everywhere** (ADR 0022). Every
   API response that mentions a person goes through one visibility service.

## Entity overview

```mermaid
erDiagram
  ACCOUNT |o--|| PERSON : "logs in as (optional)"
  PERSON ||--o{ CLUB_MEMBERSHIP : has
  CLUB ||--o{ CLUB_MEMBERSHIP : has
  CLUB ||--o{ GROUP : has
  GROUP ||--o{ GROUP : "parent of"
  GROUP }o--o{ GROUP : "collection of (group_collection_members)"
  CLUB ||--o{ SEASON : has
  GROUP ||--o{ GROUP_MEMBERSHIP : has
  PERSON ||--o{ GROUP_MEMBERSHIP : has
  GROUP ||--o{ WAITLIST_ENTRY : has
  PERSON ||--o{ WAITLIST_ENTRY : "queues in"
  PERSON ||--o{ CLUB_ROLE_ASSIGNMENT : holds
  CLUB ||--o{ CLUB_ROLE_ASSIGNMENT : grants
  PERSON ||--o{ GUARDIANSHIP : "is guardian in"
  PERSON ||--o{ GUARDIANSHIP : "is ward in"
  PERSON ||--o{ CLUB_PROFILE : "shares with club"
  CLUB ||--o{ CLUB_PROFILE : sees
  CLUB ||--o{ EMPLOYMENT : employs
  PERSON ||--o{ EMPLOYMENT : "employed as"
  PERSON ||--o{ CONSENT : gives
  PERSON ||--o{ CALENDAR_FEED : owns
  CLUB ||--o{ LOCATION : has
  CLUB ||--o{ ACTIVITY_SERIES : plans
  ACTIVITY_SERIES ||--o{ ACTIVITY : "has sessions"
  ACTIVITY }o--o{ GROUP : "for (activity_groups)"
  LOCATION |o--o{ ACTIVITY : "takes place at"
  CLUB ||--o| SUBSCRIPTION : "billed by (optional)"
```

## Entities

### `people` (global)
`id` (UUIDv7), `given_name`, `family_name`, `birth_date` (age rules: LOK,
child protection, consent age; unknown for people who signed up themselves
until onboarding asks, P1.1), `gender` (optional, some grant reports),
`personal_identity_number` (optional, encrypted, country-specific format,
stored as `<country>:<normalised number>` ciphertext),
`personal_identity_number_hash` (keyed blind index for finding duplicates),
`protected_identity` (bool, see below), `phone`, `address` (both optional;
address is never stored for protected persons, check constraint),
`deceased_at`, `anonymized_at`, `merged_into_person_id` (set on a merged
duplicate), `created_by_person_id`.
**No email column.** Email belongs to the account.

### `accounts` (global, optional per person)
Login identity: `person_id` (unique), `email` (unique, case-insensitive,
stored normalised: trimmed, lower-case), `email_verified_at`, `idp_subject`,
`locale`, `time_zone`, `theme`, `notification_settings`, `same_colours` (the
product's colours in all clubs, P3.32).
No password data (that lives in Zitadel).
- One account per person, one person per account.
- Changing email requires verifying the new address; the old address is
  notified. The new address waits in `pending_email` (with
  `pending_email_id`, `pending_email_expires_at`, `pending_email_attempts`)
  until the six-digit code emailed to it is entered; the code is derived
  from `pending_email_id` and stored nowhere (ADR 0057). Only the person
  changes their login email; registrars change phone and address only.
- A guardian's email can never be attached to a child: uniqueness makes this
  impossible, and there is no "contact email" field on persons to put it in.

### Children without login, and giving them one later
- A guardian adds a child via **"Add child"**: name, birth date, optional
  personal identity number. This creates a `person` with no account and a
  `guardianship` (`kind = parent`) to the creator.
- The second guardian is **invited by email** to become guardian; they accept
  with their own account. A club manager or registrar can also confirm or add
  guardianships (e.g. from a paper application).
- The second guardian's invitation is a `guardian_invitations` row
  (`ward_person_id`, `invited_by_person_id`, `email`, `token_hash`, `kind`,
  `rights`, `expires_at`, `accepted_at`, `accepted_by_person_id`,
  `guardianship_id`, `revoked_at`); accepting creates the guardianship.
  An invitation sent by a club when it adds or imports a member (P1.3b)
  also has `club_id` (the email names the club and why; the club's managers
  and registrars see it) and, for linked kinds, the club's `consent_note`;
  the guardianship it creates is recorded by that club. Whoever accepts
  with the invited email becomes the guardian, with an existing login or a
  new one: a child is never linked to an existing account automatically.
- Duplicates (both parents created the same child) are merged by a guardian
  of both, or by a club manager for two members of their club; matching on
  birth date + name or personal identity number. Merges are audited and
  reversible for 30 days (`people_merges`: kept and merged person, who
  merged, `undo_until`, `undone_at`, and every moved or ended reference).
  The duplicate's relationships move to the kept person; where the kept
  person already has the same open relationship, the duplicate's is ended.
  The duplicate stays as a stub with `merged_into_person_id`. A person with a
  login cannot be merged away (merge into them instead). A club manager's
  merge (with a second factor) moves the global rows and the rows of that
  club only; the duplicate's rows in clubs the manager cannot see stay with
  the stub, and the families merge them as guardians of both (by design,
  [#5](https://github.com/SweRavn/Laganda/issues/5)).
- **Duplicate detection** (P1.3) is computed, never stored: same birth date
  and family name (`people_duplicate_idx`) or the same personal identity
  number hash (`people_pin_hash_idx`). For a guardian
  (`GET /me/duplicates`, `app.family_duplicate_candidates()`): pairs of one
  of their wards and another ward of theirs or of their full co-guardians;
  a pair is listed only if the guardian may see both people (a protected
  duplicate of a co-guardian stays hidden), and "Merge" only for a full
  guardian of both. For a club (`GET /clubs/{clubId}/duplicates`, managers
  and registrars): pairs of its members, keyset-paged.
- **"Give own login"**: when the child reaches `own_account_min_age` (country
  pack, default 13), a guardian (or the club) enters the child's own email. An
  invitation goes to that address; when the child completes sign-up, the
  account is linked to the existing person — all history, memberships and
  groups are kept. The invitation is an `account_invitations` row
  (`person_id`, `email`, `token_hash`, `created_by_person_id`, `expires_at`,
  `accepted_at`, `revoked_at`); the account must be created with that
  (verified) email. The link's token is derived from the invitation's ID
  with `INVITATION_TOKEN_KEY` (the worker emails it); a daily job tells each
  full guardian once when a ward without login reaches the age. Guardians
  keep their rights until `adult_age`; then the young person decides which
  guardian access continues (below).
- **Adult decision** (P1.3): the worker flags each open guardianship when
  the ward reaches `adult_age` of the strictest country pack of the ward's
  clubs (the default country without clubs). The young person (with their
  own login) chooses per guardian `keep` or `end` (`adult_decision`,
  `adult_decided_at`), once; ending tells the guardian by email that access
  ended, not why. A young person with their own login cannot end a full
  guardian's guardianship before that.
- Messages for a child without account go to guardians with
  `receive_messages`.

### `clubs`
`id`, `name`, `short_name`, `slug`, `country`, `default_locale`, `time_zone`,
`currency`, `organization_number`, `federation_ids` (JSON, e.g. IdrottOnline),
`address`, `logo`, `status` (active, suspended, archived), `join_policy`,
`next_member_number` (for the per-club running member number),
`owners_can_appoint_co_owners` (default off), `group_owners_admit_to_club`
(default on), `absence_notices` (default off: "Done" in attendance tells the
guardians of a child who did not come, ADR 0035), `email` (the club's contact address, P1.6b). The organisation
number is checked and formatted by the country pack (`se`: 10 digits, Luhn,
`NNNNNN-NNNN`; `no`: 9 digits, mod 11). `club_phone_numbers` (club-owned,
P1.6b): `label` ("Kansli"), `number`, `sort_order`; at most ten per club,
replaced as a whole (`PUT /clubs/:clubId/phone-numbers`). Contact details
are shown to people related to the club; club managers change them on the
settings page (with a second factor).

### `club_profiles`
What a club sees about a person: **member number** (running number per club,
human-friendly, shown on lists and exports; assigned by a trigger under the
club row's lock), `shared_fields` (which of the person's own fields, such as
phone or address, the club may see), `emergency_contacts`, `notes`
(restricted), `protected_identity_club` (club-set protection flag, see
below). Photo and other consents are rows in `consents`. The profile is
created with the first membership and kept when the person leaves.

### `club_memberships`
Person ↔ club. `status` (active, paused, left; `applied` is legacy, no
longer written, see below), `membership_type` (active, supporting, honorary,
family), `valid_from`, `valid_to` (set exactly when `status = left`). Joining
follows `join_policy`: `open` → active at once, `approval` → a join request
the club decides, `invite_only` → only by invitation. Leaving also ends the
person's group memberships, ownerships and roles in the club. Registrars and
club managers pause, resume and end memberships and change their type in the
member register (P1.2, `PATCH /clubs/:clubId/members/:personId/membership`);
ending one on an earlier day sets `valid_to` to the end of that day in the
club's time zone (its groups and roles end at once), and the last club
manager's membership cannot end.

### The member register (P1.2)
`app.register_entries` lists, per club, everyone who is or was a member, with
their current membership (or their last, if they left); `applied` is never
listed. It joins people only through the club's memberships and profiles
(tenant row-level security), and its `visible` column is the database
backstop for protected identity: pages contain only rows the viewer may see;
counts may include protected members without identity (not for a name
search, which would reveal them). Search matches part of "given family" name
(trigram index) or the member number. Filters: status (default active and
paused), membership type, group, club role, birth year range, gender (only if
shared with the club), missing consent. Access (`registerAccess`): **full**
for club managers and registrars (every field the profile shows them, plus
roles and missing consents; protected members marked), **limited** for the
board roles `chair`, `vice_chair`, `treasurer`, `secretary`, `board_member`,
`deputy_board_member` (name, member number, membership type, groups; only
the name, type and group filters; never protected members).
Lists of people are in given-name order (P1.6b): the register by default
(`sort_given_name`; "family name" stays a sort option), rosters, answers,
attendance summaries, an event's confirmed participants and family lists.
The sort key is computed in the database from rows the viewer may read;
names never leave it except through the person presenter.
`register_sort_keys` (club-owned; `club_id`, `person_id`, `given_key`,
`family_key`, unique per club and person) keeps the register's two name
orderings for everyone with a membership in the club, so a page sorted by
name is an index range from the club (#47). Derived data, no record
history: triggers keep it in the same transaction (a membership adds the
person's keys in its club, a name change rewrites them in every club,
deleting the person or the club deletes them). The application roles may
only read it; the page still reads every member through
`app.register_entries`, so status, visibility and filters apply as before.

### `member_exports`
A CSV export of the register (club-owned): `requested_by_person_id`, `status`
(queued, ready, failed, expired), `filter` (the register filter: IDs and enum
values only), `columns`, `include_protected`, `row_count`, `object_key`
(`exports/<club_id>/<id>.csv` in the files bucket), `expires_at` (24 hours
after it is ready), `error_code`. The insert trigger queues the worker job
(`members:export`), which writes the file in batches to object storage in the
requester's language (UTF-8 with byte order mark, formulas neutralised,
protected members only when included, then marked "do not share") and fails
the export if the requester has lost the role. Only the requester downloads
it (a pre-signed link valid five minutes); `members:expire_exports` deletes
the file after 24 hours and keeps the row as a record.

### Adding and importing members (P1.3b)
Registrars (and club managers with a second factor, `club.members.add`) add
a member by hand: the person (no email, ADR 0020), the profile (the fields
given are shared with the club; protected identity is the club-level flag
and no address is stored), the membership (type, a start date in the past),
groups, any number of guardians (a member of the club, a new person without
login, or an email invitation from the club), and an adult's own-login
invitation; a minor's email is refused. One transaction through the
services.

Imports (`club.members.import`: registrars and club managers, always with a
second factor; confirming needs a login within 15 minutes; ADR 0033):

- `member_imports` (club-owned, record history with the headers redacted):
  `created_by_person_id`, `status` (`uploaded`, `parsing`, `review`,
  `importing`, `done`, `failed`, `cancelled`), `source_format` (`csv`;
  `xlsx` is refused), `detected_source` (e.g. `idrottonline`), `columns`
  (headers, a sample and the suggested field per column), `column_map`,
  `options` (default membership type and start date, member numbers kept or
  assigned, invitations, the consent note for linked guardians), `counts`
  (rows, new, duplicate, error, skipped, imported, guardians, invitations),
  `object_key` (`imports/<club_id>/<id>` until parsed), `error_code`,
  `confirmed_by_person_id`, `confirmed_at`, `finished_at`, `purged_at`.
  Person references in `members.references.ts`.
- `member_import_rows` (club-owned, no record history): `row_number`, `cells`
  (the file's row, sealed with the club's key), `data` (the mapped values;
  the personal identity number sealed separately with a blind index),
  `status` (`new`, `duplicate`, `error`, `skipped`, `imported`), `issues`
  (codes, never values), `family_key`, `match_person_id`, `resolution`
  (`same_person`, `different_person`), `skipped_by_user`, `person_id`.
  Index `(import_id, row_number)`.
- Columns are recognised from Swedish, English and Norwegian headers and from
  the member systems of the club's country pack (IdrottOnline in `se`);
  guardians as numbered column groups (`Vårdnadshavare 3 e-post`, any number)
  or one row per guardian with a family key and a relation. Dates in ISO or
  the country's order (`02.04.2017`); `2/4/2017` only when unambiguous.
- Duplicates are looked for **in the club only**: the same identity number,
  or the same birth date and names (`already_in_club`: skipped, so a re-run
  of the same file skips every row), or the same birth date and family or
  given name (`possible_duplicate`: the registrar decides "same person",
  which adds the row's groups and guardians to the member, or "different
  person"). People outside the club are never compared or shown.
- A guardian with an email (and invitations chosen) gets a club invitation;
  the others become people without login, one person per name and phone in
  the file (siblings share their parents). A guardian with the same name and
  phone as a member of the club is linked to that member. A minor's email
  goes to a guardian without one, else it is dropped (`minor_email_moved`,
  `minor_email_dropped`).
- The run adds the confirmed rows in batches of 100 (each batch one
  transaction, each row all or nothing; a failed row is marked
  `import_failed`), as the confirming registrar, so every person, profile,
  membership, group membership and guardianship has its usual audit event.
  Audit events of the import itself: `members.import.started`,
  `.confirmed`, `.cancelled`, `.finished`; every club manager is emailed the
  counts when it finishes.
- Staging rows and any file are deleted seven days after the import ends
  (worker `members:purge_imports`); an import left in review for seven days
  is cancelled. The import record keeps its counts.

### `groups` (ADR 0019)
`id`, `club_id`, `parent_group_id` (optional hierarchy: section → team), `kind`
(`section`, `team`, `training_group`, `age_group`, `committee`, `board`,
`volunteers`, `other`, `collection`), `name`, `sport` (no longer used, to be
dropped: the sport is the activity profile's), `birth_year_from/to`,
`gender_category`, `level`, `capacity` (optional),
`admission_mode` (`direct` | `waitlist` | `closed`), `waitlist_visible_publicly`,
`offer_reply_days` (default 7), `archived_at`.
Groups persist across seasons; `seasons` (`name`, `starts_on`, `ends_on`)
and `group_seasons` (`capacity`, `notes`) hold per-season settings. Groups are
archived (not while they have active subgroups, `group_has_children`) and
restored by club managers. A group that was never used (no memberships,
owners, seasons, subgroups, waiting-list entries, invitations, activities,
series or events: the foreign keys to `groups`, none of which cascades) can
be deleted (P1.6b, `group_in_use` otherwise); history keeps the row. Club
managers create groups anywhere, owners under the groups they own.

**Administration (P1.10a).** Owners are appointed by club managers, and by
owners where the club allows co-owners (`owners_can_appoint_co_owners`); an
owner must be an active or paused member who has reached the country pack's
adult age and has a login (`owner_not_eligible`). Owners and club managers
add club members to a group with a function and end functions; the
candidate search covers active and paused members (protected ones only for
club managers and registrars). **Effective capacity**: the capacity of the
group's season covering today (club time zone), else the group's own; null
is unlimited. **Occupied places**: open `member` functions (leaders never
count; P1.10b adds offers and accepted entries). Adding a `member` to a full
group needs `overCapacity` (audited). **Archiving a group with people in
it** ends all its open memberships (players and leaders stay club members),
closes its waiting list (`removed`, `closed_reason = group_archived`, the
applicants are told) and keeps the ownerships, so owners still see the
archived group; restoring brings back only the group. Waiting-list entries
record why they closed (`closed_reason`: `declined`, `expired`,
`withdrawn`, `removed_by_owner`, `join_request_rejected`, `left_club`,
`group_archived`); leaving a club closes entries with `left_club`.
Multi-sport sections are groups of kind `section`; the earlier
`section_admin` role is simply an owner of a section group.

**Sections and collections (P3.20, ADR 0069; migration 0081).** Groups
nest at most five levels below the club (`GROUP_MAX_LEVELS`; the trigger
`check_group_shape` refuses deeper inserts and moves with the whole moved
subtree, `group_too_deep`); moving a group with everything below it is its
own action (`POST /groups/{groupId}/move`, audited `group.moved`).
- `group_ancestors` (`club_id`, `group_id`, `ancestor_id`, `depth`; primary
  key `(group_id, ancestor_id)`, index `(club_id, ancestor_id, depth)`):
  the closure of the tree, one row per group and each of its ancestors,
  the group itself at depth 0. Kept by a trigger on `groups` in the same
  transaction (an insert adds the rows, a move rewrites the moved
  subtree's). Derived data: tenant RLS and `updated_at`, no record history
  (`groups.parent_group_id` has it; `history-exclusions.ts`).
- A **collection** (kind `collection`) gathers groups across the tree. It
  has no parent and no children, no activities, waiting list, places, cost
  centre or cash desk, and a group never becomes or stops being one
  (`not_for_group_kind`). Its groups are either picked
  (`group_collection_members`: `collection_id`, `group_id`, unique pair,
  indexed by group; at most 200) or given by one rule
  (`group_collection_rules`: `kinds`, `sport`, `gender_category`,
  `birth_year_from`, `birth_year_to`, `level`; every field given must
  match, at least one is given), never both. A rule is evaluated when read,
  so a new group that matches is in at once; archived groups never match.
  Both tables are club-owned with RLS, history and `updated_at`.
- **Reach, not roles or insight.** The members of every group below a
  section (and of a collection's groups and the groups below them) are its
  **reached members**, computed when read (`app.reached_groups`), never
  stored as memberships: they get its announcements and are in its default
  channel, but hold none of its roles and do not see its roster. The
  roster shows the section's own **direct members** (its board, its
  officials), and the reached members are listed only to its leaders and
  owners (`group.reached_members.read`). Roles go the other way: the group
  roles held in a section count on every group below it (except taking
  part), as ownership does; a collection gives no permission over its
  groups. Sections have no activities, waiting list or places of their own
  (`409 not_for_group_kind`).

### Activity profiles (P3.23, ADR 0073; migration 0089)
What is special about what a group does, in one place: its words for a
member, a leader and a part, its own kinds of activity, details, and tools.
Everything common stays common.
- **Profiles.** The shipped ones are JSON files in
  `packages/shared/src/profiles`, translated by key. `activity_profiles`
  (`club_id`, `name` unique among those not archived, `content` checked by
  the shared schema, `archived_at`) are a club's own; their keys start with
  `own_` and their texts are never translated. An archived one is not
  offered, but still applies to the groups that have it.
- **Which one applies** (`app.group_profiles(ids)`): the group's
  (`groups.profile_key` or `profile_id`), else that of the nearest group
  above it, else the club's (the same columns on `clubs`), else `general`.
  `club_types.profile_key` is what new clubs of the type start with. The
  group's sport is that profile's: `app.group_sport(group, club)` in SQL, for
  the API's `sport`, grants, collections, waiting lists and public pages
  (migration 0144). The column `groups.sport` is no longer read or written
  and is dropped in a later migration. Code asks what applies
  (`ActivityProfilesService.forGroupsInTx`) and never which profile it is
  (lint rule `laganda/no-profile-keys`).
- **Kinds.** `profile_kind` on activities, series and `schedule_entries` is
  one of the profile's; the base kind stays in `kind` and the name it had
  in `kind_label`, so a changed profile does not rename the past and older
  clients show it as "Other" or its base.
- **Details.** `profile_fields` (jsonb) on `groups`, `activities` and
  `group_memberships`, checked against the profile when written. Values of
  a field the profile no longer has are kept but not shown. A detail about
  a member is never free text; each says whether the group or only its
  leaders read it. Those about members are in the person's data export and
  are emptied on erasure.
- **Parts of a group.** `group_parts` (name, order) and
  `group_part_members` (a group membership in at most one part): patrols,
  voices, lines. A part is not a group: no chat, calendar or leaders.
  Answers and attendance are shown by part. People the reader may not see
  are only counted.
- **Tools.** The registry is code (`packages/shared/src/profiles/tools.ts`);
  a profile offers tools and `club_tool_settings` says what the club has
  turned on or off, for one profile or for all. Using one is still a
  permission. `clubs.match_playing_time`, `match_notes` and `match_score`
  follow the rows for all, and the other way round, until the previous API
  version is gone; the columns go in a later migration.
- **Repertoire** (part B, migration 0090, the tool `repertoire`).
  `repertoire_works` (title, composer, arranger, minutes, notes,
  `archived_at`) belong to a group; the groups below it use them too.
  `repertoire_work_documents` links sheet music in the file archive, whose
  audiences decide who sees each. `activity_works` is an activity's order
  with a note per place; the same work may come twice. No people in any of
  them. Read with `group.activities.read` and `activity.read`, changed with
  `group.activities.manage` and `activity.manage`.
- **Badges** (part C, migration 0091, the tool `badges`). `badges` (name,
  what it takes, `archived_at`) are the club's own list; one that is no
  longer used stays with those who have it. `badge_awards` is who has which,
  since when and from whom, once per badge and person. A badge belongs to
  the person in the club: every group they are in shows it. Given with
  `group.badges.award` to people in the group; read with
  `person.badges.read` by the person, their guardians and their groups'
  leaders and owners. Not in the roster, on public pages or in anyone
  else's view. Deleted with the person's erasure and when a former
  member is purged; in the person's data export.

### The training library (P3.13 part A, ADR 0078; migrations 0114–0115)
Exercises and session plans belong to the club. All five tables have
`club_id`, tenant RLS and history.
- `training_items`: one per exercise or session (`kind`), with its state
  (`draft`, `club`, `archived`) and `current_version_id`. The filter columns
  repeat the current version's. `shown_at` is when the author showed it to
  the club's leaders: until then only the author reads it, also if it is
  archived, and nobody else learns that it exists (404).
- `training_item_versions`: what it said each time it was saved, `content`
  (`TrainingContentSchema`) and `credits` (`TrainingCreditSchema`). Append
  only: the app's roles have no UPDATE (except the author's ID, for merging
  people) and no DELETE. A save names the version it changed (`ifVersion`,
  else `409 item_changed`).
- `training_session_blocks`: a session version's parts in order, an exercise's
  version or a text, with minutes. An exercise that is changed stays as it was
  in the session until somebody chooses the newer version. Showing a session
  shows the author's drafts in it.
- `training_pictures` and `training_version_pictures`: a picture is stored
  once and linked, with its text alternative, from every version and copy
  that has it. The worker makes the images (`apps/worker/src/content-pictures.ts`,
  not cropped; the same function is for other content pictures, such as
  logos) and deletes a picture that no version has had for a day
  (`unused_since`). The texts can show the version's own pictures where they
  belong (`![description](picture:<uuid>)` alone on its line, ADR 0088); a
  text that refers to another picture is refused, and readers show the
  pictures that are in no text by themselves (`trainingPicturesBeside`).
A draft that nothing uses is deleted with its versions; everything else is
archived (`isUsed` in the module's repository). Films are links that the service never
fetches.

**Plans** (part B, migration 0120, the tool `training_plans`).
- `activity_training_plans`: an activity's own plan, at most five versions in
  order with a note each. A single row without a version: no plan this time.
- `series_training_plans`: the same per series and `from_date`; each list
  lasts until the next. Dates that have passed are not changed.
An activity without rows of its own shows the series' list with the latest
`from_date` up to its `occurrence_on`. No person is stored. "This and
following" runs `ActivityHooks.seriesSplitInTx` (registered by the
training-library module with `ActivitiesService.hooks.register`) in the same
transaction: the new series gets the plan in effect on its first day and the
later changes. Only those with `activity.training_plans.manage` read a plan;
nothing about it is in notices or calendar feeds.

**Shared between clubs** (part C, migration 0121). Three global tables with
snapshots, and one that belongs to the club. No person is stored in them.
- `shared_training_items`: what a club shares, one per exercise or session,
  with the club's name when it shared (`publisher_name`), licence, `reach`
  (`clubs` or `public`), status (`listed`, `withdrawn`, `hidden`) and the
  filter columns of the current version. Part D (migration 0129) adds `slug`,
  the address of its public page, and for a hidden one when, the state before,
  the ground and the operator's reason.
- `shared_training_versions`: what was shared each time, with licence, credits
  and a checksum. Never changed. A session's `blocks` name the exercises'
  shared versions, each with its own licence and credit.
- `shared_training_pictures`: the snapshot's pictures under keys of their own,
  copied by the worker.
- `training_publications` (`club_id`): which version of the club's item each
  shared version was made from. The only link between the two; other clubs
  cannot read it.
- `shared_content_reports` (part D): what somebody says is wrong with a shared
  item, and the operators' decision with its reason. Never who reported; an
  e-mail address only until the answer is sent. No record history. Written by
  the system, read and decided by operators (`ops.shared_content.review`).
Everyone signed in reads what is listed (`app.can_read_shared_training`), and
visitors without an account what is `public`. A
withdrawn version under a Creative Commons licence stays readable where it is
used already; the API offers it to nobody else. `shared_version_id` in
`training_session_blocks`, `activity_training_plans` and
`series_training_plans` points at a shared version instead of the club's own.
A copy is an item of the club's own whose `credits` say where it came from.

### `group_memberships`
Person ↔ group with a **group role** (`role_id`, P1.15, ADR 0046). The
built-in template's group roles are today's functions: `member`
(player/participant), `head_coach`, `assistant_coach`, `team_manager`,
`physio`, `other_leader`; the `function` column keeps the template key for
older readers. A person can hold several roles in the same group (separate
rows). `participates` and `leads` say whether the role holds
`group.participate` and `group.lead` (kept by triggers; read by the
schedule, rosters, attendance and recipients). `valid_from`/`valid_to`.

### `group_owners`
Person ↔ group, administrative ownership: edit the group, manage its members
and functions, run its waiting list, manage its chat rooms and calendar.
- A group can have **several owners** (or none; club managers can always act).
- **Club managers assign and remove group owners.** Club setting
  `owners_can_appoint_co_owners` (default off) lets owners add co-owners.
- Ownership of a parent group (e.g. a section) includes its child groups.
- Ownership is independent of being a coach: often the same person, not always.
- `group_owners`: `group_id`, `person_id`, `assigned_by_person_id`,
  `valid_from`, `valid_to`.

### Waiting lists (ADR 0019, ADR 0043)
`group_waitlist_entries`: `group_id`, `person_id`, `requested_by_person_id`
(e.g. guardian), `status` (`waiting`, `offered`, `accepted`, `declined`,
`expired`, `admitted`, `withdrawn`, `removed`), `queued_at`, `priority` with
`priority_reason` (`sibling`, `returning_member`, `other`; required when the
priority is above 0), `offered_at`, `offered_by_person_id` (null: an
auto-offer), `offer_expires_at`, `applicant_note` (for the owners, no health
information), `owner_note` (owners only, never shown to the applicant),
`out_of_order_reason`, `decided_by_person_id`, `decided_at`, `closed_reason`
(a code), `join_request_id` (the pending join request made with a
non-member's application). Groups have `waitlist_auto_offer`; a group
membership added past people waiting has `queue_bypass_reason` (P1.10b).
- **Applying:** a member, or a guardian with `act_on_behalf` for a child,
  applies to a group with `admission_mode = waitlist` or `direct` (P1.14:
  also with free places; an owner admits the application with one click,
  nobody joins without a decision); `closed` refuses, and its group page
  says to contact a leader. Those who may admit (the owners of the group or
  its ancestors, else the club managers) get `waitlist.entry.received`. Someone outside the club finds the club's publicly
  visible waiting lists in the club search (`GET /clubs/{id}/open-groups`)
  and applies; this also creates (or reuses) a pending join request with the
  group as preference, in the same transaction. `invite_only` clubs answer
  404 to outsiders.
- **Order and places:** priority, then `queued_at`. Occupied places are open
  `member` functions, offers out and accepted entries; the capacity is this
  season's, else the group's own. Applicants see only their own position
  ("Number 2 of 5"); owners see the full list with filters (birth year, fit
  with the group's gender category) and waiting time.
- **Deciding:** an owner offers a place (it expires at the end of the reply
  day in the club's time zone), withdraws an offer (back in line), admits
  directly or removes with a reason the applicant is told. Skipping anyone
  waiting ahead needs a reason; so does adding a member directly while people
  wait. Both are audited and listed for club managers and registrars.
- **Answering:** the applicant (or a guardian with `act_on_behalf`) accepts
  or declines an offer before it expires; declining closes the entry
  (applying again starts at the back). Leaving withdraws the entry; the last
  open entry made with a join request also withdraws the request.
- **Admission** creates the group membership. Someone outside the club is
  admitted to the club too when `group_owners_admit_to_club` is on (default;
  their join request is approved); otherwise the entry becomes `accepted`,
  holds its place, and approving the join request admits it, rejecting it
  closes the person's entries in the club (`join_request_rejected`).
- **Auto-offers:** with `waitlist_auto_offer`, the `waitlists:offers` job
  (every five minutes) offers free places to the next in line, never out of
  order; it also closes expired offers (`expired`).
- A person can be on several waiting lists at once. Leaving the club closes
  their open entries there (`left_club`), archiving a group its entries
  (`group_archived`).
- **Legal basis:** the application (steps before a membership at the data
  subject's request). Closed entries are deleted 12 months after they closed
  (`joining:retention`); erasure clears the notes.
- **My waiting lists** (`GET /me/waitlists`, `/me/waitlists` on the web):
  the caller's and their wards' entries, open ones and those closed in the
  last 12 months, with the place in the queue (1 = next, none while an offer
  is out), the number waiting and the offer's deadline; and their pending
  join requests. The entries are read through `own_relationships`, the
  positions through `app.waitlist_positions`, in one transaction.

### `club_role_assignments`
Club-level roles (`role_id`, P1.15, ADR 0046). The built-in template's club
roles: `chair`, `vice_chair`, `treasurer`, `secretary`, `board_member`,
`deputy_board_member`, `auditor`, `nomination_committee`, `club_manager`,
`registrar` (membership/LOK), `safeguarding_officer`, `communications`,
`data_protection_contact` (P3.31), `staff`; the `role` column keeps the
template key. `data_protection_officer` says whether a data protection
contact is the club's appointed officer; it ends with the assignment. Validity period;
`assigned_by_person_id`, `ended_by_person_id`.

### `roles` and `role_permissions` (P1.15, ADR 0046)
Every permission and the built-in template's club and group roles are listed
in [roles-and-permissions.md](roles-and-permissions.md) (generated). A group
role is what older text calls a *function*.

A club's roles: `scope` (`club` or `group`), `template_key` (the template
role it comes from), `locked` (the club manager and the chair), names and
descriptions per language (NULL: the catalogue's text), `version`. A club's
own role is named at least in the club's language and English
(`role_names_required`, P2.7b); a missing language shows the club's
language's name, else the English one (at display time, nothing copied). Each
role's permissions are rows in `role_permissions` (keys of the permission
catalogue, `packages/shared/src/authorization/permission-catalogue.ts`).
Every club gets the built-in template's roles when it is created (a trigger
on `clubs`); the template gives today's roles exactly the permissions they
had. A club role's permission applies in the whole club (a group permission
held through a club role in every group); a group role's in its group only,
not in child groups. Since P1.15 A2 administrators create, change, copy and
delete roles (archived; holders move to a replacement or their assignments
end); the club manager role administers the club and access, while the
register's details, membership changes, guardians, consents and member
history are the registrar's (ADR 0046). A club's own roles fill the old
`role`/`function` columns with a stand-in for older readers.

**Administrators** (P1.15 A3, ADR 0046): whoever holds `club.roles.manage`,
through any role. The club page lists them, each once (issue #25); the
managers page lists the holders of the locked `club_manager` role. They count towards the minimum of **two** when they have
an account and are adults by the club's country pack. With fewer than two
who count and no grace period (`clubs.administrators_grace_until`), a club
is "needs an administrator": it adds no members (except its founder and an
administrator invited to the club manager role); everything else works. The
database refuses a change that leaves an active club below two outside its
grace period; only a confirmed suspension or an erasure may, through
SECURITY DEFINER functions. **Administrator suspensions**
(`administrator_suspensions`) follow the two-person rule: one administrator
asks, another (or the chair when the club has two, or an operator) confirms
within 72 hours; confirming ends the target's administrator roles (and with
"demote" every role and group leader role), their hand-overs and their
invitations with a role, and with `compromised` their sessions. Three
administrators are recommended.

**Club managers** (ADR 0018) have full administrative rights in the club. A club
can have several; there must always be at least one active manager. The person
who creates a club becomes its first manager. Managers appoint/remove other
managers; handing over is "appoint successor → successor accepts → step down".
Proposals are `club_manager_handovers` (`from_person_id`, `to_person_id`,
`status`: proposed, accepted, declined, cancelled; `expires_at`, 14 days);
one open proposal per manager, a new one replaces it. Accepting makes the
successor manager and ends the proposer's role in one transaction.

### Club types (P1.15 B, ADR 0046)

Global tables (no `club_id`; RLS: everyone logged in reads, operators and
system jobs write): `club_types (key, names and descriptions per language,
active, sort_order)`, `club_type_roles (club_type_id, key, scope, names,
descriptions, locked, sort_order)` and `club_type_role_permissions`, all
with history. The built-in type `sports_club` (Idrottsförening) is the
template of P1.15 A1 and cannot be deactivated. `clubs.club_type_id` records
the type (a club inserted without one gets the built-in type); a creation
request keeps `club_type_id` until the operator decides. A new club gets a
copy of its type's roles (`app.create_builtin_roles`, the clubs insert
trigger); templates never change clubs by themselves (decision 6). Every
type has the roles the code relies on: `club_manager` and `chair` (locked)
and the participant group role `member` (`REQUIRED_TEMPLATE_ROLES`). A
type's own keys fall back to `staff` and `member`/`other_leader` in the old
`role` and `function` columns. The roles page compares the club's roles
with its type's template ("differs from the template", reset) and copies a
missing one ("Lägg till från mallen"; a deleted one is restored).

### Sign-up and joining (ADR 0018, ADR 0032; P1.1)
- Anyone can sign up (verified email) without an invitation; this creates an
  `account` + `person` with no club yet. Before any club action the person
  completes their profile (birth date, for age rules; `PUT /me/profile`).
- `clubs.join_policy`: `open` | `approval` (default) | `invite_only`.
  `invite_only` clubs are not listed in the club search and answer "not
  found" to join requests.
- `join_requests` are **the only record of an application**: a person (and
  optionally their children, as a guardian with `act_on_behalf`) asks to
  join, with status `pending`/`approved`/`rejected`/`withdrawn`, decided by a
  manager or registrar (later also by a group owner admitting from a waiting
  list, P1.10). Approving creates the active membership in the same
  transaction; accepting an invitation settles a pending request. Columns:
  `person_id`, `requested_by_person_id`, `message`, `preferred_group_ids`
  (a hint; the web form does not offer them yet, as outsiders cannot see a
  club's groups), `decided_by_person_id`, `decided_at`, `decision_message`.
  Migration 0007 turned the old `applied` memberships into pending requests.
- `invitations`: email, link or code invitations with group and role presets
  (role presets only by club managers), expiry and use limit (`kind`,
  `email`, `token_hash`, `role_preset`, `group_id`, `expires_at`,
  `max_uses`, `uses`, `accepted_by_person_id` (first acceptance),
  `revoked_at`). Only a hash of the secret is stored; email tokens are
  derived from the invitation ID (ADR 0032). `invitation_acceptances`
  records everyone who accepted a link or code. Since P1.15 A4 an
  invitation adds to several groups, each with a group role:
  `invitation_groups (club_id, invitation_id, group_id, role_id)`, unique
  per invitation and group, at most 50, deleted with the invitation; and
  `invitations.club_role_id` gives a club role (a `role_preset` is stored
  as its template role too). An older invitation's `group_id` without a row
  means the participant role. Club managers and registrars invite to any
  group as participants; another role needs `group.members.manage` in the
  group and passes the no-escalation rule; group owners invite to their
  own groups only and see their own invitations (ADR 0046, part A4).
  `by_operator` (P3.26, ADR 0084): sent by a platform operator to a club whose
  managers are gone or down to one. While anyone holds `club.roles.manage` it
  can be accepted only after `OPERATOR_INVITATION_WAIT_DAYS` whole days
  (`operatorInvitationWait` in `packages/db`, `invitation_not_yet` before), and
  they are told when it is sent and accepted (`club.manager.invited`,
  `club.manager.invitation_accepted`).
- Club creation is governed by `CLUB_CREATION` (`open` | `approval` |
  `operators_only`; default open when hosted, operators only when
  self-hosted). With `approval`, `club_creation_requests` (global: the
  requester and platform operators; the club fields, `status`,
  `decided_by_person_id`, `decided_at`, `decision_message`,
  `created_club_id`) are decided by an operator; approving creates the club
  with the requester as its first manager.
- `club_manager_reassignments`: an operator appointing a manager on the
  club's documented request, with the reason (recovery, ADR 0018); refused
  while anyone administers the club (`club_has_manager`, ADR 0084).
- Decided join requests and invitations that can no longer be used are
  deleted after 12 months (worker `joining:retention`, `docs/gdpr.md`).
- Not yet: abandoned-club handling ([#16](https://github.com/SweRavn/Laganda/issues/16)).
- `suspicious_networks` (S.1, global, operators only): address ranges whose
  sign-up and joining requests always meet a challenge (`network`, `note`,
  `expires_at`; deleted when they end).
- `hosting_organizations` (global, at most one row): who runs the
  installation, shown at the bottom of every web page: `name`, `url` (https
  only), `text_sv`/`text_en`/`text_nb` (plain text, at most 300 characters; a
  missing language falls back to English, Swedish, Norwegian), the logo
  (`logo_id`, `logo_width`, `logo_height`) and an upload not shown yet
  (`upload_*`). Operators only, with a second factor (`ops.hosting.manage`);
  read through the public `GET /api/v1/meta/hosting`. No personal data.
- The app (P3.2 part B, #17) finds clubs, asks to join, applies to waiting
  lists, accepts invitations by code or link and answers hand-overs; an
  invitation link (`/join/<token>`) opens the app where the web serves the
  app-link files (`MOBILE_ANDROID_CERT_SHA256`, `MOBILE_IOS_APP_ID`).
  Creating a club stays on the web.

### `guardianships` (global, confirmed per club)
`guardian_person_id`, `ward_person_id`, `kind` (`parent`, `legal_guardian`,
`relative`, `contact_person`, `step_parent`, `foster_parent`), `rights` (flags: `act_on_behalf`,
`receive_messages`, `view_schedule`, `sign_up`, `see_medical`), `status`
(`pending`, `active`, `ended`; invitations are separate rows, see above),
`valid_from`, `valid_to`, `created_by_person_id`, `ward_adult_flagged_at`
(set by the worker when the ward reaches `adult_age` of their clubs' country
packs; the guardianship is not ended automatically), `adult_decision`,
`adult_decided_at`, `granted_by_person_id` (who chose a relative's or contact
person's rights), `recorded_by_club_id` and `consent_note` (a club recorded
it from a paper form), `ended_reason` (a club manager ended a full
guardian's guardianship; never in audit events), `own_login_age_notified_at`.
A ward can have any number of guardians (one open guardianship per guardian
and ward).
- `parent`/`legal_guardian` have full rights.
- **Relatives** (grandparent, older sibling, aunt) and **contact persons**
  (a neighbour who drives, a family-home contact, an LSS contact person or
  trustee of an adult) hold only the rights chosen per link: any of
  `view_schedule`, `receive_messages`, `sign_up`, `see_medical`; defaults:
  relative `view_schedule`, contact person `view_schedule` and
  `receive_messages`. **Step parents** (bonus parents) and **foster
  parents** (family homes, P1.3b) are linked kinds like relatives: rights
  per link, default `view_schedule`, never full guardians (a foster home's
  legal custody, if any, is recorded as `legal_guardian`). `act_on_behalf`
  only for relatives, step and foster parents, explicitly chosen by a full
  guardian, the adult ward or the club (with a warning in the UI); never for
  contact persons. Older clients show the new kinds as "Other" (ADR 0029).
  Each later feature enforces the right it needs (schedule P1.4, sign-up
  P1.5/P1.6, messages P1.7, medical notes later). P1.5: answering for a
  ward needs `sign_up`.
- Who links them: a full guardian while the ward is under `adult_age`; the
  ward themselves from `consent_age` (with their own login; acting on
  behalf only from `adult_age`); a club's registrar or manager from a paper
  form with a consent note. The linked person is invited by email (accepted
  with their own login, the login email must match), chosen from the club's
  register (clubs only), or a new person without login (name, phone). A
  relative or contact person never links others or changes rights.
- Who ends them: the linked person themselves, a full guardian of a minor
  ward, the ward (from `consent_age`), or the club for links it recorded.
  Full guardians: only the guardian themselves, a club manager with MFA and
  a reason, or the young person's adult decision.
- What they see: the ward's name and what the rights allow; the guardians'
  names, never their phone numbers or invitations. Clubs see the links of
  their members like guardians (managers, registrars, the ward's group
  leaders). `club_profiles.emergency_contacts` stay for people the club only
  needs to call.
- A guardianship becomes visible to a club only when the ward is a member of
  that club.

### Protected identity (ADR 0022)
For people with protected personal data (in Sweden *skyddade
personuppgifter*: sekretessmarkering, skyddad folkbokföring), and anyone else
who must not be exposed.
- **Effective flag** = `people.protected_identity` (set by the person, or by a
  guardian for a child; applies in all clubs) **or**
  `club_profiles.protected_identity_club` (set by a club manager when the club
  has been informed; applies in that club).
- **Who sets and removes it (P1.12):** the person or a full guardian (parent,
  legal guardian) sets the global flag (`PUT /people/:id/protection`; no
  step-up to turn it on, a login in the last 15 minutes to turn it off);
  `people.protected_identity_set_by_person_id`/`_set_at` record who and when.
  **Removal rule:** a full guardian may remove a child's flag only if they set
  it, or the guardian who did is no longer an active full guardian; otherwise
  `protection_removal_not_allowed` (audited as
  `person.protection.removal_refused`). The person removes their own flag
  from the strictest `consent_age` of their clubs' country packs. A club
  manager with a second factor sets and removes the club flag
  (`?clubId=`; `club_profiles.protected_identity_club_set_by_person_id`/
  `_set_at`); setting it stops sharing `address` with the club. "Add child"
  can create the child protected. Every change is audited
  (`person.protection.changed`) and every active club manager of the affected
  clubs is notified without the person's name (`member.protection.changed`:
  the club; for the global flag every club where the person or a ward of
  theirs is a member); when a guardian removes a child's flag the other full
  guardians are notified (`family.protection.removed`). The profile shows
  the state (`protection`) to the person, full guardians and, with
  `clubId`, club managers only; the register filters `protected=only` with
  the source (global, club, both).
- **Who can see a protected person:** the person, their family (guardians and
  wards), holders of `club.people.protected` (P1.15: club managers always,
  registrars in the built-in template), and the owners (including owners of
  parent groups) and holders of `group.people.details` (the leaders) of
  groups the person belongs to (they must run activities and take
  attendance). Club managers always see who is protected, so that they can
  find every member when assigning roles (decision 2026-11-11, ADR 0046);
  seeing that someone is protected is not seeing their details, which need
  `club.people.details`. They see a **camera-with-strike-through
  icon** next to the name, meaning: do not photograph, film, publish or share.
  Platform operators with support access never see them, nor that somebody is left out.
- **Everyone else sees nothing:** not in member lists, group rosters,
  attendance/response lists, event participant lists, car pools, search,
  history/audit actor names, chat member lists, photos or streams. Counts may
  include them ("12 attending") without identity.
- **Chat and other shared spaces (rules for Phase 2 chat, ADR 0022):** a
  protected person is never added to a room automatically, also not by
  joining a group or when protection is removed later; the room's owner may
  *offer* the room; the person, or a full guardian for a child below
  `consent_age`, accepts or declines, optionally with a display name per club
  (never their real name if they choose one); the room's members then see
  them only by that name or the real name, as chosen; leaving, or
  withdrawing the acceptance, shows their past messages' author as "a member
  with protected identity".
- **Data minimisation:** no postal address stored; no public profile; never
  in public pages, streams, photo galleries or sponsor material; excluded from
  exports to other members. Federation exports (e.g. LOK-stöd) follow the
  country pack's rules for protected persons.
- **Guardians of a protected child** are prompted to protect themselves too
  (a parent's name can reveal the child).
- **Profile view log (P1.12, `profile_views`):** every view of a protected
  person's profile (or history) by someone else is logged, in every club and
  outside clubs; a club may choose to log **every** profile view
  (`clubs.profile_view_logging` `all`; club managers with a second factor),
  and the profile pages then say so. One row per club, viewer, viewed person,
  surface (`profile`, `history`) and day with a count; IDs, dates and counts
  only. The person and full guardians read their log across clubs
  (`GET /people/:id/access-log`); club managers with a second factor read the
  club's log (`GET /clubs/:id/profile-views`). Viewers the reader may not see
  appear as "someone with protected identity". When someone no longer has any
  relationship to a club (membership, also of a ward; role; group function;
  employment), the club's rows stop naming them, as viewer or viewed, and
  `privacy.anonymization_ledger` records it so a restore applies it again;
  rows go after 24 months.

### `employments`
Person employed by a club: `title`, `starts_on`/`ends_on`, `employment_type`
(permanent, fixed_term, hourly, volunteer_stipend), `hours_per_week`. Salary data
lives in the `staff` module (later phase) with stricter access.

### `consents` (P1.8a, ADR 0041)
Purpose-based consents, each given and withdrawn on its own for the whole
club: photo and video publication, streaming, marketing, sharing with
federations, and the contact purposes `contacts_group` (the phone the
person shared with the club is visible to the other members of their
groups and their guardians) and `contacts_club` (to everyone in the club).
A guardian decides the contact purposes for their own phone (shown on a
ward's card) only. The club chooses which purposes it asks for
(`clubs.consent_purposes`, a board setting). Given by the person from the
country pack's consent age, by a full guardian (parent, legal guardian
with `act_on_behalf`) for a younger ward, or recorded from a paper form by
a registrar or club manager (`source` `self`, `guardian`, `club_record`;
`club_note`, never in audit events); a full guardian may withdraw until the
adult age. Each records the text it was given for (`text_version`:
`default:<n>`, the platform's versioned text, or `club:<n>`, the club's own
immutable `consent_texts`). Revoked, never deleted by the app
(`revoked_reason`: `withdrawn`, `left_club`, `superseded`, `erased`,
`not_applicable`); one open consent per purpose. Photo, video, streaming
and contact purposes do not apply to a protected person and end when the
flag is set.

The purposes `name_publication` and `contact_publication` (adults only,
P3.11) make a name visible to everyone on the club's public page. From the
consent age to the country pack's `publicationAge` they need both the
person's yes and a full guardian's (`guardian_confirmed_at`,
`guardian_confirmed_by_person_id`), and `photo_publication` does too for the
public page. A guardian who withdrew is remembered
(`withdrawn_by_guardian_person_id`): only that guardian can say yes again.

### Board decisions and the privacy policy (P1.8a, ADR 0037, ADR 0041)
Settings the club's board decides (`decidedBy: board` in the settings
registry, `packages/shared` `club-settings.ts`: former members' period,
attendance retention, the consents asked, reconfirming on a new text)
change only through a recorded decision (`club_setting_decisions`: body,
date, minutes reference, effective date, the values). A decision is
applied when it takes effect (`app.apply_setting_decision`) and publishes
the next version of the club's privacy policy (`club_privacy_policies`, a
snapshot of the values); members and full guardians of members get a
notice. Decisions, texts and policies are immutable; every insider reads
them.

### Questions about personal data (P3.31 part A, ADR 0091)
`privacy_cases`: a question from a member, a guardian about a child they act
for, or somebody without an account: `kind` (question, access, correction,
erasure, objection, video_removal), who asked or an outsider's sealed address,
whom it is about, `handled_by` (`contact` or `managers`), `state` (waiting,
answered, closed), `outcome`, `asked_at` and `due_at` (one month later, the
country pack's `dataProtection.answerMonths`). `privacy_case_messages`: the
conversation, sealed with the club's key, and one row (`opened`) for each
person at the club who has opened the case.

- **Who gets a case** is one function, `app.privacy_case_handlers()`, asked by
  the list, the access to each case and the reminders: the people whose roles
  hold `club.privacy.cases.manage`; if nobody does, or the case is about a
  contact or their child, the club managers; then the chair. Never the asker,
  whom it is about, or their guardians. A question that would reach nobody is
  refused, not lost. It is decided when asked, so a contact who resigns leaves
  their cases to the next one.
- **Opened before read.** A case shows its kind and last day; the text, an
  outsider's address and a protected person's name come after "Öppna ärendet",
  which is audited. A protected person is told.
- **Families.** A guardian follows what they asked about a child while they
  are the child's full guardian; a child with a login asks alone, and neither
  the guardians nor their data export see it.
- **The audit log** keeps cases about the contact under a resource type of
  their own (`privacy_case_managers`), which the contact's log leaves out.
- **From outside** (`POST /public/clubs/:slug/privacy`, while the club's page
  is open): the answer is the same whoever has the address, nothing is sent
  before the club answers, five an hour per address and 30 a day per club. The
  answer goes by email; to write again they use the form with the reference.
- **The daily job** `privacy:cases` reminds a week before the last day, tells
  the managers too when it has passed (and weekly after), closes answered
  cases after 90 quiet days and deletes closed ones after 24 months.

### Leaving a club (P1.8a)
A member leaves themselves (`POST /me/clubs/:clubId/leave`); a minor's full
guardians leave for them. Refused while the person holds an assignment in
the club (a club role, a leader function, a group ownership: they step
down first, `DELETE /me/clubs/:clubId/assignments/:id`, or the club ends
it; the last club manager hands over first) or has invoices from the club
that are neither paid nor written off (`OutstandingObligations` providers).
Ends the membership, group memberships, pending join requests, waiting-list
places, registrations to coming events and consents in one transaction.
"Remove my contact details now" runs the former-member purge at once;
otherwise it runs `former_member_retention_months` after the end. Club
managers and registrars get the notice `membership.left`.

### Activities and "My schedule" (P1.4, ADR 0034)
- `locations` (club-owned): name (unique among the club's unarchived
  locations, case-insensitive), address, optional coordinates (both or
  neither; the map link is OpenStreetMap), directions,
  `created_by_person_id` (P1.6b: leaders add places and change only their
  own; club managers change any). Archived locations are not offered for
  new activities. A place nobody uses (no activity, series, event, duty
  shift or car pool start) can be deleted (P2.7c: managers any, those who
  add places their own); one in use is archived instead
  (`location_in_use`).
- `activity_series`: a recurring series of a club's groups
  (`activity_series_groups`): kind, title, notes, leader notes, location or
  free-text place, `rule` (P1.14: daily, weekly or monthly with an
  interval; monthly by weekday position or day of the month; a subset of
  RFC 5545 RRULE), slots (weekly rules: ISO weekday, local start time,
  length; one per weekday), first date and last date or none ("until
  further notice"), skipped dates (single dates and removed ranges) and
  whether the country pack's public holidays are skipped, and the answer
  request (`request_lead`: N days before at a local time, or N hours
  before). Sessions exist up to `materialized_until`: to the end, at most 13
  months ahead; a daily job extends the rest (ADR 0034 amendment).
- `activities`: a single activity or a session of a series (`series_id`,
  `occurrence_on` = its local date, unique per series). Kind (`training`,
  `match`, `meeting`, `other`), title, start and end (UTC; `all_day`),
  meeting time and place, location or free-text place, `status`
  (`scheduled`, `cancelled` with a reason shown to everyone), notes (the
  groups), leader notes (only those who manage it), match fields
  (`opponent`, `home_away`, `competition`), `detached` (edited apart from its
  series: series changes leave it alone), `sequence` and `changed_at`
  (every change a calendar must show). Its groups are `activity_groups`
  (one or more, same club; a joint training names each group, there is no
  inheritance down the group tree).
- `schedule_entries`: the read model of calendars and "My schedule", one
  row per activity and group with what they show (no people), written in
  the same transaction as the activity. "My schedule" is the entries of the
  reader's open group memberships and those of their wards with
  `view_schedule` (only the ward when acting on behalf), across clubs:
  joining or leaving a group, or a revoked right, takes effect at once. No
  record history (derived data).
- Changing a series applies from a date (never in the past); "this and
  following" ends the series the day before a session and starts a new one
  with the changes. Deleting a session skips its date in the series; a
  range of dates can be removed at once and a removed date brought back
  (P1.14). Past
  sessions are never rewritten (attendance, P1.5). A session with answers
  or attendance is never deleted: deleting it is refused, and a series
  change that drops it cancels it (ADR 0035).
- Calendars never list participants (ADR 0021): the activity page shows the
  leaders of its groups through the person presenter.

### Responses and attendance (P1.5, ADR 0035)
- `activities.response_mode` (`none`, `optional`, `requested`; by kind:
  trainings optional, matches and meetings requested, other none) and
  `respond_by`; a series has the mode and `respond_by_minutes` before each
  session. The answer request (P1.14): `request_at` (when it goes out) and
  `requested_at` (when it did), from the series' or the activity's
  `request_lead`; `response.requested` reaches those who take part and have
  not answered, once. Until the deadline any answer, after it only "not attending";
  cancelled or ended activities take no answers.
- **The roster** of an activity is who was in its groups on its start
  (`group_memberships` valid at `starts_at`): those whose group role holds
  `group.participate` are participants, those with `group.lead` leaders.
  Everyone on the roster answers, leaders too, counted apart (P2.7b,
  ADR 0035 "Leaders answer too"). With a call-up (`activities.invitees_only`,
  ADR 0036) the participants are only the members called up
  (`activity_invitees`: club-owned, one per activity and person, IDs and
  who called them up; readable across clubs by the person and their
  guardians for "My schedule", which leaves the activity out for members
  not called up). Those who manage the activity set it; answers of people
  no longer called up are kept and not counted. Since P2.7e the call-up is
  also chosen when the activity is created: the form lists the group's
  players, all ticked, and those unticked are left out
  (`notCalledUp` on create; none left out: no call-up). The title starts as
  the kind's name ("Match", "Träning") and can be changed.
- **Clothing sizes and jersey numbers** (P2.11, ADR 0058):
  `person_clothing_sizes` (global, one row per person: `top`, `bottom`,
  `shoe` from a fixed catalogue, `confirmed_at`, `confirmed_by_person_id`),
  set or confirmed by the person or a guardian who acts for them; read in a
  club by its leaders (`group.sizes.read`, the group's participants) and by
  holders of `club.sizes.read` (club managers, the template club role
  "Klädansvarig"), with CSV exports; deleted a year after the last club
  membership and on erasure. `group_memberships.jersey_number` (0–99),
  unique among a group's open memberships. The clubs' `size_check_months`
  and `size_check_child_age` (else the country pack's) decide when the
  twice-yearly question is asked and from which age the child is asked
  instead of the guardians, until 20.
- **Dietary choices and allergies** (P3.4, ADR 0062):
  `person_dietary_needs` (global, one row per person: `sealed`, the
  choices from `DIETARY_CHOICES`, the allergies marked severe and a note as
  one encrypted value; `consented_at`, `consented_by_person_id`), set with
  explicit consent by the person from the consent age or a guardian who
  acts for a younger child; withdrawing the consent deletes the row. Read
  by the person and guardians with `act_on_behalf` or `see_medical`, by a
  group's leaders (`group.dietary.read`, its participants) and by the
  organisers of an event with `events.serves_food` (those with a place),
  with the counts per choice and MFA-gated, audited CSV exports; no
  club-wide list. Deleted a year after the last club membership and on
  erasure.
- **Bookkeeping** (P3.5, ADR 0063; migrations 0068–0070): the club's own
  double-entry books, never shared with the platform's `billing` schema.
  `accounting_settings` (one per club: enabled, template, VAT and its
  period, posting rules, the lock rule `adoption | closing`, the reopening
  rule: signatures and whether an auditor must sign, attestation `off`),
  `accounting_fiscal_years` (start, end, book currency, cash or accrual,
  `open | closed | adopted`, `locked_through`), `accounting_accounts` (the
  club's chart from its country pack's template or imported),
  `accounting_objects` (cost centres linked to groups, projects linked to
  events or free; a cost centre's `parent_id` is its group's parent group's
  cost centre, P3.20, so reports total along the group tree), `accounting_series` (per year, gapless numbers),
  `accounting_vouchers` (draft or posted, the counterpart a person or a
  name, a unique `source`/`source_id` for automatic postings, the voucher
  it reverses) with `accounting_voucher_lines` (signed minor units of the
  book currency; the original currency, amount, rate, rate date and
  source) and `accounting_voucher_attachments` (documents in the club's
  archive), `accounting_opening_balances` (written by the year-end
  closing, cleared by a reopening), `accounting_year_adoptions` (the body,
  date, meeting and decision, minutes, auditors' report, discharge,
  superseded), `accounting_year_reopenings` and their signatures. Posted
  vouchers and lines are immutable (triggers), posting needs an open date
  after `locked_through` and a balanced voucher. Global `exchange_rates`
  (the Riksbank's SEK per unit, by date). Other modules post through
  `AccountingService.post(tx, …)`; a no-op when bookkeeping is off.
  Person IDs (counterparts, registered and posted by, signers) are
  declared in `accounting.references.ts`; erasure keeps the books.
- **Payments** (P3.6, ADR 0064; migration 0071): the club charges with its
  own provider agreement through a payment plugin. `payment_requests`
  (what is owed: `purpose` `event_registration`, `invoice` (P3.7) or
  `cash_desk_contribution` (P3.8), the resource and event,
  the person it is for and the payer, the description snapshotted,
  amount and currency, `open | paid | cancelled | refunded`, the voucher
  of an accrual posting; one open request per purpose and resource),
  `payments` (attempts: the provider plugin and its reference, `pending |
  paid | declined | error | cancelled`, the hashed callback token, the
  error code, the gapless receipt number per club from
  `payment_receipt_series`, who started and who paid, the voucher; at most
  one pending per request) and `payment_refunds` (amount, reason, status,
  the provider's reference, by whom, the voucher). `events.price_minor`
  and `events.currency` (the club's currency): a place with a fee gets a
  request; a changed price updates open requests without a pending
  attempt, paid ones never change. Posted through `accounting.post`
  (series B). Person IDs are declared in `payments.references.ts`;
  erasure keeps the records; `payments:retention` deletes them seven
  years after the calendar year they ended in.
- **Member fees** (P3.7, ADR 0065; migrations 0072–0074): `fee_settings`
  (per club: the bank account, normalised by the country pack, an optional
  reminder fee, the terms, whether group leaders see paid or not),
  `fee_plans` (membership, training or other fees with the club's own
  period, instalments, grouping per payer or per person, prices and
  discounts), `fee_exemptions` (a person exempted from a plan; the reason
  only for `club.fees.manage`), `fee_payers` (who pays for a person),
  `fee_invoice_runs` (a preview, then a confirmation; computed and sent by a
  job with a status and progress, P3.10), `fee_run_drafts` (the invoices of a
  run not yet sent: IDs and amounts, deleted as they are written, on cancel
  or after seven days), `fee_invoices`
  (gapless numbers per club from `fee_invoice_series`, `invoice` or
  `credit_note`, the OCR/KID reference, `open | partly_paid | paid |
  credited`, the bank account snapshotted, the P3.6 payment request with purpose `invoice`),
  `fee_invoice_lines` (person, plan and period; a partial unique index
  makes runs idempotent), `fee_invoice_payments` (through payment
  requests, registered by hand or a credit), `fee_payer_credits` (P3.9: what
  a payer has to their credit from a credit note or a payment of too much,
  and what of it was used by a later run or refunded; append-only but for
  what is left) and `fee_invoice_reminders`. Posted
  through `accounting.post` (series C). Person IDs are declared in
  `fees.references.ts`; an open invoice blocks leaving and erasure
  (`app.open_fee_invoice_count`, ADR 0041); erasure keeps the records;
  `fees:retention` deletes them seven years after the calendar year they
  ended in.
- **Automations and applets** (P3.18, ADR 0066; migrations 0075–0076):
  `applets` (global: the key, the publishing club or none for official
  ones, `private | submitted | approved | rejected | withdrawn | blocked`,
  the trigger key; read by everyone once listed, a club's own only by that
  club) and `applet_versions` (global: semver, the manifest as `jsonb` with
  its SHA-256, never changed; the review note; an applet read from a file has
  `imported_at` and cannot be used before `import_reviewed_at`); official applets come from
  the repository's `applets/` when the API starts.
  `automation_installations` (per club: the pinned version, parameter
  values with IDs of groups, roles and documents only, on or off, the
  person it runs as, why it is paused; P3.10: `group_id` when it is one
  group's own), `automation_runs` (one per
  installation and occurrence, the subject by ID, the step reached, the
  status and reason code, when the next step is due) and
  `automation_messages` (a message step's texts with variables unfilled,
  whom it is about, the attached documents). Runs and messages have no
  record history and are deleted after 90 days (`automations:retention`).
  Also `notifications.category` `club` ("Från föreningen"),
  `tasks.kind` `automation` with `about_person_id`, `chat_messages.kind`
  `club` (the club speaking, no sender) and `outbox.events.caused_by`
  (`automation:<run>` or `bulk:<…>`: automations ignore the first, and take
  the second only where the installer said so). Person IDs are declared in
  `automations.references.ts`.
- **Watches** (P3.19 part A, ADR 0067; migration 0077): `watch_sources`
  (global: a feed URL or a news-source plugin's source, the country pack's
  `catalogue_key` or the club that added it, the status `active | failing
  | dead | disabled`, failures and backoff, ETag/Last-Modified, the next
  fetch, `followers` kept by a trigger; no record history) and
  `watch_items` (global: one per source and guid, title, link, published
  and fetched time, `sort_at`, a plain summary of at most 500 characters,
  categories; deleted a year after fetching; no record history), read
  through `app.*` helpers. Per club: `club_watch_subscriptions` (the
  source and up to ten keywords) and `club_watch_item_states` (read,
  handled, the announcement draft it was forwarded as). Person IDs are
  declared in `watches.references.ts`.
- **Team cash desks** (P3.8, ADR 0068; migration 0078): `cash_desks` (one
  per group: the name, `active | closed`, `holding` `club_account |
  own_account | cash`, the asset account number, the club's currency, the
  running `balance_minor` and the contributions held in the club's account
  `held_minor` (both changed only under the desk's row lock, never summed),
  `next_entry_number`, the receipt folder, `shares_summary`,
  `reconciled_through`), `cash_desk_categories` (the club's income and cost
  categories, names in sv, en and nb, an account number or a posting role,
  a VAT code, active, the pack's key), `cash_desk_entries` (the ledger:
  `L-<number>` per desk, date, kind `deposit | cost | contribution |
  transfer_in | transfer_out | opening | reversal`, a signed amount, the
  category, text, an outside payee, the person of a contribution, the
  share, payment, refund, transfer or reversed entry it comes from,
  `receipt_status` `attached | explained | not_needed | missing` with the
  explanation, the voucher, an idempotency key, who recorded it; a trigger
  refuses edits and deletes), `cash_desk_entry_receipts` (an entry's
  documents in the desk's folder of purpose `receipts`),
  `cash_desk_contributions` (title, description, amount per person, due
  date, `open | closed | cancelled`, last reminded) and
  `cash_desk_contribution_shares` (one per person with its P3.6 payment
  request, `open | paid | cancelled | refunded`, the cancellation reason
  for keepers only), `cash_desk_transfers` (between two desks or a desk and
  the club, or held money moved to a desk; its entries and voucher) and
  `cash_desk_reconciliations` (through a date: the statement's or counted
  balance, the desk's, the difference, a note, by whom). Entries post
  through `accounting.post` in series K (contributions in series B) with
  the group's cost centre. Person IDs are declared in
  `cash-desks.references.ts`; erasure keeps the records; `accounting:retention`
  deletes them after the country pack's period (#37), keeping the deleted
  entries' sum in `cash_desks.purged_minor` so that a balance through a date
  stays right, and deletes a closed desk once nothing of it is left.
- **Club budgets** (P3.10, ADR 0076; migrations 0100-0102). `budgets` (a
  period of whole months, `mode` accounts or categories, `outcome_from`
  books or modules, cash or accrual), `budget_versions` (draft, proposed,
  adopted, superseded; the body, the date, the meeting and its decision; one
  draft and one adopted at a time; triggers keep them), `budget_lines` (a
  group, a cost centre or neither; an account or a category; the amount, per
  month if wanted; `locked` when the treasurer accepted the group's),
  `budget_categories` (seeded from the country pack; the `sources` and
  `account_numbers` each collects), `budget_settings` (the adopting body, the
  papers' folder) and `budget_papers` (a paper's figures, its document, when
  it was made). `accounting_period_sums` are the books' monthly sums per
  account, cost centre and project, derived by a deferred trigger from the
  posted vouchers (no history). Modules report their money without books
  through `BudgetOutcomes` (`modules/budget-outcomes`, the rules in its file
  header). Person IDs in `budgets.references.ts`. `accounting:retention`
  deletes a budget with the books of its period.
- **Forms of a sport and their rules** (P3.24, ADR 0073 decisions 6 and 7;
  migration 0092): `match_formats.form` has what a form says beyond a format
  (the ways to play it, the fewest on the court, court, net and ball,
  rotation, the days it is valid and what replaces it); the shipped forms are
  files in `packages/shared/src/matches/formats`. A match's copy has the way
  that was chosen. `group_match_formats` (one row per group) is the forms it
  plays, in order; the first is suggested at a match. They count while they
  suit the group's profile; a group without its own has those of the nearest
  group above, or the sport's only form. Rule cards are files in
  `packages/shared/src/matches/rules` with their texts in the message
  catalogues; `match_rule_notes` is a club's own words on one, by the shipped
  form's key or its own format's ID. No personal data. Who serves (part B) is
  computed from the event `serving_order_set` of playing time and the score
  (`packages/shared/src/matches/rotation.ts`), and so are the minutes where
  resting players rotate in.
- **Match documentation** (P3.22, ADR 0072; migrations 0086
  to 0088): `match_formats`
  (a club's own sports: periods in time or sets, their number and length,
  whether the clock stops, players on the pitch, the drawing; archived, not
  deleted) and `match_formations` (of one of these or of a shipped format
  by its key; the club's, or one group's own; the positions as JSON checked
  by the shared schema). The shipped ones are files in
  `packages/shared/src/matches/formats` with the same schema.
  `match_records` (one per activity: the team, copies of the format and
  formation it uses, so later changes never alter a match),
  `match_people` (who took part: the payloads name its rows, never person
  IDs, so merging duplicates moves one column and erasure clears it),
  `match_events` (append only: ID made on the device, tool, type, payload,
  the device and its own time, the corrected time, the event it corrects or
  voids; the log is its own history) and `match_playing_times` (derived:
  seconds, periods and whether they started, per match and person,
  rewritten in the transaction that stores events; no record history).
  Who keeps the clock, take-overs, accepted and ignored events and
  corrections are events too. `clubs.match_playing_time` turns the tool off.
  `match_notes` (a coach's own notes at a match: text, a recording or both,
  when it was made, whether the team's coaches may read it; changed and
  deleted by the author, so not events, and without record history;
  `clubs.match_notes` turns them off). The score is events of the tool
  `score`: which team and how many points, never who; `clubs.match_score`
  turns it off.
  Person IDs are declared in `matches.references.ts`.
- **Profile pictures** (P3.3, ADR 0061): `person_pictures` (one row per
  uploaded picture: `person_id`, `club_id` null for the common picture or
  the club of a club's own picture, `status` uploading → processing →
  ready or failed, `uploaded_by_person_id`); `people.picture_id` (the
  common picture shown), `club_profiles.picture_id` (the club's own,
  shown in that club first) and `club_profiles.hidden_picture_id` (a
  common picture a leader took away in the club); `clubs.hide_minor_pictures`.
  Set and removed by the person (from the consent age) or a guardian who
  acts for them; taken away in a club by `club.people.pictures.remove`
  (club managers, registrars) or, for a group's members,
  `group.people.pictures.remove` (head coach, team manager, owners).
  Shown as `PersonSummary.picture` through the presenter, like the name.
- **Call-ups across groups** (P2.10, ADR 0056): any active member of the
  club can be called up (ad hoc guests: participants of that activity only,
  marked as guests). A permanent guest of a group holds the group role
  "Gästspelare" (`roles.guest`; `group_memberships.guest`, kept by the role
  trigger): takes part and answers, takes no place, is not a player for
  duty quotas, and is in the default channel only with
  `groups.guests_in_channel`. A series has its own call-up
  (`activity_series.invitees_only`, `activity_series_invitees`) applied to
  its coming sessions, with per-session exceptions
  (`activity_invitee_overrides`, `added` or `removed`); `activity_invitees`
  stays the read model. A call-up goes out with its answer request or 72
  hours before the start; after that (and 15 minutes' grace) a removal is a
  revocation (`activity_callup_revocations`: reason, who, when; club-owned,
  readable by the person and their guardians; deleted with attendance's
  retention and on erasure). Not after the start, nor on an event's session.
- `activity_responses` (club-owned): one per activity and person on the
  roster: `status` (`attending`, `not_attending`), `note` (to the leaders,
  200 characters, may be about health: only the leaders and the person's
  family see it), `responded_by_person_id` (the person or a guardian with
  `sign_up`; full guardians hold every right), `responded_at`. Readable
  across clubs by the person and their guardians (`own_read`, for "My
  schedule").
- `attendance_records` (club-owned): one per activity and person:
  `status` (`present`, `absent`, `excused`), `role` (`participant`,
  `leader`), `guest` (a club member not on the roster),
  `recorded_by_person_id`, `recorded_at` (the device's time; the newer mark
  wins), `corrected_reason`, `guardians_told` (`absent`, `present`:
  what the guardians were last told by "Done", P3.33) and
  `guardians_told_at`. Leaders record from an hour before the start
  until `clubs.attendance_lock_days` (default 30) after it; then club
  managers and registrars correct, with a reason. Never deleted, except by
  the retention job.
- Counts include protected members; names of those attending are shown
  only to viewers who may read the group's roster, through the person
  presenter (protected members are counted, never named, for others).
- Legal basis: the membership (running the activity) and, for attendance,
  the club's grant reporting. Both are kept for the club's
  `attendance_retention_months` (at least 12, default 12, at most 120) after
  the activity ended, then deleted by the worker (`attendance:retention`;
  the activity stays); erasure removes the notes on a person's answers.
- Grant rules per session come from the country pack (`se`: LOK-stöd, at
  least 45 minutes, three participants aged 7–25, a leader of 13 or more);
  the leaders see them as hints.

### Events with sign-up (P1.6, ADR 0038)
- `events` (club-owned): a sign-up container for some groups
  (`event_groups`) or the whole club (`audience`). A group event can be
  sent to some of its groups' players only (P2.7e): `invitees_only` and
  `event_invitees` (club-owned, one per event and person, who invited them;
  readable across clubs by the person and their guardians for "My
  events"), chosen when it is created (the players, all ticked; those
  unticked are left out, `notInvited`). Only those invited sign up (and
  their guardians for them); the notice of publication goes to them. `status` (`draft`,
  `published`, `cancelled` with `cancelled_reason`), the period, a place,
  `price_text` (no payments before Phase 3), `registration_opens_at`
  (null: when published), `registration_closes_at`,
  `cancellation_closes_at` (null: the same), `capacity` (null: unlimited),
  `waitlist_mode` (`none`, `auto`, `offer`; default `offer` for group
  events, `auto` for club events), `offer_reply_hours` (default 24) and
  `questions` (JSONB, at most 20: `{ id, type, label, required,
  sensitive, options? }`, types short and long text, one or several
  choices, number, yes/no). Only the title and the start are required
  (P1.6b): without an end the event ends at the end of the start day in the
  club's time zone (23:59), sign-up closes at the start; an end before the
  start, or a deadline after the end, is `event_period_invalid`. Up to 20
  sessions are created with a group event; an `other` session carries
  `kind_label`.
- `event_activities` (club-owned): the event's activities (an activity
  belongs to at most one event). Each is called up (ADR 0036) to exactly
  the confirmed participants; unlinking lifts the call-up. Cancelling the
  event cancels them.
- `event_registrations` (club-owned): one open registration (`confirmed`,
  `waitlisted`, `offered`) per event and person; ended ones (`cancelled`,
  `declined`, `expired`, `removed`) stay. `registered_by_person_id` (the
  person or a guardian with `sign_up`), `queued_at` (the queue's order),
  `offer_expires_at`, `answers` (JSONB, non-sensitive questions),
  `sensitive_answers` (sealed with field-level encryption: shown only to
  organisers, the participant and guardians with `see_medical`),
  `decision_reason`, `decided_by_person_id`, `decided_at` (organisers'
  out-of-order moves and removals). Readable across clubs by the person
  and their guardians (`own_read`, for "My events").
- Places: every change locks the event row and counts confirmed and
  offered registrations; a freed place goes to the next in the queue in
  the same transaction (confirmed with `auto`, offered with `offer`).
  Offers past their time expire in the API's job runner
  (`events:expire_offers`), which offers the place to the next.
- Organisers: club managers; for group events those who manage every
  audience group; for club events also the board. The leaders of the
  audience groups and registrars read the registrations. Participants'
  names only for viewers who may read an audience group's roster; counts
  for everyone who sees the event.
- Retention: sealed answers are deleted 30 days after the event ends,
  registrations after the club's `attendance_retention_months`
  (`app.purge_expired_event_data`, run by `attendance:retention`); erasure
  clears a person's answers and scrubs them from history.

### Notifications (P1.7, ADR 0039)
Global, recipient-owned tables (row-level security on the person, not the
club; only the worker writes):
- `notifications`: the inbox. `recipient_person_id`, `club_id` (nullable,
  for display, retention and erasure), `category`, `type` (the catalogue in
  `packages/shared/src/notifications.ts`), `subject_type`/`subject_id`,
  `about_person_ids` (the wards or player it concerns, at most 10), `params`
  (IDs, enum values, counts, times, titles of activities and events; never
  names, notes or addresses), `dedupe_key` (unique per recipient: a
  redelivered event creates nothing), `read_at` (the only column people
  update). Texts are rendered when read, in the reader's language.
- `notification_deliveries`: one per channel and push device, `queued`,
  `held` (quiet hours or the daily email), `sent`, `failed` or `skipped`
  with a reason; system only, no record history (delivery log).
- `push_devices`: the account's phones (sealed Expo push token and its
  hash, platform, app variant, the app session it was registered in, last
  seen, disabled when Expo reports the token unregistered). Logging out of
  the app or ending its session in the sessions list removes the device.
- `accounts.notification_settings`: per category email `always` (in the
  daily email at 17:00 local time), `no_app` (only without an app with
  push) or `never`, and push on or off; quiet hours for push (default
  21:00–07:00) and lock-screen text. Missing keys mean the defaults.
  Mandatory emails (managers changed, member exports, the email change)
  ignore the settings; immediate types and notices about something within
  the next daily email plus 24 hours are emailed at once.

Who hears about what (guardians with `receive_messages` plus
`view_schedule`, `sign_up` or neither, depending on the type; leaders of
the activity's groups for late "not coming") is in the prompt's catalogue,
docs/prompts/P1.7-notifications.md.

### `calendar_feeds` (ADR 0021, ADR 0044)
Personal, secret, revocable iCalendar subscription URLs (P1.11), a global
table owned by `person_id` (RLS: the owner and system jobs; the fetch finds
one row by hash through `app.find_calendar_feed`). Columns: `scope`
(`my_schedule`, `group`, `club`; `club_public` is reserved for Phase 3),
`club_id` and `group_id` (null for `my_schedule`; checked per scope),
`person_ids` (`my_schedule`: empty means me and everyone whose schedule I
may see, also later wards), `label` (≤ 60), `token_hash` (SHA-256 of the
secret, unique), `last_fetched_at` (at most hourly), `access_lost_at`,
`revoked_at` with `revoked_reason` (`owner`, `regenerated`, `access_lost`,
`unused`, `erased`), `created_at`, `updated_at`. At most ten open feeds per
person. Endpoints: `GET/POST /me/calendar-feeds`, `PATCH/DELETE
/me/calendar-feeds/:feedId`, `POST /me/calendar-feeds/:feedId/regenerate`,
`POST /groups/:groupId/calendar-feeds` (`group.activities.read` and the
`calendar_feeds` entitlement), `POST /clubs/:clubId/calendar-feeds`
(`club.activities.read`), the feed `GET /cal/<secret>.ics` and the answer
links `GET/POST /calendar-answers/:token` (public). `schedule_entries`
gained `sequence`, `meet_place`, `address`, `latitude` and `longitude` for
the feeds.

### Record history (ADR 0017)
Every table has a trigger writing to `history.record_changes`: table, record
id, operation, changed columns with old/new values, actor, on-behalf-of,
request id, time. Separate from `audit_events`, which record business-level
actions; an operator's action on a club carries the `explanation` written for
its managers (ADR 0084). Actor names pass through the visibility service, so protected
persons appear as "Protected member" to those not allowed to see them.

History views (P1.9, ADR 0042): the member (in a club), group, activity,
series and event pages link to their history, read by club managers and
registrars (`person.history.read`, `group.history.read`,
`activity.history.read`, `event.history.read`); club managers with a second
factor also read the club's own panel, the club-wide changes
(`club.history.read`) and the audit log (`club.audit.read`). Not owners,
leaders, organisers, the person or their family: the person's own history is
in "download my data". What each column shows is the history view policy
(`apps/api/src/modules/audit/history-columns.ts`): values only for classified
columns and only while the viewer may see the field on the current record.

### Platform tables
`platform_operators` (`person_id`, validity, `label`: the short name other
operators see, `volunteer`, `agreement_signed_on`; written by
`scripts/install.sh` and by holders of `ops.operators.manage`),
`platform_operator_capabilities` (`person_id`, `capability`, validity,
`granted_by_person_id`; P3.26, ADR 0084: a volunteer holds `support` only, the
last holder of `operators` stays, both by trigger), `support_access_grants` (club-owned: `case_id`, `granted_by_person_id`,
`expires_at`, `revoked_at`; what a club lets the one who handles its support case
read, at most 72 hours, P3.26 part D; rows without a case are from before it and
open nothing), `subscriptions`, `plans`,
`invoices` (billing module, optional), `feature_flags`,
`revoked_app_sessions` (`handle`, a hash of the login session's ID,
`expires_at`; no person or account; read by the system only, deleted by the
worker's `notifications:retention` after 90 days, ADR 0028).

`test_server_users` (S.4, ADR 0086: `person_id`, `label`, the short name
operators see, `reason`, validity, `given_by_person_id`; one open row per
person): who may change the app to the test server. Given by an operator to an
adult with an account; the person reads their own row, operators all, no club
any. Deleted 12 months after it ended. `GET /me` answers `testServer` from it
when `TEST_SERVER_SWITCH` is on, and never on a test server.

The operator console's own tables (`ops.*`, no history, operators read):
`operator_actions` (what an operator did, to which club or resource, why, and
the explanation the club got; deleted when the audit log is), `system_status` (one row, every five
minutes), `job_runs` (every scheduled job with its last run), `app_versions`,
`club_stats` and `applet_stats` (numbers per club and per automation, counted
at night; no person IDs).

Messages from the operators to the clubs (P3.26 part C): `platform_messages`
(`kind` `security`/`operations`/`news`, `audience` `managers`/`members`,
`all_clubs`, `texts` per language, `status` `draft`/`awaiting_approval`/`sending`/
`sent`, `version`, the counted audience, who wrote, sent and approved it, and
how far it has come in numbers), `platform_message_clubs` (the chosen clubs, then
per club when it was sent, to how many, read by how many, confirmed and
reminded) and `platform_message_receipts` (per manager and club: read, confirmed;
seen by the person only, never by operators). Members have no receipt: their
notice gives them the text. Deleted 24 months after sending.

Support cases (P3.26 part D, ADR 0084): `support_cases` (club-owned: who wrote
it, the subject, the kind of page, the version, `status` `open`, waits for the
support, `waiting`, waits for the club, or `closed`, who handles it),
`support_case_messages` (club-owned: from the club or the support, by whom) and
`support_case_notes` (no `club_id` and no policy for clubs: operators with
`support` only). Texts are encrypted. What an operator opened with access is an
audit event of the club (`support.access.*_read`). Deleted 24 months after the
case was closed.

## Access in the database (ADR 0023)

Row-level security backs the authorization module: club-owned tables are
isolated by `club_id`; a person's own relationships (and their wards') are
readable in every club; `people`, `accounts` and `guardianships` are reachable
only by the person, their family and the clubs they belong to.

## Effective permissions (examples)

| Situation | Can |
|---|---|
| Owner of group G | Edit G, manage members and functions, run G's waiting list, manage G's chat rooms and calendar |
| `head_coach` of group G | Edit G's activities, take attendance, message G's members and their guardians, see contact details of G's members (including protected members, with icon) |
| `member` in G, age 15 with account | See G's schedule, respond, join G's chat rooms; sees other members except protected ones |
| `parent` of member P | Everything P can do, on P's behalf; add children; plus guardian-only rooms |
| `relative` of P with `view_schedule` | See P's schedule only |
| `treasurer` of club C | Club finance, fees; with MFA |
| `board_member` of C | Board documents, meetings; member list (limited fields) |
| `safeguarding_officer` / `club_manager` | Background-check status of leaders; ticking off (`verify`, safeguarding officers and registrars) with MFA |
| `club_manager` of C | Everything in C's administration: settings, roles (incl. other managers and group owners), members, join requests, waiting lists, history; with MFA |
| Signed-up person without club | Own profile, add children, search clubs, send join requests, join waiting lists, create a club (if allowed) |
| Platform operator | Nothing in club data. With a club's time-limited support access, whoever handles its case reads four pages: settings, groups, roles and a simple list of members (P3.26 part D); on the platform what their capabilities open (P3.26) |

### Chat (P2.1, ADR 0016, ADR 0047)
Club-owned tables (tenant RLS; outside a club context a person reads only
their own and their wards' memberships and those chats, for "Mina chattar"):

- `chats`: `kind` (`channel` | `direct`), `name`, `description`,
  `visibility` (`open`: the people of its groups see it and may join;
  `closed`: only those added), `default_for_group_id` (a group's channel:
  everyone in the group, created on first use, archived with the group),
  `created_by_person_id`, `archived_at`/`archived_by_person_id`,
  `has_children` (kept by the guardian rule), `last_message_id`/`_at`,
  `leaders_of_group_id` (P3.33: one person's chat with all the leaders of a
  group; one per writer and group). `clubs.write_to_leaders` (default on)
  lets members and guardians open one.
- `chat_groups`: the groups a chat was made for (none for direct messages
  and club channels). A chat is not owned by a group: its members are its
  own list, so chats across groups need no new model.
- `chat_members`: one row per chat and person: `status` (`active`;
  `offered`: a protected person who has not accepted, ADR 0022; `left`),
  `reason` (`creator`, `added`, `joined`, `group`, `guardian_auto`,
  `guardian_joined`, `leader_joined`; `group_tree` and `collection` for a
  section's or collection's reached members in its default channel, P3.20;
  `group_leader` for the leaders of a chat with a group's leaders, P3.33;
  everyone in the chat sees it), `role`
  (`owner` | `member`), `push` (`all` | `mentions` | `off`), the read
  pointer (`last_read_message_id`, no record history).
- `chat_messages`: partitioned by month on the UUIDv7 `id`; `kind` (`text`
  | `system`: an event with IDs, e.g. guardians added), `body` (≤ 4000,
  redacted in record history), `reply_to_message_id`, `edited_at`,
  `hidden_at`/`hidden_by_person_id`/`hidden_reason` (`sender` |
  `moderator`): a deleted message is hidden, never removed (ADR 0047).
  A client may choose a message's UUIDv7 (± 7 days) so a resend is safe.
- `chat_message_versions`: every earlier text of an edited message.
- `chat_message_attachments`: prepared for files; unused in the first
  revision. `chat_reactions`: one row per message, person and emoji.
- Child safety (P2.1 part B, migration 0040): `chat_reports` (a chat or one
  of its messages, the reporter, the reported sender, a reason code, a note,
  `open` | `closed` with an outcome); `chat_report_reads` (the two-person
  rule: one safeguarding officer asks, another confirms, both may read the
  reported chat for 24 hours; never the same person); `chat_mutes` (a
  member who may not write in the club's chats until `until`, or lifted).
  Only `club.safeguarding.handle` (the safeguarding officer's template role)
  reads them; the reported person never learns who reported.

The child-safety rules are SQL functions (migration 0037) the service and
the worker call: the **guardian rule** (`app.chat_enforce_guardians`: in a
chat with a child and an adult who is not a full guardian of a child in it,
or who leads a group a child in it is in, every full guardian of every
child member is a member, `guardian_auto`; they leave when it no longer
holds and cannot leave while it holds); **direct messages**
(`app.chat_direct_refusal`: adults with adults; to a child only their full
guardian, a leader of the child's group, or a child of the same group); and
**who may be added** (`app.chat_unaddable`: people of the channel's groups
or full guardians of them; a child adds only children of their groups).
Erasure takes the person out of every chat; their messages stay, shown as
"a former member". Endpoints: `GET /me/chats`, `GET|POST
/clubs/:clubId/groups/:groupId/chats`, `GET|POST /clubs/:clubId/chats`,
`POST /clubs/:clubId/direct-chats`, `GET|PATCH
/clubs/:clubId/chats/:chatId`, `.../members`, `.../join`, `.../leave`,
`.../settings`, `.../messages` (pages, send, edit, hide, versions,
reactions), `.../read`, and `POST /realtime/tickets` with the WebSocket
`/api/v1/realtime`.

### The file archive (P2.2, ADR 0049)
Club-owned tables (tenant RLS, record history; migration 0042):

- `audiences` and `audience_entries`: who reads something, shared with
  announcements (P2.3). An entry is `club` (members, their guardians whose
  link receives messages, the club's leaders and role holders), `group`
  (the group's members and their guardians), `group_roles` (`group_id` and
  `role_ids`: e.g. the group's leaders), `club_role` (`role_id`),
  `group_tree` (a group and every group below it, P3.20), `collection` (a
  collection's groups and the groups below them, P3.20) or `public`. `app.audience_includes(audience, person)` decides it in SQL.
- `document_folders`: the club's (`group_id` null) or a group's, with
  `parent_id` (at most five levels), `name` (unique among siblings),
  `audience_id` (null in a subfolder: its parent's), `purpose` (`files` |
  `notices` | `series` (P2.4) | `receipts`: a team cash desk's receipts,
  P3.8, hidden from the archive's lists and reached only through the desk),
  created and deleted by.
- `documents`: `folder_id`, `group_id` (the folder's), `kind` (`file` |
  `governing`, P2.4), `name`, `audience_id` (null: the folder's),
  `current_version_id` (the newest clean version), created and deleted by.
- `document_versions`: every version kept: `number`, `object_key`
  (`documents/<club>/<document>/<version>`), `file_name`, `size`,
  `content_type`, `sha256`, `status` (`uploading` → `pending` → `clean` |
  `infected` | `failed`), uploaded by and at, `scanned_at`,
  `object_deleted_at`. The club's storage use is the sum of the stored
  versions' sizes.

Reading follows the audience (or managing); managing is
`club.documents.manage` for the club's archive and every group's,
`group.documents.manage` or owning the group for a group's. Endpoints:
`GET|POST /clubs/:clubId/folders`, `GET|POST
/clubs/:clubId/groups/:groupId/folders`, `GET|PATCH|DELETE
/clubs/:clubId/folders/:folderId`, `POST .../folders/:folderId/folders`
(subfolder), `POST .../folders/:folderId/uploads` (a new file),
`GET|PATCH|DELETE /clubs/:clubId/documents/:documentId`, `POST
.../versions` (a new version), `POST .../versions/:versionId/uploaded`,
`GET .../download` and `GET .../versions/:versionId/download`.

Part B (migration 0043): `notice_attachments` (an activity's or event's
notice and a document; the notice's readers read the document while it is
attached, `app.document_readable`), `storage_quotas` (the club's own
limit, group null, and per group), `document_views` (when a person last
looked at a club's or group's documents; no record history) and on
`documents` `published_at`, `delete_after` and `deletion_notice_sent_at`,
on versions `notify` (push when visible). Endpoints: `GET|PUT
/activities/:activityId/attachments` and `/events/:eventId/attachments`
with `POST .../attachments/uploads`, `GET /me/documents`, `POST
/clubs/:clubId/documents/seen`, `GET|PUT /clubs/:clubId/storage`, `GET
/public/clubs/:slug/documents` and its downloads.

Governing documents (P2.4 part A, migration 0045): a series is a
top-level folder of the purpose `series` with a `series_kind`
(`statutes`, `annual_meeting_minutes`, `board_minutes`, `policies`,
`other`). Its documents are of the kind `governing` with
`governing_status` (`draft` | `adopted` | `superseded` | `archived`) and
`superseded_by_document_id`. Their versions are Markdown: `body` instead
of an `object_key` (the file name, size and `sha256` describe the text,
`status` is `clean`), and an adopted version carries `adopted_on`,
`effective_from`, the meeting (`adopted_activity_id` or
`adopted_event_id`), `adopted_by_person_id` and `adopted_at`; a trigger
refuses changes to an adopted version's text. `current_version_id` is the
version in force; a draft is the newest version not adopted. Settings the
text marks (`{{setting key = value}}`) become a `club_setting_decisions`
row with `document_version_id`. Endpoints: `GET|POST
/clubs/:clubId/document-series`, `POST /clubs/:clubId/governing-documents`,
`GET|PATCH|DELETE .../governing-documents/:documentId` (DELETE: drafts
never adopted), `GET .../versions/:versionId`, `POST .../adopt` (MFA) and
`POST .../archive`.

Signing (P2.4 part C, migration 0047): `document_signatures` (a version's
named signers with their role, and once signed the provider, level,
SHA-256 and time; a signed row is locked) and on versions
`signature_page_object_key` (the PDF the worker makes when everyone has
signed). Endpoints: `PUT .../documents/:documentId/versions/:versionId/signers`,
`POST .../signatures` (MFA, recent login), `GET .../signature-page` and
`GET /me/signature-requests`.

### Meetings and tasks (P2.4 part B, ADR 0049, ADR 0052)
Club-owned tables (tenant RLS, record history; migration 0046):

- `agenda_templates`: the club's own (`meeting_kind`, `name`, `items`
  JSON); the country pack's defaults are not stored.
- `meeting_agenda_items`: an activity's or an event's (exactly one),
  `position`, `title`, `presenter_person_id`, `duration_minutes`,
  `minutes` (Markdown); `meeting_decisions` (per item, in order) and
  `agenda_item_documents` (papers, read like a notice's documents).
- `meeting_minutes`: the governing document a meeting's minutes were
  assembled into (one per meeting).
- `tasks` (`kind` `action_item`; `duty_shift` since P2.6 and `automation`
  since P3.18 with `about_person_id`, ADR 0066; `group_id`, `title`, `description`,
  `due_date` or `starts_at`/`ends_at`, `needed`, the source: an agenda
  item, an activity or an event) and `task_assignments` (`person_id`,
  `counts_for_person_id`, `source`, `status` `planned` | `done` |
  `missed`, marked by and at).

Endpoints: `GET|PUT /clubs/:clubId/agenda-templates`, `GET|PUT
/activities/:activityId/agenda` and `/events/:eventId/agenda`, `POST
.../minutes`, `GET /me/tasks` (`app.my_tasks`) and `POST
/me/task-assignments/:assignmentId/status`.

### Announcements (P2.3, ADR 0053)
Club-owned tables (tenant RLS; migration 0044):

- `announcements`: the club's (`group_id` null) or a group's; `audience_id`
  (an ADR 0049 audience, never `public`), `title`, `body` (Markdown subset),
  `channels` (`board`, `push`, `email`), `important`, `pinned_until`,
  `expires_at`, `scheduled_at`, `sent_at`, `edited_at`, `withdrawn_at` and
  by whom, `created_by_person_id`, and the counts when sent
  (`recipient_count`, `email_count`, `push_count`). Record history.
- `announcement_reads`: who read which, and when (no record history).

Status: a draft (nothing sent, no time), scheduled (`scheduled_at`), sent
(`sent_at`), withdrawn. `app.announcement_readable(announcement, person)`
(sent, not withdrawn, in its audience), `app.announcement_read` (a read
mark or its read notice), `app.my_announcements` (the board across the
person's clubs and groups), `app.entries_people`/`app.entries_reach` (an
audience given as entries, before it is stored). Sending publishes
`announcement.sent`; the worker turns it into notices of the category
`announcements` (ADR 0039), and `announcements:due` sends scheduled ones.

### Car pools (P2.5 part A, ADR 0048)
Club-owned tables (tenant RLS, record history; migration 0048):

- `activities.transport_mode`, `activity_series.transport_mode` (copied to
  each session): none, `own` (the car pool is open until the start) or
  `shared` (a bus). An event's sessions are activities.
- `locations.distance_km`: from the club's starting place
  (`clubs.carpool_start_location_id`, a manager setting); everyone who adds
  places changes every place and its distance (`club.locations.create`,
  widened), archiving stays with `club.locations.manage`.
- When the way home leaves (P2.7f, migration 0057): an offer without a
  time home leaves `activities.carpool_return_minutes` after the end, else
  the driver's own minutes (`accounts.carpool_settings`), else the club's
  (`clubs.carpool_return_minutes`, with the starting place), else 15
  minutes. `accounts.carpool_settings` (adults; own account only) also
  holds the driver's seats, departure place and note for "Skapa
  samåkning", one tap under an activity in the group's list.
- `carpool_offers`: an activity's car (`driver_person_id`, `direction`
  `out` | `back`, `outward_offer_id` for a return trip copied from the
  outward one, `willing_only` with no seats, `seats` 1–8,
  `departure_place`, `departure_at`, `note` (the driver's free text, at
  most 300 characters: "room for a kit bag", "pets have been in the car";
  migration 0049), `distance_km` the driver's correction).
- `carpool_bookings`: a seat (`passenger_person_id`, `booked_by_person_id`,
  `status` `held` | `pending_guardian` | `cancelled`,
  `confirmed_by_person_id`/`confirmed_at`); one live seat per passenger and
  car.
- `guardianships.carpool_self_booking_age` (7–18, the guardian's choice;
  the highest of a child's guardians applies, each one's default the
  country pack's `childSelfBookingAge`, else 13) and
  `groups.carpool_stats_public` (the group's leaders).

The rule of two (`apps/api/src/modules/carpools/rule-of-two.ts`): a car
with the driver, no other adult and exactly one child who is not the
driver's ward holds that child's seat as `pending_guardian` until a
guardian with the right to act confirms; a confirmation lasts while the
situation does. Who rides with whom is shown to the car's driver and
passengers, their families and the activity's leaders; a protected
passenger only to the driver and their family. Notices: `carpool.changed`
in the outbox, category `carpool`, fixed texts.

Endpoints: `GET /activities/:activityId/carpool`, `POST|PATCH|DELETE
.../carpool/offers[/:offerId]`, `POST|DELETE .../bookings[/:bookingId]`,
`POST /me/carpool-bookings/:bookingId/confirm`, `GET|PUT
/me/wards/:personId/carpool-age`, `GET /me/carpools` (`app.my_carpools`),
`GET /clubs/:clubId/groups/:groupId/carpool-stats` and `PUT
.../carpool-settings`, `GET|PUT /clubs/:clubId/carpool-settings` and
`DELETE /clubs/:clubId/carpools?before=` (`club.carpools.manage`).
Erasure clears the departure place and the note of the person's drives.

### Expense claims (P2.5 part B, ADR 0048)
Club-owned tables (tenant RLS, record history; migration 0050), the
`finance` feature:

- `clubs.mileage_rate`: minor units of the club's currency per km (none:
  reimbursement off), a board setting of the registry (`mileage_rate`),
  changed only by a recorded decision (`app.apply_board_decision`; a
  decision of the rate alone publishes no privacy policy version). The
  country pack's `mileageRate` is the tax-free guide (SE 25 kr per mil, NO
  3.50 kr per km, 2026).
- `expense_claims`: `kind` `mileage`, `claimant_person_id`, `group_id`,
  `activity_id` (when one activity), `routed_to_person_id` (the activity's
  creator when they may attest), `amount_minor`, `currency`, `status`
  `submitted` | `approved` | `rejected` | `exported` | `paid`,
  `decided_by_person_id` (never the claimant), `decided_at`, `reason`,
  `exported_at`.
- `expense_claim_lines`: per drive (`offer_id`, kept as none when the car
  pool is deleted), `description` (date, direction, activity title),
  `quantity` (km), `unit_amount_minor`, `amount_minor`.

Permissions: `group.expenses.attest` (head coaches, team managers; owning
the group or a group above it gives it too),
`club.expenses.attest` (treasurers; also the CSV export) and
`club.expenses.read` (the queue: either). Endpoints: `GET
/me/expense-claims/claimable?clubId=`, `POST|GET /me/expense-claims`
(`app.my_expense_claims`), `GET /clubs/:clubId/expense-claims`, `POST
.../:claimId/decision`, `GET .../export?from&to` (CSV, at most 5000
claims, marked exported). Notices `expense.submitted` (whom it was routed
to, else the group's attesters, else the club's) and `expense.decided` (the
claimant). Erasure clears the reason on the person's claims; the claims
stay for the accounting.

### Paying claims (P3.9, ADR 0048 amended)
Club-owned tables (tenant RLS, record history; migration 0111), module
`apps/api/src/modules/expenses`:

- `expense_claims` also has `kind` `purchase` (for a group, or for the club
  when `group_id` is null), `receipt_status` `attached` | `explained` |
  `not_needed` with the `explanation`, `charge_cash_desk` (decided at
  approval), `paid_on`, `paid_by_person_id` (never the claimant),
  `paid_note`, `payout_batch_id`, the vouchers of the approval and of the
  payment, and an idempotency key. `expense_claim_lines` of a purchase have
  `spent_on`, `category_id` (a cash desk cost category) and `vat_minor`.
- `expense_claim_receipts`: a claim's documents in the club's hidden folder
  of purpose `receipts` (`expense_settings.receipt_folder_id`, which also
  has the next batch number). A receipt belongs to one claim only.
- `expense_payout_accounts`: a person's account in one club, number and
  holder sealed with the club's key, with the last digits and a keyed
  fingerprint.
- `expense_payout_batches` (`UB-<number>`, `bank_file` | `manual` |
  `swish`, `draft` | `sent` | `paid` | `cancelled`, the pay date, total and
  voucher) and `expense_payout_items` (one row per claim, one `payout_id`
  per claimant; a partial unique index keeps a claim in one live batch).
- `cash_desks.owed_minor`: what a desk owes the club for claims charged to
  it; `cash_desk_entries.claim_id` is the claim's cost entry.

Permissions: `club.expenses.pay` (treasurers; MFA, never on behalf of
someone) makes, sends, pays and cancels batches and sees the account
numbers; `club.payout_batches.read` is derived. Endpoints: `POST
/clubs/:clubId/expense-claims/receipt-uploads` and
`.../receipts/:documentId/versions/:versionId/uploaded`, `GET
.../expense-claims/:claimId/receipts/:documentId/download`, `POST
.../:claimId/paid`, `GET|PUT|DELETE /me/payout-accounts/:clubId`,
`GET|POST /clubs/:clubId/payout-batches` (a preview until `confirm`), and
on a batch `GET`, `.../file`, `.../payment-list`, `.../payouts`, `.../paid`
and `.../cancellation`. Person IDs are declared in `expenses.references.ts`.

### Buying out duties (P3.9, ADR 0050 decision 9)
Module `apps/api/src/modules/duty-buyouts` (migration 0112). `duty_quotas`
has the price of a shift (none: not offered), how many days before a shift
it must be done and whether the money goes to the group's cash desk;
`duty_types` a default and a highest price. `duty_buyouts` (group, season,
player, `shares` or one `assignment_id`, amount, `open | paid | cancelled |
refunded`, `source` `payment | manual`) is paid through a P3.6 request of
purpose `duty_buyout`, or marked by a planner. Paid shares count towards the
quota (`quotaCounts`). Endpoints: `POST /clubs/:clubId/duty-buyouts`,
`.../:buyoutId/cancellation` (the family or a planner), and for planners
`GET|POST /clubs/:clubId/groups/:groupId/duty-buyouts`.

`payment_receipt_documents` holds the PDF receipt of a payment and of each
refund, made by the worker (#32).

### Volunteer duties (P2.6 part A, ADR 0050)
Club-owned tables (tenant RLS, record history; migration 0051), module
`apps/api/src/modules/duties`:

- `duty_types`: `name` (unique among active ones), `instruction`,
  `instruction_document_ids`, `min_age`, `child_contact` `none` |
  `with_children` | `alone_with_children`, `required_qualifications`
  (prepared, Phase 4), `archived_at`. `alone_with_children` only where the
  country pack's `dutyRules.aloneWithChildren` is `allowed` (Sweden:
  `forbidden`) and the club has not forbidden it itself.
- Shifts are `tasks` of kind `duty_shift` (ADR 0052) with `duty_type_id`,
  `location_id`, `needed`, the time slot, `group_id` (none: the club's own)
  and optionally `source_activity_id` / `source_event_id`;
  `task_assignments` has `counts_for_person_id` (the player whose quota it
  counts for), `source` and `bought_out` (P3.9).
- `duty_quotas` (`group_id`, `season_id`, `shifts_per_player`); a group's
  quota counts its shifts and the club's own in the season's days.
- `duty_settings` (the club's `visibility`, `groups_may_change_visibility`,
  `alone_with_children_forbidden`) and `group_duty_settings` (a group's
  `visibility`); `task_swaps` (offered or asked-for swaps, part B);
  `duty_unavailability` (prepared, Phase 4; erasure deletes it).

Sign-up: the caller or a child they may act for, from the type's minimum
age, counting for one of the family's players of the shift's group
(chosen automatically when there is one; a club shift with nobody to
count for is an adult member's own). Planners assign with the same rules;
a leader's assignment is not cancelled by the family. Shifts are not
marked from "Mina uppgifter" (the planners mark them, part B).

Permissions: `group.duties.manage` (head and assistant coaches, team
managers; owners; the club's duty planners), `club.duties.manage` (club
managers: the club's own and every group's shifts), `club.duty_types.manage`
(club managers: the catalogue and settings) and `club.duties.read` (the
catalogue and settings for any of them). Endpoints: `GET|POST
/clubs/:clubId/duty-types`, `PATCH .../duty-types/:typeId`, `GET|PUT
/clubs/:clubId/duty-settings`, `GET|POST
/clubs/:clubId/groups/:groupId/duty-shifts[?from&to]`, `PATCH|DELETE
.../duty-shifts/:shiftId`, `POST|DELETE .../assignments[/:assignmentId]`,
the same under `/clubs/:clubId/duty-shifts` for the club's planners, `POST|DELETE
/clubs/:clubId/duty-shifts/:shiftId/signups[/:assignmentId]` (authenticated),
`GET /activities/:activityId/duty-shifts` (names for the planners, one's
own family's for others until the visibility setting) and `GET|PUT
/clubs/:clubId/groups/:groupId/duty-quotas`.

Part B (migration 0052): the planners mark a started shift done or missed
(`POST .../duty-shifts/:shiftId/assignments/:assignmentId/status`; only done
counts) and list past shifts with someone still planned (`GET
/clubs/:clubId/groups/:groupId/duty-shifts-to-mark`, `GET
/clubs/:clubId/duty-shifts-to-mark`). Visibility: the club's `open` |
`names` | `leaders` and, when the club lets them, a group's own (`GET|PUT
/clubs/:clubId/groups/:groupId/duty-settings`); with `leaders` only the
planners see who is on a shift. Swaps (`task_swaps`): `POST
/clubs/:clubId/duty-assignments/:assignmentId/swaps` (`offer` by the
holder's family, `request` by another family), `POST
/clubs/:clubId/duty-swaps/:swapId/take|accept|decline|withdraw`; the
counterpart always confirms and the assignment changes hands (`source`
`swap`). "Mina uppgifter": `GET /me/duties?clubId=` (the family's quotas in
the current season, coming shifts with free places, open swaps). "Mitt
schema": `SchedulePage.duties` on the first page and the personal calendar
feed (`app.my_duty_shifts`). Statistics: `GET
/clubs/:clubId/groups/:groupId/duty-stats?seasonId=` (CSV per person and
player: shifts and hours done, planned, missed). Notices in the category
`duties`: `duty.reminder` (the day before, `notifications:duty_reminders`
every 15 minutes), `duty.assigned` and `duty.swap` (event `duty.changed`),
to the person and the guardians who see their schedule.

### Plugins, grant reports and background checks (P2.7 part A, ADR 0051)

Migration 0053. Plugins are packages written against `@laganda/plugin-api`
(manifest, data fields, context, the `grant-reporting` and
`background-checks` capabilities, a conformance suite); the installation
bundles them (`apps/api/src/plugins.ts`, installed by `PLUGINS`, checked at
start).

- `club_plugins`: a club's enabled plugins with their `config` (validated
  against the manifest); `club_plugin_secrets`: their secrets, encrypted
  with the club's key, never returned (no history; changes audited by name);
  `plugin_state`: a plugin's key-value state per club.
- `grant_reports`: a scheme's period with the plugin's evaluation (IDs and
  reason codes only), totals, `status` `draft` | `locked` | `exported` |
  `submitted` | `accepted` | `rejected`, who locked it, a flag when
  attendance changed in a locked period, the submission's receipt (used from
  part B).
- `background_checks`: metadata only (type, issuing country, issued,
  verified, by whom, method, valid until, superseded, closed): never a
  document, a code or a negative outcome; `background_check_requests`: checks
  the club requested, with the plugin's reference. Both are erased with the
  person and merged with duplicates.
- `groups.adapted`: an adapted group (parasport, adapted activities); the
  plugin data field `disability` is "takes part in an adapted group", never
  health data about a person (decision of 2026-11-18).

Permissions: `ops.plugins.manage` (operators, MFA), `club.plugins.manage`
(club managers, MFA), `club.grants.read` (club managers, registrars,
treasurers), `club.grants.report` (registrars, treasurers),
`club.background_checks.manage` (club managers, registrars). Endpoints: `GET
/ops/plugins`, `GET /clubs/:clubId/plugins`, `PUT
/clubs/:clubId/plugins/:pluginId` (enable, configure, set or remove secrets),
`GET /clubs/:clubId/background-checks/types` (types and requirements of the
enabled plugins).

Grant reports (part B): `GET /clubs/:clubId/grants/schemes` (the enabled
plugins' schemes with last year's and this year's periods), `GET
/clubs/:clubId/grants/report?pluginId&scheme&period` (a draft is evaluated
again on every read and stored; a locked one is returned as locked), `POST
/clubs/:clubId/grants/reports/:reportId/lock` and `.../export` (the
plugin's files; the report becomes `exported`). The attendance views'
`hints` come from the enabled session-based grant plugins (no plugin, no
hints). Attendance changed in a locked period flags the report
(`attendance_changed_at`, worker job `grants:attendance_changed`). `adapted` is a field of the group (create, update, responses). The
plugins and their rules: [plugins.md](plugins.md).

### Background-check requirements and records (P2.8, ADR 0051, ADR 0047)

Migration 0059. The enabled background-check plugin of the club's country
(on by default) declares its check types and the categories that need a
check (`regular_contact_with_children`, `alone_with_children`, `overnight`:
required; `board`: recommended).

- `roles.background_check_category` (and on `club_type_roles` and
  `duty_types`): the category a role or duty type falls in, or none. The
  built-in template gives coaches and team managers
  `regular_contact_with_children`.
- `background_check_club_requirements`: the club's stricter requirements
  per plugin, category and check type: a shorter `recheck_months` (1–120)
  and/or `level` `required` for a recommended category. Never weaker.
- A person needs a check while they hold a role (club or group) or are
  assigned to a shift whose category is required. Status: `missing`,
  `expiring` (within 60 days), `valid`, `to_delete` (12 months after the
  last role that needed it; deleted only by a person with `manage`).
- `club.background_checks.verify` (registrars, safeguarding officers, MFA)
  records a shown check; `club.background_checks.manage` (club managers,
  registrars) sets requirements, requests and deletes. The overview is open
  to either (`club.background_checks.read`, derived).

Endpoints: `GET /clubs/:clubId/background-checks/overview` (keyset
paginated, filter by status), `GET|PUT
/clubs/:clubId/background-checks/requirements`, `POST
/clubs/:clubId/background-checks/records` (MFA), `DELETE
/clubs/:clubId/background-checks/records/:recordId` (MFA), `POST
/clubs/:clubId/background-checks/requests`, `GET
/me/background-checks?clubId=`. Enforcement: chat (`chat_background_check`)
and duties (`background_check_required`); duty shifts carry
`backgroundCheckRequired` for the viewer and assignments
`missingBackgroundCheck` for leaders. Events `background_check.expiring`
(60 and 14 days) and `background_check.follow_up` (weekly, counts only)
from the API's daily job `background_checks:reminders`.

### Facility booking (P3.15 part A, ADR 0079)

Migrations 0109 and 0110, module `bookings`. `locations` stays the register
of places; one becomes bookable when it gets a `booking_places` row.

- `booking_places`: a location's units (1–24), slots of 15 or 30 minutes, how
  far ahead and how late one may ask, the buffer around outside renters'
  times, free cancellation, who books directly (`direct_for`,
  `direct_weekdays`) and whether members may rent (`members_may_rent`).
- `booking_spaces`: what people book, a name and its `units`. Two spaces
  collide exactly when they share a unit. Archived, never deleted.
- `booking_hours`: opening hours per ISO weekday, and dates that differ, in
  the club's local time. A weekday without a row is closed.
- `booking_requests`: who wants a space (`renter_kind` `group`, `person`, or
  `none` for a blocked time), for what (`purpose`, `note`), and the answer to
  all its times as one (`requested`, `approved`, `partly_approved`,
  `declined`, `expired`, `cancelled`).
- `bookings`: one row per time of a request. A weekly series keeps its local
  time over a change to or from daylight saving time.
- `booking_occupancies`: the units of confirmed bookings, derived and without
  history. An exclusion constraint makes a double booking impossible; whoever
  loses gets `409 space_taken`.

A group's request is confirmed at once where the place allows it and the
space is free; otherwise it waits, also when it collides. Whoever decides
approves all, approves the free times, or declines with a reason. The API
job `bookings:due` expires requests whose first time has come, and reminds
those who decide after three days and the day before. `series_id`,
`programme_id` and `activity_id` are for activities that book their place
(part C), and are not written yet.

Endpoints: `GET|PUT /clubs/:clubId/locations/:locationId/booking-setup`
(a PUT without `confirm` previews), `GET /clubs/:clubId/booking-places`,
`GET /clubs/:clubId/booking-places/:placeId/calendar?from&to` (at most 31
days), `POST /clubs/:clubId/booking-checks` (writes nothing),
`GET|POST /groups/:groupId/booking-requests`,
`GET|POST /clubs/:clubId/booking-requests`, `GET /me/booking-requests`,
`GET /booking-requests/:id`, `POST /booking-requests/:id/decision`,
`POST /booking-requests/:id/cancellation`, `POST /bookings/:id/cancellation`.

## Permissions (implemented policies)

The authorization module (ADR 0006, ADR 0025) has one policy per permission
(`packages/shared/src/permissions.ts`, policies in
`apps/api/src/modules/authorization/authorization.policy.ts`). "Insider" means
any current relationship with the club: active or paused member, a club role,
a current employment, or guardian of an active or paused member. Without one, everything in
the club answers 404; with one but without the permission, 403. "Owner"
includes owners of parent groups; "leader" is any role holding `group.lead`
(the template's leader functions). Since P1.15 (ADR 0046) the policies ask
for permissions (`actor.holds(permission, club | group)`), never for role
names; the role names below are those of the built-in template, which gives
each role the permissions listed here.

| Permission | Resource | Allowed for |
|---|---|---|
| `club.read` | club | insiders |
| `club.settings.update` | club | club managers, with MFA |
| `club.setup.manage` | club | whoever may change the club's settings, without MFA: the guide for new clubs remembers which steps are done, nothing else (ADR 0087) |
| `club.look.manage` | club | whoever may change the club's settings, without MFA: the club's colours, variant and logo (ADR 0092) |
| `club.roles.manage` | club | club managers, with MFA |
| `club.privacy.cases.manage` | club | data protection contacts; the club managers and the chair open the page too, with MFA. Which cases they get: "Questions about personal data" |
| `club.privacy.cases.ask` | club | members, people with a role, employees, and guardians of a member; never on behalf of somebody |
| `privacy_case.handle` | privacy_case | whoever gets the case now (never the asker or whom it is about), with MFA; 404 for everyone else |
| `privacy_case.follow` | privacy_case | whoever asked: about themselves, or about a child while they are its full guardian; 404 for everyone else |
| `club.members.read` | club | the member register (P1.2): club managers and registrars (full), the board roles (limited); see "The member register" |
| `club.members.manage` | club | registrars; club managers with MFA (pause, resume, end, change type) |
| `club.members.export` | club | club managers and registrars, with MFA and a login in the last 15 minutes |
| `group.read` | group | insiders; archived groups only managers, registrars and owners |
| `group.update` | group | club managers, owners |
| `group.owners.manage` | group | club managers; owners if the club allows co-owners |
| `group.move` | group | moving a group with its subtree (P3.20): those who may place groups under its current parent (`group.update` there or owning it) and, checked by the endpoint, under the new one; at the top of the club only club managers; not on behalf of someone; never a collection |
| `group.reached_members.read` | group (a section or collection) | the group's leaders and owners (a section's also those of the sections above it) and those who read every group's members (managers, registrars), not on behalf of someone; never the reached members themselves (P3.20) |
| `group.money_summary.read` | group (a section or collection) | a section's: its desk's readers and keepers and holders of `club.cash_desks.read`/`.manage`; a collection's: only holders of `club.cash_desks.read`/`.manage`, never its owners or leaders; the books' figures only for those who read the books (P3.20) |
| `group.members.read` | group | managers, registrars, owners; for active groups also everyone in the group, guardians (with `act_on_behalf`) of its members |
| `group.members.manage` | group | club managers, owners |
| `club.activity_profiles.read` | club | everyone with a relation to the club: what a group can be (P3.23), and the club's words on a form's rules (P3.24); a team's own forms are read with `group.read` |
| `club.activity_profiles.manage` | club | club managers, not on behalf of someone: the club's own profiles, its default and which tools are used; a group's own choice is `group.update`, its parts and the details about its members `group.members.manage` (P3.23) |
| `group.badges.award` | group | the group's head and assistant leaders (role permission) and owners, not on behalf of someone: who in the group has which badge, giving and taking back; giving only where the profile has the tool (P3.23 C) |
| `person.badges.read` | person (`?clubId`) | the person, guardians with `act_on_behalf`, and those with `group.badges.award` for one of the person's groups in the club (P3.23 C) |
| `club.public_pages.manage` | club | the club's public page (P3.11): settings, preview, contacts, on and off; holders of the permission, not on behalf of someone |
| `group.public_page.manage` | group | what a group shows on it: holders of the group permission (head coaches, team managers) and owners, not on behalf of someone; never more than the club allows |
| `club.public_posts.publish` | club | the club's news, every waiting post of its teams, and reports (P3.11 B): holders of the permission, not on behalf of someone |
| `group.public_posts.publish` | group | the team's posts, published at once, and those that wait: holders of the group permission (coaches, team managers) and owners, not on behalf of someone |
| `group.public_posts.write` | group | writing for the team: those who publish, those who keep its matches' score (a match report), and its members from the own-account age where the team lets them (`memberPosts`); never on behalf of someone |
| `public_post.read` / `.write` / `.approve` / `.withdraw` | post | read: those who publish, its writer and the writer's full guardians; write: those who publish and its writer; approve: those who publish (the service refuses one's own, and a child as the approver); withdraw: as read. Never on behalf of someone |
| `club.public_marks.set` | club | one group, event or result shown or hidden: `club.public_pages.manage`, or `group.public_page.manage` in one of the groups it belongs to (the club's own things: only the former) |
| `club.training_library.read`, `club.training_library.contribute` | club | those who hold `group.activities.manage` for some group in the club, or `club.training_library.manage`, not on behalf of someone: read and copy what is shown to the club, and write one's own (P3.13); somebody else's draft is a 404 for everyone, managers included |
| `club.training_library.manage` | club | club managers (role permission), not on behalf of someone: change and archive every item shown to the club (P3.13) |
| `club.training_library.share` | club | those who hold it in the club or in one of its groups (templates: club managers, head coaches; group owners appoint head coaches, but owning a group does not give it), not on behalf of someone: share the club's items with other clubs and stop sharing them (P3.13 part C). What is shared is read by everyone signed in |
| `activity.training_plans.manage` | activity | whoever manages the activities of at least one of its groups, not on behalf of someone: read and choose the training plan, also the series' (P3.13 part B) |
| `group.waitlist.manage` | group | the waiting list (P1.10b): club managers, owners of the group or a parent group (archived groups: club managers only); not leaders who are not owners, registrars, members or guardians |
| `club.waitlists.read` | club | all waiting lists and the out-of-turn decisions: club managers and registrars; not owners or board roles |
| `person.profile.read` | person (`?clubId`) | the person and their guardians with `act_on_behalf`; in the club: managers and registrars, owners and leaders of the person's groups, and (unless the person is protected) people in the same group, their guardians |
| `person.profile.update` | person | the person, guardians with `act_on_behalf`: the profile, the contact details and the name (`PATCH /people/{id}/name`; the audit event says that the name changed, never to what). The installer's name for the first operator (`OPERATOR_GIVEN_NAME`) is asked for on the start page until it is changed |
| `person.protection.set` | person | global flag: the person, guardians with `act_on_behalf` (the service requires a parent or legal guardian); club flag (`?clubId`): club managers, with MFA |
| `person.guardians.read` | person (`:personId`) | the ward, any active guardian of the ward (relatives see names only, no invitations) |
| `person.guardians.manage` | person (`:personId`, or the ward of `:guardianshipId`/`:invitationId`) | full guardians with `act_on_behalf`, the ward themselves (the service allows relatives and contact persons only, from `consent_age`); never a relative, never on behalf of someone |
| `person.merge` | person (`:personId`, the kept person of `:mergeId`; `?clubId`) | a full guardian (the service requires one of both people); a club manager with MFA for two members of the club |
| `person.own_login.invite` | person (`?clubId`) | full guardians; club managers and registrars of a club the person is a member of |
| `club.guardians.manage` | club | club managers, registrars; ending a full guardian's guardianship only a club manager with MFA and a reason |
| `group.activities.read` | group | the group calendar (P1.4): club managers and registrars, owners, everyone in the group (any function), guardians of its members with `view_schedule` |
| `group.activities.manage` | group (not archived) | adding activities and series: club managers, owners, head and assistant coaches, team managers |
| `activity.read` | activity (`:activityId`, `:seriesId`) | readers of any of its groups (as `group.activities.read`); others in the club 403, outside it 404 |
| `activity.manage` | activity | those who manage every one of its groups (as `group.activities.manage`) |
| `club.activities.read` | club | the club calendar and double bookings: club managers, registrars, the board roles |
| `club.locations.manage` | club | club managers |
| `club.facilities.manage` | club | role permission (template: club managers), not on behalf of someone: which places can be booked, their spaces, opening hours and rules (P3.15) |
| `club.bookings.decide` | club | role permission (template: club managers), not on behalf of someone: blocking times and booking at once (P3.15) |
| `club.bookings.read` | club | derived: `club.bookings.decide` or `club.activities.read`: all requests; a private renter's name only with `club.bookings.decide` or `club.fees.read` (P3.15) |
| `club.bookings.rent` | club | derived: the club's members and those who decide, not on behalf of someone; the service requires an adult and a place where members may rent (P3.15) |
| `booking_request.read` | booking request (`:bookingRequestId`) | the renter (the person, or those who plan the group's activities) and holders of `club.bookings.read` (P3.15) |
| `booking_request.decide` | booking request | `club.bookings.decide`, not on behalf of someone; never a leader for their own group (P3.15) |
| `booking_request.cancel` | booking request (`:bookingRequestId`, or that of `:bookingId`) | the renter, and `club.bookings.decide` (P3.15) |
| `activity.respond` | activity | members of one of its groups and guardians with `sign_up` of one (P1.5); the controller limits whom (the caller, those wards), the service the roster |
| `activity.responses.read` | activity | the leaders' list of answers: those who manage one of its groups and `other_leader`; not physios, members or guardians |
| `activity.attendance.manage` | activity | taking attendance: as `activity.responses.read`, club managers and registrars; after the lock only club managers and registrars (corrections) |
| `group.attendance.read` | group | a group's attendance summary: its leaders and owners (also of parent groups), club managers, registrars |
| `ops.backup.read` | platform (the installation, no IDs) | platform operators (in a self-hosted installation its administrators), with MFA: `GET /api/v1/ops/backup-status` |
| `ops.overview.read` | platform | platform operators with any capability, with MFA: the console's first page, with what their capabilities concern (P3.26, ADR 0084) |
| `ops.clubs.read`, `ops.clubs.manage` | platform, club | capability `clubs`, with MFA: the clubs by name, country, access and numbers, never members; inviting a manager by email while the club has at most one (a recent login) |
| `ops.sessions.end` | platform | capability `clubs`, with MFA and a recent login: ending a person's sessions by login address |
| `ops.jobs.read`, `ops.jobs.manage` | platform | capability `maintenance`, with MFA: jobs by task and cause, the automations' numbers; running failed jobs and messages again, dropping jobs |
| `ops.database.read` | platform | capability `maintenance`, with MFA: the database report |
| `ops.messages.read`, `ops.messages.send` | platform | capability `messages`, with MFA (sending and approving: a recent login): messages to the clubs, with counts and the clubs that have not confirmed, never people (P3.26 part C) |
| `club.support.manage` | club | whoever holds it in a club role (managers from the start): cases with the support, giving its handler access (with MFA) and taking it back (P3.26 part D) |
| `ops.support.read`, `ops.support.manage` | platform | capability `support`, with MFA: cases and notes, never who in the club wrote; a club's four pages only with its access, for the one who handles the case (P3.26 part D) |
| `ops.suspensions.confirm` | platform | capability `clubs`, with MFA (confirming: a recent login): an administrator's suspension that nobody else in the club can confirm, without who it is about (ADR 0087) |
| `ops.operators.read`, `ops.operators.manage` | platform | capability `operators`, with MFA (changes: a recent login): who may do what, what operators have done, appointing, changing and ending |
| `ops.test_users.manage` | platform | capability `operators`, with MFA (changes: a recent login): who may change the app to the test server (S.4) |
| `ops.anti_abuse.manage` | platform | platform operators, with MFA: the address ranges whose sign-up and joining requests always meet a challenge (S.1, ADR 0018) |
| `ops.hosting.manage` | platform | platform operators, with MFA: the hosting organisation's name, link, texts and logo |
| `ops.sources.manage` | platform | platform operators, with MFA: the watch sources' health and following counts, adding catalogue feeds, disabling a source (P3.19, ADR 0067) |
| `club.watches.read` | club | the board roles and communications: the club's watch inbox, marking items read (P3.19) |
| `club.watches.manage` | club | club manager, chair, secretary, communications, not on behalf of someone: the sources and keywords, marking items handled, forwarding as an announcement draft (with the announcement permission) |
| `group.playing_time.manage` | group | head coaches and assistant coaches in the template, not on behalf of someone: line-ups and playing time of the team's matches, the team's own formations (P3.22, ADR 0072). Owners do not derive it; club managers, team managers, players and guardians do not have it |
| `group.match_formats.choose` | group | derived, given by no role: the forms the team plays (ADR 0073, amendment). From `group.playing_time.manage` in the group and from `group.update` |
| `group.match_score.record` | group | head coaches, assistant coaches and team managers in the template, or a role of the club's own, not on behalf of someone: the match clock and the score, without line-ups, players or notes (P3.22 part C). Owners do not derive it but may give roles with it |
| `activity.match.use` | activity | whoever may use at least one match tool in one of the activity's groups; the answer holds only those tools' events, and players only for who sees playing time. Given by no role |
| `club.match_formats.manage` | club | club managers: the club's sports and formations, and its words on a form's rules (P3.24) |
| `club.match_formats.read` | club | holders of `club.match_formats.manage` and of a match tool's permission (`group.playing_time.manage`, `group.match_score.record`) in any group; a team's own formations only for its coaches and the managers. Given by no role |
| `group.cash_desk.manage` | cash desk (`:deskId`, or the desk of `:groupId`) | the team cash desk's keepers (P3.8, ADR 0068): team managers in the template and holders of `club.cash_desks.manage`, not on behalf of someone; recording deposits and costs with receipts, own reversals on the day, contributions, reminders and cancellations. Owners of a group neither derive it nor may give it |
| `group.cash_desk.read` | cash desk | head coaches and team managers in the template, keepers and holders of `club.cash_desks.*`, not on behalf of someone: the desk, its entries and receipts, contributions and who has paid (a cancellation's reason only for keepers); owners may give roles with it |
| `club.cash_desks.read` | club | treasurer, chair, vice chair and auditor in the template (and `club.cash_desks.manage`), not on behalf of someone: every desk read only, the overview, reconciliations, categories and the CSV export |
| `club.cash_desks.manage` | club | treasurers, not on behalf of someone: creating, changing and closing desks, transfers and reversals of others' entries (with MFA), categories, reconciliation (never of a period in which they recorded entries) |
| `cash_desk.summary.read` | cash desk | the families' summary (balance and totals per category, no names): participants of the desk's group and guardians with `act_on_behalf` of one, only when the desk shares it; also every reader of the desk. Given by no role |
| `ops.applets.review` | platform | platform operators, with MFA: the review queue of applets clubs offered to the catalogue, approving, rejecting, asking for changes, blocking (P3.18, ADR 0066) |
| `club.automations.manage` | club | club managers, not on behalf of someone: installing, changing and building automations, the run log, previews and test sends; each run also checks the trigger's and the actions' own permissions for the installer (P3.18) |
| `club.access_state.update` | club | platform operators, with MFA (read-only and suspended clubs, also with billing off) |
| `billing.plans.read` | platform | platform operators, with MFA (billing on only) |
| `billing.subscription.read` | club | club managers and treasurers; platform operators with MFA (billing on only) |
| `billing.subscription.manage` | club | platform operators, with MFA (billing on only): assign a plan, change the status, extend or end a trial |
| `billing.subscription.change` | club | club managers, with MFA, not on behalf of someone (billing on only): choose a plan, cancel, resume |
| `billing.account.manage` | club | club managers and treasurers, with MFA, not on behalf (billing on only): billing details, payment method |
| `billing.invoices.read` | club | club managers and treasurers; platform operators with MFA (billing on only): invoices, credit notes, PDFs |
| `billing.plans.manage` | platform | platform operators, with MFA (billing on only): create and change plans and prices |
| `billing.subscriptions.list` | platform | platform operators, with MFA (billing on only): every club's subscription (club name and country only) |
| `billing.invoices.list` | platform | platform operators, with MFA (billing on only): invoices and payments of every club, CSV exports |
| `billing.invoices.manage` | platform | platform operators, with MFA (billing on only): bank payments, credit notes, resends |
| `club.create` | platform | anyone logged in with `CLUB_CREATION` `open` or `approval` (then a request); only platform operators, with MFA, with `operators_only`. The service also requires a verified email and a completed profile |
| `club.creation.decide` | platform | platform operators, with MFA |
| `club.join_requests.manage` | club | club managers, registrars |
| `club.invitations.manage` | club | club managers, registrars (a role preset also needs `club.roles.manage`) |
| `club.handover.respond` | handover | the proposed successor (accept, decline) and the proposer (cancel); nobody else learns that it exists |
| `club.managers.claim` | club | the board chair, with MFA, when the club has no active manager |
| `club.managers.reassign` | club | platform operators, with MFA (reason recorded; no access to club data; only in a club nobody administers) |
| `person.consents.read` | person (`?clubId`) | the person, full guardians, club managers, registrars; status only for owners and leaders of the person's groups (P1.8a) |
| `person.consents.manage` | person (`?clubId`) | the person (from the consent age), full guardians (giving below the consent age, withdrawing until the adult age, their own contact purposes), registrars and club managers (a paper consent with a note, withdrawing on request) |
| `group.consents.read` | group | the group's leaders and owners (also of parent groups), club managers, registrars |
| `group.leaders.write` | group | those in the group and guardians of someone in it, not its own leaders, not archived, never on behalf (P3.33); the service applies the club's setting and ADR 0047 |
| `group.channels.create` | group | holders of `group.channels.create` (template: `member` (children too), `head_coach`, `assistant_coach`, `team_manager`) and owners; never acting on behalf (P2.1) |
| `club.channels.create` | club | holders (template: `club_manager`, `chair`) (P2.1) |
| `club.chats.direct` | club | insiders, not acting on behalf; the service applies the direct-message rules (P2.1, ADR 0047) |
| `chat.read` | chat | its members (also offered), full guardians of a member, the people of its groups for open channels, its managers, and leaders of its groups when children are in it; messages for active members only; 404 for everyone else (P2.1) |
| `chat.join` | chat | the people of its groups for open channels, full guardians of a member, leaders of its groups when children are in it, someone offered it (P2.1) |
| `chat.post` | chat | active members while it is not archived (P2.1) |
| `chat.manage` | chat | its creator while in it, owners of its groups and holders of `group.channels.manage` there (`head_coach`); club channels: holders of `club.channels.create`; never direct messages (P2.1) |

Endpoints for "my" data (`/me`, `/me/clubs`, `/me/groups`, `/me/wards`,
`/me/preferences`, `/me/profile`, `/me/join-requests`,
`/me/club-creation-requests`, `/me/manager-handovers`, `/me/schedule`, and for families
`POST /me/wards`, `/me/trusted-people`, `/me/duplicates`,
`/me/adult-guardians`, accepting a guardian invitation and ending a
guardianship, where the service checks who may) need only a login; looking
up a guardian invitation by its link is public. So
do the club search, asking to join (the service checks each person is the
caller or a ward with `act_on_behalf`) and accepting an invitation; looking
up an invitation by its link or code is public. Appointing, removing and
handing over managers use `club.roles.manage`. `GET /me/clubs` lists, per club, the
club-level permissions the caller holds (for navigation; permissions that need
a second factor are listed without one, the endpoints still ask for it);
`GET /me/group-permissions?clubId=` lists the same per group of the club the
caller may see, with the tools the group uses (for the function search).
A guardian acting for a ward (`X-On-Behalf-Of`) is evaluated as the ward,
with the ward's memberships only (never their roles, ownerships, leader
functions or employments); history and audit record both.

### Field visibility

`GET /api/v1/people/:personId?clubId=` returns fields by relationship
(`profileAccess`). Phone, address and gender reach other members and leaders
only if the person shared them with the club (`club_profiles.shared_fields`).
The club's registrars (`club.people.details` or `club.people.contact.edit`)
see phone and address regardless, and the login email read-only (ADR 0057,
P2.7d).

| Viewer | Fields |
|---|---|
| The person, guardian with `act_on_behalf` | everything: birth date, gender, phone, address, club profile (member number, membership, groups), guardians with phone numbers |
| `club.people.details` in the club (registrar) | birth date; phone and address (shared or not), shared gender; login email; member number, membership, groups; guardians with phone numbers and login emails |
| `club.people.contact.edit` without `club.people.details` (club manager) | the name, phone and address, login email, guardians with phone numbers and login emails |
| Owner of one of the person's groups, or `group.people.details` in one (its leaders) | birth date, shared phone, member number, groups, guardians with phone numbers |
| Same group, their guardians | name only (never a protected person); the shared phone with the person's `contacts_group` or `contacts_club` consent, and guardians who gave theirs (P1.8a) |
| Anyone else in the club | nothing, or with the person's `contacts_club` consent the name and shared phone (never a protected person) |

## Age and child-safety rules (configured per country pack)

- `consent_age` (SE: 13) for data processing based on consent.
- `own_account_min_age` (default 13) — younger children have no login and no email.
- `adult_age` (18) — guardians' default rights end.
- Chat (P2.1, ADR 0047): no adult alone with a child. When a leader or another
  adult who is not their guardian is in a chat with a child, the child's
  full guardians are added with the whole history; other adults cannot
  start a direct message with someone else's child; children chat with
  children of their groups; guardians see their child's chats and who is
  in them and may join visibly. Rules in "Chat" above.

### Public club pages (P3.11, ADR 0077)

Migrations 0103 and 0104. What everyone on the internet may read about a club,
at `/c/<slug>`. All tables are the club's, with row-level security.

- `club_looks` (migration 0147, P3.32, ADR 0092): the club's own look on its
  pages for members, in the app and here: `variant` (null: the one that follows
  from the club's activity profile), `primary_colour`, `accent_colour` (null:
  the variant's) and `logo_picture_id`. No row: nothing chosen. Read through
  `app.club_look(club)` in the statement that reads the clubs. The columns with
  the same names in `club_public_sites` are written alongside by triggers for
  servers of the version before; a later migration drops them.
- `club_public_sites`: one per club that has set something up. On since
  `turned_on_at` (null: off), theme, colours, the text about the club, the
  blocks of the home page in order, which items teams may show
  (`group_items`), whether search engines may index it, the logo.
- `group_public_settings`: a group's address (`slug`, unique in the club, made
  by a trigger from its name), its `items`, `shows` (`names` or `times`, for
  children's groups) and an introduction.
- `public_marks`: a single group, event or result shown or hidden, where
  somebody has said something else than the item's default.
- `public_contacts`: a role or a label, for the club or a group, with a
  function's email and telephone. Who holds the role is looked up when read.
- `public_pictures`: the club's logo, and the pictures of posts: who can be
  recognised (`nobody`, `picked`, `others`), hidden parts (`masks`), the
  alternative text, `visibility` (`held` with a reason, `shown`, `hidden` by a
  report, `removed`) and a `version` that changes when it is made again.
- `clubs.public_squads` (`none`, `adults`, `all`), `public_post_approval`,
  `public_children_months`; `match_records.result`.
- `public_posts` (migration 0117): a match report, a blog post or the club's
  news, with an ID made by the writer's device. `status`: `draft`,
  `submitted`, `waiting` (`waiting_reason`), `published`, `returned`,
  `withdrawn`. A change to a published post lies in `pending` until it passes.
  `revision` (also on a post's pictures) counts what an approver reads: they
  approve the revision they had in front of them, or read it again.
- `public_post_mentions`: who a text mentions. The text holds `@{token}`; the
  name is written when somebody reads it. `public_picture_people`: who is in a
  picture.
- `public_reports`: what visitors have reported, with nothing about them.
- `public_posts:check` (worker) is the only code that publishes: submitted,
  the pictures ready, then `published`, or `waiting` with a reason. It is asked
  again when a picture is ready or a match is over (`public_posts:due`).
- Events: `public_post.submitted`, `.waiting`, `.published`, `.returned`,
  `.shown` (to those in it and their guardians), `.reported`,
  `public_picture.uploaded` and `.held`; notices of the category `website`.
- Visitors read only through the functions `app.public_*`. Who may be named is
  decided by `app.publishable_people`, the same rule as `mayBePublished` in
  `packages/shared` (a test compares them). A children's group:
  `app.is_childrens_group`.

### Programmes and templates (P2.9, ADR 0054)

Migration 0060. A programme groups activities and duty shifts (a cup, a
camp, a match day, a cleaning day); a template keeps them without people.

- `programme_templates`: a group's (`group_id`) or the club's template;
  `day_count` (1–31), `event_settings` (the sign-up laid out with it, as days
  before the first day), archived. `programme_template_slots`: the teams
  ("Lag 1") with a default group. `programme_template_items`: activities and
  duty shifts with day offsets and wall-clock times in the club's time zone,
  their slots, places by reference (or text), duty type and need; a shift may
  belong to an activity item. At most 300 items.
- `programmes`: title, the template and edition it came from, the event it
  belongs to (at most one programme per event), first and last day;
  `programme_groups` its groups. `activities.programme_id` and
  `tasks.programme_id` put items in it; they keep all their behaviour.
- Laying out maps each slot to groups, replaces places, previews (warnings:
  location conflicts, past dates, slots without a group; refusals: archived
  places and duty types, the country rule, groups) and creates everything in
  one transaction or nothing. Removing a programme works only while nothing
  is answered, registered, assigned or offered.

Permissions: `club.programmes.manage` (club managers), and the group's own
`group.activities.manage` (with `group.duties.manage` for shifts and
`club.events.create` for an event). Endpoints:
`GET|POST /clubs/:clubId/programme-templates`,
`GET|PATCH|DELETE /clubs/:clubId/programme-templates/:templateId`,
`POST …/:templateId/preview` and `…/apply`,
`GET /clubs/:clubId/programmes`, `GET /groups/:groupId/programmes`,
`GET /clubs/:clubId/programmes/:programmeId` and `…/timeline?day=`,
`POST …/:programmeId/copy/preview` and `…/copy`,
`DELETE /clubs/:clubId/programmes/:programmeId`,
`POST /events/:eventId/programme`, `GET /me/programmes?clubId=`.

