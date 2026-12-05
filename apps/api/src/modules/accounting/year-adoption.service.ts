// SPDX-License-Identifier: AGPL-3.0-only
// Adoption and reopening of fiscal years (P3.5 decisions 15 and 16, ADR
// 0063). The adopting body's decision (the annual meeting in Sweden and
// Norway) locks a closed year; under the lock rule `closing` the year is
// locked when closed. A locked year reopens only by a multi-signature
// request: a holder of club.accounting.close asks with a reason and names
// the signers (signing it as the first), each signs or refuses with a
// recent second factor (ADR 0049: level `simple`, the SHA-256 of the
// request), and the year reopens in the transaction of the last required
// signature. Any refusal ends the request; it expires after 30 days.
import { createHash } from "node:crypto";

import {
  type ActorContext,
  audit,
  type Database,
  isForeignKeyViolation,
  outbox,
  savepoint,
  type TenantContext,
  type Tx,
} from "@clubadmin/db";
import type { SignatureProvider } from "@clubadmin/server-kit/signatures";
import {
  type AdoptFiscalYearInput,
  AdoptFiscalYearSchema,
  type CreateReopeningInput,
  CreateReopeningSchema,
  REOPENING_EXPIRY_DAYS,
  type ReopeningSignerRole,
  type SignReopeningInput,
  SignReopeningSchema,
  signsAsAuditor,
  uuidv7,
} from "@clubadmin/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { MeetingsService } from "../meetings/index.ts";
import * as books from "./accounting.repository.ts";
import type { AccountingService } from "./accounting.service.ts";
import * as repo from "./year-adoption.repository.ts";

export interface ReopeningView {
  reopening: repo.ReopeningRow;
  signatures: repo.ReopeningSignatureRow[];
  sha256: string;
}

/** The SHA-256 (hex) of what the signers sign: the request, canonically. */
export function reopeningHash(clubId: string, r: repo.ReopeningRow): string {
  const canonical = JSON.stringify({
    type: "accounting.reopening",
    id: r.id,
    clubId,
    fiscalYearId: r.fiscalYearId,
    startsOn: r.startsOn,
    endsOn: r.endsOn,
    reason: r.reason,
    requiredSignatures: r.requiredSignatures,
    requiresAuditor: r.requiresAuditor,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** Whether the approvals so far reopen the year. */
export function approvalsSuffice(
  r: Pick<repo.ReopeningRow, "requiredSignatures" | "requiresAuditor">,
  signatures: readonly Pick<repo.ReopeningSignatureRow, "decision" | "role">[],
): boolean {
  const approved = signatures.filter((s) => s.decision === "approve");
  return (
    approved.length >= r.requiredSignatures &&
    (!r.requiresAuditor || approved.some((s) => signsAsAuditor(s.role)))
  );
}

export class YearAdoptionService {
  private readonly db: Database;
  private readonly accounting: AccountingService;
  private readonly meetings: MeetingsService;
  private readonly signer: SignatureProvider;

  constructor(
    db: Database,
    deps: { accounting: AccountingService; meetings: MeetingsService; signer: SignatureProvider },
  ) {
    this.db = db;
    this.accounting = deps.accounting;
    this.meetings = deps.meetings;
    this.signer = deps.signer;
  }

  // --- Adoption -------------------------------------------------------------------------

  adoptions(context: TenantContext, yearId: string): Promise<repo.AdoptionRow[]> {
    return this.db.withTenant(context, async (tx) => {
      await requireSettings(tx);
      if (!(await books.year(tx, yearId))) throw new DomainError("not_found");
      return repo.adoptions(tx, yearId);
    });
  }

  /**
   * Records that the adopting body adopted a closed year's accounts: the
   * year becomes `adopted` (locked whatever the lock rule).
   */
  adopt(
    context: TenantContext,
    yearId: string,
    input: AdoptFiscalYearInput,
  ): Promise<repo.AdoptionRow> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(AdoptFiscalYearSchema, input);
      const me = actorPersonId(context);
      await requireSettings(tx, true);
      const year = await books.year(tx, yearId, true);
      if (!year) throw new DomainError("not_found");
      if (year.status === "adopted") throw new DomainError("fiscal_year_adopted");
      if (year.status !== "closed") throw new DomainError("fiscal_year_not_closed");
      if (data.adoptedOn <= year.endsOn) throw new DomainError("adoption_before_year_end");
      let eventId = data.eventId ?? null;
      const decisionId = data.decisionId ?? null;
      if (decisionId) {
        const meeting = await this.meetings.decisionMeetingInTx(tx, decisionId);
        if (!meeting || (eventId && meeting.eventId !== eventId)) {
          throw new DomainError("adoption_reference_unknown");
        }
        eventId ??= meeting.eventId;
      }
      const id = uuidv7();
      try {
        await savepoint(tx, () =>
          repo.insertAdoption(tx, {
            id,
            fiscalYearId: yearId,
            body: data.body,
            adoptedOn: data.adoptedOn,
            eventId,
            decisionId,
            minutesDocumentId: data.minutesDocumentId ?? null,
            auditReportDocumentId: data.auditReportDocumentId ?? null,
            discharge: data.discharge ?? null,
            recordedByPersonId: me,
          }),
        );
      } catch (error) {
        if (isForeignKeyViolation(error)) throw new DomainError("adoption_reference_unknown");
        throw error;
      }
      await books.setYearStatus(tx, yearId, "adopted", me);
      await audit.record(tx, {
        action: "accounting.year.adopted",
        resourceType: "accounting_fiscal_year",
        resourceId: yearId,
        changedFields: ["status", "adoption"],
      });
      const adoption = (await repo.adoptions(tx, yearId)).find((a) => a.id === id);
      if (!adoption) throw new Error("adoption vanished");
      return adoption;
    });
  }

  // --- Reopening requests ---------------------------------------------------------------

  reopenings(context: TenantContext, yearId: string): Promise<ReopeningView[]> {
    return this.db.withTenant(context, async (tx) => {
      await requireSettings(tx);
      if (!(await books.year(tx, yearId))) throw new DomainError("not_found");
      const rows = await repo.reopenings(tx, yearId);
      const signatures = await repo.signatures(
        tx,
        rows.map((r) => r.id),
      );
      return rows.map((r) => ({
        reopening: r,
        signatures: signatures.get(r.id) ?? [],
        sha256: reopeningHash(context.clubId, r),
      }));
    });
  }

  /** Who may sign a reopening, with the role they sign as, and what a request needs. */
  signers(context: TenantContext): Promise<{
    signers: { personId: string; role: ReopeningSignerRole }[];
    requiredSignatures: number;
    requiresAuditor: boolean;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const settings = await requireSettings(tx);
      const roles = await repo.eligibleSigners(tx, null);
      const signers = [...roles].map(([personId, role]) => ({ personId, role }));
      return {
        signers,
        requiredSignatures: settings.reopenSignatures,
        requiresAuditor:
          settings.reopenRequiresAuditor && signers.some((s) => signsAsAuditor(s.role)),
      };
    });
  }

  reopening(context: TenantContext, reopeningId: string): Promise<ReopeningView> {
    return this.db.withTenant(context, async (tx) => {
      await requireSettings(tx);
      return view(tx, context.clubId, reopeningId);
    });
  }

  /**
   * Asks to reopen a locked year: the requester and the named signers must
   * hold club.accounting.sign_reopening; together they reach the club's
   * number of signatures and, when the club requires it and has one, an
   * auditor. The requester signs it at once.
   */
  request(
    context: TenantContext,
    yearId: string,
    input: CreateReopeningInput,
  ): Promise<ReopeningView> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CreateReopeningSchema, input);
      const me = actorPersonId(context);
      const settings = await requireSettings(tx, true);
      const year = await books.year(tx, yearId, true);
      if (!year) throw new DomainError("not_found");
      if (year.status === "open") throw new DomainError("fiscal_year_not_closed");
      if (year.status === "closed" && settings.lockRule === "adoption") {
        throw new DomainError("reopening_not_needed");
      }
      const next = (await books.years(tx)).find((y) => y.startsOn > year.endsOn);
      if (next && next.status !== "open") throw new DomainError("fiscal_year_next_closed");

      const others = [...new Set(data.signers)].filter((id) => id !== me);
      const roles = await repo.eligibleSigners(tx, [me, ...others]);
      const myRole = roles.get(me);
      if (!myRole || others.some((id) => !roles.has(id))) {
        throw new DomainError("reopening_signers_invalid");
      }
      const requiresAuditor = settings.reopenRequiresAuditor && (await repo.hasSigningAuditor(tx));
      if (
        1 + others.length < settings.reopenSignatures ||
        (requiresAuditor &&
          ![me, ...others].some((id) => {
            const role = roles.get(id);
            return role !== undefined && signsAsAuditor(role);
          }))
      ) {
        throw new DomainError("reopening_signers_invalid");
      }

      const id = uuidv7();
      const created = await repo.insertReopening(tx, {
        id,
        fiscalYearId: yearId,
        reason: data.reason,
        requestedByPersonId: me,
        requiredSignatures: settings.reopenSignatures,
        requiresAuditor,
        expiryDays: REOPENING_EXPIRY_DAYS,
      });
      if (!created) throw new DomainError("reopening_pending");
      await repo.insertSigners(tx, id, [
        { personId: me, role: myRole },
        ...others.map((personId) => ({ personId, role: roles.get(personId) ?? "other" })),
      ]);
      await audit.record(tx, {
        action: "accounting.reopening.requested",
        resourceType: "accounting_year_reopening",
        resourceId: id,
        changedFields: ["reason", "signers"],
      });
      await this.answer(tx, context.clubId, id, me, "approve");
      await outbox.publish(tx, "accounting.reopening.requested", {
        clubId: context.clubId,
        reopeningId: id,
      });
      return view(tx, context.clubId, id);
    });
  }

  /** A named signer approves or refuses (the controller required a recent second factor). */
  sign(
    context: TenantContext,
    reopeningId: string,
    input: SignReopeningInput,
  ): Promise<ReopeningView> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SignReopeningSchema, input);
      const me = actorPersonId(context);
      await requireSettings(tx, true);
      await this.answer(tx, context.clubId, reopeningId, me, data.decision);
      return view(tx, context.clubId, reopeningId);
    });
  }

  /** The requester (or another holder of club.accounting.close) withdraws a pending request. */
  withdraw(context: TenantContext, reopeningId: string): Promise<ReopeningView> {
    return this.db.withTenant(context, async (tx) => {
      await requireSettings(tx);
      const r = await repo.reopening(tx, reopeningId, true);
      if (!r) throw new DomainError("not_found");
      if (r.status !== "pending") throw new DomainError("reopening_not_pending");
      await repo.setReopeningStatus(tx, reopeningId, "withdrawn");
      await audit.record(tx, {
        action: "accounting.reopening.withdrawn",
        resourceType: "accounting_year_reopening",
        resourceId: reopeningId,
        changedFields: ["status"],
      });
      await outbox.publish(tx, "accounting.reopening.decided", {
        clubId: context.clubId,
        reopeningId,
      });
      return view(tx, context.clubId, reopeningId);
    });
  }

  /** "Waiting for my signature" across the caller's clubs. */
  myRequests(context: ActorContext, limit = 50): Promise<repo.MyReopeningRequestRow[]> {
    return this.db.withActor(context, (tx) => repo.myReopeningRequests(tx, limit));
  }

  private async answer(
    tx: Tx,
    clubId: string,
    reopeningId: string,
    personId: string,
    decision: "approve" | "refuse",
  ): Promise<void> {
    const r = await repo.reopening(tx, reopeningId, true);
    if (!r) throw new DomainError("not_found");
    if (r.status !== "pending" || r.expiresAt.getTime() <= Date.now()) {
      throw new DomainError("reopening_not_pending");
    }
    const signers = (await repo.signatures(tx, [reopeningId])).get(reopeningId) ?? [];
    const mine = signers.find((s) => s.signerPersonId === personId);
    if (!mine) throw new DomainError("not_found");
    if (mine.signedAt) throw new DomainError("already_signed");
    const sha256 = reopeningHash(clubId, r);
    const result = await this.signer.sign({
      clubId,
      versionId: reopeningId,
      signerPersonId: personId,
      sha256,
    });
    const signed = await repo.markSigned(tx, {
      reopeningId,
      signerPersonId: personId,
      decision,
      level: result.level,
      provider: result.provider,
      sha256,
      signedAt: result.signedAt,
    });
    if (!signed) throw new DomainError("already_signed");
    await audit.record(tx, {
      action:
        decision === "approve" ? "accounting.reopening.signed" : "accounting.reopening.refused",
      resourceType: "accounting_year_reopening",
      resourceId: reopeningId,
      changedFields: ["decision", "signed_at"],
    });
    if (decision === "refuse") {
      await repo.setReopeningStatus(tx, reopeningId, "refused");
      await outbox.publish(tx, "accounting.reopening.decided", { clubId, reopeningId });
      return;
    }
    const answered = signers.map((s) => (s.id === mine.id ? { ...s, decision } : s));
    if (!approvalsSuffice(r, answered)) return;
    const settings = await requireSettings(tx, true);
    const year = await books.year(tx, r.fiscalYearId, true);
    if (!year) throw new Error("fiscal year vanished");
    await this.accounting.reopenInTx(tx, settings, year, personId);
    await repo.setReopeningStatus(tx, reopeningId, "reopened");
    await outbox.publish(tx, "accounting.reopening.decided", { clubId, reopeningId });
  }
}

async function requireSettings(tx: Tx, forUpdate = false): Promise<books.SettingsRow> {
  const settings = await books.settings(tx, forUpdate);
  if (!settings) throw new DomainError("accounting_off");
  return settings;
}

async function view(tx: Tx, clubId: string, reopeningId: string): Promise<ReopeningView> {
  const r = await repo.reopening(tx, reopeningId);
  if (!r) throw new DomainError("not_found");
  return {
    reopening: r,
    signatures: (await repo.signatures(tx, [reopeningId])).get(reopeningId) ?? [],
    sha256: reopeningHash(clubId, r),
  };
}
