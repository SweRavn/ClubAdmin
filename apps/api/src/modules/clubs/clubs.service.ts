// SPDX-License-Identifier: AGPL-3.0-only
// Clubs and their settings. Creating a club together with its first manager
// is done by the onboarding module (it needs memberships and roles).

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  isUniqueViolation,
  operatorActions,
  outbox,
  sql,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  BOARD_SETTING_FIELDS,
  type ClubAccessState,
  type CreateClubInput,
  CreateClubSchema,
  type OperatorNote,
  type SetClubPhoneNumbersInput,
  SetClubPhoneNumbersSchema,
  type UpdateClubSettingsInput,
  UpdateClubSettingsSchema,
  type z,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { definedOnly, parseInput } from "../../platform/domain/run.ts";
import * as repo from "./clubs.repository.ts";

export type Club = repo.ClubRow;
export type ClubWithLook = repo.ClubWithLook;
export type ClubPhoneNumber = repo.PhoneNumberRow;

export class ClubsService {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Inserts the club row; `tx` must be a tenant transaction for `clubId`. Defaults come from the country pack. */
  async insertClubInTx(
    tx: Tx,
    clubId: string,
    input: CreateClubInput,
    options: {
      administratorsGraceUntil?: Date | null;
      clubTypeId?: string;
      profileKey?: string | null;
    } = {},
  ): Promise<Club> {
    const data = parseInput(CreateClubSchema, input);
    if (!isSupportedCountry(data.country)) throw new DomainError("unsupported_country");
    const defaults = getCountryPack(data.country).localeDefaults;
    try {
      await repo.insertClub(tx, {
        id: clubId,
        name: data.name,
        shortName: data.shortName ?? null,
        slug: data.slug,
        country: data.country,
        defaultLocale: data.defaultLocale ?? defaults.locale,
        timeZone: data.timeZone ?? defaults.timeZone,
        currency: data.currency ?? defaults.currency,
        organizationNumber: data.organizationNumber ?? null,
        ...(data.joinPolicy ? { joinPolicy: data.joinPolicy } : {}),
        administratorsGraceUntil: options.administratorsGraceUntil ?? null,
        profileKey: options.profileKey ?? null,
        // Without one, the database gives the built-in type (migration 0036).
        ...(options.clubTypeId ? { clubTypeId: options.clubTypeId } : {}),
      });
    } catch (error) {
      if (isUniqueViolation(error, "clubs_slug_unique")) throw new DomainError("club_slug_taken");
      throw error;
    }
    await audit.record(tx, { action: "club.created", resourceType: "club", resourceId: clubId });
    await outbox.publish(tx, "club.created", { clubId });
    return this.getClubInTx(tx, clubId);
  }

  /**
   * Whether the club is "needs an administrator" (P1.15 A3, ADR 0046): fewer
   * than two administrators who count, outside its grace period.
   */
  async needsAdministratorsInTx(tx: Tx, clubId: string): Promise<boolean> {
    const { rows } = await tx.execute<{ needs: boolean }>(
      sql`SELECT app.club_needs_administrators(${clubId}) AS needs`,
    );
    return rows[0]?.needs === true;
  }

  getClub(context: TenantContext): Promise<Club> {
    return this.db.withTenant(context, (tx) => this.getClubInTx(tx, context.clubId));
  }

  async getClubInTx(tx: Tx, clubId: string): Promise<Club> {
    const club = await repo.findClub(tx, clubId);
    if (!club) throw new DomainError("not_found");
    return club;
  }

  /** Clubs visible to the transaction (the current club, or clubs the actor or their wards belong to). */
  findClubsInTx(tx: Tx, clubIds: readonly string[]): Promise<Club[]> {
    return repo.findClubs(tx, clubIds);
  }

  /** Clubs the actor (or their ward) belongs to or holds a role in, by ID. */
  findClubs(context: ActorContext, clubIds: readonly string[]): Promise<Club[]> {
    return this.db.withActor(context, (tx) => repo.findClubs(tx, clubIds));
  }

  /** The same with each club's look (ADR 0092), for ClubLooksService.present; no statement more. */
  findClubsWithLooks(context: ActorContext, clubIds: readonly string[]): Promise<ClubWithLook[]> {
    return this.db.withActor(context, (tx) => repo.findClubsWithLooks(tx, clubIds));
  }

  async getClubWithLook(context: TenantContext): Promise<ClubWithLook> {
    const [club] = await this.db.withTenant(context, (tx) =>
      repo.findClubsWithLooks(tx, [context.clubId]),
    );
    if (!club) throw new DomainError("not_found");
    return club;
  }

  /** All clubs, without an actor (worker jobs and development tooling). */
  listAllSystem(jobName: string): Promise<Club[]> {
    return this.db.withSystem(jobName, {}, (tx) => repo.listClubs(tx));
  }

  /** Locks the club row until the end of the transaction. */
  async lockClubInTx(tx: Tx, clubId: string): Promise<Club> {
    const club = await repo.lockClub(tx, clubId);
    if (!club) throw new DomainError("not_found");
    return club;
  }

  /**
   * Changes settings the club managers decide. The settings the board
   * decides (club-settings.ts, P1.8a) are refused (decision_required): they
   * change only through a recorded decision (applyDecidedSettingsInTx).
   */
  updateSettings(context: TenantContext, patch: UpdateClubSettingsInput): Promise<Club> {
    return this.db.withTenant(context, async (tx) => {
      const data = definedOnly(parseInput(UpdateClubSettingsSchema, patch));
      if (Object.keys(data).some((key) => BOARD_SETTING_FIELDS.includes(key))) {
        throw new DomainError("decision_required");
      }
      return this.writeSettingsInTx(tx, context, data, null);
    });
  }

  /** The club's rules for its public page (P3.11), with the page's other settings. */
  updatePublicPageRulesInTx(
    tx: Tx,
    context: TenantContext,
    patch: Pick<
      UpdateClubSettingsInput,
      "publicSquads" | "publicPostApproval" | "publicChildrenMonths"
    >,
  ): Promise<Club> {
    return this.writeSettingsInTx(
      tx,
      context,
      definedOnly(parseInput(UpdateClubSettingsSchema, patch)),
      null,
    );
  }

  /**
   * Writes settings a recorded decision set (P1.8a), validated by the
   * caller against the registry; audited with the decision as the reason.
   */
  async applyDecidedSettingsInTx(
    tx: Tx,
    context: TenantContext,
    data: UpdateClubSettingsInput,
    decisionId: string,
  ): Promise<Club> {
    return this.writeSettingsInTx(
      tx,
      context,
      definedOnly(parseInput(UpdateClubSettingsSchema, data)),
      decisionId,
    );
  }

  private async writeSettingsInTx(
    tx: Tx,
    context: TenantContext,
    data: ReturnType<typeof definedOnly<z.output<typeof UpdateClubSettingsSchema>>>,
    /** The recorded decision that set them (its own audit event names the keys). */
    _decisionId: string | null,
  ): Promise<Club> {
    {
      const current = await this.lockClubInTx(tx, context.clubId);
      // The organisation number in the country's canonical form (P1.6b).
      if (data.organizationNumber) {
        const normalized = isSupportedCountry(current.country)
          ? getCountryPack(current.country).normalizeOrganizationNumber(data.organizationNumber)
          : data.organizationNumber;
        if (normalized === null) throw new DomainError("invalid_organization_number");
        data.organizationNumber = normalized;
      }
      const changed = (Object.keys(data) as (keyof typeof data)[]).filter(
        (key) => JSON.stringify(data[key]) !== JSON.stringify(current[key]),
      );
      if (changed.length > 0) {
        await repo.updateClub(tx, context.clubId, data);
        await audit.record(tx, {
          action: "club.settings.updated",
          resourceType: "club",
          resourceId: context.clubId,
          changedFields: changed,
        });
        // Whose pictures members see (P3.3): the cached picture rules are read again.
        if (changed.includes("hideMinorPictures")) {
          await outbox.publish(tx, "club.pictures.changed", { clubId: context.clubId });
        }
        // What teams may show to everyone (P3.11): the public page is made again.
        if (changed.includes("publicSquads")) {
          await outbox.publish(tx, "club.public_site.changed", { clubId: context.clubId });
        }
      }
      return this.getClubInTx(tx, context.clubId);
    }
  }

  /** The activity profile of groups without one (P3.23); checked by the caller. */
  async setDefaultProfileInTx(
    tx: Tx,
    clubId: string,
    choice: { profileKey: string | null; profileId: string | null },
  ): Promise<void> {
    const current = await this.lockClubInTx(tx, clubId);
    if (current.profileKey === choice.profileKey && current.profileId === choice.profileId) return;
    await repo.updateClub(tx, clubId, choice);
    await audit.record(tx, {
      action: "club.default_profile.changed",
      resourceType: "club",
      resourceId: clubId,
      changedFields: ["profile"],
    });
    // The club's variant follows from it (ADR 0092), on its public page too.
    await outbox.publish(tx, "club.public_site.changed", { clubId });
  }

  /** The club's phone numbers in the order shown (P1.6b). */
  phoneNumbers(context: TenantContext): Promise<ClubPhoneNumber[]> {
    return this.db.withTenant(context, (tx) => repo.phoneNumbers(tx, context.clubId));
  }

  /** Replaces the club's phone numbers (add, edit, remove and reorder in one call). */
  setPhoneNumbers(
    context: TenantContext,
    input: SetClubPhoneNumbersInput,
  ): Promise<ClubPhoneNumber[]> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SetClubPhoneNumbersSchema, input);
      await this.lockClubInTx(tx, context.clubId);
      const current = await repo.phoneNumbers(tx, context.clubId);
      const same =
        current.length === data.numbers.length &&
        current.every(
          (c, i) => c.label === data.numbers[i]!.label && c.number === data.numbers[i]!.number,
        );
      if (same) return current;
      await repo.replacePhoneNumbers(tx, context.clubId, data.numbers);
      await audit.record(tx, {
        action: "club.phone_numbers.updated",
        resourceType: "club",
        resourceId: context.clubId,
        changedFields: ["phone_numbers"],
      });
      return repo.phoneNumbers(tx, context.clubId);
    });
  }

  /**
   * Read-only or suspended clubs keep all their data (ADR 0013). Only operators
   * (actor kind "operator") and jobs may change it; the database refuses
   * anyone else. `tx` must be a tenant transaction for the club. A
   * restriction set here is the operator's (P1.13): a payment never lifts it.
   */
  async setAccessStateInTx(tx: Tx, clubId: string, accessState: ClubAccessState): Promise<boolean> {
    const current = await this.lockClubInTx(tx, clubId);
    const source = accessState === "active" ? null : "operator";
    if (current.accessState === accessState && current.accessStateSource === source) return false;
    await repo.updateClub(tx, clubId, { accessState, accessStateSource: source });
    await audit.record(tx, {
      action: "club.access_state.changed",
      resourceType: "club",
      resourceId: clubId,
      changedFields: ["access_state", "access_state_source"],
    });
    await outbox.publish(tx, "club.entitlements.changed", { clubId });
    return true;
  }

  /** The operators' list of clubs (P3.26): state and names, nothing about people. */
  operatorClubsInTx(
    tx: Tx,
    filter: Parameters<typeof repo.operatorClubs>[1],
    cursor: string | null,
    limit: number,
  ): Promise<repo.OperatorClubRow[]> {
    return repo.operatorClubs(tx, filter, cursor, limit);
  }

  operatorClubInTx(tx: Tx, clubId: string): Promise<repo.OperatorClubRow | null> {
    return repo.operatorClubById(tx, clubId);
  }

  /** For an operator's message to the clubs (P3.26 part C): names only. */
  async namesForMessagesInTx(
    tx: Tx,
    ids: readonly string[],
  ): Promise<{ id: string; name: string }[]> {
    return ids.length === 0 ? [] : repo.clubNamesForMessages(tx, { ids });
  }

  searchForMessagesInTx(tx: Tx, q: string, limit: number): Promise<{ id: string; name: string }[]> {
    return repo.clubNamesForMessages(tx, { q, limit });
  }

  /** By an operator, who says why: internally and to the club (P3.26). */
  setAccessState(
    context: TenantContext,
    accessState: ClubAccessState,
    { reason, explanation }: OperatorNote,
  ): Promise<boolean> {
    return this.db.withTenant(context, async (tx) => {
      await operatorActions.explain(tx, { explanation });
      const changed = await this.setAccessStateInTx(tx, context.clubId, accessState);
      if (changed) {
        await operatorActions.record(tx, {
          action: "club.access_state.changed",
          resourceType: "club",
          resourceId: context.clubId,
          reason,
          explanation,
        });
      }
      return changed;
    });
  }

  setJoinPolicy(context: TenantContext, joinPolicy: Club["joinPolicy"]): Promise<Club> {
    return this.updateSettings(context, { joinPolicy });
  }
}
