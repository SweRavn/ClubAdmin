# S.1 — Security before launch

## Context
Read first: `CLAUDE.md`, `docs/security.md` (threat model, "Identity",
"Rate limits"), ADR 0005 (identity, Zitadel), ADR 0018 (self sign-up of
club managers), ADR 0032 (joining and transactional email), ADR 0041
(privacy, deletion ledger), `docs/operations/backup-restore.md`
("Protection against breach and ransomware", "Erasure and immutable
backups"), `infra/backup/README.md` and its runbooks.

What exists already:

- **Identity.** Zitadel v4 (`infra/docker/compose.yml`) with the built-in
  login UI v1 (Swedish texts, ADR 0005), self-registration with email
  verification, the password-length and lockout policies
  (`infra/zitadel/clubadmin.json`, applied by `pnpm auth:configure`,
  `packages/devtools/src/zitadel.ts`). No breached-password check
  ([#1](https://github.com/SweRavn/ClubAdmin/issues/1)).
- **Anti-abuse.** Per-IP limits on `/auth/*` and first logins (Valkey,
  failing closed), per-IP limits on the public invitation lookup, and the
  per-account "joining" budget (`RATE_LIMIT_JOINING_MAX` per hour) on club
  search, join requests, invitation acceptance and club creation (P1.1).
  No challenge on suspicious traffic and no per-email-domain limit on club
  creation ([#15](https://github.com/SweRavn/ClubAdmin/issues/15)).
  `DEPLOYMENT_MODE` (`hosted` or `self_hosted`) tells the hosted service
  apart.
- **Backups.** The backup sidecar (`infra/backup/bin/clubadmin-backup`):
  pgBackRest to an object-locked bucket, `files` replicating the files
  bucket to a replica at a second provider with rclone, `ledger-export`
  copying the deletion ledger (IDs only) next to the backups;
  `pnpm ops:verify-backup` and `pnpm ops:object-lock`
  (`packages/ops/src/verify.ts`, `object-lock.ts`); the CI drill
  `infra/backup/ci-drill.sh`. Missing: object lock on the replica, the
  audit stream to append-only storage, and the ledger export's check on the
  locked target ([#21](https://github.com/SweRavn/ClubAdmin/issues/21)).

This is "Fas S" in `docs/roadmap.md`: it closes known gaps and adds no
features. It is infrastructure-heavy, so it uses **Scope** sections like
the Phase 0 prompts. Three parts, each one reviewable commit series; they
may be built in any order.

**Part A is built** (2026-12-22): login UI v2 and the breached-password
check, as the amendments to ADR 0005 describe. **Part B is built**
(2026-12-22): the amendment to ADR 0018 says how, and why the puzzle is our
own code instead of a library. **Part C is built** (2026-12-22): the
amendment to ADR 0041. The drill uses Versity S3 Gateway (Apache-2.0).

## Decided by the maintainer (2026-12-13)

- Security is its own phase before launch (not inside Phase 3), at the
  latest before P3.16 deploys to production.
- **Breached passwords fail open:** when the Have I Been Pwned range API
  does not answer in time or answers with an error, the password is
  accepted, the miss is logged (no password, no hash prefix, no account
  email: the reason and the account ID when there is one) and counted in a
  metric, and an alert fires when misses persist. An outage at a third
  party must never stop registration or a password reset.

## Scope

### Part A — Breached passwords (#1)

1. **Find the hook first.** Zitadel v4 has Actions v2 (targets called over
   HTTP on request, response, event and function executions) and the older
   JavaScript Actions. Establish, against the version we run and the login
   UI v1, which hook sees the new password before it is stored on each of
   the three paths: self-registration, password change (the user's own
   and an administrator's) and password reset. Write what you find in
   ADR 0005. If a path has no such hook with login UI v1, stop and ask the
   maintainer (label `decision-needed`) before choosing between the
   options you found (for example the login UI v2, which needs its own
   Swedish texts, #3); do not weaken another path to make it fit.
2. **The check** runs in our code, not in a script embedded in Zitadel:
   a small internal endpoint (in the API, or a dedicated route the worker
   serves; not reachable from the internet, authenticated with Zitadel's
   signed target payload or a shared secret from the environment) that
   receives the password, computes SHA-1, sends only the first five hex
   characters to `https://api.pwnedpasswords.com/range/<prefix>` with
   `Add-Padding: true`, compares the suffixes locally and answers allow or
   deny. The password and the full hash are never logged, stored, put in a
   job, an outbox payload or an error message (tests). Timeout about 2 s;
   on a timeout or error: allow and log per the decision above.
   Range responses may be cached in Valkey for a short time (hours) keyed
   by prefix.
3. **Refusal text:** the user sees a translated message (sv, en, nb) in
   the login UI saying the password has appeared in a known data breach
   and asking for another one; no count of how often.
4. **Configuration:** `PASSWORD_BREACH_CHECK` (`on`/`off`, default `on`;
   `off` for air-gapped self-hosting), the API's base URL configurable for
   tests. `.env.example`, `pnpm auth:configure` sets up the target and
   execution idempotently, `pnpm dev:doctor` reports the check's state.
5. **Network:** the API host for pwnedpasswords goes on the documented
   outbound allow list (`docs/security.md`, "Outbound fetching and watches").

### Part B — Anti-abuse on sign-up and joining (#15)

1. **Challenge on suspicious traffic.** A proof-of-work challenge (a
   library on the licence allow list, no third-party CAPTCHA, no cookies
   or tracking beyond the challenge itself) is required on club creation,
   join requests, invitation acceptance and the public invitation lookup
   when the request is suspicious: the IP or the account is over a soft
   threshold below the hard limits that exist today, the account was
   created in the last hour, or the IP range is in an operator-maintained
   list. Not suspicious: no challenge, no extra round trip. The web form
   solves it in the browser (still works without JavaScript by falling
   back to the hard limits only, with a translated explanation), the app
   solves it natively (MIT or Apache-licensed code only, `docs/licensing.md`).
   The difficulty and thresholds are configurable; verified solutions are
   single-use (Valkey) and expire within minutes.
2. **Per-email-domain limit on club creation** on the hosted service only
   (`DEPLOYMENT_MODE=hosted`): at most N clubs created per login-email
   domain per day, counted in Valkey under a keyed hash of the domain (the
   domain is never logged in the clear, since a personal domain identifies
   a person). Large public mail providers have a higher limit from a
   configurable list. Over the limit: `429` problem details with a
   translated text and a way to contact the operators.
3. Both are measured (metrics for challenges issued, solved, failed and
   domain-limit refusals) and documented in `docs/security.md`, "Rate
   limits", and ADR 0018 (amended: built).

### Part C — Ransomware protection completed (#21)

1. **Object lock on the file replica.** The replica bucket is created with
   versioning and object lock in compliance mode, retention at least as
   long as the backup retention (`BACKUP_RETENTION_DAYS`). rclone keeps syncing; a deletion on the source becomes a
   delete marker on the replica and the locked version stays. The local
   Garage has no object lock (`ops:object-lock` reports `not-available`
   there), so the checks are tested with stubbed bucket configurations,
   and the CI drill proves the locks against an S3 implementation that has
   them (choose one on the licence allow list, run only in the drill, and
   say in the PR which).
   `pnpm ops:object-lock` checks the replica as it checks the backup
   bucket (lock enabled, mode compliance, retention ≥ the configured
   minimum) and fails otherwise.
2. **Audit stream to append-only storage.** Audit events are also written,
   IDs only (event ID, type, club ID, actor and subject IDs, time, no
   payload fields that carry personal data), to an object-locked bucket
   at the backup provider, with credentials production cannot use to
   delete. Written in batches by the worker from the audit table in order
   (a cursor kept in the database, at-least-once, the event ID makes a
   repeat harmless), lagging at most a few minutes; a metric and an
   alert for lag. `ops:verify-backup` compares the stream with the
   restored database's audit events up to the backup time and reports
   events missing from either side.
3. **Deletion ledger on the locked target, checked.** `ledger-export`
   writes to the same object-locked target as the database backups (its
   own prefix), at least after every backup. `ops:verify-backup` fails
   when the newest ledger export is missing on the locked target or is
   older than the newest backup.
4. **The CI drill** (`infra/backup/ci-drill.sh`) covers all three: tries
   and fails to delete a replica object version, a stream object and a
   ledger export with the production credentials, and checks the new
   `ops:verify-backup` results.
5. Remove the "Gaps known" paragraph from
   `docs/operations/backup-restore.md`; update the restore runbooks
   where the replica's versions or the audit stream are used, and the
   architecture table's "Audit stream" row.

## Privacy and security

- Part A sends five hex characters of a SHA-1 hash to a third party and
  nothing else; that is documented in `docs/gdpr.md` (no personal data
  leaves the system) and the privacy notice needs no change.
- Part B stores no personal data: counters under keyed hashes with a TTL.
- Part C's stream carries IDs only; erased people stay as IDs, which the
  deletion ledger already treats as not personal data (ADR 0041). The
  stream's retention is the audit retention; a later erasure does not
  touch it (it holds no names).
- Audit events: `security.breach_check.unavailable` is a metric and a log
  line, not an audit event; operators' changes to the suspicious-IP list
  are audited.

## Acceptance criteria
- [x] Registering, changing and resetting a password to a known breached
  password is refused, in an e2e test against the local Zitadel (Playwright,
  real login), with a stubbed range API; a strong password passes.
- [x] With the range API stubbed to time out, the password is accepted, a
  log line without the password or prefix is written and the miss metric
  grows (test).
- [x] No test or log output contains a password, a hash or a hash prefix
  (a test greps the captured logs).
- [x] Suspicious requests to the four joining routes need a solved
  challenge; others do not (integration tests, both web and the API the
  app uses); a solution cannot be reused.
- [x] Club creation over the per-domain limit gets `429` on the hosted
  mode and is not limited per domain when self-hosted (tests).
- [x] `ops:object-lock` fails for an unlocked replica and passes for a
  locked one; `ops:verify-backup` fails without a fresh ledger export on
  the locked target and reports gaps in the audit stream; the CI drill
  proves production credentials cannot delete any of them.
- [x] Request budgets unchanged for routes without a challenge.
- [x] Translations complete in sv, en and nb.
- [x] Docs: ADR 0005, 0018 and 0041 amended, `docs/security.md`,
  `docs/gdpr.md`, `docs/operations/backup-restore.md`,
  `docs/architecture.md`, `.env.example`; #1, #15 and #21 closed by the
  commits that complete them.

## Out of scope
- Passkeys-only accounts, stricter password policies or forcing existing
  users with breached passwords to change them (a later decision; the
  check runs when a password is set).
- A web application firewall or bot detection from a third party.
- Moving to the login UI v2 unless part A's first step makes it the
  maintainer's choice.
