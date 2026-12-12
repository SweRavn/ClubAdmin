// SPDX-License-Identifier: AGPL-3.0-only
// What an installation's steps resolve to (P3.18, ADR 0066): parameter
// values checked against the manifest, the texts of a step in each
// language, the IDs it acts on, the variables' values and the permissions
// the installer needs. Shared by the runner, the preview and the test.

import { type Tx } from "@clubadmin/db";
import { sql } from "@clubadmin/db";
import { catalogues, localeOf } from "@clubadmin/i18n";
import { type AutomationVars, type LocalizedText } from "@clubadmin/server-kit/automations";
import {
  type AppletManifest,
  AUTOMATION_LOCALES,
  AUTOMATION_OFFSET_DAYS,
  type AutomationParameterValues,
  type AutomationStep,
  automationTrigger,
  automationValue,
  type Permission,
  z,
} from "@clubadmin/shared";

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
  const json = JSON.stringify(manifest.steps) + JSON.stringify(manifest.trigger);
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
      return typeof context.itemId === "string" ? `/clubs/${clubId}/watches` : "/schedule";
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
    ...(role ? { role: roleName(role, input.club.locale) } : {}),
    ...(typeof c.date === "string" ? { date: c.date } : {}),
    ...(typeof c.amountMinor === "number" ? { amountMinor: c.amountMinor } : {}),
    ...(typeof c.currency === "string" ? { currency: c.currency } : {}),
    link: occurrenceLink(input.clubId, input.subjectType, input.subjectId, c),
  };
}
