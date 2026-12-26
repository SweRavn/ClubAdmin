// SPDX-License-Identifier: AGPL-3.0-only
// What an installation's steps resolve to (P3.18, ADR 0066): parameter
// values checked against the manifest, the texts of a step in each
// language, the IDs it acts on, the variables' values and the permissions
// the installer needs. Shared by the runner, the preview and the test.

import { type Tx } from "@laganda/db";
import { sql } from "@laganda/db";
import { catalogues, localeOf } from "@laganda/i18n";
import { type AutomationVars, type LocalizedText } from "@laganda/server-kit/automations";
import {
  type AppletManifest,
  AUTOMATION_LOCALES,
  AUTOMATION_OFFSET_DAYS,
  type AutomationParameterValues,
  type AutomationStep,
  automationTrigger,
  automationValue,
  CAPABILITIES,
  type Capability,
  type Permission,
  type RolePermission,
  z,
} from "@laganda/shared";

import { type Actor, type GroupRef, type GroupResource, permits } from "../authorization/index.ts";
import { watchItemVars } from "../watches/index.ts";
import * as repo from "./automations.repository.ts";

type Ref<T> = T | { param: string } | undefined;

const isUuid = (v: unknown): v is string => z.uuid().safeParse(v).success;
const isLocalized = (v: unknown): v is Record<string, string> =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  Object.entries(v).every(
    ([k, t]) => (AUTOMATION_LOCALES as readonly string[]).includes(k) && typeof t === "string",
  );

/** The first problem of an installation's parameter values (a code), or null. */
export function parametersProblem(
  manifest: AppletManifest,
  values: AutomationParameterValues,
): string | null {
  const params = new Map(manifest.parameters.map((p) => [p.key, p]));
  for (const key of Object.keys(values)) if (!params.has(key)) return "parameter_unknown";
  for (const param of manifest.parameters) {
    const value = values[param.key];
    if (value === undefined) {
      if (!param.optional && param.default === undefined) return "parameter_missing";
      continue;
    }
    const ok = (() => {
      switch (param.kind) {
        case "text":
        case "markdown":
          return typeof value === "string" || isLocalized(value);
        case "boolean":
          return typeof value === "boolean";
        case "group":
        case "role":
        case "watch_source":
          return isUuid(value);
        case "documents":
          return Array.isArray(value) && value.every(isUuid);
        case "offset":
          return (AUTOMATION_OFFSET_DAYS as readonly unknown[]).includes(value);
        case "weekday":
          return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 7;
        case "day_of_month":
          return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 28;
        case "time":
          return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
      }
    })();
    if (!ok) return "parameter_kind";
  }
  return null;
}

/** IDs of groups, roles and documents an installation's parameters name (checked against the club). */
export async function parametersInClub(
  tx: Tx,
  clubId: string,
  manifest: AppletManifest,
  values: AutomationParameterValues,
): Promise<boolean> {
  const ids = {
    group: [] as string[],
    role: [] as string[],
    documents: [] as string[],
    sources: [] as string[],
  };
  for (const param of manifest.parameters) {
    const value = values[param.key] ?? param.default;
    if (param.kind === "group" && isUuid(value)) ids.group.push(value);
    if (param.kind === "role" && isUuid(value)) ids.role.push(value);
    if (param.kind === "watch_source" && isUuid(value)) ids.sources.push(value);
    if (param.kind === "documents" && Array.isArray(value))
      ids.documents.push(...value.filter(isUuid));
  }
  // IDs written in the manifest itself (a club's own applet) are the club's too.
  const json = JSON.stringify([manifest.steps, manifest.trigger, manifest.conditions]);
  for (const m of json.matchAll(/"(group|groupOwners|role|source)":"([0-9a-f-]{36})"/g)) {
    if (m[1] === "role") ids.role.push(m[2]!);
    else if (m[1] === "source") ids.sources.push(m[2]!);
    else ids.group.push(m[2]!);
  }
  const arr = (list: string[]) => `{${[...new Set(list)].join(",")}}`;
  const { rows } = await tx.execute<{
    groups: number;
    roles: number;
    documents: number;
    sources: number;
  }>(sql`
    SELECT
      (SELECT count(*)::int FROM public.groups
       WHERE club_id = ${clubId}::uuid AND id = ANY (${arr(ids.group)}::uuid[])) AS groups,
      (SELECT count(*)::int FROM public.roles
       WHERE club_id = ${clubId}::uuid AND id = ANY (${arr(ids.role)}::uuid[])
         AND archived_at IS NULL) AS roles,
      (SELECT count(*)::int FROM public.documents
       WHERE club_id = ${clubId}::uuid AND id = ANY (${arr(ids.documents)}::uuid[])
         AND deleted_at IS NULL) AS documents,
      (SELECT count(*)::int FROM public.club_watch_subscriptions
       WHERE club_id = ${clubId}::uuid AND source_id = ANY (${arr(ids.sources)}::uuid[])) AS sources`);
  const r = rows[0];
  return (
    r !== undefined &&
    r.groups === new Set(ids.group).size &&
    r.roles === new Set(ids.role).size &&
    r.documents === new Set(ids.documents).size &&
    r.sources === new Set(ids.sources).size
  );
}

/**
 * The permissions the installer needs besides club.automations.manage: the
 * trigger's, and sending announcements for announcements and chat posts.
 */
export function requiredPermissions(manifest: AppletManifest): Permission[] {
  const out = new Set<Permission>();
  const trigger = automationTrigger(manifest.trigger.key);
  if (trigger) out.add(trigger.permission);
  for (const step of manifest.steps) {
    if (step.action === "announcement" || step.action === "chat_post")
      out.add("club.announcements.send");
  }
  return [...out];
}

/** What someone holds, from the policies' actor: in the club, or in one group. */
export type Holds = (permission: RolePermission) => boolean;

/** The group of an installation for one group (P3.10), with what the installer holds there. */
export interface GroupScope {
  id: string;
  holds: Holds;
  /** May have automations in the group (`group.automations.manage`). */
  manages: boolean;
}

const isCapability = (p: RolePermission): p is Capability =>
  (CAPABILITIES as readonly string[]).includes(p);

/**
 * What the actor may do in the club: held through a role, or by the
 * permission's policy. Some are derived from others
 * (`club.background_checks.read`): no role holds those by name.
 */
export const clubHolds =
  (actor: Actor, clubId: string): Holds =>
  (permission) =>
    !actor.onBehalfOf &&
    (actor.holds(permission, clubId) ||
      (!isCapability(permission) && permits(actor, permission, { kind: "club", clubId })));

/** The same in a group of the club (`null`: gone, nothing is allowed). */
export function groupScopeOf(
  actor: Actor,
  groupId: string,
  ref: (GroupRef & { archived: boolean }) | null,
): GroupScope {
  if (!ref) return { id: groupId, holds: () => false, manages: false };
  const resource: GroupResource = { ...ref, kind: "group", ownersCanAppointCoOwners: false };
  const holds: Holds = (permission) =>
    !actor.onBehalfOf &&
    (actor.holds(permission, ref) ||
      (!isCapability(permission) && permits(actor, permission, resource)));
  return { id: groupId, holds, manages: !ref.archived && holds("group.automations.manage") };
}

/**
 * Whether someone may install, or be the installer of a run of, an applet.
 * For the club: club.automations.manage and every permission it needs. For
 * a group (ADR 0066 decision 7 as amended): group.automations.manage there
 * and, instead of the club's permissions, the trigger's in the group and
 * announcing to it.
 */
export function mayInstall(manifest: AppletManifest, club: Holds, group: GroupScope | null) {
  if (!group)
    return club("club.automations.manage") && requiredPermissions(manifest).every((p) => club(p));
  const trigger = automationTrigger(manifest.trigger.key);
  if (!trigger?.groupPermission || !group.manages) return false;
  if (!club(trigger.permission) && !group.holds(trigger.groupPermission)) return false;
  return (
    !manifest.steps.some((s) => s.action === "announcement") ||
    club("club.announcements.send") ||
    group.holds("group.announcements.send")
  );
}

/**
 * Whether an applet can be installed for a group at all (the list a leader
 * chooses from): its trigger knows the group, and every step stays within
 * one or can be turned off. `withinGroup` decides with the chosen values.
 */
export function offeredToGroups(manifest: AppletManifest): boolean {
  if (!automationTrigger(manifest.trigger.key)?.groupPermission) return false;
  if (manifest.conditions.some((c) => c.kind === "has_role")) return false;
  return manifest.steps.every((s) => {
    if (s.when) return true;
    if (s.action === "chat_post" || s.action === "task") return false;
    if (s.action === "notify") return "groupOwners" in s.to;
    if (s.action === "announcement") return s.audience !== "club" && s.send !== true;
    return true;
  });
}

/** The values of a group's installation: a group left open is the group itself. */
export function groupValues(
  manifest: AppletManifest,
  values: AutomationParameterValues,
  groupId: string,
): AutomationParameterValues {
  const out = { ...values };
  for (const p of manifest.parameters)
    if (p.kind === "group" && out[p.key] === undefined) out[p.key] = groupId;
  return out;
}

/** The groups a manifest names with these values (its trigger, conditions and steps). */
function groupsNamed(resolver: Resolver): string[] {
  const { trigger, conditions, steps } = resolver.manifest;
  return [
    resolver.value(trigger.group),
    ...conditions.map((c) => ("group" in c ? resolver.value(c.group) : undefined)),
    ...steps.map((s) => {
      if (s.action === "notify" && "groupOwners" in s.to) return resolver.value(s.to.groupOwners);
      if (s.action === "announcement" && s.audience !== "club")
        return resolver.value(s.audience.group);
      return undefined;
    }),
  ].filter((id): id is string => typeof id === "string" && id !== "trigger");
}

/**
 * Whether an installation for a group stays within it (ADR 0066 decision 7
 * as amended): a trigger that knows its group; messages to the subject,
 * notices to a group's owners and announcement drafts to a group, each the
 * trigger's group or one within; nothing to roles, chats, the whole club
 * or sent without someone looking; no documents of the club's archive and
 * no conditions on roles, which a group's leader need not see.
 */
export async function withinGroup(
  tx: Tx,
  clubId: string,
  groupId: string,
  resolver: Resolver,
): Promise<boolean> {
  const { manifest } = resolver;
  if (!automationTrigger(manifest.trigger.key)?.groupPermission) return false;
  if (manifest.conditions.some((c) => c.kind === "has_role")) return false;
  const ok = manifest.steps.every((s) => {
    if (!resolver.on(s)) return true;
    switch (s.action) {
      case "message":
        return (resolver.value(s.documents) ?? []).length === 0;
      case "notify":
        return "groupOwners" in s.to && resolver.value(s.to.groupOwners) !== undefined;
      case "announcement":
        return (
          s.audience !== "club" &&
          resolver.value(s.audience.group) !== undefined &&
          resolver.value(s.send) !== true
        );
      case "wait":
        return true;
      default:
        return false;
    }
  });
  if (!ok) return false;
  const named = [...new Set(groupsNamed(resolver))];
  return (await repo.groupsWithin(tx, clubId, groupId, named)).size === named.length;
}

/** Resolves values and parameters of one installation. */
export class Resolver {
  readonly manifest: AppletManifest;
  readonly params: AutomationParameterValues;
  private readonly clubLocale: string;

  constructor(manifest: AppletManifest, params: AutomationParameterValues, clubLocale: string) {
    this.manifest = manifest;
    this.params = params;
    this.clubLocale = clubLocale;
  }

  value<T>(v: Ref<T>): T | undefined {
    return automationValue(v, this.manifest, this.params);
  }

  /** A text: written per language, a parameter's texts, or one text in the club's language. */
  text(v: Ref<LocalizedText>): LocalizedText | null {
    const value: unknown = this.value<unknown>(v);
    if (typeof value === "string") {
      const locale = localeOf(this.clubLocale) ?? "sv";
      return { [locale === "en" || locale === "nb" ? locale : "sv"]: value };
    }
    return isLocalized(value) ? value : null;
  }

  /** A group named by the step: a parameter, an ID, or the trigger's group. */
  group(v: Ref<string>, context: Record<string, string | number>): string | null {
    const value = this.value(v);
    if (value === "trigger") return typeof context.groupId === "string" ? context.groupId : null;
    return typeof value === "string" ? value : null;
  }

  /**
   * An audience's group from an optional parameter left empty: the whole
   * club (P3.19, "Vidarebefordra förbundsnyheter": the club unless a group
   * is chosen).
   */
  clubWhenEmpty(v: Ref<string>): boolean {
    if (typeof v !== "object" || v === null || !("param" in v)) return false;
    const param = this.manifest.parameters.find((p) => p.key === v.param);
    return param?.optional === true && this.value(v) === undefined;
  }

  on(step: AutomationStep): boolean {
    if (!step.when) return true;
    return this.value<unknown>({ param: step.when }) === true;
  }
}

/** A role's name in the club's language: the club's own, or the catalogue's. */
export function roleName(
  role: { names: Record<string, string> | null; templateKey: string | null; scope: string },
  clubLocale: string,
): string {
  const locale = localeOf(clubLocale) ?? "sv";
  const own = role.names?.[locale] ?? role.names?.sv ?? role.names?.en ?? role.names?.nb;
  if (own) return own;
  if (!role.templateKey) return "";
  const group = catalogues[locale][role.scope === "club" ? "roles" : "functions"];
  const text = typeof group === "object" ? group[role.templateKey] : undefined;
  return typeof text === "string" ? text : role.templateKey;
}

/** Where a message's {link} leads: the occurrence's page in the web app. */
export function occurrenceLink(
  clubId: string,
  subjectType: string,
  subjectId: string | null,
  context: Record<string, string | number>,
): string {
  switch (subjectType) {
    case "event":
      return subjectId ? `/events/${subjectId}` : `/clubs/${clubId}`;
    case "activity":
      return subjectId ? `/activities/${subjectId}` : "/schedule";
    case "document":
      return subjectId ? `/clubs/${clubId}/documents/${subjectId}` : `/clubs/${clubId}`;
    case "invoice":
      return subjectId ? `/me/fees/${clubId}/${subjectId}` : "/me/fees";
    case "payment":
    case "cash_desk_contribution":
      // A team's contribution (P3.8) is paid on the family's payments page.
      return "/me/payments";
    case "club":
      // A watched source's item (P3.19): the club's watches inbox.
      if (typeof context.itemId === "string") return `/clubs/${clubId}/watches`;
      // A grant's deadline (P3.10): the club's grants.
      if (typeof context.scheme === "string") return `/clubs/${clubId}/grants`;
      return "/schedule";
    default:
      return typeof context.groupId === "string"
        ? `/groups/${context.groupId}`
        : `/clubs/${clubId}`;
  }
}

/** The variables' values of an occurrence (never a person's name). */
export async function occurrenceVars(
  tx: Tx,
  input: {
    clubId: string;
    club: repo.ClubFacts;
    resolver: Resolver;
    subjectType: string;
    subjectId: string | null;
    context: Record<string, string | number>;
    /** A grant's name per language (the plugin's texts, asked for before the transaction). */
    grant?: LocalizedText | null;
  },
): Promise<AutomationVars> {
  const c = input.context;
  const groupId =
    typeof c.groupId === "string"
      ? c.groupId
      : input.resolver.value(input.resolver.manifest.trigger.group);
  const roleId =
    typeof c.roleId === "string"
      ? c.roleId
      : input.resolver.value(input.resolver.manifest.trigger.role);
  const names = await repo.subjectNames(tx, {
    ...(typeof groupId === "string" ? { groupId } : {}),
    ...(typeof c.eventId === "string" ? { eventId: c.eventId } : {}),
    ...(typeof c.activityId === "string" ? { activityId: c.activityId } : {}),
    ...(typeof c.documentId === "string" ? { documentId: c.documentId } : {}),
  });
  const role = typeof roleId === "string" ? await repo.role(tx, roleId) : null;
  const item =
    typeof c.itemId === "string" ? await watchItemVars(tx, input.clubId, c.itemId) : null;
  return {
    club: input.club.name,
    ...names,
    ...(item ?? {}),
    ...(input.grant ? { grant: input.grant } : {}),
    ...(role ? { role: roleName(role, input.club.locale) } : {}),
    ...(typeof c.date === "string" ? { date: c.date } : {}),
    ...(typeof c.amountMinor === "number" ? { amountMinor: c.amountMinor } : {}),
    ...(typeof c.currency === "string" ? { currency: c.currency } : {}),
    link: occurrenceLink(input.clubId, input.subjectType, input.subjectId, c),
  };
}
