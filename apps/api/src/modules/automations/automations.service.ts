// SPDX-License-Identifier: AGPL-3.0-only
// Automations and applets (P3.18, ADR 0066).
// - Applets are JSON manifests, never code: official ones from the
//   repository's applets/ folder (loaded at start), a club's own ones made
//   in the editor and, when offered, reviewed by operators before every
//   club can install them. Versions are never changed once written.
// - An installation pins a version with its parameter values and acts as
//   the person who installed or last changed it, holding
//   club.automations.manage and every permission the applet needs. One for
//   a group (P3.10) needs the group's permissions instead and stays within
//   the group; whoever manages the club's automations sees and pauses it.
// - A manifest from a file (P3.10) is untrusted: it becomes the club's own
//   applet, which nobody can install or offer before someone holding what
//   it needs has read and approved it.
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
  operatorActions,
  outbox,
  sql,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import { format, localeOf } from "@laganda/i18n";
import { pickText, renderTemplate, variableValues } from "@laganda/server-kit/automations";
import {
  APPLET_FILE_BYTES,
  type AppletManifest,
  AppletManifestSchema,
  AUTOMATION_GROUP_INSTALLATIONS_MAX,
  AUTOMATION_INSTALLATIONS_MAX,
  type AutomationLocale,
  type AutomationParameterValues,
  type AutomationReason,
  automationTrigger,
  clubAppletPrefix,
  localDate,
  SEMVER_PATTERN,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import { manifestProblem } from "./automations.manifest.ts";
import * as repo from "./automations.repository.ts";
import { messageValues, pauseInstallation } from "./automations.runner.ts";
import {
  type GroupScope,
  groupValues,
  type Holds,
  mayInstall,
  occurrenceVars,
  offeredToGroups,
  parametersInClub,
  parametersProblem,
  requiredPermissions,
  Resolver,
  withinGroup,
} from "./automations.steps.ts";

export type {
  AppletRow,
  InstallationRow,
  MessageRow,
  RunRow,
  VersionRow,
} from "./automations.repository.ts";
export type { GroupScope, Holds } from "./automations.steps.ts";

/** Keys of the official applets; clubs' own keys may not use it. */
export const OFFICIAL_KEY_PREFIX = "laganda.";

/** Where an installation is looked for: the club (every one), or one group's own. */
export interface InstallationPlace {
  groupId?: string | undefined;
}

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

/** A grant's name in a preview or a test (its plugin names the real one). */
const exampleGrant = () => ({
  sv: format("sv", "automations.examples.grant_name"),
  en: format("en", "automations.examples.grant_name"),
  nb: format("nb", "automations.examples.grant_name"),
});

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

  /**
   * An applet from a file (P3.10, ADR 0066): checked like one made in the
   * editor, but the importer needs nothing of what it does, since nobody
   * can install it before `approveImport`. Its key becomes the club's own
   * (never an official one or another club's), numbered when taken.
   */
  async importApplet(context: TenantContext, manifest: AppletManifest): Promise<string> {
    const by = actorPersonId(context);
    if (Buffer.byteLength(JSON.stringify(manifest), "utf8") > APPLET_FILE_BYTES)
      throw new DomainError("applet_invalid");
    if (manifestProblem(manifest)) throw new DomainError("applet_invalid");
    return this.db.withTenant(context, async (tx) => {
      if (!(await parametersInClub(tx, context.clubId, manifest, {})))
        throw new DomainError("applet_foreign_ids");
      const key = await this.freeKey(tx, context.clubId, manifest.key);
      const own = { ...manifest, key };
      const id = await repo.insertApplet(tx, {
        key,
        publisherClubId: context.clubId,
        status: "private",
        triggerKey: own.trigger.key,
        by,
        imported: true,
      });
      await repo.insertVersion(tx, {
        appletId: id,
        version: own.version,
        manifest: own,
        checksum: checksum(own),
        by,
      });
      await audit.record(tx, { action: "applet.imported", resourceType: "applet", resourceId: id });
      return id;
    });
  }

  private async freeKey(tx: Tx, clubId: string, imported: string): Promise<string> {
    const name = imported.split(".").at(-1)!.slice(0, 30).replace(/-+$/, "");
    for (let n = 1; n <= 50; n++) {
      const key = `${clubAppletPrefix(clubId)}.${name}${n > 1 ? `-${n}` : ""}`;
      const { rows } = await tx.execute<{ taken: boolean }>(sql`
        SELECT app.applet_key_taken(${key}) AS taken`);
      if (!rows[0]?.taken) return key;
    }
    throw new DomainError("applet_key_taken");
  }

  /**
   * Someone who holds everything an imported applet needs has read it (the
   * version they saw): from now on it is one of the club's own.
   */
  approveImport(
    context: TenantContext,
    holds: Holds,
    appletId: string,
    versionId: string,
  ): Promise<void> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const applet = await repo.findApplet(tx, appletId, true);
      if (!applet || applet.publisherClubId !== context.clubId) throw new DomainError("not_found");
      if (!applet.needsReview || applet.versionId !== versionId)
        throw new DomainError("applet_state");
      checkManifest(parsedManifest(applet.manifest), holds);
      await repo.approveImport(tx, appletId, by);
      await audit.record(tx, {
        action: "applet.import_reviewed",
        resourceType: "applet",
        resourceId: appletId,
      });
    });
  }

  /** A version's manifest as a file: a listed applet's, or the club's own. */
  manifestFile(
    context: TenantContext,
    appletId: string,
    versionId: string,
  ): Promise<AppletManifest> {
    return this.db.withTenant(context, async (tx) => {
      const version = await repo.findVersion(tx, versionId);
      if (version?.appletId !== appletId) throw new DomainError("not_found");
      return parsedManifest(version.manifest);
    });
  }

  /**
   * The applets someone may install for a group (P3.10): listed ones and the
   * club's own whose trigger and steps can stay within it, and whose
   * permissions they have there.
   */
  groupApplets(context: TenantContext, holds: Holds, group: GroupScope): Promise<repo.AppletRow[]> {
    return this.db.withTenant(context, async (tx) => {
      const listed = await repo.listedApplets(tx, { cursor: null, limit: 200 });
      const own = await repo.clubApplets(tx, context.clubId);
      const rows = new Map([...listed, ...own].map((a) => [a.id, a]));
      return [...rows.values()].filter((a) => {
        if (a.needsReview || a.status === "blocked") return false;
        const manifest = parsedManifest(a.manifest);
        return offeredToGroups(manifest) && mayInstall(manifest, holds, group);
      });
    });
  }

  /** Offers the club's applet to the catalogue: a review case for operators. */
  submit(context: TenantContext, appletId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const applet = await repo.findApplet(tx, appletId, true);
      if (!applet || applet.publisherClubId !== context.clubId) throw new DomainError("not_found");
      if (!["private", "rejected", "withdrawn"].includes(applet.status))
        throw new DomainError("applet_state");
      if (applet.needsReview) throw new DomainError("applet_unreviewed");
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

  /** The operators' overview of the catalogue (P3.26): manifests, never a club's data. */
  catalogueForOperatorsInTx(
    tx: Tx,
    page: { cursor: string | null; limit: number },
  ): Promise<repo.AppletRow[]> {
    return repo.catalogueApplets(tx, page);
  }

  submittedCountInTx(tx: Tx): Promise<number> {
    return repo.countSubmittedApplets(tx);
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
          await operatorActions.record(tx, {
            action: "applet.reviewed",
            resourceType: "applet",
            resourceId: appletId,
            reason: note,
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
          await operatorActions.record(tx, {
            action: "applet.blocked",
            resourceType: "applet",
            resourceId: appletId,
            reason: note,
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
          await operatorActions.record(tx, {
            action: "applet.unblocked",
            resourceType: "applet",
            resourceId: appletId,
            reason: note,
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

  /** The club's installations, its groups' among them, or one group's. */
  installations(
    context: TenantContext,
    place: InstallationPlace = {},
  ): Promise<repo.InstallationRow[]> {
    return this.db.withTenant(context, (tx) =>
      repo.installations(tx, context.clubId, place.groupId ?? null),
    );
  }

  installation(
    context: TenantContext,
    id: string,
    place: InstallationPlace = {},
  ): Promise<repo.InstallationRow> {
    return this.db.withTenant(context, (tx) => this.find(tx, context.clubId, id, place));
  }

  /** An installation, or not_found: a group's leaders reach their group's only. */
  private async find(
    tx: Tx,
    clubId: string,
    id: string,
    place: InstallationPlace,
    lock = false,
  ): Promise<repo.InstallationRow> {
    const row = await repo.findInstallation(tx, clubId, id, lock);
    if (!row || (place.groupId && row.group?.id !== place.groupId))
      throw new DomainError("not_found");
    return row;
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
    /** Only for this group (P3.10): what the caller holds there. */
    group: GroupScope | null = null,
  ): Promise<string> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const version = await repo.findVersion(tx, input.appletVersionId);
      const applet = version ? await repo.findApplet(tx, version.appletId) : null;
      if (!version || !applet) throw new DomainError("not_found");
      if (applet.status === "blocked") throw new DomainError("applet_blocked");
      if (applet.needsReview) throw new DomainError("applet_unreviewed");
      const manifest = parsedManifest(version.manifest);
      const parameters = group
        ? groupValues(manifest, input.parameters, group.id)
        : input.parameters;
      await this.checkInstallable(tx, context.clubId, holds, manifest, parameters, group);
      const max = group ? AUTOMATION_GROUP_INSTALLATIONS_MAX : AUTOMATION_INSTALLATIONS_MAX;
      if ((await repo.countInstallations(tx, context.clubId, group?.id ?? null)) >= max)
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
        parameters,
        enabled: input.enabled,
        runAs: by,
        groupId: group?.id ?? null,
      });
      await audit.record(tx, {
        action: "automation.installed",
        resourceType: "automation_installation",
        resourceId: id,
        ...(group ? { changedFields: ["group_id"] } : {}),
      });
      return id;
    });
  }

  /**
   * Changes an installation: name, parameters, on/off, another version of
   * the same applet. It then acts as the caller (decision 6). Turning a
   * group's automation off is not taking it over: a manager who pauses it
   * needs none of what it does, and it keeps its installer (P3.10). Without
   * `group` for one that is a group's, nothing is changed and the group is
   * returned: ask again with what the caller holds there.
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
    group: GroupScope | null = null,
  ): Promise<{ groupId: string } | null> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const row = await this.find(tx, context.clubId, id, { groupId: group?.id }, true);
      // Nothing is changed yet: the caller finds out what they hold there.
      if (row.group && !group) return { groupId: row.group.id };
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
      const values = input.parameters ?? row.parameters;
      const parameters = group ? groupValues(manifest, values, group.id) : values;
      const onlyOff =
        group !== null &&
        input.enabled === false &&
        Object.entries(input).every(([k, v]) => k === "enabled" || v === undefined);
      if (!onlyOff)
        await this.checkInstallable(tx, context.clubId, holds, manifest, parameters, group);
      await repo.updateInstallation(tx, id, {
        ...(versionId ? { versionId, triggerKey: manifest.trigger.key } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.parameters !== undefined ? { parameters } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        // Turned on again: the reason it was paused and its failures are gone.
        ...(input.enabled === true ? { pausedReason: null, failures: 0 } : {}),
        ...(onlyOff ? {} : { runAs: by }),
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
      return null;
    });
  }

  remove(context: TenantContext, id: string, place: InstallationPlace = {}): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await this.find(tx, context.clubId, id, place, true);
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
    group: GroupScope | null,
  ): Promise<void> {
    if (manifestProblem(manifest)) throw new DomainError("applet_invalid");
    if (group && !automationTrigger(manifest.trigger.key)?.groupPermission)
      throw new DomainError("automation_group_scope");
    if (!mayInstall(manifest, holds, group)) throw new DomainError("automation_permission");
    if (parametersProblem(manifest, parameters)) throw new DomainError("invalid_input");
    if (!(await parametersInClub(tx, clubId, manifest, parameters)))
      throw new DomainError("invalid_input");
    // The club's language only decides texts, not what is reached.
    if (
      group &&
      !(await withinGroup(tx, clubId, group.id, new Resolver(manifest, parameters, "sv")))
    )
      throw new DomainError("automation_group_scope");
  }

  // --- Runs ------------------------------------------------------------------------

  runs(
    context: TenantContext,
    id: string,
    query: { cursor?: string | undefined; limit: number },
    place: InstallationPlace = {},
  ): Promise<{ rows: repo.RunRow[]; nextCursor: string | null; triggerKey: string }> {
    return this.db.withTenant(context, async (tx) => {
      const row = await this.find(tx, context.clubId, id, place);
      const rows = await repo.runs(tx, {
        installationId: id,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return {
        rows: items,
        nextCursor: rows.length > query.limit ? items.at(-1)!.id : null,
        triggerKey: row.triggerKey,
      };
    });
  }

  /** A manager lets a large run go ahead (the confirmation rail). */
  confirm(
    context: TenantContext,
    id: string,
    runId: string,
    place: InstallationPlace = {},
  ): Promise<void> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      await this.find(tx, context.clubId, id, place);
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
      const sampleGroup = row.group?.id ?? resolver.value(manifest.trigger.group);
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
          : manifest.trigger.key === "grant.deadline"
            ? { grant: exampleGrant() }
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
  test(context: TenantContext, id: string, place: InstallationPlace = {}): Promise<number> {
    const by = actorPersonId(context);
    return this.db.withTenant({ ...context, causedBy: null }, async (tx) => {
      const row = await this.find(tx, context.clubId, id, place);
      const club = await repo.clubFacts(tx, context.clubId);
      if (!club) throw new DomainError("not_found");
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
        ...(manifest.trigger.key === "grant.deadline" ? { grant: exampleGrant() } : {}),
        context: {
          date: localDate(this.now(), club.timeZone),
          ...(row.group ? { groupId: row.group.id } : {}),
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
