# 0069 — Sections and collections: one tree of groups for leading and money, collections for reach

**Status:** Accepted (2026-12-17, the maintainer's decisions of
2026-12-17); to be built in P3.20. Amends ADR 0019 (the group hierarchy),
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
