# Load tests

k6 scenarios (P3.16, decision 8) against a stack seeded with the `load`
scenario (`docs/seed-data.md`). k6 (AGPL-3.0) is a tool run in Docker, never
a dependency.

| File | What |
|---|---|
| `run.js` | the scenarios, their rates, the thresholds and the summary |
| `scenarios.js` | what each simulated person does, and the setup (rush events, accounting) |
| `lib.js` | settings, development tokens, requests tagged by route and budget |
| `users.sql` | the IDs of the seeded people the tests act as (never names) |
| `run.sh` | `pnpm load:run`: exports the users, runs k6, samples CPU and database connections |

## Scenarios

All run at the same time, at fixed arrival rates (times `--rate`):

| Scenario | Who | Requests | Rate (×1) |
|---|---|---|---|
| Sunday evening | parents | `/me`, `/me/schedule`, `/me/events`, notifications, chats, an answer for their child | 20 per second |
| Match day: attendance | leaders | the latest session's attendance, read and recorded | 3 per second |
| Match day: chat | members | a team channel read and written; half in Storklubben's busy channel (250 members) | 5 per second |
| Match day: listeners | busy-channel members | one WebSocket each for the whole run (`--listeners`, default 100), counting what they hear | – |
| Sign-up rush | parents | 30 seconds in: rush events with 10 places at 150 kr and a waiting list with offers, opened to whole clubs; those with a place pay with the fake provider | 15 per second for 30 s |
| A match report is shared (P3.11) | visitors without a login, each a client of their own | one published post of a club; one in five opens the club's page after it. Does nothing where `FEATURE_PUBLIC_PAGES` is off | 500 a minute |
| Treasurer's run | Storklubben's registrar and treasurer | the 10,000-member register page by page, its facets, a cup's registrations as CSV, trial balance, income statement, SIE | one every 2 s |

Thresholds: each route's p95 under its budget from `docs/performance.md`
(times `--factor`), under 1 % failed requests and over 99 % passed checks.
The WebSocket listeners connect over the first ten seconds, as apps opening
over a while do.
After the run, no rush event may hold more confirmed places than it has.

## Logging in: LOAD_TEST

The tests measure the API, not Zitadel: they log in with development
tokens (`DEV_AUTH`), which a production stack accepts only with
`LOAD_TEST=true` (decided 2026-12-12). With it the apps run with
`NODE_ENV=production` but refuse to start if any of their public URLs
(`PUBLIC_WEB_URL`, `PUBLIC_API_URL`) is public: only `localhost`, `*.test`,
`*.internal`, `*.localhost` and private addresses are accepted. Never on a
machine with real members.

Under `LOAD_TEST` the IP rate limits count per `x-load-client` header (k6
sends one per simulated person) instead of per address: every request
comes from k6's one address, real families come from many. The per-account
limits are unchanged.

## Running

Locally, against the development services and an API in production mode:

```bash
pnpm dev:services
pnpm db:reset --scenario load --size 10
pnpm --filter @laganda/api build
cd apps/api && (set -a; . ../../.env.local; set +a
  NODE_ENV=production LOAD_TEST=true FEATURE_PUBLIC_PAGES=true PUBLIC_WEB_URL=https://laganda.localhost PUBLIC_API_URL=http://127.0.0.1:4000 \
  node --import ./dist/instrumentation.js ./dist/main.js) &
pnpm load:run --rate 0.25 --duration 1m
```

Against a production stack on the same machine (`scripts/install.sh`
with a `.test` domain and `--tls internal`; then in its `.env`
`LOAD_TEST=true`, `DEV_AUTH=true`, a random `DEV_AUTH_KEY`, the load
scenario seeded with
`tools <version> -e NODE_ENV=development -- seed --scenario load --size 10`
and the apps restarted), as the nightly job does:

```bash
pnpm load:run --target https://api.load.test --resolve 127.0.0.1 --ca .local/caddy-root.crt --env-file .env
```

Results: the table on standard output and in `load/.data/summary.md`, the
raw numbers in `summary.json`, the samples in `resources.tsv` and
`connections.tsv`. In GitHub Actions the table goes to the job summary.

**Where it runs.** Nightly in CI (`.github/workflows/nightly.yml`,
`load-test`): the production stack built from the commit, `load --size 10`,
a quarter of the rates for three minutes, budgets doubled (GitHub's runner
is not the reference machine; the numbers show regressions). The published
numbers come from a run on the reference machine (4 vCPU / 8 GB at
Hetzner), in `docs/performance.md`.
