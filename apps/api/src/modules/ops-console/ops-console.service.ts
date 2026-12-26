// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P3.26 part B, ADR 0084). What it shows is on the
// platform's level: numbers, states and codes, never a member's name, address
// or birth date. Each action does one thing, says why, and writes an audit
// event and the operators' own record in the same transaction.

import {
  type ActorContext,
  audit,
  type Database,
  databaseError,
  operatorActions,
  outbox,
  storedDatabaseReport,
  type TenantContext,
} from "@laganda/db";
import type {
  AppointOperatorInput,
  FailedJobsAction,
  InviteManagerInput,
  OperatorActionPage,
  OperatorCapability,
  OperatorList,
  OperatorNote,
  OpsApplets,
  OpsClub,
  OpsClubPage,
  OpsClubsQuery,
  OpsDatabaseReport,
  OpsIssue,
  OpsJobs,
  OpsOverview,
  RetryMessagesInput,
  SetOperatorCapabilitiesInput,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import type { AccountsService } from "../accounts/index.ts";
import type { AutomationsService } from "../automations/index.ts";
import type { BackupsService } from "../backups/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { SessionsService } from "../identity/index.ts";
import type { InvitationsService } from "../joining/index.ts";
import type { NotificationsService } from "../notifications/index.ts";
import type { OnboardingService } from "../onboarding/index.ts";
import type { RolesService } from "../roles/index.ts";
import type { SharedContentService } from "../training-library/index.ts";
import * as repo from "./ops-console.repository.ts";

export interface OpsConsoleDependencies {
  accounts: AccountsService;
  automations: AutomationsService;
  backups: BackupsService;
  clubs: ClubsService;
  invitations: InvitationsService;
  notifications: NotificationsService;
  onboarding: OnboardingService;
  roles: RolesService;
  sessions: SessionsService;
  sharedContent: SharedContentService;
  version: string;
  billingEnabled: boolean;
}

/** The numbers are written every five minutes; older than this the worker has stopped. */
const STATUS_MAX_AGE_MS = 20 * 60_000;
/** As the alerts in infra/docker/observability/alerts.yml. */
export const VACUUM_BACKLOG_LIMIT = 2;
export const TRANSACTION_ID_AGE_LIMIT = 600_000_000;
/** Less of the disk free than this is a problem. */
export const DISK_FREE_LIMIT = 0.2;
const ACTIONS_PER_PAGE = 50;
const REPORT_TOP = 20;

const iso = (date: Date) => date.toISOString();

/** A scheduled job that has not run for two of its intervals (and ten minutes) is late. */
export function isLate(
  run: Pick<repo.JobRunRow, "everySeconds" | "knownSince" | "lastRunAt">,
  now: Date,
): boolean {
  const last = run.lastRunAt ?? run.knownSince;
  return now.getTime() - last.getTime() > (2 * run.everySeconds + 600) * 1000;
}

export class OpsConsoleService {
  private readonly db: Database;
  private readonly deps: OpsConsoleDependencies;

  constructor(db: Database, deps: OpsConsoleDependencies) {
    this.db = db;
    this.deps = deps;
  }

  // --- The first page ---------------------------------------------------------------------

  /** Only what the operator's capabilities cover is looked at, or said to be fine. */
  async overview(
    operator: ActorContext,
    capabilities: readonly OperatorCapability[],
    now = new Date(),
  ): Promise<OpsOverview> {
    const may = (c: OperatorCapability) => capabilities.includes(c);
    const issues: OpsOverview["issues"] = [];
    const fine: OpsIssue[] = [];
    const say = (issue: OpsIssue, kind: "decision" | "problem", wrong: number | boolean) => {
      if (wrong === false || wrong === 0) fine.push(issue);
      else issues.push({ issue, kind, count: wrong === true ? null : wrong });
    };

    const updatedAt = await this.db.withActor(operator, async (tx) => {
      const { versionStartedAt, invitedClubs, status, ...waiting } = await repo.overviewNumbers(
        tx,
        this.deps.version,
      );
      if (may("support")) say("support_cases", "decision", waiting.supportCases);
      if (may("messages")) {
        say("messages_to_approve", "decision", waiting.messagesToApprove);
        say("messages_unconfirmed", "problem", waiting.clubsUnconfirmed);
      }
      if (may("clubs")) {
        say("creation_requests", "decision", await this.deps.onboarding.pendingRequestsInTx(tx));
        say("suspensions_to_confirm", "decision", waiting.suspensions);
        say("operator_invitations", "problem", invitedClubs);
      }
      if (may("maintenance")) {
        say("applet_reviews", "decision", await this.deps.automations.submittedCountInTx(tx));
        say("shared_content_reports", "decision", await this.deps.sharedContent.waitingInTx(tx));
      }
      if (may("clubs") || may("billing") || may("maintenance")) {
        const old = !status || now.getTime() - status.measuredAt.getTime() > STATUS_MAX_AGE_MS;
        if (may("maintenance")) say("status_old", "problem", old);
        if (status && may("clubs")) {
          say("clubs_without_manager", "problem", status.clubsWithoutManager);
        }
        if (status && may("maintenance")) {
          say("jobs_failed", "problem", status.failedJobs);
          say("emails_failed", "problem", status.failedEmails);
          say(
            "vacuum",
            "problem",
            status.vacuumBacklog >= VACUUM_BACKLOG_LIMIT ||
              status.transactionIdAge >= TRANSACTION_ID_AGE_LIMIT,
          );
          say("statements", "problem", status.statementsSlower + status.statementsMorePages);
          if (status.diskFreeBytes !== null && status.diskTotalBytes) {
            say("disk", "problem", status.diskFreeBytes / status.diskTotalBytes < DISK_FREE_LIMIT);
          }
        }
        if (status && may("billing") && this.deps.billingEnabled) {
          say("invoices_overdue", "problem", status.invoicesOverdue ?? 0);
          say("payments_failed", "problem", status.paymentsFailed ?? 0);
        }
      }
      if (may("maintenance")) {
        const runs = await repo.jobRuns(tx);
        // Before a worker has said what it runs there is nothing to judge.
        if (runs.length > 0) {
          say("jobs_late", "problem", runs.filter((r) => isLate(r, now)).length);
        }
      }
      return versionStartedAt;
    });
    if (may("maintenance")) {
      const backup = await this.deps.backups.status(operator, now);
      // An installation without backups is told so, also in development.
      say("backup", "problem", backup.warnings.length);
    }
    // What waits for a decision first.
    issues.sort((a, b) => Number(a.kind === "problem") - Number(b.kind === "problem"));
    return {
      capabilities: [...capabilities],
      billingEnabled: this.deps.billingEnabled,
      issues,
      fine,
      system: { version: this.deps.version, updatedAt: updatedAt ? iso(updatedAt) : null },
    };
  }

  // --- Clubs --------------------------------------------------------------------------------

  clubs(operator: ActorContext, query: OpsClubsQuery): Promise<OpsClubPage> {
    return this.db.withActor(operator, async (tx) => {
      const rows = await this.deps.clubs.operatorClubsInTx(
        tx,
        {
          q: query.q || undefined,
          accessState: query.accessState,
          noManager: !!query.noManager,
          invited: !!query.invited,
        },
        query.cursor ?? null,
        query.limit + 1,
      );
      const page = rows.slice(0, query.limit);
      const numbers = await repo.clubNumbers(
        tx,
        page.map((c) => c.id),
      );
      return {
        items: page.map((c) => ({
          id: c.id,
          name: c.name,
          country: c.country,
          accessState: c.accessState,
          createdAt: iso(c.createdAt),
          numbers: toNumbers(numbers.get(c.id)),
        })),
        nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      };
    });
  }

  club(operator: TenantContext): Promise<OpsClub> {
    const { clubId } = operator;
    return this.db.withTenant(operator, async (tx) => {
      const club = await this.deps.clubs.operatorClubInTx(tx, clubId);
      if (!club) throw new DomainError("not_found");
      const managers = await this.deps.roles.activeManagersInTx(tx, clubId);
      const invitations = await this.deps.invitations.openManagerInvitationsInTx(tx, clubId);
      const { seen, numbers, ...waiting } = await repo.clubState(
        tx,
        clubId,
        invitations.filter((i) => i.byOperator).map((i) => i.id),
      );
      const actions = await repo.actions(tx, { clubId, limit: 10 });
      return {
        id: club.id,
        name: club.name,
        country: club.country,
        createdAt: iso(club.createdAt),
        accessState: club.accessState,
        accessStateSource: club.accessStateSource,
        managers: managers.length,
        numbers: toNumbers(numbers),
        grace: club.graceUntil
          ? { until: iso(club.graceUntil), extended: club.graceExtended }
          : null,
        managerInvitations: invitations.map((i) => ({
          id: i.id,
          createdAt: iso(i.createdAt),
          expiresAt: iso(i.expiresAt),
          byOperator: i.byOperator,
          acceptableFrom: i.acceptableFrom,
          managerActive: seen.has(i.id),
        })),
        ...waiting,
        actions: actions.map(toAction),
      };
    });
  }

  /**
   * A club whose only manager is gone gets a new one after a written request
   * from its board: an invitation to the address in the request. The answer
   * never says whether the address is known. A manager who is still there is
   * told, and has a week to say no (invitations.service). Not to the operator's own
   * address: nobody lets themselves into a club.
   */
  async inviteManager(operator: TenantContext, input: InviteManagerInput): Promise<void> {
    const { clubId } = operator;
    const me = actorPersonId(operator);
    const account = await this.deps.accounts.findByEmailForOperators(input.email);
    if (account?.personId === me) throw new DomainError("operator_not_self");
    await this.db.withTenant(operator, async (tx) => {
      const club = await this.deps.clubs.operatorClubInTx(tx, clubId);
      if (!club) throw new DomainError("not_found");
      await operatorActions.explain(tx, input);
      const managers = await this.deps.roles.activeManagersInTx(tx, clubId);
      if (managers.length > 1) throw new DomainError("club_has_manager");
      const sent = await this.deps.invitations.inviteManagerByOperatorInTx(
        tx,
        clubId,
        me,
        input.email,
      );
      if (!sent) throw new DomainError("invitation_email_unavailable");
      await audit.record(tx, {
        action: "club.manager.invited",
        resourceType: "club",
        resourceId: clubId,
      });
      await operatorActions.record(tx, {
        action: "club.manager.invited",
        resourceType: "club",
        resourceId: clubId,
        reason: input.reason,
        explanation: input.explanation,
      });
    });
    this.deps.roles.forgetUnseenInvitations();
  }

  resendInvitation(
    operator: TenantContext,
    invitationId: string,
    { reason, explanation }: OperatorNote,
  ): Promise<void> {
    return this.db.withTenant(operator, async (tx) => {
      await operatorActions.explain(tx, { explanation });
      const sent = await this.deps.invitations.resendManagerInvitationInTx(
        tx,
        operator.clubId,
        invitationId,
      );
      if (!sent) throw new DomainError("not_found");
      await operatorActions.record(tx, {
        action: "invitation.resent",
        resourceType: "invitation",
        resourceId: invitationId,
        reason,
        explanation,
      });
    });
  }

  /**
   * Logs the person with this login out everywhere (a lost phone, a stolen
   * password). The answer is the same when nobody has the address.
   */
  async endSessions(
    operator: ActorContext,
    input: { email: string; reason: string },
  ): Promise<void> {
    const account = await this.deps.accounts.findByEmailForOperators(input.email);
    await this.db.withActor(operator, async (tx) => {
      const resource = { resourceType: "account", resourceId: account?.id ?? null };
      await audit.record(tx, { action: "account.sessions.ended", ...resource });
      await operatorActions.record(tx, {
        action: "account.sessions.ended",
        ...resource,
        reason: input.reason,
      });
    });
    if (account) await this.deps.sessions.revokeEverywhere(account.personId, account.idpSubject);
  }

  // --- Jobs ---------------------------------------------------------------------------------

  jobs(operator: ActorContext, now = new Date()): Promise<OpsJobs> {
    return this.db.withActor(operator, async (tx) => {
      const scheduled = await repo.jobRuns(tx);
      const failed = await repo.failedJobs(tx);
      const messages = await this.deps.notifications.failedDeliveriesInTx(tx);
      return {
        scheduled: scheduled.map((r) => ({
          task: r.task,
          schedule: r.schedule,
          lastRunAt: r.lastRunAt ? iso(r.lastRunAt) : null,
          ok: r.ok,
          durationMs: r.durationMs,
          failures: r.failures,
          late: isLate(r, now),
        })),
        failed: failed.map((f) => ({ ...f, firstAt: iso(f.firstAt), lastAt: iso(f.lastAt) })),
        messages: messages.map((m) => ({ ...m, lastAt: iso(m.lastAt) })),
      };
    });
  }

  private onFailedJobs(
    operator: ActorContext,
    { reason, ...key }: FailedJobsAction,
    action: "job.retried" | "job.dropped",
  ): Promise<{ count: number }> {
    return this.db.withActor(operator, async (tx) => {
      const run = action === "job.retried" ? repo.retryJobs : repo.dropJobs;
      const count = await run(tx, key);
      if (count === 0) throw new DomainError("nothing_failed");
      await audit.record(tx, { action, resourceType: "job", changedFields: [key.task] });
      await operatorActions.record(tx, { action, resourceType: "job", reason });
      return { count };
    });
  }

  retryJobs(operator: ActorContext, input: FailedJobsAction): Promise<{ count: number }> {
    return this.onFailedJobs(operator, input, "job.retried");
  }

  dropJobs(operator: ActorContext, input: FailedJobsAction): Promise<{ count: number }> {
    return this.onFailedJobs(operator, input, "job.dropped");
  }

  retryMessages(
    operator: ActorContext,
    { reason, ...group }: RetryMessagesInput,
  ): Promise<{ count: number }> {
    return this.db.withActor(operator, async (tx) => {
      const count = await this.deps.notifications.retryDeliveriesInTx(tx, group);
      if (count === 0) throw new DomainError("nothing_failed");
      const action = "notification.retried";
      await audit.record(tx, {
        action,
        resourceType: "notification",
        changedFields: [group.channel],
      });
      await operatorActions.record(tx, { action, resourceType: "notification", reason });
      return { count };
    });
  }

  // --- Applets and the database -------------------------------------------------------------

  applets(
    operator: ActorContext,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<OpsApplets> {
    return this.db.withActor(operator, async (tx) => {
      const rows = await this.deps.automations.catalogueForOperatorsInTx(tx, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const shown = rows.slice(0, page.limit);
      const numbers = await repo.appletNumbers(
        tx,
        shown.map((a) => a.id),
      );
      return {
        items: shown.map((a) => ({
          id: a.id,
          key: a.key,
          name: (a.manifest as { name: OpsApplets["items"][number]["name"] }).name,
          publisherName: a.publisherName,
          blocked: a.status === "blocked",
          numbers: numbers.get(a.id) ?? null,
        })),
        nextCursor: rows.length > page.limit ? shown.at(-1)!.id : null,
      };
    });
  }

  databaseReport(operator: ActorContext, days: number): Promise<OpsDatabaseReport> {
    return this.db.withActor(operator, async (tx) => {
      const status = await repo.systemStatus(tx);
      const report = await storedDatabaseReport(tx, { days, top: REPORT_TOP });
      return {
        status: status
          ? {
              measuredAt: iso(status.measuredAt),
              databaseBytes: status.databaseBytes,
              vacuumBacklog: status.vacuumBacklog,
              transactionIdAge: status.transactionIdAge,
              diskFreeBytes: status.diskFreeBytes,
              diskTotalBytes: status.diskTotalBytes,
            }
          : null,
        period: report.period,
        statements: report.statements.map(({ plan: _plan, noPlan: _noPlan, ...s }) => ({
          ...s,
          share: s.share ?? 0,
        })),
        unusedSince: report.unused.since,
        unusedIndexes: report.unused.indexes.slice(0, REPORT_TOP),
        tables: report.tables,
      };
    });
  }

  // --- Operators ----------------------------------------------------------------------------

  operators(operator: ActorContext): Promise<OperatorList> {
    const me = actorPersonId(operator);
    return this.db.withActor(operator, async (tx) => ({
      items: (await repo.operators(tx)).map((o) => ({
        id: o.id,
        label: o.label,
        me: o.personId === me,
        volunteer: o.volunteer,
        agreementSignedOn: o.agreementSignedOn,
        since: iso(o.since),
        capabilities: o.capabilities,
      })),
    }));
  }

  actions(operator: ActorContext, cursor: string | undefined): Promise<OperatorActionPage> {
    return this.db.withActor(operator, async (tx) => {
      const rows = await repo.actions(tx, { cursor: cursor ?? null, limit: ACTIONS_PER_PAGE + 1 });
      const page = rows.slice(0, ACTIONS_PER_PAGE);
      return {
        items: page.map((a) => ({ ...toAction(a), clubId: a.clubId })),
        nextCursor: rows.length > ACTIONS_PER_PAGE ? page.at(-1)!.id : null,
      };
    });
  }

  async appoint(operator: ActorContext, input: AppointOperatorInput): Promise<void> {
    // Whoever appoints learns that the address has a login: they know the person.
    const account = await this.deps.accounts.findByEmailForOperators(input.email);
    if (!account) throw new DomainError("operator_no_account");
    const { personId } = account;
    await this.db.withActor(operator, async (tx) => {
      const id = await repo.insertOperator(tx, {
        personId,
        label: input.label,
        volunteer: input.volunteer,
        agreementSignedOn: input.agreementSignedOn,
      });
      if (!id) throw new DomainError("operator_exists");
      await repo.giveCapabilities(tx, personId, input.capabilities);
      const event = { resourceType: "platform_operator", resourceId: id };
      await audit.record(tx, {
        action: "platform.operator.added",
        ...event,
        changedFields: input.capabilities,
      });
      await operatorActions.record(tx, {
        action: "platform.operator.added",
        ...event,
        reason: input.reason,
      });
      await outbox.publish(tx, "platform.operator.changed", { personId });
    });
  }

  async setCapabilities(
    operator: ActorContext,
    operatorId: string,
    input: SetOperatorCapabilitiesInput,
  ): Promise<void> {
    await this.changeOperator(operator, operatorId, {
      action: "platform.operator.changed",
      reason: input.reason,
      capabilities: input.capabilities,
    });
  }

  async endOperator(operator: ActorContext, operatorId: string, reason: string): Promise<void> {
    await this.changeOperator(operator, operatorId, {
      action: "platform.operator.ended",
      reason,
      capabilities: [],
    });
  }

  /**
   * The database refuses to end the last holder of `operators`, also when two
   * end each other at the same time. The records come first: those who end
   * their own access may not write after it.
   */
  private async changeOperator(
    operator: ActorContext,
    operatorId: string,
    change: {
      action: "platform.operator.changed" | "platform.operator.ended";
      reason: string;
      capabilities: readonly OperatorCapability[];
    },
  ): Promise<void> {
    const { action, reason, capabilities } = change;
    try {
      await this.db.withActor(operator, async (tx) => {
        const target = await repo.operatorById(tx, operatorId);
        if (!target) throw new DomainError("not_found");
        if (target.volunteer && capabilities.some((c) => c !== "support")) {
          throw new DomainError("operator_volunteer");
        }
        const event = { action, resourceType: "platform_operator", resourceId: target.id };
        await outbox.publish(tx, "platform.operator.changed", { personId: target.personId });
        await audit.record(tx, { ...event, changedFields: capabilities });
        await operatorActions.record(tx, { ...event, reason });
        if (action === "platform.operator.ended") {
          await repo.endOperator(tx, target);
        } else {
          await repo.giveCapabilities(tx, target.personId, capabilities);
          await repo.endCapabilities(tx, target.personId, capabilities);
        }
      });
    } catch (error) {
      if (databaseError(error)?.code === "23000") throw new DomainError("last_operator");
      throw error;
    }
  }
}

const toNumbers = (row: repo.ClubNumbersRow | undefined): OpsClub["numbers"] =>
  row
    ? {
        measuredAt: iso(row.measuredAt),
        members: row.members,
        managers: row.managers,
        storageBytes: row.storageBytes,
      }
    : null;

const toAction = (row: repo.ActionRow) => ({
  id: row.id,
  action: row.action,
  at: iso(row.at),
  operator: row.operator,
  reason: row.reason,
  explanation: row.explanation,
});
