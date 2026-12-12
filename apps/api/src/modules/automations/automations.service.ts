// SPDX-License-Identifier: AGPL-3.0-only
// Automations and applets (P3.18, ADR 0066).
// - Applets are JSON manifests, never code: official ones from the
//   repository's applets/ folder (loaded at start), a club's own ones made
//   in the editor and, when offered, reviewed by operators before every
//   club can install them. Versions are never changed once written.
// - An installation pins a version with its parameter values and acts as
//   the person who installed or last changed it, holding
//   club.automations.manage and every permission the applet needs.
// - Preview renders the steps for a chosen person without sending; "Testa"
//   sends the messages to the caller only.
// - The message page shows a message to its recipients only (their notice
//   proves it); a person's name is filled in there, for the reader.
// Controllers pass what the caller may do; the policies decided it.

import { createHash } from "node:crypto";

import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  sql,
  type TenantContext,
  type Tx,
} from "@clubadmin/db";
import { format, localeOf } from "@clubadmin/i18n";
import { pickText, renderTemplate, variableValues } from "@clubadmin/server-kit/automations";
import {
  type AppletManifest,
  AppletManifestSchema,
  type AutomationLocale,
  type AutomationParameterValues,
  type AutomationReason,
  automationTrigger,
  localDate,
  type Permission,
  SEMVER_PATTERN,
  uuidv7,
} from "@clubadmin/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import { manifestProblem } from "./automations.manifest.ts";
import * as repo from "./automations.repository.ts";
import { messageValues, pauseInstallation } from "./automations.runner.ts";
import {
  occurrenceVars,
  parametersInClub,
  parametersProblem,
  requiredPermissions,
  Resolver,
} from "./automations.steps.ts";

export type {
  AppletRow,
  InstallationRow,
  MessageRow,
  RunRow,
  VersionRow,
} from "./automations.repository.ts";

/** Installations per club. */
export const AUTOMATION_INSTALLATIONS_MAX = 50;
/** Keys of the official applets; clubs' own keys may not use it. */
export const OFFICIAL_KEY_PREFIX = "clubadmin.";

/** What the caller holds in the club (from the policies' actor). */
export type Holds = (permission: Permission) => boolean;

export interface PreviewStep {
  index: number;
  action: AppletManifest["steps"][number]["action"];
  enabled: boolean;
  title: string | null;
  body: string | null;
  recipients: number | null;
  skipped: AutomationReason | null;
}

const checksum = (manifest: AppletManifest) =>
  createHash("sha256").update(JSON.stringify(manifest), "utf8").digest("hex");

const semver = (v: string) => v.split(".").map(Number) as [number, number, number];
const newer = (a: string, b: string) => {
  const [x, y] = [semver(a), semver(b)];
  return x[0] !== y[0] ? x[0] > y[0] : x[1] !== y[1] ? x[1] > y[1] : x[2] > y[2];
};

/** The manifest of a stored version (validated when written). */
export function parsedManifest(manifest: unknown): AppletManifest {
  const parsed = AppletManifestSchema.safeParse(manifest);
  if (!parsed.success) throw new DomainError("applet_invalid");
  return parsed.data;
}

function checkManifest(manifest: AppletManifest, holds: Holds): void {
  if (manifestProblem(manifest)) throw new DomainError("applet_invalid");
  if (!SEMVER_PATTERN.test(manifest.version)) throw new DomainError("applet_invalid");
  // Building an applet needs what installing it needs (its trigger and actions).
  if (!requiredPermissions(manifest).every(holds)) throw new DomainError("automation_permission");
}

export class AutomationsService {
  private readonly db: Database;
  private readonly now: () => Date;

  constructor(db: Database, deps: { now?: () => Date } = {}) {
    this.db = db;
    this.now = deps.now ?? (() => new Date());
  }

  // --- The catalogue ---------------------------------------------------------------

  /** Official and approved applets (keyset by ID). */
  catalogue(
    context: ActorContext,
    query: { cursor?: string | undefined; limit: number },
  ): Promise<{ rows: repo.AppletRow[]; nextCursor: string | null }> {
    return this.db.withActor(context, async (tx) => {
      const rows = await repo.listedApplets(tx, {
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return { rows: items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  clubApplets(context: TenantContext): Promise<repo.AppletRow[]> {
    return this.db.withTenant(context, (tx) => repo.clubApplets(tx, context.clubId));
  }

  /** An applet the club may read (listed, or its own) with its versions. */
  applet(
    context: TenantContext | ActorContext,
    id: string,
  ): Promise<{ applet: repo.AppletRow; versions: repo.VersionRow[] }> {
    const run = async (tx: Tx) => {
      const applet = await repo.findApplet(tx, id);
      if (!applet) throw new DomainError("not_found");
      return { applet, versions: await repo.versions(tx, id) };
    };
    return "clubId" in context && typeof context.clubId === "string"
      ? this.db.withTenant(context, run)
      : this.db.withActor(context, run);
  }

  // --- A club's own applets --------------------------------------------------------

  async createApplet(
    context: TenantContext,
    holds: Holds,
    manifest: AppletManifest,
  ): Promise<string> {
    const by = actorPersonId(context);
    checkManifest(manifest, holds);
    if (manifest.key.startsWith(OFFICIAL_KEY_PREFIX)) throw new DomainError("applet_key_taken");
    return this.db.withTenant(context, async (tx) => {
      const taken = await tx.execute<{ n: number }>(sql`
        SELECT app.applet_key_taken(${manifest.key})::int AS n`);
      if (taken.rows[0]?.n) throw new DomainError("applet_key_taken");
      const id = await repo.insertApplet(tx, {
        key: manifest.key,
        publisherClubId: context.clubId,
        status: "private",
        triggerKey: manifest.trigger.key,
        by,
      });
      await repo.insertVersion(tx, {
        appletId: id,
        version: manifest.version,
        manifest,
        checksum: checksum(manifest),
        by,
      });
      await audit.record(tx, { action: "applet.created", resourceType: "applet", resourceId: id });
      return id;
    });
  }

  /** A new version of the club's applet; one offered to the catalogue is reviewed again. */
  newVersion(
    context: TenantContext,
    holds: Holds,
    appletId: string,
    manifest: AppletManifest,
  ): Promise<string> {
    const by = actorPersonId(context);
    checkManifest(manifest, holds);
    return this.db.withTenant(context, async (tx) => {
      const applet = await repo.findApplet(tx, appletId, true);
      if (!applet || applet.publisherClubId !== context.clubId) throw new DomainError("not_found");
      if (applet.status === "blocked") throw new DomainError("applet_blocked");
      if (manifest.key !== applet.key) throw new DomainError("applet_invalid");
      if (!newer(manifest.version, applet.version)) throw new DomainError("applet_version_exists");
      const versionId = await repo.insertVersion(tx, {
        appletId,
        version: manifest.version,
        manifest,
        checksum: checksum(manifest),
        by,
      });
      await repo.updateApplet(tx, appletId, {
        triggerKey: manifest.trigger.key,
        ...(applet.status === "approved" ? { status: "submitted" as const } : {}),
        ...(applet.status === "rejected" ? { status: "private" as const } : {}),
      });
      await audit.record(tx, {
        action: "applet.version_created",
        resourceType: "applet",
        resourceId: appletId,
      });
      if (applet.status === "approved" || applet.status === "submitted") {
        await outbox.publish(tx, "applet.submitted", { appletId, versionId });
      }
      return versionId;
    });
  }

  /** Offers the club's applet to the catalogue: a review case for operators. */
  submit(context: TenantContext, appletId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const applet = await repo.findApplet(tx, appletId, true);
      if (!applet || applet.publisherClubId !== context.clubId) throw new DomainError("not_found");
      if (!["private", "rejected", "withdrawn"].includes(applet.status))
        throw new DomainError("applet_state");
      await repo.updateApplet(tx, appletId, { status: "submitted", reviewNote: null });
      await audit.record(tx, {
        action: "applet.submitted",
        resourceType: "applet",
        resourceId: appletId,
      });
      await outbox.publish(tx, "applet.submitted", { appletId, versionId: applet.versionId });
    });
  }

  /** Takes the applet out of the catalogue (installations keep working). */
  withdraw(context: TenantContext, appletId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const applet = await repo.findApplet(tx, appletId, true);
      if (!applet || applet.publisherClubId !== context.clubId) throw new DomainError("not_found");
      if (!["submitted", "approved"].includes(applet.status)) throw new DomainError("applet_state");
      await repo.updateApplet(tx, appletId, { status: "withdrawn" });
      await audit.record(tx, {
        action: "applet.withdrawn",
        resourceType: "applet",
        resourceId: appletId,
      });
    });
  }

  // --- Reviews (operators) -------------------------------------------------------------

  reviewQueue(operator: ActorContext): Promise<repo.AppletRow[]> {
    return this.db.withActor(operator, (tx) => repo.submittedApplets(tx));
  }

  /**
   * An operator's decision: approve (listed for every club, the publisher
   * named), reject or ask for changes (with a note), block (every
   * installation paused) or unblock. Operators see manifests and texts,
   * never a club's data.
   */
  async review(
    operator: ActorContext,
    appletId: string,
    input: {
      decision: "approve" | "reject" | "request_changes" | "block" | "unblock";
      note?: string | undefined;
    },
  ): Promise<void> {
    const by = actorPersonId(operator);
    // Before the operator's transaction (one at a time per request).
    const publisherName = input.decision === "approve" ? await this.publisherName(appletId) : null;
    const blocked = await this.db.withActor(operator, async (tx) => {
      const applet = await repo.findApplet(tx, appletId, true);
      if (!applet) throw new DomainError("not_found");
      const note = input.note ?? null;
      switch (input.decision) {
        case "approve":
        case "reject":
        case "request_changes": {
          if (applet.status !== "submitted") throw new DomainError("applet_state");
          await repo.reviewVersion(tx, { versionId: applet.versionId, by, note });
          if (input.decision === "approve") {
            await repo.updateApplet(tx, appletId, {
              status: "approved",
              reviewNote: note,
              publisherName,
              listed: true,
            });
          } else {
            await repo.updateApplet(tx, appletId, {
              status: input.decision === "reject" ? "rejected" : "private",
              reviewNote: note,
            });
          }
          await audit.record(tx, {
            action: "applet.reviewed",
            resourceType: "applet",
            resourceId: appletId,
          });
          if (applet.publisherClubId) {
            await outbox.publish(tx, "applet.reviewed", {
              appletId,
              versionId: applet.versionId,
              clubId: applet.publisherClubId,
            });
          }
          return false;
        }
        case "block": {
          if (applet.status === "blocked") throw new DomainError("applet_state");
          await repo.updateApplet(tx, appletId, {
            status: "blocked",
            reviewNote: note,
            listed: true,
          });
          await audit.record(tx, {
            action: "applet.blocked",
            resourceType: "applet",
            resourceId: appletId,
          });
          return true;
        }
        case "unblock": {
          if (applet.status !== "blocked") throw new DomainError("applet_state");
          await repo.updateApplet(tx, appletId, { status: "approved", reviewNote: note });
          await audit.record(tx, {
            action: "applet.unblocked",
            resourceType: "applet",
            resourceId: appletId,
          });
          return false;
        }
      }
    });
    if (blocked) await this.pauseEverywhere(appletId);
  }

  /** The publishing club's name, listed with the applet (operators cannot read clubs). */
  private publisherName(appletId: string): Promise<string | null> {
    return this.db.withSystem("automations:review", {}, async (tx) => {
      const applet = await repo.findApplet(tx, appletId, true);
      return applet?.publisherClubId ? repo.clubName(tx, applet.publisherClubId) : null;
    });
  }

  /** A blocked applet's installations are paused in every club, each club told. */
  private async pauseEverywhere(appletId: string): Promise<void> {
    const found = await this.db.withSystem("automations:block", {}, (tx) =>
      repo.installationsOfApplet(tx, appletId),
    );
    for (const installation of found) {
      await this.db.withSystem("automations:block", { clubId: installation.clubId }, (tx) =>
        pauseInstallation(tx, installation.clubId, installation.id, "blocked"),
      );
    }
  }

  // --- Installations ---------------------------------------------------------------

  installations(context: TenantContext): Promise<repo.InstallationRow[]> {
    return this.db.withTenant(context, (tx) => repo.installations(tx, context.clubId));
  }

  installation(context: TenantContext, id: string): Promise<repo.InstallationRow> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findInstallation(tx, context.clubId, id);
      if (!row) throw new DomainError("not_found");
      return row;
    });
  }

  install(
    context: TenantContext,
    holds: Holds,
    input: {
      appletVersionId: string;
      name?: string | undefined;
      parameters: AutomationParameterValues;
      enabled: boolean;
    },
  ): Promise<string> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const version = await repo.findVersion(tx, input.appletVersionId);
      const applet = version ? await repo.findApplet(tx, version.appletId) : null;
      if (!version || !applet) throw new DomainError("not_found");
      if (applet.status === "blocked") throw new DomainError("applet_blocked");
      const manifest = parsedManifest(version.manifest);
      await this.checkInstallable(tx, context.clubId, holds, manifest, input.parameters);
      if ((await repo.countInstallations(tx, context.clubId)) >= AUTOMATION_INSTALLATIONS_MAX)
        throw new DomainError("automation_limit");
      const locale = localeOf((await repo.clubFacts(tx, context.clubId))?.locale ?? null) ?? "sv";
      const id = await repo.insertInstallation(tx, {
        clubId: context.clubId,
        versionId: version.id,
        triggerKey: manifest.trigger.key,
        name: (
          input.name ??
          manifest.name[locale] ??
          manifest.name.sv ??
          manifest.name.en ??
          manifest.key
        ).slice(0, 80),
        parameters: input.parameters,
        enabled: input.enabled,
        runAs: by,
      });
      await audit.record(tx, {
        action: "automation.installed",
        resourceType: "automation_installation",
        resourceId: id,
      });
      return id;
    });
  }

  /**
   * Changes an installation: name, parameters, on/off, another version of
   * the same applet. It then acts as the caller (decision 6).
   */
  update(
    context: TenantContext,
    holds: Holds,
    id: string,
    input: {
      name?: string | undefined;
      parameters?: AutomationParameterValues | undefined;
      enabled?: boolean | undefined;
      appletVersionId?: string | undefined;
    },
  ): Promise<void> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findInstallation(tx, context.clubId, id, true);
      if (!row) throw new DomainError("not_found");
      let manifest = parsedManifest(row.manifest);
      let versionId: string | undefined;
      if (input.appletVersionId && input.appletVersionId !== row.versionId) {
        const version = await repo.findVersion(tx, input.appletVersionId);
        if (!version) throw new DomainError("not_found");
        if (version.appletId !== row.appletId) throw new DomainError("automation_version_mismatch");
        manifest = parsedManifest(version.manifest);
        versionId = version.id;
      }
      if (input.enabled === true && row.appletStatus === "blocked")
        throw new DomainError("applet_blocked");
      const parameters = input.parameters ?? row.parameters;
      await this.checkInstallable(tx, context.clubId, holds, manifest, parameters);
      await repo.updateInstallation(tx, id, {
        ...(versionId ? { versionId, triggerKey: manifest.trigger.key } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.parameters !== undefined ? { parameters: input.parameters } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        // Turned on again: the reason it was paused and its failures are gone.
        ...(input.enabled === true ? { pausedReason: null, failures: 0 } : {}),
        runAs: by,
      });
      const changed = Object.entries(input)
        .filter(([, v]) => v !== undefined)
        .map(([k]) => k);
      await audit.record(tx, {
        action: "automation.updated",
        resourceType: "automation_installation",
        resourceId: id,
        changedFields: changed,
      });
    });
  }

  remove(context: TenantContext, id: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findInstallation(tx, context.clubId, id, true);
      if (!row) throw new DomainError("not_found");
      await repo.deleteInstallation(tx, id);
      await audit.record(tx, {
        action: "automation.removed",
        resourceType: "automation_installation",
        resourceId: id,
      });
    });
  }

  private async checkInstallable(
    tx: Tx,
    clubId: string,
    holds: Holds,
    manifest: AppletManifest,
    parameters: AutomationParameterValues,
  ): Promise<void> {
    if (manifestProblem(manifest)) throw new DomainError("applet_invalid");
    if (!requiredPermissions(manifest).every(holds)) throw new DomainError("automation_permission");
    if (parametersProblem(manifest, parameters)) throw new DomainError("invalid_input");
    if (!(await parametersInClub(tx, clubId, manifest, parameters)))
      throw new DomainError("invalid_input");
  }

  // --- Runs ------------------------------------------------------------------------

  runs(
    context: TenantContext,
    id: string,
    query: { cursor?: string | undefined; limit: number },
  ): Promise<{ rows: repo.RunRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findInstallation(tx, context.clubId, id);
      if (!row) throw new DomainError("not_found");
      const rows = await repo.runs(tx, {
        installationId: id,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return { rows: items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  /** A manager lets a large run go ahead (the confirmation rail). */
  confirm(context: TenantContext, id: string, runId: string): Promise<void> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const run = await repo.findRun(tx, runId, true);
      if (!run || run.installationId !== id) throw new DomainError("not_found");
      if (run.status !== "waiting_confirmation") throw new DomainError("automation_run_state");
      await repo.updateRun(tx, runId, {
        status: "scheduled",
        nextStepAt: this.now(),
        confirmedBy: by,
      });
      await audit.record(tx, {
        action: "automation.run_confirmed",
        resourceType: "automation_installation",
        resourceId: id,
      });
      await tx.execute(sql`
        SELECT graphile_worker.add_job('automations:run', '{}'::json, job_key := 'automations:run',
          job_key_mode := 'preserve_run_at', max_attempts := 5)`);
    });
  }

  // --- Preview and test ------------------------------------------------------------

  /**
   * The steps as a chosen person would get them (their given name, already
   * shown to the caller through the presenter), without sending. Dates and
   * amounts are examples.
   */
  preview(
    context: TenantContext,
    id: string,
    input: {
      personId: string | null;
      /** The person variables, from PersonPresenter (presenters/person-variables.presenter.ts). */
      personValues: Record<string, string>;
      locale?: AutomationLocale | undefined;
      parameters?: AutomationParameterValues | undefined;
    },
  ): Promise<PreviewStep[]> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findInstallation(tx, context.clubId, id);
      const club = await repo.clubFacts(tx, context.clubId);
      if (!row || !club) throw new DomainError("not_found");
      const manifest = parsedManifest(row.manifest);
      const parameters = input.parameters ?? row.parameters;
      if (parametersProblem(manifest, parameters)) throw new DomainError("invalid_input");
      const resolver = new Resolver(manifest, parameters, club.locale);
      const locale = input.locale ?? localeOf(club.locale) ?? "sv";
      const today = localDate(this.now(), club.timeZone);
      const sampleGroup = resolver.value(manifest.trigger.group);
      const vars = await occurrenceVars(tx, {
        clubId: context.clubId,
        club,
        resolver,
        subjectType: automationTrigger(manifest.trigger.key)?.subject ?? "club",
        subjectId: null,
        context: {
          date: today,
          amountMinor: 50000,
          currency: locale === "nb" ? "NOK" : "SEK",
          ...(typeof sampleGroup === "string" ? { groupId: sampleGroup } : {}),
          ...(typeof manifest.trigger.role === "string" ? { roleId: manifest.trigger.role } : {}),
        },
      });
      // A watched item's texts are examples (P3.19).
      const sample = (l: AutomationLocale) =>
        manifest.trigger.key === "watch.item"
          ? {
              itemTitle: format(l, "automations.examples.item_title"),
              itemSummary: format(l, "automations.examples.item_summary"),
              itemLink: format(l, "automations.examples.item_link"),
              source: format(l, "automations.examples.source_name"),
            }
          : {};
      const values = (l: AutomationLocale, person: boolean) => ({
        ...variableValues({ ...vars, ...sample(l) }, l, club.timeZone),
        ...(person ? input.personValues : {}),
      });
      const render = (text: ReturnType<Resolver["text"]>, person: boolean) => {
        const picked = pickText(text, locale, club.locale);
        return picked
          ? renderTemplate(picked.text, picked.locale, values(picked.locale, person))
          : null;
      };
      const out: PreviewStep[] = [];
      for (const [index, step] of manifest.steps.entries()) {
        const base = { index, action: step.action, enabled: resolver.on(step) };
        switch (step.action) {
          case "message":
            out.push({
              ...base,
              title: render(resolver.text(step.title), false),
              body: render(resolver.text(step.body), true),
              recipients: input.personId ? await repo.subjectRecipients(tx, input.personId) : 1,
              skipped: null,
            });
            break;
          case "notify": {
            const roleId = "role" in step.to ? resolver.value(step.to.role) : undefined;
            const groupId =
              "groupOwners" in step.to
                ? resolver.group(
                    step.to.groupOwners,
                    typeof sampleGroup === "string" ? { groupId: sampleGroup } : {},
                  )
                : null;
            const holders = roleId
              ? await repo.roleHolders(tx, context.clubId, roleId)
              : groupId
                ? await repo.groupOwners(tx, groupId)
                : [];
            out.push({
              ...base,
              title: render(resolver.text(step.title), false),
              body: render(resolver.text(step.body), false),
              recipients: holders.length,
              skipped: holders.length === 0 ? "no_recipients" : null,
            });
            break;
          }
          case "announcement":
            out.push({
              ...base,
              title: render(resolver.text(step.title), false),
              body: render(resolver.text(step.body), false),
              recipients: null,
              skipped: null,
            });
            break;
          case "chat_post":
            out.push({
              ...base,
              title: null,
              body: render(resolver.text(step.body), false),
              recipients: null,
              skipped: null,
            });
            break;
          case "task": {
            const roleId = resolver.value(step.to.role);
            const holders = roleId ? await repo.roleHolders(tx, context.clubId, roleId) : [];
            out.push({
              ...base,
              title: render(resolver.text(step.title), false),
              body: step.description ? render(resolver.text(step.description), false) : null,
              recipients: holders.length,
              skipped: holders.length === 0 ? "no_recipients" : null,
            });
            break;
          }
          case "wait":
            out.push({ ...base, title: null, body: null, recipients: null, skipped: null });
            break;
        }
      }
      return out;
    });
  }

  /**
   * "Testa": the installation's messages and notices go to the caller only
   * (as messages about themselves), now; announcements, chat posts and
   * tasks are not made. Returns how many were sent.
   */
  test(context: TenantContext, id: string): Promise<number> {
    const by = actorPersonId(context);
    return this.db.withTenant({ ...context, causedBy: null }, async (tx) => {
      const row = await repo.findInstallation(tx, context.clubId, id);
      const club = await repo.clubFacts(tx, context.clubId);
      if (!row || !club) throw new DomainError("not_found");
      const manifest = parsedManifest(row.manifest);
      const resolver = new Resolver(manifest, row.parameters, club.locale);
      const runId = await repo.insertDoneRun(tx, {
        clubId: context.clubId,
        installationId: id,
        key: `test:${uuidv7()}`,
        personId: by,
      });
      const sampleGroup = resolver.value(manifest.trigger.group);
      const vars = await occurrenceVars(tx, {
        clubId: context.clubId,
        club,
        resolver,
        subjectType: "person",
        subjectId: by,
        context: {
          date: localDate(this.now(), club.timeZone),
          ...(typeof sampleGroup === "string" ? { groupId: sampleGroup } : {}),
        },
      });
      const messageIds: string[] = [];
      for (const [index, step] of manifest.steps.entries()) {
        if (step.action !== "message" && step.action !== "notify") continue;
        if (!resolver.on(step)) continue;
        const title = resolver.text(step.title);
        const body = resolver.text(step.body);
        if (!title || !body) continue;
        // The letter's documents as the member would get them (those still in the archive).
        const chosen = step.action === "message" ? (resolver.value(step.documents) ?? []) : [];
        const documentIds = Array.isArray(chosen)
          ? (
              await repo.documents(
                tx,
                chosen.filter((d) => typeof d === "string"),
              )
            ).map((d) => d.id)
          : [];
        messageIds.push(
          await repo.insertMessage(tx, {
            clubId: context.clubId,
            runId,
            step: index,
            kind: "subject",
            welcome: false,
            title,
            body,
            values: messageValues(title, vars, club.timeZone),
            documentIds,
            roleId: null,
            groupId: null,
            aboutPersonId: by,
          }),
        );
      }
      if (messageIds.length > 0) {
        await outbox.publish(tx, "automation.messages.created", {
          clubId: context.clubId,
          messageIds,
        });
      }
      await audit.record(tx, {
        action: "automation.tested",
        resourceType: "automation_installation",
        resourceId: id,
      });
      return messageIds.length;
    });
  }

  // --- The message page ------------------------------------------------------------

  /** A message the caller was sent (their notice proves it). */
  message(
    context: TenantContext,
    id: string,
  ): Promise<repo.MessageRow & { documents: { id: string; name: string }[] }> {
    const reader = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findReadableMessage(tx, { id, reader });
      if (!row) throw new DomainError("not_found");
      return { ...row, documents: await repo.documents(tx, row.documentIds) };
    });
  }
}
