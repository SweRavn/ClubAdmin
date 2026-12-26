# 0069 — Sections and collections: one tree of groups for leading and money, collections for reach

**Status:** Accepted (2026-12-17, the maintainer's decisions of
2026-12-17); built in P3.20, 2026-12-17. Amends ADR 0019 (the group hierarchy),
ADR 0025 (membership through the hierarchy), ADR 0049 (audiences), ADR 0063
(cost centres in a tree) and ADR 0068 (a section's cash desk).

**Context.** Clubs organise their groups above the team: a football
section with all the football teams, a youth committee for every youth
team, the men's teams together. The maintainer's use cases (2026-12-17):

- all men's teams;
- all youth teams;
- several sports in one club, each with its own section.

A section has one or more leaders, who add people, groups and subsections.
It sends announcements, has its own money and creates chats like a group.

The groups already have a hierarchy: `groups.parent_group_id` (one
parent, cycles refused by `check_group_cycle`), the kind `section`, and
owners whose ownership of a parent group includes its children
(ADR 0019); the authorization loader reads a group's ancestors at check
time (ADR 0025). What is missing is membership through the hierarchy:
a team's members are not members of its section, so a section cannot
reach them, and nothing above a team has a chat, a cash desk or an
audience of its own that follows the teams below it.

A tree alone does not cover the three cases. The sports form a tree (the
football teams under the football section), but "all men's teams" and
"all youth teams" cut across it: the football men's team belongs both
under the football section and among the men's teams, and a group has one
parent. Allowing several parents everywhere would make leading and money
ambiguous: which section's leaders lead a team that is in two, and which
cost centre does its cash desk roll up to?

**Decision.**

1. **Sections are groups.** A section is a group of kind `section` (any
   name: "Fotbollssektionen", "Ungdomskommittén"); groups nest to any
   kind under any section, at most **five levels** below the club (a
   check on insert and move, as the document folders do, ADR 0049), and
   cycles stay refused. A group's kind decides which features it has:
   sections have members, leaders, chats, announcements, documents, a
   cash desk and automations, but no waiting list, capacity, attendance,
   activities or call-ups of their own (their teams have those).

2. **One tree for leading and money.** `parent_group_id` stays the one
   parent. The tree decides who leads (owners and leaders of a section
   lead everything below it, ADR 0019 unchanged) and where money rolls up
   (decision 7). The club chooses which axis is its tree; most
   multi-sport clubs keep their money per sport, so the sports are the
   tree and "men's teams" and "youth" are collections.

3. **Collections for reach across the tree.** A group of kind
   `collection` gathers groups without being their parent
   (`group_collection_members`: a collection and a group, many to many),
   either picked by hand or by a **rule** over the groups' own fields
   (kind, sport, `gender_category`, `birth_year_from/to`, level; for
   example "teams born 2008 or later"), evaluated when it is read, so a
   new team that matches is in at once. A collection reaches people: it
   is an audience for announcements and chats, its calendar shows its
   groups' activities, automations can use it. It never leads and never
   owns money: membership of a collection gives no permission over its
   groups, and it has no cost centre (decision 7).

4. **Inherited membership is reach, not roles or insight.** The members
   of a group's descendants (and of a collection's groups) are the
   section's **reached members**: they get its announcements, are in its
   chats and see its activities. They do not hold the section's roles (a
   player in P2015 is not a leader of the football section), and they do
   **not** see the section's member list or each other through it: the
   roster of a section shows its own direct members and, to its leaders,
   its reached members. Insight that comes with a membership (rosters,
   contact details, dietary needs) stays with the group the person is
   actually in; `PersonVisibility` and protected identity (ADR 0022) are
   unchanged. A section can also have **direct members** (its board, its
   officials) with the group roles of any group.

5. **Leaders inherit downward.** A section's owners and leaders (group
   roles with `group.lead` and the management permissions) have them on
   every group below it, as owners do today; the authorization loader's
   ancestor chain (ADR 0025) already gives this at check time, so it
   needs no cache change. Leaders of a team have nothing on its section.

6. **Derived, never copied.** Reached members are computed when read,
   never stored as membership rows, so moving a team, ending a
   membership or changing a collection's rule needs no synchronisation.
   A closure table `group_ancestors` (`club_id`, `group_id`,
   `ancestor_id`, `depth`; one row per group and each of its ancestors,
   itself included), kept by a trigger on `groups` in the same
   transaction, lets every "who does this section reach" query start from
   the section's index, whatever the depth (`docs/performance.md`: no
   query grows with the club's size). `app.audience_includes` and the
   chats' member rule read it; collections by hand read
   `group_collection_members`, collections by rule the groups' indexed
   fields.

7. **Money follows the tree only.** Every voucher carries exactly one
   cost centre (ADR 0063). A group's cost centre gets the group's parent's
   cost centre as its parent, so the books' reports total per team, per
   section and for the club along the tree, each amount once. A section
   has a cash desk of its own (ADR 0068) for its own money; the teams'
   desks stay theirs, and money between them moves as transfers, as
   between any two desks. A collection has no cost centre and no desk:
   it gets a **read-only summary** of its groups' cost centres and desks
   for those who may read all of them (computed on read, nothing posted).
   Money that belongs to a cross-cutting purpose (the men's teams' joint
   trip) is a desk of its own owned by the section that runs it, or a
   project in the books (the second dimension, ADR 0063), never a second
   roll-up of the teams' money. SIE 4 export carries the cost centres
   with their parents.

8. **Names in the UI.** The club names its kinds (ADR 0019: the UI term
   is configurable per club and kind): "sektion", "kommitté",
   "samling" or its own word. Code and data keep `group`, `section` and
   `collection`.

**Consequences.**
- `docs/domain-model.md` gains `group_ancestors` and
  `group_collection_members`; `groups.kind` gains `collection`.
- Audiences (ADR 0049) gain the entries "a group with its descendants"
  and "a collection"; announcements, chats, calendar feeds and automations
  that take an audience get sections and collections at once.
- Request budgets for a section's announcements, chat and calendar must
  not grow with the number of teams or members below it (tested on the
  load scenario's large club arranged in sections).
- Moving a group to another section moves its reach and its leaders at
  once; its cash desk and history stay. Moving is audited
  (`group.moved`) and needs ownership of both the old and the new parent.
- A club without sections sees no change.

**Alternatives considered.**
- *Several parents for every group (a graph).* Covers all three cases
  with one mechanism, but leading and money become ambiguous; rejected
  for decision 2 and 3's split.
- *Copying memberships up the tree.* Simple reads, but every move and
  membership change would rewrite rows in every ancestor; rejected for
  decision 6.
- *Saved filters outside the groups.* A collection as a filter only
  would lack a chat, an announcement sender and a calendar of its own;
  collections are groups so they get those.

## As implemented (P3.20, 2026-12-17)

- **Migration 0081.** `groups.kind` gains `collection`. The trigger
  `check_group_shape` (after `check_group_cycle`, under its per-club lock)
  refuses a group more than five levels below the club, counting the whole
  moved subtree (`groups_too_deep`, answered `409 group_too_deep`), a
  collection with a parent or children (`groups_collection_nested`) and a
  group that becomes or stops being a collection (`groups_collection_kind`);
  both answer `409 not_for_group_kind`. `group_ancestors` (`club_id`,
  `group_id`, `ancestor_id`, `depth`; primary key `(group_id,
  ancestor_id)`, index `(club_id, ancestor_id, depth)`) is the closure of
  the tree, the group itself at depth 0, kept by the trigger
  `groups_maintain_ancestors` in the same transaction (an insert adds the
  group's rows, a move rewrites the moved subtree's) and backfilled for
  every club. It has tenant RLS and `updated_at` but no record history:
  it is derived from `groups.parent_group_id`, which has history
  (`history-exclusions.ts`).
- **Collections.** `group_collection_members` (picked groups, at most 200,
  unique per collection and group, indexed by group) and
  `group_collection_rules` (one per collection: `kinds`, `sport`,
  `gender_category`, `birth_year_from`, `birth_year_to`, `level`; every
  field given must match, at least one is given), both with tenant RLS,
  history and `updated_at`. The trigger `check_collection_parts` keeps a
  collection to picks or a rule, never both, and refuses collections
  inside collections (`group_collection_kind`). A rule is evaluated when
  read (`app.collection_rule_matches`): archived groups and collections
  never match, the birth years compare with the group's range.
  `app.collection_groups`, `app.collection_includes_group` and
  `app.reached_groups` (a section: itself and everything below it; a
  collection: its groups and everything below them) answer who is reached.
- **Audiences** gain the entries `group_tree` (a group with its
  descendants) and `collection`; `app.audience_includes`,
  `app.audience_people` and `app.entries_people` check them through
  `app.audience_reaches`, starting from the person's memberships and the
  closure's primary key. The board and "Mina dokument" also take the
  groups above the person's groups and the collections that include them
  as candidates (`app.reach_groups_of`), only when an audience of the club
  names them (`audience_entries_reach_idx`).
- **Chats.** A section's and a collection's default channel get the
  reached members with the reasons `group_tree` and `collection`,
  materialised by the existing sync (`app.chat_sync_group`,
  `app.chat_sync_person`); a move or a changed collection publishes
  `group.reach.changed` and the worker re-syncs the affected channels.
- **Cost centres.** `accounting_objects.parent_id` (cost centres only): a
  group's cost centre gets its parent group's as parent, created up the
  tree on first use (`costCentreForGroupInTx`); a move re-parents it in the
  same transaction (trigger `groups_reparent_cost_centre`), and a report on
  a cost centre totals its subtree.
- **Permissions and endpoints.** Three new permissions with one policy
  each: `group.move` (derived from `group.update`: those who may place
  groups where it is now; the endpoint checks the new parent the same way,
  so it needs both parents or a club manager), `group.reached_members.read`
  (derived from `group.lead`: the group's leaders and owners, a section's
  also over everything below it, and those who read every group's members;
  never the reached themselves) and `group.money_summary.read` (derived
  from `group.cash_desk.read`). Endpoints: `POST groups/:id/move` (audited
  `group.moved`), `GET groups/:id/tree` (the groups below, by level and
  name; no people), `GET` and `PUT groups/:id/collection` (picks or a rule;
  `preview: true` returns the groups it gives without storing; audited
  `group.collection.updated`), `GET groups/:id/reached-members`
  (keyset-paginated, through `PersonPresenter`, with the group each is in)
  and `GET groups/:id/money-summary` (the groups' desks and, for those who
  read the books, their cost centres' income and costs in the current
  year). Endpoints that do not apply to the kind (activities, a waiting
  list, places; the collection endpoints on other kinds; reached members
  and money summary on a team) answer `409 not_for_group_kind`.
- **A collection's money summary is only for those who read every desk**:
  the club-level `club.cash_desks.read` or `club.cash_desks.manage`. A
  section's is also for those who read or keep its desk (the permission is
  inherited down the tree, so they read every desk below it). A
  collection's owners and leaders do not get it: a collection gives nobody
  insight into its groups (decision 7).
- **Web and app.** The club's group list is a tree with collapsible
  sections and the collections listed on their own; "Ny sektion", "Ny
  samling" with the rule builder and its preview, moving a group, a
  section's reached members and a section's or collection's money on the
  web. The app shows sections and collections in the group list with their
  chat, announcements and cash desk; the tree is administered on the web
  only.

*Deviations from the decision and the prompt:*

- The UI uses fixed labels for the kinds ("Sektion"/"Section",
  "Samling"/"Collection"); clubs cannot yet name the kinds themselves
  (decision 8).
- The treasurer's reports choose a cost centre from an indented tree, and
  a cost centre totals its subtree; there is no separate tree-shaped
  report. The SIE 4 export still writes the cost centres without their
  parents ([#44](https://github.com/SweRavn/ClubAdmin/issues/44)).
- A calendar for sections and collections, and calendar feeds for them,
  are not built
  ([#42](https://github.com/SweRavn/ClubAdmin/issues/42)).
- Open performance questions
  ([#43](https://github.com/SweRavn/ClubAdmin/issues/43)): the chat detail
  and `app.chat_member_facts` for a large section's channel; the money
  summary reads more pages as the teams' vouchers grow; reached members are
  sorted for the whole section before the page is cut; only announcements
  posted in the section itself are candidates for its tree; authorization
  walks a group's ancestors, so each level costs a few pages per request,
  bounded by the five levels.

## Amendment (P3.10, ADR 0076, 2026-12-24)
- The money summary's figures from the books come from the monthly sums
  (`accounting_period_sums`): their cost follows the cost centres and the
  months, not the vouchers ([#43](https://github.com/SweRavn/ClubAdmin/issues/43),
  the money summary's part).
- A section's budget is its own lines and everything below it; a collection
  has no budget of its own, only the sum of its groups for those who read
  every group's.

**Amendment 2026-12-26: the sport in a rule.** A rule's sport is compared with
the sport of the group's activity profile (ADR 0073, amendment), whatever the
language or spelling of a shipped one, and is chosen among the sports of the
club's profiles, not typed.
