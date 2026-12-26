// SPDX-License-Identifier: AGPL-3.0-only
// Transactional email (P1.1, ADR 0032): invitations, decisions on join
// requests and club creation requests, and changes of a club's managers;
// families (P1.3): guardian invitations and their acceptance, own logins,
// the own-login age and the adult age; events (P1.6): a place offered or
// given from the waiting list.
// The API publishes domain events with IDs only; this handler reads what the
// email needs, renders it from the ICU catalogues in the recipient's
// language and sends it through a MailProvider. Names of protected people
// are left out unless the recipient may see them (ADR 0022).
// Since P1.7 this handler sends only the emails to an address without an
// account (invitations); the account-bound emails go through notifications
// (notifications/handler.ts), which runs this code to render them.

import {
  operatorInvitationWait,
  type OutboxEvent,
  type OutboxHandler,
  sql,
  type Tx,
} from "@laganda/db";
import { type Catalogue, catalogues, DEFAULT_LOCALE, type Locale, localeOf } from "@laganda/i18n";
import {
  accountInvitationToken,
  accountInvitationUrl,
  emailChangeCode,
  emailInvitationToken,
  guardianInvitationToken,
  guardianInvitationUrl,
  invitationUrl,
} from "@laganda/server-kit/invitations";
import { formatDay, openOutgoingEmail } from "@laganda/server-kit/notifications";
import { DOMAIN_EVENTS, privacyCaseReference } from "@laganda/shared";
import { IntlMessageFormat } from "intl-messageformat";

import { clubHolders } from "./holders.ts";
import { givenNameFor, nameFor, unprotectedNames, visibleName } from "./presenters/mail-names.ts";
import type { MailProvider } from "./smtp.ts";

export {
  checkAttachments,
  MAIL_ATTACHMENTS_MAX_BYTES,
  type MailAttachment,
  type MailMessage,
  type MailProvider,
  memoryMailProvider,
  restrictedMailProvider,
  smtpMailProvider,
} from "./smtp.ts";

type Values = Record<string, string>;

function lookup(catalogue: Catalogue, key: string): string | undefined {
  let node: string | Catalogue | undefined = catalogue;
  for (const part of key.split(".")) {
    if (typeof node !== "object") return undefined;
    node = node[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** Renders a message of the email namespace (or another prefix); Norwegian falls back to English. */
export function render(locale: Locale, key: string, values: Values, namespace = "email."): string {
  const message =
    lookup(catalogues[locale], `${namespace}${key}`) ?? lookup(catalogues.en, `${namespace}${key}`);
  if (!message) throw new Error(`missing message ${namespace}${key}`);
  return String(new IntlMessageFormat(message, locale).format(values));
}

/**
 * An invitation is written to someone whose language nobody knows yet: the
 * club's language first, then English below a line that says so (once, when
 * the first is English).
 */
export function bilingual(locale: Locale, part: (locale: Locale) => string): string {
  if (locale === "en") return part("en");
  const heading = `---------- ${render("en", "inEnglish", {})} ----------`;
  return `${part(locale)}\n\n\n${heading}\n\n${part("en")}`;
}

const pickLocale = (...tags: (string | null | undefined)[]): Locale =>
  tags.map(localeOf).find((l): l is Locale => l !== null) ?? DEFAULT_LOCALE;

interface Recipient {
  personId: string;
  email: string;
  locale: string | null;
}

type ClubRow = {
  name: string;
  default_locale: string;
};

const inClub = (tx: Tx, clubId: string) =>
  tx.execute(sql`SELECT set_config('app.club_id', ${clubId}, true)`);

async function club(tx: Tx, clubId: string): Promise<ClubRow | null> {
  const { rows } = await tx.execute<ClubRow>(
    sql`SELECT name, default_locale FROM public.clubs WHERE id = ${clubId}`,
  );
  return rows[0] ?? null;
}

async function recipients(tx: Tx, personIds: readonly string[]): Promise<Recipient[]> {
  if (personIds.length === 0) return [];
  const { rows } = await tx.execute<{
    person_id: string;
    email: string;
    locale: string | null;
  }>(sql`
    SELECT person_id, email, locale FROM public.accounts
    WHERE person_id = ANY (${`{${personIds.join(",")}}`}::uuid[]) AND email_verified_at IS NOT NULL`);
  return rows.map((r) => ({ personId: r.person_id, email: r.email, locale: r.locale }));
}

export interface MailHandlerOptions {
  provider: MailProvider;
  webUrl: string;
  /** INVITATION_TOKEN_KEY: without it invitation emails cannot carry a link. */
  invitationTokenKey: string | undefined;
  /** NOTIFICATION_TOKEN_KEY: opens an answer the API sealed for this email (P3.31). */
  tokenKey?: string | undefined;
  /** OPERATOR_CONTACT_EMAIL: where a decision by the operators is objected to. */
  operatorContact?: string | undefined;
}

const familyKeys = (key: string) => ({
  subject: `family.${key}Subject`,
  body: `family.${key}Body`,
});

export function mailHandler(options: MailHandlerOptions): OutboxHandler {
  const link = (path: string) => new URL(path, options.webUrl).toString();
  const send = async (
    event: OutboxEvent,
    to: Recipient,
    locale: Locale,
    subject: string,
    body: string,
    /** Null for emails that are not on behalf of a club (families). */
    clubName: string | null,
  ) => {
    const footer =
      clubName === null
        ? render(locale, "footerPlain", {})
        : render(locale, "footer", { club: clubName });
    await options.provider.send({
      to: to.email,
      subject,
      text: `${body}\n\n-- \n${footer}\n`,
      messageId: `${event.idempotencyKey}.${to.personId}`,
    });
  };

  /** An invitation: the subject in the club's language, the text also in English (bilingual). */
  const sendInvitation = async (
    event: OutboxEvent,
    to: Recipient,
    locale: Locale,
    keys: { subject: string; body: string },
    valuesIn: (locale: Locale) => Values,
    clubName: string | null,
  ) => {
    const footerIn = (l: Locale) =>
      clubName === null ? render(l, "footerPlain", {}) : render(l, "footer", { club: clubName });
    const languages = [...new Set<Locale>([locale, "en"])];
    await options.provider.send({
      to: to.email,
      subject: render(locale, keys.subject, valuesIn(locale)),
      text: `${bilingual(locale, (l) => render(l, keys.body, valuesIn(l)))}\n\n-- \n${languages.map(footerIn).join("\n")}\n`,
      messageId: `${event.idempotencyKey}.${to.personId}`,
      headers: { "Content-Language": languages.join(", ") },
    });
  };

  return {
    name: "mail",
    // Emails to addresses without an account; the others are notifications (P1.7).
    types: [
      "invitation.created",
      "guardianship.invited",
      "account.invited",
      "account.email.change_requested",
      "shared_content_report.decided",
      "privacy_case.answer_emailed",
    ],
    async handle(event, tx) {
      switch (event.type) {
        case "invitation.created": {
          const { invitationId, clubId } = DOMAIN_EVENTS["invitation.created"].parse(event.payload);
          if (!options.invitationTokenKey) throw new Error("INVITATION_TOKEN_KEY is not set");
          await inClub(tx, clubId);
          const { rows } = await tx.execute<{
            email: string | null;
            expires_at: string;
            created_by_person_id: string;
            by_operator: boolean;
            revoked_at: string | null;
          }>(sql`
            SELECT email, expires_at, created_by_person_id, by_operator, revoked_at
            FROM public.invitations WHERE id = ${invitationId}`);
          const invitation = rows[0];
          const c = await club(tx, clubId);
          if (!invitation?.email || invitation.revoked_at || !c) return;
          const locale = pickLocale(c.default_locale);
          // Operators are never named to clubs or to those they invite (P3.26).
          const inviter = invitation.by_operator
            ? null
            : await visibleName(tx, clubId, invitation.created_by_person_id);
          const url = invitationUrl(
            options.webUrl,
            emailInvitationToken(options.invitationTokenKey, invitationId),
          );
          // While the club still has a manager it opens after a week (P3.26).
          const wait = invitation.by_operator
            ? await operatorInvitationWait(tx, invitationId)
            : null;
          await sendInvitation(
            event,
            { personId: invitationId, email: invitation.email, locale: null },
            locale,
            { subject: "invitation.subject", body: "invitation.body" },
            (l) => ({
              waits: wait && !wait.open ? "yes" : "no",
              opens: wait ? formatDay(l, wait.from, "UTC") : "",
              club: c.name,
              inviter: inviter ?? "",
              hasInviter: inviter ? "yes" : "no",
              url,
              expires: new Intl.DateTimeFormat(l, { dateStyle: "long" }).format(
                new Date(invitation.expires_at),
              ),
            }),
            c.name,
          );
          return;
        }
        case "privacy_case.answer_emailed": {
          // P3.31: the club's answer to somebody without an account. The API
          // sealed the address and the text for this email; they go with it.
          const { clubId, caseId, messageId } = DOMAIN_EVENTS["privacy_case.answer_emailed"].parse(
            event.payload,
          );
          await inClub(tx, clubId);
          const { rows } = await tx.execute<{
            email_sealed: string | null;
            locale: string;
            slug: string;
            open: boolean;
          }>(sql`
            SELECT m.email_sealed, p.locale, c.slug, app.public_club(c.slug) IS NOT NULL AS open
            FROM public.privacy_case_messages m
            JOIN public.privacy_cases p ON p.club_id = m.club_id AND p.id = m.case_id
            JOIN public.clubs c ON c.id = m.club_id
            WHERE m.club_id = ${clubId}::uuid AND m.id = ${messageId}::uuid
            FOR UPDATE OF m`);
          const answer = rows[0];
          const c = await club(tx, clubId);
          if (!answer?.email_sealed || !c) return;
          if (!options.tokenKey) throw new Error("NOTIFICATION_TOKEN_KEY is not set");
          const { to, text } = openOutgoingEmail(options.tokenKey, messageId, answer.email_sealed);
          const locale = pickLocale(answer.locale);
          const values = {
            club: c.name,
            text,
            reference: privacyCaseReference(caseId),
            hasForm: answer.open ? "yes" : "no",
            url: link(`/c/${answer.slug}/privacy/ask`),
          };
          await send(
            event,
            { personId: messageId, email: to, locale: null },
            locale,
            render(locale, "privacyAnswer.subject", values),
            render(locale, "privacyAnswer.body", values),
            c.name,
          );
          await tx.execute(sql`
            UPDATE public.privacy_case_messages SET email_sealed = NULL, emailed_at = now()
            WHERE club_id = ${clubId}::uuid AND id = ${messageId}::uuid`);
          return;
        }
        case "shared_content_report.decided": {
          // P3.13 part D: the answer to whoever reported shared content and left
          // an address. The address goes with it (docs/gdpr.md).
          const { reportId } = DOMAIN_EVENTS["shared_content_report.decided"].parse(event.payload);
          const { rows } = await tx.execute<{
            email: string | null;
            locale: string;
            decision: string | null;
            decision_reason: string | null;
            title: string;
          }>(sql`
            SELECT r.email, r.locale, r.decision, r.decision_reason, i.title
            FROM public.shared_content_reports r
            JOIN public.shared_training_items i ON i.id = r.shared_item_id
            WHERE r.id = ${reportId}`);
          const report = rows[0];
          if (!report?.email || !report.decision) return;
          const locale = pickLocale(report.locale);
          const values = {
            title: report.title,
            decision: report.decision,
            reason: report.decision_reason ?? "",
            hasContact: options.operatorContact ? "yes" : "no",
            contact: options.operatorContact ?? "",
          };
          await send(
            event,
            { personId: reportId, email: report.email, locale: null },
            locale,
            render(locale, "contentReport.subject", values),
            render(locale, "contentReport.body", values),
            null,
          );
          await tx.execute(
            sql`UPDATE public.shared_content_reports SET email = NULL WHERE id = ${reportId}`,
          );
          return;
        }
        case "join_request.decided": {
          const { joinRequestId, clubId } = DOMAIN_EVENTS["join_request.decided"].parse(
            event.payload,
          );
          await inClub(tx, clubId);
          const { rows } = await tx.execute<{
            person_id: string;
            requested_by_person_id: string;
            status: string;
            decision_message: string | null;
          }>(sql`
            SELECT person_id, requested_by_person_id, status, decision_message
            FROM public.join_requests WHERE id = ${joinRequestId}`);
          const request = rows[0];
          const c = await club(tx, clubId);
          if (!request || !c || (request.status !== "approved" && request.status !== "rejected")) {
            return;
          }
          const [to] = await recipients(tx, [request.requested_by_person_id]);
          if (!to) return;
          const locale = pickLocale(to.locale, c.default_locale);
          const values = {
            club: c.name,
            person: await nameFor(tx, request.person_id),
            hasMessage: request.decision_message ? "yes" : "no",
            message: request.decision_message ?? "",
            url: link("/"),
          };
          const kind = request.status === "approved" ? "approved" : "rejected";
          await send(
            event,
            to,
            locale,
            render(locale, `joinRequest.${kind}Subject`, values),
            render(locale, `joinRequest.${kind}Body`, values),
            c.name,
          );
          return;
        }
        case "club.manager.changed": {
          const { clubId, personId, change } = DOMAIN_EVENTS["club.manager.changed"].parse(
            event.payload,
          );
          await inClub(tx, clubId);
          const c = await club(tx, clubId);
          if (!c) return;
          // Administrators (holders of club.roles.manage: the club managers).
          const { rows } = await tx.execute<{ person_id: string }>(
            sql`${clubHolders(clubId, "club.roles.manage")}`,
          );
          // Every manager hears about it, and so does the person who lost the role.
          const ids = [...new Set([...rows.map((r) => r.person_id), personId])];
          const person = await nameFor(tx, personId);
          for (const to of await recipients(tx, ids)) {
            const locale = pickLocale(to.locale, c.default_locale);
            const values = { club: c.name, person, change, url: link(`/clubs/${clubId}`) };
            await send(
              event,
              to,
              locale,
              render(locale, "managers.subject", values),
              render(locale, "managers.body", values),
              c.name,
            );
          }
          return;
        }
        case "club_creation_request.decided": {
          const { requestId } = DOMAIN_EVENTS["club_creation_request.decided"].parse(event.payload);
          const { rows } = await tx.execute<{
            requested_by_person_id: string;
            name: string;
            status: string;
            decision_message: string | null;
            created_club_id: string | null;
          }>(sql`
            SELECT requested_by_person_id, name, status, decision_message, created_club_id
            FROM public.club_creation_requests WHERE id = ${requestId}`);
          const request = rows[0];
          if (!request || (request.status !== "approved" && request.status !== "rejected")) return;
          const [to] = await recipients(tx, [request.requested_by_person_id]);
          if (!to) return;
          const locale = pickLocale(to.locale);
          const values = {
            club: request.name,
            hasMessage: request.decision_message ? "yes" : "no",
            message: request.decision_message ?? "",
            url: link(request.created_club_id ? `/clubs/${request.created_club_id}` : "/"),
          };
          const kind = request.status === "approved" ? "approved" : "rejected";
          await send(
            event,
            to,
            locale,
            render(locale, `clubCreation.${kind}Subject`, values),
            render(locale, `clubCreation.${kind}Body`, values),
            request.name,
          );
          return;
        }
        case "members.exported": {
          const { exportId, clubId } = DOMAIN_EVENTS["members.exported"].parse(event.payload);
          await inClub(tx, clubId);
          const { rows } = await tx.execute<{
            requested_by_person_id: string;
            columns: string[];
            include_protected: boolean;
          }>(sql`
            SELECT requested_by_person_id, columns, include_protected
            FROM public.member_exports WHERE id = ${exportId}`);
          const exported = rows[0];
          const c = await club(tx, clubId);
          if (!exported || !c) return;
          const { rows: managers } = await tx.execute<{ person_id: string }>(
            sql`${clubHolders(clubId, "club.roles.manage")}`,
          );
          // Managers see protected people of their club (ADR 0022).
          const requester = await nameFor(tx, exported.requested_by_person_id);
          for (const to of await recipients(
            tx,
            managers.map((m) => m.person_id),
          )) {
            const locale = pickLocale(to.locale, c.default_locale);
            const columns = new Intl.ListFormat(locale, { type: "conjunction" }).format(
              exported.columns.map((column) =>
                render(locale, `memberExport.columns.${column}`, {}, ""),
              ),
            );
            const values = {
              club: c.name,
              requester,
              columns,
              includeProtected: exported.include_protected ? "yes" : "no",
              url: link(`/clubs/${clubId}/members/exports`),
            };
            await send(
              event,
              to,
              locale,
              render(locale, "membersExported.subject", values),
              render(locale, "membersExported.body", values),
              c.name,
            );
          }
          return;
        }
        case "members.import.finished": {
          const { importId, clubId } = DOMAIN_EVENTS["members.import.finished"].parse(
            event.payload,
          );
          await inClub(tx, clubId);
          const { rows } = await tx.execute<{
            created_by_person_id: string;
            confirmed_by_person_id: string | null;
            status: string;
            counts: { imported: number; skipped: number; error: number; invitations: number };
          }>(sql`
            SELECT created_by_person_id, confirmed_by_person_id, status, counts
            FROM public.member_imports WHERE id = ${importId}`);
          const imported = rows[0];
          const c = await club(tx, clubId);
          if (!imported || !c) return;
          const { rows: managers } = await tx.execute<{ person_id: string }>(
            sql`${clubHolders(clubId, "club.roles.manage")}`,
          );
          // Managers see protected people of their club (ADR 0022). Counts only, never rows.
          const importer = await nameFor(
            tx,
            imported.confirmed_by_person_id ?? imported.created_by_person_id,
          );
          for (const to of await recipients(
            tx,
            managers.map((m) => m.person_id),
          )) {
            const locale = pickLocale(to.locale, c.default_locale);
            const values = {
              club: c.name,
              importer,
              status: imported.status === "done" ? "done" : "failed",
              imported: String(imported.counts.imported),
              skipped: String(imported.counts.skipped),
              errors: String(imported.counts.error),
              invitations: String(imported.counts.invitations),
              hasInvitations: imported.counts.invitations > 0 ? "yes" : "no",
              url: link(`/clubs/${clubId}/members/import?import=${importId}`),
            };
            await send(
              event,
              to,
              locale,
              render(locale, "membersImportFinished.subject", values),
              render(locale, "membersImportFinished.body", values),
              c.name,
            );
          }
          return;
        }
        case "event.offer.made": {
          const { clubId, eventId, registrationId, personId, kind } = DOMAIN_EVENTS[
            "event.offer.made"
          ].parse(event.payload);
          await inClub(tx, clubId);
          const { rows } = await tx.execute<{
            title: string;
            starts_at: string;
            status: string;
            offer_expires_at: string | null;
            time_zone: string;
          }>(sql`
            SELECT e.title, e.starts_at, r.status, r.offer_expires_at, c.time_zone
            FROM public.event_registrations r
            JOIN public.events e ON e.id = r.event_id
            JOIN public.clubs c ON c.id = e.club_id
            WHERE r.id = ${registrationId} AND e.id = ${eventId}`);
          const reg = rows[0];
          const c = await club(tx, clubId);
          // Answered, expired or removed meanwhile: nothing to tell.
          if (!reg || !c || reg.status !== kind) return;
          // The participant and guardians with receive_messages; never other participants.
          const { rows: guardians } = await tx.execute<{ guardian_person_id: string }>(sql`
            SELECT guardian_person_id FROM public.guardianships
            WHERE ward_person_id = ${personId} AND valid_to IS NULL
              AND 'receive_messages' = ANY (rights)`);
          const person = await nameFor(tx, personId);
          for (const to of await recipients(tx, [
            personId,
            ...guardians.map((g) => g.guardian_person_id),
          ])) {
            const locale = pickLocale(to.locale, c.default_locale);
            const at = (value: string, style: "date" | "time") =>
              new Intl.DateTimeFormat(locale, {
                dateStyle: "long",
                ...(style === "time" ? { timeStyle: "short" } : {}),
                timeZone: reg.time_zone,
              }).format(new Date(value));
            const values = {
              club: c.name,
              event: reg.title,
              person,
              date: at(reg.starts_at, "date"),
              deadline: reg.offer_expires_at ? at(reg.offer_expires_at, "time") : "",
              url: link(`/events/${eventId}`),
            };
            await send(
              event,
              to,
              locale,
              render(locale, `eventOffer.${kind}Subject`, values),
              render(locale, `eventOffer.${kind}Body`, values),
              c.name,
            );
          }
          return;
        }
        case "guardianship.invited":
        case "guardianship.invitation.accepted":
        case "account.invited":
        case "account.email.change_requested":
        case "guardianship.ward.own_login_age":
        case "guardianship.ward.adult":
        case "guardianship.adult.ended":
          return familyMail(event, tx);
        default:
          return;
      }
    },
  };

  /** Family emails (P1.3): not on behalf of a club; names only for those who may see them. */
  async function familyMail(event: OutboxEvent, tx: Tx): Promise<void> {
    const date = (locale: Locale, value: string | Date) =>
      new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(value));
    const mail = async (to: Recipient, locale: Locale, key: string, values: Values) =>
      send(
        event,
        to,
        locale,
        render(locale, `family.${key}Subject`, values),
        render(locale, `family.${key}Body`, values),
        null,
      );
    // The person's language, else their clubs' (club_memberships system_read), else English.
    const localeOfPerson = async (personId: string): Promise<Locale> => {
      const { rows } = await tx.execute<{ locale: string | null }>(sql`
        SELECT a.locale FROM public.accounts a WHERE a.person_id = ${personId}
        UNION ALL
        SELECT c.default_locale FROM public.club_memberships m JOIN public.clubs c ON c.id = m.club_id
        WHERE m.person_id = ${personId} AND m.valid_to IS NULL`);
      return pickLocale(...rows.map((r) => r.locale));
    };
    /**
     * The language of someone's club (the oldest of several, as the API's
     * MembershipsService.clubLocaleInTx), or null without a club.
     */
    const localeOfClubs = async (personId: string): Promise<Locale | null> => {
      const { rows } = await tx.execute<{ locale: string }>(sql`
        SELECT c.default_locale AS locale
        FROM public.club_memberships m JOIN public.clubs c ON c.id = m.club_id
        WHERE m.person_id = ${personId} AND m.valid_to IS NULL
        ORDER BY c.id LIMIT 1`);
      return localeOf(rows[0]?.locale);
    };
    const guardianship = async (id: string) => {
      const { rows } = await tx.execute<{
        guardian_person_id: string;
        ward_person_id: string;
        kind: string;
        open: boolean;
      }>(sql`
        SELECT guardian_person_id, ward_person_id, kind, valid_to IS NULL AS open
        FROM public.guardianships WHERE id = ${id}`);
      return rows[0] ?? null;
    };

    switch (event.type) {
      case "guardianship.invited": {
        const { invitationId } = DOMAIN_EVENTS["guardianship.invited"].parse(event.payload);
        if (!options.invitationTokenKey) throw new Error("INVITATION_TOKEN_KEY is not set");
        const { rows } = await tx.execute<{
          email: string;
          kind: string;
          ward_person_id: string;
          invited_by_person_id: string;
          expires_at: string;
          resent_at: Date | null;
          pending: boolean;
          club_id: string | null;
        }>(sql`
          SELECT email, kind, ward_person_id, invited_by_person_id, expires_at, resent_at,
            accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() AS pending, club_id
          FROM public.guardian_invitations WHERE id = ${invitationId}`);
        const invitation = rows[0];
        if (!invitation?.pending) return;
        if (invitation.club_id) {
          // Sent by a club (P1.3b): the email names the club and why; the
          // child's name only if protected neither globally nor in the club.
          await inClub(tx, invitation.club_id);
          const c = await club(tx, invitation.club_id);
          if (!c) return;
          const { rows: profiles } = await tx.execute<{ protected: boolean }>(sql`
            SELECT protected_identity_club AS protected FROM public.club_profiles
            WHERE club_id = ${invitation.club_id} AND person_id = ${invitation.ward_person_id}`);
          const ward = profiles[0]?.protected
            ? null
            : await unprotectedNames(tx, invitation.ward_person_id);
          const locale = pickLocale(c.default_locale);
          const token = guardianInvitationToken(
            options.invitationTokenKey,
            invitationId,
            invitation.resent_at ? new Date(invitation.resent_at) : null,
          );
          await sendInvitation(
            event,
            { personId: invitationId, email: invitation.email, locale: null },
            locale,
            familyKeys("clubInvitation"),
            (l) => ({
              club: c.name,
              kind: invitation.kind,
              hasWard: ward ? "yes" : "no",
              ward: ward?.first ?? "",
              url: guardianInvitationUrl(options.webUrl, token),
              expires: date(l, invitation.expires_at),
            }),
            c.name,
          );
          return;
        }
        const locale =
          (await localeOfClubs(invitation.ward_person_id)) ??
          (await localeOfPerson(invitation.invited_by_person_id));
        // The invitee is not family yet: no names of protected people.
        const [ward, inviter] = await Promise.all([
          unprotectedNames(tx, invitation.ward_person_id),
          unprotectedNames(tx, invitation.invited_by_person_id),
        ]);
        const token = guardianInvitationToken(
          options.invitationTokenKey,
          invitationId,
          invitation.resent_at ? new Date(invitation.resent_at) : null,
        );
        // A resend is a new event: a new email with the new link.
        await sendInvitation(
          event,
          { personId: invitationId, email: invitation.email, locale: null },
          locale,
          familyKeys("invitation"),
          (l) => ({
            kind: invitation.kind,
            hasInviter: inviter ? "yes" : "no",
            inviter: inviter?.name ?? "",
            hasWard: ward ? "yes" : "no",
            ward: ward?.first ?? "",
            url: guardianInvitationUrl(options.webUrl, token),
            expires: date(l, invitation.expires_at),
          }),
          null,
        );
        return;
      }
      case "guardianship.invitation.accepted": {
        const { invitationId } = DOMAIN_EVENTS["guardianship.invitation.accepted"].parse(
          event.payload,
        );
        const { rows } = await tx.execute<{
          invited_by_person_id: string;
          accepted_by_person_id: string | null;
          ward_person_id: string;
          kind: string;
        }>(sql`
          SELECT invited_by_person_id, accepted_by_person_id, ward_person_id, kind
          FROM public.guardian_invitations WHERE id = ${invitationId}`);
        const invitation = rows[0];
        if (!invitation?.accepted_by_person_id) return;
        const [to] = await recipients(tx, [invitation.invited_by_person_id]);
        if (!to) return;
        const locale = await localeOfPerson(to.personId);
        // The inviter is family of both (the ward, and now a co-guardian or the ward's helper).
        await mail(to, locale, "accepted", {
          person: await nameFor(tx, invitation.accepted_by_person_id),
          ward: await nameFor(tx, invitation.ward_person_id),
          kind: invitation.kind,
          url: link("/me/family"),
        });
        return;
      }
      case "account.invited": {
        const { invitationId, personId } = DOMAIN_EVENTS["account.invited"].parse(event.payload);
        if (!options.invitationTokenKey) throw new Error("INVITATION_TOKEN_KEY is not set");
        const { rows } = await tx.execute<{
          email: string;
          created_by_person_id: string;
          expires_at: string;
          pending: boolean;
        }>(sql`
          SELECT email, created_by_person_id, expires_at,
            accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() AS pending
          FROM public.account_invitations WHERE id = ${invitationId}`);
        const invitation = rows[0];
        if (!invitation?.pending) return;
        const locale =
          (await localeOfClubs(personId)) ??
          (await localeOfPerson(invitation.created_by_person_id));
        const name = await givenNameFor(tx, personId);
        const url = accountInvitationUrl(
          options.webUrl,
          accountInvitationToken(options.invitationTokenKey, invitationId),
          locale,
        );
        await sendInvitation(
          event,
          { personId, email: invitation.email, locale: null },
          locale,
          familyKeys("ownLogin"),
          (l) => ({ name, url, expires: date(l, invitation.expires_at) }),
          null,
        );
        return;
      }
      case "account.email.change_requested": {
        // P2.7d (ADR 0057): the code goes to the new address only; it is
        // derived from the pending request's ID, so a newer request (or a
        // confirmed one) leaves nothing to send.
        const { accountId, personId } = DOMAIN_EVENTS["account.email.change_requested"].parse(
          event.payload,
        );
        if (!options.invitationTokenKey) throw new Error("INVITATION_TOKEN_KEY is not set");
        const { rows } = await tx.execute<{
          pending_email: string | null;
          pending_email_id: string | null;
          pending_email_expires_at: string | null;
        }>(sql`
          SELECT pending_email, pending_email_id, pending_email_expires_at
          FROM public.accounts
          WHERE id = ${accountId} AND pending_email_expires_at > now()`);
        const pending = rows[0];
        if (!pending?.pending_email || !pending.pending_email_id) return;
        const locale = await localeOfPerson(personId);
        await mail(
          { personId: pending.pending_email_id, email: pending.pending_email, locale: null },
          locale,
          "emailChange",
          {
            name: await givenNameFor(tx, personId),
            code: emailChangeCode(options.invitationTokenKey, pending.pending_email_id),
            expires: new Intl.DateTimeFormat(locale, {
              dateStyle: "long",
              timeStyle: "short",
            }).format(new Date(pending.pending_email_expires_at!)),
            url: link("/me/profile"),
          },
        );
        return;
      }
      case "guardianship.ward.own_login_age": {
        const { guardianshipId } = DOMAIN_EVENTS["guardianship.ward.own_login_age"].parse(
          event.payload,
        );
        const g = await guardianship(guardianshipId);
        if (!g?.open) return;
        const [to] = await recipients(tx, [g.guardian_person_id]);
        if (!to) return;
        await mail(to, await localeOfPerson(to.personId), "ownLoginAge", {
          ward: await nameFor(tx, g.ward_person_id),
          url: link("/me/family"),
        });
        return;
      }
      case "guardianship.ward.adult": {
        const { guardianshipId, wardPersonId } = DOMAIN_EVENTS["guardianship.ward.adult"].parse(
          event.payload,
        );
        const g = await guardianship(guardianshipId);
        if (!g?.open) return;
        const [young] = await recipients(tx, [wardPersonId]);
        if (young) {
          // One email to the young person, for the first of their flagged guardianships.
          const { rows } = await tx.execute<{ id: string }>(sql`
            SELECT id FROM public.guardianships
            WHERE ward_person_id = ${wardPersonId} AND ward_adult_flagged_at IS NOT NULL
            ORDER BY id LIMIT 1`);
          if (rows[0]?.id !== guardianshipId) return;
          await mail(young, await localeOfPerson(young.personId), "adultYoung", {
            url: link("/me/family/adult"),
          });
          return;
        }
        const [to] = await recipients(tx, [g.guardian_person_id]);
        if (!to) return;
        await mail(to, await localeOfPerson(to.personId), "adultGuardian", {
          ward: await nameFor(tx, wardPersonId),
          url: link("/me/family"),
        });
        return;
      }
      case "guardianship.adult.ended": {
        const { guardianshipId, wardPersonId } = DOMAIN_EVENTS["guardianship.adult.ended"].parse(
          event.payload,
        );
        const g = await guardianship(guardianshipId);
        if (!g || g.open) return;
        const [to] = await recipients(tx, [g.guardian_person_id]);
        if (!to) return;
        // No longer family: the name only if the young person is not protected; never why.
        const ward = await unprotectedNames(tx, wardPersonId);
        await mail(to, await localeOfPerson(to.personId), "adultEnded", {
          hasWard: ward ? "yes" : "no",
          ward: ward?.name ?? "",
          kind: g.kind,
          url: link("/"),
        });
        return;
      }
      default:
        return;
    }
  }
}
