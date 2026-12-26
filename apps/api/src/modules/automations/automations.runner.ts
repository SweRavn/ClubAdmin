// SPDX-License-Identifier: AGPL-3.0-only
// Carries out automations' runs (P3.18, ADR 0066), the API job
// `automations:run`: the worker inserts runs and wakes it; every minute it
// also takes runs whose wait has passed. Each run:
// - is checked first: the installation on, the club entitled, the installer
//   still holding club.automations.manage and every permission the applet
//   needs (else the installation is paused and the managers are told); one
//   for a group (P3.10): what they need there, the steps still within the
//   group, and the subject still reached by it;
// - runs in one tenant transaction as the installer, with
//   `causedBy: automation:<run id>`, through the owning modules' services;
//   what it writes never triggers automations (depth 1);
// - checks the conditions on the subject, and waits for a manager when it
//   would reach more than AUTOMATION_CONFIRM_ABOVE people;
// - stops at a `wait` step with the time of the next one;
// - is audited as `automation.run` on behalf of the installer.
// A failure is recorded in its own transaction; three in a row pause the
// installation. Logs carry IDs and reason codes only.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import { localeOf } from "@laganda/i18n";
import type { AutomationVars, LocalizedText } from "@laganda/server-kit/automations";
import {
  pickText,
  renderTemplate,
  renderTexts,
  variableValues,
} from "@laganda/server-kit/automations";
import {
  type AppletManifest,
  AppletManifestSchema,
  AUTOMATION_CONFIRM_ABOVE,
  AUTOMATION_FAILURES_TO_PAUSE,
  type AutomationCondition,
  type AutomationStep,
  automationTrigger,
  localDate,
  zonedTime,
} from "@laganda/shared";

import type { AnnouncementsService } from "../announcements/index.ts";
import type { AuthorizationService } from "../authorization/index.ts";
import type { ChatService } from "../chat/index.ts";
import type { EntitlementsService } from "../entitlements/index.ts";
import type { GrantsService } from "../grants/index.ts";
import type { MeetingsService } from "../meetings/index.ts";
import * as repo from "./automations.repository.ts";
import {
  clubHolds,
  type GroupScope,
  groupScopeOf,
  mayInstall,
  occurrenceVars,
  Resolver,
  withinGroup,
} from "./automations.steps.ts";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Runs taken per pass; the next pass (a minute later, or the next wake) takes the rest. */
const RUNS_PER_PASS = 200;

export interface RunnerDeps {
  authorization: AuthorizationService;
  entitlements: Pick<EntitlementsService, "has">;
  announcements: AnnouncementsService;
  chat: ChatService;
  meetings: MeetingsService;
  /** A grant's name for `grant.deadline` (P3.10). */
  grants?: Pick<GrantsService, "schemeNames" | "deadlinesIn">;
  now?: () => Date;
}

type Facts = Awaited<ReturnType<typeof repo.personFacts>>;

const addDays = (date: string, days: number) =>
  new Date(new Date(`${date}T12:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

/** When a `wait` step ends: after its days and hours, then at its local time. */
export function waitUntil(
  step: Extract<AutomationStep, { action: "wait" }>,
  now: Date,
  timeZone: string,
): Date {
  const base = new Date(now.getTime() + (step.days ?? 0) * DAY_MS + (step.hours ?? 0) * HOUR_MS);
  if (!step.at) return base;
  let day = localDate(base, timeZone);
  let at = zonedTime(day, step.at, timeZone) ?? base;
  if (at < base) {
    day = addDays(day, 1);
    at = zonedTime(day, step.at, timeZone) ?? base;
  }
  return at;
}

export function conditionsMet(
  conditions: readonly AutomationCondition[],
  resolver: Resolver,
  facts: Facts,
): boolean {
  if (conditions.length === 0) return true;
  if (!facts) return false;
  return conditions.every((c) => {
    switch (c.kind) {
      case "in_group":
        return facts.groupIds.includes(resolver.value(c.group) ?? "");
      case "not_in_group":
        return !facts.groupIds.includes(resolver.value(c.group) ?? "");
      case "has_role":
        return facts.roleIds.includes(resolver.value(c.role) ?? "");
      case "age":
        return (
          facts.age !== null &&
          (c.min === undefined || facts.age >= c.min) &&
          (c.max === undefined || facts.age <= c.max)
        );
    }
  });
}

export class AutomationsRunner {
  private readonly db: Database;
  private readonly d: RunnerDeps;

  constructor(db: Database, deps: RunnerDeps) {
    this.db = db;
    this.d = deps;
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  /** One pass: the runs due now, each on its own. Returns how many were taken. */
  async runDue(): Promise<number> {
    const due = await this.db.withSystem("automations:run", {}, (tx) =>
      repo.dueRuns(tx, this.now(), RUNS_PER_PASS),
    );
    for (const run of due) await this.runOne(run.clubId, run.id);
    return due.length;
  }

  async runOne(clubId: string, runId: string): Promise<void> {
    const now = this.now();
    const loaded = await this.db.withSystem("automations:run", { clubId }, async (tx) => {
      const run = await repo.findRun(tx, runId);
      if (!run || run.status !== "scheduled" || (run.nextStepAt && run.nextStepAt > now))
        return null;
      const installation = await repo.findInstallation(tx, clubId, run.installationId);
      const club = await repo.clubFacts(tx, clubId);
      return installation && club ? { run, installation, club } : null;
    });
    if (!loaded) return;
    const { run, installation, club } = loaded;
    if (!installation.enabled) {
      await this.skip(clubId, run.id, installation.pausedReason ?? "declined");
      return;
    }
    const manifest = AppletManifestSchema.safeParse(installation.manifest).data;
    if (!manifest) {
      await this.fail(clubId, run.id, installation.id);
      return;
    }
    if (!(await this.d.entitlements.has(clubId, "automations"))) {
      await this.pause(clubId, installation.id, run.id, "not_entitled");
      return;
    }
    const requestId = `automation:${run.id}`;
    const authz = await this.d.authorization.forPerson(installation.runAsPersonId, requestId);
    const holds = clubHolds(authz.actor, clubId);
    let group: GroupScope | null = null;
    if (installation.group) {
      const [ref] = await this.d.authorization.groupRefs(authz, clubId, [installation.group.id]);
      group = groupScopeOf(authz.actor, installation.group.id, ref ?? null);
    }
    if (!mayInstall(manifest, holds, group)) {
      await this.pause(clubId, installation.id, run.id, "permission_lapsed");
      return;
    }
    const grant =
      typeof run.context.scheme === "string" && typeof run.context.pluginId === "string"
        ? ((await this.d.grants?.schemeNames(
            "automations:run",
            clubId,
            run.context.pluginId,
            run.context.scheme,
          )) ?? null)
        : null;
    const context: TenantContext = {
      actorKind: "person",
      personId: installation.runAsPersonId,
      requestId,
      clubId,
      causedBy: requestId,
    };
    try {
      const posts = await this.db.withTenant(context, (tx) =>
        this.execute(tx, context, { run, installation, club, manifest, now, grant }),
      );
      for (const post of posts) await this.d.chat.announce(clubId, post.chatId, post.messageId);
    } catch {
      // Expected refusals (a full email quota, an archived group) and errors
      // alike count as a failure; the run's transaction wrote nothing, and
      // the other runs of the pass go on. The run log shows `error`.
      await this.fail(clubId, run.id, installation.id);
    }
  }

  private async execute(
    tx: Tx,
    context: TenantContext,
    input: {
      run: repo.RunRow;
      installation: repo.InstallationRow;
      club: repo.ClubFacts;
      manifest: AppletManifest;
      now: Date;
      grant: LocalizedText | null;
    },
  ): Promise<{ chatId: string; messageId: string }[]> {
    const { run, installation, club, manifest, now } = input;
    const clubId = context.clubId;
    const resolver = new Resolver(manifest, installation.parameters, club.locale);
    const today = localDate(now, club.timeZone);
    const facts = run.subjectPersonId
      ? await repo.personFacts(tx, { clubId, personId: run.subjectPersonId, today })
      : null;
    // A group's automation: nothing outside the group, also when the group
    // moved, or the person left it, while the run waited.
    const scope = installation.group?.id ?? null;
    if (scope) {
      const inside =
        (await withinGroup(tx, clubId, scope, resolver)) &&
        (typeof run.context.groupId !== "string" ||
          (await repo.groupsWithin(tx, clubId, scope, [run.context.groupId])).size === 1) &&
        (!run.subjectPersonId ||
          (await repo.reachedByGroup(tx, clubId, scope, run.subjectPersonId)));
      if (!inside) {
        await repo.updateRun(tx, run.id, {
          status: "skipped",
          reasonCode: "filter_not_met",
          nextStepAt: null,
        });
        return [];
      }
    }
    if (run.step === 0 && !conditionsMet(manifest.conditions, resolver, facts)) {
      await repo.updateRun(tx, run.id, { status: "skipped", reasonCode: "condition_not_met" });
      return [];
    }
    if (run.step === 0 && !run.confirmedBy) {
      const reach = await this.reach(tx, clubId, run, resolver);
      if (reach > AUTOMATION_CONFIRM_ABOVE) {
        await repo.updateRun(tx, run.id, {
          status: "waiting_confirmation",
          recipients: reach,
          nextStepAt: null,
        });
        return [];
      }
    }
    const vars = await occurrenceVars(tx, {
      clubId,
      club,
      resolver,
      subjectType: run.subjectType,
      subjectId: run.subjectId,
      context: run.context,
      grant: input.grant,
    });
    // About someone's background check: a group's leaders are told that a
    // check is missing, not whose (club.background_checks.read, P2.8).
    const aboutPersonId =
      scope && automationTrigger(manifest.trigger.key)?.category === "safety"
        ? null
        : run.subjectPersonId;
    const messageIds: string[] = [];
    const posts: { chatId: string; messageId: string }[] = [];
    let reason: string | null = null;
    let recipients = run.recipients ?? 0;
    const subject = run.subjectPersonId;
    const finish = async (
      status: "done" | "scheduled",
      next: { step: number; at: Date | null },
    ) => {
      if (messageIds.length > 0) {
        await outbox.publish(tx, "automation.messages.created", { clubId, messageIds });
      }
      await repo.updateRun(tx, run.id, {
        status,
        reasonCode: reason,
        step: next.step,
        recipients,
        nextStepAt: next.at,
      });
      await audit.record(tx, {
        action: "automation.run",
        resourceType: "automation_installation",
        resourceId: installation.id,
      });
      if (status === "done") await repo.ranInstallation(tx, installation.id);
    };

    for (let index = run.step; index < manifest.steps.length; index++) {
      const step = manifest.steps[index]!;
      if (!resolver.on(step)) continue;
      switch (step.action) {
        case "wait": {
          await finish("scheduled", { step: index + 1, at: waitUntil(step, now, club.timeZone) });
          return posts;
        }
        case "message": {
          const title = resolver.text(step.title);
          const body = resolver.text(step.body);
          if (!subject || !title || !body) {
            reason = "no_recipients";
            break;
          }
          const documentIds = await this.existing(tx, resolver.value(step.documents) ?? []);
          messageIds.push(
            await repo.insertMessage(tx, {
              clubId,
              runId: run.id,
              step: index,
              kind: "subject",
              welcome: step.welcome ?? false,
              title,
              body,
              values: messageValues(title, vars, club.timeZone),
              documentIds,
              roleId: null,
              groupId: null,
              aboutPersonId: subject,
            }),
          );
          recipients += await repo.subjectRecipients(tx, subject);
          break;
        }
        case "notify": {
          const title = resolver.text(step.title);
          const body = resolver.text(step.body);
          const roleId = "role" in step.to ? (resolver.value(step.to.role) ?? null) : null;
          const groupId =
            "groupOwners" in step.to ? resolver.group(step.to.groupOwners, run.context) : null;
          const holders = roleId
            ? await repo.roleHolders(tx, clubId, roleId)
            : groupId
              ? await repo.groupOwners(tx, groupId)
              : [];
          if (!title || !body || holders.length === 0) {
            reason = "no_recipients";
            break;
          }
          messageIds.push(
            await repo.insertMessage(tx, {
              clubId,
              runId: run.id,
              step: index,
              kind: "notice",
              welcome: false,
              title,
              body,
              values: messageValues(title, vars, club.timeZone),
              documentIds: [],
              roleId,
              groupId: roleId ? null : groupId,
              aboutPersonId,
            }),
          );
          recipients += holders.length;
          break;
        }
        case "announcement": {
          const groupId =
            step.audience === "club" ? null : resolver.group(step.audience.group, run.context);
          if (
            step.audience !== "club" &&
            !groupId &&
            !resolver.clubWhenEmpty(step.audience.group)
          ) {
            reason = "no_recipients";
            break;
          }
          const title = this.clubText(resolver.text(step.title), vars, club);
          const body = this.clubText(resolver.text(step.body), vars, club);
          if (!title || !body) break;
          const send = resolver.value(step.send) ?? false;
          await this.d.announcements.createInTx(
            tx,
            context,
            { groupId },
            {
              title,
              body,
              channels: ["board", "push"],
              important: false,
              send,
            },
          );
          if (send) recipients += await repo.audienceSize(tx, clubId, groupId);
          break;
        }
        case "chat_post": {
          // A greeting would show who joined: never for a protected person (ADR 0022).
          if (facts?.protected) {
            reason = "skipped_protected";
            break;
          }
          const groupId = resolver.group(step.group, run.context);
          const body = this.clubText(resolver.text(step.body), vars, club);
          if (!groupId || !body) {
            reason = "no_recipients";
            break;
          }
          const posted = await this.d.chat.postAsClubInTx(tx, context, {
            groupId,
            body,
            childSubject: facts !== null && facts.age !== null && facts.age < 18,
          });
          if ("skipped" in posted) reason = posted.skipped;
          else posts.push(posted);
          break;
        }
        case "task": {
          const roleId = resolver.value(step.to.role);
          const holders = roleId ? await repo.roleHolders(tx, clubId, roleId) : [];
          const title = this.clubText(resolver.text(step.title), vars, club);
          if (!title || holders.length === 0) {
            reason = "no_recipients";
            break;
          }
          const description = step.description
            ? this.clubText(resolver.text(step.description), vars, club)
            : null;
          await this.d.meetings.createAutomationTaskInTx(tx, context, {
            title: title.slice(0, 200),
            description,
            dueDate: step.dueInDays !== undefined ? addDays(today, step.dueInDays) : null,
            aboutPersonId: subject,
            assignees: holders,
          });
          recipients += holders.length;
          break;
        }
      }
    }
    await finish("done", { step: manifest.steps.length, at: null });
    return posts;
  }

  /** How many people the run's first steps reach (the confirmation rail). */
  private async reach(
    tx: Tx,
    clubId: string,
    run: repo.RunRow,
    resolver: Resolver,
  ): Promise<number> {
    let n = 0;
    for (const step of resolver.manifest.steps) {
      if (step.action === "wait") break;
      if (!resolver.on(step)) continue;
      if (step.action === "message" && run.subjectPersonId) {
        n += await repo.subjectRecipients(tx, run.subjectPersonId);
      } else if (step.action === "notify" || step.action === "task") {
        const roleId = "role" in step.to ? resolver.value(step.to.role) : undefined;
        if (roleId) n += (await repo.roleHolders(tx, clubId, roleId)).length;
        else if ("groupOwners" in step.to) {
          const groupId = resolver.group(step.to.groupOwners, run.context);
          if (groupId) n += (await repo.groupOwners(tx, groupId)).length;
        }
      } else if (step.action === "announcement" && resolver.value(step.send) === true) {
        const groupId =
          step.audience === "club" ? null : resolver.group(step.audience.group, run.context);
        n += await repo.audienceSize(tx, clubId, groupId);
      }
    }
    return n;
  }

  /** A text in the club's language, filled in (announcements, chat posts, tasks: no names). */
  private clubText(
    text: ReturnType<Resolver["text"]>,
    vars: AutomationVars,
    club: repo.ClubFacts,
  ): string | null {
    const locale = localeOf(club.locale) ?? "sv";
    const picked = pickText(text, locale, club.locale);
    if (!picked) return null;
    const out = renderTemplate(
      picked.text,
      picked.locale,
      variableValues(vars, picked.locale, club.timeZone),
    ).trim();
    return out || null;
  }

  private async existing(tx: Tx, ids: readonly string[]): Promise<string[]> {
    return (await repo.documents(tx, ids)).map((d) => d.id);
  }

  private async skip(clubId: string, runId: string, reason: string): Promise<void> {
    await this.db.withSystem("automations:run", { clubId }, (tx) =>
      repo.updateRun(tx, runId, { status: "skipped", reasonCode: reason, nextStepAt: null }),
    );
  }

  /** The installation stops until a manager turns it on again; the managers are told why. */
  private async pause(
    clubId: string,
    installationId: string,
    runId: string | null,
    reason: "permission_lapsed" | "failures" | "not_entitled",
  ): Promise<void> {
    await this.db.withSystem("automations:run", { clubId }, async (tx) => {
      await pauseInstallation(tx, clubId, installationId, reason);
      if (runId) {
        await repo.updateRun(tx, runId, {
          status: "skipped",
          reasonCode: reason,
          nextStepAt: null,
        });
      }
    });
  }

  private async fail(clubId: string, runId: string, installationId: string): Promise<void> {
    await this.db.withSystem("automations:run", { clubId }, async (tx) => {
      await repo.updateRun(tx, runId, { status: "failed", reasonCode: "error", nextStepAt: null });
      const failures = await repo.failedInstallation(tx, installationId);
      if (failures >= AUTOMATION_FAILURES_TO_PAUSE) {
        await pauseInstallation(tx, clubId, installationId, "failures");
      }
    });
  }
}

/** Pauses an installation (in the caller's transaction), audited, the managers told. */
export async function pauseInstallation(
  tx: Tx,
  clubId: string,
  installationId: string,
  reason: "permission_lapsed" | "failures" | "not_entitled" | "blocked",
): Promise<void> {
  await repo.updateInstallation(tx, installationId, { enabled: false, pausedReason: reason });
  await audit.record(tx, {
    action: "automation.paused",
    resourceType: "automation_installation",
    resourceId: installationId,
  });
  await outbox.publish(tx, "automation.paused", { clubId, installationId });
}

/** What a message keeps besides its templates: the values and the titles filled in. */
export function messageValues(
  title: NonNullable<ReturnType<Resolver["text"]>>,
  vars: AutomationVars,
  timeZone: string,
): { vars: AutomationVars; titles: ReturnType<typeof renderTexts> } {
  return { vars, titles: renderTexts(title, (locale) => variableValues(vars, locale, timeZone)) };
}
