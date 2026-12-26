// SPDX-License-Identifier: AGPL-3.0-only
// What seed steps get: the database, the domain services, the clock, the
// deterministic generator and the superuser hooks of the seed command.

import type { Database } from "@laganda/db";
import type { OperatorAppointment } from "@laganda/db/admin";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";

import type { CoreServices } from "../domain-services.ts";
import type { DemoData } from "./demodata.ts";
import type { Generator } from "./generator.ts";
import type { SeedClock } from "./time.ts";

export interface SeedEnvironment {
  db: Database;
  services: CoreServices;
  clock: SeedClock;
  generator: Generator;
  /** As the installer does for the first one: registers a platform operator. */
  addPlatformOperator(personId: string, appointment?: OperatorAppointment): Promise<void>;
  /** Superuser SQL for the load scenario's fast path. */
  admin(sql: string): Promise<void>;
  /** BILLING_ENABLED: the demo gets plans and subscriptions (P0.12). */
  billingEnabled?: boolean;
  /** INVITATION_TOKEN_KEY: the demo's email invitations get tokens the worker can mail (ADR 0032). */
  invitationTokenKey?: string | undefined;
  /** CALENDAR_TOKEN_KEY: the demo answer link is printed with it (P1.11). */
  calendarTokenKey?: string | undefined;
  /** S3_*: demo files are stored, so downloads work (P2.2); without it only their rows. */
  storage?: ObjectStorage | null;
  /** Where the seed prints what can be tried (demo secrets). */
  log?: (message: string) => void;
}

/** A step of the demo scenario; modules add theirs after "core" (ADR 0026). */
export interface DemoStep {
  name: string;
  run(env: SeedEnvironment, data: DemoData, core: DemoResult): Promise<void>;
}

export interface DemoResult {
  /** Fixed IDs by key (personas, clubs, groups). */
  ids: Map<string, string>;
  /** Generated members per group key, in creation order. */
  generated: Map<string, string[]>;
}
