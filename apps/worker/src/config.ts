// SPDX-License-Identifier: AGPL-3.0-only
import {
  baseConfigShape,
  billingSellerIssues,
  envBoolean,
  envList,
  parseConfig,
} from "@laganda/server-kit";
import { auditStreamConfigIssues, auditStreamConfigShape } from "@laganda/server-kit/audit-stream";
import { notificationsConfigShape } from "@laganda/server-kit/notifications";
import {
  objectStorageConfigIssues,
  objectStorageConfigShape,
} from "@laganda/server-kit/object-storage";
import { paymentsConfigIssues, paymentsConfigShape } from "@laganda/server-kit/payments";
import { virusScanConfigIssues, virusScanConfigShape } from "@laganda/server-kit/virus-scan";
import { z } from "@laganda/shared";

export const workerConfigSchema = z
  .object({
    ...baseConfigShape,
    ...objectStorageConfigShape,
    ...auditStreamConfigShape,
    ...notificationsConfigShape,
    ...paymentsConfigShape,
    ...virusScanConfigShape,
    /** laganda_app connection: jobs and their database work are subject to row-level security. */
    DATABASE_URL: z.string().min(1, "required: the worker stores its jobs in PostgreSQL"),
    /**
     * laganda_retention connection (P1.8a): the privacy jobs (former members,
     * orphaned people, audit log, erasure). Without it they log an error and do nothing.
     */
    DATABASE_RETENTION_URL: z.string().optional(),
    /** Valkey of the API: domain events invalidate its authorization caches. */
    VALKEY_URL: z.string().optional(),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
    /** Fallback polling interval; jobs are normally picked up instantly via LISTEN/NOTIFY. */
    WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
    HISTORY_PARTITIONS_AHEAD: z.coerce.number().int().min(1).max(24).default(3),
    /** Transactional email (ADR 0032): an SMTP URL (smtp:// or smtps://, with credentials if needed). */
    SMTP_URL: z.string().optional(),
    /**
     * A test server (ADR 0075) sends email only to these: addresses or
     * "@domain", comma-separated. Required with TEST_SERVER=true.
     */
    MAIL_ALLOWED_RECIPIENTS: envList(),
    TEST_SERVER: envBoolean(false),
    MAIL_FROM_ADDRESS: z.email().default("noreply@laganda.invalid"),
    /** Links in emails point here. */
    PUBLIC_WEB_URL: z.url().default("https://laganda.localhost"),
  })
  .superRefine((config, ctx) => {
    // Unsubscribe links (email) and sealed push tokens need the key (P1.7).
    if ((config.SMTP_URL || config.PUSH_PROVIDER) && !config.NOTIFICATION_TOKEN_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["NOTIFICATION_TOKEN_KEY"],
        message: "required with SMTP_URL or PUSH_PROVIDER (at least 32 characters)",
      });
    }
    for (const issue of [...billingSellerIssues(config), ...paymentsConfigIssues(config)]) {
      ctx.addIssue({ code: "custom", path: [issue.variable], message: issue.message });
    }
    for (const issue of virusScanConfigIssues(config)) {
      ctx.addIssue({ code: "custom", path: [issue.variable], message: issue.message });
    }
    for (const issue of [
      ...objectStorageConfigIssues(config),
      ...auditStreamConfigIssues(config),
    ]) {
      ctx.addIssue({ code: "custom", path: [issue.variable], message: issue.message });
    }
  });

export type WorkerConfig = z.infer<typeof workerConfigSchema>;

export const loadWorkerConfig = (env: NodeJS.ProcessEnv = process.env): WorkerConfig =>
  parseConfig(workerConfigSchema, env);
