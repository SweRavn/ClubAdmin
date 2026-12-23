-- The vault (ADR 0074): a copy of the backups the server can write but
-- neither read nor delete. Its runs are recorded like the others.
-- Added NOT VALID, then validated (existing rows already satisfy it).
ALTER TABLE ops.backup_runs ADD CONSTRAINT backup_runs_kind_known
  CHECK (kind IN ('full', 'diff', 'incr', 'monthly', 'files', 'ledger', 'vault')) NOT VALID;
ALTER TABLE ops.backup_runs DROP CONSTRAINT backup_runs_kind_check;
--> statement-breakpoint
ALTER TABLE ops.backup_runs VALIDATE CONSTRAINT backup_runs_kind_known;
