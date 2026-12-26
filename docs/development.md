# Development

How to run Laganda on your own machine. Everything runs locally; nothing is
sent to external services.

## Prerequisites

| Tool       | Notes                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Node.js    | Version 24, exact version in `.nvmrc`. Install with fnm or nvm (see the README); the system package is often too old.                                        |
| pnpm       | Via Corepack: `corepack enable` (version is pinned in `package.json`).                                                                                       |
| Docker     | Docker Desktop (macOS, Windows) or Docker Engine with the Compose v2 plugin (Linux). On Windows, work inside **WSL2** with Docker Desktop's WSL integration. |
| Free ports | 80, 443, 5432, 6379, 3900, 3903, 1025, 8025 on 127.0.0.1 (all configurable in `.env.local`).                                                                 |

`pnpm dev:doctor` checks all of this and tells you how to fix problems.

### Windows (WSL2)

- Clone the repository **inside WSL** (e.g. `~/Laganda`), not under
  `/mnt/c/...`: the Windows drive is slow from WSL and file watching does not
  work there. `pnpm dev:doctor` warns about this.
- Docker Desktop must have _Settings → Resources → WSL integration_ enabled for
  your distro; then `docker version` in WSL shows a server. Without it the doctor
  reports `spawnSync docker ENOENT`.
- `pnpm dev:trust-ca` exports the certificate and prints the PowerShell command
  that makes Windows browsers trust it; run that command in Windows.
- Windows browsers reach `https://laganda.localhost` because Docker Desktop
  publishes the ports on Windows as well.

## First run

```
corepack enable
pnpm install
pnpm dev:services      # first start downloads images (a few minutes)
pnpm dev:trust-ca      # once: trust the local HTTPS certificates (asks for your password)
pnpm dev:smoke         # optional: checks every service end to end
```

`pnpm dev:services` creates **`.env.local`** with random secrets for this
machine (git-ignored, never commit it). Apps and scripts read `.env` first and
then `.env.local`.

### After the rename to Laganda

The code's identifiers changed once (ADR 0071): databases, roles, volumes,
hostnames and `LAGANDA_*` variables. An environment from before starts over
(this deletes its local databases, files and emails); `pnpm dev` says so when
it finds an old `.env.local`:

```
docker compose --project-name clubadmin --profile full --profile backup down --volumes --remove-orphans
rm .env.local
pnpm install
pnpm dev
pnpm dev:trust-ca      # again, for the new hostnames; also --android / --ios
```

Uninstall the old development app from emulators and phones
(`adb uninstall org.clubadmin.app.dev`), and change `clubadmin.localhost`
names in a hosts file to `laganda.localhost`.

## Daily workflow

```
pnpm dev               # start services and all apps in watch mode
pnpm dev:down          # stop services, keep data
```

| What                                                              | Where                                                                                                                                             |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web app (its `/api` proxies to the API with the session's tokens) | https://laganda.localhost                                                                                                                       |
| API directly                                                      | https://api.laganda.localhost                                                                                                                   |
| Login (Zitadel)                                                   | https://auth.laganda.localhost (admin user and password in `.env.local`)                                                                        |
| Emails sent by the system                                         | http://127.0.0.1:8025 or https://mail.laganda.localhost                                                                                         |
| Fixture feeds of the demo's watches (P3.19)                       | https://feeds.laganda.localhost/svenska-volleybollforbundet.xml (files in `docs/demodata/feeds`; the API may fetch this host: `WATCH_FETCH_PRIVATE_HOSTS`) |
| PostgreSQL                                                        | `127.0.0.1:5432`, connection string `DATABASE_ADMIN_URL` in `.env.local`                                                                          |
| Valkey                                                            | `127.0.0.1:6379`                                                                                                                                  |
| Object storage (S3 API)                                           | `http://127.0.0.1:3900`, buckets `laganda-files`, `laganda-backups` and `laganda-files-replica` (these two with the separate backup key), `laganda-audit-stream` (its own key) |

When the web app is not running, https://laganda.localhost shows a
placeholder page served by Caddy.

## Logging in

- **As anyone (DEV_AUTH):** https://laganda.localhost/login shows a
  persona picker, grouped by club, with the demo personas (`pnpm dev` seeds them on its first
  start; `pnpm db:reset` starts over, see `seed-data.md`), each with what it
  tests, and everyone else who has a login. Tick "as if logged in with two-factor authentication" to test
  MFA-gated pages. `.env.local` has `DEV_AUTH=true`; it is refused outside
  development.
- **For real (Zitadel):** "Log in with email" or "Create an account" on the
  same page. Sign-up sends a verification code to Mailpit
  (http://127.0.0.1:8025). https://laganda.localhost/me shows who you are,
  `/me/sessions` where you are logged in.
- **As a demo persona, for real:** `pnpm dev:idp-sync` creates every demo
  persona with a login as a Zitadel user with a verified email and the
  password `demo-password-123` (e.g. `anna.lindqvist@example.test`), and
  links their accounts. Run it again after `pnpm db:reset`; it refuses to run
  outside development or against another issuer.
- **MFA-gated pages:** with DEV_AUTH, a "needs a second factor" message links
  to the login page with the two-factor box ticked; tick it and pick the same
  persona.
- `pnpm dev:services` runs `pnpm auth:configure`, which applies
  `infra/zitadel/` to Zitadel and writes the client IDs to `.env.local`. Run it
  again after changing `infra/zitadel/`. The Zitadel console is at
  https://auth.laganda.localhost/ui/console (admin in `.env.local`).

## End-to-end tests

With services, API and web app running (`pnpm dev`):

```
pnpm --filter @laganda/web exec playwright install chromium   # once
docker compose --project-name laganda cp zitadel:/zitadel/bootstrap/admin.pat .local/admin.pat
ZITADEL_PAT=$(cat .local/admin.pat) pnpm --filter @laganda/web test:e2e
```

The breached-password tests need a stand-in for Have I Been Pwned, which
they serve themselves: start the API and the tests with
`PASSWORD_BREACH_RANGE_URL=http://127.0.0.1:4011` (as CI does). Without it
they are skipped, and passwords you choose in development are checked
against the real service (`PASSWORD_BREACH_CHECK=off` in `.env.local` and
`pnpm auth:configure` turn that off). `pnpm dev:doctor` shows the state.

The suite runs against `next dev` with DEV_AUTH: login, protected identity,
language and time zones, cross-club access, "viewing as", navigation, axe
accessibility checks and the development CSP. The production build is
checked separately (as in CI, ADR 0027): stop `pnpm dev`'s web app, then

```
set -a; . ./.env.local; set +a
cd apps/web
NODE_ENV=production DEV_AUTH=false pnpm build
NODE_ENV=production DEV_AUTH=false pnpm start &       # behind Caddy on https://laganda.localhost
E2E_PRODUCTION=1 pnpm test:e2e                         # strict CSP, Trusted Types, headers
pnpm bundle:check https://laganda.localhost "$(node scripts/test-session.ts 0199a000-0000-7000-8000-000000000005)" / /groups/0199a000-0000-7000-8002-000000000007
CHROME_PATH=/path/to/chrome pnpm lighthouse            # LCP, TBT, CLS, script size, accessibility
```

The signed-in pages of the production build are reached with a short-lived
test session written to Valkey (`scripts/test-session.ts`); the API must run
with DEV_AUTH for its token to be accepted.

The tests sign up through the real Zitadel pages (reading the code from
Mailpit), enrol TOTP through Zitadel's API (hence the token), and log in with
DEV_AUTH. CI runs them in the services job.

## Help texts

The help on `/help` is written in Markdown, `packages/help/content/<locale>/<page>.md`
(P3.14). A page answers one question in at most a screen or two. sv is
written first; en and nb come in the same change, with the same sections.
`take-attendance.md` and `answer-activity.md` are the models for tone and form.

To add a page:

1. Write the three files. Front matter:

   | Field | Meaning |
   |---|---|
   | `id` | the file's name; the page's address is `/help/<locale>/<id>` |
   | `title`, `summary` | "Så tar du närvaro"; one sentence |
   | `guides` | the guides it is in and its place there: `leader 40, member 90` (`packages/help/src/guides.ts`); leave gaps between the numbers |
   | `permissions` | any one of them is enough, e.g. `activity.attendance.manage`; leave the field out when everyone can do it |
   | `screens` | the web pages it is about, written as in `src/app`: `/me/tasks` |
   | `keywords` | other words people search for (optional) |
   | `related` | pages worth reading next (optional) |
   | `updated` | the date of the last real change |

   In the text: headings `## Rubrik {#section}` (the same `section` in every
   language), `[text](help:page#section)` for links within the help,
   `> text` for a "Tänk på" note, `{product}` for the product's name, and
   lists, bold and `https:` links as usual. No HTML.
2. Quote the words on buttons and headings exactly as they stand in the
   catalogue, in the language's quotation marks: ”…”, “…”, «…». A test finds
   quoted words that no longer exist, so do not use these marks for anything else.
3. Point the topic to it. Every web page declares one,
   `<PageHeading helpTopic="attendance.take">`, or stands in
   `apps/web/src/help-exclusions.ts` with a reason. The topic is listed in
   `HELP_TOPICS` (`packages/help/src/topics.ts`) with its page and section, and
   the one or two sentences the "?" opens are the message `helpTopics.<topic>`
   in sv, en and nb. A field gets its own with `<HelpButton topic about>` beside
   its label.
4. `pnpm --filter @laganda/help test` and `pnpm --filter @laganda/help build`
   say what is wrong: missing languages, sections, permissions, links, quotes.
   `pnpm --filter @laganda/web exec vitest run src/help-topics.test.ts` checks
   the pages' topics.

`HELP_TOPICS_WAITING` has the topics of pages that were there before the help
and wait for their text, with the set (E1 to E6) they are written in. They
show no "?". Whoever writes the text moves the line to `HELP_TOPICS`. A new
page never goes there.

The web app builds the pages when it starts or is built (`next.config.ts`
writes `packages/help/dist/help.json`). While writing, run
`pnpm --filter @laganda/help dev` beside it (`pnpm dev` does): a saved file
shows after a reload. The help is public: write nothing about how abuse is
found, thresholds or operators' addresses.

`![Alt text](shot:<id>)` is a place for a picture. It is left out until there
is a screenshot with that ID (P3.14 part D).

## A new web page

Besides its help topic, a page says two things about itself, and a test fails
until it does:

- **In the function search:** an entry in `FUNCTIONS`
  (`apps/web/src/server/function-catalogue.ts`: address, permissions, feature)
  with `functionSearch.items.<key>` in sv, en and nb. The title says what one
  does ("Bjuda in medlemmar"), `words` what else people would write. A page
  about one thing that needs another ID goes to `NOT_FUNCTIONS` with the reason.
- **Whose menu it has:** a page whose address has an ID but neither
  `/clubs/:id` nor `/groups/:id` gets a line in `CLUB_OF_PAGE`
  (`apps/web/src/server/club-of-page.ts`) that finds its club, or in `CHOSEN`
  with the reason why it belongs to none. Never decide the menu's club in a page.

How one gets there and what its links and buttons look like: ADR 0055, rule 12
(tabs in `sections.ts`, `group-header.tsx` or `thing-header.tsx`; the looks in
`@laganda/ui/links`; lint rule `laganda/navigation-look`).

## API and worker

`pnpm dev` also starts the API (port 4000) and the worker in watch mode; they
recompile and restart when you save a file.

| What                                                                      | Where                                                                  |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| API through Caddy                                                         | https://api.laganda.localhost/api/v1/meta/version                    |
| A calendar feed (P1.11; Caddy sends `/cal/*` on the main host to the API) | https://laganda.localhost/cal/demo-anna-my-schedule.ics              |
| API directly                                                              | http://127.0.0.1:4000 (health: `/health/live`, `/health/ready`)        |
| OpenAPI document                                                          | https://api.laganda.localhost/api/v1/openapi.json (development only) |

### Notifications (P1.7)

The worker turns domain events into notices (ADR 0039). Locally
`.env.local` sets `PUSH_PROVIDER=fake` (pushes are recorded in
`notification_deliveries`, never sent) and `SMTP_URL` points at Mailpit
(https://mail.laganda.localhost). Emails about something within the next
daily email plus 24 hours, and immediate types, arrive at once; the rest
wait for the daily email at 17:00 in the recipient's time zone. To see a
daily email now, release the held deliveries in `pnpm db:psql`
(`UPDATE notification_deliveries SET send_after = now() WHERE status =
'held'`); the worker sends them within a minute. Mailpit shows the
`List-Unsubscribe` header and its one-click button. Real push to a phone
needs `PUSH_PROVIDER=expo`, a development build with an EAS project ID and
`NOTIFICATION_TOKEN_KEY`; the app registers its token after login.

### Files and virus scanning (P2.2)

Uploaded files (the file archive) go straight from the browser or app to
Garage through pre-signed links and stay invisible until the worker has
scanned them. Without `CLAMAV_HOST` (the default locally) the worker checks
the size and type and marks them clean without a virus scan. To scan for
real, start ClamAV with `pnpm dev:services --full` (it downloads its
signatures on the first start, which takes a few minutes), set
`CLAMAV_HOST=127.0.0.1` in `.env.local` and restart the worker; the
[EICAR test file](https://www.eicar.org/download-anti-malware-testfile/)
renamed to `.txt` is then refused. Each club may store 100 MB
(`DOCUMENTS_CLUB_LIMIT_MB`).

### Request budgets and query plans

`apps/api/src/request-budgets.integration.test.ts` measures what each request
of the app costs the database (statements and pages, ADR 0040);
`BUDGET_DEBUG=1` prints every statement with its pages and `BUDGET_EXPLAIN=1`
writes the plans to the PostgreSQL log (`docker logs laganda-postgres-1`).
`BUDGET_ONLY=/works` measures only the routes whose name has that text; measure
with nothing else running against the local services, which share Valkey.
To look at plans with the demo personas on volume, add load clubs on top of
the demo data: `pnpm db:seed --scenario load --size 200 --add` (about 1.5
minutes), then `CREATE EXTENSION IF NOT EXISTS pg_stat_statements` in
`pnpm db:psql` and run the API with `DATABASE_POOL_MAX=1` to measure a
request on a warm connection.

History and audit on volume (P1.9, ADR 0042) are not part of
`pnpm test:integration`: `pnpm db:reset --scenario load`, then
`pnpm db:seed --history-volume` (two years of history for Storklubben, a few
minutes) and `pnpm --filter @laganda/api test:volume`; the Nightly workflow
runs the same. History reads use their own small pool (`HISTORY_POOL_MAX`,
`HISTORY_STATEMENT_TIMEOUT_MS`) and may point at a replica with
`HISTORY_DATABASE_URL` (`.env.example`).

**Coverage.** `pnpm test:coverage` measures line and branch coverage of the
unit and integration tests, per package and in total (`--unit` without the
local services; `--package apps/api` for one). The Nightly workflow's job
"Test coverage" shows the table in its summary and keeps the reports as an
artifact. It is a measurement: there is no threshold, and the ordinary CI
does not run it. Each package counts its own files, also those no test loads;
the passes that measure time and request budgets are left out.

After changing an endpoint, run `pnpm api:client` and commit the regenerated
`packages/api-client` files (a test fails otherwise). `pnpm test:integration`
runs the tests that need the local services.

## Mobile app

The Expo app (`apps/mobile`, ADR 0028) talks to the same local services over
HTTPS (`https://api.laganda.localhost`, Zitadel at
`https://auth.laganda.localhost`). `pnpm dev` does not start Metro; run the
services and the API (`pnpm dev`), then:

```sh
pnpm --filter @laganda/mobile android   # build and run a development build on the emulator/device
pnpm --filter @laganda/mobile ios       # macOS: on the iOS simulator
pnpm --filter @laganda/mobile start     # Metro only, for an installed development build
```

You need the Android SDK (Android Studio) with an emulator image
(Google APIs, API 34+, x86_64 or arm64), JDK 17, and on macOS Xcode for iOS.
On WSL, build for Android from WSL with the SDK installed there, or run
Metro in WSL and the emulator on Windows (`adb` over TCP); iOS needs a Mac.

- **Variants:** `APP_VARIANT=development` (default; bundle ID
  `eu.laganda.app.dev`, scheme `laganda-dev://`, persona picker, trusts
  Caddy's local CA), `preview` and `production` (`APP_VARIANT=production
pnpm exec expo prebuild ...`). Release builds must set `APP_VARIANT`.
  `PRODUCT_NAME`, `APP_ID` and `APP_SCHEME` give an installation's own build
  its name and identifiers (ADR 0071).
  The build reads `AUTH_MOBILE_CLIENT_ID`, `AUTH_PROJECT_ID`,
  `AUTH_ISSUER` and `MOBILE_API_URL` from the environment (`set -a; .
./.env.local; set +a` before building), and `EXPO_UPDATES_URL` with
  `EXPO_UPDATES_CERTIFICATE` for updates over the air (never in a
  development build).
- **iOS simulator:** it shares this machine's network; `pnpm dev:trust-ca
--ios` adds Caddy's CA to the booted simulators. The names must resolve
  (see `pnpm dev:doctor`).
- **Android emulator:** start it, then `pnpm dev:trust-ca --android`: it
  puts Caddy's CA in the emulator's user store (for Chrome, which shows the
  Zitadel login) and forwards port 443 on the emulator to this machine
  (`adb reverse`, needs a Google APIs image where `adb root` works; run it
  again after the emulator restarts). The emulator must resolve
  `*.laganda.localhost` to its own loopback: on Linux with
  systemd-resolved this works out of the box; otherwise start the emulator
  with `-dns-server` pointing at a resolver that answers them (CI uses
  dnsmasq with `--address=/laganda.localhost/127.0.0.1`).
- **Windows (WSL2), step by step:** `android-emulator.md` (the emulator in
  Windows, `adb` through `packages/devtools/wsl/adb`, the names in the
  emulator's hosts file, building in WSL). It also covers installing the
  build CI keeps on every push (artifact `laganda-android-development`),
  which needs no Android build tools.
- **Rebuilding:** leave out `--clean` on `expo prebuild` unless native
  dependencies or `app.config.ts` changed; it deletes `android/` and with it
  everything Gradle has compiled.
- **Airplane mode in the emulator does not cut `adb reverse`:** the app
  believes it is offline, but a persona login still reaches the API. For a
  real loss of the connection, also `adb reverse --remove-all`
  (`android-emulator.md`, "Test").
- **Screens (P2.7g):** a tab bar with Hem (the schedule, "Skapa
  samåkning" under activities when one has car-pool defaults), Chatt (the
  unread count; "Ny chatt" on a group's page), Anslagstavla ("Nytt anslag"
  for those who may send) and Mer (clubs, groups, "Närvaro" for leaders,
  settings with Samåkning). A group's page lists the coming activities and,
  for leaders, "Ny aktivitet", "Närvaro", "Nytt anslag" and "Ny chatt"; an
  activity's page has Ändra, Ställ in and Återställ for those who manage it.
  Creating and changing need a connection; the form says so offline.
- **Logging in:** development builds show the persona picker (`DEV_AUTH`,
  tokens from `POST /api/v1/dev/tokens`); "Log in with email" uses Zitadel
  in the system browser.
- **Tests:** `pnpm --filter @laganda/mobile test` (Jest, also part of
  `pnpm test`); end-to-end flows with [Maestro](https://maestro.dev) in
  `apps/mobile/maestro/` (`maestro test -e APP_ID=eu.laganda.app.dev -e
APP_SCHEME=laganda-dev apps/mobile/maestro/03-language.yaml`; CI runs
  them all, see `apps/mobile/scripts/ci-android-e2e.sh`). P2.7g's flows: 09
  (attendance from "Närvaro", offline), 16 (a new match with one player not
  called up and a field error, cancelled and restored), 17 (Sara's
  announcement to F2017, seen by Anna), 18 (Mikael's car in one tap,
  changed and removed) and 19 (the chats tab and an unread count).
- **Checks:** `pnpm --filter @laganda/mobile bundle:check` (production
  bundle without development code, size budget), `pnpm licenses:check
--mobile`, and after changing dependencies `pnpm --filter
@laganda/mobile licenses:generate` (the About screen's licence list; the
  web's About page has its own: `pnpm --filter @laganda/web licenses:generate`
  after changing dependencies of the web, the API or the worker).

### App updates (P3.17)
`apps/updates` is not started by `pnpm dev`: development builds take no
updates. To try it, add `UPDATES_S3_ACCESS_KEY_ID` (`GK` and 24 hex digits)
and `UPDATES_S3_SECRET_ACCESS_KEY` (64 hex digits) to `.env.local`, run
`pnpm dev:services` (it makes the bucket), and start `apps/updates` with
`DATABASE_UPDATES_URL` for the role `laganda_updates`; Caddy serves it at
`https://updates.laganda.localhost`. `APP_UPDATES_DIRECT=true` makes
`scripts/publish-app-update.sh` use the database and storage in the
environment. `.github/workflows/app-updates-e2e.yml` does all of it with a
preview build, on the emulator (`E2E_LOCAL_CA=true` lets that build trust
the local CA, for `*.laganda.localhost` only).

## Database

`pnpm dev:services` creates the database roles and applies all migrations.
Connect with `DATABASE_URL` (the app role, subject to row-level security) or
`DATABASE_ADMIN_URL` (superuser) from `.env.local`. After pulling new
migrations, run `pnpm db:migrate` (or `pnpm dev:services` again).

`pnpm test:integration` clones a migrated template database per test file;
the template is rebuilt automatically when migrations change.
The audit stream's test runs last and alone (`test:integration:alone`): it
waits for transactions in the whole cluster.

### Looking at the database

Any PostgreSQL client works (DBeaver, pgAdmin, `psql`):

| Setting  | Value                                           |
| -------- | ----------------------------------------------- |
| Host     | `127.0.0.1`                                     |
| Port     | `POSTGRES_PORT` (5432)                          |
| Database | `laganda`                                     |
| User     | `postgres`                                      |
| Password | the one in `DATABASE_ADMIN_URL` in `.env.local` |

`psql "$DATABASE_ADMIN_URL"` (after `set -a; . ./.env.local; set +a`)
does the same from a terminal. Connect as `postgres`: the app role
`laganda_app` sees nothing without a club context (row-level security,
`app.club_id`), so an empty table there usually means "no club set", not
"no data". Sealed fields (personal identity numbers, sensitive answers) show
as ciphertext. The data lives in the Docker volume
`laganda_postgres-data`, not in a file in the repository; `pnpm dev:clean`
deletes it and `pnpm db:reset` reloads the demo.

PostgreSQL runs from the image in `infra/backup/` (PostgreSQL 18 with
pgBackRest); `pnpm dev:services` builds it the first time and whenever
`infra/backup/` changes (Alpine's package mirror must be reachable).

### Backups

Off by default. `pnpm dev:services --backup` sets `BACKUP_ENABLED=true` in
`.env.local` (set it to `false` to turn backups off again), archives WAL and
starts the backup sidecar, which takes a first full backup into Garage's
`laganda-backups` bucket. Then:

```sh
pnpm ops:backup diff          # a backup now
pnpm ops:verify-backup        # restore into a temporary container and check it
pnpm dev:logs backup
pnpm db:reset --scenario minimal && bash infra/backup/ci-drill.sh   # the CI drill
```

Settings, schedules and restores: `infra/backup/README.md` and
`infra/backup/runbooks/`.

With backups on, every WAL segment is archived into Garage, and the
integration tests and `pnpm db:reset` write a lot of WAL: the PostgreSQL
and Garage volumes then grow by gigabytes a day. Turn backups off when you
don't need them (`BACKUP_ENABLED=false` in `.env.local`, then
`pnpm dev:services`); `pnpm dev:clean` frees the space (it deletes the
local data).

## Commands

| Command                                 | Does                                                                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm dev`                              | Start services, then `turbo run dev` for all apps                                                                                    |
| `pnpm dev:services [--full] [--backup]` | Start services only; `--full` also starts ClamAV (slow first start); `--backup` turns on backups (kept in `.env.local`)              |
| `pnpm dev:down`                         | Stop services; data is kept                                                                                                          |
| `pnpm dev:logs [service]`               | Follow logs, e.g. `pnpm dev:logs zitadel`                                                                                            |
| `pnpm dev:clean [--yes]`                | Stop services and **delete all their data**                                                                                          |
| `pnpm dev:doctor`                       | Check tools, ports, names, certificates and service health                                                                           |
| `pnpm dev:trust-ca [--print]`           | Install Caddy's local CA in the OS trust store; `--ios` booted simulators, `--android` the running emulator (also forwards port 443) |
| `pnpm dev:smoke`                        | End-to-end check of every service (also run in CI)                                                                                   |
| `pnpm auth:configure [--print]`         | Apply `infra/zitadel/` to Zitadel (idempotent); `--print` shows the results instead of writing `.env.local`                          |

## Resetting

- Empty databases, files and emails: `pnpm dev:clean`, then `pnpm dev:services`.
- Fresh secrets too: `pnpm dev:clean`, delete `.env.local`, then `pnpm dev:services`.
  (Secrets are baked into the data volumes on first start, so always clean
  before deleting `.env.local`.)

## Troubleshooting

- **Certificate warnings in the browser:** run `pnpm dev:trust-ca`. On Linux,
  Chrome and Firefox use their own store: import `.local/caddy-root.crt` as a
  certificate authority in the browser's certificate manager (search its
  settings for "certificates"). Restart the browser.
  `SEC_ERROR_BAD_SIGNATURE` (Firefox) or `NET::ERR_CERT_INVALID` after the
  CA was created anew: the browser still holds the old "Caddy Local
  Authority" certificates. Delete them (in the system's trust store, and in
  the browser's own list of certificate authorities if it keeps one), trust
  the new one and restart the browser (README.md, "Troubleshooting on
  Windows").
- **`laganda.localhost` does not resolve:** most systems resolve `*.localhost`
  to 127.0.0.1 automatically. If not, `pnpm dev:doctor` prints the line to add
  to `/etc/hosts`.
- **Port already in use:** change the port in `.env.local` (e.g.
  `CADDY_HTTPS_PORT=8443`) and restart with `pnpm dev:down && pnpm dev:services`.
  With a non-standard HTTPS port, URLs include it (`https://laganda.localhost:8443`).
- **A service is unhealthy:** `pnpm dev:logs <service>`. Zitadel needs Postgres
  and takes up to a minute on first start.
- **A container does not start after Docker Desktop or WSL restarted**
  (`error mounting ... docker-desktop-bind-mounts ... no such file or directory`):
  Docker Desktop has lost the container's bind-mount source. `pnpm dev:services`
  recreates containers that did not start once by itself; by hand:
  `docker compose -p laganda rm -sf <service>`, then `pnpm dev:services`.
- **`unable to get local issuer certificate` while configuring Zitadel:** the
  certificate Caddy serves does not verify with its own local CA.
  `pnpm dev:services` recreates Caddy once; if that is not enough it prints the
  served chain. If the issuer is not "Caddy Local Authority", another program
  answers on the HTTPS port; otherwise start over with a new CA:
  `pnpm dev:down && docker volume rm laganda_caddy-data && pnpm dev:services && pnpm dev:trust-ca`.
- **Docker Hub rate limit (HTTP 429):** log in with `docker login` or wait and retry.

See also [`infra/docker/README.md`](../infra/docker/README.md) for details
about each service.

## Troubleshooting: the chat says "Ej ansluten"

The chat's real-time connection goes from the browser to
`wss://laganda.localhost/api/v1/realtime`, which Caddy forwards to the API.
The banner's "Teknisk orsak" names what happened:

- `websocket … 1006`: the connection never reached the API. Run
  `pnpm dev:smoke`; its "Realtime" line says why: the request went to the
  web app (Caddy runs an old Caddyfile: `pnpm dev:services` reloads it) or
  Caddy cannot reach the API (is it running? `API_UPSTREAM` in `.env.local`).
- `websocket … 4403`: the API refuses the page's origin: the address in the
  browser must be in `CORS_ORIGINS` in `.env.local` (restart the API).
- `websocket … 4401`: the ticket was not accepted (used or expired); the
  chat gets a new one by itself.
- `ticket …`: the ticket request failed (not logged in, rate limited).

## Troubleshooting: stuck on "Bekräfta e-postadressen"

You signed up through Zitadel, and every visit to the login now asks for
the code sent to your address ("Bekräfta e-postadressen"). The login pages
are Zitadel's login UI v2, the `zitadel-login` container under
https://auth.laganda.localhost/ui/v2/login (ADR 0005; our image with
Swedish texts, `infra/zitadel/login-image`).

- **The code is in Mailpit, not in your inbox.** In development every email
  (Zitadel's verification codes too) goes to Mailpit:
  http://127.0.0.1:8025 or https://mail.laganda.localhost. Open the newest
  message to your address, enter the code, and the account is active. The
  same address can be used again for testing: Zitadel accepts any address
  and never sends real mail here.
- **Start from the app, not from the login service.**
  https://auth.laganda.localhost is Zitadel itself (its root opens
  Zitadel's console, which reuses the remembered account). Go to
  https://laganda.localhost/login instead.
- **Leave the remembered account:** on https://laganda.localhost/login
  choose "Logga in med ett annat konto" (OIDC `prompt=select_account`),
  then "Lägg till ett konto till"; or delete the cookies of
  `auth.laganda.localhost` in the browser.
- **Test without Zitadel:** the persona picker on the same page (DEV_AUTH)
  logs in as any demo persona, and `pnpm dev:idp-sync` gives the personas
  real Zitadel logins with verified emails.

## Troubleshooting: `MaxRetriesPerRequestError` or `ECONNRESET` from Valkey

The web app cannot reach Valkey through `127.0.0.1:6379` although the
container may look healthy. After the computer slept or WSL2 changed
network, Docker's port forwarding to a long-running container can break:
connections are accepted and reset at once. `pnpm dev:doctor` checks the
port from the host ("valkey reachable on 127.0.0.1:6379"); the fix is
`docker restart laganda-valkey-1` (Valkey holds only sessions and caches:
you are logged out, nothing else is lost), or `pnpm dev:services`.
Since P1.14 the web app shows this as a page ("The service is not
responding right now", `/unavailable`, with these commands in development)
instead of an error overlay, and "Try again" returns to where you were.
