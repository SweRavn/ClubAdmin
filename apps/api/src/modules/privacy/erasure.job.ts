// SPDX-License-Identifier: AGPL-3.0-only
// privacy:erase (P1.8b, ADR 0041): runs the account deletions and ward
// erasures whose grace period has passed, every ten minutes, in the API's
// job runner (ADR 0033: it acts through the domain services and the
// sessions). Per request, idempotently and one transaction at a time: the
// blockers are checked again (a role given during the grace period stops
// it, error_code `blocked`, and the person is told); each person leaves
// every club as the system, their guardianships end, their export files go;
// then privacy.erase_person runs as laganda_retention. After the database
// part the sessions are revoked and the Zitadel user deleted; the database
// erasure is never rolled back. No notice afterwards: the address is gone.
//
// A request is done only when nothing is left to delete, the Zitadel user
// included (SEC-003). Until then it stays `running` with an error_code and
// is tried again every ten minutes, without end: the person was promised
// it, and has no login left to ask with. Each failed try is a warning in the
// log (IDs and codes) and counts in laganda.erasure.runs, which the alert
// LagandaErasureStuck is built on. Codes:
//   erasure_unavailable  no laganda_retention connection
//   idp_unavailable      a Zitadel user to delete, but no ZITADEL_API_TOKEN
//   idp_failed           Zitadel did not delete the user
//   retry                anything else

import { type Database, outbox, sql } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import { type Counter, metrics } from "@opentelemetry/api";

import type { GuardianshipsService } from "../guardianships/index.ts";
import { assignmentFactsAsRetention } from "./data-rights.repository.ts";
import { erasureBlockersInTx } from "./erasure.service.ts";
import type { LeavingService } from "./leaving.service.ts";
import type { OutstandingObligationsProvider } from "./outstanding-obligations.ts";

const JOB = "privacy:erase";

type Outcome =
  "done" | "blocked" | "erasure_unavailable" | "idp_unavailable" | "idp_failed" | "retry";

// Made at the first use: a meter fetched before telemetry starts counts nothing.
let runs: Counter | undefined;
function countRun(outcome: Outcome): void {
  runs ??= metrics.getMeter("laganda-api").createCounter("laganda.erasure.runs", {
    description: "Tries to finish an account deletion or ward erasure, by outcome",
  });
  runs.add(1, { outcome });
}

export interface ErasureJobDeps {
  db: Database;
  /** laganda_retention: privacy.erase_person (null: requests wait, erasure_unavailable). */
  retentionDb: Database | null;
  storage: ObjectStorage | null;
  leaving: LeavingService;
  guardianships: GuardianshipsService;
  obligations: readonly OutstandingObligationsProvider[];
  sessions: {
    revokeAllOf(personId: string): Promise<number>;
    /** The login makes no new account from now on. */
    denyLogin(idpSubject: string): Promise<void>;
  };
  /** Deletes the Zitadel user (absent with DEV_AUTH only or without the machine user). */
  zitadelUsers?: { delete(userId: string): Promise<void> } | undefined;
  logger?: { warn(details: object, message: string): void } | undefined;
}

interface DueRow {
  id: string;
  person_id: string;
  kind: "account_deletion" | "ward_erasure";
  include_ward_ids: string[];
  attempts: number;
  [key: string]: unknown;
}

async function setError(db: Database, id: string, code: Outcome): Promise<void> {
  await db.withSystem(JOB, {}, (tx) =>
    tx.execute(sql`UPDATE public.erasure_requests SET error_code = ${code} WHERE id = ${id}`),
  );
}

/** The Zitadel user still to be deleted for a request, if any. */
async function pendingLogin(db: Database, id: string): Promise<string | null> {
  const { rows } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ pending_idp_subject: string | null }>(sql`
      SELECT pending_idp_subject FROM public.erasure_requests WHERE id = ${id}`),
  );
  return rows[0]?.pending_idp_subject ?? null;
}

/** Which of these people have a login of their own. */
async function withLogin(db: Database, personIds: readonly string[]): Promise<Set<string>> {
  if (personIds.length === 0) return new Set();
  const { rows } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ person_id: string }>(sql`
      SELECT person_id FROM public.accounts
      WHERE person_id = ANY (${`{${personIds.join(",")}}`}::uuid[]) AND idp_subject IS NOT NULL`),
  );
  return new Set(rows.map((r) => r.person_id));
}

/** Erases one person (idempotent): leaves the clubs, ends guardianships, deletes files, erases. */
async function erasePerson(
  deps: ErasureJobDeps & { retentionDb: Database },
  request: DueRow,
  personId: string,
): Promise<void> {
  const { rows: clubs } = await deps.db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT club_id FROM public.club_memberships
      WHERE person_id = ${personId} AND valid_to IS NULL`),
  );
  for (const { club_id: clubId } of clubs) {
    await deps.db.withSystem(JOB, { clubId }, (tx) =>
      deps.leaving.leaveForErasureInTx(tx, clubId, personId),
    );
  }
  const files = await deps.db.withSystem(JOB, {}, async (tx) => {
    await deps.guardianships.endAllOfPersonInTx(tx, personId);
    // The login to delete after the database erasure (which clears it).
    if (personId === request.person_id && request.kind === "account_deletion") {
      await tx.execute(sql`
        UPDATE public.erasure_requests r SET pending_idp_subject = a.idp_subject
        FROM public.accounts a
        WHERE r.id = ${request.id} AND a.person_id = ${personId} AND a.idp_subject IS NOT NULL`);
    }
    const { rows } = await tx.execute<{ object_key: string }>(sql`
      SELECT object_key FROM public.data_exports
      WHERE (subject_person_id = ${personId} OR requested_by_person_id = ${personId})
        AND object_key IS NOT NULL`);
    return rows.map((r) => r.object_key);
  });
  for (const key of files) await deps.storage?.deleteObject(key);
  // Before the account lets go of the login, or a request in between would
  // make a new person of it.
  const login = personId === request.person_id ? await pendingLogin(deps.db, request.id) : null;
  if (login) await deps.sessions.denyLogin(login);
  const reason =
    request.kind === "account_deletion" && personId === request.person_id
      ? "account_deleted"
      : "ward_erased";
  await deps.retentionDb.withSystem(JOB, {}, (tx) =>
    tx.execute(sql`SELECT privacy.erase_person(${personId}, ${reason})`),
  );
  await deps.sessions.revokeAllOf(personId);
}

async function runOne(deps: ErasureJobDeps, request: DueRow): Promise<Outcome> {
  const retentionDb = deps.retentionDb;
  if (!retentionDb) return "erasure_unavailable";
  // A guardian erases only wards without a login (ADR 0041). One who got a
  // login during the grace period decides for themselves: they are kept when
  // the guardian's account goes, and their own erasure is stopped.
  const wards =
    request.kind === "account_deletion" ? request.include_ward_ids : [request.person_id];
  const ownLogin = await withLogin(deps.db, wards);
  const people =
    request.kind === "account_deletion"
      ? [request.person_id, ...wards.filter((id) => !ownLogin.has(id))]
      : [request.person_id];
  // As laganda_retention, which sees every club's rows (the caller filter of
  // app.erasure_assignments does not apply to a job).
  const blockers = await retentionDb.withSystem(JOB, {}, (tx) =>
    erasureBlockersInTx(tx, people, deps.obligations, assignmentFactsAsRetention),
  );
  if (blockers.length > 0 || (request.kind === "ward_erasure" && ownLogin.size > 0)) {
    await deps.db.withSystem(JOB, {}, async (tx) => {
      await tx.execute(sql`
        UPDATE public.erasure_requests SET status = 'failed', error_code = 'blocked'
        WHERE id = ${request.id}`);
      await outbox.publish(tx, "privacy.erasure.blocked", { requestId: request.id });
    });
    return "blocked";
  }
  for (const personId of people) {
    await erasePerson({ ...deps, retentionDb }, request, personId);
  }
  const idpSubject = await pendingLogin(deps.db, request.id);
  if (idpSubject) {
    if (!deps.zitadelUsers) return "idp_unavailable";
    try {
      // A user already gone counts as deleted (zitadelUsers).
      await deps.zitadelUsers.delete(idpSubject);
    } catch {
      return "idp_failed";
    }
  }
  await deps.db.withSystem(JOB, {}, (tx) =>
    tx.execute(sql`
      UPDATE public.erasure_requests
      SET status = 'done', done_at = now(), error_code = NULL, pending_idp_subject = NULL
      WHERE id = ${request.id}`),
  );
  return "done";
}

/**
 * Takes the due requests (scheduled past their date, or running and not
 * finished) and runs each. Returns how many finished. Those tried least go
 * first: requests that cannot finish never keep the others waiting.
 */
export async function runDueErasures(deps: ErasureJobDeps, limit = 20): Promise<number> {
  const { rows: due } = await deps.db.withSystem(JOB, {}, (tx) =>
    tx.execute<DueRow>(sql`
      UPDATE public.erasure_requests r
      SET status = 'running', started_at = coalesce(r.started_at, now()), attempts = r.attempts + 1
      WHERE r.id IN (
        SELECT id FROM public.erasure_requests
        WHERE status IN ('scheduled', 'running') AND scheduled_for <= now()
        ORDER BY attempts, scheduled_for FOR UPDATE SKIP LOCKED LIMIT ${limit})
      RETURNING r.id, r.person_id, r.kind, r.include_ward_ids, r.attempts`),
  );
  let done = 0;
  for (const request of due) {
    let outcome: Outcome;
    try {
      outcome = await runOne(deps, request);
    } catch {
      // The next run retries (the database part is idempotent).
      outcome = "retry";
    }
    countRun(outcome);
    if (outcome === "done") {
      done++;
      continue;
    }
    if (outcome === "blocked") continue;
    // IDs and codes only: an error's message may quote what it was about.
    deps.logger?.warn(
      { requestId: request.id, code: outcome, attempts: request.attempts },
      "erasure not finished; it is tried again",
    );
    await setError(deps.db, request.id, outcome);
  }
  return done;
}
