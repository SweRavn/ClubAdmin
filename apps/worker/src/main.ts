// SPDX-License-Identifier: AGPL-3.0-only
import { createDatabase } from "@laganda/db";
import { setProductName } from "@laganda/i18n";
import { createLogger, loadEnvFiles, onShutdown } from "@laganda/server-kit";
import { auditStreamConfig } from "@laganda/server-kit/audit-stream";
import { mailIsRestricted } from "@laganda/server-kit/mail";
import {
  FILE_EXPIRY_RULES,
  ObjectStorage,
  objectStorageConfig,
} from "@laganda/server-kit/object-storage";
import { paymentProvider } from "@laganda/server-kit/payments";
import { virusScanner } from "@laganda/server-kit/virus-scan";
import { run } from "graphile-worker";
import { Redis } from "ioredis";

import { billingSettings } from "./billing.ts";
import { loadWorkerConfig } from "./config.ts";
import { graphileLogger } from "./graphile-logger.ts";
import { expoPushProvider, fakePushProvider } from "./notifications/push.ts";
import { createOutboxHandlers } from "./outbox-handlers.ts";
import { observedMailProvider, restrictedMailProvider, smtpMailProvider } from "./smtp.ts";
import { BILLING_CRONTAB, createTaskList, crontab } from "./tasks/index.ts";
import { followJobs, jobRunRecorder, registerWorker } from "./tasks/operator-console.ts";

loadEnvFiles();
const config = loadWorkerConfig();
setProductName(config.PRODUCT_NAME);
const logger = createLogger({ service: "laganda-worker", level: config.LOG_LEVEL });
const db = createDatabase({
  url: config.DATABASE_URL,
  max: config.WORKER_CONCURRENCY,
  applicationName: "laganda-worker",
});
// The privacy jobs' own handle (laganda_retention, P1.8a): one connection, one job at a time.
const retentionDb = config.DATABASE_RETENTION_URL
  ? createDatabase({
      url: config.DATABASE_RETENTION_URL,
      max: 1,
      applicationName: "laganda-worker-retention",
    })
  : null;
if (!retentionDb) logger.warn("DATABASE_RETENTION_URL is not set: the privacy jobs do nothing");
const valkey = config.VALKEY_URL
  ? new Redis(config.VALKEY_URL, {
      maxRetriesPerRequest: 3,
      connectionName: "laganda-worker",
      keepAlive: 30_000,
    })
  : undefined;
const storageConfig = objectStorageConfig(config);
const storage = storageConfig ? new ObjectStorage(storageConfig) : null;
// The audit stream (S.1 part C): its own bucket and credentials, at the backup provider.
const auditStreamBucket = auditStreamConfig(config);
if (!auditStreamBucket && config.NODE_ENV === "production") {
  logger.warn("AUDIT_STREAM_S3_ENDPOINT is not set: audit events are only in the database");
}
// Reconnects automatically; a failed handler is retried by the outbox.
valkey?.on("error", () => undefined);

const smtp = config.SMTP_URL
  ? observedMailProvider(
      smtpMailProvider({ url: config.SMTP_URL, from: config.MAIL_FROM_ADDRESS }),
      logger,
    )
  : null;
if (!smtp && config.NODE_ENV === "production") {
  logger.warn("SMTP_URL is not set: no email is sent, invitations neither");
}
const mailProvider =
  smtp && mailIsRestricted(config)
    ? restrictedMailProvider(smtp, config.MAIL_ALLOWED_RECIPIENTS, (messageId) =>
        logger.info({ messageId }, "email withheld: not to an allowed recipient"),
      )
    : smtp;
// Push (P1.7): Expo Push, or the fake provider in development and CI.
const pushProvider =
  config.PUSH_PROVIDER === "expo"
    ? expoPushProvider({ accessToken: config.EXPO_ACCESS_TOKEN })
    : config.PUSH_PROVIDER === "fake"
      ? fakePushProvider()
      : null;
// Billing (P1.13): the ledger's settings; the configuration requires the seller in production.
const billing = config.BILLING_ENABLED ? billingSettings(config) : null;

const emailCode = {
  webUrl: config.PUBLIC_WEB_URL,
  invitationTokenKey: config.INVITATION_TOKEN_KEY,
  tokenKey: config.NOTIFICATION_TOKEN_KEY,
  operatorContact: config.OPERATOR_CONTACT_EMAIL,
};

const schedule = config.BILLING_ENABLED ? `${crontab}\n${BILLING_CRONTAB}` : crontab;
// The operator console (P3.26): the version that runs, and each scheduled job's last run.
await registerWorker(db, config.APP_VERSION, schedule).catch((error: unknown) =>
  logger.warn({ err: error }, "could not register the worker's version and schedule"),
);

const runner = await run({
  connectionString: config.DATABASE_URL,
  concurrency: config.WORKER_CONCURRENCY,
  pollInterval: config.WORKER_POLL_INTERVAL_MS,
  // Signals are handled below, so open jobs can finish before exit.
  noHandleSignals: true,
  logger: graphileLogger(logger),
  taskList: createTaskList({
    db,
    valkey,
    outboxHandlers: createOutboxHandlers({
      valkey,
      billing: billing
        ? {
            hosted: config.DEPLOYMENT_MODE === "hosted",
            trialPlan: config.BILLING_TRIAL_PLAN ?? config.BILLING_DEFAULT_PLAN,
            trialDays: config.BILLING_TRIAL_DAYS,
            settings: billing,
          }
        : undefined,
      mail: mailProvider ? { provider: mailProvider, ...emailCode } : undefined,
      notifications: {
        channels: { email: mailProvider !== null, push: pushProvider !== null },
        mail: emailCode,
      },
    }),
    delivery: {
      mail: mailProvider,
      push: pushProvider,
      tokenKey: config.NOTIFICATION_TOKEN_KEY,
      webUrl: config.PUBLIC_WEB_URL,
      mailOptions: emailCode,
      pushPerHour: config.NOTIFY_PUSH_PER_PERSON_HOUR,
    },
    historyRetentionMonths: config.HISTORY_RETENTION_MONTHS,
    historyPartitionsAhead: config.HISTORY_PARTITIONS_AHEAD,
    storage,
    auditStreamStorage: auditStreamBucket ? new ObjectStorage(auditStreamBucket) : null,
    scanner: virusScanner(config),
    billing: billing
      ? {
          settings: billing,
          payments: paymentProvider(config),
          send: {
            mail: mailProvider,
            webUrl: config.PUBLIC_WEB_URL,
            emailLink: config.BILLING_INVOICE_EMAIL_LINK,
          },
        }
      : undefined,
    defaultCountry: config.DEFAULT_COUNTRY,
    privacy: {
      retentionDb,
      orphanRetentionMonths: config.ORPHAN_RETENTION_MONTHS,
      auditRetentionMonths: config.AUDIT_RETENTION_MONTHS,
    },
  }),
  crontab: schedule,
});
followJobs(
  runner.events,
  jobRunRecorder(db, schedule, (error) =>
    logger.warn({ err: error }, "could not record a job's run"),
  ),
);
logger.info(
  {
    concurrency: config.WORKER_CONCURRENCY,
    mail: config.SMTP_URL ? (mailIsRestricted(config) ? "smtp (some recipients)" : "smtp") : "off",
    push: pushProvider?.name ?? "off",
    objectStorage: storage ? "s3" : "off",
    auditStream: auditStreamBucket ? "s3" : "off",
    virusScan: config.CLAMAV_HOST ? "clamav" : "off",
  },
  "worker started",
);

// Backstop for member exports (P1.2) and import files (P1.3b): the bucket
// deletes them after two days even if the jobs that delete them do not run.
if (storage) {
  storage
    .ensureExpiryRules(FILE_EXPIRY_RULES)
    .then((result) => {
      if (result === "conflict") {
        logger.warn(
          "the files bucket has other lifecycle rules: add ones for exports/ and imports/ (docs/gdpr.md)",
        );
      }
    })
    .catch((error: unknown) =>
      logger.warn({ err: error }, "could not set the bucket lifecycle rule"),
    );
}

onShutdown(logger, async () => {
  await runner.stop();
  await db.close();
  await retentionDb?.close();
  await valkey?.quit();
});
