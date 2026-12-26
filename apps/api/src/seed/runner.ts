// SPDX-License-Identifier: AGPL-3.0-only
// Seed scenarios (docs/seed-data.md, ADR 0026): `demo` (the named personas
// from docs/demodata), `minimal` (one club, three people) and `load`
// (generated volume, fast path). Steps run in order; later modules register
// their own step after the core one.

import type { DemoData } from "./demodata.ts";
import { loadDemoData } from "./demodata.ts";
import type { DemoStep, SeedEnvironment } from "./environment.ts";
import { Generator } from "./generator.ts";
import { seedLoad } from "./load.ts";
import { seedMinimal } from "./minimal.ts";
import { accountingDemoStep } from "./steps/accounting.ts";
import { activitiesDemoStep } from "./steps/activities.ts";
import { announcementsDemoStep } from "./steps/announcements.ts";
import { attendanceDemoStep } from "./steps/attendance.ts";
import { automationsDemoStep } from "./steps/automations.ts";
import { backgroundChecksDemoStep } from "./steps/background-checks.ts";
import { badgesDemoStep } from "./steps/badges.ts";
import { billingDemoStep, billingInvoicesDemoStep } from "./steps/billing.ts";
import { bookingsDemoStep } from "./steps/bookings.ts";
import { budgetsDemoStep } from "./steps/budgets.ts";
import { calendarDemoStep } from "./steps/calendar.ts";
import { callUpsDemoStep } from "./steps/callups.ts";
import { carpoolsDemoStep } from "./steps/carpools.ts";
import { cashDesksDemoStep } from "./steps/cash-desks.ts";
import { chatDemoStep } from "./steps/chat.ts";
import { type DemoResult, seedCore } from "./steps/core.ts";
import { dietaryDemoStep } from "./steps/dietary.ts";
import { documentsDemoStep } from "./steps/documents.ts";
import { dutiesDemoStep } from "./steps/duties.ts";
import { eventsDemoStep } from "./steps/events.ts";
import { feesDemoStep } from "./steps/fees.ts";
import { governingDemoStep } from "./steps/governing.ts";
import { importsDemoStep } from "./steps/imports.ts";
import { matchesDemoStep } from "./steps/matches.ts";
import { notificationsDemoStep } from "./steps/notifications.ts";
import { operatorConsoleDemoStep } from "./steps/operator-console.ts";
import { paymentsDemoStep } from "./steps/payments.ts";
import { payoutsDemoStep } from "./steps/payouts.ts";
import { picturesDemoStep } from "./steps/pictures.ts";
import { pluginsDemoStep } from "./steps/plugins.ts";
import { privacyDemoStep } from "./steps/privacy.ts";
import { privacyCasesDemoStep } from "./steps/privacy-cases.ts";
import { profilesDemoStep } from "./steps/profiles.ts";
import { programmesDemoStep } from "./steps/programmes.ts";
import { protectionDemoStep } from "./steps/protection.ts";
import { publicPagesDemoStep } from "./steps/public-pages.ts";
import { repertoireDemoStep } from "./steps/repertoire.ts";
import { sectionsDemoStep } from "./steps/sections.ts";
import { sizesDemoStep } from "./steps/sizes.ts";
import { supportDemoStep } from "./steps/support.ts";
import { trainingLibraryDemoStep } from "./steps/training-library.ts";
import { watchesDemoStep } from "./steps/watches.ts";
import { SeedClock } from "./time.ts";

export const SCENARIOS = ["demo", "minimal", "load"] as const;
export type Scenario = (typeof SCENARIOS)[number];

/** In order; the steps of an inner list do not depend on each other and run side by side. */
export const DEMO_STEPS: readonly (DemoStep | readonly DemoStep[])[] = [
  billingDemoStep,
  billingInvoicesDemoStep,
  importsDemoStep,
  activitiesDemoStep,
  attendanceDemoStep,
  eventsDemoStep,
  privacyDemoStep,
  privacyCasesDemoStep,
  notificationsDemoStep,
  calendarDemoStep,
  protectionDemoStep,
  pluginsDemoStep,
  backgroundChecksDemoStep,
  chatDemoStep,
  documentsDemoStep,
  announcementsDemoStep,
  governingDemoStep,
  // Bookkeeping (P3.5) before the later steps, so SVK's newest audit events stay mixed.
  accountingDemoStep,
  // Payments (P3.6) after the books, so the paid one is posted.
  paymentsDemoStep,
  // Member fees (P3.7) after the payments, so Anna pays with the fake provider.
  feesDemoStep,
  // Team cash desks (P3.8): after the fees (fee payers) and payments (the
  // fake provider); before the later steps, so SVK's newest audit events
  // stay mixed.
  cashDesksDemoStep,
  // Sections and collections (P3.20): after the cash desks (F2017's desk).
  sectionsDemoStep,
  // Club budgets (P3.10): after the books, the desks and the sections.
  budgetsDemoStep,
  carpoolsDemoStep,
  // After the car pools' match (P2.10).
  callUpsDemoStep,
  [
    // Clothing sizes and jersey numbers (P2.11).
    sizesDemoStep,
    // Dietary choices and allergies (P3.4).
    dietaryDemoStep,
    dutiesDemoStep,
  ],
  // Claims paid out and shifts bought out (P3.9), after the fees, desks and duties.
  payoutsDemoStep,
  // The programmes book the duties' types (P2.13).
  programmesDemoStep,
  // Activity profiles (P3.23) before the matches: the sport's words and tools.
  profilesDemoStep,
  [
    // The choir's works and its concert (P3.23 part B).
    repertoireDemoStep,
    // The scout troop's patrols and badges (P3.23 part C).
    badgesDemoStep,
    // SVK's exercises and a session plan (P3.13).
    trainingLibraryDemoStep,
  ],
  // Match documentation (P3.22): after the call-ups and answers.
  matchesDemoStep,
  // Public club pages (P3.11): after the matches, whose results IKN shows.
  publicPagesDemoStep,
  // Facility booking (P3.15): SVK's sports hall.
  bookingsDemoStep,
  // Profile pictures (P3.3): a few adults.
  picturesDemoStep,
  // Watches (P3.19): the clubs follow their federations' news; before the
  // automations, so the forwarded item's draft is history to them.
  watchesDemoStep,
  // Automations (P3.18) last: the earlier events are history to them.
  automationsDemoStep,
  // The operator console (P3.26): counts what the steps before it made.
  operatorConsoleDemoStep,
  supportDemoStep,
  // Bookkeeping (P3.5): SVK and FIL keep their books.
];

export interface SeedOptions {
  scenario: Scenario;
  /** load: number of clubs (about 200 people each). */
  size?: number;
  data?: DemoData;
  log?: (message: string) => void;
}

export async function seed(
  env: Omit<SeedEnvironment, "clock" | "generator"> & { clock?: SeedClock },
  options: SeedOptions,
): Promise<DemoResult | null> {
  const full: SeedEnvironment = {
    ...env,
    ...(options.log ? { log: options.log } : {}),
    clock: env.clock ?? new SeedClock(),
    // Fixed seeds: the same scenario gives the same generated people.
    generator: new Generator(
      options.scenario === "demo" ? 20_260_101 : 7,
      namespaceOf(options.scenario),
    ),
  };
  const log = options.log ?? (() => undefined);
  switch (options.scenario) {
    case "demo": {
      const data = options.data ?? loadDemoData();
      const coreStarted = performance.now();
      const result = await seedCore(full, data);
      log(
        `core: ${data.personas.length} personas, ${data.clubs.length} clubs, ${data.groups.length} groups (${((performance.now() - coreStarted) / 1000).toFixed(1)} s)`,
      );
      const run = async (step: DemoStep) => {
        const started = performance.now();
        await step.run(full, data, result);
        log(`${step.name}: done (${((performance.now() - started) / 1000).toFixed(1)} s)`);
      };
      for (const step of DEMO_STEPS) {
        await Promise.all(("run" in step ? [step] : step).map(run));
      }
      // The demo invitations can be tried at once (fixed secrets, development data).
      for (const i of data.relationships.invitations) {
        if (i.kind === "link") log(`invitation (${i.club}): /join/${i.token}`);
        if (i.kind === "code") log(`invitation (${i.club}): code ${i.code}`);
      }
      return result;
    }
    case "minimal":
      await seedMinimal(full);
      log("minimal: one club, three people");
      return null;
    case "load":
      await seedLoad(full, options.size ?? 1_000);
      log(`load: ${options.size ?? 1_000} clubs`);
      return null;
  }
}

function namespaceOf(scenario: Scenario): number {
  return { demo: 0x100, minimal: 0x200, load: 0x300 }[scenario];
}

export type { DemoStep, SeedEnvironment };
