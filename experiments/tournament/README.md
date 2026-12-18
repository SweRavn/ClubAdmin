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

## Standalone server (no accounts)

`server/` runs the shared page without claude.ai, for anyone with the link:
`server.mjs` is plain Node (no dependencies). It serves the page, keeps
each tournament as a few JSON documents in memory and in one file per
tournament, and sends every change to all open pages (server-sent events).
`server/online.js` gives `shared.js` the same small db API it uses in the
artifact, so the page code is shared.

- **Roles and links.** "Skapa ny turnering" on the start page makes a
  tournament and opens the leaders' page. Keys travel in the link's
  #fragment, so they never reach the server's or Caddy's logs, and the
  browser keeps them, so a reload keeps the role.
  - **Leaders** (`/t/<id>#key=<key>`) see and change everything, including
    the ranking list and who is in which team. Under "Turnering" they set
    the title, upload a logo (made at most 256 px and re-encoded in the
    browser) and choose whether teams may report their own results.
  - **Teams** (`/t/<id>#team=<team>.<key>`) see their own members, their
    own matches and the tables, report their own results (unless leaders
    turned that off) and rename their team. A team key is derived from the
    leaders' key (HMAC), so nothing more is stored and only leaders can make
    team links. The leaders' page has a QR code per team with its members
    (printable), an overview with only the big codes to show the children,
    and a live search: type a child's name and pick it to get that team's
    code at once.
  - **Watchers** (`/t/<id>`) see matches and tables.

  The server enforces this, not only the page: watchers never receive
  `t/private` (the ranking list and the teams' players) and a team receives
  only its own members from it (alphabetically, no ranks); a team may write
  only `names/<its id>` and, while reporting is on, results whose path and
  body name it as home or away; watchers write nothing.
- **Limits.** Documents only at `t/state`, `t/private`, `t/clock`,
  `t/logo` (a PNG, JPEG or WebP data URL of at most 200 000 characters),
  `names/<team>` and `scores/<tournament>~<match>~<home>~<away>`,
  256 KiB each, 2000 per tournament; new tournaments and writes are rate
  limited per address; a strict Content-Security-Policy.
- **Personal data.** Player names are stored, nothing else about anyone.
  The logs hold tournament IDs only. A tournament not changed for 30 days
  (`RETENTION_DAYS`) is deleted. The start page asks for first names or
  nicknames.

Run it locally: `node experiments/tournament/server/server.mjs` (port 8080,
data in `./data`), then open http://localhost:8080. Test:
`node --test experiments/tournament/server/server.test.mjs`.

### On a Hetzner server

1. A DNS A record (and AAAA) for the name, e.g. `turnering.example.se`, to
   the server's address.
2. On the server, with Docker:

   ```
   git clone https://github.com/SweRavn/ClubAdmin.git && cd ClubAdmin/experiments/tournament/server
   echo TOURNAMENT_DOMAIN=turnering.example.se > .env
   docker compose up -d --build
   ```

   Caddy gets the certificate by itself (ports 80 and 443 open in the
   firewall). Check with `curl https://turnering.example.se/healthz`.
3. Update: `git pull && docker compose up -d --build`. Data stays in the
   `tournament_data` volume (back it up with the server if it matters).

If ClubAdmin's Caddy already holds ports 80 and 443 on the same server, start
only the app (`docker compose up -d --build tournament`), connect it to that
Caddy's network (`docker network connect <network> tournament-tournament-1`)
and add a site block to that Caddyfile:

```
turnering.example.se {
	reverse_proxy tournament-tournament-1:8080 {
		flush_interval -1
	}
}
```
