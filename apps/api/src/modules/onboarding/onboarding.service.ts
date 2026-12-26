// SPDX-License-Identifier: AGPL-3.0-only
// Getting started and running a club (ADR 0018): completing the profile after
// sign-up, creating a club (or asking an operator to, CLUB_CREATION=approval)
// and the club's managers (appoint, remove, hand over, recovery). Lives
// outside the clubs module because it combines clubs, memberships, roles,
// people and accounts. Who may call what is decided by the authorization
// layer; the service enforces the invariants.

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  isUniqueViolation,
  operatorActions,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  type ClubCreationRequestStatus,
  type CompleteProfileInput,
  CompleteProfileSchema,
  type CreateClubInput,
  CreateClubSchema,
  type MailDelivery,
  type OperatorNote,
  type UndeliveredEmail,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { AccountsService } from "../accounts/index.ts";
import type { ClubSetupService } from "../club-setup/index.ts";
import type { ClubTypesService } from "../club-types/index.ts";
import type { Club, ClubsService } from "../clubs/index.ts";
import type { MembershipsService } from "../memberships/index.ts";
import type { PeopleService, Person } from "../people/index.ts";
import type { Handover, RolesService } from "../roles/index.ts";

/** The joining module's invitation of a new club's administrators (P1.15 A3). */
export interface AdministratorInvitations {
  createAdministratorInvitationInTx(
    tx: Tx,
    clubId: string,
    createdByPersonId: string,
    email: string,
  ): Promise<{ delivery: MailDelivery; url: string | null } | null>;
}

/** A new club, and the administrators' invitations made with it. */
export interface CreatedClub {
  club: Club;
  invitationsSent: number;
  /** Those whose email this installation does not send (ADR 0075). */
  undelivered: UndeliveredEmail[];
}

/** The addresses to invite, each once: the newer list and the older single field. */
const administratorsToInvite = (input: {
  administratorEmails?: readonly string[] | null | undefined;
  secondAdministratorEmail?: string | null | undefined;
}): string[] => [
  ...new Set(
    [input.secondAdministratorEmail ?? [], input.administratorEmails ?? []]
      .flat()
      .map((email) => email.toLowerCase()),
  ),
];
import * as repo from "./onboarding.repository.ts";

export type ClubCreationRequest = repo.CreationRequestRow;
export type ClubCreationMode = "open" | "approval" | "operators_only";

const ageOn = (birthDate: string, today: Date): number => {
  const [y, m, d] = birthDate.split("-").map(Number) as [number, number, number];
  const age = today.getUTCFullYear() - y;
  const before =
    today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < d);
  return before ? age - 1 : age;
};

export class OnboardingService {
  private readonly db: Database;
  private readonly clubs: ClubsService;
  private readonly clubTypes: ClubTypesService;
  private readonly memberships: MembershipsService;
  private readonly roles: RolesService;
  private readonly people: PeopleService | undefined;
  private readonly accounts: AccountsService | undefined;
  private readonly invitations: AdministratorInvitations | undefined;
  private readonly setup: ClubSetupService | undefined;
  private readonly defaultCountry: string;

  constructor(
    db: Database,
    deps: {
      clubs: ClubsService;
      clubTypes: ClubTypesService;
      memberships: MembershipsService;
      roles: RolesService;
      people?: PeopleService;
      accounts?: AccountsService;
      /** Invites the second administrator named at creation (P1.15 A3). */
      invitations?: AdministratorInvitations;
      /** The guide a club made here is taken through (ADR 0087). */
      setup?: ClubSetupService;
      defaultCountry?: string;
    },
  ) {
    this.db = db;
    this.clubs = deps.clubs;
    this.clubTypes = deps.clubTypes;
    this.memberships = deps.memberships;
    this.roles = deps.roles;
    this.people = deps.people;
    this.accounts = deps.accounts;
    this.invitations = deps.invitations;
    this.setup = deps.setup;
    this.defaultCountry = deps.defaultCountry ?? "SE";
  }

  private requirePeople(): { people: PeopleService; accounts: AccountsService } {
    if (!this.people || !this.accounts)
      throw new Error("OnboardingService without people/accounts");
    return { people: this.people, accounts: this.accounts };
  }

  /**
   * The club, its creator as active member (member number 1) and first club
   * manager, in one transaction. `id`: a fixed club ID (the demo seed;
   * ADR 0026). `creatorPersonId`: an operator approving a request creates the
   * club for the requester.
   */
  createClub(
    context: ActorContext,
    input: CreateClubInput,
    options: {
      id?: string;
      creatorPersonId?: string;
      /**
       * Until when the club may add members with fewer than two
       * administrators (P1.15 A3). A club created through the API has none:
       * it opens for members when its second administrator joins. The seed
       * and the test builders give one, as an existing club has.
       */
      administratorsGraceUntil?: Date | null;
    } = {},
  ): Promise<Club> {
    const clubContext: TenantContext = { ...context, clubId: options.id ?? uuidv7() };
    return this.db.withTenant(clubContext, async (tx) => {
      const created = await this.createClubInTx(
        tx,
        clubContext,
        input,
        options.creatorPersonId ?? actorPersonId(context),
        options.administratorsGraceUntil ?? null,
      );
      return created.club;
    });
  }

  private async createClubInTx(
    tx: Tx,
    clubContext: TenantContext,
    input: CreateClubInput,
    creator: string,
    administratorsGraceUntil: Date | null = null,
    /** The creator's own login email, when known: they are an administrator already. */
    creatorEmail: string | null = null,
  ): Promise<CreatedClub> {
    // The club's type (P1.15 B): its roles are copied by the clubs insert trigger.
    const type = await this.clubTypes.typeForNewClubInTx(tx, input.clubTypeId, input.country);
    const club = await this.clubs.insertClubInTx(tx, clubContext.clubId, input, {
      administratorsGraceUntil,
      clubTypeId: type.id,
      // What the type's groups usually are (P3.23); the club changes it.
      profileKey: type.profileKey,
    });
    await this.memberships.addMemberInTx(tx, clubContext, creator, undefined, {
      administrator: true,
    });
    await this.roles.assignRoleInTx(tx, clubContext, creator, "club_manager");
    const result: CreatedClub = { club, invitationsSent: 0, undelivered: [] };
    for (const email of administratorsToInvite(input)) {
      if (!this.invitations || email === creatorEmail) continue;
      const sent = await this.invitations.createAdministratorInvitationInTx(
        tx,
        clubContext.clubId,
        creator,
        email,
      );
      if (!sent) break;
      result.invitationsSent++;
      if (sent.delivery !== "sent") result.undelivered.push({ email, ...sent });
    }
    return result;
  }

  // --- Profile -------------------------------------------------------------

  myProfile(context: ActorContext): Promise<Person> {
    return this.requirePeople().people.getPerson(context, actorPersonId(context));
  }

  /**
   * Name and birth date after sign-up. A person younger than the country
   * pack's own_account_min_age cannot hold an own account (a guardian adds
   * them instead, P1.3).
   */
  async completeProfile(context: ActorContext, input: CompleteProfileInput): Promise<Person> {
    const { people } = this.requirePeople();
    const data = parseInput(CompleteProfileSchema, input);
    const minAge = getCountryPack(
      isSupportedCountry(this.defaultCountry) ? this.defaultCountry : "SE",
    ).ageRules.ownAccountMinAge;
    if (ageOn(data.birthDate, new Date()) < minAge) throw new DomainError("too_young_for_account");
    const me = actorPersonId(context);
    const current = await people.getPerson(context, me);
    // The birth date is set once here; later changes go through the profile.
    const { birthDate, ...names } = data;
    const changes = Object.fromEntries(Object.entries(names).filter(([, v]) => v !== undefined));
    return people.updateProfile(
      context,
      me,
      current.birthDate ? changes : { ...changes, birthDate },
    );
  }

  // --- Club creation ---------------------------------------------------------

  /**
   * Creates the club (open, or an operator), or files a request for an
   * operator (approval). The caller needs a verified email and a completed
   * profile.
   */
  async createOrRequest(
    context: ActorContext,
    input: CreateClubInput,
    options: { mode: ClubCreationMode; operator: boolean },
  ): Promise<CreatedClub | { request: ClubCreationRequest }> {
    const { accounts } = this.requirePeople();
    const data = parseInput(CreateClubSchema, input);
    const me = actorPersonId(context);
    if (options.mode === "operators_only" && !options.operator) {
      throw new DomainError("club_creation_not_allowed");
    }
    if (options.mode === "open" || options.operator) {
      const clubContext: TenantContext = { ...context, clubId: uuidv7() };
      return this.db.withTenant(clubContext, async (tx) => {
        await accounts.requireReadyForClubsInTx(tx, me);
        const own = await accounts.ownAccountInTx(tx, me);
        const created = await this.createClubInTx(
          tx,
          clubContext,
          data,
          me,
          null,
          own?.email ?? null,
        );
        await this.setup?.openInTx(tx, clubContext.clubId);
        return created;
      });
    }
    if (!isSupportedCountry(data.country)) throw new DomainError("unsupported_country");
    return this.db.withActor(context, async (tx) => {
      await accounts.requireReadyForClubsInTx(tx, me);
      // A chosen type must be active now; the default is decided on approval.
      if (data.clubTypeId)
        await this.clubTypes.typeForNewClubInTx(tx, data.clubTypeId, data.country);
      let request: ClubCreationRequest;
      try {
        request = await repo.insertRequest(tx, {
          requestedByPersonId: me,
          name: data.name,
          shortName: data.shortName ?? null,
          slug: data.slug,
          country: data.country,
          defaultLocale: data.defaultLocale ?? null,
          timeZone: data.timeZone ?? null,
          currency: data.currency ?? null,
          joinPolicy: data.joinPolicy ?? null,
          organizationNumber: data.organizationNumber ?? null,
          administratorEmails: administratorsToInvite(data),
          clubTypeId: data.clubTypeId ?? null,
        });
      } catch (error) {
        if (isUniqueViolation(error, "club_creation_requests_pending_unique")) {
          throw new DomainError("creation_request_exists");
        }
        throw error;
      }
      await audit.record(tx, {
        action: "club.creation.requested",
        resourceType: "club_creation_request",
        resourceId: request.id,
      });
      return { request };
    });
  }

  myCreationRequests(context: ActorContext): Promise<ClubCreationRequest[]> {
    return this.db.withActor(context, (tx) => repo.requestsOf(tx, actorPersonId(context)));
  }

  /** The operators' queue (operator context: app.is_platform_operator()). */
  creationRequests(
    context: ActorContext,
    status: ClubCreationRequestStatus,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: ClubCreationRequest[]; nextCursor: string | null }> {
    return this.db.withActor(context, async (tx) => {
      const result = await repo.requestsPage(tx, status, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      if (!result.cursorFound) throw new DomainError("invalid_cursor");
      const items = result.items.slice(0, page.limit);
      return { items, nextCursor: result.items.length > page.limit ? items.at(-1)!.id : null };
    });
  }

  /** An operator approves (creates the club with the requester as manager) or rejects. */
  /** How many ask for a club and wait, for the operators' first page (P3.26). */
  async pendingRequestsInTx(tx: Tx): Promise<number> {
    return repo.countPendingRequests(tx);
  }

  async decideCreation(
    context: ActorContext,
    requestId: string,
    decision: {
      decision: "approve" | "reject";
      message?: string | undefined;
      reason?: string | undefined;
    },
  ): Promise<ClubCreationRequest> {
    const me = actorPersonId(context);
    const request = await this.db.withActor(context, (tx) => repo.lockRequest(tx, requestId));
    if (!request) throw new DomainError("not_found");
    if (request.status !== "pending") throw new DomainError("invalid_input");
    const decide = async (tx: Tx, clubId: string | null) => {
      const status: ClubCreationRequestStatus = clubId ? "approved" : "rejected";
      const locked = await repo.lockRequest(tx, requestId);
      if (locked?.status !== "pending") throw new DomainError("invalid_input");
      // What the applicant reads is what the new club's log says too.
      if (decision.message) await operatorActions.explain(tx, { explanation: decision.message });
      await repo.decideRequest(tx, requestId, {
        status,
        decidedByPersonId: me,
        decisionMessage: decision.message ?? null,
        createdClubId: clubId,
      });
      await audit.record(tx, {
        action: clubId ? "club.creation.approved" : "club.creation.rejected",
        resourceType: "club_creation_request",
        resourceId: requestId,
        changedFields: ["status", "decided_at", "club_id"],
      });
      await operatorActions.record(tx, {
        action: clubId ? "club.creation.approved" : "club.creation.rejected",
        resourceType: "club_creation_request",
        resourceId: requestId,
        // The answer to the applicant says why, when there is no other reason.
        reason: decision.reason ?? decision.message,
        explanation: decision.message,
      });
      await outbox.publish(tx, "club_creation_request.decided", { requestId });
      return {
        ...locked,
        status,
        createdClubId: clubId,
        decidedByPersonId: me,
        decisionMessage: decision.message ?? null,
        decidedAt: new Date(),
      };
    };
    if (decision.decision === "reject") {
      return this.db.withActor(context, (tx) => decide(tx, null));
    }
    const clubContext: TenantContext = { ...context, clubId: uuidv7() };
    return this.db.withTenant(clubContext, async (tx) => {
      await this.createClubInTx(
        tx,
        clubContext,
        {
          name: request.name,
          shortName: request.shortName,
          slug: request.slug,
          country: request.country,
          ...(request.defaultLocale ? { defaultLocale: request.defaultLocale } : {}),
          ...(request.timeZone ? { timeZone: request.timeZone } : {}),
          ...(request.currency ? { currency: request.currency } : {}),
          ...(request.joinPolicy ? { joinPolicy: request.joinPolicy } : {}),
          organizationNumber: request.organizationNumber,
          administratorEmails: administratorsToInvite(request),
          // A type deactivated since the request falls back to the default.
          ...(request.clubTypeId &&
          (await this.clubTypes
            .typeForNewClubInTx(tx, request.clubTypeId, request.country)
            .then(() => true)
            .catch(() => false))
            ? { clubTypeId: request.clubTypeId }
            : {}),
        },
        request.requestedByPersonId,
      );
      await this.setup?.openInTx(tx, clubContext.clubId);
      return decide(tx, clubContext.clubId);
    });
  }

  // --- Club managers ---------------------------------------------------------

  managers(context: TenantContext): Promise<{ personId: string; validFrom: Date }[]> {
    return this.roles.managers(context);
  }

  /** Appoints an active member as an additional manager. */
  appointManager(context: TenantContext, personId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await this.clubs.lockClubInTx(tx, context.clubId);
      if (!(await this.memberships.isMemberInTx(tx, context.clubId, personId))) {
        throw new DomainError("not_a_member");
      }
      await this.roles.assignRoleInTx(tx, context, personId, "club_manager");
      await outbox.publish(tx, "club.manager.changed", {
        clubId: context.clubId,
        personId,
        change: "appointed",
      });
    });
  }

  /** Removes a manager, or the acting manager steps down; never the last one. */
  removeManager(context: TenantContext, personId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await this.roles.endManagerInTx(tx, context, personId);
      await outbox.publish(tx, "club.manager.changed", {
        clubId: context.clubId,
        personId,
        change: "removed",
      });
    });
  }

  /** Proposes a successor, who must be an active member (the role moves when they accept). */
  async proposeHandover(context: TenantContext, toPersonId: string): Promise<Handover> {
    const member = await this.db.withTenant(context, (tx) =>
      this.memberships.isMemberInTx(tx, context.clubId, toPersonId),
    );
    if (!member) throw new DomainError("not_a_member");
    return this.roles.proposeHandover(context, toPersonId);
  }

  /** Recovery: the board chair claims the role of a club without managers. */
  claimManager(context: TenantContext): Promise<void> {
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      await this.roles.recoverManagerInTx(tx, context, me, { by: "chair" });
      await outbox.publish(tx, "club.manager.changed", {
        clubId: context.clubId,
        personId: me,
        change: "claimed",
      });
    });
  }

  /** Recovery: an operator appoints a member on the club's documented request. */
  reassignManager(
    context: TenantContext,
    personId: string,
    { reason, explanation }: OperatorNote,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await operatorActions.explain(tx, { explanation });
      if (!(await this.memberships.isMemberInTx(tx, context.clubId, personId))) {
        throw new DomainError("not_a_member");
      }
      if (personId === actorPersonId(context)) throw new DomainError("operator_not_self");
      await this.roles.recoverManagerInTx(tx, context, personId, { by: "operator", reason });
      await operatorActions.record(tx, {
        action: "club.manager.reassigned",
        resourceType: "club",
        resourceId: context.clubId,
        reason,
        explanation,
      });
      await outbox.publish(tx, "club.manager.changed", {
        clubId: context.clubId,
        personId,
        change: "reassigned",
      });
    });
  }
}
