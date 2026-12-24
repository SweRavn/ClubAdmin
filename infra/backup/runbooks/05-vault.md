# Runbook 5: restore from the vault

When the backups in the other buckets are gone, damaged or cannot be trusted
(ADR 0074). You lose at most the time since the last run (a day).

**You need:** a machine you trust with Docker and this repository, one of the
private keys, a key to the vault's bucket that may read, and the copy of
`.env` from outside the server.

1. In a new shell on that machine (never on the old server):

   ```sh
   export BACKUP_VAULT_S3_ENDPOINT=… BACKUP_VAULT_S3_REGION=… BACKUP_VAULT_S3_BUCKET=…
   export BACKUP_VAULT_S3_ACCESS_KEY_ID=…       # the reader's key
   export BACKUP_VAULT_S3_SECRET_ACCESS_KEY=…
   ```

2. Choose the run. After a breach: one from before it began, read as the
   bucket was then (`--as-of`), since the server's key may have written over
   later ones.

   ```sh
   pnpm ops:verify-vault --identity key.txt --run 20261223T034000Z --as-of 2026-12-23T04:30:00Z
   ```

3. Install the new server (`docs/operations/production.md`) with the saved
   `.env` and stop the apps and Zitadel:

   ```sh
   docker compose … stop api worker web updates zitadel zitadel-login
   ```

4. Read the run into a directory on the new server's disk, from your machine
   or with the private key only for as long as this takes:

   ```sh
   docker run --rm --env-file vault.env -e BACKUP_VAULT_IDENTITY_FILE=/identity \
     -v "$PWD/key.txt:/identity:ro" -v /srv/vault:/vault \
     laganda/postgres:18.6-backup laganda-vault fetch 20261223T034000Z /vault/run
   ```

5. Load both databases (the installation has created empty ones and the roles):

   ```sh
   docker cp /srv/vault/run laganda-postgres-1:/tmp/run
   docker exec laganda-postgres-1 sh -c '
     for db in laganda zitadel; do
       pg_restore -U "$POSTGRES_USER" -d postgres --clean --if-exists --create --exit-on-error /tmp/run/$db.dump
     done; rm -rf /tmp/run'
   ```

6. Put the files back: copy `/srv/vault/run/files` to the files bucket with
   rclone and the application's key.
7. Erase again everyone in the ledger, also those erased after the run:

   ```sh
   pnpm ops:replay-ledger     # reads the ledger exported next to the backups, if it is there
   ```

   If only the vault is left, take `ledger.json` from the **newest** run.
8. Run `scripts/install.sh` again (it applies migrations and Zitadel's
   configuration), `scripts/smoke.sh`, take a full backup and run
   `pnpm ops:verify-backup`.
9. Delete `/srv/vault` and the private key from any machine it was copied to.
   After a breach, follow [runbook 4](04-breach.md) for the keys.
