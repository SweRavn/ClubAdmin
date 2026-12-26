# 0073 — Activity profiles: what is special about an activity, in one place

**Status:** Accepted (2026-12-23), after the maintainer's direction of the
same day: special activities, sports or not, get settings and functions of
their own in a structured way; sport, music and scouting first, then
volleyball in depth. Built in P3.23 and P3.24. Builds on ADR 0034
(activities), ADR 0046 (club types), ADR 0069 (sections) and ADR 0072 (match
documentation).

**Context.** A group's sport is free text (`groups.sport`) and an activity
has one of four kinds. A football team, a choir and a scout patrol need
different words, different details and different tools, and more such needs
will come. Built one by one, they would spread as `if` statements through
the calendar, the group pages and the app, and a club that does something we
did not think of would have to wait for us.

**Decision.**

1. **A profile says what is special about an activity.** Football,
   volleyball, choir and scout troop are profiles. A profile belongs to a
   *family* (`sport`, `music`, `scouting`, `general`), which holds what its
   profiles have in common. The shipped ones are files in
   `packages/shared/src/profiles`, with exactly the schema of a club's own.
   A profile is not a club type (ADR 0046): the type gives a club its roles
   and says which profile is suggested; one club can have groups with many
   profiles.

2. **A group chooses its profile, or has it from above.** The nearest group
   above it that has one decides, then the club's default, then `general`,
   which is what everyone has today. A section for volleyball sets it once.

3. **A profile contains, and only contains:**
   - **words:** what a member, a leader and a part of the group are called
     (player, singer, scout; line, voice, patrol);
   - **activity kinds** of its own (concert, camp, competition), each resting
     on one of the four base kinds, which keeps deciding how it behaves.
     The base kind stays in the API, so older apps go on working (ADR 0029);
   - **fields**, extra details about a group, an activity or a member in the
     group, of a closed list of types (short text, number, choice, date,
     yes/no). Never health, identity numbers or free text about a person;
   - **tools** it offers, with their default settings;
   - for sports, its **game forms** (decision 6).

4. **Tools are code, in one registry.** `MATCH_TOOLS` becomes a part of
   `ACTIVITY_TOOLS`: a tool declares what it attaches to (a group, an
   activity, a match), its permissions, its settings' schema and which
   families it suits. The match documentation is the first. A club turns a
   tool on or off and changes its settings per profile. A club combines
   tools in profiles of its own without code; a new kind of tool needs code.
   Tools by outsiders remain a later decision (ADR 0072).

5. **Parts of a group are one thing, whatever they are called.** Patrols,
   voices, lines and training pairs are all *parts*: named, ordered, with
   members of the group. They are not groups (no owners, chat or cash desk).
   What works for a voice (how many altos are coming?) works for a patrol.

6. **A game form says how a sport is played at one level.** It is today's
   *sport format* (ADR 0072 decision 6) with more to say: one profile has
   several, a team has those it plays, and the first is suggested at a match.
   A form adds, where they apply: how many may be on the court at least, the
   ways it can be played (in sets or on time), points per set and in the
   deciding one, rotation, court size, net height per class, ball, and the
   country whose federation it comes from. Volleyball shows why: levels 1 to
   3, 4 to 7, six a side, beach and junior beach are one sport.
   Federations change their forms (the Swedish one considers six levels
   instead of seven), so a form has the dates it is valid and may name its
   successor. A replaced form is not offered for new matches; old matches
   keep their copy, and teams that play it are asked to choose again.

7. **Rules are read, not recorded.** A game form can have a *rule card*:
   short facts (court, net, ball, how to win) and short rules under fixed
   headings, in our own words in every language, with the source, its version, the date
   we checked it and a link to the official rules, which decide. It is
   shown as a tool ("Regler") in the match, and also on the group and the
   activity, since a parent wonders before the match. Everyone who can read
   the activity can read it, and it is in the app without a network. A club
   can add its own notes to a card, and write cards for its own forms. We
   do not copy a federation's text or pictures without its permission.

8. **What is common stays common.** Call-ups, answers, attendance, fees,
   permissions, documents and chat work the same for everyone. No code
   outside the profiles and their tools asks which profile it is; it asks
   what the profile offers. A lint rule fails on a comparison with a
   profile's key.

9. **Personal data.** A field about a member has the same readers as the
   membership it is on, or the group's leaders only, as the field declares.
   Fields, parts and what tools keep are in the person's export, erasure,
   record history and merging of duplicates like everything else. A
   profile's name can reveal something about a person (a congregation's
   choir): it is shown where the group is shown, nowhere else.

10. **The sport is the profile's.** (Changed 2026-12-26, see the amendment;
    first the text `groups.sport` stayed and a chosen profile filled it in.)
    Grants, collections, the waiting lists and the public pages read the
    sport of the profile that applies to the group. Existing groups got a
    profile only where the text plainly named one (a fixed list of
    spellings, in the migration).

11. **Repertoire (P3.23 part B).** A work belongs to a group, and the groups
    below it use it too: a section holds what its choirs share. There are no
    works of the club itself (the prompt's "the group's, or the club's"); a
    club with several choirs has a section for them. Sheet music is
    documents in the archive (ADR 0049), which decides who opens them: a
    reader is not told of one they may not open, and one that the editor may
    not open stays when the editor saves. A work is archived, never deleted,
    so that past concerts keep their programme. Turning the tool off stops
    changes; what is there can still be read. No new permission: works are
    planned by those who plan the group's activities.
    The app keeps the sheet music of a coming concert on the phone, which it
    does with no other document: a church or a stage often has no coverage.
    The files are in the app's cache directory, apart per account, and are
    deleted when the programme no longer has them, after 60 days and at
    logout. They are not encrypted by us, as the query cache is, because the
    phone's own viewer has to open them.
12. **Badges (P3.23 part C).** The list is the club's and the badge the
    person's, not the group's: a scout who changes troop keeps what they
    have. The same leaders who give badges see them, with the person and
    the guardians; for everyone else a badge says nothing, not even that
    there are any. Taking one back deletes it, and the audit log says who
    did. Offered to `general` and `scouting`; a federation's own lists and
    pictures wait until someone asks for them.

**Consequences.**
- One more thing to choose for a group, but only once per section, with a
  default from the club type.
- Free fields could become a register of anything. The closed types, a
  maximum of 12 fields per profile and the ban on health and identity data
  keep it in bounds; what needs more is a tool with its own table.
- Rule cards grow old. Each says when it was checked, and an operator job
  lists those older than a year (`pnpm rules:check`, nightly).
- The shipped profiles follow what we know about each activity. They need
  review by people who do it, before launch.

**As built (P3.24 part A).**
- The forms a team plays are in `group_match_formats`, a table of the matches
  module, and not a column on `groups`: a module writes only its own tables.
- What a form says beyond a format is one JSON column, `match_formats.form`,
  checked by the same schema as the shipped forms. An older client that
  changes a club's format without these fields keeps them.
- A format's own periods are those of its first way to play, so an app that
  knows no ways plays the usual one.
- A club's notes are on a form's card (`match_rule_notes`). For a form of its
  own the notes and the facts are the card.

**As built (P3.24 part B).**
- The serving order is an event of playing time (`serving_order_set`), not of
  a tool of its own as planned: it is a line-up, so it has the same readers,
  the same phone keeps it, and a club that turns playing time off turns it
  off too.
- There is one event. Given again during the set, the order also puts right
  who serves. The first in the order serves first, whoever begins the set.
- Where resting players rotate in, the order is of people, and the places on
  the court and the playing time follow from the score. A substitution by
  hand passes the turn on. Six a side the order is of positions, and people
  change by substitution only.
- An app from before this ignores the event: it shows the line-up as it was
  set by hand. The minutes are the API's.

**Amendment 2026-12-26: one choice, and no sport as text.** The maintainer
could not find how a team is connected to a sport and a level, and found the
sport twice: as "Verksamhet" and as the free text "Idrott".
- **One choice.** What a group does is chosen in one place
  (`/groups/[id]/profile`): the profile with one tap, and for a sport the
  forms it plays with a second. The group's page shows both in one line
  ("Volleyboll, 4 mot 4 nivå 6"). A new group makes the choice in its form.
  The app has the same page. The two endpoints stay: the profile belongs to
  the groups module and the forms to the matches module, and each write is
  whole in itself.
- **Forms follow the sport when they are read.** A team's forms count only
  while they suit its profile (`formSuits`). So a changed profile, also one
  changed on a group above or on the club, never leaves another sport's
  forms, with nothing to clean up between the modules; a saved form of
  another sport is refused (`match_format_other_sport`). The page says
  before the change that the forms go. Matches keep their copies.
- **Forms are inherited** like the profile: the team's own, else those of
  the nearest group above that has some that suit, else the sport's only
  form where there is one (floorball). `source` and `from` say which.
- **Who chooses.** The profile needs `group.update`, as before. The forms
  need `group.match_formats.choose`, which the coaches
  (`group.playing_time.manage`) and those who manage the group derive: who
  sets a team to level 6 is often not its coach.
- **The sport as text is gone from every form.** `app.group_sport(group,
  club)` gives the sport of the profile that applies: the group's, else that
  of the nearest group above, else the club's. The API's `sport`, grants, collections'
  rules, the public waiting lists and the public pages all use it (lists and
  grant reports through `app.group_sports(club)`, which reads the club once). Before, a
  team that inherited volleyball from its section had no sport in its grant
  report. `sport` in requests is accepted and ignored (deprecated).
- **The shipped names in SQL.** The shipped profiles are files, so SQL has
  their names in a small function (`app.shipped_sport_name`), and a test
  fails when it and the files differ. A table would need a writer at every
  release for six names; a copy on each group is what went stale.
- **A sport we do not ship** (judo) is a club's own profile with its name.
  The choice page makes it in one step for those who may
  (`club.activity_profiles.manage`). "Another sport" without a name is said
  to be missing there, and in the grant report.
- **Existing texts** (migration 0144): one that says what the profile says is
  simply gone; one that names a shipped sport chooses that profile; any
  other becomes a profile of the club's own, one per text and club, based on
  "Another sport".
- **The column `groups.sport` is dropped later.** 0144 stops its use; the
  previous version may still run during a deploy, and an image can be rolled
  back. A migration in a later release drops it ([#61](https://github.com/SweRavn/Laganda/issues/61)).
- **Lists that start on the sport.** The training library opened from a
  group, and the exercises offered in a training plan, show the group's
  sport first, with a way to all.

**Alternatives considered.**
- *A module per activity* ("the volleyball module"): quick for the first,
  but call-ups and calendars would be built again in each.
- *Everything as free fields without code:* cannot keep a clock, a rotation
  or a repertoire.
- *The plugin contract of ADR 0051:* made for calculations without a user
  interface. A tool is screens, offline storage and permissions.
- *The profile on the club type:* a club with football and a choir has two.
- *Patrols and voices as groups:* each would get owners, a chat and a cash
  desk, and count in statistics and grants.
