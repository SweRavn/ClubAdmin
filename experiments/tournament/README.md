# Turnering (experiment)

A small tournament app for a training session, in plain JavaScript that runs
in a browser. It is an experiment to try the idea before it becomes part of
ClubAdmin (a "Tournament" button for the people present at a session).

Two versions, the same tournament logic (`tournament.js`):

- `index.html` (`app.js`): one browser tab. Open it in a browser
  (double-click works; no server, no build, no dependencies). Everything
  lives in the page's memory: reloading the page starts over.
- `shared.html` (`shared.js`): one tournament for everyone who opens the
  page, published as a claude.ai artifact with its shared database (the
  `db` capability). The setup is one document (`t/state`), each result its
  own (`scores/<tournament>_<match>`), so several people report at once;
  the clock is shared (`t/clock`). Knockout rounds after the first are
  derived from results. Everyone needs a claude.ai account: signed-out
  visitors get no shared data, and viewers outside the organization only
  read. Opened as a file it runs in that tab only. Build the single file to
  publish with `node experiments/tournament/build-shared.mjs <out.html>`.

## What it does

1. **Players by ranking.** One per line, best first. A player's weight is
   their place from the bottom (the best of 16 weighs 16, the last 1).
2. **Even teams.** 4 per team by default (4-a-side volleyball); with players
   left over, some teams get one more. A snake draft followed by swapping
   players between teams while it evens out the teams' mean weight.
   "Blanda om" gives other teams that are just as even. Teams can be named.
3. **Group stage.** One or more groups (strongest teams spread out), every
   team meets every other once. Every slot fills as many courts as it can
   with matches in which no team plays twice (groups share the courts);
   teams with the most matches left play first, so nobody is left with a
   tail of matches on their own.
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
