# Architecture

Decisions behind this document are recorded in [`adr/`](adr/). This document is
the current picture. When it changes, update it in the same PR as the ADR.

## Overview

```mermaid
flowchart LR
  subgraph Clients
    W[Web app<br/>Next.js]
    M[Mobile app<br/>Expo iOS/Android]
  end
  CDN[CDN / edge cache<br/>static assets, images]
  RP[Reverse proxy<br/>Caddy, TLS 1.3]
  subgraph App["Application (stateless, horizontally scalable)"]
    API[API<br/>NestJS + Fastify<br/>REST + WebSocket]
    WK[Worker<br/>Graphile Worker]
  end
  IDP[Identity provider<br/>Zitadel, OIDC]
  PG[(PostgreSQL<br/>+ RLS)]
  KV[(Valkey<br/>cache, pub/sub, rate limits)]
  S3[(Object storage<br/>S3 API)]
  EXT[External services<br/>email, push, payments,<br/>video, eID, accounting]
  BK[(Off-site encrypted backups<br/>pgBackRest + object copies)]

  W --> CDN --> RP
  M --> RP
  RP --> W
  RP --> API
  RP --> IDP
  API --> PG
  API --> KV
  API --> S3
  WK --> PG
  WK --> S3
  WK --> EXT
  IDP --> PG
  PG -. WAL archive .-> BK
  S3 -. replication .-> BK
```

## Components

| Component | Technology | Responsibility |
|---|---|---|
| Web | Next.js (App Router, React Server Components), TanStack Query | Member and admin UI, public club pages, backend-for-frontend (holds the session cookie) |
| Mobile | Expo (React Native), Expo Router, TanStack Query with persisted cache | Member/leader app, push, offline read access |
| API | NestJS on Fastify, Zod, Drizzle | REST API (`/api/v1`), WebSocket gateway, authorization, business logic |
| Worker | Graphile Worker (jobs stored in Postgres) | Email, push, reminders, exports, report generation, image processing, scheduled jobs |
| App updates (optional) | `apps/updates`: Fastify, Expo Updates protocol | Signed updates of the mobile app's JavaScript (ADR 0028) |
| Identity | Zitadel (OIDC) | Login, passkeys, MFA, social login, later eID (BankID/Freja) via OIDC broker |
| Database | PostgreSQL 18+ (built-in `uuidv7()`), Drizzle ORM | System of record, RLS-based tenant isolation, full-text search |
| Cache / realtime | Valkey (BSD-3 Redis fork) | Permission cache, rate limiting, WebSocket fan-out between API instances |
| Object storage | Any S3-compatible service (hosted: provider's object storage; self-host: Garage or SeaweedFS) | Documents, images, attachments, exports |
| Reverse proxy | Caddy | TLS, HTTP/2 and HTTP/3, compression, security headers |
| Observability | OpenTelemetry → Prometheus/Loki/Tempo/Grafana; GlitchTip or Sentry for errors | Metrics, logs (without personal data), traces, alerts |

## Modular monolith

The API is **one deployable** split into modules with strict boundaries. Each
module owns its tables, exposes a service interface and publishes domain events
(in-process, persisted through an outbox table so the worker can react reliably).

Built so far (P0.5, `apps/api/src/modules/`, no HTTP endpoints yet; wired in
`src/domain.module.ts`):

| Module | Owns | Notes |
|---|---|---|
| `people` | `people` | Create (no email), update, global protected identity (self or full guardian), encrypted personal identity number |
| `person-merge` | `people_merges` | Merge duplicates with 30-day undo; moves the references each module declares in its `*.references.ts` |
| `anti-abuse` | `suspicious_networks` | Challenges on suspicious sign-up and joining requests (asked by the AuthGuard), clubs per email domain and day, the operators' address ranges (S.1, ADR 0018) |
| `accounts` | `accounts` | Account for a verified email, change email, "give own login" (from `own_account_min_age`) |
| `clubs` | `clubs` | Settings, `join_policy` |
| `onboarding` | `club_creation_requests` | Profile completion, club creation per `CLUB_CREATION` (creator becomes active member #1 and club manager; or a request operators decide), club managers: appoint, remove, hand over, chair claim, operator reassignment (P1.1) |
| `joining` | `join_requests`, `invitations`, `invitation_acceptances` | Club search, join requests (the only record of an application), email/link/code invitations with presets (P1.1, ADR 0032); waiting lists (P1.10b, ADR 0043): applying (with a join request for non-members), offers and answers, the owners' decisions, admission across the club membership (`WaitlistsService`, through the groups and memberships services); approving a join request admits accepted entries, rejecting closes them |
| `roles` | `club_role_assignments`, `club_manager_handovers`, `club_manager_reassignments` | Roles, last-manager rule, hand-over (propose, accept, decline, cancel) |
| `club-profiles` | `club_profiles` | Member number, shared fields, club-level protected identity (managers only) |
| `groups` | `groups`, `group_owners`, `seasons`, `group_seasons`, `group_waitlist_entries` | Hierarchy, archive, owners (`allowedBy: club_manager \| group_owner`), seasons and effective capacity (P1.10a); the waiting-list entries and their status changes with audit and outbox events (`GroupsService.waitlist`), places (`app.group_places`), positions and open groups for applicants (lookup functions; P1.10b, ADR 0043) |
| `calendar` | `calendar_feeds` | Calendar subscriptions (P1.11, ADR 0044): the person's secret feeds (`my_schedule`, `group`, `club`), the feed itself (`GET /cal/<secret>.ics`, unprefixed, iCalendar from `packages/shared` `calendar/ical.ts`, acting as the owner through `AuthorizationService.forPerson`, schedule rows from `ActivitiesService.scheduleForFeed`/`feedEntries`, rendered bodies cached in Valkey) and the signed answer links (`/api/v1/calendar-answers/:token`, answering through `AttendanceService.respond`) |
| `protection` | `profile_views` | Protected identity (P1.12, ADR 0022): turning the global flag on and off (the removal rule, a recent login to turn it off; `PeopleService`) and the club flag (`ClubProfilesService`), the protection state on the profile, the person's access log across clubs (`app.profile_view_log`), the club's log and its logging mode; views are recorded by `PeopleService.recordProfileView` (`app.record_profile_view`) from the profile and history reads |
| `memberships` | `club_memberships`, `group_memberships` | Join an open club, add, leave, group functions, "my clubs and groups"; group administration (P1.10a): adding and ending members with the capacity check, the candidate search (`app.register_entries`), owner eligibility, and archiving a group with its people in one transaction (through the groups service's `…InTx` methods) |
| `guardianships` | `guardianships`, `guardian_invitations` | Add child, invite and accept co-guardian, rights, ending rules |
| `authorization` | `platform_operators` (reads all relationship tables) | Relationship sets, policies, resource loaders, `PersonVisibility`, `PersonPresenter`, profile field filtering (P0.7, ADR 0025) |
| `hosting` | `hosting_organizations` | Who runs the installation, in the footer of every web page: `GET /meta/hosting` (public, kept in memory for 30 seconds) and the logo; the operators' settings under `/ops/hosting`. The logo goes through the content-picture pipeline (worker `hosting:process_logo`) |
| `person-profiles` | — | `GET /people/:personId`: person, club profile and guardians, filtered per relationship |
| `members` | `member_exports`, `member_imports`, `member_import_rows` (reads the register view `app.register_entries`) | The member register: search, filters, facets, field sets per register access (`RegisterPresenter`), membership changes through `memberships`, exports (P1.2); adding members by hand and importing them from CSV through `people`, `memberships`, `groups`, `guardianships` and `accounts` (P1.3b, ADR 0033) |

Read endpoints (P0.7, extended for the web shell in P0.9): `GET /api/v1/me`
(with the account's `preferences`: language, time zone, theme),
`/me/clubs` (with each club's language, time zone and the caller's club-level
permissions), `/me/groups` (the caller's and their wards' groups with
functions), `/me/wards` (own data), `PATCH /me/preferences`,
`/clubs/:clubId` (with the club managers) and `/clubs/:clubId/groups`
(`club.read`), `/groups/:groupId` (with the owners; `group.read`),
`/groups/:groupId/members` (`group.members.read`, keyset pagination by name,
total count as aggregate), `/people/:personId?clubId=`
(`person.profile.read`). People in them are `PersonSummary`s from the
`PersonPresenter`. Lists page with `cursor` (the last item's ID, never data)
and `limit`.

Services take an `ActorContext` or `TenantContext` and open their own
transaction; `…InTx(tx, …)` variants let another module's service join it.
Expected failures are `DomainError`s with a stable code (`last_club_manager`,
`email_taken`, …) that map to problem types; they never carry values or
database errors. Tables waiting for their flows (`group_waitlist_entries`,
`join_requests`, `invitations`, `employments`, `consents`) exist with stable
names.

Planned modules (see `roadmap.md` for order):

`identity` · `people` · `clubs` · `groups` (incl. waiting lists) · `memberships` · `authorization` (incl. person visibility) ·
`audit` (audit events + record history) · `privacy` (GDPR) · `notifications` · `activities` (incl. responses and attendance, ADR 0035) ·
`events` · `calendar` (iCal feeds since P1.11; email invitations later) · `carpool` · `messaging` (email/board) · `chat` · `documents` ·
`clearances` (background checks) · `grants` (LOK-stöd, country packs) ·
`plans` (training plans/library) · `finance` (team cash desk, fees) ·
`sponsors` · `streaming` · `staff` (time/salary) · `billing` · `entitlements`

## Multi-tenancy

- Shared database, shared schema. Club-owned rows carry `club_id`.
- Defence in depth: the authorization module is the primary check; row-level
  security (RLS) guarantees that a bug cannot leak another club's data.
- Global (non-club) tables: `people`, `accounts`, `guardianships`, shared
  plan library, platform tables. They have RLS too: a person reaches only
  themselves, their family and, in a club transaction, that club's members
  ([ADR 0023](adr/0023-global-tables-rls.md)).
- A person's own relationships (and their wards') are readable across clubs
  for "my clubs and groups"; writes are always limited to one club.

## Database (`packages/db`)

### Roles

| Role | Used by | Can |
|---|---|---|
| `laganda_owner` | `pnpm db:migrate` | Owns schemas and tables; runs DDL. Never used by the apps. |
| `laganda_app` | API, worker | DML on application tables, subject to RLS; insert-only on audit; read-only on history; no DDL, no `BYPASSRLS`. |
| `laganda_operator` | operator tooling | Like the app role, but every change must identify an operator (`app.actor_kind = 'operator'`), or it is rejected. |
| `laganda_retention` | retention and erasure jobs (the worker's `DATABASE_RETENTION_URL` handle, P1.8a) | May delete or scrub history and audit rows, across clubs; the only role that may call `privacy.erase_person` and `privacy.purge_former_member`. |
| `laganda_updates` | the app's update server (P3.17) | Reads the served rows of `updates.releases`; nothing else. |

`pnpm db:bootstrap` (superuser, idempotent) creates them from
`packages/db/sql/roles.sql` and sets passwords from `DB_*_PASSWORD`;
`pnpm db:migrate` applies the migrations as the owner. `pnpm dev:services`
runs both.

### Transactions and context

All database access goes through three functions of `createDatabase(...)`:

| Function | For | Settings |
|---|---|---|
| `db.withTenant(ctx, tx => …)` | Club data | `app.club_id`, `app.person_id`, `app.on_behalf_of`, `app.request_id`, `app.actor_kind`, `app.ip_hash` |
| `db.withActor(ctx, tx => …)` | Global tables (people, accounts) | same, without club |
| `db.withSystem(jobName, { clubId? }, tx => …)` | Worker jobs | `actor_kind = system_job`, `request_id = job:<name>` |

Each call is one transaction. `BEGIN` and the settings (`set_config(..., true)`,
transaction-local) go in a single round trip, so it works with PgBouncer
transaction pooling. The overhead is about 0.6 ms per transaction. The raw pool
is internal to `packages/db` (dependency-cruiser enforces it). SQL reads the
context through `app.current_club_id()`, `app.current_person_id()`,
`app.current_on_behalf_of()`, `app.current_actor_kind()` and
`app.current_request_id()`, which return NULL when unset.

### Migrations

- `packages/db/migrations/NNNN_name.sql`, applied in order, each in its own
  transaction, recorded with a checksum in `app_meta.schema_migrations`.
  Editing an applied migration stops `db:migrate` and fails `/health/ready`.
- Application tables are defined with Drizzle in `packages/db/src/schema/`;
  `pnpm db:generate` writes the migration. Infrastructure schemas (`app`,
  `history`, `audit`, `outbox`, `privacy`, `app_meta`) are hand-written SQL.
- Every new club-owned table calls, in its migration:

  ```sql
  SELECT app.enable_tenant_rls('public.groups');   -- RLS on club_id, enabled and forced
  SELECT app.enable_updated_at('public.groups');   -- keeps updated_at current
  SELECT history.enable_history('public.groups');  -- record history (ADR 0017)
  -- options: redact => ARRAY['personal_identity_number'], skip_insert => true
  ```

  Integration tests (`findGuardViolations`) fail if a table misses one of
  them; exclusions are listed with a reason in `src/history-exclusions.ts`.
- Indexes (P3.26): the integration tests also fail (`findIndexProblems`) on an
  index that another covers and on a foreign key without an index that finds
  its rows; exceptions with a reason in `src/index-exceptions.ts`.
- `CREATE INDEX CONCURRENTLY` cannot run, as each file is one transaction. An
  index on a table with rows starts its migration with
  `SET LOCAL lock_timeout = '3s'` and builds before it drops anything (0125):
  writes to the table wait while it is built, about a second per million
  rows. A table too large for that needs a runner that can do without the
  transaction, which is not built.
- `pnpm lint` warns about unsafe statements (dropping or renaming columns,
  type changes) unless marked `-- expand-contract: <reason>`.

### History, audit, outbox

- **Record history:** statement-level triggers (`history.capture()`, using
  transition tables) write one row per changed record to the monthly-partitioned
  `history.record_changes`: changed columns only, old/new values, actor,
  on-behalf-of, request ID, transaction, database role. Changes without context
  are recorded as `actor_kind = db_role`. The worker job
  `history:maintain_partitions` creates partitions ahead and drops expired ones.
  Read with `getRecordHistory(tx, table, id, { cursor })`, and for the views
  (P1.9) `readRecordsHistory` (a panel's records), `readGlobalHistory`
  (people and guardianships through `history.read_global_changes`, SECURITY
  DEFINER), `readClubHistory` (the club index `record_changes_club_table_idx`)
  and `readAuditEvents` in `packages/db/src/history.ts`, keyset on
  `(changed_at, id)`.
- **The audit module** (`apps/api/src/modules/audit`, P1.9, ADR 0042): the
  history panels, the club-wide changes and the audit log. It reads through
  its own `Database` (`HISTORY_DATABASE`): `HISTORY_POOL_MAX` connections,
  read-only transactions, `HISTORY_STATEMENT_TIMEOUT_MS`, optionally a replica
  (`HISTORY_DATABASE_URL`). The history view policy (`history-columns.ts`)
  decides each column's display; scopes, current rows and record names come
  from `history.repository.ts`; people from `PeopleService.historyPeople` and
  the presenter.
- **Audit events:** `audit.record(tx, { action, resourceType, resourceId, changedFields })`
  in the same transaction; actions are registered in
  `packages/shared/src/audit-actions.ts`.
- **Outbox:** `outbox.publish(tx, type, payload)` writes a domain event
  (`packages/shared/src/domain-events.ts`, IDs only). A trigger enqueues the
  `outbox:dispatch` job in the same transaction, so rolled-back events are never
  dispatched. Handlers (`apps/worker/src/outbox-handlers.ts`) run at most once
  per event: their database work and the delivery record commit together.
  Failures retry with backoff (10 attempts), then the event is marked `failed`
  and an error is logged. `outbox.events.caused_by` (from the transaction
  setting `app.caused_by`) marks events written by an automation's run
  (`automation:<run>`, never trigger automations again) or by a bulk change
  (`bulk:<…>`) (P3.18, ADR 0066).
- **Deletion ledger:** `privacy.deletion_ledger` (erased person IDs), re-applied
  after restores with `privacy.replay_deletion_ledger`, which runs the erasure
  core `privacy.erase_person` for every entry (ADR 0030).
- **Backups (`ops` schema):** `ops.backup_runs` and `ops.restore_verifications`,
  written by the backup tooling (superuser), readable by the app role for
  `GET /api/v1/ops/backup-status`; `ops.audit_stream` (how far the audit
  stream has come) and `ops.database_restores` (in-place restores), reached
  through functions for system jobs only; no personal data, no history trigger.
  The database's statistics (P3.26): `ops.statement_stats`, `ops.index_stats`
  and `ops.table_stats` per day, `ops.statement_texts` (a statement's text
  without values, once) and the counters as last read, written by the worker.
  Tooling: `infra/backup/` (PostgreSQL image with pgBackRest, the backup
  sidecar) and `packages/ops` (`pnpm ops:*`), see
  docs/operations/backup-restore.md.

### Core domain tables (P0.5)

Columns are in [domain-model.md](domain-model.md); the schema is in
`packages/db/src/schema/` (`people.ts`, `clubs.ts`, `groups.ts`,
`joining.ts`), the hand-written part of the migration in
`migrations/0001_core_domain.sql`. Database-enforced invariants:

| Invariant | How |
|---|---|
| At least one active club manager per club | Deferred constraint triggers `club_has_manager_*` (checked at commit after locking the club row, so concurrent removals cannot both pass) |
| Member numbers unique per club | `assign_member_number` trigger takes `clubs.next_member_number` under the club row's lock; unique `(club_id, member_number)` |
| Group parent in the same club, no cycles | Composite foreign key `(club_id, parent_group_id)`; `check_group_cycle` trigger with a per-club advisory lock |
| Every reference to a group is in the same club | Composite foreign keys `(club_id, group_id)` on memberships, owners, seasons, waiting lists, invitations |
| Login email unique case-insensitively, people have no email | Unique index on `lower(btrim(email))` on `accounts`; no email column on `people` |
| Protected persons have no address | Check constraint `people_protected_no_address` |
| One open relationship per kind | Partial unique indexes `WHERE valid_to IS NULL` |
| Relationships are never deleted | `DELETE` revoked from the app role on people, clubs, memberships, roles, guardianships, groups, owners |

`clubs.next_member_number` is an *ignored* history column
(`history.enable_history(..., ignore => ...)`), so assigning numbers does not
fill the club's history.

Field encryption: `crypto.data_keys` holds data keys wrapped by the master
keys from `ENCRYPTION_MASTER_KEYS` (never in the database); one key per club
plus a global key for global tables. `people.personal_identity_number` is
ciphertext (AES-256-GCM, bound to the row), `personal_identity_number_hash`
a blind index (HMAC with `BLIND_INDEX_KEY`) for finding duplicates. Helpers:
`@laganda/server-kit/crypto`, used through `FieldEncryption` in the API.

### Tests

`pnpm test:integration` runs against the local PostgreSQL. A template
database is migrated once (rebuilt only when migrations change); each test
file clones it (`createTestDatabase()`, about 0.1 s). Helpers:
`createTestClubs`, `asPerson`, `expectTenantIsolation`.

## Authentication

- Zitadel is the OIDC provider (ADR 0005); the app never sees passwords. Its
  configuration is code: `pnpm auth:configure` (also run by `pnpm
  dev:services`) applies `infra/zitadel/laganda.json` — project
  `laganda`, apps `web` (confidential, code + PKCE), `mobile` (native,
  PKCE) and `api`, login and password policies, lockout, token lifetimes,
  branding, Swedish and English texts — and writes the client IDs to
  `.env.local` (`--print` for operators). Login pages: Zitadel's login UI
  v2 (the `zitadel-login` container, our image with Swedish texts,
  `infra/zitadel/login-image`, ADR 0005) under
  `https://auth.laganda.localhost/ui/v2/login`.
- **API** (`apps/api/src/modules/identity`): a global `AuthGuard` validates
  `Authorization: Bearer` access tokens with `jose` (issuer, audience = the
  Zitadel project, expiry, signature through a cached JWKS that is refetched on
  an unknown `kid` at most once a minute) and the ID token in `X-Id-Token`,
  bound to it by `at_hash` (ADR 0024). The **principal** is
  `{ accountId, personId, mfa, authTime, sessionId }`; `mfa` comes from `amr`.
  Mapping subject → account is cached in memory for 5 minutes, so a request
  needs no database query (validation p95 < 1 ms).
- **Endpoint access** in `@Endpoint`: `{ public: true }`, `{ authenticated:
  true }` (the person's own data) or `{ permission, resource }` (checked by
  the authorization module, below). `@RequireMfa()` answers `403 mfa-required` without a second factor;
  `@RecentAuth(minutes)` answers `403 reauthentication-required`; the web
  then leads through a new login (`reauthenticate=1`) and the app through its
  step-up (ADR 0060).
- **Provisioning:** the first request with an unknown subject creates person
  and account from the ID token's verified email and names. An email that
  already belongs to another account (in any letter case) is refused with
  `409 conflict` / `email_taken`: accounts are never merged by email. A
  verified email that changed in Zitadel is taken over on the next login.
  An erased account's subject is refused (`401`, `account_deleted`).
  With a "give own login" invitation (`X-Laganda-Invitation`, ADR 0020) the
  new login is linked to the invited person instead. At most 10 first logins
  per client IP and minute (Valkey, shared by all instances; refused while
  Valkey is unreachable).
- **Web (BFF, `apps/web`):** Next.js route handlers `/auth/login/start`,
  `/auth/callback`, `/auth/logout` (and `/auth/dev-login`) do authorization
  code + PKCE with `openid-client`. Tokens stay in Valkey, encrypted with
  `SESSION_ENCRYPTION_KEY` (AES-256-GCM, bound to the session ID); the browser
  holds only `__Host-session` (`HttpOnly; Secure; SameSite=Lax; Path=/`) and
  `__Host-csrf`. Browser calls to `/api/*` go through the BFF, which adds the
  tokens and refreshes them (rotation; a rejected refresh token ends the
  session). Non-GET requests need `X-CSRF-Token` equal to the CSRF cookie and
  the session's token, from the site's own origin. The login adds exactly one
  API call (`GET /api/v1/me`). `api.laganda.localhost` serves the API
  directly for clients with their own tokens (mobile).
- **Sessions:** `GET /api/v1/me/sessions` lists the person's sessions from an
  index in Valkey (by a public handle, never the session ID): browser sessions
  written by the BFF, and mobile app sessions the API registers on the first
  request of a Zitadel session from the mobile client (`azp` =
  `AUTH_MOBILE_CLIENT_ID`; device and app version from the `X-Client-*`
  headers, never a device identifier). `DELETE /api/v1/me/sessions/:id`
  removes the session (a browser is logged out on its next request) and ends
  the Zitadel session (machine user `laganda-api`, `ZITADEL_API_TOKEN`), so
  the app's refresh token stops working; its access token may live out its 10
  minutes. A revoked app session is refused at once on every API instance: the
  instance that revokes it announces the handle on the Valkey channel
  `api:sessions-revoked`, which clears the short per-instance cache. The
  list of revoked app sessions is the table `revoked_app_sessions`; Valkey
  has a copy, loaded again when it is lost
  (`apps/api/src/modules/identity/revoked-sessions.ts`).
- **Rate limits** (`docs/security.md`): per client IP for requests without a
  valid login (`@fastify/rate-limit`), per account in the `AuthGuard` once the
  token is verified (with a much higher per-IP backstop), and per club and
  account for `bulkRead` endpoints; counters in Valkey
  (`platform/http/rate-limiter.ts`).
- **Mobile** (P0.10, ADR 0028): authorization code with PKCE in the system
  browser for the native `mobile` client; refresh token in the OS secure
  store (Keychain/Keystore), access and ID tokens in memory. Development
  builds log in as personas with tokens from `POST /api/v1/dev/tokens`. A
  revoked app session is refused by the API (deny list), also with
  refreshed tokens.
- Short-lived access and ID tokens (10 min), rotating refresh tokens (30 days
  idle, 90 days at most).
- MFA (passkey or TOTP) is **required** for roles with elevated access: board,
  club manager, treasurer, anyone who can see background-check status or
  personal identity numbers (enforced with the permissions, P0.7).
- **Development:** with `DEV_AUTH=true` the login page shows a persona picker
  (`GET /api/v1/dev/personas`, only registered then); the BFF signs HS256
  tokens with `DEV_AUTH_KEY` (`iss = laganda-dev`,
  `@laganda/server-kit/dev-tokens`), and the API does the same for the
  mobile app (`POST /api/v1/dev/tokens`, no refresh token), for the chosen person,
  with or without MFA. API and web refuse to start with `DEV_AUTH=true` unless
  `NODE_ENV=development` and `DEPLOYMENT_MODE=self_hosted`, and log a warning
  on every start (see `seed-data.md`).

## Web app (`apps/web`, P0.9)

- **Rendering:** Next.js App Router with React Server Components; pages read
  the API on the server (`src/server/data.ts`: one request per resource and
  request, in parallel, validated with the shared Zod schemas; API 401 →
  login, 404 → the not-found page, 403 → the forbidden page). Client
  components only for interaction: the menus, the "Show more" of keyset lists
  (TanStack Query with the generated `@laganda/api-client`, through the
  BFF), the browser's time zone.
- **Shared UI** (`packages/ui`): design tokens as Tailwind CSS v4 theme
  variables (`tokens.css`, light and dark theme: the browser's preference or
  the account's), `PersonName` (the only way to show a name; it takes a
  `PersonSummary` and nothing with more fields; its text comes from
  `personLabel` in `packages/shared`, shared with the mobile app),
  `ProtectedBadge` (crossed camera, tooltip), `RoleBadge`, `ClubSwitcher`,
  `Menu` (Radix UI, loaded on first use), `DataList` (keyset pagination,
  virtualised above 200 rows), `DateTime`, `EmptyState`. Components take
  translated texts as props.
- **Which club the menu is for:** the chosen club's menu stays on every page
  until the person chooses another club or "All clubs"; that choice
  (`POST /me/current-club`) is the only way to the menu without a club. The
  choice is kept per person in Valkey (`web:last-club:<personId>`, with the
  child's ID after it while viewing as a child). A page that shows something
  in a club, also when its address has no club ID (`/activities/:id`),
  belongs to that club: the menu and the choice follow to it.
  `apps/web/src/server/club-of-page.ts` says how the club of every such
  address is found; `context.ts` decides (`getMenuClub`), and only a visit
  counts, not a refresh in the background. A club the person has left falls
  back to their first club, or a child's. `club-of-page.test.ts` walks every
  page of the app and fails for a page with an ID that says nothing about its
  club. The frame also stays around "no access" and "not found". Pages the
  browser fetches before anyone opens them are refused (`proxy.ts`).
- **Function search** (top bar, `/` or Ctrl/Cmd+K): `function-catalogue.ts`
  lists what one can do, with the address, the permissions (any one), the
  feature or tool, and texts `functionSearch.items.<key>` (`title`; `words`:
  what else people call it). `GET /search/functions` in the web app sends the
  person only what they may do in the chosen club (all their clubs, at most
  six, after "All clubs"), read once when the field is first used, from
  `/me/clubs`, the club's entitlements and `GET /me/group-permissions`.
  Matching is in the browser (`components/function-search/match.ts`): nothing
  typed is sent. The help's index is the second group of answers. A function
  in several groups leads to a choice of group (`/search?function=`), unless
  the group is named in the question. Without JavaScript the field leads to
  `/search?q=`. The pages check permissions themselves, as always.
- **Frame:** club switcher (`GET /me/clubs`), main navigation (Home,
  Groups; Members only with `club.members.read`), "Viewing as" switcher for
  guardians with `act_on_behalf`, user menu ("Min profil" with a submenu of
  everything about oneself, help, About, log out), footer with
  the hosting organisation, the manifesto's first sentence and links to About,
  the help, the privacy page and the "Source code" (`/api/v1/meta/source`,
  AGPL-3.0 section 13). The web server keeps the footer's data for half a
  minute (`src/server/installation.ts`), so it adds no request to a page view.
- **Min profil** (`/me/profile`; `/me` leads there): one's own details, who is
  logged in, what is in progress, and links to every page about oneself. The
  same list (`components/my-pages.ts`) is the submenu, which opens beside the
  menu, or unfolds in it below 640 px. Its code is in the menu's lazily
  loaded part.
- **Administration** (`/clubs/[id]/administration`): the links, who sees them
  and who may change something there are in `components/administration.ts`
  ("Ändra" only with a permission to change).
- **About** (`/about`, `/about/licences`, open to everyone): the version and
  commit with a link to exactly that source, the licence, the third-party
  licences (`src/licenses.json`, `licenses:generate`), who runs the service,
  and the manifesto, built from `MANIFESTO*.md` by `packages/help`.
- **Privacy and protection** is one page (`/me/privacy`): consents, protected
  identity, who has viewed the profile, data export and deletion;
  `/me/protection` leads there. The app has the same screen.
- **Viewing as:** the chosen ward is stored in the BFF session
  (`viewingAs`); the BFF sends it as `X-On-Behalf-Of` on every API call
  except the person's own account (`/me`, `/me/wards`, `/me/sessions`,
  `/me/preferences`) and public metadata. The browser cannot set the header;
  the API checks the right on every request (ADR 0006).
- **Pages:** `/login` (persona picker grouped by club with DEV_AUTH, "Log in
  with email"; `/auth/login` redirects there), `/` (my clubs, my groups, my
  children's groups; onboarding placeholder without a club), `/clubs/[id]`,
  `/clubs/[id]/groups` (tree), `/clubs/[id]/members` (placeholder until
  P1.2), `/groups/[id]`, `/people/[id]?clubId=`, `/me/profile`, `/me/sessions`,
  `/me/preferences`. Activities (P1.4): `/schedule` ("My schedule", four
  weeks at a time, chips per person; the home page shows what is coming),
  the calendar on `/groups/[id]` with "New activity" and "New series" for
  those who manage it (`/groups/[id]/activities/new`,
  `/groups/[id]/series/new` with a preview), `/activities/[id]` (details,
  leaders; edit, cancel, restore, delete), `/activity-series/[id]` (rules,
  change from a date, "this and following"), `/clubs/[id]/calendar` and
  `/clubs/[id]/locations` (with double bookings). Times are entered in the
  club's time zone and converted with `zonedTime` (`packages/shared`).
  Responses and attendance (P1.5): "Coming" / "Not coming" per person in
  "My schedule" and on `/activities/[id]` (counts, who is coming, the
  leaders' list), `/activities/[id]/attendance` (prefilled marks, guests,
  corrections after the lock, LOK-stöd hints) and
  `/groups/[id]/attendance` (a group's summary); one form each, no client
  JavaScript needed.
- **Interaction (ADR 0055):** a change to what the page shows updates that
  part in place, without reloading the page (scroll, focus and open
  sections kept); a single choice (coming / not coming, a mark, a toggle)
  is saved with one tap, its optional free text on its own. Forms keep
  working without JavaScript through the same BFF actions; the shared
  `ActionForm` enhances them. Only actions that lead to another resource
  navigate.
- **Security:** CSP with a fresh nonce per request (`src/proxy.ts`),
  Trusted Types in production, no inline scripts, `frame-ancestors 'none'`,
  further headers in `next.config.ts` (ADR 0027). Production builds use
  webpack (`next build --webpack`; Turbopack has no Trusted Types policy).
- **i18n:** next-intl reads the ICU catalogues of `packages/i18n` (`sv`,
  `en` complete, `nb` falls back to `en` per message); see "Locale". The
  ESLint rule `laganda/no-jsx-literal-strings` forbids user-facing text in
  JSX, and `laganda/person-names-in-presenters` forbids name fields in the
  web app outside `PersonName`.
- **Help** (P3.14, `packages/help`): Markdown pages in sv, en and nb, public on
  `/help/<locale>/<page>` and as JSON beside it (`….json`, `index.json`, with an
  ETag) for the app. They are the same for everyone: `isHelpPath`
  (`src/server/help-path.ts`) makes `getSession` answer null there, the
  language comes from the address and no cookie is set. The start page puts
  the reader's own guides first in the browser, from the permissions the BFF
  gives it. The HTML is not cached by shared caches (the CSP nonce is new each
  time); the JSON is. Search runs in the browser over the index. Every page has
  a "?" beside its heading (`PageHeading helpTopic`), a native popover without
  JavaScript; `HELP_TOPICS` maps topics to page and section, and
  `src/help-topics.test.ts` fails for a page with neither a topic nor a reason in
  `help-exclusions.ts`. How to write help: [development.md](development.md#help-texts).

## Mobile app (`apps/mobile`, P0.10)

- **Stack** (ADR 0028): Expo SDK 57, React Native, Hermes, Expo Router
  (`src/app`), TanStack Query over the generated `@laganda/api-client`,
  use-intl with the catalogues of `packages/i18n`. No web packages
  (`packages/ui` is web-only; the app has its own `PersonName`,
  `ProtectedBadge`, `RoleBadge`, `DateTime`).
- **API calls** go directly to the API (`api.laganda.localhost` locally)
  with `Authorization`, `X-Id-Token`, `X-On-Behalf-Of` where
  `onBehalfApplies` (shared with the web BFF) says so, `Accept-Language` and
  `X-Client-Platform/Version/Device` (session list). A 401 triggers one
  refresh and one retry; a second 401 ends the login. 429 answers are
  retried after `Retry-After`.
- **Screens:** login (Zitadel, persona picker in development builds), "My
  schedule" (the start screen since P1.4: the coming four weeks of my and my
  wards' activities across clubs by day, chips per person, cancelled ones
  marked; offline from the persisted cache; answer buttons, P1.5), activity
  (when, where with a map link, notes, leaders, answers; the cached schedule
  entry before the details arrive), attendance (leaders, P1.5), clubs and groups (my clubs with the club switcher, my groups, my
  children's groups, "viewing as"), club overview, groups tree, group (owners, leaders,
  members, keyset-paginated), profile, settings (language, time zone, theme,
  biometric unlock, notification settings, sessions, about, logout), about
  (version, "Source code", licences), notifications (the inbox, P1.7).
- **Push** (P1.7, ADR 0039): with a server that lists
  `notifications.push`, the app asks for permission after login, registers
  its Expo push token (`PUT /me/push-devices`) and removes it on logout;
  tapping a notification opens the activity or event. Deep links (`laganda://groups/<id>` and so on) accept UUIDs
  only.
- **Offline:** the query cache is persisted to MMKV, encrypted per account,
  and shown at once on start; requests pause while offline (NetInfo) and run
  when the app returns to the foreground. Data older than 15 minutes shows
  its age. Writes (answers, attendance) go through the offline outbox
  (P1.5, ADR 0035): paused mutations persisted with the cache, sent in
  order when online with an Idempotency-Key; refused ones are shown with
  the reason.
- **Locale:** the same chains as the web: language from the user's
  preference, the current club, the device, English; time zone from the
  user, the club, the device.
- **Compatibility:** responses are used as the generated types describe
  them, never parsed strictly; unknown enum values show as "Other"
  (`enumKey`); `GET /meta/client` decides "update required/available" and
  which server features the app uses (ADR 0029). JavaScript updates through
  `expo-updates` (runtime version = native fingerprint).

### App updates (`apps/updates`, P3.17)
`GET /manifest` answers an app's question (platform, channel, runtime version
in headers) with the one served row in `updates.releases` (one indexed
query), byte for byte as it was signed: an update, the way back to the app's
own bundle, or 204. `GET /assets/<sha256>` streams a file from the bucket
`app-updates`; it never changes, so it is cached for good. Publishing is
`scripts/publish-app-update.sh`: it builds and signs on the publisher's
machine and hands the result to `laganda-tools app-updates`
(`packages/ops/src/app-updates`), which checks it and writes the files before
the row. How to use it: `operations/production.md`.

## Authorization

In-process, relationship-based (ReBAC) policy engine in the `authorization`
module. See [ADR 0006](adr/0006-authorization.md).

- Permissions are derived from relationships: *membership in club*, *role in
  club* (board, manager, treasurer…), *owner of group*, *function in group* (member, coach,
  manager), *guardian of person*, *employee of club*.
- Each endpoint declares `access: { permission, resource }`, e.g.
  `{ permission: "group.members.read", resource: "group" }`. Permission names
  are in `packages/shared/src/permissions.ts`; there is exactly one policy per
  permission (`authorization.policy.ts`, `definePolicy(...)`, helpers such as
  `isClubManager`, `hasClubRole`, `ownsGroup` (incl. parent groups),
  `hasGroupFunction`, `isGuardianOf(personId, right)`, `isSelf`). The API
  refuses to start if a route has no `@Endpoint`, or an endpoint's permission
  has no policy, names another resource kind or lacks the path parameter.
- The `AuthGuard` builds the request's actor (`RequestAuthorization`, read
  with `@CurrentAuthorization()`), the resource loader reads the minimal scope
  (`:clubId`; `:groupId` with its club and ancestors; `:personId` with
  `?clubId`), and the policy decides. Denials: 404 without a relationship with
  the resource's club or for people, 403 otherwise (ADR 0025).
- The relationship set for a person is loaded once per request (one query) and
  cached in Valkey under a version key. The API bumps the affected versions
  itself right after the commit of a write that changes relationships (the
  database's commit hook collects the transaction's outbox events and
  computes the keys inside the transaction, `invalidateOnCommit`, #8), so a
  removed role or ended membership applies on the next request on every
  instance; the worker bumps them again on the same domain events
  (`authorizationCacheHandler`) as the guarantee for writes made elsewhere.
- Guardians act **on behalf of** a child with `X-On-Behalf-Of: <personId>`
  (needs `act_on_behalf`); the policy evaluates the child's memberships and
  the services record both the guardian (actor) and the child (on behalf of)
  in history and audit.

## Person visibility (protected identity)

Any response, export, notification, feed or history view that mentions a
person passes through the `PersonVisibility` service (ADR 0022), which returns
*full*, *full with protected icon* or *hidden* for each person, computed in
bulk per request from the relationship set and the club's cached protected
set. Repositories return person IDs; `PersonPresenter.present(viewer, clubId,
rows)` (in `modules/authorization/presenters/`) is the only code that turns
person rows into `PersonSummary` (hidden people left out; counts reported
separately) and `presentActors` masks hidden actors in history views as
`{ kind: "protected" }`. The lint rule `laganda/person-names-in-presenters`
forbids name fields and name columns elsewhere; the view
`app.visible_group_members` is the database backstop for rosters.

## API style

- REST + JSON, OpenAPI 3.1 generated from Zod schemas. Typed client generated into
  `packages/api-client` and used by web and mobile.
- Keyset (cursor) pagination, `fields`/`include` parameters to avoid
  over-fetching, ETags + `If-None-Match` on reads.
- Realtime (P2.1): one WebSocket per client at `/api/v1/realtime`, opened
  with a single-use ticket (`POST /api/v1/realtime/tickets`, 60 seconds;
  the web app asks through its BFF, the app with its token), so no token
  ever travels in a URL. The server pushes *events with IDs only*
  (`message.created`, `message.updated`, `chat.updated`, `chat.read`,
  `typing`, `chats.changed`, `authz.changed`); clients fetch the content
  through REST, where the policies and the person presenter apply. API
  instances share the events over Valkey pub/sub (`rt:chat:<id>`,
  `rt:person:<id>`); the worker publishes there too (membership changes,
  permission changes). Without Valkey (tests, one instance) the events stay
  in the process. The web app opens the connection on its own host
  (`wss://<web host>/api/v1/realtime`, P2.7b): the reverse proxy in front of
  the web app must forward that path, with the upgrade, to the API (the dev
  Caddyfile does; Next.js cannot proxy WebSockets), so the browser needs no
  certificate, host or CORS origin of the API's. A refused connection
  completes the handshake and closes at once with a code the client can
  show (4401 no valid ticket, 4403 a foreign origin, 4429 too many
  connections): a refused handshake reaches browsers only as 1006. The mobile app uses the
  ticket's URL on the API's host. The connection is the logged-in person's own: while
  viewing as a ward the web chat fetches new messages every 15 seconds
  instead. Clients reconnect with backoff and show "not connected" only
  after the connection has been down for 5 seconds (P2.7b).
- The web chat's emoji panel (P2.7b) uses `emojibase-data` (MIT) in the
  viewer's language; panel and data are loaded on the first open, so they
  are outside the initial JavaScript budget (ADR 0027).
- Public API for integrations (federations, accounting) uses the same
  endpoints with OAuth client credentials and scoped API keys per club.

## API implementation (`apps/api`)

| Concern | Where | Notes |
|---|---|---|
| Routes | `@Endpoint({ method, path, summary, access, request, response })` in `src/platform/http/endpoint.ts` | One declaration for route, Zod schemas (validation + OpenAPI), access rule and rate limit. A route declared with plain `@Get`/`@Post` makes the API refuse to start (`EndpointRegistry`). |
| Validation | `ValidationInterceptor` | Params, query and body parsed with the endpoint's schemas before the handler runs; responses parsed with the response schema, which strips undeclared fields. |
| Errors | `ProblemDetailsFilter`, `ProblemError` | Everything becomes RFC 9457 problem details ([problem types](api/problems.md)); titles translated from `Accept-Language`. Unknown errors → 500 with no internals. |
| Request IDs | `app.ts` | `X-Request-Id` accepted from the proxy if it is a UUID, otherwise a new UUIDv7; returned on every response and logged. |
| Logging | `@laganda/server-kit` `createLogger` (pino) | One line per request with the route template, status and duration; never bodies or query strings. Every log object passes through the shared redaction (`packages/shared/src/logging/redact.ts`). |
| Security headers, CORS, limits | `app.ts` | Helmet (CSP `default-src 'none'`), CORS limited to `CORS_ORIGINS`, 1 MB body limit, request timeout, rate limit per IP in Valkey (in-memory without Valkey; fails open if Valkey is down); per-account and per-club limits in the `AuthGuard` (Authentication, above). |
| Health | `/health/live`, `/health/ready` | Outside `/api/v1`, not rate limited. Readiness checks PostgreSQL and Valkey and answers 503 if one fails. |
| AGPL | `/api/v1/meta/source`, `/api/v1/meta/version` | Source URL of the exact running commit (`SOURCE_URL` + `GIT_COMMIT`). |
| Apps | `/api/v1/meta/client` | Supported app versions, feature flags and server capabilities (ADR 0029). |
| OpenAPI | `/api/v1/openapi.json` (development) and `pnpm api:client` | Committed to `packages/api-client/openapi.json`; a test fails when it is out of date. `pnpm api:breaking` (CI) fails on breaking changes against the base commit (ADR 0029). |
| Telemetry | `@laganda/server-kit/telemetry`, loaded with `node --import` | OTLP traces and metrics only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set; query strings and personal-data attributes are scrubbed from spans. |
| Module boundaries | `dependency-cruiser.config.mjs` (`pnpm lint`) | Modules import each other only through `index.ts`; packages never import apps; no cycles. |

Folder layout: `src/platform/` holds cross-cutting infrastructure (HTTP,
health, OpenAPI, database/Valkey clients); business modules go in
`src/modules/<module>/` from P0.5 on.

### Build and runtime

- Apps (`apps/api`, `apps/worker`) are compiled with **SWC** (decorator metadata
  for NestJS dependency injection) to `dist/`; `tsc` only type-checks.
  `pnpm dev` runs SWC in watch mode and restarts Node on changes.
- Shared packages (`packages/*`) are not built: they are TypeScript source with
  `.ts` import extensions, run directly by Node's type stripping (Node 24) and
  bundled by the web/mobile toolchains. They may only use erasable TypeScript
  syntax (no enums, namespaces or parameter properties; `erasableSyntaxOnly`).
  The exception is `packages/help`: its Markdown is built to `dist/help.json`,
  also by the web app itself when it starts in development or is built.
- Import Zod as `import { z } from "@laganda/shared"` (it is extended for
  OpenAPI metadata).

### Chat (P2.1, ADR 0016, ADR 0047)

- `modules/chat`: chats (channels in a group or the club, direct messages),
  their members with the reason they are in them, messages partitioned by
  month on their UUIDv7 ID (`app.ensure_chat_message_partitions`, kept
  three months ahead by the worker's daily `chat:maintenance`), every
  earlier text of an edited message, reactions, read receipts. The gateway
  (`chat.gateway.ts`) attaches to the HTTP server's upgrade event.
- The child-safety rules are SQL functions of migration 0037, called by the
  service and the worker: `app.chat_enforce_guardians` (no adult alone with
  a child), `app.chat_direct_refusal` (who may write to whom),
  `app.chat_unaddable` (who may be added), `app.chat_sync_group` (a group's
  default channel follows the group), `app.chat_member_facts` (child,
  leader, guardian of whom, shown to everyone in the chat).
- Policies (`chat.read`, `chat.join`, `chat.post`, `chat.manage`) take a
  `chat` resource with the actor's and their wards' memberships; a guardian
  acting on behalf of a ward never reads the ward's chats (guardians join
  visibly, ADR 0047 rule 6).

## Worker (`apps/worker`)

Graphile Worker on the same PostgreSQL database. Jobs are picked up through
LISTEN/NOTIFY; scheduled tasks use its crontab. Job payloads carry IDs only,
never personal data. Shares configuration, logging, telemetry and graceful
shutdown with the API through `@laganda/server-kit`.

| Task | Schedule | Does |
|---|---|---|
| `outbox:dispatch` | per event (outbox trigger) | Delivers a domain event to its handlers once |
| `history:maintain_partitions` | daily 03:17 UTC | Creates history partitions ahead, drops expired ones |
| `guardianships:flag_adult_wards` | daily 04:23 UTC | Flags (never ends) guardianships whose ward reached the adult age (highest `adultAge` of all packs, as the job cannot see the ward's clubs), audits it and publishes `guardianship.ward.adult` |
| `ops:backup_metrics` | every 5 minutes | Reads the latest backup runs and restore verification for the backup gauges (docs/operations/backup-restore.md, "Monitoring") |
| `ops:database_metrics` | every 5 minutes | Reads whether autovacuum keeps up, for its two gauges (docs/operations/production.md, "Vacuum and memory"), and how many statements the last night's statistics marked, for two more |
| `ops:database_statistics` | daily 00:09 UTC | Stores what each statement, index and table has cost since the last run (`ops.statement_stats`, `ops.index_stats`, `ops.table_stats`; 90 days) from PostgreSQL's counters, and marks statements three times above their four-week median (P3.26, ADR 0084 decision 9; docs/operations/production.md, "The database's statistics") |
| `platform_messages:count` | per change of a draft (outbox handler `platform-messages`) | Counts the clubs and people a message from the operators would reach, and the languages they read (P3.26 part C, ADR 0084) |
| `platform_messages:send` | per sent message (outbox handler `platform-messages`) | Club by club, one transaction each: receipts, notices with email and push, the club's log; goes on where it stopped |
| `platform_messages:remind` | hourly at :11 | Once, 24 hours later, to the managers of clubs that have not confirmed a security message |
| `support_cases:retention` | daily 05:49 UTC | Closes support cases that have waited 30 days for the club, deletes closed ones after 24 months with everything in them (P3.26 part D) |
| `platform_messages:retention` | daily 03:31 UTC | Deletes messages with their receipts 24 months after they were sent |
| `test_server:retention` | daily 05:44 UTC | Deletes rights to use the test server 12 months after they ended (S.4) |
| `audit:stream` | every 2 minutes (with `AUDIT_STREAM_S3_*`) | Writes new audit events, IDs only, in transaction order to the object-locked audit stream bucket and moves the position in `ops.audit_stream` (S.1, docs/operations/backup-restore.md, "Audit stream") |
| `billing:daily` | daily 04:41 UTC (billing on only) | Club by club, one transaction each (P1.13, ADR 0045): trial reminders and endings, selections and scheduled changes, invoices for periods that have started, dunning steps; the clubs with work come from `billing.due_clubs` |
| `billing:send_invoice` | per issued invoice, credit note, reminder or resend (outbox handler `billing-send`) | Renders the PDF once (`pdfkit`, stored with its SHA-256) and emails it as an attachment to the club's invoice address |
| `billing:charge` | per issued card invoice (outbox handler `billing-send`) and for due retries (`billing:daily`) | Charges the saved card off-session through the `PaymentProvider` (idempotency key per invoice and attempt); a failure is retried on days 1, 3 and 7 (part B) |
| `billing:provider_event` | per verified webhook (`POST /billing/webhooks/:provider`) | Fetches the event from the provider by ID: a saved card becomes the club's method, a succeeded payment settles its invoice; events are deleted after 90 days by `billing:daily` |
| `billing:retention` | yearly, 2 January 03:29 UTC (billing on only) | As `laganda_retention`: deletes invoices, credit notes, lines, payments and PDFs seven years after the end of their year; clears billing contact fields with nothing left to keep |
| `joining:retention` | daily 04:53 UTC | Deletes decided join requests and unusable invitations 12 months after their last change, club by club (`docs/gdpr.md`) |
| `attendance:retention` | daily 05:07 UTC | Deletes answers and attendance of activities that ended more than the club's `attendance_retention_months` ago (at least 12), club by club, through `app.purge_expired_attendance()` (the app roles cannot delete attendance otherwise; #18) |
| `training:reports_retention` | daily 03:29 UTC | Deletes reports of shared training content 12 months after they were decided (P3.13 part D) |
| `matches:notes_retention` | daily 03:26 UTC | Deletes match notes 180 days after the match with their recordings, and gives up uploads that never arrived after 14 days (P3.22, ADR 0072) |
| `bookings:retention` | daily 04:57 UTC | Deletes requests for premises that never became bookings 12 months after their last time, and private renters' after 24 months, club by club (P3.15, ADR 0079) |
| `calendar:retention` | daily 05:13 UTC | Revokes calendar subscriptions no calendar app fetched for 12 months (`unused`, the owner is told through `calendar.feed.revoked`) and deletes revoked ones 30 days later (P1.11, `docs/gdpr.md`) |
| `privacy:anonymize_profile_views` | per change (outbox: membership, role, assignment) | When the person no longer has any relationship to the club, its profile view log stops naming them and the anonymisation ledger records it (P1.12) |
| `privacy:profile_views` | daily 05:19 UTC | The same check for everyone the club logs still name (catch-up), rows 24 months after the last view, anonymisation ledger entries after 13 months |
| `members:export` | per export (insert trigger on `member_exports`) | Writes a member register export as CSV to object storage in batches (P1.2) |
| `members:purge_imports` | hourly | Deletes member import staging rows and files seven days after the import ended (P1.3b) |
| `members:import_parse`, `members:import_run` | per import (status trigger on `member_imports`) | **Run by the API process** (ADR 0033), not the worker: read and validate an import file; add the confirmed members in batches |
| `members:expire_exports` | every 10 minutes | Deletes export files 24 hours after they are ready, fails exports still queued after two hours |
| `notifications:fanout` | per debounced change (`job_key`) | Re-reads an activity, series or late answer and creates its notices (P1.7, ADR 0039) |
| `notifications:deliver` | every minute and when notices are queued | Sends due push (batches of 100, per-person budget) and emails; the daily email at 17:00 local time; skips held deliveries whose notice was read or whose activity started |
| `notifications:response_reminders`, `notifications:event_reminders` | every 15 minutes | Answer reminders to those who have not answered; sign-up reminders before an event's deadline, club by club |
| `notifications:response_requests` | every 5 minutes | The answer request a chosen time before each session (P1.14): once, to those who take part and have not answered (via those who may answer), club by club over `activities_request_idx` |
| `activities:extend_series` | daily 02:23 UTC | **Run by the API process**: extends series without an end date (or ending later) to 13 months ahead, each in its own transaction (P1.14, ADR 0034) |
| `bookings:due` | every 15 minutes | **Run by the API process**: expires booking requests whose first time has come, and reminds those who decide after 3 days and the day before, each in its own transaction (P3.15, ADR 0079) |
| `notifications:push_receipts` | every 15 minutes | Reads Expo's receipts; disables unregistered devices |
| `notifications:retention` | daily 05:37 UTC | Deletes notices after 90 days, deliveries after 30, devices 90 days after last use |
| `clubs:apply_decisions` | daily 00:17 UTC | Applies board decisions whose effective date has come (in the club's time zone) and publishes the club's next privacy policy (P1.8a) |
| `privacy:retention` | daily 05:31 UTC | As `laganda_retention`: purges former members past their club's `former_member_retention_months` (`privacy.purge_former_member`), marks people without a login and without any relationship as orphaned, and erases them after `ORPHAN_RETENTION_MONTHS` (P1.8a, ADR 0041) |
| `privacy:purge_member` | per request (leaving with "remove now") | The former-member purge at once, as `laganda_retention` |
| `privacy:protection_changed` | per protection change (outbox handler `privacy`) | Ends a protected person's photo, video, streaming and contact consents |
| `audit:retention` | daily 05:43 UTC | As `laganda_retention`: deletes audit events older than `AUDIT_RETENTION_MONTHS` in batches of 10,000 |
| `privacy:export` | per request (insert trigger on `data_exports`) | **Run by the API process** (ADR 0033): writes a "download my data" ZIP (`data.json`, `index.html`, the person's own files under `files/`) to `data-exports/<id>.zip` in parts, then the notice `privacy.export.ready` (P1.8b, ADR 0041) |
| `privacy:erase` | every 10 minutes | **Run by the API process**: runs account deletions and ward erasures whose grace period has passed (checks the blockers again, leaves every club, ends guardianships, deletes export files, `privacy.erase_person` as `laganda_retention`, then revokes sessions and deletes the Zitadel user; done only when that user is gone, tried again until then) |
| `automations:timed` | every 15 minutes | Date triggers ("N days before or after" an invoice's due date or a check's expiry) and weekly or monthly schedules, club by club in its time zone from the date column's index; inserts one run per installation and occurrence (P3.18, ADR 0066) |
| `automations:run` | per inserted run, and every minute for runs whose wait has passed | **Run by the API process**: carries out a run through the owning modules' services as the installer, after checking the entitlement and the installer's permissions (else pauses the installation) |
| `automations:leader_added`, `automations:dates` | per new leader in a club with such an automation; four times a day at :17 | **Run by the API process** (P3.10): ask the background-check, season and plugin modules whether a new leader lacks a check, which leaders lack one before a season and which grants are soon due, and publish it as events with IDs |
| `fees:run` | per fee run previewed or confirmed (one job per run) | **Run by the API process** (P3.10, ADR 0065): computes a run's invoices, or writes them in batches of 500 payers |
| `fees:runs` | every minute | Queues `fees:run` again for runs whose job went away, and deletes unsent runs after seven days |
| `watches:fetch` | every 15 minutes (API crontab) | **Run by the API process** (the plugin registry): fetches the sources a club follows whose next fetch has passed, each hourly, each in its own transaction; feeds through the hardened fetcher (`@laganda/server-kit/safe-fetch`) with a conditional GET, plugin sources through `PluginsService.fetchNews`; stores new items and raises `watch.item.new` per matching club; backs off and marks failing and dead sources (P3.19, ADR 0067) |
| `watches:retention` | daily 05:59 UTC | Deletes watch items a year after they were fetched and club-added feeds nobody has followed for 30 days |
| `accounting:retention` | daily 03:37 UTC | As `laganda_retention` (#28, #37, ADR 0063 decision 12): club by club, each team cash desk's rows dated through the country pack's cutoff go in one transaction per desk (`app.purge_cash_desk`: entries with their receipt links, transfers with both entries, reconciliations, closed or cancelled contributions with their shares; an entry a later entry reverses stays with it; a closed desk with nothing left is deleted; the deleted sum is kept in `purged_minor`); then, by `accounting_fiscal_years_ends_idx`, those who read the books (`club.accounting.read`) are told once 90 days before a fiscal year goes (`accounting.fiscal_year.purge_soon`), and on the date the whole year goes in one transaction (`app.purge_fiscal_year`, the only path past the vouchers' immutability triggers). Receipts linked nowhere else are deleted as files (ADR 0049). Audited as `cash_desk.purged` and `accounting.fiscal_year.purged`; record history keeps the deleted rows for its own period |
| `accounting:check_period_sums` | daily 02:11 UTC | Compares the books' monthly sums with the voucher lines, year by year (adopted years on the first of the month), and makes a year's sums again when they differ, with an error in the log (P3.10, ADR 0076) |
| `budgets:papers` | per request for papers (outbox handler `budgets`) | Makes the PDFs of a budget's papers for a meeting from the figures kept with them, stores them and publishes their documents (P3.10, ADR 0076) |
| `cash_desks:left` | per person who left a group or the club with an open contribution share (outbox handler `cash-desks`, one job per club and person) | **Run by the API process**: cancels the person's open team cash desk shares outside the groups they still take part in, through the payments service (a share whose payment is under way stays), and closes contributions with nothing left open (P3.8, ADR 0068) |
| `automations:retention` | daily 05:47 UTC | Deletes automations' runs and their messages 90 days after the run started; runs still waiting for a later step stay until they finish |
| `privacy:expire_exports` | hourly at :07 | Deletes "download my data" files seven days after they are ready (the row stays, `expired`); fails exports still queued after two hours |

The privacy jobs need `DATABASE_RETENTION_URL` (`laganda_retention`, one
connection); without it the worker logs a warning at start and the jobs
log an error and do nothing. The API's job runner opens its own retention
connection for `privacy:erase` and the export's record history (P1.8b);
without it erasures wait with `error_code = erasure_unavailable`, and
without an answer from Zitadel with `idp_unavailable` or `idp_failed`.

The API loads the official applets (`applets/`) and the country packs'
watch catalogue (for installed news-source plugins) when it starts.

Outbox handlers besides the authorization cache: `automations` (domain
events → the trigger catalogue → one run per enabled installation of that
trigger in the club, found with one lookup on (`club_id`, `trigger_key`);
P3.18, ADR 0066), `cash-desks` (`membership.changed` and
`membership.left` → `cash_desks:left` for the API process, only when the
person has an open contribution share, by the shares' person index; P3.8),
`entitlements-cache`
(`club.entitlements.changed` → Valkey channel `entitlements:invalidate`) and,
with billing on in the hosted service, `billing-trial` (`club.created` → a
trial on the default plan). See docs/hosting-and-billing.md and ADR 0031.
With `SMTP_URL` set, `mail` sends the transactional emails of P1.1
(`invitation.created`, `join_request.decided`, `club.manager.changed`,
`club_creation_request.decided`), rendered from the `email` namespace of the
message catalogues in the recipient's language (ADR 0032). Since P1.7 only
the invitation emails to addresses without an account stay in `mail`; the
`notifications` handler turns domain events into notices in the
recipients' inboxes (ADR 0039) and their deliveries by push and email, by
each person's settings: the existing account-bound emails keep their text
and gain an unsubscribe footer. A team cash desk's contribution and a
keeper's reminder (`cash_desk.contribution_requested`,
`cash_desk.contribution_reminded`) become the notices
`cash_desk.contribution` and `cash_desk.contribution_reminder` to each
share's payer, else the guardians who act for the person (P3.8); the
automations handler maps `cash_desk.contribution_paid` to its trigger, and
`automations:timed` raises `cash_desk.contribution_due`.

## Country packs

Country-specific rules live in `packages/country-packs/<cc>/` behind interfaces:

- background-check types and validity rules (SE: belastningsregisterutdrag;
  NO: politiattest; UK: DBS; DE: erweitertes Führungszeugnis),
- activity grant rules and export formats (SE: LOK-stöd → IdrottOnline),
- personal identity number formats and validation,
- default locale, time zone, currency, public holidays.

The core never branches on country code; it asks the club's country pack.
Implemented so far (P0.5): `CountryPack` with `ageRules` (`consentAge`,
`ownAccountMinAge`, `adultAge`), `personalIdFormat` (SE personnummer and
samordningsnummer, NO fødselsnummer, D-nummer and synthetic test numbers)
and `localeDefaults`, for `SE` and `NO`. New clubs take locale, time zone and
currency from their pack. P1.4 added `publicHolidays(year)` (SE: the
statutory holidays plus Midsummer Eve, Christmas Eve and New Year's Eve, the
days clubs do not train; NO: the statutory holidays), which activity series
can skip.
P3.5, P3.7 and P3.8 added the accounting rules (chart, VAT codes, posting
rules, voucher series), invoicing rules and the team cash desks' default
categories (`cashDesks`: each with an account or a posting role and the
pack's exempt VAT code).

## Locale

- Club has `country`, `default_locale`, `time_zone`, `currency`.
- The account has optional `locale` (`sv`, `en`, `nb`), `time_zone` and
  `theme` preferences (`GET /me`, `PATCH /me/preferences`).
- Language: account → current club's `default_locale` → the browser's
  `Accept-Language` → `en`. Time zone: account → current club → the browser's
  (a cookie the page sets) → UTC. The current club is the one the page
  belongs to, else the person's last club (also after "All clubs"), else
  their first (`apps/web/src/server/context.ts`).
- Times stored UTC; club data displayed in the club's time zone with the
  viewer's own time added when it differs (`DateTime` in `packages/ui`).
- Catalogues: `packages/i18n/messages/{sv,en,nb}.json`, ICU message format,
  nested by namespace. A unit test (part of `pnpm test`) fails if `sv` and
  `en` do not have the same keys, if a message is not valid ICU or uses other
  placeholders than English; missing `nb` messages are listed as a warning
  and fall back to English.

## Deployment

- All services ship as OCI images built in CI from one `Dockerfile`
  (targets `api`, `worker`, `web`, `updates`, `tools`), signed with cosign, with SBOMs
  (ADR 0070).
- **Self-hosting:** `infra/docker/compose.yml` with `compose.prod.yml`
  brings up everything (Caddy, web, api, worker, Postgres, Valkey, Zitadel,
  object storage, backup sidecar; optionally an OpenTelemetry Collector,
  Prometheus, Alertmanager and Grafana). One `.env` file, written by
  `scripts/install.sh`; updates with `scripts/deploy.sh`, which migrates
  once and keeps the previous version when the new one is not ready. See
  `hosting-and-billing.md` and `operations/production.md`.
- **Load tests:** k6 scenarios in `load/` against a production stack in
  load-test mode (`LOAD_TEST`: development tokens, refused with a public
  URL), nightly in CI and by hand on the reference machine
  (`performance.md`).
- **Hosted service:** same images, EU-only providers, managed or replicated
  Postgres, two availability zones for app nodes, off-site backups with a
  different provider. Orchestrated with Docker Compose/Swarm initially;
  Kubernetes only when scale requires it.
- **Several API instances:** the API keeps no state of its own that another
  instance needs. Rate limit counters, sessions, the authorization caches
  and their versions live in Valkey; realtime events, revoked app sessions
  and `authz.changed` travel over Valkey pub/sub. The production Caddyfile
  finds the instances by the DNS name `api` (`dynamic a`, round robin), so
  `docker compose up --scale api=2` needs no other change. Covered by
  `apps/api/src/two-instances.integration.test.ts` and, on the production
  stack in CI, `scripts/two-instances.sh`. Limits that stay per instance:
  WebSocket connections per person (`REALTIME_MAX_CONNECTIONS_PER_PERSON`
  applies to each instance) and short in-process caches of read-only data.

## External integrations (pluggable providers)

| Capability | Interface | First implementations |
|---|---|---|
| Email | `MailProvider` | SMTP (self-host), EU transactional provider (hosted) |
| Inbound email (calendar replies) | `InboundMailProvider` | Provider webhook (hosted), IMAP/LMTP mailbox (self-host) |
| Push | `PushProvider` | Expo Push, direct APNs/FCM |
| Payments | `PaymentProvider` | Billing of the service (P1.13, ADR 0045): `manual` (invoice with bankgiro and OCR, payments recorded by operators) and Stripe (cards, part B: hosted pages, REST API without SDK, webhooks verified and processed by the worker); the invoices themselves are issued by Laganda's ledger (`@laganda/db`), not by the provider. Swish for member fees later (Phase 3) |
| Video | `StreamingProvider` | api.video / Mux, self-hosted MediaMTX |
| eID | OIDC via Zitadel | Criipto/Signicat broker for BankID/Freja |
| Accounting | `AccountingExport` | SIE file export, Fortnox API |
| Federation | `FederationExport` | IdrottOnline (LOK, members) |
