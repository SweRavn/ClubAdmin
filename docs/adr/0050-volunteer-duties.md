# 0050 — Volunteer duties (arbetspass)

**Status:** Accepted (decided 2026-11-12, before the Phase 2 duty prompt;
automatic distribution and qualifications in Phase 4, buying out in Phase 3)

**Context.** Clubs run on parents' and members' work: the kiosk at home
matches, the score table, cleaning days, officials at cups, lottery sales.
Teams usually give each player's family a share ("två kioskpass per spelare
och säsong") and keep track in spreadsheets. ADR 0047 and 0048 set the rules
for being alone with children and for background checks.

**Decision.**

1. **Duty types** are the club's catalogue (kiosk, score table, cleaning,
   cup official, referee, …): an instruction (documents attached, ADR 0049),
   a minimum age, and a background-check requirement where the duty means
   being alone with children (the country pack's flag and the club's
   stricter setting, ADR 0047). Required qualifications (e.g. kiosk training,
   a referee licence) are **prepared** in the model; the register of
   people's qualifications comes in Phase 4.
2. **Duty shifts** have a type, time, place, the number needed and a note;
   they belong to an activity or event (the kiosk during a home match,
   officials at a cup) or stand alone (a cleaning day), in a group or the
   club. They appear in "Mitt schema" and the calendar feeds.
3. **The quota is per player** (decision 1): a group sets shifts per player
   and season; a shift counts towards the player's quota whoever does it
   (a guardian, an older sibling, a grandparent), and adult members do their
   own. Young people take shifts from the duty type's minimum age.
4. **Distribution, Phase 2** (decision 2): **sign-up** (first come, open
   shifts shown to those who may take them) and **assignment** by the
   leaders. **Automatic fair distribution** (a proposed schedule spreading
   shifts by quota and stated unavailability, adjusted and published by the
   leaders) comes in **Phase 4**; the model keeps quotas and unavailability
   so it can be added without migration.
5. **Swaps are free** (decision 3): a person offers their shift or asks for a
   swap; whoever takes it over confirms; the leaders see the swap but do not
   approve it. A push reminder the day before; afterwards a shift is marked
   done or missed (a missed shift does not count; nothing is marked done automatically,
   decision 2026-11-12).
6. **Visibility is a setting** (decision 4) of who sees whom on which shift
   and how others' quotas stand: the club chooses a default and whether its
   groups may change it, in both directions (more restrictive or more
   open); without that permission the groups follow the club. Leaders
   always see everything in their group.
7. **Aggregation:** "Mina pass" (now "Mina uppgifter", ADR 0052) (mine and my children's shifts, what is left
   of the quotas, open shifts I may take) and the group's overview
   (unstaffed shifts, quotas per player for the leaders).
8. **Statistics:** hours and shifts per person, player, group and season,
   for quotas and for reporting voluntary work to grant givers (CSV).
9. **Buying out** (paying instead of working, decision 6) is prepared: a
   shift or a quota share can be marked bought out; payment comes in
   Phase 3.

**Permissions** (proposed; the prompt settles them): `group.duties.manage`
(create, assign and mark shifts in the group; leaders and team managers),
`club.duties.manage` (club-level shifts, every group; club managers),
`club.duty_types.manage` (the catalogue; club managers).

**Consequences.** Phase 2 replaces the spreadsheets with sign-up,
assignment, swaps and quotas; Phase 4 adds the automatic schedule and the
qualifications register on the same tables; Phase 3 adds paying to buy out.

## Amendment (2026-11-18, before P2.6)

Decided with the prompt's review:

- **Contact with children instead of a check requirement.** A duty type
  states the contact with children it means (`none`, `with_children`,
  `alone_with_children`). P2.6 has no background-check requirement; the
  requirements per category come with the background-check plugins (P2.8,
  ADR 0051) on that field. Replaces "a background-check requirement" in
  decision 1 until then.
- **No adult alone with a child, per country.** Every country pack has
  `dutyRules.aloneWithChildren` (`forbidden` | `allowed`): Sweden forbids it
  (ADR 0047); Norway allows it until its rule is confirmed. A club may forbid
  it where its pack allows it, never the reverse. Where forbidden, no duty
  type can have `alone_with_children` and such types get no new shifts.
- **Whom a shift counts for** is chosen at sign-up (automatic with one
  eligible player in the group).
- **Swaps both ways** (decision 5): offering one's shift (taking it is the
  confirmation) and asking to take over someone else's (the holder accepts
  or declines); one table `task_swaps`.
- **Visibility** (decision 6) has three levels: `open`, `names`, `leaders`.
- **Notices**: a `duties` category with fixed texts (the reminder the day
  before, assignment, swap request, completed swap).
- Shifts appear in "Mitt schema" and the feeds through `person_schedule`.

## As implemented (part A, 2026-11-18)

- Migration 0051: `duty_types` with `child_contact`, shifts as `tasks` of
  kind `duty_shift` (type, place, the number needed; a group's or the
  club's own, optionally of an activity or event), `bought_out` on
  assignments, `duty_quotas`, `duty_settings`, `group_duty_settings`,
  `task_swaps`, `duty_unavailability`; the template roles and every club's
  roles get the three permissions; erasure deletes unavailability.
- The country packs' `dutyRules.aloneWithChildren` (Sweden forbidden,
  Norway allowed until confirmed) with the club's stricter setting, checked
  for new and changed types and for new shifts.
- The module `apps/api/src/modules/duties`: the catalogue and settings,
  shifts, sign-up (the caller or a child they may act for; whom it counts
  for chosen when there are several of the family's players), assignment,
  quotas per season. Marking from "Mina uppgifter" stays for action items.
- Until the visibility setting (part B), others' names on a shift are shown
  to its planners only.

## As implemented (part B, 2026-11-18)

- Marking: the planners mark a started shift done or missed; only done
  counts; past shifts with someone still planned are listed ("Att
  markera"). Nothing is marked automatically.
- Visibility: the club's level and, when the club allows it, a group's
  own; with `leaders` only the shift's planners see names (the shift lists
  of activities and "Mina uppgifter").
- Swaps are club paths (`/clubs/:clubId/duty-assignments/:id/swaps`,
  `/clubs/:clubId/duty-swaps/:id/take|accept|decline|withdraw`) rather than
  the prompt's `/me/...`, since a swap is read in the club's tenant. An
  offer is taken (the taker's family, the type's minimum age, whom it then
  counts for); a request is accepted or declined by the holder's family.
- Notices (category `duties`): the reminder the day before, a planner's
  assignment or removal, swaps; to the person and the guardians who see
  their schedule (receive messages and view schedule). Fixed texts with the
  shift's title and time.
- "Mitt schema" and the personal calendar feed include the family's shifts
  (`app.my_duty_shifts`, migration 0052); "Mina uppgifter" reads `GET
  /me/duties?clubId=` per club. Statistics as CSV per person and player.

## As implemented (part C, 2026-11-18)

- Web: the group's page for its planners (`/groups/:id/duties`: coming
  shifts unstaffed first, new shifts, assigning and removing, "Att
  markera", the quota per season with the statistics CSV, the group's
  visibility), the club's page (`/clubs/:id/duties`: duty types, archiving,
  settings; "alone with children" is not offered where the country pack or
  the club forbids it), shifts with sign-up on the activity, and the
  family's quotas, swaps and open shifts in "Mina uppgifter" with offering
  one's own shift.
- "Mina uppgifter" chooses among the family's clubs: the caller's and those
  of the children they act for (a guardian need not be a member).
- App: the same in "Mina uppgifter" (quotas, take, accept or decline,
  withdraw, offer one's shift, sign up counting for a child in the shift's
  group) and on the activity screen; planning stays on the web.
- Request budgets for `GET /me/duties` and `GET /activities/:id/duty-shifts`;
  the writes are listed with their costs.

## Amendment (P3.9, 2026-12-24): decision 9, buying out, is built

Migration 0112, module `apps/api/src/modules/duty-buyouts/` (of its own:
duties is below payments, and this uses both).

- The group's quota for a season has the price per shift (none: not
  offered), how many days before a shift it must be done, and whether the
  money goes to the group's cash desk. A duty type may have the club's own
  price for its shifts and a highest price.
- A family buys **shares** of a player's quota or **one planned shift**, for
  the amount it was shown (refused if the price has changed). That opens a
  payment request (purpose `duty_buyout`, no due date). Until paid it counts
  as planned; paid, it counts as bought out and the shift's place is free.
- A planner can mark one paid by hand (cash or bank); an open request must
  be cancelled first. Any refund makes it `refunded`, and it no longer counts.
- A payment that arrives after a cancellation still buys out: money in is
  never without what it paid for.
- The quota's row lock keeps two buy-outs from passing what is left. When a
  shift's assignment is removed, its paid buy-out becomes a share.
