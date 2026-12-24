# 0082 — My training: the person's own workouts, shared only by the person

**Status:** Accepted (2026-12-24: the maintainer accepted the proposals, and
decided that everything tracked can be shared with a coach, by the person's own
choice; points marked _chosen here_ are the design's own). Not built. Builds
on ADR 0022 (person visibility), ADR 0023 (global tables), ADR 0041 (privacy),
ADR 0047 (children and adults), ADR 0073 (tools) and ADR 0078 (the training
library).

**Context.** The maintainer wants a tool, "Min träning": one overview of a
person's training, with the sessions of every club they are in and workouts
of their own. Strava is an inspiration for what it does, and nothing more: the
tool has no connection to it (the maintainer, 2026-12-24). It starts with running, walking, gym, swimming and skiing and
grows from there. The app tracks a run by GPS and
shows pace, distance and a map afterwards; a gym session shows its weights.
Coaches can see workouts, comment on them and suggest some, and friends can
follow each other.

Everything Laganda has stored so far belongs to a club. This does not: a run
on a Sunday is nobody's business but the runner's. It is also more sensitive
than most of what we have. Where a run starts is usually where somebody
lives: researchers found homes from the aggregated heatmap of a large training
service, also those of people with private accounts
([Malwarebytes on the study](https://www.malwarebytes.com/blog/news/2023/06/strava-heatmap-loophole-may-reveal-users-home-addresses)).
Pulse and how one felt are health data, and many users are children.

**Decision.**

1. **The person owns it, not a club.** Workouts have a person and no
   `club_id`. Row-level security lets the person read them; everyone else
   gets in only through a share the person made (4, 6). A club never holds a
   copy, and leaving a club changes nothing except that its leaders lose
   their access at once. The operator of the installation, not the club, is
   the controller of this data; that is new, and `docs/gdpr.md` and the terms
   say so. A DPIA is written and approved before the hosted service turns
   the tool on: `FEATURE_MY_TRAINING` is off until it is set, like
   `FEATURE_PUBLIC_PAGES`.
2. **The clubs' sessions are read, never copied.** The overview lists the
   activities the person took part in from the existing tables. The person
   may add a result of their own to one (what they lifted, how it felt); that
   result is a workout that points at the activity. It never changes the
   attendance, and the club does not see it.
3. **Forms of training are modules.** A registry in `packages/shared` (as
   `ACTIVITY_TOOLS`) says for each form which measures it has, how they are
   entered, what the result shows and whether GPS applies. First: `run`,
   `walk`, `ski`, `gym`, `swim`. A new form is an entry and, when it needs
   something of its own, a component; no table changes.
   - Run, walk and ski: distance, time, pace (ski: speed), splits per
     kilometre, climb, route.
   - Gym: exercises with sets, repetitions and weight; the last time beside
     today's; best sets.
   - Swim: pool length and lengths, or distance, time and stroke. By hand to
     begin with: GPS does not work in a pool.
4. **Leaders see what the person chooses, team by team and kind by kind.**
   Everything that is tracked can be shared with the leaders, and nothing is
   until the person says so. For each team the person chooses
   - which workouts: none, those shared one at a time, or all;
   - which data: distance, time and pace; splits and climb; sets and weights;
     the map; pulse; how it felt. Each is a switch of its own, off from the
     start except the first and the sets, which are what "share a workout"
     means. Pulse and feeling are health data and ask once more.
   The private note is written for oneself and is not tracked data; it stays
   private. A choice can be changed for one workout, and a change takes effect
   at the next request, for old workouts too.
   For a child under 13 the guardian chooses. From 13 the child chooses, and
   the guardians see what is shared and with whom; the child's **map** also
   needs a guardian's yes until 18 (_chosen here_: a map leads an adult to
   where a child runs alone).
   A leader is never told who has *not* shared, nor that a kind of data is
   held back: a list of refusals would make a free choice into a duty.
   Selection for a match must not depend on it, and the screen says so.
5. **Feedback and tips.**
   - A leader comments on a workout they may see. Comments are kept with the
     workout. ADR 0047 holds: guardians of a child see every comment by an
     adult, automatically, and an adult needs the same background check as
     for writing to children in the chat.
   - A leader suggests a workout to the team or to some of it, written
     directly or taken from the training library (P3.13), with an optional
     week. It shows in "Min träning" as a tip with "Starta" and "Inte nu".
     A tip is never an order: there is no deadline, no reminder and no list of
     who did not do it. The leader sees how many did it, and results only from
     those who share.
6. **Friends are mutual and made on purpose.** Both must say yes. One becomes
   a friend through a QR code or link, or by asking somebody in a team one is
   in. There is no search among all users, no suggestions and no public
   profile. Friends see workouts shared with friends, can say "Heja!" and
   comment. Removing a friend or a workout takes effect at the next request.
   - **Children**: friends only with children of the teams they
     are in, from 13 (the consent age); under 13 no friends. Guardians see
     who the friends are and what is written.
   - **Protected identity:** nobody can ask them; they may show their own
     code; a route is never shared.
7. **Routes are the most private thing.**
   - A route is the person's own until they share it, with leaders (4) or with
     friends, workout by workout. For everyone else its start and end are cut (at least 200 m, a distance the
     server picks per person and keeps, so that many runs do not give the
     point away), and so is everything within the hidden places the person
     has set. The server cuts; the raw route never reaches anyone else.
     Whoever starts and ends in the same place gets the same treatment at
     both ends.
   - **A child's route is never shared with friends.** The child and their
     guardians see it, and leaders only as in 4.
   - No heatmap, no segments and no statistics made of people's routes.
   - The points are encrypted at field level, never logged, never in the
     record history, and removed with the workout.
8. **Position only while a workout is running.** The person starts the
   tracking and sees that it runs all the time (Android: a notification;
   iOS: the system's marker). We ask for the position "while using the app",
   never "always". Points are written to the phone as they come, so a crash or
   an empty battery loses seconds, and nothing is sent until the workout is
   saved. Without a network it waits (ADR 0040).
9. **Our own maps.** The map is drawn from map tiles we host (an extract of
   OpenStreetMap in one file), so no map company learns where people run.
   "© OpenStreetMap" is shown on every map, as its licence requires. Without
   the map the route is drawn on an empty background.
10. **Numbers, not verdicts.** No calories, no body weight, no "form" score
    and no comparison lists. Weekly goals are the person's own and private.
    This matters most for young people, where such figures do harm.
11. **Moving data.** GPX import and export come with the first version of
    routes; everything is in "Download my data". Apple Health and Health
    Connect come later, as imports the person starts. No connections to other
    training services; a GPX file the person has is imported wherever it was
    made.
12. **Legal basis: explicit consent** (art. 9(2)(a)), given when the tool is
    first opened, since workouts say something about a person's health. Under
    13 a guardian gives it. Withdrawing it offers export and deletes.

**Consequences.**
- The first data that belongs to a person across clubs, with a social side.
  Module `my-training`; policies ask the person's shares, never a club role
  alone.
- The app gets two native parts (position in the background, maps). That
  means a new build in the stores: updates over the air (P3.17) do not reach
  apps without them.
- The stores review position in the background. Google requires a declaration
  and a film for the "always" permission and says that a service started by
  the user must be temporary
  ([Google Play](https://support.google.com/googleplay/android-developer/answer/9799150?hl=en)).
  Expo's documentation says its background tracking needs the "always"
  permission on Android
  ([expo-location](https://docs.expo.dev/versions/v57.0.0/sdk/location/)).
  Part B therefore starts with a trial on real phones: "while using" with a
  service of our own if Expo's cannot do it.
- The map file and its hosting: the whole world is some 120 GB
  ([Protomaps](https://protomaps.com/about)), the Nordic countries a small
  part of it. Self-hosters choose their area or none.

**Alternatives.**
- *Workouts as club activities:* simple, but the club would own people's
  private training and lose or keep it when they leave.
- *A map service (Mapbox, Google):* less work, but gives another company
  everyone's routes.
- *An app of its own:* a second app to publish and log in to; the club's
  sessions and the coach are the point of having it here.
