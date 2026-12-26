# Production: installation, updates and scaling

How Laganda runs in production: on one virtual machine first, updated
from git with its database migrated safely, tested from a real phone, and
grown to several machines when the load calls for it.

> **Status (2026-12-19).** Built (P3.16, ADR 0070): the images
> (`Dockerfile`), `infra/docker/compose.prod.yml`, `scripts/install.sh`,
> `scripts/deploy.sh`, `scripts/smoke.sh`, the CI workflows that build,
> sign and push the images (`images.yml`) and test an update from the
> previous version with two API instances (`production.yml`),
> `apps/mobile/scripts/build-for-server.sh`, the load tests (`load/`,
> nightly) and the optional observability profile. Still to come: the
> measured run on the reference machine (below); marked *(P3.17)*: the
> update server and publishing of app updates
> ([P3.17](../prompts/P3.17-app-updates.md)).

The order to do things in, as a checklist in Swedish:
[steg-for-steg.md](steg-for-steg.md).

## Contents
1. [What runs where](#what-runs-where)
2. [Installing on one machine](#installing-on-one-machine)
3. [Updating: fetch, back up, migrate, switch](#updating-fetch-back-up-migrate-switch)
4. [Automatic security updates](#automatic-security-updates)
5. [Testing from a real phone](#testing-from-a-real-phone)
6. [Testers in the app](#testers-in-the-app)
7. [App updates: JavaScript or native](#app-updates-javascript-or-native)
8. [Updating the mobile app](#updating-the-mobile-app)
9. [Securing the server](#securing-the-server)
10. [The operator console](#the-operator-console)
11. [Monitoring and backups](#monitoring-and-backups)
12. [How Laganda scales](#how-laganda-scales)
13. [Growing to several machines](#growing-to-several-machines)
14. [Load testing](#load-testing)

## What runs where

| Service | What it does | State |
|---|---|---|
| `caddy` | HTTPS for the `app.`, `api.`, `auth.` and `s3.` hosts (certificates from Let's Encrypt), WebSocket upgrade for `/api/v1/realtime` | certificates |
| `web` | Next.js: members' and administrators' web app, proxies `/api` to the API | none |
| `api` | NestJS on Fastify: REST, WebSocket, authorization | none |
| `worker` | Graphile Worker: outbox, notifications, email, PDFs, cron tasks | none |
| `postgres` | PostgreSQL 18 with pgBackRest: databases `laganda` and `zitadel` | **all data** |
| `valkey` | Sessions, permission cache, rate limits, WebSocket fan-out (no persistence) | short-lived |
| `zitadel` | Identity provider: login, MFA, passkeys | in PostgreSQL |
| `zitadel-login` | Zitadel's login pages (login UI v2, our image with Swedish texts; Caddy serves it at `https://auth.…/ui/v2/login`) | none |
| `garage` | S3 object storage: documents, pictures, exports | **files** |
| `backup` | Scheduled backups to another provider's bucket, deletion ledger | — |
| `clamav` | Virus scanning of uploads (the worker requires it in production); up to 3 GB of memory while it loads new signatures | signatures |
| `updates` | Updates of the mobile app, only when turned on ([below](#updating-the-mobile-app)) | none |
| `tools` | One-off commands: migrations, Zitadel configuration, first operator, demo seed (never running) | — |

**Images.** `api`, `worker`, `web`, `updates` and `tools` are targets of the root
`Dockerfile`: Node from `.nvmrc` on Debian slim, non-root (`node`), only
the production dependencies of each app's tree, labelled with the version
and commit (OCI labels; the API reports them at `/api/v1/meta/version`).
The workspace packages stay TypeScript source in the workspace layout
(Node does not strip types under `node_modules`, so `pnpm deploy` is not
used). CI (`.github/workflows/images.yml`) builds them on `main` and on
release tags, pushes them to GHCR as
`ghcr.io/sweravn/laganda-<target>:<vX.Y.Z | sha-<12 hex> | main>`, signs
them with cosign (keyless) and attaches an SBOM and provenance; the npm
packages in each SBOM go through the licence policy
(`packages/config/scripts/check-image-licenses.ts`; the Debian packages of
the base image are counted, not judged, and the npm, Corepack and Yarn that
the Node image bundles are removed from the runtime images). An installation pulls
them by default (and verifies the signature when `cosign` is installed) or
builds them itself (`--build`, no registry needed).

`api`, `web` and `worker` keep no state of their own: everything they
share is in PostgreSQL, Valkey and the object storage. That is what lets
them run as several copies later (see [scaling](#how-laganda-scales)).

## Installing on one machine

### 1. The machine
- **Size**: 4 vCPU, 8 GB RAM, 80 GB SSD serves about 5,000 members
  (`docs/hosting-and-billing.md`); 2 vCPU / 4 GB is enough for a test
  installation. Ubuntu 24.04 LTS or Debian 12/13. An EU provider (GDPR,
  `docs/gdpr.md`).
- **Domain**: four DNS records pointing at the machine, for example
  `app.example.se`, `api.example.se`, `auth.example.se` and `s3.example.se`
  (the last serves the pre-signed links browsers download files and
  profile pictures from), and `updates.example.se` if the mobile app is to be
  [updated from here](#updating-the-mobile-app). A phone trusts only publicly issued
  certificates, so the hosts must be real names.
  The web app can also be on the domain itself (`--app-domain example.se`).
  **More domains** that should lead to the web app (a `www.` name, other
  spellings) go in `REDIRECT_DOMAINS` in `.env`, comma-separated: Caddy
  gets a certificate for each and redirects permanently to the same path.
- **Firewall**: open 22 (SSH, keys only), 80 and 443. PostgreSQL, Valkey,
  Garage and Zitadel are reached only on the Docker network: only Caddy
  publishes ports.
- **Behind NAT** (a VM at home): forward 80 and 443, or use the DNS-01
  challenge (`CADDY_TLS=dns`): build a Caddy image with your DNS provider's
  module (`xcaddy build --with github.com/caddy-dns/<provider>`), set
  `CADDY_IMAGE`, `ACME_DNS_PROVIDER` and `ACME_DNS_API_TOKEN` in `.env`
  (no inbound port 80 needed). Such an image is yours to keep updated: the
  scripts build only our own Caddy image (`infra/docker/caddy-image`), and
  the daily scan does not see yours.
- Install Docker Engine with the compose plugin (2.24.4 or later), git and
  curl. Node is not needed on the machine: the `tools` image runs the
  database CLI and the configuration steps.

### 2. Install
```sh
sudo mkdir -p /opt/laganda && sudo chown "$USER" /opt/laganda
git clone https://github.com/SweRavn/Laganda.git /opt/laganda
cd /opt/laganda
git checkout v0.9.0          # the release to install
scripts/install.sh --domain example.se --email you@example.se \
  --smtp-url smtp://user:password@smtp.example.se:587
```
`scripts/install.sh` (idempotent: run it again to finish or repair an
installation):
1. checks the machine: Docker and compose, the ports, the DNS of the
   hosts, free disk;
2. writes `.env` from `.env.example` with generated secrets (database
   passwords, `ENCRYPTION_MASTER_KEYS`, `BLIND_INDEX_KEY`,
   `ZITADEL_MASTERKEY`, Garage's keys, the backup encryption key, the
   token keys) and the production settings (`NODE_ENV=production`,
   `DEV_AUTH=false`, the public URLs, the connections on the Docker
   network). An existing `.env` is kept: only missing values are added;
3. pulls the images of the checked-out version from GHCR (or builds them:
   `--build`);
4. starts PostgreSQL, Valkey and Garage; runs `db:bootstrap` and
   `db:migrate` and sets up Garage's key and bucket in the `tools` image;
5. starts Zitadel and Caddy, applies `infra/zitadel` (project, apps,
   policies; the client IDs, secrets and the login UI's token go into
   `.env`), starts the login UI (`zitadel-login`) and creates the
   first operator: a Zitadel user for `--email` with a one-time password
   (printed once, to change at the first login). The operator role in
   Laganda needs the person's account, which the API creates at the first
   login: **log in once, then run `scripts/install.sh` again**;
6. starts the apps and waits until `https://api.…/health/ready` answers;
7. records the installation in `deployments.log` and prints which settings
   to copy off the machine.

Options: `--tls acme|dns|internal`, `--http-port`/`--https-port`/`--bind`
(test installations next to others), `--project` (compose project name),
`--version`, `--build`, `--no-clamav`, `--demo`, `--test-server` (below). Every variable is
described in `.env.example`; edit `.env` and run `scripts/install.sh`
again (or `docker compose … up -d`) to apply a change.

**Copy `.env` off the machine** (a password manager). The encryption keys
and Zitadel's master key cannot be recovered: without them the encrypted
fields and the login data are lost, even with a backup.

**Backups**: set `BACKUP_ENABLED=true` with a bucket at **another
provider** in another EU country (`infra/backup/README.md`), add `backup`
to `COMPOSE_PROFILES` and run `scripts/install.sh` again. Create its three
buckets (backups, file replica, audit stream: `AUDIT_STREAM_S3_*`) with object
lock; `pnpm ops:object-lock` must exit with 0 before the installation takes
real members. Add the vault (`BACKUP_VAULT_*`, ADR 0074): a copy that cannot be
read from the server either.

**Email**: `--smtp-url` at the first installation is enough: it sets `SMTP_URL`
for the apps and `SMTP_HOST_INTERNAL`, `SMTP_PORT_INTERNAL`, `SMTP_USER`,
`SMTP_PASSWORD` and `SMTP_TLS` for Zitadel. `auth:configure` gives them to
Zitadel, with the sender, at every install and deployment, so a change in
`.env` reaches it too; do not change them in Zitadel's console.

Before the first email is sent, the sending domain (`MAIL_FROM_ADDRESS`)
needs three DNS records: **SPF** and **DKIM** as the email provider
describes them, and **DMARC** (`_dmarc.<domain>`, start with
`v=DMARC1; p=none; rua=mailto:<your address>`, then `p=quarantine` once
the reports show only your own mail). A subdomain such as
`mail.example.se` keeps the main domain's reputation apart: name it with
`--mail-from noreply@mail.example.se`, or the sender is `noreply@` and the
app's host. Wait until the provider shows the domain as verified: until then
it refuses every message, and a new domain's first emails can take a while.

**Try it**: `scripts/test-mail.sh you@example.se` connects, logs in and sends
one message with the settings the apps use, and says what went wrong. It
prints neither the login nor the address. The usual answers:

| It says | Meaning, and what to do |
|---|---|
| `Not sent: this is a test server …` | The address is not in `MAIL_ALLOWED_RECIPIENTS` (section 4). Add it and run `scripts/install.sh` again |
| `MAIL_FROM_ADDRESS … is still the placeholder` | The sender from `.env.example` is still there. Set an address in a domain that is verified at the email provider, and run `scripts/install.sh` again |
| `FAILED (timeout)` or `(refused)` | The machine cannot reach the mail server. First look at the outgoing rules of the firewall in front of the machine: with any such rule, everything not listed is stopped. Many hosts block outgoing email on ports 25 and 465, some also on 587: ask yours to open the port, or use another one the email provider offers (often 2525) |
| `FAILED (login …)` | The user or the password in `SMTP_URL`. Special characters are percent-encoded (`@` is `%40`), and many providers want an SMTP key instead of the account's password. Where keys have permissions of their own, the rule must name the key's owner and the project of the sending domain, or a correct key is refused too |
| `FAILED (sender_refused …)` | `MAIL_FROM_ADDRESS` is not in a domain that is verified at the email provider |
| `FAILED (recipient_refused …)` | The address is wrong, or the provider lets a new account send only to its own addresses |
| `FAILED (tls)` | `smtps://` goes with port 465, `smtp://` with 587 |
| `the mail server took the message`, but nothing comes | The spam folder, then the email provider's own log; SPF and DKIM are the usual reason |

It tries the apps' settings. Login emails (verification, password reset) are
Zitadel's, which has its own copy of them in its console.

**When emails fail**: the worker tries an invitation ten times over some hours
and a notice five times, then gives up. Every failure is a warning in the
worker's log, "email not sent", with the message's ID and a `reason` (the
words in the table), and `LagandaMailFailing` fires after three in an hour.
An email that is given up is "outbox event failed permanently" there; the
invitation still exists, and can be revoked and made again. A person who makes
an invitation is told on the page when the installation does not send to the
address at all (a test server, or no `SMTP_URL`), and gets the link to pass on.

**Your own name** (ADR 0071): `PRODUCT_NAME` in `.env` replaces "Laganda" in
the web, emails, notifications, calendars and the English login pages. The
Swedish and Norwegian login pages take it when the login image is built
(`infra/zitadel/README.md`), the app when it is built (below).

**Docker compose by hand**: the scripts call
```sh
docker compose --project-name laganda --env-file .env \
  -f infra/docker/compose.yml -f infra/docker/compose.prod.yml <command>
# one-off commands in the tools image (infra/docker/tools.sh):
docker compose ... run --rm tools db:status
```

**The hosted service** (ADR 0071) uses these names; nothing in the code
assumes them:

| Name | Setting |
|---|---|
| `laganda.eu` | the web app and the public club pages: `--app-domain`; also `MOBILE_WEB_URL`, which the app's universal and app links use |
| `api.laganda.eu`, `auth.laganda.eu`, `s3.laganda.eu` | `--api-domain`, `--auth-domain`, `--s3-domain` |
| `mail.laganda.eu` | `MAIL_FROM_ADDRESS` and Zitadel's sender, with SPF, DKIM and DMARC |
| `updates.laganda.eu` | app updates *(P3.17)* |
| `www.laganda.eu` and the other Laganda domains | `REDIRECT_DOMAINS` |

### 3. A test installation
Without public names (a VM, a laptop, CI), Caddy can issue certificates
from its own CA, and the installation can sit next to another one:
```sh
scripts/install.sh --domain test.example --email you@example.se \
  --tls internal --http-port 18080 --https-port 18443 --bind 127.0.0.1 \
  --project laganda-test --no-clamav --demo --build
```
The CA is copied to `.local/caddy-root.crt` (the apps trust it; browsers
need it imported, phones do not accept it). The hosts must resolve to the
machine where browsers run (hosts file); the containers reach them through
Caddy on the Docker network. Caddy listens on the same port inside and
outside, so URLs with a port work in both places. `--demo` loads the demo
scenario (`docs/seed-data.md`) and creates its personas as Zitadel users
with the password `demo-password-123` (`DEMO_INSTALL=true`). **Never use
`--demo` on a machine that holds real members.** `--no-clamav` leaves out
ClamAV (it downloads its signatures from the internet): uploads then fail
their scan.

`scripts/smoke.sh` checks an installation through its public hosts: the
web app, the API's readiness and running version, Zitadel's issuer, the
object storage's host and the containers' health.

### 4. The test server
A second machine with the same images and settings as production, for trying
releases, logins and the app before the members meet them (ADR 0075). It has
its own names under the same domain, its own `.env` with its own secrets, and
nothing from production: never its database, its files, its keys or its
backups' credentials.

| | Production | Test |
|---|---|---|
| Names | `laganda.eu`, `api.`, `auth.`, `s3.laganda.eu` | `test.laganda.eu`, `api.test.`, `auth.test.`, `s3.test.laganda.eu` |
| Size | 4 vCPU / 8 GB | 2 vCPU / 4 GB is enough (`--no-clamav`: uploads fail their scan) |
| Data | real members | the demo's clubs and made-up people |
| Version | release tags | `scripts/deploy.sh main`, or the tag that production gets next |
| App | from Google Play | the preview app (below) |

```sh
scripts/install.sh --app-domain test.laganda.eu --api-domain api.test.laganda.eu \
  --auth-domain auth.test.laganda.eu --s3-domain s3.test.laganda.eu \
  --email you+operator@example.se --smtp-url smtp://user:password@smtp.example.se:587 \
  --test-server \
  --test-login anna=you+anna@example.se \
  --test-login erik=you+erik@example.se \
  --test-login oskar=colleague@example.se
```
The demo's 40 people are there as data: registers, groups, chats and invoices
to look at. Only the personas you name can be logged in as, each with a real
address and a one-time password, printed once. Good ones to begin with:

| Persona | Role |
|---|---|
| `anna` | chair and club manager, parent |
| `erik` | head coach, assistant coach in another club |
| `sara` | treasurer |
| `oskar` | a young player with a login of their own |
| `mikael` | a parent and nothing more |

More later: `scripts/install.sh --test-login …` again with the whole list; a
login that exists keeps its password and second factor. Whoever else is to
test can also register as a new person, as in production. The one-time
password must be changed at the first login.

What differs from production, on purpose: every page says that it is a test
server, search engines are told to stay out (`X-Robots-Tag`), and the apps
send email to nobody but the testers and the operator
(`MAIL_ALLOWED_RECIPIENTS` in `.env`; add an address or `@domain`, then run
`scripts/install.sh` again). Whoever invites another address sees that no email
is sent, and gets the invitation's link to pass on by hand; it works only with
the invited address. Leave
`BILLING_ENABLED` off or use the payment provider's test keys. The demo has
invitation codes and calendar links that are in this repository: they open
made-up data only, which is why no real details belong here.

Give it backups of its own only to rehearse a restore, in other buckets than
production's.

How testers change the ordinary app to this server is under
[Testers in the app](#testers-in-the-app).

The second factor is tried with real authenticator apps here, see
[second-factor.md](second-factor.md). The account is called "Laganda test" in
the app (`SECOND_FACTOR_NAME`), so that it is not mixed up with production's.

## Updating: fetch, back up, migrate, switch

```sh
cd /opt/laganda
scripts/deploy.sh v0.9.1        # production: release tags only
scripts/deploy.sh main          # a test machine following main
```
`scripts/deploy.sh` runs these steps. The order matters: the database is
migrated **before** the new code runs, **after** a backup, and the new
version takes over only once it is ready.

1. **Fetch the version.** Refuses if the checkout has local changes.
   `git fetch --tags` and a detached checkout of the tag (production
   deploys tags; `main`, optionally `--commit <sha>`, only on a test
   machine). Refuses to skip a **required stop** (below), and to run while
   another install, deploy or refresh does (`.local/deploy.lock`). The images
   in use are kept as `<image>-previous`.
2. **Pull or build the images** of the new version while the old one
   keeps serving: present already, pulled from GHCR (signature verified
   with `cosign` when it is installed; `LAGANDA_VERIFY=true` requires it),
   or built on the machine (`--build`; also the fallback when the pull
   fails, unless `--pull`).
   The services' images that the new version names are fetched too, and
   those of PostgreSQL, Caddy, Valkey, ClamAV and Grafana are built again
   with the distributions' fixes of the week (`build_service_images` in
   `scripts/lib/common.sh`). A service keeps the image it had when nothing in
   it is new.
3. **Back up** (after one that is already running): a differential backup in the backup sidecar (what
   `pnpm ops:backup diff` runs): a restore point just before the migration
   (`docs/operations/backup-restore.md`). An installation without backups
   must pass `--no-backup` explicitly.
   Then the services whose image or settings changed start again. For
   PostgreSQL that means a few seconds without the service; a new Valkey (or
   a security fix in its image) logs people out of the web.
4. **Migrate**: `db:migrate` of the new version's `tools` image, once, as
   `laganda_owner`, then `db:status`:
   - each file runs in its own transaction: a failing file is rolled back
     and the run stops; the files before it stay applied;
   - a changed, already applied file stops the run (checksums);
   - migrations are **forward only** and **expand/contract** (CLAUDE.md
     rule 13): a release only adds (tables, nullable columns, indexes
     built concurrently), and removals come in a later release once no
     running code uses them. So the **old version still runs on the new
     schema** while the new one starts.
   A failed migration leaves the old version running and stops here.
   Then Caddy and Zitadel restart if their settings changed (logins wait
   a few seconds; people who are logged in notice nothing), and Zitadel's
   configuration (`infra/zitadel`) is applied.
5. **Switch.** Start the new `api`, `worker` and `web` and wait until
   their health checks pass (the API's is `/health/ready`: 200 only when
   PostgreSQL and Valkey answer and every migration of this version is
   applied unchanged), then check `/health/ready` through Caddy. With one
   machine the switch is a restart of a few seconds; Caddy holds requests
   for up to 30 seconds while an app restarts (`lb_try_duration`) instead
   of failing them.
6. **If it fails**, or is interrupted, the services and apps go back to the
   images they had (the apps run on the new schema, step 4), also when the
   version is the same, and the checkout returns to the previous version. The
   database is not rolled back. Only for a damaging migration: restore to
   the time before step 3, `pnpm ops:restore --time <ISO>` (it replays the
   deletion ledger, so erased people stay erased).
7. **Record**: `LAGANDA_VERSION` in `.env` names the running version,
   and `deployments.log` gets a line per run. Then `scripts/smoke.sh`: what
   it finds is a warning, not a reason to go back.

`deployments.log` (in the checkout, git-ignored) has one tab-separated
line per installation or deployment:
`time  action  from  to  commit  result  detail`, where action is
`install`, `deploy` or `refresh` and result `ok`, `failed` (nothing changed, or
neither version started) or `rolled_back` (the new version was not ready;
the previous one runs again on the migrated database).

**Required stops.** A release that a later one depends on (it migrates
data away from something the later release removes) is a required stop:
it is listed in `docs/releases/required-stops.txt`, one tag per line
(`v1.4.0  # why`), and its release notes say "Required stop". `deploy.sh`
reads the list from the version it deploys and refuses to jump over a
listed version: deploy that one first. Test machines on `main` are not
checked.

The old images stay on the machine for a fallback. Remove a version you will
not go back to by name (`docker image ls`, `docker image rm …`), not with
`docker image prune -a`: that also takes the `-previous` images and the tools
image of the version that runs.

## Automatic security updates
Between releases, `scripts/refresh.sh` gives the version that runs the
distributions' security fixes, and systemd runs it every week:

```sh
sudo scripts/auto-updates.sh on --ping-url https://…   # off, status, hold, release
```

It never changes the version, the checkout or the database's schema. It:

1. stops if another run has the lock, if updates are on hold, if there is
   less than 8 GB of free disk, or if `scripts/smoke.sh` already fails;
2. builds the images of PostgreSQL, Caddy, Valkey, ClamAV and Grafana again,
   and fetches the apps' images that CI rebuilds every Monday from the same
   release (`vX.Y.Z-YYYYMMDD`, by digest, with a valid signature). Nothing
   has started again so far;
3. replaces what has changed, one service at a time and PostgreSQL last (not
   during a backup), with a health check and the smoke test after each. A
   service that fails goes back to its old image, and the run stops.

Each replaced service is away for some seconds, and a new Valkey logs people
out of the web. That is why it happens early in the morning.

**The test server goes first**: Monday 08:20 UTC, and production Wednesday
04:50 UTC, with app images that are at least two days old. If something is
wrong on the test server, run `scripts/auto-updates.sh hold` in production.
Let the test server run the same release as production for this: `main` has
no rebuilt app images, and gets them with `scripts/deploy.sh main`.

**Know when it stops working.** `--ping-url` is the address of a check at an
outside service that expects a call every week and writes to you when it gets
none, or a failure (any service with healthchecks.io's protocol; one can also
be self-hosted, but not on this server). Set its period to a week and the
grace time to a day. It is told only that a run started and its exit status:

| Status | Meaning | Do |
|---|---|---|
| 0 | Up to date and healthy | Nothing |
| 1 | Healthy, but not everything could be updated | Read the message |
| 10 | A service failed and runs its old image again | Read its log; the next run tries again |
| 20 | Not healthy | Look at once: [incident.md](incident.md) |
| 75 | On hold, or another run had the lock | Nothing, or `release` |

The messages: `journalctl -u laganda-refresh`; a line per run in
`deployments.log`. It needs `cosign` ("Securing the server") and Docker's
`buildx` plugin.

**Still by hand**: new releases (they may migrate the database), and new
versions of PostgreSQL, Zitadel, Valkey, Caddy, Garage and Grafana, which come
with a release; and Docker itself.

**Compatibility in CI** (`.github/workflows/production.yml`): every pull
request and push to `main` installs the previous version (the newest
release tag before the change, or while there is none, the merge base or
parent commit) with `scripts/install.sh --demo`, deploys the commit with
`scripts/deploy.sh main --commit`, runs `scripts/smoke.sh`, and starts the
previous version's apps on the new schema (and `scripts/test-rollback.sh`
tries the weekly update and the way back with an image that does not start):
a migration that breaks the
previous version fails CI. While the previous version predates
`scripts/install.sh`, the job installs and deploys the commit itself and
skips the compatibility step.

Rules for those who write migrations (`docs/architecture.md`,
"Migrations"): never edit a merged migration; mark unavoidable unsafe
statements with `-- expand-contract: <reason>`; create indexes on large
tables `CONCURRENTLY` in their own migration; keep data backfills in
batches in the worker, not in a migration.

## Testing from a real phone

The app is built for **one server**: its URLs are compiled in.

**Android, without the Android SDK and without Google Play:** GitHub builds the
test server's app as a file.
1. Once: add the repository variables `TEST_DOMAIN` (the server's
   `APP_DOMAIN`), `TEST_MOBILE_CLIENT_ID` (`AUTH_MOBILE_CLIENT_ID`) and
   `TEST_PROJECT_ID` (`AUTH_PROJECT_ID`) under *Settings → Secrets and variables
   → Actions → Variables*. The other hosts are taken as `api.` and `auth.` in
   front of that domain. None of it is secret, but in a public repository
   everybody can read the build's log, and the app, for 14 days.
2. *Actions → **Android test app** → Run workflow*. When it is done, the file
   is under *Artifacts*: **laganda-test-apk**, a zip file.
3. Unzip it, send `laganda-test.apk` to the phone and open it there. Android
   asks for permission to install apps from that source the first time.

A newer build installs over the old one and keeps the login. The app is called
"Laganda Preview" and can stand beside the one from the store.

**Android, on your own machine:** one with the Android SDK and JDK 17 (as in CI) and
a copy of the server's `.env` (only its domains and Zitadel IDs are read,
never its secrets):
```sh
apps/mobile/scripts/build-for-server.sh --env /path/to/server/.env
# or: --domain example.se --client-id <AUTH_MOBILE_CLIENT_ID> --project-id <AUTH_PROJECT_ID>
adb install apps/mobile/build/laganda-api.example.se.apk
```
It checks that the server answers (readiness and Zitadel's discovery)
before building, refuses a server with Caddy's internal CA (phones do not
trust it), and builds for `arm64-v8a` (`--arch x86_64` for an emulator).
`--dry-run` prints the settings. The `preview` variant has its own app ID,
so it installs next to a development build. Send the APK to testers, or use Firebase App
Distribution. `pnpm auth:configure` registers the mobile app's redirect
URI (`laganda-preview://…`) in Zitadel. An app of your own in the stores
needs its own identifiers: set `PRODUCT_NAME`, `APP_ID` and `APP_SCHEME` in
the server's `.env`, run `scripts/install.sh` again (it registers the
scheme in Zitadel) and build with `--env`.

**Google Play**: [google-play.md](google-play.md).

**iOS** needs a Mac with Xcode and an Apple Developer account
(`expo prebuild --platform ios`, then build and install from Xcode, or
TestFlight), or EAS Build.

**Updates without reinstalling**: see the next two sections.

The app in the stores connects to the hosted service only
([#12](https://github.com/SweRavn/Laganda/issues/12)): an installation of
your own needs an app of its own, built as above.

## Testers in the app

Named adults can change the ordinary app between production and
[the test server](#4-the-test-server), to see that the app everyone has works
with the server's next version (S.4,
[ADR 0086](../adr/0086-app-against-the-test-server.md)). New versions of the app
itself are tested in Laganda Preview.

**Once:**
1. Build the production app with the test server's addresses: `--test-env` (the
   test server's `.env`) or `--test-domain`, `--test-client-id` and
   `--test-project-id` to `build-for-server.sh`. The store workflow takes them
   from the variables `TEST_DOMAIN`, `TEST_MOBILE_CLIENT_ID` and
   `TEST_PROJECT_ID`: all three, or the app has no test server. An app that is
   already out gets them with an update over the air: add `MOBILE_TEST_API_URL`,
   `MOBILE_TEST_AUTH_ISSUER`, `MOBILE_TEST_CLIENT_ID` and
   `MOBILE_TEST_PROJECT_ID` to `.local/app-updates/production.env` (or run
   `build-for-server.sh … --settings-only`) and publish.
2. In **production's** `.env`: `TEST_SERVER_SWITCH=true`, then
   `scripts/install.sh`. Never on the test server.

**A new tester:**
1. The person logs in once in production, is at least 18 and has a birth date
   there.
2. Give the right: `/ops/test-users` (capability `operators`, a second factor
   and a recent login), or on the server
   ```sh
   docker compose ... run --rm tools test-users add karin@example.se "Karin" "Tests the autumn's releases"
   docker compose ... run --rm tools test-users list
   ```
3. Make a login on the test server: `scripts/install.sh --test-login …` there
   with the whole list, or let the person register as somebody made up. The
   password must not be the one from production.
4. The person opens *Settings → Server → Test server* in the app.

**Taking it back:** *Take the right back* in `/ops/test-users`, or
`test-users end <id>`, and remove the login on the test server. At its next
start on the test server the app goes back and deletes everything from there;
one that is open does so within a day, one that gets no answer from production
after seven days.

**For everybody at once**, if the test server has been taken over: set
`TEST_SERVER_SWITCH=false` in production's `.env` and run `scripts/install.sh`.
Every app then gets "no" the next time it asks. Ask the testers to press
*Back*, and to change the password they used there if they used it elsewhere.

**Trying it by hand.** CI has one server, so this is done on a phone before the
first release with the change, and again when `apps/mobile/src/server.ts` or
the login has changed. The unit test `apps/mobile/src/test-server.test.tsx`
does the same with two pretend servers. On Android and, when there is one, on
an iPhone:

| | Do | It should |
|---|---|---|
| 1 | Update the store app, with a login in it | still be logged in; no "Server" in the settings without the right |
| 2 | Give the right, open the settings again | show "Server" |
| 3 | In flight mode: answer two activities and record a cost with a photo in a cash desk. Then coverage on, and change at once | ask, name what is not sent if it still waits, and start again with the orange band |
| 4 | Look at the login, a list, a chat with the keyboard up, a dialog, in both directions, light and dark | show the band everywhere, nothing hidden behind it and no empty strip under it |
| 5 | The largest text size, then TalkBack or VoiceOver | show all of "Test server" and "Back"; read "You are on the test server" and "Back to Laganda" |
| 6 | Log in as a test persona, answer an activity | show made-up data only; no question about notifications |
| 7 | Have somebody send you a chat message in production, tap the notice | start again in production and open it |
| 8 | On the test server, open a real invitation link from a message | ask, and open it in production only after "Go back and open" |
| 9 | "Back" | be logged in; what waited in step 3 is there once, with its photo |
| 10 | Change again, leave the phone over a night, press "Back" | be logged in on both |
| 11 | On the test server: take the right back, close the app and open it | go back by itself, logged in, without "Server"; `test.` nowhere under the app's files (a debug build: `adb shell run-as <app id> find . -name "test.*"`) |
| 12 | `MOBILE_MIN_VERSION=99.0.0` on the test server, change | show "update required" with the band, and "Back" works |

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

`react-native-webview` is in the native layer although no screen uses it yet:
the text editor (ADR 0088, P3.28 part D) will run in it, and with the native
code already in the first store build it can reach everyone as an update over
the air. Do not remove it as unused.

An over-the-air update replaces only the JavaScript layer. The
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
- changes in shared packages (`@laganda/shared`, Zod schemas,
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

How to tell: `scripts/publish-app-update.sh` works out the runtime version and
warns when no registered build has it: then the change needs a new build. When a change needs both,
ship the native build first and let the JavaScript update follow for
those who have it; older builds keep their bundle until they update from
the store, and `GET /api/v1/meta/client` (`MOBILE_MIN_VERSION`) can ask
them to.

The stores allow this: Apple and Google permit JavaScript updates that fix
and improve the app without changing its main purpose; new features that
change what the app is still go through review.

How an update is released: the next section.

## Updating the mobile app

Off until the operator turns it on: without a key and a certificate the app
is built without updates, and an installation runs no update server. When it
is on (P3.17, ADR 0028), the `updates` service answers the apps on
`https://updates.<domain>`: it reads the list of updates in PostgreSQL
(schema `updates`) and hands out the files from the bucket `app-updates`.
It cannot change either, and has no way in for publishing.

Every update is signed on the publisher's machine, and the app refuses one
that is not signed with the key it was built for. Whoever takes over the
update server can stop updates, not run code in the apps.

### Turning it on
1. **Server:** a DNS record for `updates.<domain>`, then
   ```sh
   scripts/install.sh --updates      # or --updates-domain <name>
   ```
2. **The key**, once, on your own computer:
   ```sh
   cd apps/mobile
   pnpm exec expo-updates codesigning:generate \
     --key-output-directory ~/app-updates/private \
     --certificate-output-directory ~/app-updates/public \
     --certificate-validity-duration-years 30 \
     --certificate-common-name "App updates"
   openssl pkcs8 -topk8 -v2 aes-256-cbc -in ~/app-updates/private/private-key.pem \
     -out ~/app-updates/signing-key.pem    # asks for a passphrase
   ```
   Keep `signing-key.pem` and its passphrase in the password manager and
   delete the `private` directory. The key never goes to the server or into
   the repository. If it is lost, apps already installed can get no more
   updates over the air. `public/certificate.pem` is not secret. Apps refuse
   updates once the certificate has expired, hence the long validity.
3. **Apps built for updates.** Add the certificate to the build command
   ([above](#testing-from-a-real-phone)), for each variant you use:
   ```sh
   apps/mobile/scripts/build-for-server.sh --env /path/to/.env --variant production \
     --bundle --updates-certificate ~/app-updates/public/certificate.pem
   ```
   It writes `.local/app-updates/<variant>.env`: what the app was built with,
   which publishing needs. Apps installed before this get no updates.
4. **When you give out a build**, register it from the same commit, for each
   platform. Publishing then warns when no installed app can take an update:
   ```sh
   scripts/publish-app-update.sh released production android
   ```

### Publishing
From a checkout without local changes, with `pnpm install` done:

```sh
export APP_UPDATES_SERVER=you@example.se:/opt/laganda    # not needed on the server itself
export APP_UPDATES_KEY_FILE=~/app-updates/signing-key.pem
read -rs APP_UPDATES_KEY_PASSPHRASE && export APP_UPDATES_KEY_PASSPHRASE

scripts/publish-app-update.sh preview "Fixes the attendance list"   # test it in a preview build
scripts/publish-app-update.sh promote production                    # the same files, to everyone
scripts/publish-app-update.sh list
scripts/publish-app-update.sh rollback production                   # take the latest back
```

- An app looks for an update when it starts, downloads it in the background
  and uses it at the next start. Settings → About shows the end of the ID of
  the update it runs.
- **`--critical`**: the app changes the next time it comes to the foreground,
  but only from one of the tabs, with nothing being typed and nothing waiting
  to be sent. Otherwise it waits. For serious faults only.
- **`--needs-server v1.4.0`**: for an update that uses something new in the
  API. It is held back until the server runs that version;
  `scripts/deploy.sh` then lists what waits, and you promote it.
- **Rollback** serves the update before again, or, if there is none, sends
  apps back to the bundle they were built with (`--embedded` does so
  directly). It needs the key: apps only accept a signed instruction. An app
  goes back to its own bundle at the next foreground, as with a critical
  update.
- `production` instead of `preview` publishes straight to everyone. For
  emergencies.
- `preview` prepares the update for production as well, if
  `.local/app-updates/production.env` exists. Promotion therefore needs no
  key.

### Not from GitHub
Updates are signed and published from the maintainer's own computer only
(decided 2026-12-24): with the key in GitHub, whoever controls the
repository's workflows could send code to every member's phone. So no
workflow publishes, and before you publish you look for yourself that CI and
**App updates (Maestro)** are green for the commit.

- The store build (`android-store.yml`) needs what is not secret, as
  **repository variables**: `APP_UPDATES_URL`
  (`https://updates.<domain>/manifest`) and `APP_UPDATES_CERTIFICATE` (the PEM
  text). Then updates fit the apps in the store. The test server's app takes its
  updates from the test server: `TEST_APP_UPDATES_URL`
  (`https://updates.<test domain>/manifest`). Publish to it with
  `APP_UPDATES_SERVER` naming the test server and the channel `preview`, and to
  the members' app with the production server and `production`.
- To let a computer publish without a full login on the server, give it an
  **SSH key** of its own that runs app update commands and nothing else. In
  `~/.ssh/authorized_keys` on the server:
  ```
  command="/opt/laganda/scripts/publish-app-update.sh --from-ssh",restrict ssh-ed25519 AAAA… app-updates
  ```

### Changing the key, and turning it off
The certificate is part of the native app, so a new key needs a new store
release: make a key as above, build with the new certificate, release and
register. The new build has a runtime version of its own, so the updates do
not mix. Installed apps keep needing the old key: to reach them, publish from
the old release's commit with the old key and settings (`--settings DIR`)
until most have moved. **If the key has leaked**, do this at once, take the
update server's DNS record away meanwhile, and raise `MOBILE_MIN_VERSION`.

To turn the server off: remove `UPDATES_DOMAIN` and, in `COMPOSE_PROFILES`,
`updates` from `.env`, remove the container (`docker compose … rm -sf
updates`) and run `scripts/install.sh` again. Apps go on with what they have.

The database backup holds the list, but the `app-updates` bucket is not
backed up: its files can be built again from git. After a restore, publish
the latest update again. Until then apps keep what they have.

## Securing the server
The operator's part of the NCSC's recommendations ([docs/ncsc.md](../ncsc.md)).

**Once, when the server is new:**

1. **Security updates by themselves**, with a restart at night when one is
   needed (Ubuntu and Debian):
   ```sh
   sudo apt update && sudo apt full-upgrade -y
   sudo apt install -y unattended-upgrades
   sudo tee /etc/apt/apt.conf.d/52laganda >/dev/null <<'EOF'
   APT::Periodic::Update-Package-Lists "1";
   APT::Periodic::Unattended-Upgrade "1";
   Unattended-Upgrade::Automatic-Reboot "true";
   Unattended-Upgrade::Automatic-Reboot-Time "04:30";
   EOF
   sudo unattended-upgrade --dry-run
   ```
   Docker comes from its own archive and is not included: update it with
   `apt upgrade` when you deploy.
2. **SSH with keys only.** Log in with your key in a second window before you
   close the first:
   ```sh
   printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' |
     sudo tee /etc/ssh/sshd_config.d/00-laganda.conf
   sudo sshd -t && sudo systemctl reload ssh
   ```
3. **The firewall at the provider**: only 22, 80 and 443 in; 22 only from the
   addresses you use, if they are fixed. A firewall on the server itself does
   not stop ports that Docker publishes; only Caddy publishes any.
4. **Signed images only**: install
   [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) and
   run `LAGANDA_VERIFY=true scripts/deploy.sh …`. Then turn on the
   [automatic security updates](#automatic-security-updates).
5. **The clock**: `timedatectl` says "System clock synchronized: yes".
6. **Your own accounts**: a second factor, best a security key or passkey, at
   the hosting provider, the domain registrar, the DNS, the email provider,
   GitHub and Google Play. Whoever has one of them has the server.
7. **Warnings**: register your addresses and domains with CERT-SE's free
   [ANTS](https://www.ncsc.se/sv/cybersakerhet/cert-se/ants/), and fill in
   [incident.md](incident.md).

**Every month:** deploy the latest release even if you need nothing in it (it
also brings new versions of the services), look at
`scripts/auto-updates.sh status` and the
**Image scan** workflow, and run `pnpm ops:verify-backup`.

**Every year:** practise an incident, remove accounts and keys nobody uses,
and read [docs/ncsc.md](../ncsc.md) again.

### Overload protection

There is no CDN at the start (decided 2026-12-24, issue 52): the application
limits requests by address, account and club, and the hosting provider filters
the largest attacks. Switch one on when an attack gets through, or before the
first large club joins. A CDN that ends TLS sees everything members send:
choose one in the EU and sign a data processing agreement first.

1. In the CDN, add the hosts `app.`, `api.`, `auth.` and `s3.` with this
   server as the origin over HTTPS. Turn caching off for all of them but
   `/_next/static/*`, and let WebSockets through on `app.` and `api.`. It must
   set `X-Forwarded-For` to the visitor's address.
2. Certificates: Caddy's need to reach it. With a CDN in front, use the
   DNS challenge (`--tls dns`) or the CDN's certificate for origins.
3. Set `CADDY_TRUSTED_PROXIES` in `.env` to the CDN's published address
   ranges, separated by spaces, and run `scripts/install.sh` again. Without it
   every visitor has the CDN's address and they share one rate limit.
4. Log in through the CDN and look up the address with the query in
   [incident.md](incident.md) (`LagandaManyFailedLogins`): it must be your
   own, not the CDN's.
5. Point the DNS at the CDN, with a short lifetime (300 s) the first days.
6. In the provider's firewall, let ports 80 and 443 in **only from the CDN's
   ranges**: an attacker who knows the server's own address goes around it
   otherwise. Best is a new address for the server, never published.

Back again: open the firewall, point the DNS at the server, empty
`CADDY_TRUSTED_PROXIES`.

## The operator console

`/ops` on the web app (P3.26, [ADR 0084](../adr/0084-operator-console.md)):
what waits for a decision, what is wrong and what runs. It opens for platform
operators logged in with a second factor and shows what their capabilities
allow. What each page is for is in its help (`/help`, "For you who run the
service"). It also works without billing, then without those pages.

| Capability | Opens |
|---|---|
| `support` | support cases, and with a club's access four pages of it |
| `clubs` | clubs, new clubs, club types, confirming an administrator's suspension, inviting a manager, more time, suspending and reopening, logging someone out |
| `billing` | plans, subscriptions, invoices (with `BILLING_ENABLED=true`) |
| `messages` | messages to the clubs |
| `maintenance` | jobs, backups, the database, plugins, automations, watched sources, suspicious networks |
| `operators` | who may do what, and what operators have done |

`scripts/install.sh` makes the first operator, with every capability. The
others are appointed in the console. A volunteer first signs the
confidentiality agreement and then gets `support` only; the database refuses
anything else. Give each person what they need, and keep two who hold
`operators`: the last one cannot be removed.

The numbers come from the worker: the state every five minutes
(`ops.system_status`), members, files and automations once a night
(`ops:console_numbers`). "The numbers are old" means that the worker has
stopped: `docker compose … logs worker`.

### Without the console

When the web app or the API is down, or nobody can log in, the same things are
done on the server. Backups, restores, updates and the database report have
their commands (`pnpm ops:*`, `scripts/deploy.sh`). The rest is SQL
(`docker compose … exec postgres psql -U postgres laganda`). Start every
change like this, so that it is recorded as yours and why:

```sql
-- Your person ID, by the address you log in with; the club's by its name.
SELECT person_id FROM accounts WHERE lower(email) = 'you@example.org';
SELECT id, name, access_state FROM clubs WHERE name ILIKE '%norrby%';
\set me '<your person ID>'
\set club '<the club ID>'
-- Why, for the operators only; and what the club's managers read in their log.
\set why 'The board wrote on 3 December'
\set told 'The board has asked for this'

BEGIN;
SELECT set_config('app.actor_kind', 'operator', true),
  set_config('app.person_id', :'me', true), set_config('app.club_id', :'club', true);
-- … one of the changes below …
INSERT INTO ops.operator_actions (operator_person_id, action, club_id, resource_type, resource_id, reason, explanation)
  VALUES (:'me', :'action', :'club', 'club', :'club', :'why', :'told');
INSERT INTO audit.events (actor_kind, actor_person_id, action, club_id, resource_type, resource_id, explanation)
  VALUES ('operator', :'me', :'action', :'club', 'club', :'club', :'told');
COMMIT;
```

**A message to the clubs.** There is no SQL for it: when the service is down it
could not be sent. The managers' addresses and phone numbers are in the vault
([incident.md](incident.md#telling-the-clubs)).

**Suspend or reopen a club** (`active`, `read_only` or `suspended`; `NULL` as
the source when it is `active`):

```sql
\set action club.access_state.changed
UPDATE clubs SET access_state = 'suspended', access_state_source = 'operator' WHERE id = :'club';
INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  VALUES ('club.entitlements.changed', :'club', jsonb_build_object('clubId', :'club'), uuidv7()::text);
```

**A manager for a club whose last one is gone.** The person logs in once first,
so that there is an account:

```sql
\set action club.manager.reassigned
INSERT INTO club_role_assignments (club_id, person_id, role)
  SELECT :'club', person_id, 'club_manager' FROM accounts
  WHERE lower(email) = 'new.manager@example.org';
```

It applies within ten minutes.

**More time to find a second manager:**

```sql
\set action club.administrators.grace_extended
UPDATE clubs SET administrators_grace_until = greatest(administrators_grace_until, now()) + interval '30 days',
  administrators_grace_extended_at = now()
WHERE id = :'club' AND administrators_grace_extended_at IS NULL;
```

**Support cases.** What they say is encrypted and is read in the console only.
See which wait, and answer the club by phone or email
([incident.md](incident.md#telling-the-clubs)):

```sql
SELECT s.id, s.club_id, c.name, s.status, s.status_since, o.label AS handled_by
FROM support_cases s JOIN clubs c ON c.id = s.club_id
LEFT JOIN platform_operators o ON o.person_id = s.handled_by_person_id
WHERE s.status <> 'closed' ORDER BY s.id;
```

Hand a case over (the access that the club gave does not follow), or close it.
Either ends the access at once:

```sql
\set case '<the case ID>'
\set action support.case.taken
UPDATE support_access_grants SET revoked_at = now() WHERE case_id = :'case' AND revoked_at IS NULL;
UPDATE support_cases SET handled_by_person_id = :'me' WHERE id = :'case' AND status <> 'closed';
```

```sql
\set action support.case.closed
UPDATE support_access_grants SET revoked_at = now() WHERE case_id = :'case' AND revoked_at IS NULL;
UPDATE support_cases SET status = 'closed', status_since = now(), closed_at = now() WHERE id = :'case' AND status <> 'closed';
```

**Take all support access back**, in every club, if an operator's login is in the
wrong hands (then end the operator, below):

```sql
UPDATE support_access_grants SET revoked_at = now() WHERE revoked_at IS NULL AND expires_at > now();
```

**Confirm an administrator's suspension** when the club has nobody else who can
(call the club first, on a number you already knew):

```sql
\set action administrator.suspended
SELECT id, reason, created_at, expires_at FROM administrator_suspensions
WHERE club_id = :'club' AND status = 'requested';
SELECT ended_roles, ended_group_roles FROM app.confirm_administrator_suspension('<the suspension ID>');
```

If the reason is `compromised`, also log the person out everywhere (below).

**Failed jobs**: run again, or drop with `graphile_worker.complete_jobs`:

```sql
SELECT id, task_identifier, attempts, updated_at FROM graphile_worker.jobs
WHERE attempts >= max_attempts ORDER BY task_identifier;
SELECT id FROM graphile_worker.reschedule_jobs(ARRAY[123, 124], run_at := now(), attempts := 0);
```

**Log someone out everywhere**: lock the user in Zitadel's console, which ends
the sessions, and unlock when the password is changed. Laganda's own pages
follow within the life of an access token.

**End an operator** at once. The last one who can appoint others is refused
also here; appoint another first:

```sql
UPDATE platform_operator_capabilities SET valid_to = now() WHERE person_id = '<person ID>' AND valid_to IS NULL;
UPDATE platform_operators SET valid_to = now() WHERE person_id = '<person ID>' AND valid_to IS NULL;
INSERT INTO outbox.events (type, payload, idempotency_key)
  VALUES ('platform.operator.changed', jsonb_build_object('personId', '<person ID>'), uuidv7()::text);
```

Without the event (or with the worker stopped) it takes up to ten minutes. To
appoint one, run `scripts/install.sh` again with `--email`.

**Pause an automation for everyone**:

```sql
UPDATE applets SET status = 'blocked' WHERE id = '<applet ID>';
UPDATE automation_installations SET enabled = false, paused_reason = 'applet_blocked'
WHERE enabled AND applet_version_id IN (SELECT id FROM applet_versions WHERE applet_id = '<applet ID>');
```

**New clubs, invitations and messages that failed** wait in the database until
the console is back: nothing is lost.

## Monitoring and backups
- **Readiness**: `GET /health/ready` (API) from an outside uptime monitor
  every minute; alert after two failures.
- **Backups**: the sidecar's schedule (`infra/backup/README.md`); run
  `pnpm ops:verify-backup` monthly; alert when the latest backup is older
  than a day.
- **Breached-password check**: new passwords are let through while Have I
  Been Pwned (`api.pwnedpasswords.com`) does not answer. When
  `LagandaPasswordCheckUnavailable` fires, the API's log line "password
  breach check unavailable" names the reason: `timeout`, `network` or
  `status` (their side, or a firewall in between), `signature` or
  `not_configured` (run `scripts/deploy.sh` or `auth:configure` again: the
  key in `.env` is not Zitadel's).
- **Erasures**: `LagandaErasureStuck` means that somebody's data has been
  erased here while their login remains in Zitadel, or that an erasure cannot
  run at all. The API's warning has the request's ID and a code:
  `idp_unavailable` (`ZITADEL_API_TOKEN` is missing) or `idp_failed`
  (Zitadel is down, or refuses the token): run `scripts/install.sh` again,
  which renews it; `erasure_unavailable`: `DATABASE_RETENTION_URL` is
  missing. Nothing else is needed: the next run, within ten minutes, goes on.
- **Email**: `LagandaMailFailing`: see "Email" above, and run
  `scripts/test-mail.sh`.
- **Payments without an answer** are the club's: whoever manages its payments
  gets a notice after 30 minutes and can settle the payment under
  *Payments* after looking in the club's Swish. If several clubs ask at once,
  check that the machine reaches the provider: its firewall may stop every
  call.
- **Disk**: PostgreSQL's WAL and Garage grow with backups on; alert at
  80 %.
- **Traces and metrics**: the apps export OpenTelemetry (OTLP) when
  `OTEL_EXPORTER_OTLP_ENDPOINT` is set; send to a collector you run or an
  EU service. Watch p95 per route against `docs/performance.md` (the API's
  histogram `laganda.http.server.duration`, by route template).
- **On the machine itself** (`install.sh --observability`,
  `infra/docker/observability/README.md`): an OpenTelemetry Collector,
  Prometheus, Alertmanager and Grafana (on `127.0.0.1`), with alerts on
  readiness, p95 over budget, server errors, disks and backups older than
  a day, sent to a webhook.
- **Vacuum**: `LagandaVacuumBehind` and `LagandaTransactionIdsAging`, see
  "Vacuum and memory" below.
- **Database**: `pg_stat_statements` is on, and the worker stores its
  figures every night: `LagandaStatementsSlower` and
  `LagandaStatementsReadMore`, see "The database's statistics" below.
- **Logs**: JSON with IDs only (no personal data, CLAUDE.md rule 5);
  Docker's log rotation keeps them bounded. Copy them off the machine, where
  an intruder cannot erase them: `infra/docker/observability/README.md`,
  "The logs outside the machine".

### Vacuum and memory
PostgreSQL cleans up old row versions and updates its statistics by itself
(autovacuum); there is nothing to schedule. `infra/docker/compose.yml` sets
it to start when 5 % of a table has changed (2 % for the statistics), where
PostgreSQL's defaults wait for 20 % and 10 %. The settings are for the whole
server, so they also cover new tables, the history's partitions and
Zitadel's database.

**Memory.** The settings are for the 2 GB the database container gets on a
machine with 8 GB. On a larger machine, or one of its own, raise them
together in `.env` and run `scripts/deploy.sh` (the database restarts):

| Variable | Default | Rule of thumb |
|---|---|---|
| `POSTGRES_MEMORY_LIMIT` | `2g` | what the machine can spare |
| `POSTGRES_SHARED_BUFFERS` | `512MB` | a quarter of the limit |
| `POSTGRES_EFFECTIVE_CACHE_SIZE` | `1400MB` | 70 % of the limit (an estimate for the planner, not reserved) |
| `POSTGRES_MAINTENANCE_WORK_MEM` | `128MB` | 1/16 of the limit; up to three vacuums use it at once |
| `POSTGRES_WORK_MEM` | `8MB` | per sort and connection: raise it last |

**When `LagandaVacuumBehind` fires**, dead rows in some table have been more
than twice autovacuum's limit for two hours. Usually a transaction was left
open, and the rows it could still see cannot be removed. As the superuser
(`docker compose … exec postgres psql -U postgres laganda`):

```sql
-- The tables with the most dead rows, and when they were last cleaned.
SELECT relid::regclass, n_dead_tup, n_live_tup, last_autovacuum
FROM pg_stat_user_tables ORDER BY n_dead_tup DESC LIMIT 5;
-- The oldest open transactions.
SELECT pid, datname, usename, state, xact_start FROM pg_stat_activity
WHERE xact_start IS NOT NULL ORDER BY xact_start LIMIT 5;
```

End a forgotten one with `SELECT pg_terminate_backend(<pid>)`; autovacuum
does the rest within minutes. With none, look at the disk's load.
`LagandaTransactionIdsAging` is the same fault left for much longer: act the
same day, because PostgreSQL refuses writes in the end. The first alert covers
Laganda's own database, the second every database on the server.

### The database's statistics
Every night at 00:09 UTC the worker stores what each statement, index and
table has cost during the day (`ops:database_statistics`; ADR 0084, decision
9). The figures are kept for 90 days in the schema `ops`, some megabytes a
month. The first night only notes where PostgreSQL's counters stand, so the
first figures come the night after.

Read them once a week, and when an alert fires:

```bash
docker compose ... run --rm tools ops:database-report    # from a checkout: pnpm ops:database-report
```

| Option | Default | |
|---|---|---|
| `--days` | 7 | the days for statements and tables |
| `--unused-since` | all that is kept | indexes without a single use since a date |
| `--top` | 10 | how many statements and tables |
| `--no-plans` | | without the plans |

It shows the dearest statements with their plans, indexes nobody has used, and
tables of 10,000 rows or more that were read from end to end. It changes
nothing: an index is only ever added or removed by a migration.

**When `LagandaStatementsSlower` or `LagandaStatementsReadMore` fires**, a
statement took three times as long, or read three times as many pages, per
call as its median of the four weeks before. Only statements with at least 100
calls that day count, and only if it was noticeable (10 seconds in all, or 20
pages per call). Such statements are first in the report, marked `!`.

1. **More pages** means that PostgreSQL reads the tables in another way, or
   that there is more to read. Look at the plan for a `Seq Scan` on a large
   table. Old statistics are the usual cause: run `ANALYZE <table>` as the
   superuser. If the plan is right, the data has outgrown it: open an issue
   with the report, for a new index or another query.
2. **Slower but the same pages** is seldom the statement's own fault: the
   machine was busy (a backup, the disk, memory), vacuum was behind, or it
   waited for a lock. Compare with the other alerts at that time.
3. **Both, right after an update** points to the update. Open an issue with
   the report.

The alert ends by itself the first day without such a statement, and after
four weeks at the new level.

**What is stored.** Numbers, the names of tables and indexes, and the text of
each `SELECT`, `INSERT`, `UPDATE`, `DELETE` and `MERGE` without its values.
PostgreSQL takes the values out, and the job removes any that it left, and all
comments; other statements are not stored. The report asks for plans with
`EXPLAIN (GENERIC_PLAN)`, which does not run the statement and knows no
values. So the report can be shared in an issue.

**Privileges.** PostgreSQL shows a role only its own statements. The job reads
as `laganda_app` and as `laganda_retention`, and neither has been given more
for this. Left out are therefore migrations, backups, what someone types as
the superuser, and Zitadel's statements. The report connects as the same two
roles, so a plan is the one the application gets.

## How Laganda scales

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

First run `ops:database-report` ("The database's statistics" above) for a
missing index or a statement over its budget: that is cheaper than a machine.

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
   processes open too many connections. Laganda sets the tenant and the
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
data, but not how many people one machine serves at once (ADR 0070):
- **k6 scenarios** in `load/` (`load/README.md`) against the `load` seed
  scenario: a Sunday evening (many parents open the app and answer), a
  match day (attendance, a busy chat with WebSocket listeners), a sign-up
  rush (few places, a waiting list, payments), a treasurer's reports
  during all of it. Each route's p95 is held to its budget in
  `docs/performance.md`; CPU per container and database connections are
  sampled.
- **Nightly CI** (`nightly.yml`, `load-test`): the production stack built
  from the commit, `load --size 10`, a quarter of the rates, budgets
  doubled; the table is in the job summary.
- **Two API instances** behind one Caddy in CI: chat fan-out, rate limits,
  sessions and cache invalidation across instances.
- **Concurrency tests**: parallel requests on the same rows (the last
  place of an event, an offer accepted twice, two payments for one
  request) asserting that nothing is overbooked or counted twice.

**A measured run** on a test machine of the reference size (4 vCPU / 8 GB),
with a domain under `.test` (or no
public DNS at all) so that load-test mode is allowed:

```sh
bash scripts/install.sh --domain load.test --email ops@load.test --tls internal --no-clamav
. scripts/lib/common.sh
env_set LOAD_TEST true; env_set DEV_AUTH true; env_set DEV_AUTH_KEY "$(openssl rand -hex 32)"
tools "$(env_get LAGANDA_VERSION)" -e NODE_ENV=development -- seed --scenario load --size 100
compose up --detach --wait api worker web
bash load/run.sh --target https://api.load.test --resolve 127.0.0.1 --ca .local/caddy-root.crt \
  --env-file .env --clubs 100 --rate 1 --duration 5m
```

Raise `--rate` until a threshold fails: the rate before it, the first
route over budget and the busiest container (`load/.data/summary.md`) go
into `docs/performance.md` with the machine's type. Run a load test only
against a test installation: never against a machine with real members
(load-test mode refuses public URLs for that reason).
