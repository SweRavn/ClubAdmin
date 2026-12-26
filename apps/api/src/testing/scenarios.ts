// SPDX-License-Identifier: AGPL-3.0-only
// The "matrix" scenario (P0.7): one person per kind of relationship, for the
// permission matrix and protected-identity tests. Written through the domain
// services like the builders; operators are created as operator tooling
// would (there is no API for it).
//
// Club A: section S > team T. manager (club manager), registrar, owner (of S,
// so of T too), coach (head coach of T), member (adult in T), child (in T,
// no login) with parent (full guardian) and relative (view_schedule only),
// protectedMember (adult in T, global protected flag); activities of T
// (a location, a match, a meeting, a weekly series). Club B: outsider
// (its manager). operator: platform operator without support access.

import { sql } from "@laganda/db";
import { addOperator, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";

import type { Group } from "../modules/groups/index.ts";
import type { Person } from "../modules/people/index.ts";
import { actor, buildClub, buildPerson, type BuiltClub, type BuiltPerson } from "./builders.ts";
import type { CoreServices } from "./services.ts";

export interface MatrixScenario {
  clubA: BuiltClub;
  clubB: BuiltClub;
  section: Group;
  team: Group;
  otherTeam: Group;
  /** An unused child group of the section (P1.6b): archived, restored and deleted in the matrix. */
  spareGroup: Group;
  manager: BuiltPerson;
  registrar: BuiltPerson;
  owner: BuiltPerson;
  coach: BuiltPerson;
  member: BuiltPerson;
  /** The member's team membership (P2.11: its jersey number). */
  memberMembershipId: string;
  protectedMember: BuiltPerson;
  parent: BuiltPerson;
  relative: BuiltPerson;
  child: Person;
  /** The child's sibling (parent's ward, member of club A, no group): target of family writes in the matrix. */
  sibling: Person;
  /** The relative's guardianship of the child (view_schedule only). */
  relativeGuardianshipId: string;
  /** Activities of team T (P1.4): a location, a match, one to delete, a weekly series and a later session of it. */
  locationId: string;
  activityId: string;
  disposableActivityId: string;
  seriesId: string;
  laterSessionId: string;
  /** Events of team T (P1.6): published, another to cancel, and a draft to delete. */
  eventId: string;
  cancelEventId: string;
  draftEventId: string;
  /**
   * Programmes (P2.9): a template of team T (from the match), one to archive,
   * a programme laid out from it and one to delete.
   */
  templateId: string;
  disposableTemplateId: string;
  programmeId: string;
  disposableProgrammeId: string;
  /**
   * Chats of team T (P2.1): a closed channel of the coach with the member and
   * the child (the parent is added by the guardian rule), an open channel of
   * the coach alone, and two of the coach's messages (to edit, to hide).
   */
  chatId: string;
  openChatId: string;
  messageId: string;
  hideMessageId: string;
  /**
   * The file archive (P2.2): team T's folder (the group's audience) with a
   * clean file (and its version) and a file to delete.
   */
  folderId: string;
  documentId: string;
  versionId: string;
  disposableDocumentId: string;
  /**
   * Announcements (P2.3): three sent by the coach to team T (one to read
   * and edit, one to withdraw, one to delete).
   */
  announcementId: string;
  withdrawAnnouncementId: string;
  deleteAnnouncementId: string;
  /**
   * Governing documents (P2.4): a series of club A for the whole club with
   * an adopted document (read and drafted again), one to archive and a draft
   * to delete. The registrar also holds the governing permissions here.
   */
  governingSeriesId: string;
  governingId: string;
  governingVersionId: string;
  archiveGoverningId: string;
  draftGoverningId: string;
  outsider: BuiltPerson;
  operator: BuiltPerson;
}

export const MATRIX_PERSONAS = [
  "manager",
  "registrar",
  "owner",
  "coach",
  "member",
  "parent",
  "relative",
  "outsider",
  "operator",
] as const;
export type MatrixPersona = (typeof MATRIX_PERSONAS)[number];

export async function buildMatrixScenario(
  s: CoreServices,
  t: TestDatabase,
): Promise<MatrixScenario> {
  // The managers do not also hold the registrar role: the matrix shows the
  // club manager's own permissions (P1.15 A2).
  const clubA = await buildClub(s, { registrar: false });
  const clubB = await buildClub(s, { registrar: false });
  const a = clubA.ctx;
  const section = await s.groups.createGroup(a, { name: "Fotboll", kind: "section" });
  const team = await s.groups.createGroup(a, {
    name: "F2016",
    kind: "team",
    parentGroupId: section.id,
  });
  const otherTeam = await s.groups.createGroup(a, { name: "P2014", kind: "team" });
  const spareGroup = await s.groups.createGroup(a, {
    name: "F2017",
    kind: "team",
    parentGroupId: section.id,
  });

  const join = async (overrides: Parameters<typeof buildPerson>[1] = {}) => {
    const person = await buildPerson(s, overrides);
    await s.memberships.addMember(a, person.id);
    return person;
  };
  const registrar = await join();
  await s.roles.assignRole(a, registrar.id, "registrar");
  const owner = await join();
  await s.groups.addOwner(a, section.id, owner.id, "club_manager");
  const coach = await join();
  await s.memberships.addToGroup(a, team.id, coach.id, "head_coach");
  const member = await join();
  const memberMembership = await s.memberships.addToGroup(a, team.id, member.id);
  const protectedMember = await join({ protectedIdentity: true });
  await s.memberships.addToGroup(a, team.id, protectedMember.id);

  const parent = await buildPerson(s);
  const { child } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Liv",
    familyName: parent.familyName,
    birthDate: "2016-05-01",
  });
  const relative = await buildPerson(s);
  const relativeGuardianship = await s.guardianships.addGuardian(actor(parent.id), {
    guardianPersonId: relative.id,
    wardPersonId: child.id,
    kind: "relative",
  });
  await s.memberships.addMember(a, child.id);
  await s.memberships.addToGroup(a, team.id, child.id);
  const { child: sibling } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Siv",
    familyName: parent.familyName,
    birthDate: "2018-02-01",
  });
  await s.memberships.addMember(a, sibling.id);

  // Activities of team T from next week on (dates relative to today, so the series is never in the past).
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const location = await s.activities.createLocation(a, { name: "Matrixhallen" });
  const match = await s.activities.createActivity(a, team.id, {
    kind: "match",
    title: "Matrix match",
    startsAt: `${day(10)}T10:00:00Z`,
    endsAt: `${day(10)}T11:30:00Z`,
    locationId: location.id,
  });
  const disposable = await s.activities.createActivity(a, team.id, {
    kind: "meeting",
    title: "Matrix meeting",
    startsAt: `${day(12)}T17:00:00Z`,
    endsAt: `${day(12)}T18:00:00Z`,
  });
  const { series } = await s.activities.createSeries(a, team.id, {
    title: "Matrix training",
    slots: [{ weekday: 3, startTime: "18:00", durationMinutes: 90 }],
    startsOn: day(7),
    endsOn: day(60),
    locationId: location.id,
  });
  const sessions = await s.activities.groupCalendar(a, team.id, {
    from: `${day(30)}T00:00:00Z`,
    to: `${day(61)}T00:00:00Z`,
    limit: 50,
  });
  const laterSession = sessions.items.find((v) => v.activity.seriesId === series.series.id)!;

  // Events of team T (P1.6): sign-up open until the day before.
  const event = (title: string, publish: boolean) =>
    s.events.createEvent(a, {
      title,
      audience: "groups",
      groupIds: [team.id],
      startsAt: `${day(20)}T09:00:00Z`,
      endsAt: `${day(20)}T16:00:00Z`,
      registrationClosesAt: `${day(19)}T20:00:00Z`,
      publish,
    });
  const matrixEvent = await event("Matrix cup", true);
  const cancelEvent = await event("Matrix camp", true);
  const draftEvent = await event("Matrix party", false);

  // Programmes (P2.9): team T's template from the match, laid out twice.
  const template = await s.programmes.createTemplate(a, {
    name: "Matrix day",
    groupId: team.id,
    source: { activityId: match.activity.id },
  });
  const disposableTemplate = await s.programmes.createTemplate(a, {
    name: "Matrix spare",
    groupId: team.id,
    source: { activityId: match.activity.id },
  });
  const programme = await s.programmes.apply(a, { templateId: template.id }, { firstDay: day(40) });
  const disposableProgramme = await s.programmes.apply(
    a,
    { templateId: template.id },
    { firstDay: day(41) },
  );

  // Chats of team T (P2.1).
  const coachCtx = { ...a, personId: coach.id };
  const chatId = await s.chat.createChannel(coachCtx, {
    name: "Matrix",
    visibility: "closed",
    memberIds: [member.id, child.id],
    everyone: false,
    groupId: team.id,
  });
  const openChatId = await s.chat.createChannel(coachCtx, {
    name: "Matrix open",
    visibility: "open",
    memberIds: [],
    everyone: false,
    groupId: team.id,
  });
  const chatResource = {
    kind: "chat" as const,
    clubId: clubA.id,
    chatId,
    chatKind: "channel" as const,
    visibility: "closed" as const,
    archived: false,
    createdByPersonId: coach.id,
    defaultForGroupId: null,
    leadersOfGroupId: null,
    groups: [{ clubId: clubA.id, groupId: team.id, ancestorIds: [section.id] }],
    membership: "active" as const,
    wardMembers: [],
    hasChildren: true,
  };
  const message = await s.chat.send(coachCtx, chatResource, { body: "Matrix message" });
  const hideMessage = await s.chat.send(coachCtx, chatResource, { body: "Matrix to hide" });

  // The file archive (P2.2): files written directly (no object storage here).
  const folderId = await s.documents.createFolder(
    coachCtx,
    { groupId: team.id },
    { name: "Matrix" },
  );
  const file = async (name: string) => {
    const documentId = uuidv7();
    const versionId = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO public.documents (id, club_id, folder_id, group_id, name, created_by_person_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [documentId, clubA.id, folderId, team.id, name, coach.id],
    );
    await t.query(
      "admin",
      `INSERT INTO public.document_versions (id, club_id, document_id, group_id, number, object_key,
         file_name, size, content_type, status, uploaded_by_person_id, uploaded_at, scanned_at)
       VALUES ($1, $2, $3, $4, 1, $5, $6, 10, 'application/pdf', 'clean', $7, now(), now())`,
      [
        versionId,
        clubA.id,
        documentId,
        team.id,
        `documents/${clubA.id}/${documentId}/${versionId}`,
        `${name}.pdf`,
        coach.id,
      ],
    );
    await t.query("admin", "UPDATE public.documents SET current_version_id = $1 WHERE id = $2", [
      versionId,
      documentId,
    ]);
    return { documentId, versionId };
  };
  const document = await file("Matrix schedule");
  const disposableDocument = await file("Matrix old");

  // Announcements (P2.3): sent by the coach to team T, on the board only.
  const announce = (title: string) =>
    s.announcements.create(
      coachCtx,
      { groupId: team.id },
      {
        title,
        body: "Matrix",
        channels: ["board"],
        important: false,
        send: true,
      },
    );
  const announcementId = await announce("Matrix notice");
  const withdrawAnnouncementId = await announce("Matrix withdraw");
  const deleteAnnouncementId = await announce("Matrix delete");

  // Governing documents (P2.4): the registrar drafts and adopts in club A.
  await t.query(
    "admin",
    `INSERT INTO role_permissions (club_id, role_id, permission)
     SELECT r.club_id, r.id, p FROM roles r,
       unnest(ARRAY['club.governing_documents.manage', 'club.governing_documents.adopt']) AS p
     WHERE r.club_id = $1 AND r.template_key = 'registrar'`,
    [clubA.id],
  );
  await t.query("admin", "UPDATE roles SET version = version + 1 WHERE club_id = $1", [clubA.id]);
  const governingSeriesId = await s.governing.createSeries(a, {
    name: "Matrix statutes",
    seriesKind: "statutes",
  });
  const governing = async (name: string, adopt: boolean) => {
    const created = await s.governing.create(a, {
      seriesId: governingSeriesId,
      name,
      body: `# ${name}`,
    });
    if (adopt) {
      await s.governing.adopt(a, created.id, {
        versionId: created.versionId,
        adoptedOn: new Date().toISOString().slice(0, 10),
      });
    }
    return created;
  };
  const adoptedGoverning = await governing("Matrix adopted", true);
  const archiveGoverning = await governing("Matrix archive", true);
  const draftGoverning = await governing("Matrix draft", false);

  const operator = await buildPerson(s);
  await addOperator(t, operator.id);

  return {
    clubA,
    clubB,
    section,
    team,
    otherTeam,
    spareGroup,
    manager: clubA.manager,
    registrar,
    owner,
    coach,
    member,
    memberMembershipId: memberMembership.id,
    protectedMember,
    parent,
    relative,
    child,
    sibling,
    relativeGuardianshipId: relativeGuardianship.id,
    locationId: location.id,
    activityId: match.activity.id,
    disposableActivityId: disposable.activity.id,
    seriesId: series.series.id,
    laterSessionId: laterSession.activity.id,
    eventId: matrixEvent.event.id,
    cancelEventId: cancelEvent.event.id,
    draftEventId: draftEvent.event.id,
    templateId: template.id,
    disposableTemplateId: disposableTemplate.id,
    programmeId: programme.programme.id,
    disposableProgrammeId: disposableProgramme.programme.id,
    chatId,
    openChatId,
    messageId: message.id,
    hideMessageId: hideMessage.id,
    folderId,
    documentId: document.documentId,
    versionId: document.versionId,
    disposableDocumentId: disposableDocument.documentId,
    announcementId,
    withdrawAnnouncementId,
    deleteAnnouncementId,
    governingSeriesId,
    governingId: adoptedGoverning.id,
    governingVersionId: adoptedGoverning.versionId,
    archiveGoverningId: archiveGoverning.id,
    draftGoverningId: draftGoverning.id,
    outsider: clubB.manager,
    operator,
  };
}

/** Time-limited support access for an operator, granted by the club's manager. */
export async function grantSupportAccess(
  t: TestDatabase,
  club: BuiltClub,
  operatorPersonId: string,
  interval = "1 hour",
): Promise<void> {
  await t.db.withTenant(club.ctx, (tx) =>
    tx.execute(sql`
      WITH c AS (
        INSERT INTO support_cases (club_id, created_by_person_id, app_version, handled_by_person_id,
          first_handled_by_person_id)
        VALUES (${club.id}, ${club.manager.id}, 'test', ${operatorPersonId}, ${operatorPersonId})
        RETURNING id)
      INSERT INTO support_access_grants (club_id, case_id, operator_person_id, granted_by_person_id, expires_at)
      SELECT ${club.id}, id, ${operatorPersonId}, ${club.manager.id}, now() + ${interval}::interval FROM c`),
  );
}
