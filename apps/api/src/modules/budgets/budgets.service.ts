// SPDX-License-Identifier: AGPL-3.0-only
// Club budgets (P3.10, ADR 0076).
//
// - A budget has a period of whole months and versions: one draft at a
//   time, proposed, then adopted by the club's body (with the meeting and
//   its decision). An adopted version never changes; a revision is a new
//   version, and what it replaces becomes `superseded`. Versions change one
//   at a time (the budget's row lock).
// - A line is for the club itself, a group (with books: its cost centre) or
//   another cost centre, on an account or a budget category. The treasurer
//   edits every line; a group's keepers their group's and those below it,
//   until the treasurer accepts (locks) them.
// - The outcome comes from the books' monthly sums, or from what each
//   module reports (BudgetOutcomes). Both are rows per node, item and month
//   that belong to one node only; budget-figures.ts adds up the tree.
// - Papers: their figures are put together here and kept; the worker makes
//   the PDFs, attached to the meeting's agenda items.
// Who may do what is the controller's (club.budget.*, group.budget.*).

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import {
  audit,
  type Database,
  isForeignKeyViolation,
  outbox,
  savepoint,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import { format, localeOf } from "@laganda/i18n";
import {
  type AdoptBudgetInput,
  AdoptBudgetSchema,
  type AdoptionBody,
  BUDGET_LINES_MAX,
  BUDGET_SOURCE_KINDS,
  type BudgetFollowUp,
  type BudgetItem,
  budgetMonths,
  type BudgetPaperContent,
  type BudgetPaperKind,
  type BudgetUnit,
  type CreateBudgetCategoryInput,
  CreateBudgetCategorySchema,
  type CreateBudgetInput,
  CreateBudgetSchema,
  type CreateBudgetVersionInput,
  CreateBudgetVersionSchema,
  endOfMonth,
  localDate,
  type LockBudgetGroupInput,
  LockBudgetGroupSchema,
  type PageQuery,
  type ProposeBudgetInput,
  ProposeBudgetSchema,
  type PutBudgetLinesInput,
  PutBudgetLinesSchema,
  type PutGroupBudgetLinesInput,
  PutGroupBudgetLinesSchema,
  type RequestBudgetPapersInput,
  RequestBudgetPapersSchema,
  type UpdateBudgetCategoryInput,
  UpdateBudgetCategorySchema,
  type UpdateBudgetInput,
  UpdateBudgetSchema,
  type UpdateBudgetSettingsInput,
  UpdateBudgetSettingsSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { AccountingReportsService, AccountingService } from "../accounting/index.ts";
import type { BudgetOutcomes } from "../budget-outcomes/index.ts";
import type { DocumentsService } from "../documents/index.ts";
import type { EntitlementsService } from "../entitlements/index.ts";
import type { MeetingKey, MeetingsService } from "../meetings/index.ts";
import {
  budgetFigures,
  collectors,
  type FigureItem,
  type FigureNode,
  type FigureOutcome,
  type FiguresInput,
  monthsPassed,
} from "./budget-figures.ts";
import { balanceSheetPaper, budgetSections, incomeStatementPaper } from "./budget-papers.ts";
import { defaultPeriod, type Period, periodYears, shiftPeriod } from "./budget-periods.ts";
import { budgetUnits } from "./budget-units.ts";
import * as repo from "./budgets.repository.ts";

/** Club categories, active or not. */
const CATEGORIES_MAX = 200;
/** Storage held for a paper until it is made (a few pages of figures). */
const PAPER_BYTES = 200 * 1024;

export interface BudgetsDeps {
  accounting: AccountingService;
  reports: AccountingReportsService;
  outcomes: BudgetOutcomes;
  documents: DocumentsService;
  meetings: MeetingsService;
  entitlements: Pick<EntitlementsService, "has">;
}

type Scope = { groupId?: string | undefined; costCentreId?: string | undefined };

/** The groups or cost centres a request is about. */
interface Tree {
  nodes: FigureNode[];
  /** The scope's own node (none for the club and for a collection). */
  rootId: string | null;
  name: string | null;
  /** What to read: null for the whole club. */
  groupIds: string[] | null;
  centreIds: string[] | null;
  /** Cost centre → the group whose money it is (a budget on categories followed in the books). */
  groupOfCentre: Map<string, string | null>;
}

export interface GroupLinesView {
  budget: repo.BudgetRow;
  version: repo.VersionRow;
  items: BudgetItem[];
  groups: { id: string; name: string; locked: boolean }[];
  lines: repo.LineRow[];
}

const lineItem = (l: Pick<repo.LineRow, "accountId" | "categoryId">) =>
  (l.accountId ?? l.categoryId)!;
const shownItem = ({ id: _, known: __, ...item }: FigureItem): BudgetItem => item;

export class BudgetsService {
  private readonly db: Database;
  private readonly deps: BudgetsDeps;
  private readonly now: () => Date;

  constructor(db: Database, deps: BudgetsDeps, now: () => Date = () => new Date()) {
    this.db = db;
    this.deps = deps;
    this.now = now;
  }

  // --- Settings and categories -----------------------------------------------------------------

  settings(context: TenantContext): Promise<{ adoptingBody: AdoptionBody }> {
    return this.db.withTenant(context, async (tx) => ({
      adoptingBody: await this.adoptingBody(tx),
    }));
  }

  updateSettings(
    context: TenantContext,
    input: UpdateBudgetSettingsInput,
  ): Promise<{ adoptingBody: AdoptionBody }> {
    const data = parseInput(UpdateBudgetSettingsSchema, input);
    return this.db.withTenant(context, async (tx) => {
      if ((await this.adoptingBody(tx)) !== data.adoptingBody) {
        await repo.saveSettings(tx, data.adoptingBody);
        await audit.record(tx, {
          action: "budget.settings.changed",
          resourceType: "club",
          resourceId: context.clubId,
          changedFields: ["adoptingBody"],
        });
      }
      return data;
    });
  }

  categories(context: TenantContext): Promise<repo.CategoryRow[]> {
    return this.db.withTenant(context, (tx) => repo.categories(tx));
  }

  createCategory(
    context: TenantContext,
    input: CreateBudgetCategoryInput,
  ): Promise<repo.CategoryRow> {
    const data = parseInput(CreateBudgetCategorySchema, input);
    return this.db.withTenant(context, async (tx) => {
      const existing = await this.seedCategories(tx);
      if (existing.length >= CATEGORIES_MAX) throw new DomainError("budget_lines_full");
      const row: repo.CategoryRow = {
        id: uuidv7(),
        kind: data.kind,
        names: data.names,
        sources: [...new Set(data.sources ?? [])],
        accountNumbers: [...new Set(data.accountNumbers ?? [])],
        active: true,
        sortOrder:
          data.sortOrder ??
          Math.max(0, ...existing.filter((c) => c.kind === data.kind).map((c) => c.sortOrder)) + 10,
      };
      this.checkCategory(row, existing);
      await repo.insertCategories(tx, [{ ...row, packKey: null }]);
      await audit.record(tx, {
        action: "budget.category.created",
        resourceType: "budget_category",
        resourceId: row.id,
      });
      return row;
    });
  }

  updateCategory(
    context: TenantContext,
    categoryId: string,
    input: UpdateBudgetCategoryInput,
  ): Promise<repo.CategoryRow> {
    const data = parseInput(UpdateBudgetCategorySchema, input);
    return this.db.withTenant(context, async (tx) => {
      await repo.lockCategories(tx);
      const existing = await repo.categories(tx);
      const before = existing.find((c) => c.id === categoryId);
      if (!before) throw new DomainError("not_found");
      const row: repo.CategoryRow = {
        ...before,
        names: data.names ?? before.names,
        sources: data.sources ? [...new Set(data.sources)] : before.sources,
        accountNumbers: data.accountNumbers
          ? [...new Set(data.accountNumbers)]
          : before.accountNumbers,
        active: data.active ?? before.active,
        sortOrder: data.sortOrder ?? before.sortOrder,
      };
      this.checkCategory(row, existing);
      await repo.updateCategory(tx, row);
      await audit.record(tx, {
        action: "budget.category.changed",
        resourceType: "budget_category",
        resourceId: categoryId,
        changedFields: Object.keys(data).sort(),
      });
      return row;
    });
  }

  /** Sources of its own kind, each source and each account in one active category. */
  private checkCategory(row: repo.CategoryRow, all: readonly repo.CategoryRow[]): void {
    if (row.sources.some((s) => BUDGET_SOURCE_KINDS[s] !== row.kind)) {
      throw new DomainError("invalid_input");
    }
    if (!row.active) return;
    for (const other of all) {
      if (other.id === row.id || !other.active) continue;
      if (
        other.sources.some((s) => row.sources.includes(s)) ||
        other.accountNumbers.some((a) => row.accountNumbers.includes(a))
      ) {
        throw new DomainError("budget_category_taken");
      }
    }
  }

  /** The country pack's categories, the first time the club needs any; under their lock. */
  private async seedCategories(tx: Tx): Promise<repo.CategoryRow[]> {
    await repo.lockCategories(tx);
    const existing = await repo.categories(tx);
    if (existing.length > 0) return existing;
    const { country } = await repo.clubFacts(tx);
    if (!isSupportedCountry(country)) return [];
    await repo.insertCategories(
      tx,
      getCountryPack(country).budgets.categories.map((c, i) => ({
        id: uuidv7(),
        kind: c.kind,
        names: c.names,
        sources: [...c.sources],
        accountNumbers: [...c.accountNumbers],
        sortOrder: (i + 1) * 10,
        packKey: c.key,
      })),
    );
    return repo.categories(tx);
  }

  private async adoptingBody(tx: Tx): Promise<AdoptionBody> {
    const own = await repo.settings(tx);
    if (own) return own.adoptingBody;
    const { country } = await repo.clubFacts(tx);
    return isSupportedCountry(country)
      ? getCountryPack(country).budgets.adoptingBody
      : "annual_meeting";
  }

  // --- Budgets -----------------------------------------------------------------------------------

  budgets(
    context: TenantContext,
    page: PageQuery,
  ): Promise<{ items: repo.BudgetRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.budgets(tx, { cursor: page.cursor ?? null, limit: page.limit + 1 });
      const items = rows.slice(0, page.limit);
      return { items, nextCursor: rows.length > page.limit ? (items.at(-1)?.id ?? null) : null };
    });
  }

  budget(context: TenantContext, budgetId: string): Promise<repo.BudgetRow> {
    return this.db.withTenant(context, (tx) => this.budgetOf(tx, budgetId));
  }

  async createBudget(context: TenantContext, input: CreateBudgetInput): Promise<repo.BudgetRow> {
    const data = parseInput(CreateBudgetSchema, input);
    const by = actorPersonId(context);
    // Asked for before the transaction (it reads the plan in its own).
    const mayUseBooks = await this.deps.entitlements.has(context.clubId, "accounting");
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.clubFacts(tx);
      const years = mayUseBooks ? await this.deps.accounting.fiscalYearsInTx(tx) : [];
      const books = years.length > 0;
      const mode = data.mode ?? (books ? "accounts" : "categories");
      if (mode === "accounts" && !books) throw new DomainError("budget_books_required");
      const today = localDate(this.now(), club.timeZone);
      const period: Period =
        data.startsOn && data.endsOn
          ? { startsOn: data.startsOn, endsOn: data.endsOn }
          : defaultPeriod(
              books ? years : await repo.seasonsFrom(tx, today),
              today,
              await repo.takenPeriods(tx, today),
            );
      const budget = {
        id: uuidv7(),
        name:
          data.name ??
          format(localeOf(club.locale) ?? "sv", "budgetPapers.defaultName", {
            years: periodYears(period),
          }),
        ...period,
        currency: years[0]?.currency ?? club.currency,
        mode,
        outcomeFrom: books ? ("books" as const) : ("modules" as const),
        method: data.method ?? ("cash" as const),
        fiscalYearId: yearOf(years, period),
      };
      await this.seedCategories(tx);
      if (!(await repo.insertBudget(tx, { ...budget, by }))) {
        throw new DomainError("budget_period_taken");
      }
      const versionId = uuidv7();
      await repo.insertVersion(tx, {
        id: versionId,
        budgetId: budget.id,
        number: 1,
        note: null,
        by,
      });
      await audit.recordMany(tx, [
        { action: "budget.created", resourceType: "budget", resourceId: budget.id },
        {
          action: "budget.version.created",
          resourceType: "budget_version",
          resourceId: versionId,
        },
      ]);
      const created = await this.budgetOf(tx, budget.id);
      const start = data.startFrom ?? { kind: "empty" as const };
      if (start.kind === "version") {
        const from = await repo.version(tx, start.versionId);
        const source = from && (await repo.budget(tx, from.budgetId));
        if (!from || !source || source.mode !== mode) {
          throw new DomainError("budget_start_unavailable");
        }
        await repo.copyLines(tx, from.id, versionId, {
          keepMonths: monthsOf(source).length === monthsOf(created).length,
          by,
        });
      }
      if (start.kind === "outcome") await this.fillFromOutcome(tx, created, versionId, by);
      return created;
    });
  }

  updateBudget(
    context: TenantContext,
    budgetId: string,
    input: UpdateBudgetInput,
  ): Promise<repo.BudgetRow> {
    const data = parseInput(UpdateBudgetSchema, input);
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.lockBudget(tx, budgetId))) throw new DomainError("not_found");
      const before = await this.budgetOf(tx, budgetId);
      const period = {
        startsOn: data.startsOn ?? before.startsOn,
        endsOn: data.endsOn ?? before.endsOn,
      };
      const moved = period.startsOn !== before.startsOn || period.endsOn !== before.endsOn;
      let { fiscalYearId } = before;
      if (moved) {
        const draft = before.versions[0];
        if (before.versions.length !== 1 || draft?.status !== "draft") {
          throw new DomainError("budget_period_locked");
        }
        // Both ends together (one may come alone).
        parseInput(UpdateBudgetSchema, period);
        fiscalYearId =
          before.outcomeFrom === "books"
            ? yearOf(await this.deps.accounting.fiscalYearsInTx(tx), period)
            : null;
        await repo.forgetMonths(tx, draft.id);
      }
      const saved = await repo.updateBudget(tx, {
        id: budgetId,
        name: data.name ?? before.name,
        ...period,
        method: data.method ?? before.method,
        fiscalYearId,
      });
      if (!saved) throw new DomainError("budget_period_taken");
      await audit.record(tx, {
        action: "budget.changed",
        resourceType: "budget",
        resourceId: budgetId,
        changedFields: Object.keys(data).sort(),
      });
      return this.budgetOf(tx, budgetId);
    });
  }

  private async budgetOf(tx: Tx, budgetId: string): Promise<repo.BudgetRow> {
    const budget = await repo.budget(tx, budgetId);
    if (!budget) throw new DomainError("not_found");
    return budget;
  }

  // --- Versions ----------------------------------------------------------------------------------

  versions(context: TenantContext, budgetId: string): Promise<repo.VersionRow[]> {
    return this.db.withTenant(context, async (tx) => {
      await this.budgetOf(tx, budgetId);
      return repo.versions(tx, budgetId);
    });
  }

  /** A new draft with the latest version's lines. */
  createVersion(
    context: TenantContext,
    budgetId: string,
    input: CreateBudgetVersionInput,
  ): Promise<repo.VersionRow> {
    const data = parseInput(CreateBudgetVersionSchema, input);
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.lockBudget(tx, budgetId))) throw new DomainError("not_found");
      const [latest, ...rest] = await repo.versions(tx, budgetId);
      if (!latest) throw new DomainError("not_found");
      if ([latest, ...rest].some((v) => v.status === "draft")) {
        throw new DomainError("budget_draft_exists");
      }
      const id = uuidv7();
      await repo.insertVersion(tx, {
        id,
        budgetId,
        number: latest.number + 1,
        note: data.note ?? null,
        by,
      });
      await repo.copyLines(tx, latest.id, id, { keepMonths: true, by });
      await audit.record(tx, {
        action: "budget.version.created",
        resourceType: "budget_version",
        resourceId: id,
      });
      return (await repo.version(tx, id))!;
    });
  }

  /** Deletes a draft, and the budget with its only version. */
  deleteVersion(context: TenantContext, versionId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const version = await this.lockVersion(tx, versionId);
      if (version.status !== "draft") throw new DomainError("budget_not_draft");
      await repo.deleteVersion(tx, versionId);
      await audit.record(tx, {
        action: "budget.version.deleted",
        resourceType: "budget_version",
        resourceId: versionId,
      });
      if ((await repo.versions(tx, version.budgetId)).length > 0) return;
      await repo.deleteBudget(tx, version.budgetId);
      await audit.record(tx, {
        action: "budget.deleted",
        resourceType: "budget",
        resourceId: version.budgetId,
      });
    });
  }

  /** The board's proposal: the lines are fixed from here. */
  propose(
    context: TenantContext,
    versionId: string,
    input: ProposeBudgetInput,
  ): Promise<repo.VersionRow> {
    const data = parseInput(ProposeBudgetSchema, input);
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const version = await this.lockVersion(tx, versionId);
      if (version.status !== "draft") throw new DomainError("budget_not_draft");
      if ((await repo.countLines(tx, versionId)) === 0) throw new DomainError("budget_empty");
      await repo.propose(tx, {
        id: versionId,
        budgetId: version.budgetId,
        note: data.note ?? null,
        by,
      });
      await audit.record(tx, {
        action: "budget.version.proposed",
        resourceType: "budget_version",
        resourceId: versionId,
        changedFields: ["status"],
      });
      return (await repo.version(tx, versionId))!;
    });
  }

  /** Records that the club's body adopted a proposed version. */
  adopt(
    context: TenantContext,
    versionId: string,
    input: AdoptBudgetInput,
  ): Promise<repo.VersionRow> {
    const data = parseInput(AdoptBudgetSchema, input);
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const version = await this.lockVersion(tx, versionId);
      if (version.status !== "proposed") throw new DomainError("budget_not_proposed");
      const { timeZone } = await repo.clubFacts(tx);
      if (data.adoptedOn > localDate(this.now(), timeZone)) throw new DomainError("invalid_input");
      let eventId = data.meeting?.kind === "event" ? data.meeting.id : null;
      let activityId = data.meeting?.kind === "activity" ? data.meeting.id : null;
      let decisionId = data.decisionId ?? null;
      if (data.decision && data.meeting) {
        decisionId = await this.deps.meetings.recordDecisionInTx(
          tx,
          context.clubId,
          data.meeting,
          data.decision,
        );
        if (!decisionId) throw new DomainError("adoption_reference_unknown");
      } else if (decisionId) {
        const at = await this.deps.meetings.decisionMeetingInTx(tx, decisionId);
        if (!at || (data.meeting && (at.eventId !== eventId || at.activityId !== activityId))) {
          throw new DomainError("adoption_reference_unknown");
        }
        ({ eventId, activityId } = at);
      }
      const body = data.body ?? (await this.adoptingBody(tx));
      try {
        await savepoint(tx, () =>
          repo.adopt(tx, {
            id: versionId,
            budgetId: version.budgetId,
            body,
            adoptedOn: data.adoptedOn,
            eventId,
            activityId,
            decisionId,
            by,
          }),
        );
      } catch (error) {
        if (isForeignKeyViolation(error)) throw new DomainError("adoption_reference_unknown");
        throw error;
      }
      await audit.record(tx, {
        action: "budget.version.adopted",
        resourceType: "budget_version",
        resourceId: versionId,
        changedFields: ["status", "adoption"],
      });
      return (await repo.version(tx, versionId))!;
    });
  }

  /** The version with its budget's lock (versions of a budget change one at a time), then its own. */
  private async lockVersion(tx: Tx, versionId: string): Promise<repo.VersionRow> {
    const found = await repo.version(tx, versionId);
    if (!found || !(await repo.lockBudget(tx, found.budgetId))) throw new DomainError("not_found");
    const version = await repo.version(tx, versionId, "update");
    if (!version) throw new DomainError("not_found");
    return version;
  }

  // --- Lines ---------------------------------------------------------------------------------------

  lines(
    context: TenantContext,
    versionId: string,
    page: PageQuery,
  ): Promise<{ items: repo.LineRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.version(tx, versionId))) throw new DomainError("not_found");
      const rows = await repo.linesPage(tx, versionId, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const items = rows.slice(0, page.limit);
      return { items, nextCursor: rows.length > page.limit ? (items.at(-1)?.id ?? null) : null };
    });
  }

  putLines(
    context: TenantContext,
    versionId: string,
    input: PutBudgetLinesInput,
  ): Promise<{ lines: repo.LineRow[]; removed: number }> {
    const data = parseInput(PutBudgetLinesSchema, input);
    return this.db.withTenant(context, (tx) =>
      this.saveLines(tx, versionId, data.lines, { by: actorPersonId(context), keptGroupId: null }),
    );
  }

  /** A group's keepers fill in its lines and those below it, until they are accepted. */
  putGroupLines(
    context: TenantContext,
    groupId: string,
    versionId: string,
    input: PutGroupBudgetLinesInput,
  ): Promise<{ lines: repo.LineRow[]; removed: number }> {
    const data = parseInput(PutGroupBudgetLinesSchema, input);
    return this.db.withTenant(context, (tx) =>
      this.saveLines(
        tx,
        versionId,
        data.lines.map((l) => ({ ...l, groupId: l.groupId ?? groupId })),
        { by: actorPersonId(context), keptGroupId: groupId },
      ),
    );
  }

  private async saveLines(
    tx: Tx,
    versionId: string,
    input: PutBudgetLinesInput["lines"],
    who: { by: string; keptGroupId: string | null },
  ): Promise<{ lines: repo.LineRow[]; removed: number }> {
    const version = await repo.version(tx, versionId, "share");
    if (!version) throw new DomainError("not_found");
    if (version.status !== "draft") throw new DomainError("budget_not_draft");
    const budget = await this.budgetOf(tx, version.budgetId);
    const months = monthsOf(budget).length;

    // What the lines are about: the budget's kind, the club's own.
    const items = new Set(
      budget.mode === "accounts"
        ? (await this.deps.accounting.resultAccountsInTx(tx)).map((a) => a.id)
        : (await repo.categories(tx)).map((c) => c.id),
    );
    // Whose they are.
    const centreIds = unique(input.map((l) => l.costCentreId));
    const centres = new Map(
      centreIds.length > 0 && budget.mode === "accounts"
        ? (await this.deps.accounting.costCentreTreeInTx(tx, centreIds)).map((c) => [c.id, c])
        : [],
    );
    const named = unique([
      ...input.map((l) => l.groupId),
      ...[...centres.values()].map((c) => c.groupId),
    ]);
    const kept = who.keptGroupId
      ? new Map((await repo.groups(tx, who.keptGroupId)).map((g) => [g.id, g]))
      : await repo.groupsByIds(tx, named);
    const groupIds = named.filter((id) => {
      const group = kept.get(id);
      return group && !group.archived && group.kind !== "collection";
    });
    const allowed = new Set(groupIds);
    const locked = await repo.lockedGroups(tx, versionId, groupIds);
    const centreOf = new Map<string, string>();
    if (budget.mode === "accounts") {
      for (const [group, centre] of await this.deps.accounting.costCentresOfGroupsInTx(
        tx,
        groupIds,
      )) {
        centreOf.set(group, centre);
      }
      for (const groupId of groupIds) {
        if (centreOf.has(groupId)) continue;
        const centre = await this.deps.accounting.costCentreForGroupInTx(tx, groupId);
        if (!centre) throw new DomainError("budget_line_invalid");
        centreOf.set(groupId, centre);
      }
    }

    const seen = new Set<string>();
    const upserts: repo.NewLine[] = [];
    const removals: repo.LineKey[] = [];
    for (const l of input) {
      const itemId = budget.mode === "accounts" ? l.accountId : l.categoryId;
      if (!itemId || !items.has(itemId) || (l.accountId && l.categoryId)) {
        throw new DomainError("budget_line_invalid");
      }
      const centre = l.costCentreId ? centres.get(l.costCentreId) : undefined;
      if (l.costCentreId && !centre) throw new DomainError("budget_line_invalid");
      const groupId = l.groupId ?? centre?.groupId ?? null;
      if (groupId && !allowed.has(groupId)) throw new DomainError("budget_line_invalid");
      const costCentreId = groupId ? (centreOf.get(groupId) ?? null) : (centre?.id ?? null);
      if (centre && centre.id !== costCentreId) throw new DomainError("budget_line_invalid");
      if (who.keptGroupId && groupId && locked.has(groupId)) {
        throw new DomainError("budget_group_locked");
      }
      const key: repo.LineKey = {
        groupId,
        costCentreId,
        accountId: budget.mode === "accounts" ? itemId : null,
        categoryId: budget.mode === "accounts" ? null : itemId,
      };
      const id = `${groupId}/${costCentreId}/${itemId}`;
      if (seen.has(id)) throw new DomainError("budget_line_invalid");
      seen.add(id);
      if (l.amountMinor === null) {
        removals.push(key);
        continue;
      }
      const perMonth = l.months ?? null;
      if (
        perMonth &&
        (perMonth.length !== months || perMonth.reduce((a, b) => a + b, 0) !== l.amountMinor)
      ) {
        throw new DomainError("budget_months_invalid");
      }
      upserts.push({
        ...key,
        id: uuidv7(),
        amountMinor: l.amountMinor,
        months: perMonth,
        locked: groupId !== null && locked.has(groupId),
      });
    }
    // In one order, so that two batches of the same lines wait for each other.
    const order = (k: repo.LineKey) => `${k.groupId}/${k.costCentreId}/${lineItem(k)}`;
    upserts.sort((a, b) => order(a).localeCompare(order(b)));
    const removed = await repo.deleteLines(tx, versionId, removals);
    const lines = await repo.upsertLines(tx, versionId, upserts, who.by);
    if ((await repo.countLines(tx, versionId)) > BUDGET_LINES_MAX) {
      throw new DomainError("budget_lines_full");
    }
    // Whose lines, one event each, never the amounts (the record history keeps them).
    const changed = [...upserts, ...removals];
    await audit.recordMany(tx, [
      ...unique(changed.map((k) => k.groupId)).map((id) => ({
        action: "budget.lines.changed" as const,
        resourceType: "group",
        resourceId: id,
        changedFields: ["budgetLines"],
      })),
      ...(changed.some((k) => k.groupId === null)
        ? [
            {
              action: "budget.lines.changed" as const,
              resourceType: "budget_version",
              resourceId: versionId,
              changedFields: ["budgetLines"],
            },
          ]
        : []),
    ]);
    return { lines, removed };
  }

  /** The treasurer accepts a group's lines (or opens them again). */
  lockGroup(context: TenantContext, versionId: string, input: LockBudgetGroupInput): Promise<void> {
    const data = parseInput(LockBudgetGroupSchema, input);
    return this.db.withTenant(context, async (tx) => {
      // FOR UPDATE: waits for the group's keepers who are saving.
      const version = await this.lockVersion(tx, versionId);
      if (version.status !== "draft") throw new DomainError("budget_not_draft");
      const group = (await repo.groupsByIds(tx, [data.groupId])).get(data.groupId);
      if (!group) throw new DomainError("not_found");
      if ((await repo.lockGroup(tx, versionId, data.groupId, data.locked)) === 0) {
        throw new DomainError("budget_empty");
      }
      await audit.record(tx, {
        action: data.locked ? "budget.lines.locked" : "budget.lines.unlocked",
        resourceType: "group",
        resourceId: data.groupId,
        changedFields: ["budgetLines"],
      });
    });
  }

  // --- The editor --------------------------------------------------------------------------------------

  /**
   * A version as its editor shows it: the club itself, its groups and other
   * cost centres with their sums, what a line can be about, and one unit's
   * own lines. Its cost follows the version's lines and the club's groups,
   * never the outcome.
   */
  sheet(
    context: TenantContext,
    versionId: string,
    asked: string | null,
  ): Promise<{
    budget: repo.BudgetRow;
    version: repo.VersionRow;
    items: (BudgetItem & { amountMinor: number })[];
    units: BudgetUnit[];
    totals: { incomeMinor: number; costMinor: number };
    lines: repo.LineRow[];
  }> {
    return this.db.withTenant(context, async (tx) => {
      const version = await repo.version(tx, versionId);
      if (!version) throw new DomainError("not_found");
      const budget = await this.budgetOf(tx, version.budgetId);
      const lines = await repo.lines(tx, versionId);
      const items = await this.items(tx, budget);
      const centres =
        budget.mode === "accounts" ? await this.deps.accounting.costCentreTreeInTx(tx, null) : [];
      const { units, totals, amounts } = budgetUnits({
        groups: await repo.groups(tx, null),
        centres,
        kinds: new Map(items.map((i) => [i.item.id, i.item.kind])),
        lines: lines.map((l) => ({ ...l, itemId: lineItem(l) })),
      });
      if (asked && asked !== "club" && !units.some((u) => u.id === asked)) {
        throw new DomainError("not_found");
      }
      const own = (l: repo.LineRow) => (l.groupId ?? l.costCentreId ?? "club") === asked;
      return {
        budget,
        version,
        items: items
          .filter((i) => i.active || amounts.has(i.item.id))
          .map((i) => ({ ...shownItem(i.item), amountMinor: amounts.get(i.item.id) ?? 0 })),
        units,
        totals,
        lines: lines.filter(own),
      };
    });
  }

  // --- A group ---------------------------------------------------------------------------------------

  /** A group's lines (and those below it) in a version, with what a line can be about. */
  groupLines(context: TenantContext, groupId: string, versionId: string): Promise<GroupLinesView> {
    return this.db.withTenant(context, async (tx) => {
      const version = await repo.version(tx, versionId);
      if (!version) throw new DomainError("not_found");
      const budget = await this.budgetOf(tx, version.budgetId);
      const groups = await repo.groups(tx, groupId);
      const ids = groups.map((g) => g.id);
      const lines = await repo.lines(tx, versionId, { groupIds: ids });
      const used = new Set(lines.map(lineItem));
      const items = (await this.items(tx, budget)).filter((i) => i.active || used.has(i.item.id));
      const locked = new Set(lines.flatMap((l) => (l.locked && l.groupId ? [l.groupId] : [])));
      return {
        budget,
        version,
        items: items.map((i) => shownItem(i.item)),
        groups: groups
          .filter((g) => !g.archived || lines.some((l) => l.groupId === g.id))
          .map((g) => ({ id: g.id, name: g.name, locked: locked.has(g.id) })),
        lines,
      };
    });
  }

  /** The adopted budget that covers today for a group (a section's and a collection's with those below). */
  groupBudget(
    context: TenantContext,
    groupId: string,
    canManage: boolean,
  ): Promise<{
    followUp: BudgetFollowUp | null;
    drafts: Awaited<ReturnType<typeof repo.drafts>>;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const { timeZone } = await repo.clubFacts(tx);
      const current = await repo.currentAdopted(tx, localDate(this.now(), timeZone));
      return {
        followUp: current ? await this.followUpInTx(tx, current.versionId, { groupId }) : null,
        drafts: canManage ? await repo.drafts(tx) : [],
      };
    });
  }

  // --- Follow-up ----------------------------------------------------------------------------------------

  followUp(context: TenantContext, versionId: string, scope: Scope): Promise<BudgetFollowUp> {
    return this.db.withTenant(context, (tx) => this.followUpInTx(tx, versionId, scope));
  }

  private async followUpInTx(tx: Tx, versionId: string, scope: Scope): Promise<BudgetFollowUp> {
    const version = await repo.version(tx, versionId);
    if (!version) throw new DomainError("not_found");
    const budget = await this.budgetOf(tx, version.budgetId);
    const club = await repo.clubFacts(tx);
    const tree = await this.tree(tx, budget, scope);
    const first = await repo.firstAdopted(tx, budget.id);
    const revised =
      first && first.id !== version.id && first.number < version.number ? first : null;
    const input = await this.figuresInput(tx, budget, club, version.id, revised?.id ?? null, tree);
    const figures = budgetFigures(input);
    const last = input.months[input.passed - 1];
    return {
      budgetId: budget.id,
      name: budget.name,
      startsOn: budget.startsOn,
      endsOn: budget.endsOn,
      currency: budget.currency,
      mode: budget.mode,
      outcomeFrom: budget.outcomeFrom,
      method: budget.method,
      version: refOf(version),
      firstAdopted: revised,
      toDateThrough: last ? endOfMonth(last) : null,
      scope: {
        groupId: scope.groupId ?? null,
        costCentreId: scope.costCentreId ?? null,
        name: tree.name ?? "",
      },
      ...figures,
    };
  }

  /** Everything the figures are made of, for a scope. */
  private async figuresInput(
    tx: Tx,
    budget: repo.BudgetRow,
    club: repo.ClubFacts,
    versionId: string,
    firstVersionId: string | null,
    tree: Tree,
  ): Promise<FiguresInput> {
    const months = monthsOf(budget);
    const accounts = budget.mode === "accounts";
    const only = accounts ? { centreIds: tree.centreIds } : { groupIds: tree.groupIds };
    const toLines = (rows: repo.LineRow[]) =>
      rows.map((l) => ({
        nodeId: accounts ? l.costCentreId : l.groupId,
        itemId: lineItem(l),
        amountMinor: l.amountMinor,
        months: l.months,
      }));
    const items = await this.items(tx, budget);
    return {
      months,
      passed: monthsPassed(months, localDate(this.now(), club.timeZone)),
      nodes: tree.nodes,
      rootId: tree.rootId,
      items: items.map((i) => i.item),
      lines: toLines(await repo.lines(tx, versionId, only)),
      firstLines: firstVersionId ? toLines(await repo.lines(tx, firstVersionId, only)) : null,
      outcomes: await this.outcomes(tx, budget, club, tree, budget),
    };
  }

  /** What the budget's lines can be about: the income and cost accounts, or the categories. */
  private async items(
    tx: Tx,
    budget: Pick<repo.BudgetRow, "mode" | "outcomeFrom">,
  ): Promise<{ item: FigureItem; active: boolean }[]> {
    if (budget.mode === "accounts") {
      return (await this.deps.accounting.resultAccountsInTx(tx)).map((a) => ({
        active: a.active,
        item: {
          id: a.id,
          accountId: a.id,
          categoryId: null,
          number: a.number,
          names: { sv: a.name, en: a.name, nb: a.name },
          kind: a.kind,
          known: true,
        },
      }));
    }
    return (await repo.categories(tx)).map((c) => ({
      active: c.active,
      item: {
        id: c.id,
        accountId: null,
        categoryId: c.id,
        number: null,
        names: c.names,
        kind: c.kind,
        known:
          budget.outcomeFrom === "books"
            ? c.accountNumbers.length > 0
            : c.sources.some((s) => this.deps.outcomes.knows(s)),
      },
    }));
  }

  /** The groups or cost centres of a scope; `not_found` when it is not the club's. */
  private async tree(tx: Tx, budget: repo.BudgetRow, scope: Scope): Promise<Tree> {
    if (scope.groupId && scope.costCentreId) throw new DomainError("invalid_input");
    const accounting = this.deps.accounting;
    const inBooks = budget.outcomeFrom === "books";
    const groupOfCentre = new Map<string, string | null>();
    const centreNodes = async (roots: string[] | null) => {
      const centres = await accounting.costCentreTreeInTx(tx, roots);
      const byId = new Map(centres.map((c) => [c.id, c]));
      for (const c of centres) {
        // Its own group, else the nearest one above it.
        let at: (typeof centres)[number] | undefined = c;
        for (let n = 0; at && !at.groupId && n < 20; n++) {
          at = at.parentId ? byId.get(at.parentId) : undefined;
        }
        groupOfCentre.set(c.id, at?.groupId ?? null);
      }
      return centres;
    };
    const toNodes = (centres: Awaited<ReturnType<typeof centreNodes>>): FigureNode[] =>
      centres.map((c) => ({
        id: c.id,
        parentId: c.parentId,
        groupId: c.groupId,
        costCentreId: c.id,
        name: c.name,
      }));

    if (scope.costCentreId) {
      if (budget.mode !== "accounts") throw new DomainError("not_found");
      const centres = await centreNodes([scope.costCentreId]);
      const root = centres.find((c) => c.id === scope.costCentreId);
      if (!root) throw new DomainError("not_found");
      return {
        nodes: toNodes(centres),
        rootId: root.id,
        name: root.name,
        groupIds: null,
        centreIds: centres.map((c) => c.id),
        groupOfCentre,
      };
    }

    let groupIds: string[] | null = null;
    let groupNodes: FigureNode[] = [];
    let name: string | null = null;
    let isCollection = false;
    if (scope.groupId || budget.mode === "categories") {
      const groups = await repo.groups(tx, scope.groupId ?? null);
      groupNodes = groups.map((g) => ({
        id: g.id,
        parentId: g.parentId,
        groupId: g.id,
        costCentreId: null,
        name: g.name,
      }));
      if (scope.groupId) {
        const own = (await repo.groupsByIds(tx, [scope.groupId])).get(scope.groupId);
        if (!own) throw new DomainError("not_found");
        name = own.name;
        isCollection = own.kind === "collection";
        groupIds = groups.map((g) => g.id);
      }
    }
    const roots = groupIds
      ? inBooks
        ? await accounting.costCentresOfGroupsInTx(tx, groupIds)
        : new Map<string, string>()
      : null;
    const centres = inBooks ? await centreNodes(roots ? [...roots.values()] : null) : [];
    const centreIds = roots ? centres.map((c) => c.id) : null;
    if (budget.mode === "accounts") {
      return {
        nodes: toNodes(centres),
        rootId: scope.groupId && !isCollection ? (roots?.get(scope.groupId) ?? null) : null,
        name,
        groupIds,
        centreIds,
        groupOfCentre,
      };
    }
    return {
      nodes: groupNodes,
      rootId: isCollection ? null : (scope.groupId ?? null),
      name,
      groupIds,
      centreIds,
      groupOfCentre,
    };
  }

  /** The outcome of a period on the budget's nodes and items, each amount once. */
  private async outcomes(
    tx: Tx,
    budget: repo.BudgetRow,
    club: repo.ClubFacts,
    tree: Tree,
    period: Period,
  ): Promise<FigureOutcome[]> {
    const { startsOn: from, endsOn: to } = period;
    if (budget.outcomeFrom === "books") {
      const rows = await this.deps.accounting.outcomeInTx(tx, {
        from,
        to,
        centreIds: tree.centreIds,
      });
      if (rows.length === 0) return [];
      const accounts = new Map(
        (await this.deps.accounting.resultAccountsInTx(tx)).map((a) => [a.id, a]),
      );
      const { byAccount } =
        budget.mode === "categories"
          ? collectors(await repo.categories(tx))
          : { byAccount: new Map<string, string>() };
      return rows.flatMap((r) => {
        const account = accounts.get(r.accountId);
        if (!account) return [];
        return [
          {
            nodeId:
              budget.mode === "accounts"
                ? r.costCentreId
                : r.costCentreId
                  ? (tree.groupOfCentre.get(r.costCentreId) ?? null)
                  : null,
            itemId:
              budget.mode === "accounts" ? account.id : (byAccount.get(account.number) ?? null),
            kind: account.kind,
            month: r.month,
            // The books' sign to the budget's: income is a credit.
            amountMinor: account.kind === "income" ? 0 - r.amountMinor : r.amountMinor,
          },
        ];
      });
    }
    const { bySource } = collectors(await repo.categories(tx));
    const rows = await this.deps.outcomes.outcome(tx, {
      from,
      to,
      groupIds: tree.groupIds,
      method: budget.method,
      currency: budget.currency,
      timeZone: club.timeZone,
    });
    return rows.map((r) => ({
      nodeId: r.groupId,
      itemId: bySource.get(r.source) ?? null,
      kind: BUDGET_SOURCE_KINDS[r.source],
      month: r.month,
      amountMinor: r.amountMinor,
    }));
  }

  /** Lines from the outcome of the same months a year earlier, month by month. */
  private async fillFromOutcome(
    tx: Tx,
    budget: repo.BudgetRow,
    versionId: string,
    by: string,
  ): Promise<void> {
    const club = await repo.clubFacts(tx);
    const tree = await this.tree(tx, budget, {});
    const earlier = shiftPeriod(budget, -12);
    const index = new Map(budgetMonths(earlier.startsOn, earlier.endsOn).map((m, i) => [m, i]));
    const length = monthsOf(budget).length;
    const nodes = new Map(tree.nodes.map((n) => [n.id, n]));
    const groups = await repo.groupsByIds(tx, unique(tree.nodes.map((n) => n.groupId)));
    const active = new Set(
      (await this.items(tx, budget)).filter((i) => i.active).map((i) => i.item.id),
    );
    const lines = new Map<string, repo.NewLine & { months: number[] }>();
    for (const o of await this.outcomes(tx, budget, club, tree, earlier)) {
      const at = index.get(o.month);
      const node = o.nodeId ? nodes.get(o.nodeId) : undefined;
      if (at === undefined || !o.itemId || !active.has(o.itemId) || (o.nodeId && !node)) continue;
      if (node?.groupId && groups.get(node.groupId)?.archived) continue;
      const key = `${o.nodeId}/${o.itemId}`;
      let line = lines.get(key);
      if (!line) {
        line = {
          id: uuidv7(),
          groupId: node?.groupId ?? null,
          costCentreId: node?.costCentreId ?? null,
          accountId: budget.mode === "accounts" ? o.itemId : null,
          categoryId: budget.mode === "accounts" ? null : o.itemId,
          amountMinor: 0,
          months: Array.from({ length }, () => 0),
          locked: false,
        };
        lines.set(key, line);
      }
      line.amountMinor += o.amountMinor;
      line.months[at] = (line.months[at] ?? 0) + o.amountMinor;
    }
    const rows = [...lines.values()].filter((l) => l.months.some((m) => m !== 0));
    if (rows.length > BUDGET_LINES_MAX) throw new DomainError("budget_lines_full");
    for (let i = 0; i < rows.length; i += 1000) {
      await repo.upsertLines(tx, versionId, rows.slice(i, i + 1000), by);
    }
  }

  // --- Papers for a meeting -----------------------------------------------------------------------------------

  papers(context: TenantContext, versionId: string): Promise<repo.PaperRow[]> {
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.version(tx, versionId))) throw new DomainError("not_found");
      return repo.papers(tx, versionId);
    });
  }

  /**
   * Papers for a meeting: the figures as they are now, a document each in
   * the chosen folder (else the club's own for budget papers), attached to
   * the meeting's agenda items; the worker makes the PDFs. Asking again for
   * the same meeting replaces the earlier ones on the agenda.
   */
  async requestPapers(
    context: TenantContext,
    versionId: string,
    input: RequestBudgetPapersInput,
  ): Promise<repo.PaperRow[]> {
    const data = parseInput(RequestBudgetPapersSchema, input);
    const by = actorPersonId(context);
    const kinds = [...new Set(data.kinds)];
    // Asked for before the transaction (it may read the plan in its own).
    const limitBytes = await this.deps.documents.storageLimit(context.clubId);
    return this.db.withTenant(context, async (tx) => {
      const version = await repo.version(tx, versionId, "share");
      if (!version) throw new DomainError("not_found");
      const budget = await this.budgetOf(tx, version.budgetId);
      const club = await repo.clubFacts(tx);
      const meeting: MeetingKey = data.meeting;
      const items = await this.deps.meetings.paperItemsInTx(tx, context.clubId, meeting);
      if (!items) throw new DomainError("not_found");
      const itemOf = (kind: BudgetPaperKind) =>
        items[kind === "proposal" ? "budget" : "annual_report"];
      if (kinds.some((k) => !itemOf(k))) throw new DomainError("budget_agenda_item_missing");

      const contents: BudgetPaperContent[] = [];
      for (const kind of kinds) {
        contents.push(await this.paper(tx, kind, budget, version, club, data));
      }

      const folderId = data.folderId ?? (await this.papersFolder(tx, context.clubId, club, by));
      const replaced = (await repo.papers(tx, versionId)).filter(
        (p) => kinds.includes(p.kind) && (p.eventId ?? p.activityId) === meeting.id,
      );
      const locale = localeOf(club.locale) ?? "sv";
      const rows = [];
      for (const content of contents) {
        const what = format(locale, `budgetPapers.kind.${PAPER_NAMES[content.kind]}`);
        const name = `${what} – ${content.title ?? `${content.from} – ${content.to}`}`.slice(
          0,
          200,
        );
        const stored = await this.deps.documents.storeGeneratedInTx(tx, context.clubId, {
          folderId,
          name,
          fileName: `${name.replace(/[^\p{L}\p{N} –-]+/gu, "-").slice(0, 150)}.pdf`,
          by,
          limitBytes,
          reserveBytes: PAPER_BYTES,
        });
        rows.push({
          id: uuidv7(),
          versionId,
          kind: content.kind,
          eventId: meeting.kind === "event" ? meeting.id : null,
          activityId: meeting.kind === "activity" ? meeting.id : null,
          documentId: stored.documentId,
          documentVersionId: stored.versionId,
          content,
          by,
        });
      }
      await repo.insertPapers(tx, rows);
      await this.deps.meetings.attachPapersInTx(
        tx,
        context.clubId,
        rows.map((r) => ({ itemId: itemOf(r.kind)!, documentId: r.documentId })),
        replaced.map((p) => p.documentId),
      );
      await audit.record(tx, {
        action: "budget.papers.requested",
        resourceType: "budget_version",
        resourceId: versionId,
        changedFields: [...kinds].sort(),
      });
      await outbox.publish(tx, "budget.papers.requested", {
        clubId: context.clubId,
        paperIds: rows.map((r) => r.id),
      });
      const wanted = new Set(rows.map((r) => r.id));
      return (await repo.papers(tx, versionId)).filter((p) => wanted.has(p.id));
    });
  }

  private async paper(
    tx: Tx,
    kind: BudgetPaperKind,
    budget: repo.BudgetRow,
    version: repo.VersionRow,
    club: repo.ClubFacts,
    data: {
      includeTeams?: boolean | undefined;
      followUpVersionId?: string | undefined;
      fiscalYearId?: string | undefined;
    },
  ): Promise<BudgetPaperContent> {
    if (kind === "proposal") {
      // A draft can still change: propose it first.
      if (version.status === "draft") throw new DomainError("budget_not_proposed");
      return this.budgetPaper(tx, kind, budget, version, club, data.includeTeams ?? false);
    }
    if (kind === "follow_up") {
      const id = data.followUpVersionId ?? (await repo.adoptedBefore(tx, budget.startsOn));
      const earlier = id ? await repo.version(tx, id) : null;
      if (!earlier?.adoptedOn) throw new DomainError("budget_paper_unavailable");
      const its = await this.budgetOf(tx, earlier.budgetId);
      return this.budgetPaper(tx, kind, its, earlier, club, data.includeTeams ?? false);
    }
    const years = await this.deps.accounting.fiscalYearsInTx(tx);
    const closed = years
      .filter((y) => y.status !== "open")
      .sort((a, b) => b.endsOn.localeCompare(a.endsOn));
    const year = data.fiscalYearId
      ? closed.find((y) => y.id === data.fiscalYearId)
      : closed.find((y) => y.endsOn < budget.startsOn);
    if (!year) throw new DomainError("budget_paper_unavailable");
    return kind === "income_statement"
      ? incomeStatementPaper(
          await this.deps.reports.incomeStatementInTx(tx, { fiscalYearId: year.id }),
        )
      : balanceSheetPaper(
          await this.deps.reports.balanceSheetInTx(tx, { fiscalYearId: year.id }),
          year.startsOn,
        );
  }

  private async budgetPaper(
    tx: Tx,
    kind: "proposal" | "follow_up",
    budget: repo.BudgetRow,
    version: repo.VersionRow,
    club: repo.ClubFacts,
    includeTeams: boolean,
  ): Promise<BudgetPaperContent> {
    const tree = await this.tree(tx, budget, {});
    const input = await this.figuresInput(tx, budget, club, version.id, null, tree);
    const groups = await repo.groupsByIds(tx, unique(tree.nodes.map((n) => n.groupId)));
    // Sections, and cost centres that are no group's; teams only when the treasurer says so.
    const shown = new Set(
      tree.nodes
        .filter((n) => includeTeams || !n.groupId || groups.get(n.groupId)?.kind === "section")
        .map((n) => n.id),
    );
    const followUp = kind === "follow_up";
    const today = localDate(this.now(), club.timeZone);
    return {
      kind,
      title: budget.name,
      versionNumber: version.number,
      from: budget.startsOn,
      to: budget.endsOn,
      through: followUp && today <= budget.endsOn ? today : null,
      currency: budget.currency,
      columns: followUp ? ["budget", "outcome", "difference"] : ["budget"],
      sections: budgetSections(input, shown, followUp),
    };
  }

  /** The club's folder for budget papers, for those who read its budgets; made on first use. */
  private async papersFolder(
    tx: Tx,
    clubId: string,
    club: repo.ClubFacts,
    by: string,
  ): Promise<string> {
    const settings = await repo.settings(tx);
    if (settings?.papersFolderId) return settings.papersFolderId;
    const id = await this.deps.documents.createGeneratedFolderInTx(tx, clubId, {
      name: format(localeOf(club.locale) ?? "sv", "budgetPapers.folder"),
      audience: (await repo.budgetRoles(tx)).map((roleId) => ({
        kind: "club_role" as const,
        roleId,
      })),
      by,
    });
    await repo.savePapersFolder(tx, await this.adoptingBody(tx), id);
    return id;
  }
}

/** Message keys of the papers' names. */
const PAPER_NAMES = {
  proposal: "proposal",
  follow_up: "followUp",
  income_statement: "incomeStatement",
  balance_sheet: "balanceSheet",
} as const satisfies Record<BudgetPaperKind, string>;

const monthsOf = (b: Period): string[] => budgetMonths(b.startsOn, b.endsOn);
const yearOf = (years: readonly (Period & { id: string })[], p: Period): string | null =>
  years.find((y) => y.startsOn === p.startsOn && y.endsOn === p.endsOn)?.id ?? null;
const refOf = (v: repo.VersionRow) => ({
  id: v.id,
  number: v.number,
  status: v.status,
  adoptedOn: v.adoptedOn,
});
const unique = (ids: readonly (string | null | undefined)[]): string[] => [
  ...new Set(ids.filter((id): id is string => Boolean(id))),
];
