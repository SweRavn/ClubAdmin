// SPDX-License-Identifier: AGPL-3.0-only
import { Writable } from "node:stream";

import type { Database } from "@laganda/db";
import { createLogger } from "@laganda/server-kit";
import { parseCrontab } from "graphile-worker";
import { describe, expect, it } from "vitest";

import { loadWorkerConfig } from "./config.ts";
import { graphileLogger } from "./graphile-logger.ts";
import { createTaskList, crontab } from "./tasks/index.ts";

const taskList = createTaskList({
  db: {} as Database,
  outboxHandlers: [],
  historyRetentionMonths: 24,
  historyPartitionsAhead: 3,
});

describe("worker", () => {
  it("schedules heartbeat, history maintenance, the adult-ward check, backup metrics, the database's statistics, the operator console's numbers, the audit stream, joining, booking and attendance retention, export expiry, import purging, notifications, privacy, waiting-list offers, calendar retention, the profile view log, administrators, chat, abandoned uploads (files and pictures), notes at matches, scheduled announcements, duty reminders, unattached receipts, payout accounts, the sizes' check, the books' monthly sums and the books' retention; every cron task exists", () => {
    const items = parseCrontab(crontab);
    expect(items.map((i) => i.task)).toEqual([
      "heartbeat",
      "history:maintain_partitions",
      "guardianships:flag_adult_wards",
      "ops:backup_metrics",
      "ops:database_metrics",
      "ops:database_statistics",
      "ops:console_numbers",
      "audit:stream",
      "joining:retention",
      "bookings:retention",
      "attendance:retention",
      "privacy:cases",
      "members:expire_exports",
      "members:purge_imports",
      "notifications:deliver",
      "notifications:response_reminders",
      "notifications:response_requests",
      "notifications:event_reminders",
      "notifications:duty_reminders",
      "notifications:push_receipts",
      "notifications:retention",
      "automations:retention",
      "automations:timed",
      "watches:retention",
      "clubs:apply_decisions",
      "privacy:retention",
      "privacy:expire_exports",
      "audit:retention",
      "waitlists:offers",
      "accounting:expire_reopenings",
      "accounting:check_period_sums",
      "accounting:retention",
      "payments:retention",
      "calendar:retention",
      "privacy:profile_views",
      "administrators:daily",
      "chat:maintenance",
      "documents:cleanup",
      "pictures:cleanup",
      "public_pages:cleanup",
      "training:cleanup_pictures",
      "public_posts:due",
      "public_pages:retention",
      "training:reports_retention",
      "matches:notes_retention",
      "documents:deletion_dates",
      "documents:unattached_receipts",
      "expenses:retention",
      "announcements:due",
      "platform_messages:remind",
      "platform_messages:retention",
      "notifications:size_checks",
      "sizes:retention",
      "test_server:retention",
      "support_cases:retention",
      "dietary:retention",
      "fees:daily",
      "fees:retention",
      "fees:runs",
    ]);
    for (const item of items) expect(taskList[item.task]).toBeTypeOf("function");
  });

  it("has a task for the jobs database triggers enqueue (outbox, member exports)", () => {
    expect(taskList["outbox:dispatch"]).toBeTypeOf("function");
    expect(taskList["members:export"]).toBeTypeOf("function");
    expect(taskList["documents:scan"]).toBeTypeOf("function");
    expect(taskList["documents:delete_objects"]).toBeTypeOf("function");
    expect(taskList["documents:signature_page"]).toBeTypeOf("function");
    expect(taskList["privacy:purge_member"]).toBeTypeOf("function");
    expect(taskList["privacy:protection_changed"]).toBeTypeOf("function");
  });

  it("requires DATABASE_URL", () => {
    expect(() => loadWorkerConfig({})).toThrow(/DATABASE_URL/);
  });

  it("logs Graphile Worker messages through the redacting logger", () => {
    const lines: string[] = [];
    const destination = new Writable({
      write(chunk: Buffer, _e, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const logger = graphileLogger(createLogger({ service: "test", destination }));
    logger.warn("job failed", { email: "anna@example.test", jobId: "1" });
    expect(lines.join("")).toContain('"level":"warn"');
    expect(lines.join("")).not.toContain("anna@example.test");
  });
});
