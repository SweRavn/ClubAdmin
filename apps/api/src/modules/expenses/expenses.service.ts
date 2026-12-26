// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims and attestation (P2.5 part B, P3.9, ADR 0048).
//
// - A driver turns drives (their cars of started activities, from the car
//   pools module) into a mileage claim for one group, at the rate the board
//   decided (the club's mileage_rate, minor units per km; none: off). One
//   line per drive: the distance (the driver's correction, else the
//   place's) times the rate. A drive is claimed once (unless rejected).
// - A purchase claim (P3.9) has lines with a cost category (the cash desks'),
//   and receipts or an explanation; for a group, or the club itself (then
//   only the club's attesters decide it). Receipts are documents in the
//   claims' one hidden folder per club, opened through the claim.
// - Routing: to the activity's creator when the claim is for one activity
//   and they may attest it; otherwise to the group's attesters, then the
//   club's (the worker tells them).
// - Attesting: approve or reject (with a reason) a submitted claim, never
//   one's own; who may attest which group is the controller's (the actor).
//   The approval says whether the group's cash desk is charged when the
//   claim is paid, and posts the claim (accrual books, expense-posting.ts).
// - What a claim is booked on: its group's cost centre and, if the claimant
//   chose one, a project. Those who attest, pay or keep the books may change
//   both until the claim is booked (never on one's own). Without books here
//   there is nothing to choose.
// - Paying: payouts.service.ts.
// - Export: approved claims decided in a period, at most
//   EXPENSE_EXPORT_MAX_ROWS, marked exported; the CSV is the controller's.
// The `finance` feature: the controller's (club paths) or checked here
// (POST /me/expense-claims names its club in the body).

import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  savepoint,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import type { Logger } from "@laganda/server-kit";
import {
  type CreateExpenseClaimInput,
  CreateExpenseClaimSchema,
  type CreateMileageClaimInput,
  type DecideExpenseClaimInput,
  DecideExpenseClaimSchema,
  EXPENSE_EXPORT_MAX_ROWS,
  localDate,
  type SetClaimAccountingInput,
  SetClaimAccountingSchema,
  type StartExpenseReceiptUploadInput,
  StartExpenseReceiptUploadSchema,
  type z,
} from "@laganda/shared";

import { DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import { type AccountingService, activeObjects, assertActiveObject } from "../accounting/index.ts";
import type { CarpoolsService, DriveRow } from "../carpools/index.ts";
import type { CashDesksService } from "../cash-desks/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { DocumentsService, UploadStarted } from "../documents/index.ts";
import type { EntitlementsService } from "../entitlements/index.ts";
import { CLAIM_SERIES, costLines, mergeLines } from "./expense-posting.ts";
import * as repo from "./expenses.repository.ts";

export type { ClaimLineRow, ClaimRow, ExportRow } from "./expenses.repository.ts";

/** Who may attest which of the club's groups (from the actor's roles). */
export type AttestScope =
  { club: true } | { club: false; groupIds: readonly string[]; ownedGroupIds: readonly string[] };

/** Receipts of a claim as shown: opened through the claim's download. */
export interface ReceiptView {
  documentId: string;
  name: string;
  ready: boolean;
}

/** A claim with its receipts and, for a decision, what the group's cash desk offers. */
export interface ClaimView {
  claim: repo.ClaimRow;
  receipts: ReceiptView[];
  cashDesk: { available: boolean; suggested: boolean } | null;
  project: Named | null;
  /** Chosen instead of the group's. */
  costCentre: Named | null;
  /** Not booked yet, in a club that keeps books here. */
  accountingOpen: boolean;
}

/** A project or cost centre by name. */
export interface Named {
  id: string;
  name: string;
}
/** What a claim may be booked on. */
export interface ClaimAccounting {
  projects: Named[];
  costCentres: Named[];
}
type Objects = Awaited<ReturnType<AccountingService["objectsInTx"]>>;

export interface ExpensesDeps {
  carpools: CarpoolsService;
  clubs: ClubsService;
  entitlements: Pick<EntitlementsService, "has">;
  cashDesks: CashDesksService;
  documents: DocumentsService;
  accounting: AccountingService;
  logger?: Pick<Logger, "warn">;
}

/** The claims' receipt folder (hidden from the archive's lists). */
const RECEIPT_FOLDER = "Utlägg – kvitton";
const AUDIENCE_MAX = 50;

export class ExpensesService {
  private readonly db: Database;
  private readonly deps: ExpensesDeps;
  private readonly carpools: CarpoolsService;
  private readonly clubs: ClubsService;
  private readonly entitlements: Pick<EntitlementsService, "has">;
  private readonly now: () => Date;

  constructor(db: Database, deps: ExpensesDeps, now: () => Date = () => new Date()) {
    this.db = db;
    this.deps = deps;
    this.now = now;
    this.carpools = deps.carpools;
    this.clubs = deps.clubs;
    this.entitlements = deps.entitlements;
  }

  /** The `finance` feature, for the paths that name their club in the body or under /me. */
  async requireFinance(clubId: string): Promise<void> {
    if (!(await this.entitlements.has(clubId, "finance"))) {
      throw new ProblemError("entitlement-required", { detail: "finance" });
    }
  }

  /** The caller's drives in the club not yet claimed, with the club's rate and cost categories. */
  async claimable(context: TenantContext): Promise<{
    currency: string;
    mileageRate: number | null;
    drives: DriveRow[];
    categories: { id: string; names: repo.CategoryNames }[];
    projects: Named[];
  }> {
    await this.requireFinance(context.clubId);
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const drives = await this.carpools.drivesInTx(tx, me);
      const claimed = await repo.claimedOffers(
        tx,
        drives.map((d) => d.offerId),
      );
      const mine = await repo.inMyClubs(tx, context.clubId);
      return {
        currency: club.currency,
        mileageRate: club.mileageRate ?? null,
        projects: mine ? choices(await this.deps.accounting.objectsInTx(tx)).projects : [],
        drives: drives.filter((d) => !claimed.has(d.offerId)),
        categories: mine
          ? (await this.deps.cashDesks.costCategoriesInTx(tx)).map((c) => ({
              id: c.id,
              names: c.names,
            }))
          : [],
      };
    });
  }

  /** A claim of either kind; a repeated idempotency key returns the first. */
  async createClaim(
    context: ActorContext,
    input: CreateExpenseClaimInput,
  ): Promise<{ id: string }> {
    const data = parseInput(CreateExpenseClaimSchema, input);
    const me = actorPersonId(context);
    await this.requireFinance(data.clubId);
    return this.db.withTenant({ ...context, clubId: data.clubId }, async (tx) => {
      if (data.idempotencyKey) {
        // Two submissions with one key at once: the second waits and finds the first.
        await repo.lockKey(tx, data.idempotencyKey);
        const before = await repo.claimByKey(tx, data.clubId, me, data.idempotencyKey);
        if (before) return { id: before };
      }
      const projectId = data.projectId ?? null;
      if (projectId) {
        // Named by an ordinary member: only a project they were offered.
        if (!(await repo.inMyClubs(tx, data.clubId))) throw new DomainError("not_found");
        assertActiveObject(await this.deps.accounting.objectsInTx(tx), "project", projectId);
      }
      const id =
        data.kind === "purchase"
          ? await this.purchaseInTx(tx, me, data)
          : await this.mileageInTx(tx, me, {
              clubId: data.clubId,
              groupId: data.groupId!,
              offerIds: data.offerIds!,
              idempotencyKey: data.idempotencyKey ?? null,
              projectId,
            });
      await audit.record(tx, {
        action: "expense.claim.submitted",
        resourceType: "expense_claim",
        resourceId: id,
        changedFields: ["amount_minor", "lines", ...(projectId ? ["project_id"] : [])],
      });
      await outbox.publish(tx, "expense_claim.submitted", { clubId: data.clubId, claimId: id });
      return { id };
    });
  }

  /** A mileage claim (as before P3.9; the seed and the tests). */
  createMileageClaim(
    context: ActorContext,
    input: CreateMileageClaimInput,
  ): Promise<{ id: string }> {
    return this.createClaim(context, { ...input, kind: "mileage" });
  }

  private async purchaseInTx(
    tx: Tx,
    me: string,
    data: z.output<typeof CreateExpenseClaimSchema>,
  ): Promise<string> {
    if (!(await repo.inMyClubs(tx, data.clubId))) throw new DomainError("not_found");
    const club = await this.clubs.getClubInTx(tx, data.clubId);
    const groupId = data.groupId ?? null;
    if (groupId && !(await repo.activeGroup(tx, data.clubId, groupId))) {
      throw new DomainError("not_found");
    }
    const lines = data.lines!;
    const today = localDate(this.now(), club.timeZone);
    if (lines.some((l) => l.spentOn > today)) throw new DomainError("claim_date_invalid");
    const categories = new Set((await this.deps.cashDesks.costCategoriesInTx(tx)).map((c) => c.id));
    if (lines.some((l) => !categories.has(l.categoryId))) {
      throw new DomainError("claim_category_invalid");
    }
    const receiptIds = [...new Set(data.receiptDocumentIds ?? [])];
    if (receiptIds.length > 0) {
      // Under the settings' lock: one receipt never goes with two claims at once.
      const { receiptFolderId } = await repo.lockSettings(tx, data.clubId);
      const found = receiptFolderId
        ? await this.deps.documents.receiptsInTx(tx, receiptFolderId, receiptIds)
        : [];
      if (
        found.filter((d) => d.createdBy === me).length !== receiptIds.length ||
        (await repo.claimedReceipts(tx, receiptIds)) > 0
      ) {
        throw new DomainError("claim_receipt_invalid");
      }
    }
    return repo.insertClaim(tx, {
      clubId: data.clubId,
      kind: "purchase",
      claimantPersonId: me,
      groupId,
      activityId: null,
      routedToPersonId: null,
      amountMinor: lines.reduce((sum, l) => sum + l.amountMinor, 0),
      currency: club.currency,
      receiptStatus: receiptIds.length > 0 ? "attached" : "explained",
      explanation: data.explanation ?? null,
      receiptIds,
      idempotencyKey: data.idempotencyKey ?? null,
      projectId: data.projectId ?? null,
      lines: lines.map((l) => ({
        kind: "purchase" as const,
        spentOn: l.spentOn,
        categoryId: l.categoryId,
        vatMinor: l.vatMinor ?? 0,
        offerId: null,
        description: l.description,
        quantity: 0,
        unitAmountMinor: 0,
        amountMinor: l.amountMinor,
      })),
    });
  }

  private async mileageInTx(
    tx: Tx,
    me: string,
    data: {
      clubId: string;
      groupId: string;
      offerIds: string[];
      idempotencyKey: string | null;
      projectId: string | null;
    },
  ): Promise<string> {
    const club = await this.clubs.getClubInTx(tx, data.clubId);
    const rate = club.mileageRate ?? null;
    if (rate === null) throw new DomainError("mileage_off");
    const offerIds = [...new Set(data.offerIds)];
    const drives = await this.carpools.drivesInTx(tx, me, { offerIds, limit: offerIds.length });
    if (
      drives.length !== offerIds.length ||
      drives.some((d) => !d.groupIds.includes(data.groupId))
    ) {
      throw new DomainError("claim_drive_invalid");
    }
    if (drives.some((d) => d.distanceKm === null)) {
      throw new DomainError("claim_distance_missing");
    }
    if ((await repo.claimedOffers(tx, offerIds)).size > 0) {
      throw new DomainError("claim_drive_claimed");
    }
    const ordered = [...drives].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    const lines = ordered.map((d) => {
      const km = Math.round(d.distanceKm! * 10) / 10;
      return {
        kind: "drive" as const,
        spentOn: null,
        categoryId: null,
        vatMinor: 0,
        offerId: d.offerId,
        // The activity's title and local date (no names), the direction as an arrow.
        description:
          `${localDate(d.startsAt, club.timeZone)} ${d.direction === "out" ? "→" : "←"} ${d.activityTitle}`.slice(
            0,
            200,
          ),
        quantity: km,
        unitAmountMinor: rate,
        amountMinor: Math.round(km * rate),
      };
    });
    const activityIds = new Set(drives.map((d) => d.activityId));
    const activityId = activityIds.size === 1 ? [...activityIds][0]! : null;
    // Routed to the activity's creator when they may attest the group (never the claimant).
    const creator = activityId ? (drives[0]!.activityCreatorPersonId ?? null) : null;
    const routedTo =
      creator && creator !== me && (await repo.mayAttest(tx, data.clubId, creator, data.groupId))
        ? creator
        : null;
    return repo.insertClaim(tx, {
      clubId: data.clubId,
      kind: "mileage",
      claimantPersonId: me,
      groupId: data.groupId,
      activityId,
      routedToPersonId: routedTo,
      amountMinor: lines.reduce((sum, l) => sum + l.amountMinor, 0),
      currency: club.currency,
      receiptStatus: "not_needed",
      explanation: null,
      receiptIds: [],
      idempotencyKey: data.idempotencyKey,
      projectId: data.projectId,
      lines,
    });
  }

  async myClaims(
    context: ActorContext,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: ClaimView[]; nextCursor: string | null }> {
    const rows = await this.db.withActor(context, (tx) =>
      repo.myClaims(tx, { cursor: page.cursor ?? null, limit: page.limit + 1 }),
    );
    const items = rows.slice(0, page.limit);
    // The receipts' names, one read per club that has any on the page.
    const receipts = new Map<string, ReceiptView>();
    for (const clubId of new Set(
      items.filter((c) => c.receiptIds.length > 0).map((c) => c.clubId),
    )) {
      const found = await this.db.withTenant({ ...context, clubId }, (tx) =>
        this.receiptsInTx(
          tx,
          clubId,
          items.filter((c) => c.clubId === clubId),
        ),
      );
      for (const [id, r] of found) receipts.set(id, r);
    }
    return {
      items: items.map((claim) => ({
        claim,
        receipts: pick(receipts, claim),
        cashDesk: null,
        project:
          claim.projectId && claim.projectName
            ? { id: claim.projectId, name: claim.projectName }
            : null,
        // A cost centre is the treasurer's word: not told to claimants.
        costCentre: null,
        accountingOpen: false,
      })),
      nextCursor: rows.length > page.limit ? items.at(-1)!.id : null,
    };
  }

  // --- Receipts --------------------------------------------------------------------------------

  /**
   * The upload of a receipt for a claim to come, by anyone with a
   * relationship to the club. The club's receipt folder is made on first
   * use; its audience is who attests, pays or reads the books for the club.
   */
  async startReceiptUpload(
    context: TenantContext,
    input: StartExpenseReceiptUploadInput,
  ): Promise<UploadStarted> {
    const data = parseInput(StartExpenseReceiptUploadSchema, input);
    const folderId = await this.db.withTenant(context, async (tx) => {
      if (!(await repo.inMyClubs(tx, context.clubId))) throw new DomainError("not_found");
      const existing = await repo.receiptFolder(tx, context.clubId);
      if (existing) return existing;
      const settings = await repo.lockSettings(tx, context.clubId);
      if (settings.receiptFolderId) return settings.receiptFolderId;
      const roles = await repo.receiptRoles(tx, context.clubId);
      const id = await this.deps.documents.createReceiptFolderInTx(tx, context.clubId, {
        name: RECEIPT_FOLDER,
        audience: roles
          .slice(0, AUDIENCE_MAX)
          .map((roleId) => ({ kind: "club_role" as const, roleId })),
        by: null,
      });
      await repo.setReceiptFolder(tx, context.clubId, id);
      return id;
    });
    return this.deps.documents.startReceiptUpload(context, folderId, data);
  }

  /** The uploader is done: the receipt is scanned before it can be read. */
  async receiptUploaded(
    context: TenantContext,
    documentId: string,
    versionId: string,
  ): Promise<void> {
    const me = actorPersonId(context);
    const folderId = await this.db.withTenant(context, async (tx) => {
      const folder = await repo.receiptFolder(tx, context.clubId);
      const [found] = folder
        ? await this.deps.documents.receiptsInTx(tx, folder, [documentId])
        : [];
      if (!folder || found?.createdBy !== me) throw new DomainError("not_found");
      return folder;
    });
    await this.deps.documents.receiptUploaded(context, folderId, documentId, versionId);
  }

  /**
   * A short-lived link to a claim's receipt: the claimant, or whoever reads
   * the claim (`scope`; everything for those who read the club's batches).
   */
  async downloadReceipt(
    context: TenantContext,
    scope: AttestScope,
    claimId: string,
    documentId: string,
  ): Promise<{ url: string; expiresAt: Date }> {
    const me = actorPersonId(context);
    const folderId = await this.db.withTenant(context, async (tx) => {
      const claim = await repo.claim(tx, claimId);
      const folder = await repo.receiptFolder(tx, context.clubId);
      if (
        !folder ||
        claim?.clubId !== context.clubId ||
        !claim.receiptIds.includes(documentId) ||
        (claim.claimantPersonId !== me && !(await inScope(tx, context.clubId, scope, claim)))
      ) {
        throw new DomainError("not_found");
      }
      return folder;
    });
    return this.deps.documents.downloadReceipt(context, folderId, documentId);
  }

  private async receiptsInTx(
    tx: Tx,
    clubId: string,
    claims: readonly repo.ClaimRow[],
  ): Promise<Map<string, ReceiptView>> {
    const ids = claims.flatMap((c) => c.receiptIds);
    const folderId = ids.length > 0 ? await repo.receiptFolder(tx, clubId) : null;
    if (!folderId) return new Map();
    const found = await this.deps.documents.receiptsInTx(tx, folderId, ids);
    return new Map(
      found.map((d) => [d.id, { documentId: d.id, name: d.name, ready: d.ready }] as const),
    );
  }

  /** One claim as shown, with its receipts. */
  viewOf(context: TenantContext, claim: repo.ClaimRow): Promise<ClaimView> {
    return this.db.withTenant(
      context,
      async (tx) => (await this.viewsInTx(tx, context.clubId, [claim]))[0]!,
    );
  }

  /** Claims for attesters: receipts, and what may be charged to the group's desk. */
  private async viewsInTx(
    tx: Tx,
    clubId: string,
    claims: readonly repo.ClaimRow[],
    known?: Objects,
  ): Promise<ClaimView[]> {
    const objects = known === undefined ? await this.deps.accounting.objectsInTx(tx) : known;
    const named = new Map((objects ?? []).map((o) => [o.id, { id: o.id, name: o.name }]));
    const receipts = await this.receiptsInTx(tx, clubId, claims);
    const open = claims.filter((c) => c.status === "submitted" && c.groupId !== null);
    const deskOf =
      open.length > 0
        ? await this.deps.cashDesks.claimDesksInTx(
            tx,
            open[0]!.currency,
            open.map((c) => ({ groupId: c.groupId, personId: c.claimantPersonId })),
          )
        : null;
    return claims.map((claim) => ({
      claim,
      receipts: pick(receipts, claim),
      cashDesk:
        deskOf && open.includes(claim)
          ? deskOf({ groupId: claim.groupId, personId: claim.claimantPersonId })
          : null,
      project: named.get(claim.projectId ?? "") ?? null,
      costCentre: named.get(claim.costCentreId ?? "") ?? null,
      accountingOpen: objects !== null && unbooked(claim),
    }));
  }

  queue(
    context: TenantContext,
    scope: { read: AttestScope; attest: AttestScope },
    query: {
      status: repo.ClaimRow["status"];
      projectId?: string | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{
    items: ClaimView[];
    nextCursor: string | null;
    attestGroupIds: Set<string>;
    /** Null: the club keeps no books here. */
    accounting: ClaimAccounting | null;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const attested = scope.attest.club
        ? []
        : await attestGroups(tx, context.clubId, scope.attest);
      const rows = await repo.queue(tx, context.clubId, {
        status: query.status,
        groupIds: scope.read.club ? null : attested,
        projectId: query.projectId ?? null,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      const objects = await this.deps.accounting.objectsInTx(tx);
      return {
        items: await this.viewsInTx(tx, context.clubId, items, objects),
        accounting: objects && choices(objects),
        attestGroupIds: new Set(attested),
        nextCursor: rows.length > query.limit ? items.at(-1)!.id : null,
      };
    });
  }

  decide(
    context: TenantContext,
    scope: AttestScope,
    claimId: string,
    input: DecideExpenseClaimInput,
  ): Promise<ClaimView> {
    const data = parseInput(DecideExpenseClaimSchema, input);
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const found = await repo.claim(tx, claimId, true);
      if (found?.clubId !== context.clubId) throw new DomainError("not_found");
      if (!(await inScope(tx, context.clubId, scope, found))) {
        throw new DomainError("not_found");
      }
      if (found.claimantPersonId === me) throw new DomainError("claim_own");
      if (found.status !== "submitted") throw new DomainError("claim_decided");
      const approved = data.decision === "approve";
      // An older client says nothing: the desk is never charged without a choice.
      const charge = approved && data.chargeCashDesk === true;
      if (charge) {
        const deskOf = await this.deps.cashDesks.claimDesksInTx(tx, found.currency, [
          { groupId: found.groupId, personId: found.claimantPersonId },
        ]);
        if (!deskOf({ groupId: found.groupId, personId: found.claimantPersonId }).available) {
          throw new DomainError("claim_desk_unavailable");
        }
      }
      await repo.decide(tx, claimId, {
        status: approved ? "approved" : "rejected",
        by: me,
        reason: data.reason ?? null,
        chargeCashDesk: charge,
      });
      if (approved) await this.postApproval(tx, found);
      await audit.record(tx, {
        action: approved ? "expense.claim.approved" : "expense.claim.rejected",
        resourceType: "expense_claim",
        resourceId: claimId,
        changedFields: [
          "status",
          ...(data.reason ? ["reason"] : []),
          ...(charge ? ["charge_cash_desk"] : []),
        ],
      });
      await outbox.publish(tx, "expense_claim.decided", { clubId: context.clubId, claimId });
      return (await this.viewsInTx(tx, context.clubId, [(await repo.claim(tx, claimId))!]))[0]!;
    });
  }

  /**
   * What an unbooked claim is booked on: its project, and a cost centre
   * instead of its group's. By those who attest it (`scope`), pay or keep
   * the books (`scope` is then the club), never on one's own claim.
   */
  setAccounting(
    context: TenantContext,
    scope: AttestScope,
    claimId: string,
    input: SetClaimAccountingInput,
  ): Promise<ClaimView> {
    const data = parseInput(SetClaimAccountingSchema, input);
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const found = await repo.claim(tx, claimId, true);
      if (found?.clubId !== context.clubId || !(await inScope(tx, context.clubId, scope, found))) {
        throw new DomainError("not_found");
      }
      if (found.claimantPersonId === me) throw new DomainError("claim_own");
      if (!unbooked(found)) throw new DomainError("claim_booked");
      const objects = await this.deps.accounting.objectsInTx(tx);
      if (!objects) throw new DomainError("accounting_off");
      const next = {
        projectId: data.projectId === undefined ? found.projectId : data.projectId,
        costCentreId: data.costCentreId === undefined ? found.costCentreId : data.costCentreId,
      };
      // The group's own is the default, not a choice: it follows the group.
      const centre = objects.find((o) => o.id === next.costCentreId);
      if (centre?.groupId && centre.groupId === found.groupId) next.costCentreId = null;
      const project = next.projectId !== found.projectId;
      const costCentre = next.costCentreId !== found.costCentreId;
      if (project) assertActiveObject(objects, "project", next.projectId);
      if (costCentre) assertActiveObject(objects, "cost_centre", next.costCentreId);
      if (project || costCentre) {
        await repo.setAccounting(tx, claimId, next);
        await audit.record(tx, {
          action: "expense.claim.accounting_changed",
          resourceType: "expense_claim",
          resourceId: claimId,
          changedFields: [
            ...(project ? ["project_id"] : []),
            ...(costCentre ? ["cost_centre_id"] : []),
          ],
        });
      }
      const after = (await repo.claim(tx, claimId))!;
      return (await this.viewsInTx(tx, context.clubId, [after], objects))[0]!;
    });
  }

  /**
   * Accrual books: the approved claim's costs against what the club owes
   * its people, dated today, with its cost centre (else the group's), its
   * project and the receipts attached. Attested here, so it waits for no voucher attestation (#27).
   */
  private async postApproval(tx: Tx, claim: repo.ClaimRow): Promise<void> {
    if (claim.amountMinor === 0) return;
    const club = await this.clubs.getClubInTx(tx, claim.clubId);
    const date = localDate(this.now(), club.timeZone);
    const { accounting, cashDesks } = this.deps;
    const book = await accounting.bookOnInTx(tx, date);
    if (book?.method !== "accrual" || book.currency !== claim.currency) return;
    try {
      const voucherId = await savepoint(tx, async () => {
        const centre =
          claim.costCentreId ??
          (claim.groupId ? await accounting.costCentreForGroupInTx(tx, claim.groupId) : null);
        return accounting.postInTx(tx, {
          source: "expense_claim",
          sourceId: claim.id,
          seriesCode: CLAIM_SERIES,
          date,
          text: claimText(claim),
          counterpartPersonId: claim.claimantPersonId,
          attachmentDocumentIds: claim.receiptIds,
          lines: [
            ...mergeLines(
              costLines(claim, await cashDesks.categoriesInTx(tx), club.country, centre),
            ),
            { role: "member_payables", amountMinor: -claim.amountMinor },
          ],
        });
      });
      if (voucherId) await repo.setVoucher(tx, claim.id, voucherId);
    } catch (error) {
      if (!isDomainError(error)) throw error;
      this.deps.logger?.warn({ claimId: claim.id, code: error.code }, "claim not posted");
    }
  }

  /**
   * Approved claims decided in [from, to] (dates in the club's time zone),
   * marked exported; export_too_large beyond EXPENSE_EXPORT_MAX_ROWS.
   */
  export(
    context: TenantContext,
    range: { from: string; to: string; projectId?: string | undefined },
  ): Promise<{
    rows: (repo.ExportRow & { project: string; costCentre: string })[];
    timeZone: string;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const from = zonedMidnight(range.from, club.timeZone);
      const to = zonedMidnight(nextDay(range.to), club.timeZone);
      if (!(to > from) || to.getTime() - from.getTime() > 400 * 86_400_000) {
        throw new DomainError("range_too_large");
      }
      const rows = await repo.exportRows(
        tx,
        context.clubId,
        { from, to, projectId: range.projectId ?? null },
        EXPENSE_EXPORT_MAX_ROWS + 1,
      );
      if (rows.length > EXPENSE_EXPORT_MAX_ROWS) throw new DomainError("export_too_large");
      await repo.markExported(
        tx,
        rows.filter((r) => r.status === "approved").map((r) => r.id),
      );
      await audit.record(tx, {
        action: "expense.claims.exported",
        resourceType: "club",
        resourceId: context.clubId,
        changedFields: ["status"],
      });
      const names = new Map(
        ((await this.deps.accounting.objectsInTx(tx)) ?? []).map((o) => [o.id, o.name]),
      );
      return {
        rows: rows.map((r) => ({
          ...r,
          project: names.get(r.projectId ?? "") ?? "",
          costCentre: names.get(r.costCentreId ?? "") ?? "",
        })),
        timeZone: club.timeZone,
      };
    });
  }
}

/** No voucher holds the claim's costs yet (the approval's, or the payment's). */
const unbooked = (claim: repo.ClaimRow): boolean =>
  claim.voucherId === null &&
  (claim.status === "submitted" || claim.status === "approved" || claim.status === "exported");

/** The active projects and cost centres, by name. */
const choices = (objects: Objects): ClaimAccounting => ({
  projects: activeObjects(objects, "project"),
  costCentres: activeObjects(objects, "cost_centre"),
});

/** What was bought or driven, as the voucher's text (the first line; never a name). */
export function claimText(claim: Pick<repo.ClaimRow, "lines">): string {
  const more = claim.lines.length - 1;
  const first = claim.lines[0]?.description ?? "";
  return more > 0 ? `${first.slice(0, 180)} (+${more})` : first;
}

const pick = (receipts: ReadonlyMap<string, ReceiptView>, claim: repo.ClaimRow): ReceiptView[] =>
  claim.receiptIds.flatMap((id) => receipts.get(id) ?? []);

/** A claim for the club itself is the club's attesters' only. */
async function inScope(
  tx: Tx,
  clubId: string,
  scope: AttestScope,
  claim: Pick<repo.ClaimRow, "groupId">,
): Promise<boolean> {
  if (scope.club) return true;
  return claim.groupId !== null && (await attestGroups(tx, clubId, scope)).includes(claim.groupId);
}

/** The groups a group attester attests: their roles' and the owned groups with those under them. */
async function attestGroups(
  tx: Tx,
  clubId: string,
  scope: { groupIds: readonly string[]; ownedGroupIds: readonly string[] },
): Promise<string[]> {
  const owned = await repo.groupsUnder(tx, clubId, scope.ownedGroupIds);
  return [...new Set([...scope.groupIds, ...owned])];
}

export const nextDay = (date: string) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Midnight of a local date in a time zone, as an instant. */
export function zonedMidnight(date: string, timeZone: string): Date {
  const utc = new Date(`${date}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(utc);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const shown = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return new Date(utc.getTime() - (shown - utc.getTime()));
}
