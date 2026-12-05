// SPDX-License-Identifier: AGPL-3.0-only
// Adoptions of fiscal years and reopening requests with their signatures
// (P3.5 decisions 15 and 16). Tenant-scoped like the rest of the books.
import { sql, type Tx } from "@clubadmin/db";
import type {
  AdoptionBody,
  DischargeDecision,
  ReopeningSignerRole,
  ReopeningStatus,
} from "@clubadmin/shared";
import { reopeningSignerRole } from "@clubadmin/shared";

const iso = (v: Date | string): string =>
  typeof v === "string" ? v.slice(0, 10) : v.toISOString().slice(0, 10);

export interface AdoptionRow {
  id: string;
  fiscalYearId: string;
  body: AdoptionBody;
  adoptedOn: string;
  eventId: string | null;
  decisionId: string | null;
  minutesDocumentId: string | null;
  auditReportDocumentId: string | null;
  discharge: DischargeDecision | null;
  recordedByPersonId: string | null;
  createdAt: Date;
  supersededAt: Date | null;
}

export async function adoptions(tx: Tx, yearId: string): Promise<AdoptionRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    fiscal_year_id: string;
    body: AdoptionBody;
    adopted_on: Date | string;
    event_id: string | null;
    decision_id: string | null;
    minutes_document_id: string | null;
    audit_report_document_id: string | null;
    discharge: DischargeDecision | null;
    recorded_by_person_id: string | null;
    created_at: Date;
    superseded_at: Date | null;
  }>(sql`
    SELECT id, fiscal_year_id, body, adopted_on, event_id, decision_id, minutes_document_id,
      audit_report_document_id, discharge, recorded_by_person_id, created_at, superseded_at
    FROM public.accounting_year_adoptions
    WHERE fiscal_year_id = ${yearId}::uuid AND club_id = app.current_club_id()
    ORDER BY id DESC`);
  return rows.map((r) => ({
    id: r.id,
    fiscalYearId: r.fiscal_year_id,
    body: r.body,
    adoptedOn: iso(r.adopted_on),
    eventId: r.event_id,
    decisionId: r.decision_id,
    minutesDocumentId: r.minutes_document_id,
    auditReportDocumentId: r.audit_report_document_id,
    discharge: r.discharge,
    recordedByPersonId: r.recorded_by_person_id,
    createdAt: new Date(r.created_at),
    supersededAt: r.superseded_at ? new Date(r.superseded_at) : null,
  }));
}

export async function insertAdoption(
  tx: Tx,
  a: Omit<AdoptionRow, "createdAt" | "supersededAt">,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.accounting_year_adoptions (id, club_id, fiscal_year_id, body, adopted_on,
      event_id, decision_id, minutes_document_id, audit_report_document_id, discharge,
      recorded_by_person_id)
    VALUES (${a.id}::uuid, app.current_club_id(), ${a.fiscalYearId}::uuid, ${a.body},
      ${a.adoptedOn}::date, ${a.eventId}::uuid, ${a.decisionId}::uuid, ${a.minutesDocumentId}::uuid,
      ${a.auditReportDocumentId}::uuid, ${a.discharge}, ${a.recordedByPersonId}::uuid)`);
}

// --- Reopening requests ---------------------------------------------------------------

export interface ReopeningRow {
  id: string;
  fiscalYearId: string;
  startsOn: string;
  endsOn: string;
  reason: string;
  requestedByPersonId: string | null;
  requiredSignatures: number;
  requiresAuditor: boolean;
  status: ReopeningStatus;
  createdAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
}

export interface ReopeningSignatureRow {
  id: string;
  reopeningId: string;
  signerPersonId: string;
  role: ReopeningSignerRole;
  decision: "approve" | "refuse" | null;
  level: "simple" | null;
  provider: string | null;
  signedAt: Date | null;
}

type RawReopening = {
  id: string;
  fiscal_year_id: string;
  starts_on: Date | string;
  ends_on: Date | string;
  reason: string;
  requested_by_person_id: string | null;
  required_signatures: number;
  requires_auditor: boolean;
  status: ReopeningStatus;
  created_at: Date;
  expires_at: Date;
  decided_at: Date | null;
};

const REOPENING_COLUMNS = sql`r.id, r.fiscal_year_id, y.starts_on, y.ends_on, r.reason,
  r.requested_by_person_id, r.required_signatures, r.requires_auditor, r.status, r.created_at,
  r.expires_at, r.decided_at`;

const toReopening = (r: RawReopening): ReopeningRow => ({
  id: r.id,
  fiscalYearId: r.fiscal_year_id,
  startsOn: iso(r.starts_on),
  endsOn: iso(r.ends_on),
  reason: r.reason,
  requestedByPersonId: r.requested_by_person_id,
  requiredSignatures: r.required_signatures,
  requiresAuditor: r.requires_auditor,
  status: r.status,
  createdAt: new Date(r.created_at),
  expiresAt: new Date(r.expires_at),
  decidedAt: r.decided_at ? new Date(r.decided_at) : null,
});

export async function reopening(
  tx: Tx,
  id: string,
  forUpdate = false,
): Promise<ReopeningRow | null> {
  const { rows } = await tx.execute<RawReopening>(sql`
    SELECT ${REOPENING_COLUMNS} FROM public.accounting_year_reopenings r
    JOIN public.accounting_fiscal_years y ON y.id = r.fiscal_year_id
    WHERE r.id = ${id}::uuid AND r.club_id = app.current_club_id()
    ${forUpdate ? sql`FOR UPDATE OF r` : sql``}`);
  return rows[0] ? toReopening(rows[0]) : null;
}

/** A year's requests, newest first (a handful per year at most). */
export async function reopenings(tx: Tx, yearId: string): Promise<ReopeningRow[]> {
  const { rows } = await tx.execute<RawReopening>(sql`
    SELECT ${REOPENING_COLUMNS} FROM public.accounting_year_reopenings r
    JOIN public.accounting_fiscal_years y ON y.id = r.fiscal_year_id
    WHERE r.fiscal_year_id = ${yearId}::uuid AND r.club_id = app.current_club_id()
    ORDER BY r.id DESC LIMIT 50`);
  return rows.map(toReopening);
}

export async function insertReopening(
  tx: Tx,
  r: Pick<
    ReopeningRow,
    | "id"
    | "fiscalYearId"
    | "reason"
    | "requestedByPersonId"
    | "requiredSignatures"
    | "requiresAuditor"
  > & { expiryDays: number },
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.accounting_year_reopenings (id, club_id, fiscal_year_id, reason,
      requested_by_person_id, required_signatures, requires_auditor, expires_at)
    VALUES (${r.id}::uuid, app.current_club_id(), ${r.fiscalYearId}::uuid, ${r.reason},
      ${r.requestedByPersonId}::uuid, ${r.requiredSignatures}, ${r.requiresAuditor},
      now() + make_interval(days => ${r.expiryDays}))
    ON CONFLICT (fiscal_year_id) WHERE status = 'pending' DO NOTHING
    RETURNING id`);
  return rows.length > 0;
}

export async function setReopeningStatus(
  tx: Tx,
  id: string,
  status: Exclude<ReopeningStatus, "pending">,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.accounting_year_reopenings SET status = ${status}, decided_at = now()
    WHERE id = ${id}::uuid AND club_id = app.current_club_id() AND status = 'pending'`);
}

export async function signatures(
  tx: Tx,
  reopeningIds: readonly string[],
): Promise<Map<string, ReopeningSignatureRow[]>> {
  const out = new Map<string, ReopeningSignatureRow[]>();
  if (reopeningIds.length === 0) return out;
  const { rows } = await tx.execute<{
    id: string;
    reopening_id: string;
    signer_person_id: string;
    role: ReopeningSignerRole;
    decision: "approve" | "refuse" | null;
    level: "simple" | null;
    provider: string | null;
    signed_at: Date | null;
  }>(sql`
    SELECT id, reopening_id, signer_person_id, role, decision, level, provider, signed_at
    FROM public.accounting_year_reopening_signatures
    WHERE reopening_id = ANY (${`{${reopeningIds.join(",")}}`}::uuid[])
      AND club_id = app.current_club_id()
    ORDER BY id`);
  for (const r of rows) {
    const list = out.get(r.reopening_id) ?? [];
    list.push({
      id: r.id,
      reopeningId: r.reopening_id,
      signerPersonId: r.signer_person_id,
      role: r.role,
      decision: r.decision,
      level: r.level,
      provider: r.provider,
      signedAt: r.signed_at ? new Date(r.signed_at) : null,
    });
    out.set(r.reopening_id, list);
  }
  return out;
}

export async function insertSigners(
  tx: Tx,
  reopeningId: string,
  signers: readonly { personId: string; role: ReopeningSignerRole }[],
): Promise<void> {
  if (signers.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.accounting_year_reopening_signatures (club_id, reopening_id, signer_person_id, role)
    VALUES ${sql.join(
      signers.map(
        (s) => sql`(app.current_club_id(), ${reopeningId}::uuid, ${s.personId}::uuid, ${s.role})`,
      ),
      sql`, `,
    )}`);
}

export async function markSigned(
  tx: Tx,
  s: {
    reopeningId: string;
    signerPersonId: string;
    decision: "approve" | "refuse";
    level: "simple";
    provider: string;
    sha256: string;
    signedAt: Date;
  },
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    UPDATE public.accounting_year_reopening_signatures
    SET decision = ${s.decision}, level = ${s.level}, provider = ${s.provider}, sha256 = ${s.sha256},
      signed_at = ${s.signedAt.toISOString()}::timestamptz
    WHERE reopening_id = ${s.reopeningId}::uuid AND signer_person_id = ${s.signerPersonId}::uuid
      AND club_id = app.current_club_id() AND signed_at IS NULL
    RETURNING id`);
  return rows.length > 0;
}

/**
 * The people of the club who may sign reopenings (a current club role with
 * club.accounting.sign_reopening) among those given, with why they sign
 * (from their permissions, ADR 0046).
 */
export async function eligibleSigners(
  tx: Tx,
  /** null: everyone in the club who may sign. */
  personIds: readonly string[] | null,
): Promise<Map<string, ReopeningSignerRole>> {
  const out = new Map<string, ReopeningSignerRole>();
  if (personIds?.length === 0) return out;
  const { rows } = await tx.execute<{
    person_id: string;
    audits: boolean;
    closes: boolean;
    chair: boolean;
    club_manager: boolean;
  }>(sql`
    SELECT a.person_id,
      bool_or(rp.permission = 'club.accounting.audit') AS audits,
      bool_or(rp.permission = 'club.accounting.close') AS closes,
      bool_or(a.role = 'chair') AS chair,
      bool_or(a.role = 'club_manager') AS club_manager
    FROM public.club_role_assignments a
    JOIN public.role_permissions rp ON rp.club_id = a.club_id AND rp.role_id = a.role_id
    WHERE a.club_id = app.current_club_id() AND a.valid_to IS NULL
      AND (${personIds === null}::boolean
        OR a.person_id = ANY (${`{${(personIds ?? []).join(",")}}`}::uuid[]))
    GROUP BY a.person_id
    HAVING bool_or(rp.permission = 'club.accounting.sign_reopening')`);
  for (const r of rows) {
    out.set(
      r.person_id,
      reopeningSignerRole({
        audits: r.audits,
        closes: r.closes,
        chair: r.chair,
        clubManager: r.club_manager,
      }),
    );
  }
  return out;
}

/** Whether the club has someone who audits the books and may sign reopenings. */
export async function hasSigningAuditor(tx: Tx): Promise<boolean> {
  const { rows } = await tx.execute<{ yes: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.club_role_assignments a
      JOIN public.role_permissions rp ON rp.club_id = a.club_id AND rp.role_id = a.role_id
      WHERE a.club_id = app.current_club_id() AND a.valid_to IS NULL
      GROUP BY a.person_id
      HAVING bool_or(rp.permission = 'club.accounting.audit')
        AND bool_or(rp.permission = 'club.accounting.sign_reopening')) AS yes`);
  return rows[0]?.yes ?? false;
}

export interface MyReopeningRequestRow {
  reopeningId: string;
  clubId: string;
  clubName: string;
  fiscalYearId: string;
  startsOn: string;
  endsOn: string;
  role: ReopeningSignerRole;
  requestedAt: Date;
  expiresAt: Date;
}

export async function myReopeningRequests(tx: Tx, limit: number): Promise<MyReopeningRequestRow[]> {
  const { rows } = await tx.execute<{
    reopening_id: string;
    club_id: string;
    club_name: string;
    fiscal_year_id: string;
    starts_on: Date | string;
    ends_on: Date | string;
    role: ReopeningSignerRole;
    requested_at: Date;
    expires_at: Date;
  }>(sql`
    SELECT reopening_id, club_id, club_name, fiscal_year_id, starts_on, ends_on, role,
      requested_at, expires_at
    FROM app.my_reopening_requests(${limit})`);
  return rows.map((r) => ({
    reopeningId: r.reopening_id,
    clubId: r.club_id,
    clubName: r.club_name,
    fiscalYearId: r.fiscal_year_id,
    startsOn: iso(r.starts_on),
    endsOn: iso(r.ends_on),
    role: r.role,
    requestedAt: new Date(r.requested_at),
    expiresAt: new Date(r.expires_at),
  }));
}
