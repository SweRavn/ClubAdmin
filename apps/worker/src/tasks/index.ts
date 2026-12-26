// SPDX-License-Identifier: AGPL-3.0-only
// Task handlers. Payloads contain IDs only, never personal data, because job
// rows are stored in the database and may appear in logs.

import { type Database, type LedgerSettings, outbox, type OutboxHandler, sql } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { PaymentProvider } from "@laganda/server-kit/payments";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import { z } from "@laganda/shared";
import type { Task, TaskList } from "graphile-worker";
import type { Redis } from "ioredis";

import {
  billingDailyTask,
  billingRetentionTask,
  chargeTask,
  providerEventTask,
  type SendDependencies,
  sendInvoiceTask,
} from "../billing.ts";
import {
  deliverTask,
  type DeliveryDependencies,
  pushReceiptsTask,
} from "../notifications/deliver.ts";
import {
  dutyRemindersTask,
  eventRemindersTask,
  fanoutTask,
  notificationsRetentionTask,
  responseRemindersTask,
  responseRequestsTask,
  sizeChecksTask,
} from "../notifications/tasks.ts";
import { accountingRetentionTask, expireReopeningsTask } from "./accounting.ts";
import { administratorsTask } from "./administrators.ts";
import { dueAnnouncementsTask } from "./announcements.ts";
import { attendanceRetentionTask } from "./attendance.ts";
import { auditStreamTask } from "./audit-stream.ts";
import { automationsRetentionTask, automationsTimedTask } from "./automations.ts";
import { backupMetricsTask } from "./backup-metrics.ts";
import { bookingRetentionTask } from "./bookings.ts";
import { budgetPapersTask, checkPeriodSumsTask } from "./budgets.ts";
import { calendarRetentionTask } from "./calendar.ts";
import { chatMaintenanceTask, syncFamilyTask, syncGroupsTask, syncPersonTask } from "./chat.ts";
import { databaseMetricsTask } from "./database-metrics.ts";
import { databaseStatisticsTask } from "./database-statistics.ts";
import { dietaryRetentionTask } from "./dietary.ts";
import {
  cleanupTask,
  deleteObjectsTask,
  deletionDatesTask,
  scanTask,
  unattachedReceiptsTask,
} from "./documents.ts";
import { expensesRetentionTask } from "./expenses.ts";
import { feesDailyTask, feesRetentionTask, feesRunsTask, renderFeePdfTask } from "./fees.ts";
import { attendanceChangedTask } from "./grants.ts";
import { flagAdultWardsTask } from "./guardianships.ts";
import { deleteHostingLogoTask, processHostingLogoTask } from "./hosting.ts";
import { joiningRetentionTask } from "./joining.ts";
import { deleteNoteAudioTask, matchNotesRetentionTask, noteAudioTask } from "./match-notes.ts";
import { expireMemberExportsTask, memberExportTask, purgeMemberImportsTask } from "./members.ts";
import { consoleNumbersTask } from "./operator-console.ts";
import { paymentsRetentionTask, renderReceiptTask } from "./payments.ts";
import {
  cleanupTask as pictureCleanupTask,
  deleteObjectsTask as pictureDeleteObjectsTask,
  processTask as pictureProcessTask,
} from "./pictures.ts";
import { platformMessageTasks } from "./platform-messages.ts";
import {
  applyDecisionsTask,
  auditRetentionTask,
  expireDataExportsTask,
  type PrivacyJobOptions,
  privacyRetentionTask,
  protectionChangedTask,
  purgeMemberTask,
} from "./privacy.ts";
import { privacyCasesTask } from "./privacy-cases.ts";
import { anonymizeProfileViewsTask, profileViewsRetentionTask } from "./profile-views.ts";
import {
  cleanupPublicPicturesTask,
  deletePublicPictureObjectsTask,
  processPublicPictureTask,
} from "./public-pages.ts";
import {
  checkPublicPostTask,
  duePublicPostsTask,
  publicPagesRetentionTask,
} from "./public-posts.ts";
import { sharedContentReportsRetentionTask } from "./shared-content.ts";
import { signaturePageTask } from "./signature-page.ts";
import { sizesRetentionTask } from "./sizes.ts";
import { supportCasesRetentionTask } from "./support-cases.ts";
import { testServerRetentionTask } from "./test-server.ts";
import {
  cleanupTrainingPicturesTask,
  copyTrainingPicturesTask,
  deleteTrainingPictureObjectsTask,
  processTrainingPictureTask,
} from "./training-pictures.ts";
import { waitlistOffersTask } from "./waitlists.ts";
import { watchesRetentionTask } from "./watches.ts";

export interface TaskDependencies {
  db: Database;
  /** Valkey (P2.1): chat changes are published to open apps; without it nothing is. */
  valkey?: Redis | undefined;
  outboxHandlers: readonly OutboxHandler[];
  historyRetentionMonths: number;
  historyPartitionsAhead: number;
  /** S3_* (member exports); null when not configured. */
  storage?: ObjectStorage | null;
  /** The audit stream's object-locked bucket (S.1 part C); null when not configured. */
  auditStreamStorage?: ObjectStorage | null;
  /** ClamAV (P2.2): uploaded files are scanned; null outside production when not configured. */
  scanner?: VirusScanner | null;
  /** DEFAULT_COUNTRY: age rules for wards without clubs (P1.3). */
  defaultCountry?: string;
  /** Notifications (P1.7): delivery by email and push; without it nothing is delivered. */
  delivery?: Omit<DeliveryDependencies, "db"> | undefined;
  /** Privacy jobs (P1.8a): the retention handle and the installation's periods. */
  privacy?: PrivacyJobOptions | undefined;
  /** Billing on (P1.13): the ledger's settings and the invoice email; without it no billing jobs. */
  billing?:
    | {
        settings: LedgerSettings;
        send: Omit<SendDependencies, "db" | "storage">;
        /** The card provider (P1.13 part B), or null: invoice only. */
        payments?: PaymentProvider | null;
      }
    | undefined;
}

/** Does nothing; used to check that jobs are picked up. */
export const noop: Task = (_payload, helpers) => {
  helpers.logger.debug("noop job ran", { jobId: helpers.job.id });
};

/** Runs every minute (crontab) to show that scheduling works. */
export const heartbeat: Task = (_payload, helpers) => {
  helpers.logger.info("heartbeat", {
    jobId: helpers.job.id,
    runAt: helpers.job.run_at.toISOString(),
  });
};

const DispatchPayload = z.object({ eventId: z.uuid() });

/** Delivers one outbox event to its handlers (job enqueued by the outbox trigger). */
export function outboxDispatch(deps: TaskDependencies): Task {
  return async (payload, helpers) => {
    const { eventId } = DispatchPayload.parse(payload);
    try {
      const result = await outbox.dispatch(deps.db, eventId, deps.outboxHandlers);
      helpers.logger.debug("outbox event dispatched", { eventId, result });
    } catch (error) {
      // Graphile Worker retries with exponential backoff until max_attempts.
      const permanent = helpers.job.attempts >= helpers.job.max_attempts;
      await outbox.recordFailure(deps.db, eventId, error, permanent);
      if (permanent) {
        helpers.logger.error("outbox event failed permanently", {
          eventId,
          attempts: helpers.job.attempts,
        });
      }
      throw error;
    }
  };
}

/** Creates upcoming history partitions and drops expired ones (ADR 0017). */
export function maintainHistoryPartitions(deps: TaskDependencies): Task {
  return async (_payload, helpers) => {
    const result = await deps.db.withSystem("history:maintain_partitions", {}, (tx) =>
      tx.execute<{ action: string; partition_name: string }>(
        sql`SELECT * FROM history.maintain_partitions(${deps.historyPartitionsAhead}, ${deps.historyRetentionMonths})`,
      ),
    );
    for (const row of result.rows) {
      helpers.logger.info(`history partition ${row.action}`, { partition: row.partition_name });
    }
  };
}

export function createTaskList(deps: TaskDependencies): TaskList {
  return {
    noop,
    heartbeat,
    "outbox:dispatch": outboxDispatch(deps),
    "history:maintain_partitions": maintainHistoryPartitions(deps),
    "guardianships:flag_adult_wards": flagAdultWardsTask(deps.db, {
      defaultCountry: deps.defaultCountry ?? "SE",
    }),
    "ops:backup_metrics": backupMetricsTask(deps.db),
    "ops:database_metrics": databaseMetricsTask(deps.db, Boolean(deps.billing)),
    // Per club and applet, for the operator console (P3.26).
    "ops:console_numbers": consoleNumbersTask(deps.db, deps.privacy?.auditRetentionMonths ?? 24),
    // What statements, indexes and tables cost per day (P3.26).
    "ops:database_statistics": databaseStatisticsTask(deps.db, deps.privacy?.retentionDb ?? null),
    "audit:stream": auditStreamTask(deps.db, deps.auditStreamStorage ?? null),
    "joining:retention": joiningRetentionTask(deps.db),
    "bookings:retention": bookingRetentionTask(deps.db),
    "waitlists:offers": waitlistOffersTask(deps.db),
    "accounting:expire_reopenings": expireReopeningsTask(deps.db),
    // The books and team cash desks (#28, #37): the country pack's period, through the retention role.
    "accounting:check_period_sums": checkPeriodSumsTask(deps.db),
    "budgets:papers": budgetPapersTask(deps.db, deps.storage ?? null),
    "accounting:retention": accountingRetentionTask(deps.privacy?.retentionDb ?? null),
    // Payments (P3.6): seven years after the calendar year, through the retention role.
    "payments:retention": paymentsRetentionTask(
      deps.privacy?.retentionDb ?? null,
      deps.storage ?? null,
    ),
    // Receipts as PDF; payout accounts of people who left (P3.9).
    "payments:render_receipt": renderReceiptTask(deps.db, deps.storage ?? null),
    "expenses:retention": expensesRetentionTask(deps.privacy?.retentionDb ?? null),
    // Member fees (P3.7): the documents' PDFs; notices and the overdue mark.
    "fees:render_pdf": renderFeePdfTask(deps.db, deps.storage ?? null),
    "fees:daily": feesDailyTask(deps.db),
    "fees:runs": feesRunsTask(deps.db),
    "fees:retention": feesRetentionTask(deps.privacy?.retentionDb ?? null, deps.storage ?? null),
    "calendar:retention": calendarRetentionTask(deps.db),
    "chat:sync_person": syncPersonTask(deps.db, deps.valkey),
    "chat:sync_family": syncFamilyTask(deps.db, deps.valkey),
    "chat:sync_groups": syncGroupsTask(deps.db, deps.valkey),
    "chat:maintenance": chatMaintenanceTask(deps.db, deps.valkey),
    "privacy:anonymize_profile_views": anonymizeProfileViewsTask(deps.db),
    "privacy:profile_views": profileViewsRetentionTask(deps.db),
    // Questions about personal data (P3.31): reminders, closing and retention.
    "privacy:cases": privacyCasesTask(deps.db),
    "attendance:retention": attendanceRetentionTask(deps.db),
    "grants:attendance_changed": attendanceChangedTask(deps.db),
    "members:export": memberExportTask(deps.db, deps.storage ?? null),
    "members:expire_exports": expireMemberExportsTask(deps.db, deps.storage ?? null),
    "members:purge_imports": purgeMemberImportsTask(deps.db, deps.storage ?? null),
    "documents:scan": scanTask({
      db: deps.db,
      storage: deps.storage ?? null,
      scanner: deps.scanner ?? null,
    }),
    "documents:delete_objects": deleteObjectsTask(deps.db, deps.storage ?? null),
    "documents:cleanup": cleanupTask(deps.db, deps.storage ?? null),
    "documents:unattached_receipts": unattachedReceiptsTask(deps.db),
    "documents:deletion_dates": deletionDatesTask(deps.db),
    "documents:signature_page": signaturePageTask(deps.db, deps.storage ?? null),
    "matches:note_audio": noteAudioTask({
      db: deps.db,
      storage: deps.storage ?? null,
      scanner: deps.scanner ?? null,
    }),
    "matches:delete_note_audio": deleteNoteAudioTask(deps.storage ?? null),
    "matches:notes_retention": matchNotesRetentionTask(deps.db),
    "pictures:process": pictureProcessTask({
      db: deps.db,
      storage: deps.storage ?? null,
      scanner: deps.scanner ?? null,
    }),
    "pictures:delete_objects": pictureDeleteObjectsTask(deps.storage ?? null),
    "pictures:cleanup": pictureCleanupTask(deps.db, deps.storage ?? null),
    "public_pages:process_picture": processPublicPictureTask({
      db: deps.db,
      storage: deps.storage ?? null,
      scanner: deps.scanner ?? null,
    }),
    "public_pages:delete_objects": deletePublicPictureObjectsTask(deps.storage ?? null),
    "public_posts:check": checkPublicPostTask(deps.db),
    "public_posts:due": duePublicPostsTask(deps.db),
    "public_pages:retention": publicPagesRetentionTask(deps.db),
    "public_pages:cleanup": cleanupPublicPicturesTask(deps.db, deps.storage ?? null),
    "training:process_picture": processTrainingPictureTask({
      db: deps.db,
      storage: deps.storage ?? null,
      scanner: deps.scanner ?? null,
    }),
    "training:copy_pictures": copyTrainingPicturesTask({
      db: deps.db,
      storage: deps.storage ?? null,
    }),
    "training:delete_picture_objects": deleteTrainingPictureObjectsTask(deps.storage ?? null),
    "training:cleanup_pictures": cleanupTrainingPicturesTask(deps.db),
    "hosting:process_logo": processHostingLogoTask({
      db: deps.db,
      storage: deps.storage ?? null,
      scanner: deps.scanner ?? null,
    }),
    "hosting:delete_logo": deleteHostingLogoTask(deps.storage ?? null),
    // Reports of shared content, 12 months after they were decided (part D).
    "training:reports_retention": sharedContentReportsRetentionTask(deps.db),
    "announcements:due": dueAnnouncementsTask(deps.db),
    "sizes:retention": sizesRetentionTask(deps.db),
    "test_server:retention": testServerRetentionTask(deps.db),
    "support_cases:retention": supportCasesRetentionTask(deps.db),
    "dietary:retention": dietaryRetentionTask(deps.db),
    ...billingTasks(deps),
    ...notificationTasks(deps),
    ...privacyTasks(deps),
  };
}

/** Billing (P1.13): registered only with BILLING_ENABLED=true. */
function billingTasks(deps: TaskDependencies): TaskList {
  if (!deps.billing) return {};
  return {
    "billing:daily": billingDailyTask(deps.db, deps.billing.settings),
    "billing:send_invoice": sendInvoiceTask({
      db: deps.db,
      storage: deps.storage ?? null,
      ...deps.billing.send,
    }),
    "billing:charge": chargeTask(deps.db, deps.billing.payments ?? null),
    "billing:provider_event": providerEventTask(deps.db, deps.billing.payments ?? null),
    "billing:retention": billingRetentionTask(
      deps.privacy?.retentionDb ?? null,
      deps.storage ?? null,
    ),
  };
}

function privacyTasks(deps: TaskDependencies): TaskList {
  const options: PrivacyJobOptions = deps.privacy ?? {
    retentionDb: null,
    orphanRetentionMonths: 36,
    auditRetentionMonths: 24,
  };
  return {
    "privacy:retention": privacyRetentionTask(options),
    "privacy:purge_member": purgeMemberTask(options),
    "privacy:protection_changed": protectionChangedTask(options),
    "privacy:expire_exports": expireDataExportsTask(deps.db, deps.storage ?? null),
    "audit:retention": auditRetentionTask(options),
    "clubs:apply_decisions": applyDecisionsTask(deps.db, options),
  };
}

function notificationTasks(deps: TaskDependencies): TaskList {
  const channels = { email: Boolean(deps.delivery?.mail), push: Boolean(deps.delivery?.push) };
  const delivery: DeliveryDependencies = {
    db: deps.db,
    mail: null,
    push: null,
    tokenKey: undefined,
    webUrl: "https://laganda.invalid",
    mailOptions: { webUrl: "https://laganda.invalid", invitationTokenKey: undefined },
    pushPerHour: 10,
    ...deps.delivery,
  };
  return {
    "notifications:fanout": fanoutTask({ db: deps.db, channels }),
    "notifications:deliver": deliverTask(delivery),
    "notifications:push_receipts": pushReceiptsTask(delivery),
    "notifications:response_reminders": responseRemindersTask({ db: deps.db, channels }),
    "notifications:response_requests": responseRequestsTask({ db: deps.db, channels }),
    "notifications:event_reminders": eventRemindersTask({ db: deps.db, channels }),
    // Volunteer duties (P2.6): the reminder the day before a shift.
    "notifications:duty_reminders": dutyRemindersTask({ db: deps.db, channels }),
    // Clothing sizes (P2.11): the twice-yearly question.
    "notifications:size_checks": sizeChecksTask({ db: deps.db, channels }),
    // Messages from the operators to the clubs (P3.26 part C).
    ...platformMessageTasks(deps.db, channels),
    "notifications:retention": notificationsRetentionTask(deps.db),
    "automations:retention": automationsRetentionTask(deps.db),
    "automations:timed": automationsTimedTask(deps.db),
    // Watches (P3.19): old items and unfollowed club feeds.
    "watches:retention": watchesRetentionTask(deps.db),
    // At least two administrators (P1.15 A3).
    "administrators:daily": administratorsTask(deps.db, channels),
  };
}

/**
 * Graphile Worker crontab: heartbeat every minute (at most one queued),
 * history partition maintenance daily at 03:17 UTC and the wards' age checks
 * (adult age, own-login age) daily at 04:23 UTC (both catching up after
 * downtime), backup metrics every five minutes, the audit stream (S.1 part
 * C) every two minutes, joining retention daily at 04:53 UTC, answers and attendance
 * past their club's retention daily at 05:07 UTC (#18), expired member
 * exports every ten minutes and member import staging data hourly (P1.3b);
 * notifications (P1.7): delivery every minute (also woken when notices are
 * created), reminders and push receipts every 15 minutes, answer requests
 * before sessions every five minutes (P1.14), retention daily
 * at 05:37 UTC; privacy (P1.8a): board decisions taking effect at 00:17
 * UTC, former members and orphaned people at 05:31 UTC, the audit log at
 * 05:43 UTC; "download my data" files past seven days hourly at :07 (P1.8b);
 * waiting-list offers (expiry, auto-offers) every five minutes (P1.10b);
 * calendar subscriptions unused for 12 months or revoked 30 days ago daily
 * at 05:13 UTC (P1.11); the profile view log (anonymising people who left
 * a club, rows after 24 months, the anonymisation ledger after 13) daily at
 * 05:19 UTC (P1.12); administrators (P1.15 A3: expired suspension requests,
 * grace period reminders) hourly at :11; abandoned document uploads (P2.2)
 * hourly at :29 and abandoned picture uploads (P3.3) at :31; documents' deletion dates daily at 03:23 UTC; scheduled
 * announcements (P2.3) every minute; the operators' messages to the clubs
 * (P3.26): the reminder after a day, hourly, and deletion after 24 months; duty shift reminders (P2.6) every 15
 * minutes, the day before; the clothing sizes' question (P2.11) daily at
 * 08:13 UTC in the clubs' check months, and the sizes of people who left
 * every club a year ago daily at 05:41 UTC; payments past seven years
 * (P3.6) daily at 05:53 UTC; member fees (P3.7): notices before the due
 * date and the overdue mark daily at 06:13 UTC, settled invoices past seven
 * years daily at 05:49 UTC; watched items past a year and club feeds
 * nobody followed for 30 days (P3.19) daily at 05:59 UTC; the club's books
 * and team cash desks past the country pack's period, with the notice 90
 * days before a fiscal year goes (#28, #37), daily at 03:37 UTC (before
 * payments:retention, which waits for the cash desks' shares); notes at
 * matches 180 days old (P3.22) daily at 03:26 UTC; decided reports of
 * shared content after 12 months (P3.13) daily at 03:29 UTC; abandoned uploads to the
 * public pages (P3.11) hourly at :33; facility bookings past
 * their time (P3.15) daily at 04:57 UTC; receipts uploaded but
 * never recorded (P3.9) daily at 03:33 UTC, and payout accounts of people
 * who left a club and are owed nothing daily at 05:21 UTC; the database's
 * statistics of the day that ended (P3.26) at 00:09 UTC, and the operator
 * console's numbers per club and applet at 00:37 UTC.
 */
export const crontab = [
  "* * * * * heartbeat ?max=1",
  "17 3 * * * history:maintain_partitions ?fill=2d",
  "23 4 * * * guardianships:flag_adult_wards ?fill=2d",
  "*/5 * * * * ops:backup_metrics ?max=1",
  "*/5 * * * * ops:database_metrics ?max=1",
  "9 0 * * * ops:database_statistics ?fill=2d",
  "37 0 * * * ops:console_numbers ?fill=2d",
  "*/2 * * * * audit:stream ?max=1",
  "53 4 * * * joining:retention ?fill=2d",
  "57 4 * * * bookings:retention ?fill=2d",
  "7 5 * * * attendance:retention ?fill=2d",
  "37 6 * * * privacy:cases ?fill=2d",
  "*/10 * * * * members:expire_exports ?max=1",
  "17 * * * * members:purge_imports ?max=1",
  "* * * * * notifications:deliver ?max=1&jobKey=notifications:deliver",
  "*/15 * * * * notifications:response_reminders ?max=1",
  "*/5 * * * * notifications:response_requests ?max=1",
  "*/15 * * * * notifications:event_reminders ?max=1",
  "*/15 * * * * notifications:duty_reminders ?max=1",
  "*/15 * * * * notifications:push_receipts ?max=1",
  "37 5 * * * notifications:retention ?fill=2d",
  "47 5 * * * automations:retention ?fill=2d",
  "*/15 * * * * automations:timed ?max=1",
  "59 5 * * * watches:retention ?fill=2d",
  "17 0 * * * clubs:apply_decisions ?fill=2d",
  "31 5 * * * privacy:retention ?fill=2d",
  "7 * * * * privacy:expire_exports ?max=1",
  "43 5 * * * audit:retention ?fill=2d",
  "*/5 * * * * waitlists:offers ?max=1",
  "41 * * * * accounting:expire_reopenings ?max=1",
  "11 2 * * * accounting:check_period_sums ?max=1",
  "37 3 * * * accounting:retention ?fill=2d",
  "53 5 * * * payments:retention ?fill=2d",
  "13 5 * * * calendar:retention ?fill=2d",
  "19 5 * * * privacy:profile_views ?fill=2d",
  "11 * * * * administrators:daily ?max=1",
  "47 2 * * * chat:maintenance ?fill=2d",
  "29 * * * * documents:cleanup ?max=1",
  "31 * * * * pictures:cleanup ?max=1",
  "33 * * * * public_pages:cleanup ?max=1",
  "19 3 * * * training:cleanup_pictures ?fill=2d",
  "* * * * * public_posts:due ?max=1",
  "52 2 * * * public_pages:retention ?max=1",
  "29 3 * * * training:reports_retention ?fill=2d",
  "26 3 * * * matches:notes_retention ?fill=2d",
  "23 3 * * * documents:deletion_dates ?fill=2d",
  "33 3 * * * documents:unattached_receipts ?fill=2d",
  "21 5 * * * expenses:retention ?fill=2d",
  "* * * * * announcements:due ?max=1",
  "11 * * * * platform_messages:remind ?max=1",
  "31 3 * * * platform_messages:retention ?fill=2d",
  "13 8 * * * notifications:size_checks ?fill=2d",
  "41 5 * * * sizes:retention ?fill=2d",
  "44 5 * * * test_server:retention ?fill=2d",
  "49 5 * * * support_cases:retention ?fill=2d",
  "47 5 * * * dietary:retention ?fill=2d",
  "13 6 * * * fees:daily ?fill=2d",
  "49 5 * * * fees:retention ?fill=2d",
  "* * * * * fees:runs ?max=1",
].join("\n");

/**
 * Added to the crontab only with BILLING_ENABLED=true (P1.13): billing:daily
 * at 04:41 UTC (trials, changes, invoices, dunning) and the retention of
 * accounting records on 2 January at 03:29 UTC.
 */
export const BILLING_CRONTAB = [
  "41 4 * * * billing:daily ?fill=2d",
  "29 3 2 1 * billing:retention ?fill=7d",
].join("\n");
