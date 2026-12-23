# 0074 — A backup vault the server can write but neither read nor delete

**Status:** Accepted (2026-12-23, S.2 part A). Adds to ADR 0014 and ADR 0030.

**Context.** The backups are encrypted, off site and locked (ADR 0030, S.1
part C): someone who takes over the server cannot destroy them. They can read
them, though. pgBackRest has to read its repository, so its key may
`GetObject`, and the passphrase is symmetric and on the server. Whoever has
the server therefore also gets a year of history: people who have left, and
people who have been erased. All copies are also made by one tool in one
format: a fault in it, or in the database's pages, reaches every copy.

**Decision.**

1. **A third copy, the vault**, in a bucket of its own at another provider.
   The server's key may `PutObject` and nothing else with the objects.
2. **Public-key encryption** (age, X25519; BSD-3-Clause, a program in the
   backup image, not a dependency). The server has only public keys
   (`BACKUP_VAULT_RECIPIENTS`), at least two so that losing one private key
   does not lose the vault. The private keys are never on the server; the
   script refuses one.
3. **Logical dumps**, not pages: `pg_dump` of both databases, the roles, the
   deletion ledger, the row counts and the files. Another tool and another
   format than pgBackRest's. Once a day; the five-minute RPO stays with
   pgBackRest.
4. **The files once a month in full, then only new ones.** The server cannot
   look in the vault, so it keeps a list of what it has sent; without the
   list it sends the month again. A run thus depends on objects at most a
   month older than itself: the lock is the retention plus 31 days, and a
   lifecycle rule may remove everything older.
5. **A run is complete when its manifest is there**, written last, with the
   checksum of every part.
6. **A run that has been written over is found and still readable.** The
   server's key can put a new version on top of an old one; versioning and
   the lock keep the old one. Reading checks the manifest, and `--as-of`
   reads the bucket as it was.
7. **The test is a restore** (`pnpm ops:verify-vault`): on the operator's
   machine, with the private key and a key that may only read, without the
   server. CI does it on every push, after trying to read, list and delete
   with the server's key.

**Consequences.**

- With the server taken over: the running data is lost to the attacker (as
  before), history in the vault is not. pgBackRest's repositories stay
  readable from the server; an installation that wants no history there can
  shorten `BACKUP_RETENTION_DAYS` and turn off `BACKUP_MONTHLY`, and keep the
  long history in the vault alone.
- The verification cannot run on the server and is not recorded there. The
  server's side is watched by `ops.backup_runs` (kind `vault`), the
  backup status and an alert after 26 hours.
- `.env` is not in the vault: the field encryption keys and Zitadel's master
  key are kept apart from the data they open (`docs/operations/production.md`).
- Erased people stay in the vault until its objects expire, as in the other
  backups; the ledger is replayed at every restore.

**Alternatives considered.**
- *Only taking `GetObject` from pgBackRest's key:* it does not work without
  reading (`info`, differential backups, expiry).
- *A second server that fetches:* the best separation, but another machine to
  run and patch, with read access to production.
- *restic or borg in append-only mode:* needs a server at the other end, and
  the client holds the key that decrypts.
