// SPDX-License-Identifier: AGPL-3.0-only
// Jobs that run in the API process (ADR 0033) because they act through the
// domain services, which live here: member imports, expiring event offers
// (P1.6, ADR 0038), "download my data" and erasure (P1.8b, ADR 0041), and
// asking payment providers about pending payments (P3.6, ADR 0064). A
// Graphile Worker runner with only these tasks shares the queue with the
// worker app, which never picks them up (each runner fetches only the tasks
// it knows). Payloads are IDs only.

import type { Logger } from "@laganda/server-kit";
import { z } from "@laganda/shared";
import {
  Logger as GraphileLogger,
  type LogLevel,
  run,
  type Runner,
  type TaskList,
} from "graphile-worker";

import type { ActivitiesService } from "../../modules/activities/index.ts";
import type { AutomationsRunner, AutomationsTriggers } from "../../modules/automations/index.ts";
import type { BackgroundChecksService } from "../../modules/background-checks/index.ts";
import type { BookingsService } from "../../modules/bookings/index.ts";
import type { CashDesksService } from "../../modules/cash-desks/index.ts";
import type { EventsService } from "../../modules/events/index.ts";
import type { PayoutsService } from "../../modules/expenses/index.ts";
import type { FeeRunsService } from "../../modules/fees/index.ts";
import type { GrantsService } from "../../modules/grants/index.ts";
import type { MemberImportsService } from "../../modules/members/index.ts";
import type { PaymentsService } from "../../modules/payments/index.ts";
import {
  type DataExportJobDeps,
  type ErasureJobDeps,
  runDataExport,
  runDueErasures,
} from "../../modules/privacy/index.ts";
import type { WatchesFetcher } from "../../modules/watches/index.ts";

const ImportPayload = z.object({ importId: z.uuid(), clubId: z.uuid() });

export function memberImportTasks(imports: MemberImportsService): TaskList {
  return {
    "members:import_parse": async (payload) => {
      const { importId, clubId } = ImportPayload.parse(payload);
      await imports.parseJob(importId, clubId);
    },
    "members:import_run": async (payload) => {
      const { importId, clubId } = ImportPayload.parse(payload);
      await imports.runJob(importId, clubId);
    },
  };
}

/** Offers expired per run; the next run (every minute) takes the rest. */
const OFFERS_PER_RUN = 500;

export function eventTasks(events: EventsService): TaskList {
  return {
    // Each offer expires in its own transaction, and offers the place to the next one.
    "events:expire_offers": async () => {
      for (const due of await events.dueOffers(OFFERS_PER_RUN)) {
        await events.expireOffer(due.clubId, due.id);
      }
    },
  };
}

/** Series extended per run; the next run takes the rest. */
const SERIES_PER_RUN = 500;

export function activityTasks(activities: ActivitiesService): TaskList {
  return {
    // Open-ended series reach the horizon (P1.14, ADR 0034): each in its own transaction.
    "activities:extend_series": async () => {
      for (const due of await activities.seriesToExtend(SERIES_PER_RUN)) {
        await activities.extendSeries(due.clubId, due.id);
      }
    },
  };
}

/** Booking requests handled per run; the next run takes the rest. */
const BOOKING_REQUESTS_PER_RUN = 500;

export function bookingTasks(bookings: BookingsService): TaskList {
  return {
    // Facility booking (P3.15, ADR 0079): requests nobody decided in time
    // expire, and those who decide are reminded; each in its own transaction.
    "bookings:due": async () => {
      for (const due of await bookings.dueRequests(BOOKING_REQUESTS_PER_RUN)) {
        await bookings.handleDue(due.clubId, due.id);
      }
    },
  };
}

export function grantTasks(grants: GrantsService): TaskList {
  return {
    // Grant deadlines (P2.7 part C): reminders 14 and 3 days ahead.
    "grants:deadline_reminders": async () => {
      await grants.remindDeadlines();
    },
  };
}

export function backgroundCheckTasks(checks: BackgroundChecksService): TaskList {
  return {
    // Background checks (P2.8): reminders 60 and 14 days before a check ends.
    "background_checks:reminders": async () => {
      await checks.remindExpiring();
    },
  };
}

export function paymentTasks(payments: PaymentsService): TaskList {
  return {
    // Payments (P3.6): pending attempts and refunds asked about again; each
    // provider call outside a transaction, each answer in its own.
    "payments:refresh": async () => {
      await payments.refreshDue();
    },
  };
}

const FeeRunPayload = z.object({ clubId: z.uuid(), runId: z.uuid() });

export function feeRunTasks(runs: FeeRunsService): TaskList {
  return {
    // Fee runs (P3.10, ADR 0065): one computed into drafts, or a confirmed
    // one sent in batches. The worker's `fees:runs` wakes interrupted ones.
    "fees:run": async (payload, helpers) => {
      const { clubId, runId } = FeeRunPayload.parse(payload);
      await runs.runJob(clubId, runId, helpers.job.attempts >= helpers.job.max_attempts);
    },
  };
}

export function payoutTasks(payouts: PayoutsService): TaskList {
  return {
    // Claims paid out through a payment plugin (P3.9): payouts not started
    // or not answered yet, asked about as payments are.
    "expenses:payouts": async () => {
      await payouts.refreshDue();
    },
  };
}

const LeftPayload = z.object({ clubId: z.uuid(), personId: z.uuid() });

export function cashDeskTasks(desks: CashDesksService): TaskList {
  return {
    // Team cash desks (P3.8): a participant who left before paying has the
    // open shares cancelled (the worker enqueues it on membership changes).
    "cash_desks:left": async (payload) => {
      const { clubId, personId } = LeftPayload.parse(payload);
      await desks.participantLeft(clubId, personId);
    },
  };
}

const LeaderPayload = z.object({ clubId: z.uuid(), membershipId: z.uuid() });

export function automationTasks(
  runner: AutomationsRunner,
  triggers: AutomationsTriggers,
): TaskList {
  return {
    // Automations (P3.18): the runs the worker added, and those whose wait has passed.
    "automations:run": async () => {
      await runner.runDue();
    },
    // P3.10: a new leader without a check (enqueued by the worker), and the
    // seasons and grant deadlines some automation waits for.
    "automations:leader_added": async (payload) => {
      const { clubId, membershipId } = LeaderPayload.parse(payload);
      await triggers.leaderAdded(clubId, membershipId);
    },
    "automations:dates": async () => {
      await triggers.publishDates();
    },
  };
}

export function watchTasks(fetcher: WatchesFetcher, logger: Logger): TaskList {
  return {
    // Watches (P3.19): the sources due (each hourly, failing ones backed
    // off), each stored in its own transaction. Counts only in the log.
    "watches:fetch": async () => {
      const pass = await fetcher.fetchDue();
      if (pass.sources > 0) logger.info(pass, "watched sources fetched");
    },
  };
}

const ExportPayload = z.object({ exportId: z.uuid() });

export function privacyTasks(exports: DataExportJobDeps, erasure: ErasureJobDeps): TaskList {
  return {
    "privacy:export": async (payload) => {
      const { exportId } = ExportPayload.parse(payload);
      await runDataExport(exports, exportId);
    },
    "privacy:erase": async () => {
      await runDueErasures(erasure);
    },
  };
}

/**
 * Every minute: an offer is answered by its time to the minute; pending
 * payments and refunds are asked about (P3.6), as are claims paid out
 * through a plugin (P3.9); automations' runs whose
 * wait has passed (P3.18; the worker wakes it for new runs). Every 15
 * minutes: watched sources that are due (P3.19). Every six hours: the
 * automations' seasons and grant deadlines (P3.10). Every ten minutes: erasures whose grace period has passed. Daily: series extended
 * to the horizon (P1.14), grant deadline reminders (P2.7), background-check
 * reminders (P2.8).
 */
export const API_CRONTAB = [
  "* * * * * events:expire_offers ?max=1",
  "* * * * * payments:refresh ?max=1",
  "* * * * * expenses:payouts ?max=1",
  "* * * * * automations:run ?max=1",
  "*/10 * * * * privacy:erase ?max=1",
  "*/15 * * * * watches:fetch ?max=1",
  "*/15 * * * * bookings:due ?max=1",
  "17 3,9,15,21 * * * automations:dates ?max=1",
  "23 2 * * * activities:extend_series ?max=1",
  "41 6 * * * grants:deadline_reminders ?max=1",
  "53 6 * * * background_checks:reminders ?max=1",
].join("\n");

function graphileLogger(logger: Logger): GraphileLogger {
  return new GraphileLogger(
    (scope) => (level: LogLevel, message: string, meta?: Record<string, unknown>) => {
      const fields = { ...scope, ...meta };
      if (level === "error") logger.error(fields, message);
      else if (level === "warning") logger.warn(fields, message);
      else logger.debug(fields, message);
    },
  );
}

export function startApiJobs(options: {
  databaseUrl: string;
  concurrency: number;
  imports: MemberImportsService;
  events: EventsService;
  activities: ActivitiesService;
  bookings: BookingsService;
  grants: GrantsService;
  checks: BackgroundChecksService;
  payments: PaymentsService;
  cashDesks: CashDesksService;
  payouts: PayoutsService;
  feeRuns: FeeRunsService;
  automations: AutomationsRunner;
  automationTriggers: AutomationsTriggers;
  watches: WatchesFetcher;
  exports: DataExportJobDeps;
  erasure: ErasureJobDeps;
  logger: Logger;
}): Promise<Runner> {
  return run({
    connectionString: options.databaseUrl,
    concurrency: options.concurrency,
    noHandleSignals: true,
    logger: graphileLogger(options.logger),
    taskList: {
      ...memberImportTasks(options.imports),
      ...eventTasks(options.events),
      ...activityTasks(options.activities),
      ...bookingTasks(options.bookings),
      ...grantTasks(options.grants),
      ...backgroundCheckTasks(options.checks),
      ...paymentTasks(options.payments),
      ...cashDeskTasks(options.cashDesks),
      ...payoutTasks(options.payouts),
      ...feeRunTasks(options.feeRuns),
      ...automationTasks(options.automations, options.automationTriggers),
      ...watchTasks(options.watches, options.logger),
      ...privacyTasks(options.exports, options.erasure),
    },
    crontab: API_CRONTAB,
  });
}
