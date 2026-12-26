// SPDX-License-Identifier: AGPL-3.0-only
// Administrative entry point (@laganda/db/admin): bootstrap and migrations,
// for the CLI and dev tooling. Not for application code.
export {
  type AuditStreamComparison,
  type AuditStreamDatabase,
  type AuditStreamEvent,
  compareAuditStream,
} from "./audit-stream.ts";
export {
  auditStreamDatabase,
  type BackupSnapshot,
  checkRestoredDatabase,
  type CheckStatus,
  finishVerification,
  latestSnapshot,
  type LedgerEntry,
  OBJECT_KEY_COLUMNS,
  readLedger,
  recordRestore,
  replayDeletionLedger,
  type ReplayResult,
  startVerification,
  type VerificationCheck,
} from "./backup.ts";
export { bootstrap, passwordsFromEnv } from "./bootstrap.ts";
export {
  type DatabaseReport,
  LARGE_TABLE_ROWS,
  readDatabaseReport,
  type ReportOptions,
  type StatementCost,
} from "./database-report.ts";
export { type AdminQuery, recreateDatabase, withAdminConnection } from "./dev-admin.ts";
export { migrate, type MigrateResult } from "./migrate.ts";
export { appointOperator, type OperatorAppointment } from "./operator-admin.ts";
export { ROLE_PASSWORD_ENV, ROLES } from "./roles.ts";
export { addTestUser, endTestUser, listTestUsers } from "./test-users-admin.ts";
