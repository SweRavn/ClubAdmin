# Docker services

`compose.yml` defines the backing services; `compose.dev.yml` adds development
settings. Use the `pnpm dev:*` scripts (see [`docs/development.md`](../../docs/development.md));
they pass the project name (`laganda`) and the `.env`/`.env.local` files.

`compose.prod.yml` adds production settings and the app containers on top of
`compose.yml` (never together with `compose.dev.yml`); `scripts/install.sh`
and `scripts/deploy.sh` use it (see
[`docs/operations/production.md`](../../docs/operations/production.md) and
[Production](#production) below).

| Service | Image | Purpose | Dev port (127.0.0.1) |
|---|---|---|---|
| `postgres` | PostgreSQL 18 with pgBackRest (`infra/backup/Dockerfile`, built by `pnpm dev:services`) | Databases `laganda` (app) and `zitadel`; `pg_stat_statements` enabled; WAL archiving (kept only with `BACKUP_ENABLED=true`). Application roles are created in P0.4. | 5432 |
| `backup` | same image | Profile `backup` (`pnpm dev:services --backup`): scheduled backups, file replication, deletion-ledger export, restores (`infra/backup/README.md`). | — |
| `valkey` | Valkey 9 | Cache, rate limits, pub/sub. No persistence (ADR 0010). | 6379 |
| `zitadel` | Zitadel v4 | Identity provider (ADR 0005). First start creates the Laganda instance, an admin user, and a machine user whose token is written to `/zitadel/bootstrap/admin.pat` (volume `zitadel-bootstrap`) for `pnpm auth:configure`. Login pages (built-in login UI v1) under `/ui/login`. | via Caddy |
| `garage` | Garage v2 | S3-compatible object storage (ADR 0011). `pnpm dev` applies the single-node layout and creates the buckets and access key from `.env.local` through the admin API. | 3900 (S3), 3903 (admin) |
| `mailpit` | Mailpit | Catches all outgoing email (dev only). | 1025 (SMTP), 8025 (UI) |
| `caddy` | Caddy 2 | HTTPS with a local CA. `laganda.localhost` → web (3000; it proxies `/api` to the API as backend-for-frontend), `api.laganda.localhost` → API (4000) on the host; `auth.laganda.localhost` → Zitadel; `mail.laganda.localhost` → Mailpit. | 80, 443 |
| `object-lock` | Versity S3 Gateway | Profile `drill`, started only by `infra/backup/ci-drill.sh`: S3 storage with object lock, which Garage lacks. Inside the network also `https://locked.laganda.localhost` through Caddy. | 7070 |
| `clamav` | ClamAV | Virus scanning for uploads (Phase 2). Profile `full` only. | — |

## Notes

- **Image pinning:** every image is pinned by version and digest. Renovate
  opens update PRs.
- **Postgres init:** `postgres/init/01-databases.sh` runs only when the data
  volume is first created. Changing it requires `pnpm dev:clean`.
- **Zitadel secrets** (`ZITADEL_MASTERKEY`, database password) are fixed into
  the data on first start. Keep `.env.local` and the volumes together.
- **Garage** binds to IPv4 (`0.0.0.0`), because IPv6 is not available in every
  Docker setup.
- **Self-hosting:** `compose.yml` with `compose.prod.yml` (below). Backups:
  profile `backup` and the settings in `infra/backup/README.md`.
- **Caddy** also serves Garage's S3 API as `s3.laganda.localhost` inside the
  Docker network (network alias), because pgBackRest only speaks HTTPS.

## Production

`compose.prod.yml` (P3.16), with `scripts/install.sh` (first installation),
`scripts/deploy.sh` (updates), `scripts/smoke.sh` (checks) and
`scripts/test-mail.sh <address>` (does email get out?):

| Service | Production settings |
|---|---|
| `api`, `worker`, `web` | Images `${LAGANDA_IMAGE_PREFIX}-<target>:${LAGANDA_VERSION}` from the root `Dockerfile` (GHCR, signed in CI, or built on the machine). Settings from the installation's `.env` (`env_file`), without the secrets only the database, Zitadel, Garage and the backups need. Health checks: the API's `/health/ready`, the web app's `/login`, the worker's database connection. No published ports. |
| `updates` | Profile `updates` (`install.sh --updates`): the mobile app's update server (`apps/updates`). No `env_file`: only a database role and a storage key that read the published updates. |
| `tools` | Profile `tools`, never started by `up`: `docker compose … run --rm tools <command>` (`db:bootstrap`, `db:migrate`, `db:status`, `auth:configure`, `garage:setup`, `operator`, `seed`, `idp-sync`, `app-updates`, `ops:database-report`; `infra/docker/tools.sh`). |
| `caddy` | `caddy/Caddyfile.prod`: the `APP_DOMAIN`, `API_DOMAIN`, `AUTH_DOMAIN` and `S3_DOMAIN` hosts, and `UPDATES_DOMAIN` when set; certificates by `CADDY_TLS` (`caddy/tls/acme.caddy`: Let's Encrypt; `dns.caddy`: DNS-01 with a Caddy image that has the provider's module, `CADDY_IMAGE`; `internal.caddy`: Caddy's own CA for test installations). The only published ports: `CADDY_HTTP_PORT` and `CADDY_HTTPS_PORT` (default 80 and 443, the same inside and outside, on `CADDY_BIND_ADDRESS`). Network aliases give the hosts to the other containers. Requests wait up to 30 s for an app that restarts. |
| `zitadel` | Email through the SMTP server in `.env` (`SMTP_HOST_INTERNAL`, `SMTP_PORT_INTERNAL`, `SMTP_TLS`, `SMTP_USER`, `SMTP_PASSWORD`). |
| `garage` | `garage/garage.prod.toml`: metadata synced to disk and snapshotted every 6 hours; the admin API only on the Docker network. |
| `postgres`, `valkey`, `clamav`, `backup` | As in `compose.yml`, without published ports. Valkey's and ClamAV's images are built on the machine: the official ones with the distribution's fixes (`services-image/`). ClamAV shares a network with the worker only. It runs with `COMPOSE_PROFILES=full` (the worker requires a scanner in production), the sidecar with `backup`. |
| `otel-collector`, `prometheus`, `alertmanager`, `grafana` | Profile `observability` (`install.sh --observability`): metrics, alerts and a dashboard on the machine; Grafana, built like Valkey (`services-image/`), on `127.0.0.1:${GRAFANA_PORT}` only ([`observability/README.md`](observability/README.md)). |

A second API instance for tests: `compose.two-api.yml` with
`docker compose … up --scale api=2` (`scripts/two-instances.sh`). A stack
for load tests: `LOAD_TEST=true` with `DEV_AUTH` in `.env`, never with a
public domain ([`load/README.md`](../../load/README.md)).

Every service restarts unless stopped, has CPU and memory limits (sized for
the 4 vCPU / 8 GB reference machine; edit `compose.prod.yml` or add your own
override file for other sizes) and rotates its logs (Docker's `json-file`
driver, 5 × 10 MB). Mailpit is not part of production: email goes to the SMTP
server in `.env`.

