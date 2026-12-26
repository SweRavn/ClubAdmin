# 0087 — The guide for new clubs

**Status:** Accepted. Builds on ADR 0025 (authorization), 0055 (web forms),
0075 (test server), 0084 (operators) and the [manifesto](../../MANIFESTO.md).

**Context.** Creating a club asked for a name, an address, a country and a
type, and then showed an empty club page. What comes next (which sport, the
first groups, where the statutes go, who gets which role, inviting others) was
spread over a dozen pages that a new administrator does not know exist.

**Decision.**

1. **Eight steps with addresses of their own**, `/clubs/<id>/setup/<step>`:
   country and language, activity, year and season, sections and groups,
   governing documents and roles, tools, inviting others, help and settings.
   Every step can be skipped and opened in any order.
2. **No settings of its own.** A step shows the one or two choices that matter
   at the start with the forms, endpoints and permissions of the page where
   they live, and links to the rest. They save at once. Whoever lacks a
   permission sees which one it takes and where a role is given; the guide
   gives nobody more than they have. A new founder is not given the right to
   write governing documents: that is the club's own decision.
3. **One progress per club, not per person** (`club_setups`: the steps done and
   whether the guide is open, finished or dismissed). The administrators set
   the club up together, and the invited one goes on where the founder
   stopped. The row names no person; the record history says who changed it.
4. **Its own permission, `club.setup.manage`, derived from
   `club.settings.update`,** without a second factor. Ticking a step or hiding
   the guide changes nothing in the club; the settings themselves keep asking
   for the second factor. Being derived, no role needs changing.
5. **Only clubs created from now on are asked.** The club page shows the guide
   while it is open. Clubs without a row, and seeded ones, are never nagged,
   but can open the guide under Administration.
6. **Operators get nothing extra** (ADR 0084). An operator who creates a club
   for others is its first manager until others have accepted; afterwards they
   see it only as long as they are in it.
7. **It recommends and explains.** The texts say what clubs usually do and what
   cannot be changed later (the country and the web address), never how a club
   must be run.

**Alternatives.** A checklist ticked by what exists in the club (a group, a
season): it nags clubs that do not want one, and costs a query per step on the
club page. Progress per person: the second administrator would begin again. A
wizard that saves at the end: loses everything when interrupted.

**Consequences.** A new page that matters to a new club can be linked from a
step; a new step is a name in `CLUB_SETUP_STEPS` with texts in every language
and a line in the help page. Steps no longer known are ignored when read.
