# 0082 — My training: the person's own workouts, shared only by the person

**Status:** Accepted (2026-12-24: the maintainer accepted the proposals, and
decided that everything tracked can be shared with a coach, by the person's own
choice; points marked _chosen here_ are the design's own). Not built. Builds on
ADR 0022 (person visibility), ADR 0023 (global tables), ADR 0041 (privacy), ADR
0047 (children and adults), ADR 0073 (tools) and ADR 0078 (the training
library). Amended 2026-12-25 (accepted): how a route is shown to others, and
following a route, at the end.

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
     friends, workout by workout. The server makes the line that others see;
     the raw route never reaches anyone else. A run that starts and stops at
     the same place is shown as a closed loop that says nothing about where it
     began; of other runs the ends are left out; the hidden places the person
     has set are left out of all. How: decision 14 (changed 2026-12-25; before
     that the ends of every route were cut).
   - **A child's route is never shared with friends.** The child and their
     guardians see it, and leaders only as in 4.
   - No heatmap, no segments and no statistics made of people's routes.
   - The points are encrypted at field level, never logged, never in the record
     history, and removed with the workout.
8. **Position only while a workout is running.** The person starts the
   tracking and sees that it runs all the time (Android: a notification;
   iOS: the system's marker). We ask for the position "while using the app",
   never "always". Points are written to the phone as they come, so a crash or
   an empty battery loses seconds, and nothing is sent until the workout is
   saved. Without a network it waits (ADR 0040).
9. **Our own maps** (ADR 0089). The map is drawn from map tiles we host (an extract of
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

**Amendment (2026-12-25, accepted by the maintainer; P3.25 parts D and F): the
line others see, and following a route.** The maintainer wants a run to be
saved as a route that others can follow, with Laganda helping them find the
way, and to share what is worth seeing and pictures from the workout. They also
decided how a run is shown: when it starts and stops at the same place, as a
closed loop, with start and end not published at all, instead of cutting parts
away (14). Unchanged: a child's map never to friends, and to leaders only with
a guardian's yes until 18; position only between start and stop.

13. **A route is a copy without a runner.** `saved_routes` holds a line, its
    length and climb, a form, a title and the points of 17. No date, time,
    pace, pulse or link to the workout, not even for the database's own reader:
    the row has an owner and nothing about which run it came from. It is made
    from one's own workout or a GPX file.
14. **The line others see.** One function on the server makes it, for every map
    shown to anybody but the owner (and a child's guardians): coach, friends,
    team, link, area; for the picture, the data, the answer from the API and
    any file. The owner sees first exactly what others will see.
    - **Why.** Researchers found up to 85 % of the places that a training
      service hid behind a circle, from the points where lines went into it,
      the streets and the distances that were shown ([KU Leuven,
      2022](https://lepoch.at/files/epz-inference-attacks-ccs22.pdf)). A cut
      line points at what was cut. A closed loop has no such point: the door
      can be anywhere along it.
    - **A loop:** start and stop at most `LOOP_CLOSE_M` apart. The line is
      closed, the join smoothed, and there is no start, stop, marker or
      direction of running. The points are laid out anew at equal distances, so
      that no cluster shows where somebody stood and waited for the GPS. The
      first point in the data is drawn by lot along the whole loop, and so is
      the direction; both are kept for the route, so that asking again gives
      the same answer. Points carry no time.
    - **The same way out and home** (from the door to where the loop begins, a
      "lollipop") would point straight at the door. What is run both ways at
      the start and the end, within `SAME_WAY_M`, is left out, and only the
      loop remains. That is what "do not publish start and end at all" means
      here.
    - **No loop:** a run from A to B, or out and back the same way (less than
      `LOOP_MIN_M` of loop is left). Only here are the ends left out by an
      area: everything within 200 m of the end is inside, but the area is
      irregular, not centred on it, and the same each time for that place.
    - **Figures beside a map come from the shown line:** distance, climb, pace,
      and splits counted from another place drawn by lot, which is not told, so
      that a split cannot be placed on the map. No climb or pulse per split and
      no curves: a pulse that begins low shows where one began. Whoever does
      not get the map gets the ordinary figures.
    - **The coach may see much more** (the maintainer, 2026-12-25). Coaches
      usually have the home address already, and most people want to share to
      get better training. So the limits on figures above are for friends,
      team, link and area, not for the leaders the person shares with: they get
      every kind the person has chosen as it was recorded, with real splits,
      climb, pulse and curves, beside a map too. The map is the closed loop
      from the start, and one more choice, "Visa hela rundan för tränaren",
      gives the leaders the whole line with start and stop.
    - **What remains, honestly.** One loop says "somewhere along here". Several
      loops from the same home meet there, and where they meet can be the home.
      We do not cut for that by ourselves. Instead the person's own **hidden
      places** (off until set) apply to loops too: the part inside the
      irregular area is replaced by a bridge, along other ways in the map file
      or a soft curve at the edge, so that the loop stays closed without a gap.
      A bridge can be recognised by someone who looks closely; it tells of an
      area, not a door. When a second loop from the same place is shared, the
      owner is asked once: "Flera av dina rundor möts här. Vill du dölja
      platsen?" What has been seen before cannot be taken back. A slower
      kilometre may hint at a beginning. The screen says: "Den som känner dig
      kan ändå gissa."
    - **For a child** the rules for who sees the map are the same as before.
      The area round the home is left out from the start, bridged as a hidden
      place, for everyone under 18: where the child's runs usually begin and
      end, without asking for an address. The guardian sees the line the leader
      will see and can turn it off, or choose the whole run, when saying yes to
      the map. Nothing else is held back from the leader for it: distance, pace,
      splits, pulse and curves are shared as chosen.
    - `LOOP_CLOSE_M` (100), `SAME_WAY_M` (25) and `LOOP_MIN_M` (500) are named
      constants with first values, tried on real runs in part D.
15. **Who can follow.** The owner chooses, one route at a time, off from the
    start:

    | Reach | Who may share | Who sees it |
    |---|---|---|
    | Friends | adults | friends |
    | A team I am in | adults; a child only to its leaders, with a guardian's yes until 18 | its members, or for a child's route its leaders only |
    | A link | adults | logged-in adults who have it; can be withdrawn |
    | The area | adults | adults who look for routes near them |

    - An adult's route to a team with children counts as writing to children:
      only the team's leaders may share it, with the background check of
      decision 5, and the guardians see it. A stranger's route never reaches a
      child: it would lead them to a place chosen by somebody unknown.
    - A leader who sees a child's route cannot save it or pass it on.
    - A person with protected identity shares no route (decision 6).
    - Friends and team see who shared it, through the presenter, if the owner
      wants the name on it. By link and in the area **no name** is shown
      (_chosen here_: it would show names to strangers and need rules of its
      own).
    - Withdrawing works at the next request. A copy saved in a phone goes away
      when it next has a network; what somebody remembers or has photographed
      does not. Others' routes cannot be exported.
    - Nobody is told who has followed a route, and there are no times to
      compare: that would be the segments we have refused.
16. **Finding the way happens in the phone.** No position leaves it and no
    other company is asked.
    - _Distance left and off the route_ come from the line alone: the nearest
      point, looked for near where one last was, so that a route that crosses
      itself or goes back the same way works. **A loop** is joined at its
      nearest point and followed in either direction; the phone sees which from
      the first steps, and the distance left counts round to where the follower
      joined. "Du har lämnat rutten" comes after several positions in a row,
      with their accuracy counted in.
    - _The next turn_ is worked out once, by the worker, when the route is
      saved: where the line bends, compared with the roads and paths in our map
      file, whose layer has kinds
      ([Protomaps](https://docs.protomaps.com/basemaps/layers)). A bend where
      no other way meets is not a turn; a fork is said even when one keeps
      straight on. A loop gets its turns for both directions. The owner can
      remove or add a turn.
    - _What is uncertain and must be tried:_ map tiles are made for drawing.
      They cut and simplify the lines, and many paths have no name, or are not
      there. Where the map does not help, the app says "Håll vänster" from the
      bend alone, or only shows the line. We do not promise more than a line, a
      warning and good guesses until part F's trial has measured it.
    - _Without a network:_ the route is saved with its strip of map. MapLibre's
      documentation says that its offline packs do not work with our kind of
      map file
      ([Android](https://maplibre.org/maplibre-native/android/examples/data/PMTiles/)),
      so the worker cuts out a small file per route and the phone opens that.
      Whether the React Native library opens a local one is part B's and F's
      trial.
    - _Signals:_ vibration and a short text, also with a locked screen. A voice
      comes later if the trial shows that it works in the pocket.
    - The app says each time: a route is somebody's suggestion. Look where you
      go, and turn round when it is closed.
17. **Worth seeing.** A point on the route with a kind from a list (view,
    water, toilet, something to see, take care, other), at most 280 characters
    and three pictures. It lies on the line others see, so it can never stand
    in a part that is left out. Those who follow get it when they pass, if they
    want.
18. **Pictures from a workout** are the person's own, at most ten (_chosen
    here_), and shared by a choice of their own, never with the numbers by
    default.
    - Made anew by the phone and again by the worker (ADR 0061), which leaves
      place, time and camera behind. Where a picture was taken is known only if
      the person makes it a point.
    - Before sharing: "Vem går att känna igen?" as in ADR 0077, decision 14.
      _Ingen_: may go anywhere the route may. _Vänner eller laget_: each picked
      adult is asked, and the picture waits until all have said yes; it then
      stays among friends or in the team. _Någon annan_, or a child: hide the
      face or do not share. No face recognition.
    - **Children's pictures from workouts are not shared** in the first version
      (_chosen here_); the child and the guardians see them. A team that wants
      to show pictures has the club's own posts, with their consents.
19. **Reports.** Everything shared has "Anmäl". A picture is hidden at once;
    the person in it removes it for good. A leader can take a route out of
    their team. The rest goes to the operators (`ops.shared_content.review`,
    ADR 0078), since no club owns it. Both sides get the reason.

**The manifesto's four questions.** _Easier for the club, and it decides?_ The
club is not involved; a leader may suggest a route. _Everyone?_ A line, a
distance and a vibration are enough on a cheap phone. _As well protected?_ Only
with 14 and 15; the area is the riskiest step and comes last. _Cheap?_ See
below.

**Running cost.** No charge per use: no routing or map company. A strip of map
per saved route and up to 30 small pictures; how much is measured in the trial.
The cost that grows is people's: looking at reports once routes are shown to
the area.

**Alternatives.** *A routing service of our own* (Valhalla, OSRM): real turn
instructions and new routes on request, but a second large service that runs
all the time; taken up again if the trial fails and people miss it. *Another
company's navigation:* learns where people run. *Opening the route in another
app by GPX:* exists for one's own routes and is enough for whoever wants a
watch.
