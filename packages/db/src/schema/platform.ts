// SPDX-License-Identifier: AGPL-3.0-only
// Platform operators and the time-limited support access clubs grant them
// (docs/domain-model.md, "Platform tables"). Operators have no access to club
// data without a grant (ADR 0006, ADR 0023). Also the revoked sessions of the
// mobile app (ADR 0028).

import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { clubRef, personRef } from "./clubs.ts";
import { id, timestamps, tz, validity, validPeriod } from "./columns.ts";
import { people } from "./people.ts";

/** People who operate the hosted platform. Written only by operator tooling. */
export const platformOperators = pgTable(
  "platform_operators",
  {
    id: id(),
    personId: personRef(),
    ...validity,
    ...timestamps,
  },
  (t) => [
    uniqueIndex("platform_operators_open_unique")
      .on(t.personId)
      .where(sql`${t.validTo} IS NULL`),
    check("platform_operators_valid_period", validPeriod(t.validFrom, t.validTo)),
  ],
);

/** Access a club gave the support in a case, until it expires or is taken back (ADR 0084, part D). */
export const supportAccessGrants = pgTable(
  "support_access_grants",
  {
    id: id(),
    clubId: clubRef(),
    /** The support case it belongs to (P3.26 part D); a row without one opens nothing. */
    caseId: uuid(),
    /** Who handled the case when it was given; null: whoever takes it first. */
    operatorPersonId: uuid().references(() => people.id),
    grantedByPersonId: uuid()
      .notNull()
      .references(() => people.id),
    /** Before there were cases. */
    reason: text(),
    expiresAt: timestamp(tz).notNull(),
    revokedAt: timestamp(tz),
    revokedByPersonId: uuid().references(() => people.id),
    ...timestamps,
  },
  (t) => [
    index("support_access_grants_operator_idx")
      .on(t.operatorPersonId)
      .where(sql`${t.revokedAt} IS NULL`),
    index("support_access_grants_club_idx").on(t.clubId, t.expiresAt),
    check("support_access_grants_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

/**
 * Revoked sessions of the mobile app: the truth behind the API's deny list in
 * Valkey. Written once, deleted by the worker after expiry; names nobody.
 */
export const revokedAppSessions = pgTable(
  "revoked_app_sessions",
  {
    id: id(),
    /** A hash of the identity provider's session ID, as in the sessions list. */
    handle: text().notNull(),
    expiresAt: timestamp(tz).notNull(),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    unique("revoked_app_sessions_handle_key").on(t.handle),
    check("revoked_app_sessions_handle", sql`${t.handle} ~ '^m-[A-Za-z0-9_-]{22}$'`),
    check("revoked_app_sessions_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
    index("revoked_app_sessions_expires_idx").on(t.expiresAt),
  ],
);
