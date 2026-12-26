# 0093 — Association work, and what a group shows

**Status:** Accepted (2026-12-26), after the maintainer made a group for the
board and got the menus of a training group. Builds on ADR 0019 (groups),
ADR 0049 (boards are ordinary groups) and ADR 0073 (activity profiles).
Built in P3.35.

**Context.** A group has a *kind* (team, board, committee …) and a *profile*
that says what it does. The kind changed almost nothing, and a group that
chose no profile got the club's default, a sport. So a board had matches,
playing time and a training library. The profile's tools can be turned off,
but much of what suits a team was shown to every group: the waiting list,
sizes, shirt numbers, birth years, class and level. And "Allmänt" offered
playing time and results, and proposed trainings.

**Decision.**

1. **A new family, `association` (Föreningsarbete),** with three shipped
   profiles: board, committee and working group. They have their own words
   (Ledamot, Ledamöter), meetings as their first activity kind, no sports
   tools, and for a board and a committee a detail about a member: the
   assignment (chair, vice chair, secretary, treasurer, member, deputy). It is
   a profile field like others (ADR 0073 decision 9). It gives **no
   rights**: only roles do.

2. **The kind suggests the profile.** In order: what the group chose; what its
   kind suggests (board, committee, volunteers); the nearest group above that
   has one; the club's default; and last, `sport` for a team, a training group
   and an age group, `general` for the rest. A team, training group or age
   group never takes association work from above, and a suggestion is never
   stored: it is worked out when read, so existing boards are right at once.

3. **What a group shows is said by its profile, not by each page.** Next to
   the tools there is a closed list of *group functions*: waiting list,
   sizes, shirt numbers, birth years and class, level, adapted activities,
   recurring programmes and so on. Each says which families it suits. A club
   turns each on or off per profile, in the same place as the tools. Pages
   and the app ask what the group shows; none asks for a profile or a kind.

4. **Nothing disappears with something in it.** A function that has something
   in the group (people in the queue, a match with playing time) is shown
   whatever the profile says. Turning it off never deletes.

5. **It is about what is shown, never about access.** Permissions are the same
   as before and are checked as before. The API's endpoints answer as they
   did, so older apps go on working (ADR 0029).

6. **`general` is neutral.** Its words are those that suit anybody (Medlemmar,
   Ansvariga), an activity is proposed as a get-together, and it has no
   sports tools and none of the functions for teams.

7. **Every pairing is tested.** One table in the tests has every kind against
   every shipped profile and says which functions, words and first activity
   kind come out. A new kind, profile or function without a place in it fails.

**Consequences.**
- Clubs without a sport of their own, with teams, get the general sport
  profile for those teams instead of "Allmänt", and keep the match tools.
- A club that relied on a hidden function in "Allmänt" turns it on again
  under *Verksamheter*, or already has something in it and still sees it.
- ADR 0049 decision 3 stands: a board is an ordinary group, its members are
  added by hand and nothing follows from club roles.
