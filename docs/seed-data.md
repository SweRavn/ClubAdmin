# Seed data and development login

Without a pilot club, development and testing rely on a realistic, deterministic
demo dataset. It must be loadable with one command and exercise the hard
patterns of the domain model.

## Commands

```
pnpm db:seed                         # load the "demo" scenario into an empty database
pnpm db:seed --if-empty              # the same, but do nothing if there is data already
pnpm db:reset                        # drop, recreate, bootstrap, migrate, seed demo (development only)
pnpm db:reset --scenario load        # 1,000 clubs, about 200,000 people (--size n clubs)
pnpm db:reset --scenario minimal     # one club, one group, three people
```

`pnpm dev` seeds the demo scenario on its first start (`db:seed --if-empty`).
`db:reset` takes about 14 seconds with the demo scenario (budget 20 s since P2.11; the seed logs each step's time; steps and rows that do not depend on each other run side by side, `apps/api/src/seed/concurrently.ts`); the full
`load` scenario about 2 minutes (budget 10 minutes; CI seeds `--size 10`, the
nightly workflow the full size).

The demo content below is stored as JSON data files in `docs/demodata/`
(personas with fixed IDs, clubs, groups, relationships, history to replay;
see its README) and loaded by the seed runner in `apps/api/src/seed/`, which
writes through the domain services with the persona as actor (ADR 0026).
This document describes the same data in prose and tables; keep both in step.

- **Fixed IDs:** personas, clubs and groups have the IDs in the data files;
  generated people get IDs from a counter, so two runs give the same IDs.
- **Dates relative to today:** ages in the tables stay correct (birth dates are
  computed from them), and so the names of age-group teams follow the year:
  "F2017" is `F{year}` with the birth year of 9-year-olds.
- **History:** past relationships are written with the time they happened
  (`app.seed_time`), and their validity is backdated without history rows of
  its own. Only a database in seed mode (`app_meta.seed_mode`, written by
  `db:seed`/`db:reset` as superuser) honours this; production never has it.
- **Rows written directly** (waiting lists with their past offers and
  decisions, P1.10b: an entry outside the club is linked to its pending join
  request as applying does today; join requests, club invitations,
  consents, employments): rows are inserted in a transaction
  of the acting persona, so history records who did it. Johan's application
  last year goes through the join-request service (requested, then approved
  by Anna).
- **Joining (P1.1):** pending join requests (Camilla for Sofie in FIL, Henrik
  for Viktor in SVK), a rejected one (Gunilla in SVK, decided by Anna with a
  message) and Johan's approved one; Nora's email invitation to SVK; a link
  invitation to SVK (F2017 preset, 25 uses) and a code invitation to IKN,
  with fixed demo secrets that `pnpm db:seed` prints:
  `/join/demo-svk-strandviken-invitation-link` and the code `KNB7DEMA`.
  Karin's open hand-over to Peter in IKN shows in Peter's "In progress".
- **Families (P1.3):** Jonas's pending invitation as Nadia's second guardian
  and Anna's revoked invitation of Gunilla (relative of Elsa); the duplicate
  Elsa (Mikael added her again; Anna accepted as second parent) for the merge
  notice; Vera (13, no login) for "Give own login"; Tilde (18, IKN) with
  both guardianships flagged at the adult age; Nils, Alva's contact person
  without login linked by Sara; Bo, the LSS contact person Emma linked to
  herself; Petra, recorded by Johan from a paper application as Maja's
  mother and ended by Anna with a reason. The adult-age flags are set as the
  worker would (`guardianships:flag_adult_wards`).
- **The `load` scenario** is the documented exception to writing through the
  services: one set-based transaction as superuser, recorded as a system job.

The persona picker (`DEV_AUTH`) shows every demo persona, children without a
login too, with the description and tags from `docs/demodata/personas.json`.

Integration tests also build their own fixtures with the builders in
`apps/api/src/testing/`. The **matrix** scenario (`scenarios.ts`, P0.7) has
one person per kind of relationship for the permission tests: in club A a
section with a team, a club manager, a registrar, the section's owner, the
team's head coach, an adult member, a protected adult member, a child with a
parent and a relative (`view_schedule` only); club B's manager as the
outsider; and a platform operator without support access.

## Rules

- Seeding is **deterministic**: fixed UUIDs for the named personas and clubs
  (so tests and bug reports can refer to them), fixed Faker seed for generated
  extras, dates relative to "today" so the schedule always has past and
  upcoming activities.
- All emails use the reserved `.test` domain (e.g. `anna.lindqvist@example.test`),
  phone numbers from ranges reserved for fiction/testing. Personal identity
  numbers come only from official test-number sets (Skatteverket's
  *testpersonnummer* for SE, synthetic test numbers from Skatteetaten for NO),
  never random numbers that could belong to real people.
- The seed refuses to run against a database where `DEPLOYMENT_MODE=hosted`
  and `NODE_ENV=production`.
- Each feature module adds its own seed step (`apps/api/src/seed/steps/<module>.ts`,
  registered in `DEMO_STEPS` in `runner.ts`) and data file in `docs/demodata/`
  on top of the core personas, so the dataset grows with the application.
- No personal identity numbers are seeded yet: only official test numbers
  may be used, and they are added when a feature needs them. Phone numbers
  come from the range reserved for fiction (+46 70-174 06 05 to 06 99);
  Norwegian personas have none.

## Development login (`DEV_AUTH`)

With `DEV_AUTH=true` (only allowed when `NODE_ENV=development`), the web login
page shows a **persona picker**: a list of seeded people with their roles. One
click logs in as that person. No Zitadel needed for everyday development. A
banner shows "Development login — logged in as Anna Lindqvist". The API logs a
warning on startup and refuses to start with `DEV_AUTH=true` in production.

On a test server on the internet nobody gets the shared password: chosen
personas get a tester's own address (`scripts/install.sh --test-login`,
ADR 0075).

In development, optionally `pnpm dev:idp-sync` creates the same personas as
users in the local Zitadel (verified email, password `demo-password-123`) and links their
accounts (`accounts.idp_subject`), to test the real login flow: "Log in with
email" as `anna.lindqvist@example.test`. Idempotent; run it again after
`pnpm db:reset`. Development only (`NODE_ENV=development`, issuer
`*.localhost`).

## Demo scenario: clubs

| Club | Country / locale / TZ | Sport(s) | Join policy | Managers | Billing (if enabled) |
|---|---|---|---|---|---|
| **Strandvikens Volleybollklubb** (SVK) | SE / sv-SE / Europe/Stockholm | Volleyball | `approval` | Anna, Sara, Mats (three administrators); Peter was manager until last year; Linnea was **suspended** last week (P1.15 A3) | Paid plan, active |
| **IK Norrbacka** (IKN) | SE / sv-SE / Europe/Stockholm | Multi-sport: football + floorball sections | `open` | Karin, Göran (two administrators); hand-over from Karin to Peter **pending** his acceptance | Free plan |
| **Fjordvik Idrettslag** (FIL) | NO / nb-NO / Europe/Oslo | Handball | `invite_only` | Lars, Kari (exactly two: the recommendation of a third shows) | Trial, ends in 10 days |
| **Lövsta Bordtennisklubb** (Lövsta BTK) | SE / sv-SE / Europe/Stockholm | Table tennis | `approval` | Ulf alone, **within his grace period** (12 days left; P1.15 A3) | — |
| **Ekuddens Schackklubb** (Ekudden SK) | SE / sv-SE / Europe/Stockholm | Chess (club type **Schackklubb**, P1.15 B) | `approval` | Britt, Aron (two administrators) | — |
| **Strandvikens Musikförening** (SMF) | SE / sv-SE / Europe/Stockholm | A choir (profile Kör, P3.23) | `approval` | Britt, Aron (two administrators) | Paid plan, active |
| **Sjöviks Scoutkår** (SJS) | SE / sv-SE / Europe/Stockholm | A scout troop (profile Scoutavdelning, P3.23) | `approval` | Aron, Britt (two administrators) | — |

SVK has contact details (P1.6b, `contact` in `docs/demodata/clubs.json`):
`kansli@strandvikens-vk.test`, Idrottsvägen 4, 451 50 Strandviken, the
synthetic organisation number 802000-0009 and two phone numbers ("Kansli",
"Kiosken i sporthallen"). Henrik sees Viktor's place in F2017's queue
(number 2) on his start page.

### Groups

| Club | Group (kind) | Owners | Admission | Members |
|---|---|---|---|---|
| SVK | Volleybollsektionen (section, P3.20) | Mats | `closed` | Mats (other leader) and Anna, its two officials as direct members; parent of Herr senior and Volleyboll ungdom |
| SVK | Volleyboll ungdom (section below Volleybollsektionen) | — (Mats owns the section above it) | `closed` | none; parent of F2017 and Minivolley |
| SVK | Ungdomslag (collection, by rule) | — | `closed` | none; the rule "teams born 18 years ago or later" gives F2017 |
| SVK | Minivolley (training group, ages 7–8) | Sara | `direct` | 6 generated; Elsa played here until half a year ago |
| SVK | F2017 (team, girls ~9 yrs), capacity 10 | Erik, Sara | `waitlist`, **full**, shown in the club search: 5 waiting incl. Viktor (#2), one **offer outstanding** (expires in 3 days), one admitted out of order with a reason (sibling, priority reason `sibling`), one offer expired yesterday | Elsa, Maja, Alva, + 7 generated |
| SVK | Herr senior (team) | Johan | `direct` | Johan, Lars, + 4 generated (one with **club-level protected identity** set by Anna) |
| IKN | Fotboll (section) | Karin | — | parent of P2012 |
| IKN | P2012 (team, boys ~14 yrs) | Ahmed, **Peter** (co-owner appointed by Ahmed: IKN lets owners appoint co-owners, P1.10a) | `direct` | Oskar, Liam, + 6 generated |
| IKN | Innebandy (section) | — | — | parent of F2015 |
| IKN | F2015 (training group, girls ~11 yrs) | **none** (managers act) | `waitlist`, not full, **auto-offers on**, 1 waiting (the `waitlists:offers` job offers it a place within five minutes) | Maja, Nadia, + 5 generated |
| IKN | Styrelsen (board) | Karin | `closed` | board members |
| FIL | J2014 (team, girls ~12 yrs) | Lars | `direct` | Ingrid, + 5 generated (Sofie has applied); a veteran added by Lars as **team manager** (P1.10a) |
| FIL | Veteran (team, adults) | Lars | `direct` | Lars, + 4 generated |
| SVK | Damer B (team), **archived** | Sara | `direct` | none: archived with Johan (head coach) and Sara (player) in it, so their memberships ended (P1.10a) |

Group administration (P1.10a): SVK keeps `owners_can_appoint_co_owners`
off (Erik, F2017's owner, cannot appoint owners), IKN turns it on. SVK has
the season of this year (August to July) with F2017's 10 places set per
season, so the group page shows "10 of 10 places".

## Demo scenario: named personas

Erik and Mikael keep car-pool defaults (P2.7f), so Mitt schema on Home (web
and app) and the F2017 page offer them "Skapa samåkning" under the
activities they do not drive to yet. F2017 has three coming sessions with
own transport that nobody drives to: "Extrapass i Norrbyhallen" (tomorrow),
"Träningsmatch mot Norrby VK" (in two days) and "Beachvolley vid
Hamnstranden" (in nine days; "Visa fler veckor" on Home). Log in as Mikael
or Erik to try it.

All names fictional. Children without own login have **no email**. Most
adults and the F2017 children have a phone number and an address (P2.7d);
only Anna, Erik, Johan and Ahmed share theirs with their clubs, so a leader
sees few, while a registrar (Anna, with a second factor) sees and changes
them all on the member's profile (ADR 0057). Emma and Ola have neither. Generated extras fill groups up to realistic sizes so each
club has roughly 10 named/central users plus generated players.

| # | Person | Age | Has login | Relationships (what it tests) |
|---|---|---|---|---|
| 1 | **Anna Lindqvist** | 41 | yes | SVK: **chair** (board) + **club manager** + **registrar** (does the register's work herself, P1.15 A2). Parent of Elsa (SVK) and Oskar (IKN) → board role + parent in two clubs |
| 2 | **Mikael Lindqvist** | 43 | yes | Parent of Elsa and Oskar; separate household from Anna (divorced) → two full guardians, separate addresses. SVK **supporting member** and **auditor** (revisor, P3.5): signs reopenings of a fiscal year as the auditor; SVK's **data protection contact** (P3.31) |
| 3 | **Elsa Lindqvist** | 9 | **no** | SVK F2017 player → child without account, managed by guardians |
| 4 | **Oskar Lindqvist** | 14 | yes | IKN P2012 player → teen with own login *and* guardians; was created by Anna as a child without email and **got his own email/login last year** (visible in history) |
| 5 | **Erik Johansson** | 38 | yes | SVK F2017 **head coach**; IKN floorball F2015 **assistant coach**; parent of Maja → leader in two clubs + parent; background checks **valid** in SVK and IKN (P2.8) |
| 6 | **Maja Johansson** | 10 | no | Plays in SVK F2017 *and* IKN F2015 → one child in two clubs/sports |
| 7 | **Sara Ahmed** | 35 | yes | SVK **club manager** + **treasurer** + F2017 **team manager** (cash desk) + parent of Alva → several roles in one club, second manager; MFA required. Not the registrar: since P1.15 A2 she administers SVK but does not see the register's details, guardians or consents (the roles page offers her the registrar role) |
| 8 | **Alva Ahmed** | 9 | no | SVK F2017 player; **no photo consent** → tests consent filtering |
| 9 | **Gunilla Berg** | 68 | yes | Grandmother of Alva, **relative** with view-only rights → restricted guardian kind |
| 10 | **Johan Nilsson** | 27 | yes | SVK **registrar** (the full member register without manager rights, P1.2), Herr senior player and F2017 **assistant coach**; background check **valid** (ticked off by Anna, P2.8); SVK's **Klädansvarig** (the club's clothing sizes, P2.11) |
| 11 | **Lars Haugen** | 45 | yes | Norwegian. FIL **club manager** + **registrar** (created the club via self sign-up) + **board member** + J2014 **head coach**; also **member/player in SVK Herr senior**, where he holds SVK's own group role **Materialansvarig** (P1.15 A2) (membership **paused**, P1.2) and IKN supporting member → person in all three clubs, nb-NO locale preference, politiattest **valid** in FIL (shown digitally, P2.8); his SVK role needs no check |
| 12 | **Ingrid Haugen** | 12 | no | Daughter of Lars, FIL J2014 player |
| 13 | **Karin Ek** | 52 | yes | IKN **club manager** + **registrar** + **safeguarding officer** + **secretary** (governing documents, P2.4); employed part-time as club administrator (staff, time reporting) |
| 14 | **Ahmed Yilmaz** | 47 | yes | IKN P2012 **head coach**; background check **valid** (IKN re-checks every 36 months, P2.8) |
| 15 | **Liam Yilmaz** | 14 | yes | IKN P2012 player; user preference `en` locale → locale override |
| 16 | **Peter Sund** | 60 | yes | IKN **treasurer**; former SVK board member and **manager**, handed over to Anna last year → historic roles (valid_to in past); has a **pending manager hand-over** from Karin in IKN |
| 17 | **Nora Lund** | 30 | invited | SVK new leader, **invitation pending** (not yet accepted) |
| 18 | **Sofie Dahl** | 12 | no | Applied to FIL (J2014 preferred) through her mother: a **pending join request** (P1.1: no membership until approved); a scout in Spejarna, in the patrol Räven (P3.23) |
| 19 | **Ola Former** | 34 | yes | Left SVK 25 months ago: the first `privacy:retention` run purges his SVK profile (contact details, notes, consents); his account stays |
| 20 | **Platform Operator** | — | yes | Operator account with **no** club access |
| 21 | **Emma Svensson** | 29 | yes | **Signed up without invitation, no club yet** → onboarding screen (find club / create club) |
| 22 | **Henrik Malm** | 36 | yes | Self-signed-up, added his son **Viktor Malm** (8, no login, no email) via "Add child"; Viktor is **#2 on SVK F2017's waiting list**, which also created a pending club join request |
| 23 | **Samira Karimi** | 39 | yes | Guardian of Nadia; **protected identity** (global, self-set); sees in Nadia's **access log** who opened her profile (P1.12); accepted IKN F2015's "Föräldrar" chat (P2.1) |
| 24 | **Nadia Karimi** | 11 | no | IKN F2015; **protected identity** set by Samira → invisible to other members, crossed-camera icon for leaders/managers, not in chats, no photo/stream tagging; her **access log** shows Erik twice last week and Karin yesterday |
| 25 | **Jonas Karimi** | 41 | yes | Second guardian of Nadia, **invited** as guardian by Samira (pending), prompted to enable protection |
| 26 | **Camilla Dahl** | 40 | yes | Mother of Sofie; applied for her in FIL (join request with J2014 as preferred group); sees Sofie's badges in Spejarna (P3.23) |
| 27 | **Viktor Malm** | 8 | no | Son of Henrik (see 22): #2 on SVK F2017's waiting list, pending join request |
| 28 | **Vera Ahmed** | 13 | no | Alva's sister, no club: Sara can **give her her own login** (P1.3) |
| 29 | **Elsa Lindqvist** (duplicate) | 9 | no | Elsa added again by Mikael (same birth date, no clubs), Anna invited as second parent → **merge notice** for Anna and Mikael, merge and undo |
| 30 | **Nils Granqvist** | — | no | Alva's neighbour who drives to training: **contact person without login**, linked by Sara (schedule and messages) |
| 31 | **Bo Stöd** | — | no | Emma's **LSS contact person**, linked by Emma herself |
| 32 | **Tilde Yilmaz** | 18 | yes | IKN, own login; just reached the adult age (guardianships flagged) → **adult decision** page for Ahmed and Leyla; IKN P2012 **assistant coach** whose extract is 35 months old → **expiring** (reminder flow, P2.8) |
| 33 | **Leyla Yilmaz** | 45 | yes | Tilde's mother, invited by Ahmed as second guardian |
| 34 | **Petra Johansson** | — | no | Recorded by Johan (SVK registrar) as Maja's mother **from a paper application**; ended by Anna (club manager) **with a reason** (history) |
| 35 | **Mats Berg** | 48 | yes | SVK **club manager**, the third administrator: with three, two can suspend the third without outside help (P1.15 A3); owner and leader of **Volleybollsektionen** (P3.20) |
| 36 | **Linnea Holm** | 33 | yes | Was an SVK club manager; **suspended** last week by Anna and Sara (suspected break-in, demoted to an ordinary member) → a confirmed suspension on the administrators page and in the audit log |
| 37 | **Göran Lund** | 58 | yes | IKN **club manager** next to Karin (the minimum of two); new IKN P2012 **assistant coach** with **no background check** → refused in the children's chats and on "Sekretariat" shifts (P2.8) |
| 38 | **Kari Haugen** | 44 | yes | Norwegian (nb). FIL **club manager** next to Lars: FIL has exactly two administrators; new J2014 **team manager**, politiattest **requested** (purpose confirmed, P2.8); FIL's **treasurer** (kasserer, P3.5) |
| 39 | **Ulf Ek** | 63 | yes | Founded **Lövsta Bordtennisklubb** and is its only administrator: the grace period's banner and reminders |
| 40 | **Britt Sjöberg** | 58 | yes | Founded **Ekuddens Schackklubb**, of the club type Schackklubb: its roles came from the type's template (P1.15 B); leads Strandkören in Strandvikens Musikförening (P3.23) |
| 41 | **Aron Nyström** | 36 | yes | Ekudden SK's second administrator next to Britt; sings bass in Strandkören, and is Musikföreningen's second administrator; founded **Sjöviks Scoutkår** and leads its troop Spejarna (P3.23) |
| 42 | **Patrik Forsberg** | 39 | yes | Wilma's father: her place in SVK F2017 is offered (three days left), so he can accept it on "Mina köer" (P2.7b) |
| 43 | **Wilma Forsberg** | 9 | no | Patrik's daughter, offered a place in SVK F2017 (a pending join request) |
| 44 | **Selma Lindh** | 48 | yes | Volunteer in support (P3.26): an operator with `support` only, after signing the confidentiality agreement two months ago; in no club. Handles Sara's support case, with access to SVK for three days |

Ahmed is Liam's parent; Liam, like Oskar, was created as a child and got his
own login (half a year ago). The waiting list of F2017 has five waiting, one
outstanding offer (expires in 3 days), one admitted out of order ("sibling
already plays in the group") and one offer that a system job expired
yesterday. The outstanding offer is Wilma's: log in as Patrik and accept it
on `/me/waitlists` (P2.7b). The generated applicants were added by their
generated parent, who asked the club for a place (a pending join request),
as applying does, so the list's owners see every applicant. Henrik sees
"Number 2 of 5" for Viktor on `/me/waitlists`; Erik
(owner) sees the list in order with the offer out on the group's waiting
list page; Sara (club manager) sees the out-of-turn admission with its
reason on the club's waiting lists page (P1.10b). Seeded now as data only, for modules that come later: billing plans, chat rooms and the anonymisation
schedule (Ola left two years ago).

## Demo scenario: activity and other data (added as modules land)

- **Activities** (P1.4, `apps/api/src/seed/steps/activities.ts`, through the
  activities service): locations Strandvikens sporthall and the school's gym
  (SVK), Norrbacka IP and Norrbackahallen (IKN), Fjordvik kunstgress (FIL);
  "Strandviksskolans gymnastiksal" added by Erik, a leader (P1.6b): Erik may
  change it, Johan may use but not change it, Anna (club manager) changes
  any place.
  Weekly training series from ten weeks ago to six weeks ahead, public
  holidays skipped: SVK F2017 on Tuesdays 17:30 and Thursdays 18:00, **until
  further notice** (P1.14: sessions 13 months ahead, the group asked to
  answer three days before each session at 18:00, a Christmas break
  21 December – 6 January removed as a range, so Anna or Erik can bring a
  date back on the series page (this year's when it starts more than five
  weeks after the seed, else next year's: the coming weeks always have
  sessions); the autumn-break week four weeks ago
  skipped; next week's Tuesday cancelled,
  "Hallen är upptagen av kommunen" (next week's first session when that
  Tuesday is a holiday); that Thursday moved to the school's gym,
  a detached session (or the session after the cancelled one)), SVK Herr senior on Mondays and Wednesdays at 20:00,
  split two weeks ahead into a winter schedule at 20:30, IKN P2012 (Mondays
  and Wednesdays; and "Fotbollsskola" the first Saturday of every month at
  10:00, for six months, P1.14), IKN F2015 (Tuesdays), FIL J2014 (Tuesdays and Thursdays,
  Norwegian holidays). Three matches per team (two weeks ago, in five days,
  in three weeks; away matches with a meeting place), a parents' meeting in
  F2017 and a joint training of IKN P2012 and F2015 next Saturday. Erik
  (coach in SVK and IKN, Maja's father) sees both clubs in "My schedule";
  Gunilla (Alva's grandmother, `view_schedule`) sees F2017; Bo (Emma's
  contact person) has only `receive_messages`, so no schedule.
- **Responses and attendance** (P1.5, `apps/api/src/seed/steps/attendance.ts`,
  through the attendance service): answers for the coming two weeks in SVK
  F2017 (Sara for Alva, Erik for Maja, about half of the generated players),
  Elsa's answer to the first match given by Anna and changed by Mikael to
  "not coming" with a note, Erik for Maja and Samira for Nadia in IKN F2015
  (Nadia counted, never named for other parents), and Oskar's and Liam's own
  answers to IKN P2012's match in five days (answers requested by the day
  before). Karin has called up a squad for that match (ADR 0036): Oskar and
  half the generated players; Liam is not called up, so his "not coming" is
  kept but not counted and the match is not in his schedule. Gunilla and Nils see Alva's schedule without answer buttons (no
  `sign_up`). Attendance for every past session of the youth teams (SVK
  F2017, IKN P2012 and F2015, FIL J2014), taken by their leaders on the day:
  most present, some absent or excused, the leaders present, a Minivolley
  player as a guest in F2017, one F2017 session cut short at 40 minutes and
  one with two participants (LOK-stöd hints, from SVK's LOK plugin), and Sara's correction of
  Alva's mark about 40 days ago ("Fel markering", after the lock; in
  history). An extra F2017 session ("Extrapass inför matchen") starts half
  an hour before seeding, so attendance can be taken at once (Maestro flow
  09) and the app's "Närvaro" lists it as waiting for marks (P2.7g). Generated players are in their groups since last year, so past
  sessions have them on the roster. IKN tells parents when a child did not
  come ("Done" in attendance, P3.33); SVK and FIL have it off, as new clubs.
- **Events** (P1.6, ADR 0038, `apps/api/src/seed/steps/events.ts`, through
  the events service): Erik's "Höstcupen i Strandviken" for SVK F2017 in 12
  days (six places, offers on the waiting list with 24 hours to answer, sign
  up by day 8, 150 kr as a price text), with a form (T-shirt size, required;
  allergies or medication, sensitive; "can an adult drive") and two matches
  and a lunch (an "other" session labelled "Lunch", P1.6b) created with it, called up to the confirmed players. Sara signed up Alva
  (her allergy is sealed: only Sara and the organisers see it), Erik Maja,
  generated players themselves, and Anna Elsa last (on the waiting list).
  A player cancelled 30 hours ago, so the first in the queue got an offer
  that ran out six hours ago: the API's `events:expire_offers` job expires
  it on its first run and offers the place to the next. Karin's
  "Avslutningsfest" for all of IKN in 20 days (80 places, moving up
  automatically; food preferences and number of adults), with Samira's
  sign-up of Nadia. A car pool for the cup comes with a later prompt.
- **Chat** (P2.1, ADR 0047, `apps/api/src/seed/steps/chat.ts`, written through
  the chat service as the personas): every group's default channel (everyone
  in the group; where a leader is with children, the children's parents are
  added automatically). In SVK F2017's channel Erik moves Thursday's
  training (and edits the time), Anna answers him (a reply), Sara and Johan
  react, Sara reminds about the kiosk. Erik's closed **"Ledare"** channel
  with Johan and Sara. **"Tjejerna"**: Maja's closed children's chat with
  Elsa and Alva, which Anna joined as a parent (shown to the children).
  Johan's **direct message to Alva**: her mother Sara was added by the
  guardian rule. In IKN F2015 Erik's closed **"Föräldrar"** channel was
  offered to Samira (protected identity), who accepted it; Nadia is in no
  chat she has not accepted. In IKN F2015's team channel Maja wrote
  something unkind; Erik **reported** it and Karin, the club's
  safeguarding officer, closed the case ("no action", a note about talking
  with Maja and her parents).
- **Announcements** (P2.3, ADR 0053, `apps/api/src/seed/steps/announcements.ts`,
  through the announcements service as the personas): in IKN Göran called
  the whole club to the **annual meeting** (important, board, push and
  email, pinned for a month); Erik told F2015 that **the pitch is closed**
  this week (board and push); Göran's **newsletter** is scheduled for next
  week. Anna (Oskar's parent) read the F2015 one: the annual meeting is her
  unread announcement. Their events are history: starting the worker sends
  no notices for them. Open `/me/announcements` as Anna or
  `/clubs/<ikn>/announcements` as Göran.
- **Governing documents and meetings** (P2.4, ADR 0049,
  `apps/api/src/seed/steps/governing.ts`): in IKN Karin (the secretary)
  keeps the **statutes**, adopted at last year's annual meeting with the
  retention of former members marked as a setting, and the board's
  **minutes**. Last week's **board meeting** ("Styrelsemöte", from the SE
  template) has minutes per item, a decision on the budget and Peter's
  action item ("Skicka budgeten till revisorerna", in his "Mina
  uppgifter"); its minutes are signed by Göran (chair) and **wait for
  Peter** (adjuster). Open `/clubs/<ikn>/governing` as Karin, or
  `/me/documents` and `/me/tasks` as Peter.
- **Documents** (P2.2, ADR 0049, `apps/api/src/seed/steps/documents.ts`):
  in IKN Göran keeps the club's folder **"Policyer"** (the whole club) with
  "Uppförandekod.pdf" and "Trafikpolicy.pdf", the latter **public**. Erik
  keeps F2015's **"Matchschema"** with "Matchschema vår.pdf" in two
  versions, and F2015's notices folder **"Kallelser"** with "Cupinfo
  Vårcupen.pdf", attached to his match **"Vårcupen i Norrbacka"** ten days
  ahead. The files are small PDFs written as scanned and clean, stored in
  the object storage when the seed has S3 settings, so downloads work in
  the demo. Open `/me/documents` as Erik or `/clubs/<ikn>/documents` as
  Göran.
- **Training library** (P3.13 part A, `apps/api/src/seed/steps/training-library.ts`):
  Erik has written six exercises for SVK and the session "Volleyboll 9 år —
  hösttermin" of them (80 of 90 minutes, with a break), shown to the club's
  leaders, and "Hoppserve steg för steg", still his draft. "Fingerslag i
  trianglar" has a film link and, inside its instructions, a drawing made for the demo
  (`docs/demodata/training/`, written only when the seed has object storage).
  Open `/clubs/<svk>/training` as Erik, or as Johan, who does not see the
  draft. The session is the plan of F2017's weekly series from today, with the
  note "Ta med västarna till spelet." (part B): open one of its coming
  trainings as Erik or Johan; a parent sees nothing of it. It is
  shared with everyone under CC BY 4.0 (parts C and D), and its exercises with
  it, so `/training` shows it without an account. A visitor has reported it
  ("Bilden i Fingerslag i trianglar liknar en i min bok"): the platform
  operator decides at `/ops/shared-content-reports`.
  Ahmed has copied it to IKN as "Volleyboll 14 år — prova på", changed for
  older players, with the credit. Lars shares FIL's "Håndball 12 år: finter og
  skudd", which can be read and put in a plan but not copied. See "Från andra
  föreningar" in the library.
- Club documents: statutes (stadgar), last annual meeting minutes, a board
  meeting with agenda.
- Two sponsor banners for SVK.
- **Notifications** (P1.7, ADR 0039, `apps/api/src/seed/steps/notifications.ts`):
  the seed has no worker, so it writes the inboxes directly (system
  context) with the params the worker would store, and marks its own domain
  events as handled by the worker's `notifications` handler (they are
  history, not news: starting the worker sends nothing for them; the chat
  step, which runs later, does the same for its messages and report). Anna:
  next week's cancelled F2017 Tuesday (about Elsa) and Oskar's call-up for
  an IKN P2012 session, both unread, and an answer reminder for F2017
  (read), plus a phone with push (fake provider, when
  `NOTIFICATION_TOKEN_KEY` is set). Mikael: the same cancellation; email
  "never" for the schedule and quiet hours 22:00–06:30. Erik: a late "not
  coming" for Elsa. Liam: no longer called up (English). Lars: a moved FIL
  session (Norwegian). Gunilla: her join request decided. Nils and Bo get
  nothing (no account). The load scenario has five notices per child to its
  parent over the last 90 days (about 600,000 at full size, adding about
  a minute), the latest unread, with push and daily-email deliveries for
  the last 30 days.
- **Privacy** (P1.8a, ADR 0041, `apps/api/src/seed/steps/privacy.ts`, before
  the notifications step so its events are not news): SVK's board decided
  the former-member period (24 months) and the consents asked (photo, video,
  contact details to the team and to the club) three months ago (§ 7), so
  SVK's privacy policy is version 2; IKN's board asked for photo, streaming
  and marketing a year ago (§ 12); FIL uses the defaults ("not yet
  decided"). SVK published its own photo text a year ago and a new version
  last month: Anna's consent for Elsa was given for the first, so she sees
  "the club has a new text". Anna shows her phone to Elsa's team
  (`contacts_group`), Mikael does not. Oskar (14) gave his own photo consent
  in IKN and withdrew streaming. Johan recorded a paper consent for an F2017
  player ("Pappersblankett augusti"). Nadia's photo consents are "not
  applicable" (protected). A Herr senior player left SVK last week and
  chose "remove my contact details now" (the worker purges them). Two people
  without a login and without any club are orphaned: one 40 months ago
  (erased by the first `privacy:retention` run), one 6 months ago. Erik's
  leave preview lists his head-coach function in F2017 to step down from.
  P1.8b: Anna requested "download my data" for herself and for Elsa ten
  days ago (the files have expired; the requests stay listed). A
  generated SVK Herr player scheduled their account deletion three days
  ago (the grace period runs); another deleted their account a month ago
  (left SVK, anonymised, in the deletion ledger). Ahmed's deletion preview
  names his ownership of IKN P2012 as the blocker. Mikael has no blockers:
  the web and Maestro tests schedule his deletion and cancel it.
- **Billing** (only with `BILLING_ENABLED=true`, P0.12, P1.13): plans Free,
  Standard (499 SEK per month, 4,990 per year) and the Streaming add-on
  (199 SEK), all prices excluding VAT; the fictional demo seller
  (`DEMO_SELLER`). SVK on Standard with Streaming (active) with billing
  details (Strandvikens Volleybollklubb, `kassor@strandviken.example`,
  reference "Kassören"; no organisation number seeded) and invoices issued
  85, 55 and 25 days ago for the last three months: the first paid on time,
  the second charged Streaming twice (a credit note for the duplicate line)
  and was paid three days late after a reminder, the current one is open
  and due in five days. Anna and Sara see the billing page; Johan
  (registrar) gets 403. IKN on Free (active), no invoices: Peter (treasurer)
  can enter details, Karin can choose Standard. FIL in a Standard trial
  ending in ten days: Lars sees the trial banner. The choir SMF on
  Standard (its sheet music is documents). The operator sees all
  three in `/ops/billing`. With `--scenario load` every load club gets a year
  of paid monthly invoices. With billing off the demo has no billing data
  (`apps/api/src/seed/steps/billing.ts`).
- **Protected identity and the profile view log** (P1.12,
  `apps/api/src/seed/steps/protection.ts`): Samira's and Nadia's global flags
  are set by Samira through the service (set by Samira). In IKN, Erik (F2015
  assistant coach) opened Nadia's profile twice last week and Karin
  (manager) once yesterday; Karin opened Samira's once: Samira sees them in
  Nadia's access log, Karin in IKN's log. SVK logs every profile view (set
  by Anna): Johan (registrar) opened Elsa's and Alva's profiles last week,
  so Anna and Sara see it in their children's logs; Johan and Sara each
  opened the generated SVK Herr senior player who is protected in the club
  (set by Anna). Ola, who left SVK, opened Elsa's profile before leaving and
  appears only as "a former member" (an anonymisation ledger entry). Anna set
  and removed club protection on Lars last year (two history rows and audit
  events; Lars is not protected now). The load scenario has no extra views.
- **Plugins** (P2.7, ADR 0051, `apps/api/src/seed/steps/plugins.ts`): Anna
  enabled the LOK-stöd plugin (`se.rf.lok`) for SVK a month ago, so SVK's
  attendance views show the LOK hints and its youth sessions this half-year
  make up a draft LOK report; Lars enabled samordnet rapportering
  (`no.nif.samordnet`) for FIL and Göran LOK-stöd for IKN (P3.10). No report is locked yet. Try
  `/clubs/<svk>/grants` as Anna, Johan (registrars) or Sara (treasurer) to
  lock and download, and `/clubs/<svk>/plugins` as Anna with a second
  factor.
- **Calendar feeds** (P1.11, `apps/api/src/seed/steps/calendar.ts`): Anna
  has a "My schedule" feed for Elsa and Oskar
  (`/cal/demo-anna-my-schedule.ics`), Erik subscribes to the F2017 group
  feed (`/cal/demo-erik-f2017.ics`), Ahmed has an open feed and one he
  revoked a month ago. The demo secrets are fixed so the request budgets
  can fetch them; real secrets are random. The seed prints the feed URLs
  and, when `CALENDAR_TOKEN_KEY` is set, an answer link for Elsa's next
  F2017 training, so answering from a calendar can be tried without a
  phone. The rows are written directly as the persona (the service would
  make random secrets).
- **Record history:** the seed writes through the same services as the app,
  with the persona as actor, so history exists from the start. It also replays a
  few changes over time so the History panel has content: Anna moved Elsa
  between groups (Minivolley → F2017, half a year ago), Erik updated his own
  phone number (two months ago), Anna accepted Peter's hand-over (last year,
  which ended his manager role; his board role ended then too), Anna approved
  Johan's application (last year), Oskar and Liam got their own logins, and a
  system job expired an offer on F2017's waiting list (yesterday). Sara
  corrected an attendance mark (P1.5, above). For the history views (P1.9):
  Sara changed F2017's places from 12 to 10 five months ago, Johan changed
  Elsa's membership type to family last month, and Erik moved the away match
  (against Älvdalens VBK) 30 minutes later. The panels then show these with
  the person acting; the erased Herr player (P1.8b) shows as "Deleted user".
- **History volume** (P1.9, `pnpm db:seed --history-volume` on top of the
  load scenario; Nightly and by hand only): two years of record history
  (about 5 million rows) and audit events (about 500,000) for Storklubben,
  with monthly partitions as in production, and five years of changes on its
  member number 1 (the person panel's worst case). Used by
  `pnpm --filter @laganda/api test:volume`.
- **Member register** (P1.2): Johan is SVK's registrar, Lars's SVK membership
  is paused and Ola's ended; Elsa and Maja gave photo consent, the others in
  F2017 (Alva among them) did not. Sara exported SVK's register three days
  ago (name, member number, membership type, groups); the record is in the
  exports list, its file expired. Peter (IKN treasurer) sees IKN's limited
  board list, never Nadia.
- **Member imports** (P1.3b, `apps/api/src/seed/steps/imports.ts`): Lars
  imported four members into FIL (Sindre and Mia Bakke, siblings with one
  parent, Tobias Strand, and Per Nygård in Veteran); the import is done and
  its report shows the counts. Karin's import of the sample file
  `docs/demodata/imports/medlemmar.csv` (Swedish headers, `;`, Windows-1252:
  six members, Saga Öberg with four guardians, two parents, a step-parent
  and a grandmother; Ines' email goes to her father) is in review in IKN,
  with two extra rows: Oskar Lindkvist, a possible duplicate of Oskar
  Lindqvist, and Tove Ek without a birth date (an error). Open
  `/clubs/<ikn>/members/import` as Karin with a second factor to try the
  preview. Both start from a file through the import service.
- **Car pools and claims** (P2.5, `apps/api/src/seed/steps/carpools.ts`):
  IK Norrbacka's board decided a mileage rate of 25 kr per mil (Göran) and
  Norrbacka IP is the club's starting place; Kalmarvallen is 38 km away.
  P2012 plays away against Kalmarby IF on Saturday (own travel): Anna drives
  with three seats there and back ("Plats för bollbag och lite packning"),
  Oskar and Liam ride with her; on the way home Liam is the only child with
  Anna, so his seat waits for Ahmed's confirmation in "Mina samåkningar".
  Ahmed's car has four seats, five players booked themselves (from 13) and
  one has no ride, which the leaders see. Anna drove to three earlier away
  matches; Ahmed approved her claim for one and rejected another ("Laget
  åkte buss …"), and the claim for the oldest waits for attest (Peter,
  IKN's treasurer, or Ahmed). Try `/activities/<away match>` as Anna or Ahmed,
  `/me/expenses` as Anna and `/clubs/<ikn>/expenses` as Ahmed. SVK F2017
  plays away against Bergby VK in five days (P2.7c): Elsa's father Mikael
  drives there (from Strandviksskolan) and home (from Bergby sporthall), the
  assistant coach Johan there only (from Klubbstugan); try booking Alva's
  seats from "Mitt schema" as Sara, or "Kommer" with a seat as Erik.
  F2017's next training (P2.7d): Erik drives with three seats, Maja and
  Johan have two, one is free for Alva (who said she is coming); to the
  training after it Mikael drives Elsa there and home.
- **Volunteer duties** (P2.6, `apps/api/src/seed/steps/duties.ts`): IK
  Norrbacka's duty types Kiosk (from 13, no contact with children) and
  Sekretariat (from 15, with children); P2012's quota is two shifts per
  player this season. P2012 plays at home against Kalmarby IF in three days:
  the kiosk (two places: Anna counting for Oskar, Ahmed counting for Liam,
  his shift offered to another family) and the score table (unstaffed) are
  on the activity. Kiosk shifts at two later home matches are open, and last
  week's kiosk, which Anna had, is still to be marked. Try `/activities/<home
  match>` and `/me/tasks` as Anna, `/groups/<p2012>/duties` as Ahmed and
  `/clubs/<ikn>/duties` as Karin. SVK has the duty types Kiosk (from 13) and
  Sekretariat (from 15, with children) and no shifts yet, so Erik (F2017's
  head coach) can create one on `/groups/<f2017>/duties` (P2.7b).
- **Background checks** (P2.8, `apps/api/src/seed/steps/background-checks.ts`):
  the Swedish and Norwegian plugins are on by default. In SVK Anna ticked off
  the extracts of Erik, Sara and Johan. IKN asks for a new extract every 36
  months; in P2012 Ahmed and Peter are valid, Tilde's extract runs out within
  weeks (expiring) and Göran, a new assistant coach, has none: he is refused
  when writing to Liam or joining the team's chat, and the "Sekretariat"
  shift says it needs a check. In FIL Lars's politiattest is recorded (shown
  digitally) and Kari's is requested (purpose confirmed). Try
  `/clubs/<svk>/safeguarding/background-checks` as Anna (with a second
  factor), `/clubs/<ikn>/safeguarding/background-checks` as Karin,
  `/me/background-checks` as Tilde, and Liam's page as Göran.
- **Programmes and templates** (P2.9, `apps/api/src/seed/steps/programmes.ts`):
  SVK F2017's "Höstcupen i Strandviken" is a programme: its matches in
  Strandvikshallen A and B, the lunch, kiosk (two places) and score-table
  shifts at every match. Erik saved it as the template "Höstcupen", and last
  year's edition was laid out from it (its draft event carries the year).
  IK Norrbacka P2012 has the group template "Hemmamatchdag" (P2.6's home
  match with its shifts) and the club has the template "Städdag" (a morning
  with two cleaning shifts and coffee) for every team. Try
  `/groups/<svk-f2017>/programmes` as Erik (open the cup, lay out the
  template on a new date) and `/clubs/<ikn>/programmes` as Karin.
- **Clothing sizes and jersey numbers** (P2.11, `apps/api/src/seed/steps/sizes.ts`):
  SVK F2017's players have sizes and jersey numbers (Alva 3; Elsa none
  yet); Alva's sizes were confirmed eight months ago and SVK checks the
  sizes this month (and in six months; in a month's last three days, this
  month and the next, so the question survives midnight), so Sara is asked "Stämmer storlekarna?" on
  `/me/sizes` (and in the app's Settings → Storlekar). Johan is SVK's
  "Klädansvarig": `/clubs/<svk>/sizes` lists every member's sizes and
  exports them. Try `/groups/<svk-f2017>/sizes` as Erik (give Elsa a number).
- **Questions about personal data** (P3.31, ADR 0091,
  `apps/api/src/seed/steps/privacy-cases.ts`, only with
  `ENCRYPTION_MASTER_KEYS`): Mikael is SVK's data protection contact. Johan
  asked three weeks ago what the club knows about him and has his answer;
  Erik asked four days ago for Maja's birth date to be corrected, which waits
  and is not opened. Log in as Mikael (with a second factor) to answer it.
- **Dietary needs** (P3.4, `apps/api/src/seed/steps/dietary.ts`, only
  with `ENCRYPTION_MASTER_KEYS`): Sara recorded that Alva is vegetarian,
  Erik that Maja is gluten-free with a severe milk allergy, and Oskar (14,
  his own login) his severe nut allergy with a note; Elsa has none.
  "Höstcupen i Strandviken" serves food. Try `/me/dietary` as Anna (record
  Elsa's; Oskar's are his to change, Anna may only delete them),
  `/groups/<svk-f2017>/dietary` as Erik (the counts and the list) and the
  cup's "Kost" as Erik (the kitchen list).
- **Profile pictures** (P3.3, `apps/api/src/seed/steps/pictures.ts`):
  Anna, Erik, Sara and Karin have a common picture (abstract images in
  `docs/demodata/pictures/`), written only when the seed has object
  storage (`S3_*`). No child and no protected persona has one, so lists
  show the generated avatars (initials on a colour) too. Try
  `/groups/<svk-f2017>` as Erik, "Min profil" as Mats (set and remove a
  picture) and `/me/family` as Samira (Nadia's avatar).
- **Call-ups across groups** (P2.10, `apps/api/src/seed/steps/callups.ts`,
  after the car pools): in SVK F2017 a Minivolley player (Saga) trains with
  the team as a permanent guest (the role "Gästspelare": she takes part and
  answers but takes no place). Erik gave the Tuesday series its own call-up
  (the whole team and the guest) and left Elsa out of next week's session,
  which has not gone out yet (silent; the grid shows the exception). The
  practice match against Norrby VK within the next days has an ad hoc guest
  from Minivolley (Hedda), and Alva's call-up to it was taken back after it
  went out, with a reason her guardians see. Try
  `/activity-series/<tuesday series>/invitees` and the match's call-up
  page as Erik, Home as Sara (Alva's mother) and the match in the app.
- **Bookkeeping** (P3.5, `apps/api/src/seed/steps/accounting.ts`): SVK
  keeps its books with the Swedish chart for sports clubs
  (`se.sports_club`). Last year is **closed and adopted** by the annual
  meeting ("Årsmöte", its decision linked, discharge granted); this year has
  about thirty posted vouchers (fees, grants, hall rent, a DKK cup fee at
  the manual rate 1.55, a wrong voucher and its reversal), cost centres for
  F2017, Minivolley and Herr, two projects (the autumn cup, linked to its
  event, and the cup in Odense) with posted income and costs, periods locked
  through the end of the month before last and two drafts. Sara (treasurer) has asked to **reopen** last
  year with Anna and Mikael (auditor) as signers; Anna has approved, so the
  request waits for Mikael. FIL keeps its books in NOK with the Norwegian
  chart (`no.sports_club`, accrual), with a SEK voucher at the rate 0.98,
  and Kari is its treasurer. Try `/clubs/<svk>/accounting` as Sara (reports,
  SIE export, the year page), "Väntar på min signatur" on `/me/documents`
  as Mikael (sign the reopening) and `/clubs/<fil>/accounting` as Kari.
- **Payments** (P3.6, `apps/api/src/seed/steps/payments.ts`): SVK takes
  payments with the fake provider (`dev.laganda.fake-payments`, no real
  money; the Swish plugin stays off without a certificate). "Höstcupen i
  Strandviken" costs 150 kr (exempt from VAT): Sara has paid for Alva (a
  receipt, posted to the books in series B), Erik's request for Maja is
  open and one generated player's payment was declined (the fake provider
  declines numbers ending in 13). FIL takes no payments. Try
  `/me/payments` as Erik (pay for Maja), the cup's page as Erik (the paid
  column) and `/clubs/<svk>/payments` as Sara (vouchers, refunds with a
  second factor).
- **Member fees** (P3.7, `apps/api/src/seed/steps/fees.ts`): Sara keeps
  SVK's fees (bank giro 5050-1055, OCR references, the leaders' paid view
  on). The year's membership fees (300 kr active, 150 kr supporting, 0
  honorary) were invoiced six weeks ago, F2017's training fee for the half
  year (1 200 kr, 20 % off for a sibling) ten days ago; one invoice per
  payer, and the generated F2017 players, who have no guardian who pays,
  are listed by the run. Anna paid her membership fee with the fake
  provider; Elsa's training fee is invoiced to her and open. Erik's
  invoice for himself and Maja is overdue with one reminder; Johan's was
  credited (wrong date) and issued again; Sara registered Mikael's bank
  giro payment by hand, 50 kr too much, kept as his credit (P3.9). Oskar plays in IKN, which does not invoice, so no
  seeded invoice has a sibling discount (the fees tests cover it). FIL
  invoices its membership fee in NOK with KID references (a Norwegian
  account); Kari registered Lars's payment.
- **Activity profiles** (P3.23, `apps/api/src/seed/steps/profiles.ts`): SVK
  has volleyball and FIL handball as the club's profile; IKN's sections
  Fotboll and Innebandy have football and floorball, which their teams get
  from them. Göran has made IKN's own profile "Gåfotboll" (its own word for
  members, a kind, an activity field and a member field), which no group has
  yet. P2012 has the parts Röda (with Oskar) and Vita (with Liam). Try
  `/clubs/<ikn>/activity-profiles` as Göran, and the group's profile and
  parts from P2012's page as Göran or Ahmed.
- **Volleyball's forms** (P3.24, `apps/api/src/seed/steps/matches.ts`):
  Minivolley plays Kidsvolley level 2, F2017 4 v 4 levels 5 and 6, Herr
  senior six a side and beach. F2017 has played Kustens VK at level 5 (25–17,
  21–25), with six players who rotated: `/activities/<match>/match` as Erik.
  They meet Norrby VK today, with nothing documented yet, and Anna has added the club's words to level 5's card. Try
  `/groups/<f2017>/rules` as Mikael or Erik, `/clubs/<svk>/match-formats` as
  Anna, and the match in the app as Erik.
- **Music** (P3.23 part B, `apps/api/src/seed/steps/repertoire.ts`): the
  club **Strandvikens Musikförening** has the choir as its profile. Britt
  leads **Strandkören**, 26 singers in Sopran (8), Alt (7), Tenor (5) and Bas
  (6, with Aron), with six works, five of them with sheet music
  in the choir's folder "Noter". "Sommarkonsert" in two weeks has four of
  them in order, and few of the altos have said that they come (2 of 7). Try
  the concert and `/groups/<strandkoren>/works` as Britt, and the concert in
  the app as Aron, also without a network.
- **Scouting** (P3.23 part C, `apps/api/src/seed/steps/badges.ts`):
  Spejarna in Sjöviks Scoutkår, led by Aron, with three patrols (Bävern,
  Örnen, Räven) and the club's five badges. All of Bävern and Sofie have
  "Knopar", Sofie and two in Örnen "Elden"; nobody has "Naturen", which the
  request budgets and the app's Maestro flow give.
- **Public pages** (P3.11, `apps/api/src/seed/steps/public-pages.ts`), at
  `/c/<slug>`: Strandviken's (`strandvikens-vk`) is on, in the theme `bold`,
  blue and a yellow that the page makes darker, with all squads allowed. F2017
  shows its squad: Elsa and Maja, with a guardian's yes; Alva and the others
  have not said yes. Herr senior shows its leaders, squad, matches and
  training times. Contacts: the chair (Anna) and "Kansli". IK Norrbacka's
  (`ik-norrbacka`) is on, in `clear`, squads of adults only; P2012 shows its
  leader Ahmed, results and times. Oskar has said yes to his name, and waits
  for a guardian's yes on Anna's `/me/privacy`. Fjordvik's is off, with a
  preview in Norwegian in `classic`. Try the settings as Anna
  (`/clubs/<svk>/public-site`) and the team's as Erik
  (`/groups/<svk-f2017>/public-page`).
  Colours and logos (P3.32, ADR 0092) are the clubs' own look, on the pages
  for members too: Strandviken is blue and yellow with a drawn logo (when the
  seed has file storage), IK Norrbacka green and Fjordvik wine red. The choir
  and the scouts have chosen nothing and show the ready-made variants for
  music and scouting. Try it as Anna on `/clubs/<svk>/look`; switch between
  the clubs as Lars.
  Posts (part B): Erik's match report about F2017's match against Kustens VK
  with a drawing, naming Elsa and Maja and calling Alva "en spelare"; Anna's
  news "Prova på volleyboll i höst"; and Johan's post in Herr senior, whose
  members may write, waiting for somebody who may publish (Anna or Sara). In
  IK Norrbacka Oskar's post waits for Ahmed, who sees that its picture cannot
  be shown (Oskar has said yes, no guardian has), and a visitor has reported
  the picture of Ahmed's match report, so it is hidden until Karin has looked.
  Read them as a visitor at `/c/strandvikens-vk/news`, and decide on
  `/clubs/<club>/public-site` or the team's page.
- **Facility booking** (P3.15 part A, `apps/api/src/seed/steps/bookings.ts`):
  Strandvikens sporthall can be booked as the whole hall, two halves and
  three courts (six units), open 07–22. Groups book directly except on
  Sundays, and members may rent. F2017 and Herr senior have their training
  times confirmed for ten weeks. F2017 asks for the hall on ten Sundays, two
  of which the floor is cleaned; Anna asks for Bana 3 for a children's party.
  Try `/clubs/<svk>/facilities` as Mats (requests and settings), as Erik
  (book for F2017) and as Mikael (only "Uthyrd" for private renters). IKN and FIL do not book places.
- **Match documentation** (P3.22, `apps/api/src/seed/steps/matches.ts`): IKN
  P2012 has two finished matches documented by Ahmed, seven a side: nine
  days ago (Åbro BK) with two substitutions, two days ago (Lindby IF) with
  a substitution whose time was corrected at half-time and a player sent
  off; and one an hour after the seeding (Västerskogs IK) with nothing
  documented, where the app offers "Samma som sist". Göran has added the
  sport "Futsal" with the formation 1-2-1. The match against Lindby IF has
  two of Ahmed's notes, one shared with the team's coaches, and ended 2–1. Try
  "Matchdokumentation" in the app and on the activity's page as Ahmed, the
  season on `/groups/<p2012>/playing-time`, and `/clubs/<ikn>/match-formats` as Göran or Ahmed.
- **Team cash desks** (P3.8, `apps/api/src/seed/steps/cash-desks.ts`, after
  the fees and payments): SVK F2017's desk is kept by Sara on its own bank
  account (1931), opening balance 4 200 kr at the season's start, then the
  prize money of a cup (1 500 kr), the cup's fee (2 400 kr, with the receipt
  `docs/demodata/receipts/cup-fee.jpg`), a team dinner without receipt
  (1 100 kr, explained) and kiosk takings (1 850 kr). Erik and Johan read it
  (Johan through the group role "Läser lagkassan"); the families see a
  summary. The contribution "Cup i Göteborg" (300 kr): Anna paid Elsa's
  share and Sara Alva's with the fake provider, Maja's share (payer Erik)
  is open and overdue, a generated player's share was cancelled ("Följer
  inte med på cupen"); the 600 kr paid sit in the club's account as held
  money. The entries are vouchers in series K with F2017's cost centre (the
  contributions' payments in series B). IKN P2012's desk is in the club's
  account, kept by Ahmed (the group role "Kassaansvarig" IKN defined): two deposits (kiosk,
  a sponsor) and referees' fees last month, reconciled by Peter through the
  end of last month. FIL J2014's desk is cash in NOK, kept by Kari, with one
  deposit. Try `/groups/<f2017>/cash-desk` as Sara (keeper), Erik (reader)
  or Maja (the families' summary on the group page) and
  `/clubs/<svk>/cash-desks` as Sara (treasurer).
- **Paying claims and buying out duties** (P3.9,
  `apps/api/src/seed/steps/payouts.ts`, after the cash desks, fees and
  duties; every account number is made up): in IKN, which keeps no books,
  Anna has a payout account and her approved mileage claim waits for Peter,
  and Ahmed offers P2012's shifts for 300 kr and has marked one bought out
  in cash. In SVK Sara approved Erik's claim for F2017's balls (649 kr, the
  receipt `docs/demodata/receipts/balls.jpg`, charged to the team's cash
  desk) and Johan's for the club (180 kr, no receipt but an explanation);
  both are in her batch UB-1, whose payment file is made and not marked
  paid. F2017 has two shifts per player this season and 250 kr to buy one
  out: Anna has bought out one of Elsa's (paid, with a PDF receipt), Erik's
  for Maja is not paid. In FIL Lars's claim for J2014 (349 kr) is paid in
  Kari's batch. Try `/clubs/<ikn>/payouts` as Peter, `/clubs/<svk>/payouts`
  and `/clubs/<svk>/fees/credits` as Sara, `/me/expenses` as Erik,
  `/me/tasks` as Erik or Anna ("Köp loss") and `/groups/<f2017>/duties` as
  Erik; the app has "Mina utlägg" on Home and in Mina uppgifter.
- **Sections and collections** (P3.20, ADR 0069,
  `apps/api/src/seed/steps/sections.ts`, after the cash desks): Anna
  creates SVK's **"Volleybollsektionen"** (closed admission, Mats its
  owner) and Mats its subsection **"Volleyboll ungdom"**; Anna moves Herr
  senior under the section and F2017 and Minivolley under the subsection,
  so F2017 is two levels down and the teams' cost centres hang under the
  sections'. Mats and Anna are the section's two officials, its direct
  members. The section's channel reaches every member of the teams below
  it and has three messages (Mats's welcome, Erik's reply, Sara's note on
  the section's cash desk). Sara opens the section's own cash desk (in
  the club's account) and transfers 500 kr from F2017's desk to it two
  days ago ("F2017:s del av sektionens avslutning"), so F2017's desk shows
  4 150 kr (was 4 650). The collection **"Ungdomslag"** (closed admission)
  has the rule "teams born 18 years ago or later": F2017 today, and a new
  youth team the day it is made. The prompt asked for a football section;
  SVK is a volleyball club, so it got a volleyball section. IKN keeps its
  two sport sections (Fotboll, Innebandy) without a collection; FIL, Lövsta
  BTK and Ekudden SK stay flat. Try `/clubs/<svk>/groups` as Anna (the
  tree, "Ny sektion", "Ny samling"), `/groups/<volleybollsektionen>` as
  Mats (reached members, an announcement to the whole section), as Sara
  (the section's cash desk and its money summary) and as Erik (the channel
  and announcements, but not the roster), and the section in the app's
  group list.
- **Budgets** (P3.10, ADR 0076, `apps/api/src/seed/steps/budgets.ts`, after
  the sections): SVK's "Budget <this year>" on accounts, version 1 adopted by
  the annual meeting (linked to its decision) and version 2 by the board in
  the autumn, with lines for the club, Volleybollsektionen, Volleyboll ungdom,
  F2017, Minivolley and Herr senior; the vouchers of the accounting step are
  the outcome (this year's carry the cost centre on their income and cost
  lines). "Budget <next year>" is a draft where only F2017's lines are filled
  in. IKN keeps no books: "Budget <next year>" by categories is proposed, on
  the agenda of its annual meeting on 12 March, with the proposal as a paper
  when the seed has file storage. FIL has none (the empty state). Try
  `/clubs/<svk>/budget` as Sara (treasurer) and Mikael (auditor),
  `/groups/<f2017>/budget` as Sara (fills in) and Erik (reads), also in the
  app, and `/clubs/<ikn>/budget` as Peter.
- **Watches** (P3.19 part A, `apps/api/src/seed/steps/watches.ts`, items from
  `docs/demodata/feeds`): the watch catalogue is loaded from the country
  packs (the RF and NIF news plugins). Sara made SVK follow
  Riksidrottsförbundet (no keywords) and the fixture feed "Svenska
  Volleybollförbundet" by its URL
  (`https://feeds.laganda.localhost/svenska-volleybollforbundet.xml`,
  served by Caddy in development) with the keywords "ungdom", "domare" and
  "tävling": SVK's inbox has eight items over the last three weeks (three
  of RF's, five of the feed's six; the item about the federation's annual
  meeting matches no keyword and is not shown). Sara and Mats have read
  three, four are unread, and Anna forwarded "Anmälan öppen till
  domarutbildning steg 1" to the club yesterday: it is handled, linked to
  its announcement draft. Göran made IKN follow RF with "bidrag" and "LOK"
  (two items, one handled); Kari made FIL follow Norges idrettsforbund
  (three items, Lars has read one). The items are stored as a fetch would
  store them (no fetch while seeding) and the sources count as fetched just
  now: the API's job fetches them again after an hour and raises no
  `watch.item.new` for the seeded items (the fixture feed holds the same
  ones; RF and NIF are then read by their plugins from their real sites,
  when the network allows). `volleyboll-region-syd.xml` is a district's
  feed no club follows: add it under Bevakningar → Källor to see a feed
  fetched within a quarter of an hour (`WATCH_FETCH_PRIVATE_HOSTS`). Try
  `/clubs/<svk>/watches` as Anna (forward an item) or Sara (Källor) and
  `/ops/watch-sources` as the operator.
- **Automations** (P3.18, ADR 0066, `apps/api/src/seed/steps/automations.ts`,
  near the end): the official applets from `applets/` are loaded. Sara
  installed "Välkommen till föreningen" in SVK with a short text of the
  club's own and the folder "Välkommen" (the statutes and a leaflet for
  parents) attached; the run log shows the letter sent to the three
  latest joiners. Göran installed "Ny styrelseledamot" in IKN for
  Styrelsen with the registrar's role doing the task: Peter's addition to
  the board left Karin the task "Uppdatera firmatecknare och
  bankbehörigheter" and Peter a welcome with the code of conduct. Sara, who
  keeps F2017's cash desk, installed "Påminnelse om lagbidrag" for that team
  alone, and Göran "Påminnelse om bidragsansökan" for IKN's treasurer (P3.10).
  SVK's
  own applet "Påminnelse om medlemsavgift" is offered to the catalogue
  and waits in the operator's review queue. The seed's earlier events are
  marked as handled by the automations handler, so starting the worker
  does not welcome every seeded member; the messages' events still reach
  the worker, which makes their notices. With billing on, IKN's free plan
  has no automations, as it has no documents: the demo shows them anyway.
- **The operator console** (P3.26, ADR 0084,
  `apps/api/src/seed/steps/operator-console.ts`, the last step): two
  operators, "Drift" (persona 20, every capability) and "Support (ideell)"
  (Selma); last night's numbers for clubs and automations; and one job that
  was given up on, `members:purge_imports`, because a service could not be
  reached. Try `/ops` as both, with a second factor. The state, the
  scheduled jobs and the version appear once the worker runs. A security
  message sent two days ago (`/ops/messages`) has been confirmed by every
  club but Fjordvik; Kari opens and confirms it at
  `/me/platform-messages/<id>`, the ID from the console.
- **Support cases** (P3.26 part D, `apps/api/src/seed/steps/support.ts`):
  Sara's open one about a leader's group, handled by Selma, who may read four
  pages of SVK for 72 hours; one of hers that was closed 30 days ago; and Kari's,
  which nobody has taken. Needs `ENCRYPTION_MASTER_KEYS`.
- **A tester** (S.4): Karin may change her app to the test server
  (`/ops/test-users`, "Karin, lagvyn"). It shows in the app only with
  `TEST_SERVER_SWITCH=true` and a build that knows of a test server.

## Club-defined roles (P1.15)

Every club has the built-in template's roles (ADR 0046). SVK calls its team
managers **Lagansvarig** and has its own group role **Materialansvarig**
("Planera gruppens aktiviteter"), held by Lars in Herr; FIL's team managers
(**Lagledare**) no longer see consents. The administrators doing the register's
work themselves (Anna in SVK, Karin in IKN, Lars in FIL) also hold the registrar role; Sara
(SVK) does not, which shows the club manager's split: try the roles page
(`/clubs/<svk>/roles`) as Sara, and "Mina roller" (`/me/roles`) as anyone.

## Club types (P1.15 B)

The built-in type **Idrottsförening** (`sports_club`) is today's template:
SVK, IKN, FIL and Lövsta BTK have it. The operator adds the type
**Schackklubb** (`chess_club`): Föreningsansvarig and Ordförande (the locked
roles), "Spelare" (the participant role `member`), "Tränare" (`head_coach`)
and its own "Turneringsledare" (`tournament_director`, names in sv, en and
nb). **Ekuddens Schackklubb** (Britt, Aron) has that type: its roles page
shows the template to compare and copy from, and has no registrar. Try
`/ops/club-types` as the operator (with a second factor) and creating a
club, which asks for the type.

## At least two administrators (P1.15 A3)

SVK has three administrators (Anna, Sara, Mats) and the confirmed
suspension of Linnea (requested by Anna, confirmed by Sara, a suspected
break-in, demoted); IKN (Karin, Göran) and FIL (Lars, Kari) have two, and
see the recommendation of a third; **Lövsta BTK** has only Ulf and 12 days
of its grace period left. Try `/clubs/<svk>/administrators` as Sara, start
a suspension of Mats (with a second factor) and confirm it as Anna; log in
as Ulf to see the deadline. The minimal scenario has two administrators
(the manager and the member). The load scenario's clubs have a grace
period (their managers have no login).

## Load scenario

1,000 clubs, ~200,000 people (per club 120 children with a parent each, 40
adult members, 40 parents who are not members, 8 teams with two leaders, a
club manager), `--size` sets the number of clubs, plus **Storklubben**: one
club of 10,000 members in 40 teams (half with photo consent, every 50th
membership paused, a few protected; member 1 is its club manager and
registrar, member 2 its treasurer) for the member register's budgets
(P1.2). It has a membership fee and a training fee for its 40 teams, so that a
fee run for all of them can be measured (P3.10). Activities (P1.4): 32 trainings per team, eight weeks back and
eight ahead (256,000 activities with their calendar entries). Responses and
attendance (P1.5): marks for each team's six latest past sessions (members
and leaders, about 0.8 million) and answers from half of the children to the
next four. More
years of activities are added by their modules. Chat (P2.1): every load
group's default channel with its members and 60 messages. Used by
the performance tests (`performance.md`) and the load tests (`load/`).
