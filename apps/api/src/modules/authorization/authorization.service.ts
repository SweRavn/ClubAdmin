// SPDX-License-Identifier: AGPL-3.0-only
// The policy engine (ADR 0006). The AuthGuard calls it for every
// authenticated request: forRequest loads the actor (relationship set, from
// Valkey or one query) and resolves X-On-Behalf-Of; authorize loads the
// endpoint's resource scope and evaluates the endpoint's policy.
//
// Denials (docs/api/problems.md): 404 when the actor has no relationship with
// the resource's club, the resource does not exist, or it is a person (a
// person's existence is itself information); 403 otherwise.

import type { ActorContext, Database } from "@laganda/db";
import {
  type GroupKind,
  isOperatorPermission,
  isUuid,
  ON_BEHALF_OF_HEADER,
  type Permission,
} from "@laganda/shared";
import type { FastifyRequest } from "fastify";

import type { Principal } from "../../platform/http/principal.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import {
  canManageAnnouncement,
  canReadBookingRequest,
  canReadCashDesk,
  canReadChat,
  canReadDocuments,
  canReadEvent,
  canReadGroupActivities,
  canReadProgramme,
  canReadPublicPost,
  policyFor,
  seesCalledUp,
} from "./authorization.policy.ts";
import { permits } from "./authorization.policy.ts";
import {
  type GroupScopeRow,
  loadActivityScope,
  loadAnnouncementScope,
  loadBookingRequestScope,
  loadCashDeskScope,
  loadChatScope,
  loadDocumentScope,
  loadEventScope,
  loadFamilyResourcePerson,
  loadGroupScope,
  loadGroupScopes,
  loadGroupsOfPeople,
  loadHandoverScope,
  loadInvoiceScope,
  loadPaymentRequestScope,
  loadPaymentScope,
  loadPersonInClub,
  loadPrivacyCaseScope,
  loadProgrammeScope,
  loadProgrammeTemplateScope,
  loadPublicPostScope,
  loadRelationshipSet,
  loadSuspensionScope,
} from "./authorization.repository.ts";
import type { AuthorizationCache } from "./authorization-cache.ts";
import type {
  ActivityResource,
  AnnouncementResource,
  BookingRequestResource,
  CashDeskResource,
  ChatResource,
  ClubCreationMode,
  ClubResource,
  DocumentResource,
  EventResource,
  FolderResource,
  GroupResource,
  HandoverResource,
  InvoiceResource,
  PaymentRequestResource,
  PaymentResource,
  PersonResource,
  PrivacyCaseResource,
  ProgrammeResource,
  ProgrammeTemplateResource,
  PublicPostResource,
  Resource,
  ResourceKind,
  SuspensionResource,
} from "./policy.ts";
import { Actor, type GroupRef, type RelationshipSet } from "./relationship-set.ts";
import { type RequestAuthorization, tenantContext } from "./request-authorization.ts";

/** A group's ancestors from its scope (none when the actor cannot see it). */
const leadingRef = (scope: GroupScopeRow | null) => ({
  ancestorIds: scope?.ancestorIds ?? [],
  leadingAncestorIds: scope?.leadingAncestorIds ?? [],
});

const header = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

const param = (request: FastifyRequest, name: string): string | undefined => {
  const value = (request.params as Record<string, unknown> | undefined)?.[name];
  return typeof value === "string" ? value : undefined;
};

const queryParam = (request: FastifyRequest, name: string): string | undefined => {
  const value = (request.query as Record<string, unknown> | undefined)?.[name];
  return typeof value === "string" && value !== "" ? value : undefined;
};

export class AuthorizationService {
  private readonly db: Database;
  private readonly cache: AuthorizationCache;
  private readonly clubCreation: ClubCreationMode;

  constructor(
    db: Database,
    cache: AuthorizationCache,
    options: { clubCreation: ClubCreationMode } = { clubCreation: "operators_only" },
  ) {
    this.db = db;
    this.cache = cache;
    this.clubCreation = options.clubCreation;
  }

  /** The person's relationship set: Valkey (current version) or one query. */
  relationshipSet(personId: string, requestId: string | null = null): Promise<RelationshipSet> {
    return this.cache.relationshipSet(personId, () =>
      this.db.withActor({ actorKind: "person", personId, requestId }, (tx) =>
        loadRelationshipSet(tx, personId),
      ),
    );
  }

  async forRequest(request: FastifyRequest, principal: Principal): Promise<RequestAuthorization> {
    const set = await this.relationshipSet(principal.personId, request.id);
    const options = { principalPersonId: principal.personId, mfa: principal.mfa };
    const onBehalfOf = header(request, ON_BEHALF_OF_HEADER);
    let actor = Actor.of(set, options);
    if (onBehalfOf !== undefined) {
      if (!isUuid(onBehalfOf)) throw new ProblemError("bad-request", { detail: "on_behalf_of" });
      const ward = Actor.onBehalfOf(set, onBehalfOf, options);
      if (!ward) throw new ProblemError("forbidden", { detail: "not_guardian_with_act_on_behalf" });
      actor = ward;
    }
    return {
      principal,
      actor,
      context: {
        actorKind: "person",
        personId: principal.personId,
        onBehalfOf: actor.onBehalfOf,
        requestId: request.id,
      },
      resource: null,
      protectedSets: new Map(),
      authzVersion: set.version ?? "0",
    };
  }

  /**
   * A person's authorization outside a request, for jobs that present people
   * as that person would see them (the "download my data" file, P1.8b).
   */
  async forPerson(personId: string, requestId: string): Promise<RequestAuthorization> {
    const set = await this.relationshipSet(personId, requestId);
    const actor = Actor.of(set, { principalPersonId: personId, mfa: false });
    return {
      principal: {
        accountId: null,
        personId,
        mfa: false,
        authTime: null,
        sessionId: null,
        dev: false,
      },
      actor,
      context: { actorKind: "person", personId, onBehalfOf: actor.onBehalfOf, requestId },
      resource: null,
      protectedSets: new Map(),
    };
  }

  /**
   * Groups of a club as policy references (with ancestors and whether they
   * are archived), for decisions about more groups than the route's resource
   * (a joint activity names several). Groups outside the club, or that the
   * actor cannot see, are left out.
   */
  groupRefs(
    authorization: RequestAuthorization,
    clubId: string,
    groupIds: readonly string[],
  ): Promise<(GroupRef & { archived: boolean; groupKind: GroupKind })[]> {
    return this.db.withActor(authorization.context, async (tx) => {
      const refs = await Promise.all(
        [...new Set(groupIds)].map(async (groupId) => {
          const scope = await loadGroupScope(tx, groupId);
          return scope?.clubId === clubId
            ? [
                {
                  clubId,
                  groupId,
                  ancestorIds: scope.ancestorIds,
                  leadingAncestorIds: scope.leadingAncestorIds,
                  groupKind: scope.groupKind,
                  archived: scope.archived,
                },
              ]
            : [];
        }),
      );
      return refs.flat();
    });
  }

  /** Checks the permission on the request's resource; on success stores the resource. */
  async authorize(
    authorization: RequestAuthorization,
    permission: Permission,
    request: FastifyRequest,
  ): Promise<void> {
    const policy = policyFor(permission);
    // EndpointRegistry refuses to start with an unknown permission; deny anyway.
    if (!policy) throw new ProblemError("forbidden");
    const resource = await this.loadResource(policy.resource, authorization, request);
    const context = { actor: authorization.actor, resource };
    if (!policy.allows(context)) {
      // An operator is told no; to others the console and the club do not exist.
      throw new ProblemError(
        isOperatorPermission(permission) && authorization.actor.isOperator()
          ? "forbidden"
          : this.denial(authorization.actor, resource),
      );
    }
    if (policy.requiresMfa(context) && !authorization.actor.mfa) {
      throw new ProblemError("mfa-required", { detail: "mfa_required" });
    }
    authorization.resource = resource;
  }

  private denial(actor: Actor, resource: Resource): "not-found" | "forbidden" {
    if (resource.kind === "platform") return "forbidden";
    if (resource.kind === "person" || resource.kind === "handover") return "not-found";
    if (resource.kind === "activity") {
      return resource.groups.some((g) => canReadGroupActivities(actor, g)) ||
        seesCalledUp(actor, resource)
        ? "forbidden"
        : "not-found";
    }
    if (resource.kind === "event") {
      return canReadEvent(actor, resource) ? "forbidden" : "not-found";
    }
    // Closed chats do not exist for those who may not read them.
    if (resource.kind === "chat") return canReadChat(actor, resource) ? "forbidden" : "not-found";
    // Folders and files outside one's audience do not exist (P2.2).
    if (resource.kind === "folder" || resource.kind === "document") {
      return canReadDocuments(actor, resource) ? "forbidden" : "not-found";
    }
    // Announcements outside one's audience do not exist (P2.3).
    if (resource.kind === "announcement") {
      return resource.inAudience || canManageAnnouncement(actor, resource)
        ? "forbidden"
        : "not-found";
    }
    // Someone else's payments do not exist, except for those who follow the club's (P3.6).
    if (resource.kind === "payment_request" || resource.kind === "payment") {
      return actor.holds("club.payments.read", resource.clubId) ||
        actor.holds("club.payments.manage", resource.clubId)
        ? "forbidden"
        : "not-found";
    }
    // Someone else's invoices do not exist, except for those who follow the club's fees (P3.7).
    if (resource.kind === "invoice") {
      return actor.holds("club.fees.read", resource.clubId) ||
        actor.holds("club.fees.manage", resource.clubId)
        ? "forbidden"
        : "not-found";
    }
    // A desk one may not read does not exist, except for the club's readers (P3.8).
    if (resource.kind === "cash_desk") {
      return canReadCashDesk(actor, resource) ? "forbidden" : "not-found";
    }
    // Requests one may not read do not exist (P3.15).
    if (resource.kind === "booking_request") {
      return canReadBookingRequest(actor, resource) ? "forbidden" : "not-found";
    }
    // Posts one may not read do not exist (P3.11 part B).
    if (resource.kind === "public_post") {
      return canReadPublicPost(actor, resource) ? "forbidden" : "not-found";
    }
    // Whether there is a case at all is told to nobody else (P3.31).
    if (resource.kind === "privacy_case") return "not-found";
    // Programmes one cannot see do not exist (P2.9).
    if (resource.kind === "programme") {
      return canReadProgramme(actor, resource) ? "forbidden" : "not-found";
    }
    return actor.hasClubRelationship(resource.clubId) ? "forbidden" : "not-found";
  }

  private loadResource(
    kind: ResourceKind,
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<Resource> {
    switch (kind) {
      case "platform":
        return Promise.resolve({ kind: "platform", clubCreation: this.clubCreation });
      case "club":
        return Promise.resolve(this.clubResource(request));
      case "group":
        return this.groupResource(authorization, request);
      case "person":
        return this.personResource(authorization, request);
      case "handover":
        return this.handoverResource(authorization, request);
      case "activity":
        return this.activityResource(authorization, request);
      case "event":
        return this.eventResource(authorization, request);
      case "administrator_suspension":
        return this.suspensionResource(request);
      case "chat":
        return this.chatResource(authorization, request);
      case "folder":
        return this.archiveResource(authorization, request, "folder");
      case "document":
        return this.archiveResource(authorization, request, "document");
      case "announcement":
        return this.announcementResource(authorization, request);
      case "programme":
        return this.programmeResource(request);
      case "programme_template":
        return this.programmeTemplateResource(request);
      case "payment_request":
        return this.paymentRequestResource(request);
      case "payment":
        return this.paymentResource(request);
      case "invoice":
        return this.invoiceResource(request);
      case "cash_desk":
        return this.cashDeskResource(request);
      case "booking_request":
        return this.bookingRequestResource(authorization, request);
      case "public_post":
        return this.publicPostResource(authorization, request);
      case "privacy_case":
        return this.privacyCaseResource(request);
    }
  }

  /** A question about personal data within :clubId (P3.31): who asked and who gets it. */
  private privacyCaseResource(request: FastifyRequest): Promise<PrivacyCaseResource> {
    const { clubId } = this.clubResource(request);
    const caseId = param(request, "caseId");
    if (!caseId || !isUuid(caseId)) throw new ProblemError("not-found");
    return this.db.withSystem("authz:privacy-cases", { clubId }, async (tx) => {
      const scope = await loadPrivacyCaseScope(tx, clubId, caseId);
      if (!scope) throw new ProblemError("not-found");
      return { kind: "privacy_case" as const, clubId, caseId, ...scope };
    });
  }

  /** A payment request within :clubId (P3.6): who it is for and who pays. */
  private paymentRequestResource(request: FastifyRequest): Promise<PaymentRequestResource> {
    const { clubId } = this.clubResource(request);
    const requestId = param(request, "requestId");
    if (!requestId || !isUuid(requestId)) throw new ProblemError("not-found");
    return this.db.withSystem("authz:payment-requests", { clubId }, async (tx) => {
      const scope = await loadPaymentRequestScope(tx, clubId, requestId);
      if (!scope) throw new ProblemError("not-found");
      return { kind: "payment_request" as const, clubId, requestId, ...scope };
    });
  }

  /** A payment within :clubId (P3.6) with its request's people. */
  private paymentResource(request: FastifyRequest): Promise<PaymentResource> {
    const { clubId } = this.clubResource(request);
    const paymentId = param(request, "paymentId");
    if (!paymentId || !isUuid(paymentId)) throw new ProblemError("not-found");
    return this.db.withSystem("authz:payments", { clubId }, async (tx) => {
      const scope = await loadPaymentScope(tx, clubId, paymentId);
      if (!scope) throw new ProblemError("not-found");
      return { kind: "payment" as const, clubId, paymentId, ...scope };
    });
  }

  /** An invoice within :clubId (P3.7) with its payer and the people on it. */
  private invoiceResource(request: FastifyRequest): Promise<InvoiceResource> {
    const { clubId } = this.clubResource(request);
    const invoiceId = param(request, "invoiceId");
    if (!invoiceId || !isUuid(invoiceId)) throw new ProblemError("not-found");
    return this.db.withSystem("authz:invoices", { clubId }, async (tx) => {
      const scope = await loadInvoiceScope(tx, clubId, invoiceId);
      if (!scope) throw new ProblemError("not-found");
      return { kind: "invoice" as const, clubId, invoiceId, ...scope };
    });
  }

  /** A team cash desk (P3.8): :deskId within :clubId, or the desk of :groupId. */
  private cashDeskResource(request: FastifyRequest): Promise<CashDeskResource> {
    const { clubId } = this.clubResource(request);
    const deskId = param(request, "deskId");
    const groupId = param(request, "groupId");
    const by = deskId !== undefined ? { deskId } : groupId !== undefined ? { groupId } : null;
    if (!by || !isUuid(deskId ?? groupId ?? "")) throw new ProblemError("not-found");
    return this.db.withSystem("authz:cash-desks", { clubId }, async (tx) => {
      const scope = await loadCashDeskScope(tx, clubId, by);
      if (!scope) throw new ProblemError("not-found");
      return { kind: "cash_desk" as const, clubId, ...scope };
    });
  }

  /** A booking request (P3.15): :bookingRequestId, or the request of :bookingId. */
  private bookingRequestResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<BookingRequestResource> {
    const requestId = param(request, "bookingRequestId");
    const bookingId = param(request, "bookingId");
    const by = requestId ? { requestId } : bookingId ? { bookingId } : null;
    if (!by || !isUuid(requestId ?? bookingId ?? "")) throw new ProblemError("not-found");
    return this.db.withActor(authorization.context, async (tx) => {
      const scope = await loadBookingRequestScope(tx, by);
      if (!scope) throw new ProblemError("not-found");
      const { clubId, groupId } = scope;
      return {
        kind: "booking_request" as const,
        clubId,
        requestId: scope.requestId,
        renterPersonId: scope.renterPersonId,
        group: groupId
          ? { clubId, groupId, ...leadingRef(await loadGroupScope(tx, groupId)) }
          : null,
      };
    });
  }

  /** A post on a club's public page (P3.11 part B) by :postId, with its team. */
  private publicPostResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<PublicPostResource> {
    const postId = param(request, "postId");
    if (!postId || !isUuid(postId)) throw new ProblemError("not-found");
    return this.db.withActor(authorization.context, async (tx) => {
      const scope = await loadPublicPostScope(tx, postId);
      if (!scope) throw new ProblemError("not-found");
      const { clubId, groupId, authorPersonId } = scope;
      return {
        kind: "public_post" as const,
        clubId,
        postId,
        authorPersonId,
        group: groupId
          ? { clubId, groupId, ...leadingRef(await loadGroupScope(tx, groupId)) }
          : null,
      };
    });
  }

  /** A programme within :clubId (P2.9) with its groups and their ancestors. */
  private async programmeResource(request: FastifyRequest): Promise<ProgrammeResource> {
    const { clubId } = this.clubResource(request);
    const programmeId = param(request, "programmeId");
    if (!programmeId || !isUuid(programmeId)) throw new ProblemError("not-found");
    return this.db.withSystem("authz:programmes", { clubId }, async (tx) => {
      const groupIds = await loadProgrammeScope(tx, programmeId);
      if (!groupIds) throw new ProblemError("not-found");
      const ancestors = await loadGroupScopes(tx, groupIds);
      return {
        kind: "programme" as const,
        clubId,
        programmeId,
        groups: groupIds.map((groupId) => ({
          clubId,
          groupId,
          ancestorIds: ancestors.get(groupId)?.ancestorIds ?? [],
          leadingAncestorIds: ancestors.get(groupId)?.leadingAncestorIds ?? [],
        })),
      };
    });
  }

  /** A programme template within :clubId (P2.9): its group, if any. */
  private async programmeTemplateResource(
    request: FastifyRequest,
  ): Promise<ProgrammeTemplateResource> {
    const { clubId } = this.clubResource(request);
    const templateId = param(request, "templateId");
    if (!templateId || !isUuid(templateId)) throw new ProblemError("not-found");
    return this.db.withSystem("authz:programme-templates", { clubId }, async (tx) => {
      const scope = await loadProgrammeTemplateScope(tx, templateId);
      if (!scope) throw new ProblemError("not-found");
      let group: GroupRef | null = null;
      if (scope.groupId) {
        const ancestors = await loadGroupScopes(tx, [scope.groupId]);
        group = {
          clubId,
          groupId: scope.groupId,
          ancestorIds: ancestors.get(scope.groupId)?.ancestorIds ?? [],
          leadingAncestorIds: ancestors.get(scope.groupId)?.leadingAncestorIds ?? [],
        };
      }
      return { kind: "programme_template" as const, clubId, templateId, group };
    });
  }

  /** An announcement within :clubId (P2.3): its group, writer and whether the actor reads it. */
  private async announcementResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<AnnouncementResource> {
    const { clubId } = this.clubResource(request);
    const announcementId = param(request, "announcementId");
    if (!announcementId || !isUuid(announcementId)) throw new ProblemError("not-found");
    const personId = authorization.actor.personId;
    return this.db.withSystem("authz:announcements", { clubId }, async (tx) => {
      const scope = await loadAnnouncementScope(tx, announcementId, personId);
      if (!scope) throw new ProblemError("not-found");
      let group: GroupRef | null = null;
      if (scope.groupId) {
        const ancestors = await loadGroupScopes(tx, [scope.groupId]);
        group = {
          clubId,
          groupId: scope.groupId,
          ancestorIds: ancestors.get(scope.groupId)?.ancestorIds ?? [],
          leadingAncestorIds: ancestors.get(scope.groupId)?.leadingAncestorIds ?? [],
        };
      }
      return {
        kind: "announcement",
        clubId,
        announcementId,
        group,
        inAudience: scope.inAudience,
        createdByPersonId: scope.createdByPersonId,
      };
    });
  }

  /** A folder or file of the archive within :clubId (P2.2): its group and audience. */
  private archiveResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
    kind: "folder",
  ): Promise<FolderResource>;
  private archiveResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
    kind: "document",
  ): Promise<DocumentResource>;
  private async archiveResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
    kind: "folder" | "document",
  ): Promise<FolderResource | DocumentResource> {
    const { clubId } = this.clubResource(request);
    const id = param(request, kind === "folder" ? "folderId" : "documentId");
    if (!id || !isUuid(id)) throw new ProblemError("not-found");
    return kind === "folder"
      ? this.folderResourceOf(authorization.actor, clubId, id)
      : this.documentResourceOf(authorization.actor, clubId, id);
  }

  /** A folder as a resource outside the route (a move's target); not-found if missing. */
  async folderResourceOf(actor: Actor, clubId: string, folderId: string): Promise<FolderResource> {
    const scope = await this.archiveScope(clubId, { folderId }, actor.personId);
    return {
      kind: "folder",
      clubId,
      folderId,
      group: scope.group,
      inAudience: scope.inAudience,
    };
  }

  async documentResourceOf(
    actor: Actor,
    clubId: string,
    documentId: string,
  ): Promise<DocumentResource> {
    const scope = await this.archiveScope(clubId, { documentId }, actor.personId);
    return {
      kind: "document",
      clubId,
      documentId,
      folderId: scope.folderId,
      group: scope.group,
      inAudience: scope.inAudience,
    };
  }

  private archiveScope(
    clubId: string,
    ids: { folderId: string } | { documentId: string },
    personId: string,
  ): Promise<{ folderId: string; group: GroupRef | null; inAudience: boolean }> {
    return this.db.withSystem("authz:documents", { clubId }, async (tx) => {
      const scope = await loadDocumentScope(tx, ids, personId);
      if (!scope) throw new ProblemError("not-found");
      if (!scope.groupId)
        return { folderId: scope.folderId, group: null, inAudience: scope.inAudience };
      const ancestors = await loadGroupScopes(tx, [scope.groupId]);
      return {
        folderId: scope.folderId,
        group: {
          clubId,
          groupId: scope.groupId,
          ancestorIds: ancestors.get(scope.groupId)?.ancestorIds ?? [],
          leadingAncestorIds: ancestors.get(scope.groupId)?.leadingAncestorIds ?? [],
        },
        inAudience: scope.inAudience,
      };
    });
  }

  /**
   * A chat within :clubId (P2.1): its scope, its groups with their
   * ancestors, and the actor's and their wards' memberships (system read in
   * the club; IDs only).
   */
  private async chatResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<ChatResource> {
    const { clubId } = this.clubResource(request);
    const chatId = param(request, "chatId");
    if (!chatId || !isUuid(chatId)) throw new ProblemError("not-found");
    return this.chatResourceOf(authorization.actor, clubId, chatId);
  }

  /** A chat as a resource outside a request (the real-time connection); not-found if missing. */
  async chatResourceOf(actor: Actor, clubId: string, chatId: string): Promise<ChatResource> {
    const wards = actor.onBehalfOf
      ? []
      : actor.relationships.wards
          .filter((w) => actor.isFullGuardianOf(w.personId))
          .map((w) => w.personId);
    return this.db.withSystem("authz:chat", { clubId }, async (tx) => {
      const scope = await loadChatScope(tx, chatId, [actor.personId, ...wards]);
      if (!scope) throw new ProblemError("not-found");
      const ancestors = await loadGroupScopes(tx, scope.groupIds);
      const own = scope.members.find((m) => m.personId === actor.personId);
      return {
        kind: "chat" as const,
        clubId,
        chatId,
        chatKind: scope.chatKind,
        visibility: scope.visibility,
        archived: scope.archived,
        createdByPersonId: scope.createdByPersonId,
        defaultForGroupId: scope.defaultForGroupId,
        leadersOfGroupId: scope.leadersOfGroupId,
        groups: scope.groupIds.map((groupId) => ({
          clubId,
          groupId,
          ancestorIds: ancestors.get(groupId)?.ancestorIds ?? [],
          leadingAncestorIds: ancestors.get(groupId)?.leadingAncestorIds ?? [],
        })),
        membership: own ? own.status : null,
        wardMembers: scope.members
          .filter((m) => m.personId !== actor.personId && m.status === "active")
          .map((m) => m.personId),
        hasChildren: scope.hasChildren,
      };
    });
  }

  /** A suspension request with the club's number of administrators (P1.15 A3). */
  private async suspensionResource(request: FastifyRequest): Promise<SuspensionResource> {
    const { clubId } = this.clubResource(request);
    const suspensionId = param(request, "suspensionId");
    if (!suspensionId || !isUuid(suspensionId)) throw new ProblemError("not-found");
    const scope = await this.db.withSystem("authz:suspension", { clubId }, (tx) =>
      loadSuspensionScope(tx, clubId, suspensionId),
    );
    if (!scope) throw new ProblemError("not-found");
    return { kind: "administrator_suspension", clubId, suspensionId, ...scope };
  }

  /**
   * An activity or series with its groups and their ancestors. The scope is
   * read without the club's context (insider_read: people related to the
   * club; IDs only); groups the actor cannot see keep no ancestors, so only
   * direct relations count.
   */
  private async activityResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<ActivityResource> {
    const activityId = param(request, "activityId");
    const seriesId = param(request, "seriesId");
    const id = activityId ?? seriesId;
    if (!id || !isUuid(id)) throw new ProblemError("not-found");
    return this.activityById(authorization, activityId ? { activityId } : { seriesId: seriesId! });
  }

  private async activityById(
    authorization: RequestAuthorization,
    key: { activityId: string } | { seriesId: string },
  ): Promise<ActivityResource> {
    return this.db.withActor(authorization.context, async (tx) => {
      const scope = await loadActivityScope(tx, key);
      if (!scope) throw new ProblemError("not-found");
      const groups = await Promise.all(
        scope.groupIds.map(async (groupId) => ({
          clubId: scope.clubId,
          groupId,
          ...leadingRef(await loadGroupScope(tx, groupId)),
        })),
      );
      return { kind: "activity" as const, clubId: scope.clubId, groups, calledUp: scope.calledUp };
    });
  }

  /**
   * Refuses unless the caller may edit a meeting named in the request's body
   * (an activity or an event), as its own endpoints would: 404 when they do
   * not see it, else 403. For another module's action that writes on its
   * agenda (adopting a budget there, P3.10).
   */
  async requireMeetingEdit(
    authorization: RequestAuthorization,
    meeting: { kind: "activity" | "event"; id: string },
  ): Promise<void> {
    const { actor } = authorization;
    if (meeting.kind === "event") {
      const event = await this.eventById(authorization, meeting.id);
      if (permits(actor, "event.manage", event)) return;
      throw new ProblemError(canReadEvent(actor, event) ? "forbidden" : "not-found");
    }
    const activity = await this.activityById(authorization, { activityId: meeting.id });
    if (permits(actor, "activity.manage", activity)) return;
    throw new ProblemError(permits(actor, "activity.read", activity) ? "forbidden" : "not-found");
  }

  /** An event with its audience groups and their ancestors (insider_read, IDs only). */
  private async eventResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<EventResource> {
    const eventId = param(request, "eventId");
    if (!eventId || !isUuid(eventId)) throw new ProblemError("not-found");
    return this.eventById(authorization, eventId);
  }

  private async eventById(
    authorization: RequestAuthorization,
    eventId: string,
  ): Promise<EventResource> {
    return this.db.withActor(authorization.context, async (tx) => {
      const scope = await loadEventScope(tx, eventId);
      if (!scope) throw new ProblemError("not-found");
      const groups = await Promise.all(
        scope.groupIds.map(async (groupId) => ({
          clubId: scope.clubId,
          groupId,
          ...leadingRef(await loadGroupScope(tx, groupId)),
        })),
      );
      return {
        kind: "event" as const,
        clubId: scope.clubId,
        audience: scope.audience,
        status: scope.status,
        groups,
      };
    });
  }

  /** Hand-overs are readable only by their two parties (RLS, own_relationships). */
  private async handoverResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<HandoverResource> {
    const handoverId = param(request, "handoverId");
    if (!handoverId || !isUuid(handoverId)) throw new ProblemError("not-found");
    const scope = await this.db.withActor(authorization.context, (tx) =>
      loadHandoverScope(tx, handoverId),
    );
    if (!scope) throw new ProblemError("not-found");
    return { kind: "handover", handoverId, ...scope };
  }

  private clubResource(request: FastifyRequest): ClubResource {
    const clubId = param(request, "clubId");
    if (!clubId || !isUuid(clubId)) throw new ProblemError("not-found");
    return { kind: "club", clubId };
  }

  /**
   * A group as a resource outside a request (calendar feeds act as their
   * owner, P1.11); null when the context cannot see it.
   */
  async groupResourceOf(context: ActorContext, groupId: string): Promise<GroupResource | null> {
    const scope = await this.db.withActor(context, (tx) => loadGroupScope(tx, groupId));
    return scope ? { kind: "group", groupId, ...scope } : null;
  }

  /** Several groups as resources (one statement); groups the context cannot see are left out. */
  async groupResourcesOf(
    context: ActorContext,
    groupIds: readonly string[],
  ): Promise<Map<string, GroupResource>> {
    const scopes = await this.db.withActor(context, (tx) => loadGroupScopes(tx, groupIds));
    return new Map(
      [...scopes].map(([groupId, scope]) => [groupId, { kind: "group", groupId, ...scope }]),
    );
  }

  private async groupResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<GroupResource> {
    const groupId = param(request, "groupId");
    if (!groupId || !isUuid(groupId)) throw new ProblemError("not-found");
    // Groups are visible only to people related to their club (RLS).
    const scope = await this.db.withActor(authorization.context, (tx) =>
      loadGroupScope(tx, groupId),
    );
    if (!scope) throw new ProblemError("not-found");
    return { kind: "group", groupId, ...scope };
  }

  /**
   * The person of a person-scoped route: :personId, or the person behind a
   * :guardianshipId, :invitationId (the ward) or :mergeId (the kept person).
   */
  private async personIdOf(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<string> {
    const personId = param(request, "personId");
    if (personId !== undefined) {
      if (!isUuid(personId)) throw new ProblemError("not-found");
      return personId;
    }
    const keys = [
      ["guardianshipId", "guardianship"],
      ["invitationId", "invitation"],
      ["mergeId", "merge"],
    ] as const;
    for (const [name, kind] of keys) {
      const id = param(request, name);
      if (id === undefined) continue;
      if (!isUuid(id)) throw new ProblemError("not-found");
      const found = await this.db.withActor(authorization.context, (tx) =>
        loadFamilyResourcePerson(tx, kind, id),
      );
      if (!found) throw new ProblemError("not-found");
      return found;
    }
    throw new ProblemError("not-found");
  }

  private async personResource(
    authorization: RequestAuthorization,
    request: FastifyRequest,
  ): Promise<PersonResource> {
    const personId = await this.personIdOf(authorization, request);
    const clubId = queryParam(request, "clubId") ?? null;
    if (clubId !== null && !isUuid(clubId)) throw new ProblemError("bad-request");
    const resource: PersonResource = { kind: "person", personId, clubId, inClub: null, groups: [] };
    const { actor } = authorization;
    const family = actor.isSelf(personId) || actor.isGuardianOf(personId);
    // Without a relationship with the club there is nothing to read there.
    if (clubId === null || (!family && !actor.hasClubRelationship(clubId))) return resource;
    return this.db.withTenant(tenantContext(authorization, clubId), async (tx) => {
      const inClub = await loadPersonInClub(tx, clubId, personId);
      if (!inClub) return resource;
      return { ...resource, inClub, groups: await loadGroupsOfPeople(tx, clubId, [personId]) };
    });
  }
}
