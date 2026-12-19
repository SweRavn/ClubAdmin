# 0070 — Production deployment, updates and load testing

**Status:** Accepted (2026-12-19, the maintainer's decisions of
2026-12-12); built in P3.16 parts A–D. Amends ADR 0013 (hosting) and
ADR 0040 (responsiveness: budgets now also checked under load).

**Context.** Until P3.16 ClubAdmin ran only as a development stack:
`pnpm dev:services` with Mailpit, Caddy's local CA and every app in watch
mode. Nobody could install it on a server, update it without losing data,
test it from a phone against their own server, or say how many people one
machine serves. The request budgets (ADR 0040) prove that a request's cost
does not grow with the data, but not what happens when many people use
the system at once.

The goal (`docs/prompts/P3.16-production-and-load.md`): one person installs
ClubAdmin on a fresh virtual machine with a domain in under an hour,
points a phone at it and logs in; updating is one command that keeps the
old version when anything fails; the same images run one machine or
several; load tests show where one machine breaks first.

**Decision.**

1. **Images.** One multi-stage `Dockerfile` with the targets `api`,
   `worker`, `web` and `tools` (database CLI, seed, Zitadel configuration,
   first operator), on Node from `.nvmrc`, non-root, production
   dependencies only, labelled with commit and version. CI builds them on
   `main` and on release tags, signs them with cosign (keyless) and attaches
   an SBOM whose npm packages go through the licence policy
   (`images.yml`). Installations pull them from GHCR by default or build
   them on the machine (`--build`), the maintainer's decision 1.
2. **Compose for production.** `infra/docker/compose.prod.yml` on top of
   `compose.yml`: health checks, resource limits, log rotation, restart
   policies, no published ports but Caddy's (Grafana on `127.0.0.1` only),
   automatic certificates for the `app`, `api`, `auth` and `s3` hosts, real
   SMTP.
3. **Install and update scripts.** `scripts/install.sh` (idempotent)
   checks the machine, writes `.env` with generated secrets, bootstraps and
   migrates the database in the `tools` image, configures Zitadel, creates
   the first operator and waits for readiness. `scripts/deploy.sh <tag>`
   (production deploys tags only; `main` explicitly on a test machine, the
   maintainer's decision 3) refuses local changes, takes a backup, migrates
   once with the new version's `tools` image, starts the new apps, waits
   for readiness and otherwise starts the previous images again. The
   database is never rolled back: migrations are forward-only and
   expand/contract, so the previous version runs on the new schema.
   Every run goes to `deployments.log`; required stops
   (`docs/releases/required-stops.txt`) cannot be skipped.
4. **Compatibility is a test.** CI (`production.yml`) installs the
   previous version, deploys the current commit with `deploy.sh`, runs the
   smoke test and starts the previous version's apps on the new schema. A
   migration that breaks the previous version fails CI.
5. **Several instances.** The API keeps no state another instance needs
   (rate limits, sessions, caches and pub/sub in Valkey). CI starts a
   second API container behind the production Caddy and checks chat
   fan-out, rate limits, app sessions and cache invalidation across both
   (`scripts/two-instances.sh`). Concurrency integration tests fire
   parallel requests at the same rows (the last place of an event, an
   offer accepted twice, two payments for one request, a role changed
   mid-request, attendance) and assert the invariants.
6. **The phone.** A build is made for one server:
   `apps/mobile/scripts/build-for-server.sh` reads the server's domains
   and Zitadel IDs from its `.env` (never its secrets) and builds a
   `preview` APK. iOS through Xcode or EAS, documented. Whether a store
   app chooses its server stays open (#12).
7. **Load tests measure the API, not Zitadel** (the maintainer's
   decision 2). A production stack in **load-test mode**
   (`LOAD_TEST=true`) accepts development tokens with
   `NODE_ENV=production`; it refuses to start on a hosted deployment and
   whenever a public URL is not private (`localhost`, `.test`,
   `.internal`, `.localhost`, private addresses), so it cannot be switched
   on for real members by mistake. Under it, and only under it, the IP
   rate limits count per simulated client (`x-load-client`), because k6
   sends every request from one address.
8. **k6 scenarios** (`load/`): Sunday evening, match day (attendance, a
   busy chat with WebSocket listeners), a sign-up rush (few places, a
   waiting list with offers, fake payments) and the treasurer's run
   (the 10,000-member register, exports, reports, SIE), all at once at
   fixed arrival rates. Each route's p95 is held to its budget in
   `docs/performance.md`; errors and checks fail the run; CPU per
   container and database connections are sampled. Nightly in CI against
   the production stack with `load --size 10` (relative numbers, budgets
   doubled); `pnpm load:run` on the reference machine (Hetzner, 4 vCPU /
   8 GB, the maintainer's decision 4) for the published numbers. k6
   (AGPL-3.0) runs as a Docker image and is never a dependency.
9. **Observability is optional and local first.** The apps export
   OpenTelemetry when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. The API
   records its own histogram per route template
   (`clubadmin.http.server.duration`), because the HTTP instrumentation
   knows no routes. `install.sh --observability` starts an OpenTelemetry
   Collector, Prometheus, Alertmanager and Grafana with alerts on
   readiness, p95 over budget, server errors, disks and backups older than
   a day, sent to a webhook. An external OTLP service works instead.

**Consequences.**

- One machine runs everything; growing means the same images on app
  nodes with shared PostgreSQL, Valkey and object storage
  (`docs/operations/production.md`). PostgreSQL is the first limit.
- A route's own rate limit counts per account for signed-in requests
  (#46, found by the load tests): people behind one address no longer
  share it.
- The load tests found the 10,000-member register's page over its budget
  under concurrent load (#47): it sorted the whole club by name for every
  page. The club's name orderings are now kept in `register_sort_keys`
  (migration 0083), so a page is an index range.
- A single API process is CPU-bound around 150 requests per second on
  shared cores (`docs/performance.md`); the second instance (decision 5)
  is the first step when one machine's API is saturated.
- Out of scope: Kubernetes, provider-specific infrastructure as code,
  zero-downtime PostgreSQL major upgrades (a maintenance window), store
  publishing.
