# Production: installation, updates and scaling

How ClubAdmin runs in production: on one virtual machine first, updated
from git with its database migrated safely, tested from a real phone, and
grown to several machines when the load calls for it.

> **Status (2026-12-05).** The processes below are the target. The parts
> marked *(P3.16)* do not exist yet: the app images, `compose.prod.yml`,
> `scripts/install.sh`, `scripts/deploy.sh`,
> `apps/mobile/scripts/build-for-server.sh` and the load tests are built by
> [P3.16](../prompts/P3.16-production-and-load.md); the update server and
> publishing of app updates, marked *(P3.17)*, by
> [P3.17](../prompts/P3.17-app-updates.md). They close Phase 3. Until then
> the manual steps in each section work with what the repository has;
> update this document when they land.

## Contents
1. [What runs where](#what-runs-where)
2. [Installing on one machine](#installing-on-one-machine)
3. [Updating: fetch, back up, migrate, switch](#updating-fetch-back-up-migrate-switch)
4. [Testing from a real phone](#testing-from-a-real-phone)
5. [App updates: JavaScript or native](#app-updates-javascript-or-native)
6. [Monitoring and backups](#monitoring-and-backups)
7. [How ClubAdmin scales](#how-clubadmin-scales)
8. [Growing to several machines](#growing-to-several-machines)
9. [Load testing](#load-testing)

## What runs where

| Service | What it does | State |
|---|---|---|
| `caddy` | HTTPS for `app.`, `api.` and `auth.` hosts (certificates from Let's Encrypt), WebSocket upgrade for `/api/v1/realtime` | certificates |
| `web` | Next.js: members' and administrators' web app, proxies `/api` to the API | none |
| `api` | NestJS on Fastify: REST, WebSocket, authorization | none |
| `worker` | Graphile Worker: outbox, notifications, email, PDFs, cron tasks | none |
| `postgres` | PostgreSQL 18 with pgBackRest: databases `clubadmin` and `zitadel` | **all data** |
| `valkey` | Sessions, permission cache, rate limits, WebSocket fan-out (no persistence) | short-lived |
| `zitadel` | Identity provider: login, MFA, passkeys | in PostgreSQL |
| `garage` | S3 object storage: documents, pictures, exports | **files** |
| `backup` | Scheduled backups to another provider's bucket, deletion ledger | — |

`api`, `web` and `worker` keep no state of their own: everything they
share is in PostgreSQL, Valkey and the object storage. That is what lets
them run as several copies later (see [scaling](#how-clubadmin-scales)).

## Installing on one machine

### 1. The machine
- **Size**: 4 vCPU, 8 GB RAM, 80 GB SSD serves about 5,000 members
  (`docs/hosting-and-billing.md`); 2 vCPU / 4 GB is enough for a test
  installation. Ubuntu 24.04 LTS or Debian 12. An EU provider (GDPR,
  `docs/gdpr.md`).
- **Domain**: three DNS records pointing at the machine, for example
  `app.example.se`, `api.example.se` and `auth.example.se`. A phone trusts
  only publicly issued certificates, so the hosts must be real names.
- **Firewall**: open 22 (SSH, keys only), 80 and 443. PostgreSQL, Valkey,
  Garage and Zitadel are reached only on the Docker network.
- **Behind NAT** (a VM at home): forward 80 and 443, or let Caddy use the
  DNS-01 challenge with your DNS provider's API token (no inbound port 80
  needed).
- Install Docker Engine with the compose plugin, git, and Node 24 with
  Corepack (only needed until the `tools` image exists).

### 2. Configuration
```sh
sudo mkdir -p /opt/clubadmin && sudo chown "$USER" /opt/clubadmin
git clone https://github.com/SweRavn/ClubAdmin.git /opt/clubadmin
cd /opt/clubadmin
cp .env.example .env
```
Edit `.env` (every variable is described in `.env.example`):
- `NODE_ENV=production`, `DEV_AUTH=false`.
- Public URLs: `PUBLIC_WEB_URL=https://app.example.se`, the API's and
  Zitadel's hosts, `CORS_ORIGINS` if other origins call the API.
- **Generate every secret** (`openssl rand -base64 32` or the command given
  next to the variable): database passwords (`DB_OWNER_PASSWORD`, the app
  role's), `ENCRYPTION_MASTER_KEYS`, `BLIND_INDEX_KEY`,
  `CALENDAR_TOKEN_KEY`, `NOTIFICATION_TOKEN_KEY`, `ZITADEL_MASTERKEY`,
  Garage's keys, the backup encryption key. The API refuses to start
  without the required ones.
- SMTP for real email, ClamAV (`--full` profile) for scanning uploads.
- `BACKUP_ENABLED=true` with a bucket at **another provider** in another
  EU country (`infra/backup/README.md`).

**Copy `.env` off the machine** (a password manager). The encryption keys
and Zitadel's master key cannot be recovered: without them the encrypted
fields and the login data are lost, even with a backup.

### 3. First start
*(P3.16: `scripts/install.sh` does all of this.)*
```sh
# The backing services
docker compose --project-name clubadmin --env-file .env \
  -f infra/docker/compose.yml -f infra/docker/compose.prod.yml \
  up -d postgres valkey garage zitadel

# Roles and grants (idempotent), then the schema
pnpm install --frozen-lockfile
pnpm db:bootstrap
pnpm db:migrate
pnpm db:status            # nothing pending

# Zitadel: the project, the web and mobile apps, redirect URIs
pnpm auth:configure

# The apps and Caddy
docker compose ... up -d api worker web caddy backup
curl -fsS https://api.example.se/health/ready
```
Then create the first operator account in Zitadel and give it the
operator role (`docs/roles-and-permissions.md`).

**Test data.** `pnpm db:seed` loads the demo scenario (`docs/seed-data.md`).
With `DEV_AUTH=false` the persona picker is gone: create Zitadel users
with the personas' emails to log in as them. Never seed a machine that
holds real members.

## Updating: fetch, back up, migrate, switch

*(P3.16: `scripts/deploy.sh <tag>` runs these steps.)*

The order matters. The database is migrated **before** the new code runs,
**after** a backup, and the new version takes over only once it is ready.

1. **Fetch the version.** `git fetch --tags` and `git checkout <tag>`
   (production deploys tags; a test machine may follow `main`). Refuse to
   continue if the working tree has local changes.
2. **Build or pull the images** for the new version while the old one
   keeps serving.
3. **Back up.** `pnpm ops:backup diff`: a restore point just before the
   migration (`docs/operations/backup-restore.md`).
4. **Migrate.** `pnpm db:migrate` with the new version's migrations, once,
   as `clubadmin_owner`:
   - each file runs in its own transaction: a failing file is rolled back
     and the run stops; the files before it stay applied;
   - a changed, already applied file stops the run (checksums);
   - migrations are **forward only** and **expand/contract** (CLAUDE.md
     rule 13): a release only adds (tables, nullable columns, indexes
     built concurrently), and removals come in a later release once no
     running code uses them. So the **old version still runs on the new
     schema** while the new one starts.
5. **Switch.** Start the new `api`, `worker` and `web`, wait for
   `/health/ready` (200 only when PostgreSQL and Valkey answer and every
   migration of this version is applied unchanged), then stop the old
   ones. With one machine the switch is a restart of a few seconds, in
   which requests may fail (the apps retry; P3.16 makes Caddy wait for
   the new instance instead).
6. **If it fails.** Start the previous images again: they run on the new
   schema (step 4). The database is not rolled back. Only for a damaging
   migration: restore to the time before step 3,
   `pnpm ops:restore --time <ISO>` (it replays the deletion ledger, so
   erased people stay erased).
7. **Record** the version, time and result (`deployments.log`).

Manual equivalent today:
```sh
cd /opt/clubadmin
git diff --quiet || { echo "local changes"; exit 1; }
git fetch --tags && git checkout v0.9.0
pnpm install --frozen-lockfile
pnpm ops:backup diff
pnpm db:migrate && pnpm db:status
pnpm build
docker compose ... up -d --build api worker web
until curl -fsS https://api.example.se/health/ready; do sleep 2; done
```

Rules for those who write migrations (`docs/architecture.md`,
"Migrations"): never edit a merged migration; mark unavoidable unsafe
statements with `-- expand-contract: <reason>`; create indexes on large
tables `CONCURRENTLY` in their own migration; keep data backfills in
batches in the worker, not in a migration.

## Testing from a real phone

The app is built for **one server**: its URLs are compiled in.

**Android** *(P3.16: `apps/mobile/scripts/build-for-server.sh`)*, on a
machine with the Android SDK and JDK 17 (as in CI):
```sh
cd apps/mobile
export APP_VARIANT=preview \
  MOBILE_API_URL=https://api.example.se \
  MOBILE_WEB_URL=https://app.example.se \
  AUTH_ISSUER=https://auth.example.se \
  AUTH_MOBILE_CLIENT_ID=<from Zitadel> \
  AUTH_PROJECT_ID=<from Zitadel>
pnpm exec expo prebuild --platform android --no-install --clean
(cd android && ./gradlew assembleRelease)
adb install android/app/build/outputs/apk/release/app-release.apk
```
The `preview` variant has its own app ID, so it installs next to a
development build. Send the APK to testers, or use Firebase App
Distribution. `pnpm auth:configure` registers the mobile app's redirect
URI (`clubadmin-preview://…`) in Zitadel.

**iOS** needs a Mac with Xcode and an Apple Developer account
(`expo prebuild --platform ios`, then build and install from Xcode, or
TestFlight), or EAS Build.

**Updates without reinstalling**: see the next section.

Whether a store app can choose its server is open
([#12](https://github.com/SweRavn/ClubAdmin/issues/12)).

## App updates: JavaScript or native

The app has two layers. The **native layer** is the compiled app: React
Native itself, the Expo SDK and every library with native code
(`expo-notifications`, `expo-secure-store`, `expo-local-authentication`,
`expo-image-picker`, `expo-image-manipulator`, `expo-screen-capture`,
`react-native-mmkv`, `react-native-reanimated`, `react-native-screens`,
`react-native-svg`, `react-native-gesture-handler`, the date picker,
NetInfo, …), plus everything the app config compiles into it: the app ID,
name, icon, URL schemes, permissions and their texts, deep-link domains,
the update server's URL and signing certificate. The **JavaScript layer**
is the bundle that runs on top: every screen, the logic, the API client,
the texts and the images it imports.

An over-the-air update replaces only the JavaScript layer *(P3.17)*. The
app's runtime version is a fingerprint of the native layer
(`runtimeVersion: { policy: "fingerprint" }`), so an update reaches only
the builds whose native layer is exactly the one the update was made
for; a build with other native code never receives it and keeps working
with its own bundle.

**A JavaScript update is enough** when the change is only in TypeScript,
texts or bundled assets, using native modules the app already has:
- bug fixes in screens, queries, caching or validation;
- new or changed screens and flows built from existing components and
  modules (a new settings page, a new list, another form);
- texts and translations (`packages/i18n`), formatting, layout, colours,
  the compact density;
- using new API fields or endpoints (deploy the API first: ADR 0029, the
  API only grows);
- new images or fonts imported by the JavaScript;
- changes in shared packages (`@clubadmin/shared`, Zod schemas,
  `api-client`) bundled into the app.

**A native build (and for production a store release) is needed** when
the native layer changes:
- adding, removing or upgrading a library with native code, or a version
  of one bumped by `pnpm install` (the fingerprint shows it);
- upgrading Expo's SDK or React Native;
- new or changed permissions and their texts (camera, photos, location,
  Face ID, notifications), new entitlements (push, associated domains);
- the app ID, name, icon, splash screen, URL schemes, deep-link hosts;
- the config plugins in `apps/mobile/plugins/` or anything in
  `app.config.ts` outside `extra` that ends up in the native project
  (Android manifest, `Info.plist`, Gradle);
- the update server's URL or its signing certificate (they are compiled
  in), and the API URL of a build made for one server.

How to tell: `npx expo-updates fingerprint:generate --platform android` (or the publish
script, *(P3.17)*) computes the runtime version; if it differs from the
released build's, the change needs a new build. When a change needs both,
ship the native build first and let the JavaScript update follow for
those who have it; older builds keep their bundle until they update from
the store, and `GET /api/v1/meta/client` (`MOBILE_MIN_VERSION`) can ask
them to.

The stores allow this: Apple and Google permit JavaScript updates that fix
and improve the app without changing its main purpose; new features that
change what the app is still go through review.

Releasing an update *(P3.17)*: `scripts/publish-app-update.sh preview`
(signed with our key, served from our own update server), test on a
`preview` build, promote to `production`; `rollback` withdraws it. Apps
download in the background and use the update at their next start.

## Monitoring and backups
- **Readiness**: `GET /health/ready` (API) from an outside uptime monitor
  every minute; alert after two failures.
- **Backups**: the sidecar's schedule (`infra/backup/README.md`); run
  `pnpm ops:verify-backup` monthly; alert when the latest backup is older
  than a day.
- **Disk**: PostgreSQL's WAL and Garage grow with backups on; alert at
  80 %.
- **Traces and metrics**: the apps export OpenTelemetry (OTLP) when
  `OTEL_EXPORTER_OTLP_ENDPOINT` is set; send to a collector you run or an
  EU service. Watch p95 per route against `docs/performance.md`.
- **Database**: `pg_stat_statements` is on: the slowest statements show
  where to add an index before adding machines.
- **Logs**: JSON with IDs only (no personal data, CLAUDE.md rule 5);
  Docker's log rotation keeps them bounded.

## How ClubAdmin scales

What makes adding machines possible:
- **Stateless app processes.** `api`, `web` and `worker` keep nothing
  between requests; any copy can serve any request.
- **Shared state in Valkey**: browser sessions, the permission cache
  (invalidated by version keys), rate limits per IP, account and club,
  and WebSocket fan-out (a chat message published on one API instance
  reaches clients connected to another through Valkey pub/sub). No sticky
  sessions are needed.
- **Jobs that are safe to run in parallel.** Graphile Worker takes jobs
  with row locks (`SKIP LOCKED`), so several workers share the queue
  without running a job twice; cron tasks are scheduled once per
  installation.
- **Costs that do not grow with the data** (CLAUDE.md rule 7, ADR 0040):
  every request starts from the person, club or group and is held to a
  statement and page budget, so load follows the number of people using
  the system at once, not the size of the database.
- **History reads** can go to a replica (`HISTORY_DATABASE_URL`,
  ADR 0042).

What does not scale out by itself: **PostgreSQL** (one primary takes all
writes) and, to a lesser degree, Zitadel's logins (it uses PostgreSQL
too). They are the first limits.

### When to scale
Measure before adding machines:
- p95 of the busy routes (`/me/schedule`, an activity, answering, chat)
  above the budgets in `docs/performance.md` under normal load;
- CPU above about 70 % for long periods on the app or database machine;
- PostgreSQL near `max_connections`, or its disk I/O saturated;
- memory pressure (swap) on any machine;
- or availability: one machine is a single point of failure, so a
  service that must survive a machine failing needs two app nodes and a
  replicated database whatever the load.

First check `pg_stat_statements` for a missing index or a statement over
its budget: that is cheaper than a machine.

### In what order
1. **A bigger machine** (vertical): more vCPU and RAM, faster disk. Cheap
   and simple, and it goes far.
2. **The database on its own machine** (or managed PostgreSQL in the EU):
   the app no longer competes with PostgreSQL for CPU and memory. Add a
   **streaming replica** for failover and for history reads.
3. **Two or more app nodes** behind a load balancer (below).
4. **Workers on their own nodes** when background work (notifications to
   a large club, PDFs, exports, the books) competes with the API.
5. **Connection pooling** (PgBouncer in transaction mode) when many app
   processes open too many connections. ClubAdmin sets the tenant and the
   actor per transaction (`set_config(..., true)` inside
   `withTenant`/`withActor`), which works with transaction pooling; verify
   with the integration tests against the pooler before using it.
6. **Object storage**: Garage across three nodes, or an EU provider's S3.
7. **Kubernetes** only when the number of nodes makes Compose hard to run
   (`docs/architecture.md`).

## Growing to several machines

```
                 ┌──────────── load balancer (TLS) ────────────┐
                 │   app.example.se  api.example.se  auth.…     │
                 └───────┬───────────────┬───────────────┬──────┘
                    app node 1      app node 2       (auth node)
                 web api worker   web api worker      zitadel
                         │               │               │
          ┌──────────────┴───────┬───────┴───────────────┘
     PostgreSQL primary ──► replica      Valkey      S3 (Garage / provider)
```

- **Load balancer**: the provider's (TLS termination, health checks on
  `/health/ready`) or Caddy on its own small machine. WebSockets must be
  allowed (HTTP/1.1 upgrade, long idle timeouts).
- **App nodes**: the same images and `.env`, with `DATABASE_URL`,
  `VALKEY_URL` and the S3 settings pointing at the shared services. Same
  secrets on every node.
- **Data**: PostgreSQL primary with a streaming replica (managed or
  pgBackRest-based standby), Valkey on the data node (it holds only
  short-lived state; a restart logs browser users out and empties caches,
  nothing more), object storage shared.
- **Updates with several nodes**: migrate once (step 4 above, from one
  node), then replace the app nodes one at a time, each waiting for
  readiness before the next: no downtime, because the old version runs on
  the new schema.
- **Backups** stay on the data node (or the managed service), still to
  another provider.

## Load testing

The request budgets prove that a request's cost does not grow with the
data, but not how many people one machine serves at once. P3.16 adds
*(P3.16)*:
- **k6 scenarios** in `load/` against the `load` seed scenario: a Sunday
  evening (many parents open the app and answer), a match day (attendance
  and a busy chat over WebSocket), a sign-up rush (few places, many
  takers, payments), a treasurer's reports during all of it. Thresholds
  from `docs/performance.md` fail the run.
- **Nightly CI** on a small scale for regressions
  ([#10](https://github.com/SweRavn/ClubAdmin/issues/10)), and runs by
  hand against a production-sized test machine for the published numbers.
- **Two API instances** behind one Caddy in CI: chat fan-out, rate limits,
  sessions and cache invalidation across instances.
- **Concurrency tests**: parallel requests on the same rows (the last
  place of an event, an offer accepted twice, two payments for one
  request) asserting that nothing is overbooked or counted twice.

Run a load test only against a test installation: never against a machine
with real members.
