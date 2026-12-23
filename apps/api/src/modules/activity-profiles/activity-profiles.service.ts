// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles (P3.23, ADR 0073): which there are, which one a group
// has, and the tools a club uses. Other modules ask what applies to a group
// (`forGroupsInTx`) and never which profile it is.

import { audit, type Database, isUniqueViolation, type TenantContext, type Tx } from "@laganda/db";
import { DEFAULT_LOCALE, enumKey, format, type Locale, localeOf } from "@laganda/i18n";
import {
  type ActivityKind,
  type ActivityProfile,
  type ActivityProfileContent,
  type ActivityToolKey,
  CLUB_PROFILES_MAX,
  type CreateActivityProfileInput,
  CreateActivityProfileSchema,
  enabledActivityTools,
  GENERAL_PROFILE,
  type GroupProfile,
  isOwnProfileKey,
  mergeFieldValues,
  type ProfileField,
  type ProfileFieldPatch,
  type ProfileFieldTarget,
  type ProfileFieldValues,
  type ProfileReference,
  type PutClubToolInput,
  PutClubToolSchema,
  SHIPPED_PROFILES,
  shippedProfile,
  type UpdateActivityProfileInput,
  UpdateActivityProfileSchema,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import type { ClubsService } from "../clubs/index.ts";
import * as repo from "./activity-profiles.repository.ts";

/** A profile as it applies to a group. */
export interface AppliedProfile {
  key: string | null;
  id: string | null;
  content: ActivityProfileContent;
  tools: ActivityToolKey[];
  source: GroupProfile["source"];
  /** The group above that it comes from. */
  from: { id: string; name: string } | null;
}

/** The columns a group or a club keeps its choice in, and the sport it brings. */
export interface ProfileChoice {
  profileKey: string | null;
  profileId: string | null;
  sport: string | null;
}

/** An activity's kind as it is stored; the name stays when the profile changes. */
export interface ChosenKind {
  kind: ActivityKind;
  kindLabel: string;
  profileKind: string;
}

const refer = (p: { key: string | null; id: string | null }) =>
  p.id ? { id: p.id } : { key: p.key ?? GENERAL_PROFILE };

export function toGroupProfile(p: AppliedProfile): GroupProfile {
  const { family, name, words, kinds, fields } = p.content;
  return {
    key: p.key,
    id: p.id,
    family,
    name,
    words,
    kinds,
    fields,
    tools: p.tools,
    source: p.source,
    from: p.from,
  };
}

export class ActivityProfilesService {
  private readonly db: Database;
  private readonly clubs: ClubsService;

  constructor(db: Database, clubs: ClubsService) {
    this.db = db;
    this.clubs = clubs;
  }

  list(
    context: TenantContext,
    options: { archived: boolean },
  ): Promise<{ items: ActivityProfile[]; defaultProfile: ProfileReference | null }> {
    return this.db.withTenant(context, async (tx) => {
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const own = await repo.profiles(tx, context.clubId, options);
      const switches = await repo.toolSwitches(tx, context.clubId);
      const item = (p: Omit<ActivityProfile, "enabledTools">): ActivityProfile => ({
        ...p,
        enabledTools: enabledActivityTools(p.content.tools, refer(p), switches),
      });
      return {
        items: [
          ...SHIPPED_PROFILES.map((p) =>
            item({ key: p.key, id: null, content: p.content, archived: false }),
          ),
          ...own.map((p) => item({ key: null, ...p })),
        ],
        defaultProfile:
          club.profileKey === null && club.profileId === null
            ? null
            : refer({ key: club.profileKey, id: club.profileId }),
      };
    });
  }

  create(context: TenantContext, input: CreateActivityProfileInput): Promise<ActivityProfile> {
    const { content } = parseInput(CreateActivityProfileSchema, input);
    return this.db.withTenant(context, async (tx) => {
      await repo.lockProfiles(tx, context.clubId);
      const all = await repo.profiles(tx, context.clubId, { archived: false });
      if (all.length >= CLUB_PROFILES_MAX) throw new DomainError("activity_profiles_full");
      const id = await this.save(tx, context.clubId, null, { content, archived: false });
      await audit.record(tx, {
        action: "activity_profile.created",
        resourceType: "activity_profile",
        resourceId: id,
      });
      return this.withTools(tx, context.clubId, { id, content, archived: false });
    });
  }

  /** Activities keep the names of their kinds; an archived profile stays with its groups. */
  update(
    context: TenantContext,
    profileId: string,
    input: UpdateActivityProfileInput,
  ): Promise<ActivityProfile> {
    const patch = parseInput(UpdateActivityProfileSchema, input);
    return this.db.withTenant(context, async (tx) => {
      await repo.lockProfiles(tx, context.clubId);
      const [row] = await repo.profiles(tx, context.clubId, { id: profileId, archived: true });
      if (!row) throw new DomainError("not_found");
      const next = {
        id: row.id,
        content: patch.content ?? row.content,
        archived: patch.archived ?? row.archived,
      };
      if (row.archived && !next.archived) {
        const all = await repo.profiles(tx, context.clubId, { archived: false });
        if (all.length >= CLUB_PROFILES_MAX) throw new DomainError("activity_profiles_full");
      }
      await this.save(tx, context.clubId, profileId, next);
      await audit.record(tx, {
        action: "activity_profile.changed",
        resourceType: "activity_profile",
        resourceId: profileId,
        changedFields: [
          ...(patch.content ? ["content"] : []),
          ...(next.archived === row.archived ? [] : ["archived_at"]),
        ],
      });
      return this.withTools(tx, context.clubId, next);
    });
  }

  /** What groups have that neither choose nor inherit a profile. */
  setDefault(context: TenantContext, reference: ProfileReference | null): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const { profileKey, profileId } = await this.choiceInTx(tx, context.clubId, reference);
      await this.clubs.setDefaultProfileInTx(tx, context.clubId, { profileKey, profileId });
    });
  }

  setTool(context: TenantContext, tool: ActivityToolKey, input: PutClubToolInput): Promise<void> {
    const { profile, enabled } = parseInput(PutClubToolSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const { profileKey, profileId } = await this.choiceInTx(tx, context.clubId, profile, {
        archived: true,
      });
      const target = { key: profileKey, id: profileId };
      if (!(await repo.setToolSwitch(tx, context.clubId, tool, target, enabled))) return;
      await audit.record(tx, {
        action: "club.tool.changed",
        resourceType: "club",
        resourceId: context.clubId,
        changedFields: [tool],
      });
    });
  }

  // --- For other modules ------------------------------------------------------------

  /** What applies to each of these groups. */
  async forGroupsInTx(tx: Tx, groupIds: readonly string[]): Promise<Map<string, AppliedProfile>> {
    if (groupIds.length === 0) return new Map();
    const rows = await repo.groupProfiles(tx, groupIds);
    return new Map(
      rows.map((r) => {
        // A key that this version does not know (an older API beside a newer one): the general one.
        const shipped =
          shippedProfile(r.key ?? GENERAL_PROFILE) ?? shippedProfile(GENERAL_PROFILE)!;
        const id = r.content ? r.id : null;
        const profile = {
          key: id ? null : shipped.key,
          id,
          content: r.content ?? shipped.content,
        };
        const above = r.from !== null && r.from.id !== r.groupId;
        const source = !r.chosen ? "none" : r.from === null ? "club" : above ? "above" : "group";
        return [
          r.groupId,
          {
            ...profile,
            tools: enabledActivityTools(profile.content.tools, refer(profile), r.switches),
            source,
            from: above ? r.from : null,
          },
        ] as const;
      }),
    );
  }

  async forGroupInTx(tx: Tx, groupId: string): Promise<AppliedProfile> {
    const profile = (await this.forGroupsInTx(tx, [groupId])).get(groupId);
    if (!profile) throw new DomainError("not_found");
    return profile;
  }

  /** The fields of these groups' profiles; of two with the same key, the first group's. */
  async fieldsInTx(tx: Tx, groupIds: readonly string[]): Promise<ProfileField[]> {
    return (await this.togetherInTx(tx, groupIds)).fields;
  }

  /** The fields and the tools in use of these groups' profiles taken together. */
  async togetherInTx(
    tx: Tx,
    groupIds: readonly string[],
  ): Promise<{ fields: ProfileField[]; tools: string[] }> {
    const profiles = await this.forGroupsInTx(tx, groupIds);
    const fields = new Map<string, ProfileField>();
    for (const id of groupIds) {
      for (const f of profiles.get(id)?.content.fields ?? []) {
        if (!fields.has(f.key)) fields.set(f.key, f);
      }
    }
    return {
      fields: [...fields.values()],
      tools: [...new Set([...profiles.values()].flatMap((p) => p.tools))],
    };
  }

  /** The stored values with the changes, checked against the groups' profiles. */
  async mergeFieldsInTx(
    tx: Tx,
    groupIds: readonly string[],
    on: ProfileFieldTarget,
    stored: ProfileFieldValues,
    patch: ProfileFieldPatch,
  ): Promise<ProfileFieldValues> {
    const merged = mergeFieldValues(await this.fieldsInTx(tx, groupIds), on, stored, patch);
    if (!merged) throw new DomainError("profile_field_invalid");
    return merged;
  }

  /** A kind of one of these groups' profiles, with its name in the club's language. */
  async kindInTx(
    tx: Tx,
    clubId: string,
    groupIds: readonly string[],
    key: string,
  ): Promise<ChosenKind> {
    const profiles = await this.forGroupsInTx(tx, groupIds);
    const kind = [...profiles.values()].flatMap((p) => p.content.kinds).find((k) => k.key === key);
    if (!kind) throw new DomainError("profile_kind_unknown");
    const name = isOwnProfileKey(key)
      ? kind.name
      : format(await this.localeInTx(tx, clubId), enumKey("profiles.kinds", key));
    return { kind: kind.base, kindLabel: name, profileKind: key };
  }

  /** A choice of profile, checked: archived ones cannot be chosen. */
  async choiceInTx(
    tx: Tx,
    clubId: string,
    reference: ProfileReference | null,
    options: { archived: boolean } = { archived: false },
  ): Promise<ProfileChoice> {
    if (!reference) return { profileKey: null, profileId: null, sport: null };
    if ("id" in reference) {
      const [own] = await repo.profiles(tx, clubId, { id: reference.id, ...options });
      if (!own) throw new DomainError("activity_profile_unknown");
      return { profileKey: null, profileId: own.id, sport: own.content.sport };
    }
    const shipped = shippedProfile(reference.key);
    if (!shipped) throw new DomainError("activity_profile_unknown");
    const sport = shipped.content.sport
      ? format(await this.localeInTx(tx, clubId), enumKey("profiles.names", shipped.key))
      : null;
    return { profileKey: shipped.key, profileId: null, sport };
  }

  /** The language that the club's own texts are in. */
  private async localeInTx(tx: Tx, clubId: string): Promise<Locale> {
    return localeOf((await this.clubs.getClubInTx(tx, clubId)).defaultLocale) ?? DEFAULT_LOCALE;
  }

  private async save(
    tx: Tx,
    clubId: string,
    id: string | null,
    value: { content: ActivityProfileContent; archived: boolean },
  ): Promise<string> {
    try {
      return await repo.saveProfile(tx, clubId, id, value);
    } catch (error) {
      if (isUniqueViolation(error, "activity_profiles_name_unique")) {
        throw new DomainError("activity_profile_name_taken");
      }
      throw error;
    }
  }

  private async withTools(tx: Tx, clubId: string, p: repo.ProfileRow): Promise<ActivityProfile> {
    const switches = await repo.toolSwitches(tx, clubId);
    return {
      key: null,
      ...p,
      enabledTools: enabledActivityTools(p.content.tools, { id: p.id }, switches),
    };
  }
}
