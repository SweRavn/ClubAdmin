// SPDX-License-Identifier: AGPL-3.0-only
// @laganda/db: the only way application code reaches PostgreSQL.

export { audit, type AuditEvent } from "./audit.ts";
export { auditStream, type AuditStreamEvent, type AuditStreamPosition } from "./audit-stream.ts";
export {
  authorizationCacheHandler,
  type CacheVersions,
  invalidatedKeys,
  invalidatedKeysOf,
  invalidateOnCommit,
  invalidatesAuthorization,
} from "./authorization-cache.ts";
export { inClub } from "./club-context.ts";
export { refreshConsoleNumbers } from "./console-numbers.ts";
export type { ActorContext, ActorKind, TenantContext } from "./context.ts";
export {
  type CommitHook,
  createDatabase,
  type Database,
  type PublishedEvent,
  savepoint,
  type Tx,
} from "./database.ts";
export {
  databaseError,
  type DatabaseErrorInfo,
  isCheckViolation,
  isExclusionViolation,
  isForeignKeyViolation,
  isRlsViolation,
  isUniqueViolation,
} from "./errors.ts";
export {
  type AuditEventFilter,
  type AuditEventRow,
  auditEventsSql,
  type ClubHistoryFilter,
  clubHistorySql,
  decodeHistoryCursor,
  encodeHistoryCursor,
  getRecordHistory,
  type HistoryPageOptions,
  type HistoryPosition,
  type HistoryRecordRef,
  InvalidHistoryCursorError,
  readAuditEvents,
  readClubHistory,
  readGlobalHistory,
  readRecordsHistory,
  type RecordChange,
  type RecordHistoryPage,
  recordsHistorySql,
} from "./history.ts";
export * as tables from "./infra/tables.ts";
export { dataKeyStore, type StoredDataKey } from "./keys.ts";
export type { MigrationStatus } from "./migrate.ts";
export { type OperatorActionRecord, operatorActions } from "./operator-actions.ts";
export { type OperatorInvitationWait, operatorInvitationWait } from "./operator-invitations.ts";
export { type DatabaseReport, storedDatabaseReport } from "./operator-report.ts";
export { type DispatchResult, outbox, type OutboxEvent, type OutboxHandler } from "./outbox.ts";
export { DEFAULT_REGISTER_STATUSES, registerConditions, registerSortKey } from "./register.ts";
export * as schema from "./schema/index.ts";
// Query operators for repositories (only packages/db depends on drizzle-orm).
export {
  type BuyerSnapshot,
  CARD_RETRY_DAYS,
  DUNNING_DAYS,
  ledger,
  LedgerError,
  type LedgerSettings,
  type SellerSnapshot,
  TRIAL_REMINDER_DAYS,
} from "./billing.ts";
export {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  type SQL,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
