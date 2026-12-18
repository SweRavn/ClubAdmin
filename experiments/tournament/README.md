# Turnering (experiment)

A small tournament app for a training session, in plain JavaScript that runs
in a browser. It is an experiment to try the idea before it becomes part of
ClubAdmin (a "Tournament" button for the people present at a session).

Open `index.html` in a browser (double-click works; no server, no build, no
dependencies). Everything lives in the page's memory: reloading the page
starts over.

## What it does

1. **Players by ranking.** One per line, best first. A player's weight is
   their place from the bottom (the best of 16 weighs 16, the last 1).
2. **Even teams.** 4 per team by default (4-a-side volleyball); with players
   left over, some teams get one more. A snake draft followed by swapping
   players between teams while it evens out the teams' mean weight.
   "Blanda om" gives other teams that are just as even. Teams can be named.
3. **Group stage.** One or more groups (strongest teams spread out), every
   team meets every other once, as many matches at once as there are courts.
4. **After the group stage**, one of:
   - nothing (only the group stage, for few teams);
   - **A and B play-offs**: the better half by group position (then points,
     difference and points scored per match) to A, the rest to B; each plays
     every other once, so everyone in a play-off of the same size plays as
     many matches; the group results do not carry over;
   - **knockout and final**: 2, 4 or 8 teams, seeded across groups (1A v 2B),
     with an optional bronze match.
5. **Results and tables.** A match is 1 or 2 sets, each on time (a clock
   with a beep) or to a number of points; a set won gives 1 point, a level
   set ½. Ties
   on points are decided by difference, points scored and the match between
   them. A final order when everything is played.

## Tests

```
node --test experiments/tournament/tournament.test.mjs
```
