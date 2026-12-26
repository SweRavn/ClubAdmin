# Backups

PostgreSQL backups with pgBackRest, replication of the files bucket with
rclone, an export of the deletion ledger, and the restore tooling. The
design and targets are in
[`docs/operations/backup-restore.md`](../../docs/operations/backup-restore.md)
(ADR 0014, ADR 0030); restores are in [`runbooks/`](runbooks/README.md).

## What runs where

| Part | Where | What |
|---|---|---|
| `Dockerfile` | image `laganda/postgres:18.6-backup` | PostgreSQL 18 (Alpine) with pgBackRest and rclone. Used by the `postgres` service and the `backup` sidecar. |
| `bin/laganda-pgbackrest-archive-push` | PostgreSQL's `archive_command` | Pushes each WAL segment to both repositories (`archive_timeout` 300 s: RPO ≤ 5 minutes). Discards segments unless `BACKUP_ENABLED=true`. |
| `bin/laganda-pgbackrest` | both | pgBackRest with its configuration from the `BACKUP_*` variables (no configuration file). |
| `bin/laganda-backup` | `backup` sidecar (profile `backup`) | Schedules (busybox cron), backups, file replication, ledger export, restores. `laganda-backup help` lists the commands. |
| `bin/laganda-vault` | `backup` sidecar; the operator's machine to read | The vault: a daily copy the server can only write ([below](#the-vault)). |
| `packages/ops` | operator's machine or CI | `pnpm ops:verify-backup`, `ops:restore`, `ops:replay-ledger`, `ops:backup`, `ops:object-lock`. |
| `ci-drill.sh` | CI job "backup" | The whole cycle, see below. |
| `apps/worker` (`audit:stream`) | the worker | Writes audit events, IDs only, to the locked audit stream bucket. |
| `prometheus-alerts.yml` | your Prometheus | Example alert rules for the worker's backup metrics. |

Schedules (UTC, configurable):

| Job | Default | Repository |
|---|---|---|
| Full backup | Sunday 02:00 (`BACKUP_SCHEDULE_FULL`) | repo1 |
| Differential backup | Monday–Saturday 02:00 (`BACKUP_SCHEDULE_DIFF`) | repo1 |
| Monthly full backup | 1st of the month 03:30 (`BACKUP_SCHEDULE_MONTHLY`) | repo2 |
| File replication and ledger export | hourly at :17 (`BACKUP_SCHEDULE_FILES`) | files replica, backup bucket |
| Vault, when configured | daily 03:40 (`BACKUP_SCHEDULE_VAULT`) | the vault's bucket |
| Audit stream | every other minute (the worker) | audit stream bucket |
| WAL | continuously, at least every 5 minutes with activity | repo1 and repo2 |

Retention: repo1 keeps full backups (and the WAL between them) so that every
point of the last `BACKUP_RETENTION_DAYS` (35) days can be restored; repo2
keeps the last `BACKUP_MONTHLY_RETENTION` (12) monthly backups. Every run
is recorded in `ops.backup_runs`, with the row counts of the key tables at
its start (`ops.key_table_counts()`), which a verification compares with.

The replication leaves out files the application itself deletes within days
(`exports/`, `imports/`, `data-exports/`, `uploads/pictures/`,
`uploads/training-pictures/`, `uploads/hosting/`, `public-uploads/`): nobody
restores them, and the lock would keep the personal data in them for weeks.

## Settings

All settings are environment variables (`.env.example`). Secrets can come
from files instead: `BACKUP_CIPHER_PASS_FILE`, `BACKUP_S3_SECRET_ACCESS_KEY_FILE`
and so on, for Docker secrets or a secret manager's agent.

| Variable | Meaning |
|---|---|
| `BACKUP_ENABLED` | `true` to archive WAL and run the sidecar. |
| `BACKUP_S3_ENDPOINT` | `host[:port]` of the S3 API. HTTPS only. |
| `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_PATH` | Where the repositories live (`<path>/repo1`, `<path>/repo2`, `<path>/deletion-ledger/`). |
| `BACKUP_S3_URI_STYLE` | `host` (virtual-hosted, most providers) or `path`. |
| `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | Backup credentials: not the application's. |
| `BACKUP_S3_VERIFY_TLS`, `BACKUP_S3_CA_FILE` | TLS verification (only development turns it off). |
| `BACKUP_CIPHER_PASS` | Encrypts the repositories (AES-256-CBC, client-side). |
| `BACKUP_RETENTION_DAYS`, `BACKUP_MONTHLY_RETENTION`, `BACKUP_MONTHLY` | Retention; `BACKUP_MONTHLY=false` turns repo2 off. |
| `BACKUP_PROCESS_MAX` | pgBackRest processes (default 2, so backups do not compete with the API). |
| `FILES_SOURCE_S3_*` | The application's files bucket, with read-only credentials. |
| `FILES_REPLICA_S3_*` | The bucket at the second provider (versioning and object lock on). |
| `BACKUP_VAULT_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_URI_STYLE`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` | The vault's bucket and a key that may only write. Empty: no vault. |
| `BACKUP_VAULT_RECIPIENTS` | age public keys, comma-separated; at least two. |
| `AUDIT_STREAM_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` | The audit stream's bucket at the backup provider, with its own key. Read by the worker and the operator tools; empty: no stream. |
| `AUDIT_RETENTION_MONTHS` | How long the audit log is kept; the stream's lock must last as long. |
| `AUDIT_STREAM_MAX_LAG_MINUTES` | Events younger than this may be missing from the stream in a verification (default 15). |
| `BACKUP_INITIAL_FULL` | Take a full backup when the sidecar starts and none exists (default true). |

The operator tools also read `DATABASE_ADMIN_URL` (superuser of production;
the restored copy has the same roles), `OPS_DOCKER_NETWORK` (network for
the temporary containers, default `laganda_backend` when it exists),
`OPS_BACKUP_IMAGE` and, in development only, `OPS_FILES_REPLICA_S3_ENDPOINT`
(the replica as reached from the host).

## Development

```sh
pnpm dev:services --backup   # sets BACKUP_ENABLED=true in .env.local, starts the sidecar
pnpm dev:logs backup
pnpm ops:backup full
pnpm ops:verify-backup
```

In development the repositories are in Garage's `laganda-backups` bucket,
reached over HTTPS through Caddy as `s3.laganda.localhost` inside the Docker
network, the file replica is the `laganda-files-replica` bucket and the
audit stream `laganda-audit-stream`. The backup and audit stream keys
(separate from the application's) are created by `pnpm dev:services`.

`bash infra/backup/ci-drill.sh` runs the CI drill against the local services
(after `pnpm db:reset --scenario minimal`): full backup, a row written, the
restore point noted, a person erased and another row written, the volume
destroyed, a point-in-time restore, checks that the first row is there, the
second is not, and the erased person was erased again by the ledger replay,
runbook 1's club export, a new full backup and `pnpm ops:verify-backup`.
It needs a built worker (`pnpm --filter @laganda/worker build`) and uses its
own storage with object lock, Versity S3 Gateway (compose profile `drill`,
service `object-lock`; Garage has none): it also attacks the three buckets
with production's credentials and checks that a deleted audit event and a
hidden ledger export make the verification fail. Afterwards run
`pnpm dev:services` to point the services back at Garage, and
`docker compose -p laganda --profile drill rm -sf object-lock` to stop the
drill's storage.

## Self-hosting: any S3-compatible target

1. Create a bucket at a provider other than the one running Laganda (any
   S3-compatible storage, or
   Garage at another site; Laganda depends on no particular provider,
   ADR 0011). Set the provider's region: there is no default. Turn on versioning, and object
   lock if the provider has it (below).
2. Create credentials that can read and write that bucket only. For the file
   replica: a second bucket (versioning and object lock on) and read-only
   credentials for the application's files bucket. For the audit stream: a
   third bucket and a key of its own.
3. Set the variables above in your environment (`.env` next to
   `compose.yml`), with a long random `BACKUP_CIPHER_PASS`. **Keep a copy of
   the passphrase and the S3 credentials outside the server** (password
   manager, sealed envelope): without the passphrase the backups cannot be
   read.
4. `docker compose --profile backup up -d`. The sidecar creates the
   repositories and takes the first full backup; check with
   `docker compose logs backup` and `docker compose exec backup laganda-backup info`.
5. Verify a restore regularly, for example weekly from cron on a machine
   with Docker and the same settings:

   ```cron
   # m h dom mon dow
   15 5 * * 1  cd /opt/laganda && pnpm ops:verify-backup >> /var/log/laganda-verify.log 2>&1
   ```

   `GET /api/v1/ops/backup-status` (platform operators) warns when the last
   backup is older than 24 hours or the last verified restore older than 8
   days.

## Immutability (object lock)

An attacker with control of the production server has the backup
credentials. Object lock keeps what they can reach from destroying the
backups:

- Create the three buckets **with object lock enabled** (it can only be
  chosen at creation at most providers) and versioning on.
- Default retention, **compliance mode**, at least:

  | Bucket | Days | Rights of its key |
  |---|---|---|
  | Backups (`BACKUP_S3_*`) | `BACKUP_RETENTION_DAYS` (35; longer if repo2's monthly backups must be locked for their 12 months: then a separate bucket for repo2 with 366 days) | `s3:PutObject`, `s3:GetObject`, `s3:ListBucket`, `s3:DeleteObject` |
  | File replica (`FILES_REPLICA_S3_*`) | `BACKUP_RETENTION_DAYS` | the same |
  | Audit stream (`AUDIT_STREAM_S3_*`) | as long as the audit log: `AUDIT_RETENTION_MONTHS` × 365 / 12 (24 months: 730) | `s3:PutObject`, `s3:GetObject`, `s3:ListBucket` |

  All of them also need `s3:AbortMultipartUpload`, for the check below
  `s3:GetBucketObjectLockConfiguration` and `s3:GetBucketVersioning`, and to
  read older versions back (runbooks 3 and 4) `s3:ListBucketVersions` and
  `s3:GetObjectVersion`.
- **No key in production may have** `s3:DeleteObjectVersion`,
  `s3:PutBucketObjectLockConfiguration`, `s3:PutBucketVersioning`,
  `s3:PutLifecycleConfiguration` or `s3:BypassGovernanceRetention`. A key with
  every right cannot remove what is locked, but it can loosen the bucket's
  default and leave everything written afterwards unprotected.
- `s3:DeleteObject` only adds a delete marker: pgBackRest's expiry and a file
  deleted in the application hide the object, and the locked version stays
  until its retention ends.
- A lifecycle rule removes non-current versions after the retention, so
  storage does not grow without bound.
- `pnpm ops:object-lock` (and every verification) reads each bucket's
  configuration: `active`, `insufficient` (with the reason), `inactive`,
  `not-available` when the storage has no object lock (Garage),
  `not-configured`, or `error`. It exits 0 only when all three are active.
- **Existing installation:** object lock usually cannot be turned on for a
  bucket that exists. Create new ones, point the settings at them and take a
  full backup; the next replication copies the files again. For the stream
  see below.

## The vault

The backups above are safe from an attacker's deletion, but the server can
read them: its key may, and it has the passphrase. The vault (ADR 0074) is a
third copy that it can only write. Set it up once:

1. **Two key pairs**, on your own computer, not the server
   (`age-keygen`, https://age-encryption.org, or the backup image):

   ```sh
   docker run --rm laganda/postgres:18.6-backup age-keygen -pq > laganda-vault-1.txt
   docker run --rm laganda/postgres:18.6-backup age-keygen -pq > laganda-vault-2.txt
   ```

   `-pq` makes keys that a future quantum computer cannot break either
   (X25519 with ML-KEM-768): the vault is what an attacker could copy today
   and read in ten years. The two must be of the same kind; the public key is
   about 2,000 characters.

   Keep each file in its own place (a password manager; printed in a safe).
   One is enough to read the vault. **With both lost it cannot be read by
   anyone.** The line `# public key: age1…` is what the server gets.
2. **A bucket** at another provider than production's, best also another
   account than the backups', with object lock (compliance mode) for
   `BACKUP_RETENTION_DAYS` + 31 days (66) and versioning, and a lifecycle
   rule that removes objects and non-current versions after that.
3. **Two keys to the bucket.** The server's: `s3:PutObject`,
   `s3:AbortMultipartUpload`, and for the check of the lock
   `s3:GetBucketObjectLockConfiguration` and `s3:GetBucketVersioning`.
   Not `GetObject`, `ListBucket` or any `Delete`. The reader's, kept with the
   private keys: `s3:GetObject`, `s3:GetObjectVersion`, `s3:ListBucket`,
   `s3:ListBucketVersions`. Some providers need a bucket policy for this:
   check with the server's key that reading is refused.
4. Set `BACKUP_VAULT_*` in `.env`, restart the sidecar, and write a run:
   `docker compose … exec backup laganda-backup vault`.
5. **Read it back**, on your own computer with the reader's key in the
   environment, now and every few months:

   ```sh
   pnpm ops:verify-vault --identity laganda-vault-1.txt
   ```

Every run is in `ops.backup_runs` (kind `vault`). Restoring for real:
[runbook 5](runbooks/05-vault.md). To change the keys, change
`BACKUP_VAULT_RECIPIENTS`: the next run sends every file again for the new
ones; keep the old private keys until the older runs have expired.

### The contact list

Every run also holds the clubs' managers with name, email address and phone
number (`contacts.csv`), for the day the service is down and they must be
told (ADR 0084). It goes straight from the database to `age`: never to a
file, a log or the application. Only the database's superuser, which the
sidecar uses, may run `ops.manager_contact_list()`; the API and the worker
may not. Read it on your own computer, with the reader's key to the bucket:

```sh
pnpm ops:contact-list --identity laganda-vault-1.txt
```

It is shown, not saved. `ops:verify-vault` checks it but writes it nowhere
either. Without Docker or this repository, with `rclone` and `age` (1.3 or
later) and the bucket set up as the remote `vault`:

```sh
rclone lsf vault:<bucket>/laganda/runs                       # the runs, by time
rclone cat vault:<bucket>/laganda/runs/<run>/contacts.csv.age | age -d -i laganda-vault-1.txt
```

People with a protected identity are listed without details (ADR 0022), and a
club that nobody manages as "no manager". **Without the vault, or with no
key, no list is written**; the first one after an update comes with the next
night's run. `/ops/messages` says when the last one was written, or that none is.

## Audit stream

Why and what: [`docs/operations/backup-restore.md`](../../docs/operations/backup-restore.md#audit-stream).
Set `AUDIT_STREAM_S3_*` and restart the worker: it writes the whole audit log
from the beginning, then every other minute. Watch
`laganda_audit_stream_lag_seconds`.

A new, empty bucket holds none of the older events, which a verification
reports as missing from the stream. Start over from the beginning (as the
database superuser; repeated events are harmless):

```sql
UPDATE ops.audit_stream
SET tx = '0', event_id = '00000000-0000-0000-0000-000000000000', events = 0;
```

## Keys and rotation

- `BACKUP_CIPHER_PASS` is set when a repository is created and cannot be
  changed for it. To rotate: set a new `BACKUP_PATH` (new repositories) and
  the new passphrase, take a full backup, keep the old passphrase until the
  old repositories have passed their retention, then delete them.
- S3 credentials: create the new key, update the settings, restart
  `postgres` and `backup`, run `pnpm ops:backup diff`, then revoke the old key.
- The passphrase and credentials never live on the database host in plain
  text files: they come from the environment or secret files mounted at
  runtime, and an offline copy is kept by two people.
