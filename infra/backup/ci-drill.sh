#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Backup drill (CI job "backup"; also runnable locally after
# `pnpm dev:services --backup` and `pnpm db:reset --scenario minimal`):
#
#   full backup → write row A and a profile view → archive WAL → note time T
#   → erase a person, anonymise the viewer in the club's profile view log
#   (P1.12) and write row B → export the ledgers → archive WAL → destroy the
#   PostgreSQL volume → restore to T (point in time) → A present, B absent,
#   the erased person erased again and the viewer anonymised again by the
#   ledger replay → full backup → pnpm ops:verify-backup (latest backup and
#   WAL into a temporary container)
#
# All of it against storage with object lock (the service "object-lock",
# Versity S3 Gateway; Garage has none), S.1 part C: the backups with the
# ledger export, the file replica and the audit stream the worker writes. The
# production credentials then try, and must fail, to delete versions of each
# and to loosen the locks; the verification compares the audit log with the
# stream, also across the restore, and must fail when an audit event has been
# deleted from the database and the ledger export is hidden.
#
# The vault (ADR 0074): the server writes a run with a key that may do nothing
# else, the run is read back and restored with the private key and a reader's
# key, and one that has been written over is found and read as it was.
#
# Leaves PostgreSQL archiving to the drill's storage: `pnpm dev:services
# --backup` points a local environment back at Garage. Needs the worker built
# (`pnpm --filter @laganda/worker build`).
#
# DRILL_COMPOSE overrides the docker compose command (another project).
set -euo pipefail
cd "$(dirname "$0")/../.."

project=${COMPOSE_PROJECT_NAME:-laganda}
read -r -a dc <<<"${DRILL_COMPOSE:-docker compose --project-name $project --file infra/docker/compose.yml --file infra/docker/compose.dev.yml --env-file .env.local --profile backup --profile drill}"
db_user=$(grep -E '^POSTGRES_USER=' .env.local | cut -d= -f2-)

sql() {
  "${dc[@]}" exec -T postgres psql -X -q -At -v ON_ERROR_STOP=1 -U "$db_user" -d laganda -c "$1"
}
step() {
  echo "::group::$1"
}
fail() {
  echo "::error::$1"
  exit 1
}

setting() {
  grep -E "^$1=" .env.local | tail -n 1 | cut -d= -f2-
}

# These override .env.local for docker compose, the operator tools and the worker.
export DRILL_S3_PORT=${DRILL_S3_PORT:-7070}
export DRILL_ROOT_ACCESS_KEY_ID=drill-root
export DRILL_ROOT_SECRET_ACCESS_KEY=only-for-the-drill
export DRILL_ROOT_ACCESS_KEY=$DRILL_ROOT_ACCESS_KEY_ID DRILL_ROOT_SECRET_KEY=$DRILL_ROOT_SECRET_ACCESS_KEY
BACKUP_S3_ENDPOINT=locked.$(setting APP_DOMAIN)
export BACKUP_S3_ENDPOINT BACKUP_S3_REGION=drill BACKUP_S3_BUCKET=drill-backups
export BACKUP_ENABLED=true BACKUP_INITIAL_FULL=false
export FILES_REPLICA_S3_ENDPOINT=http://object-lock:7070 FILES_REPLICA_S3_REGION=drill
export FILES_REPLICA_S3_BUCKET=drill-files-replica
export OPS_FILES_REPLICA_S3_ENDPOINT=http://127.0.0.1:$DRILL_S3_PORT
export AUDIT_STREAM_S3_ENDPOINT=http://127.0.0.1:$DRILL_S3_PORT AUDIT_STREAM_S3_REGION=drill
export AUDIT_STREAM_S3_BUCKET=drill-audit-stream
# Everything is minutes old in the drill: the comparison allows no lag.
export AUDIT_STREAM_MAX_LAG_MINUTES=0

export BACKUP_VAULT_S3_ENDPOINT=http://object-lock:7070 BACKUP_VAULT_S3_REGION=drill
export BACKUP_VAULT_S3_BUCKET=drill-vault BACKUP_VAULT_S3_URI_STYLE=path
export BACKUP_VAULT_S3_ACCESS_KEY_ID=drill-vault-writer BACKUP_VAULT_S3_SECRET_ACCESS_KEY=may-only-write
export DRILL_VAULT_READER_ACCESS_KEY_ID=drill-vault-reader DRILL_VAULT_READER_SECRET_ACCESS_KEY=may-only-read
export OPS_BACKUP_VAULT_S3_ENDPOINT=http://127.0.0.1:$DRILL_S3_PORT
# The private key stays here, as it would on the operator's own machine.
vault_key=$(mktemp)
trap 'rm -f "$vault_key"' EXIT
docker run --rm "${OPS_BACKUP_IMAGE:-laganda/postgres:18.6-backup}" age-keygen -pq >"$vault_key" 2>/dev/null
BACKUP_VAULT_RECIPIENTS=$(sed -n 's/^# public key: //p' "$vault_key")
export BACKUP_VAULT_RECIPIENTS

storage() {
  node packages/ops/src/drill-storage.ts "$1"
}

# The real worker, with one audit:stream job, until every event is in the stream.
stream_audit_events() {
  local log pid done=""
  log=$(mktemp)
  (
    set -a
    # shellcheck disable=SC1091
    . <(grep -vE '^(BACKUP|FILES|AUDIT_STREAM|OPS)_' .env.local)
    AUDIT_STREAM_S3_ACCESS_KEY_ID=$(setting AUDIT_STREAM_S3_ACCESS_KEY_ID)
    AUDIT_STREAM_S3_SECRET_ACCESS_KEY=$(setting AUDIT_STREAM_S3_SECRET_ACCESS_KEY)
    set +a
    cd apps/worker
    exec node --enable-source-maps ./dist/main.js
  ) >"$log" 2>&1 &
  pid=$!
  for _ in $(seq 1 60); do
    if grep -q "worker started" "$log"; then
      sql "SELECT graphile_worker.add_job('audit:stream', job_key => 'drill')" >/dev/null
      done=$(sql "SELECT NOT EXISTS (SELECT 1 FROM audit.events e, ops.audit_stream s WHERE (e.tx, e.id) > (s.tx, s.event_id))")
      [ "$done" = "t" ] && break
    fi
    sleep 1
  done
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  if [ "$done" != "t" ]; then
    tail -n 50 "$log"
    fail "the audit events did not reach the stream"
  fi
  sql "SELECT events || ' events in the audit stream' FROM ops.audit_stream"
}

step "Storage with object lock"
"${dc[@]}" rm --force --stop --volumes object-lock
docker volume rm --force "${project}_object-lock-data" >/dev/null
"${dc[@]}" up --detach object-lock
"${dc[@]}" up --detach caddy
storage setup
"${dc[@]}" up --detach --wait postgres backup
pnpm --silent ops:object-lock
# A new, empty bucket: the stream starts over (infra/backup/README.md, "Audit stream").
sql "UPDATE ops.audit_stream SET tx = '0', event_id = '00000000-0000-0000-0000-000000000000', events = 0"
echo "::endgroup::"

step "Full backup"
pnpm --silent ops:backup full
echo "::endgroup::"

step "Write after the full backup, archive the WAL, note the restore point"
row_a=$(sql "SELECT uuidv7()")
row_b=$(sql "SELECT uuidv7()")
sql "INSERT INTO people (id, given_name, family_name) VALUES ('$row_a', 'Drill', 'Written after the full backup')"
view_club=$(sql "SELECT id FROM clubs ORDER BY id LIMIT 1")
viewer=$(sql "SELECT id FROM people WHERE anonymized_at IS NULL AND given_name <> '' AND id <> '$row_a' ORDER BY id DESC LIMIT 1")
view=$(sql "INSERT INTO profile_views (club_id, viewed_person_id, viewer_person_id, viewer_kind, surface, protected, day, first_viewed_at, last_viewed_at) VALUES ('$view_club', '$row_a', '$viewer', 'person', 'profile', true, current_date, now(), now()) RETURNING id")
"${dc[@]}" exec -T backup laganda-backup check
sleep 2
target=$(sql "SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
sleep 2
echo "restore point: $target"
echo "::endgroup::"

step "Erase a person and write more after the restore point"
person=$(sql "SELECT id FROM people WHERE anonymized_at IS NULL AND given_name <> '' AND id <> '$row_a' ORDER BY id LIMIT 1")
[ -n "$person" ] || fail "no person to erase in the seeded data"
sql "SELECT privacy.erase_person('$person', 'drill')" >/dev/null
sql "SELECT privacy.anonymize_profile_views('$viewer', '$view_club', true)" >/dev/null
sql "INSERT INTO people (id, given_name, family_name) VALUES ('$row_b', 'Drill', 'Written after the restore point')"
"${dc[@]}" exec -T backup laganda-backup ledger-export
"${dc[@]}" exec -T backup laganda-backup check
stream_audit_events
echo "::endgroup::"

step "Replicate a file, then delete it at the source"
source_file() {
  "${dc[@]}" exec -T -e KEY="$(setting S3_ACCESS_KEY_ID)" -e SECRET="$(setting S3_SECRET_ACCESS_KEY)" backup sh -c '
    export RCLONE_CONFIG_APP_TYPE=s3 RCLONE_CONFIG_APP_PROVIDER=Other \
      RCLONE_CONFIG_APP_ENDPOINT="$FILES_SOURCE_S3_ENDPOINT" RCLONE_CONFIG_APP_REGION="$FILES_SOURCE_S3_REGION" \
      RCLONE_CONFIG_APP_ACCESS_KEY_ID="$KEY" RCLONE_CONFIG_APP_SECRET_ACCESS_KEY="$SECRET"
    rclone --config /dev/null --s3-no-check-bucket '"$1"' "app:$FILES_SOURCE_S3_BUCKET/'"$2"'"'
}
echo "replicated file" | source_file rcat drill/file.txt
# Stored in parts (no MD5 for the locked replica), and one that must not be replicated.
echo "replicated in parts" | source_file "rcat --s3-upload-cutoff 0 --streaming-upload-cutoff 0" drill/parts.txt
echo "temporary" | source_file rcat exports/drill.csv
pnpm --silent ops:backup files
missing=$(printf 'drill/file.txt\ndrill/parts.txt\nexports/drill.csv\n' | "${dc[@]}" exec -T backup laganda-backup files-check)
[ "$missing" = "exports/drill.csv" ] || fail "missing in the replica: ${missing:-none, not even the temporary file}"
# (The drill's key is new every time, so the first run sends everything.)
vault_files() {
  "${dc[@]}" exec -T backup sh -c 'cat "$(ls -t /var/lib/laganda-vault/files-* | head -n 1)"' | wc -l
}
pnpm --silent ops:backup vault
[ "$(vault_files)" -ge 2 ] || fail "the vault did not get the files"
sent=$(vault_files)
echo "one more" | source_file rcat drill/later.txt
pnpm --silent ops:backup vault
[ "$(vault_files)" -eq $((sent + 1)) ] || fail "the vault got more than the new file"
for file in drill/file.txt drill/parts.txt drill/later.txt exports/drill.csv; do source_file deletefile "$file"; done
pnpm --silent ops:backup files
[ -n "$(echo drill/file.txt | "${dc[@]}" exec -T backup laganda-backup files-check)" ] \
  || fail "the deletion did not reach the replica"
echo "::endgroup::"

step "Attack the copies with the production credentials"
storage attack
echo "::endgroup::"

# As on the operator's machine: the reader's key and the private key.
verify_vault() {
  BACKUP_VAULT_S3_ACCESS_KEY_ID=$DRILL_VAULT_READER_ACCESS_KEY_ID \
    BACKUP_VAULT_S3_SECRET_ACCESS_KEY=$DRILL_VAULT_READER_SECRET_ACCESS_KEY \
    pnpm --silent ops:verify-vault --identity "$vault_key" "$@"
}
step "Restore from the vault, also when a run has been written over"
report=$(mktemp)
verify_vault --files all | tee "$report"
grep -qE "^✔ files +passed" "$report" || fail "the vault's files were not read back"
# The contact list: readable with the private key only, and in no file (P3.26).
contacts=$(BACKUP_VAULT_S3_ACCESS_KEY_ID=$DRILL_VAULT_READER_ACCESS_KEY_ID \
  BACKUP_VAULT_S3_SECRET_ACCESS_KEY=$DRILL_VAULT_READER_SECRET_ACCESS_KEY \
  pnpm --silent ops:contact-list --identity "$vault_key")
[ "$(head -n 1 <<<"$contacts")" = "club,name,email,phone,note" ] || fail "the contact list was not read back"
[ -z "$("${dc[@]}" exec -T backup sh -c 'find / -xdev -name "contacts.csv*" 2>/dev/null')" ] \
  || fail "the contact list was left on the server's disk"
sleep 2
before=$(date -u +%Y-%m-%dT%H:%M:%SZ)
sleep 2
storage overwrite-vault
if verify_vault --files 20 >"$report"; then fail "a run that was written over passed"; fi
grep -E "^✘ vault" "$report" || fail "the damaged run is not reported"
verify_vault --files 20 --as-of "$before"
echo "::endgroup::"

step "Destroy the PostgreSQL volume"
"${dc[@]}" stop backup postgres
"${dc[@]}" rm --force backup postgres
docker volume rm "${project}_postgres-data"
echo "::endgroup::"

step "Point-in-time restore to $target"
pnpm --silent ops:restore --time "$target" --yes --no-backup
echo "::endgroup::"

step "Check the restored data"
[ "$(sql "SELECT count(*) FROM people WHERE id = '$row_a'")" = "1" ] || fail "row written after the full backup is missing"
[ "$(sql "SELECT count(*) FROM people WHERE id = '$row_b'")" = "0" ] || fail "row written after the restore point is present"
[ "$(sql "SELECT count(*) FROM privacy.deletion_ledger WHERE person_id = '$person'")" = "1" ] \
  || fail "the erased person is not in the restored deletion ledger"
[ "$(sql "SELECT given_name = '' AND anonymized_at IS NOT NULL FROM people WHERE id = '$person'")" = "t" ] \
  || fail "the erased person has personal data again"
[ "$(sql "SELECT count(*) FROM audit.events WHERE resource_id = '$person' AND action = 'person.erased' AND request_id = 'privacy:ledger-replay'")" = "1" ] \
  || fail "the person was not erased by the ledger replay"
[ "$(sql "SELECT count(*) FROM privacy.unerased_people()")" = "0" ] || fail "erased people with personal data"
[ "$(sql "SELECT viewer_person_id IS NULL AND anonymized_at IS NOT NULL FROM profile_views WHERE id = '$view'")" = "t" ] \
  || fail "the viewer is named again in the club's profile view log"
[ "$(sql "SELECT count(*) FROM privacy.anonymization_ledger WHERE person_id = '$viewer' AND club_id = '$view_club'")" = "1" ] \
  || fail "the anonymisation is not in the restored anonymisation ledger"
echo "A present, B absent, erased person erased again and the viewer anonymised again by the ledger replay."
echo "::endgroup::"

step "Runbook 1: extract one club's rows"
club=$(sql "SELECT id FROM clubs ORDER BY id LIMIT 1")
"${dc[@]}" exec -T postgres install -d -o postgres -m 0700 /tmp/club-export
"${dc[@]}" exec -T postgres psql -X -q -U "$db_user" -d laganda -v club="$club" -v dir=/tmp/club-export \
  <infra/backup/runbooks/export-club.sql
files=$("${dc[@]}" exec -T postgres sh -c 'ls /tmp/club-export | wc -l')
clubs=$("${dc[@]}" exec -T postgres sh -c 'wc -l < /tmp/club-export/clubs.csv')
[ "$files" -ge 5 ] && [ "$clubs" -eq 2 ] || fail "club export: $files files, clubs.csv has $clubs lines"
"${dc[@]}" exec -T postgres rm -rf /tmp/club-export
echo "exported $files tables of club $club"
echo "::endgroup::"

step "Stream the restored database's audit events, full backup"
stream_audit_events
pnpm --silent ops:backup full
echo "::endgroup::"

report=$(mktemp)
pnpm --silent ops:verify-backup | tee "$report"
for check in ledger-export audit-stream object-lock object-lock-replica object-lock-audit-stream object-lock-vault; do
  grep -qE "^✔ $check +passed" "$report" || fail "the verification did not pass $check"
done
grep -q "only in the stream since a recorded restore" "$report" \
  || fail "the events lost in the restore are not reported"

step "An audit event deleted from the database, the ledger export hidden: the verification fails"
gone=$(sql "DELETE FROM audit.events WHERE id = (SELECT id FROM audit.events WHERE action = 'person.erased' ORDER BY id DESC LIMIT 1) RETURNING id")
stream_audit_events # the first verification's own event
"${dc[@]}" exec -T backup laganda-backup check
storage hide-ledger
if pnpm --silent ops:verify-backup --no-record >"$report"; then
  cat "$report"
  fail "the verification passed"
fi
cat "$report"
grep -qE "^✘ ledger-export +failed: no deletion ledger" "$report" || fail "the missing ledger export is not reported"
grep -qE "^✘ audit-stream +failed: 1 events missing from the database \\($gone\\)" "$report" \
  || fail "the deleted audit event is not reported"
# Any version of the ledger is still there; the next export makes it current again.
"${dc[@]}" exec -T backup laganda-backup ledger-export
storage attack
echo "::endgroup::"
