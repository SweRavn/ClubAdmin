// SPDX-License-Identifier: AGPL-3.0-only
// A person's profile as the viewer may see it: the API leaves out fields the
// relationship does not include (docs/domain-model.md, "Field visibility").
import { helpAddress } from "@laganda/help";
import { enumKey } from "@laganda/i18n";
import { GUARDIANSHIP_KINDS, MEMBERSHIP_TYPES, PICTURE_REMOVAL_REASONS } from "@laganda/shared";
import { personLabel, PersonName, RoleBadge } from "@laganda/ui";
import { LinkButton, openerClass, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { ContactForm } from "../../../../components/contact-form.tsx";
import { Copy } from "../../../../components/copy.tsx";
import { GuardianRow, RightsFields } from "../../../../components/family.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { HistoryLink } from "../../../../components/history-view.tsx";
import { LiveSearch, SubmitWithoutScript } from "../../../../components/live-search.tsx";
import { NameForm } from "../../../../components/name-form.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { PersonBadges } from "../../../../components/person-badges.tsx";
import { PersonConsents } from "../../../../components/person-consents.tsx";
import { PersonClubRoles } from "../../../../components/person-roles.tsx";
import { ClubProtectionPanel, ProtectionControls } from "../../../../components/protection.tsx";
import {
  getClubGroups,
  getClubGuardians,
  getClubManagers,
  getFeePayer,
  getMe,
  getMyClubs,
  getPerson,
  getRegister,
} from "../../../../server/data.ts";

type Props = {
  params: Promise<{ personId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const clubIdOf = async (searchParams: Props["searchParams"]) => {
  const value = (await searchParams).clubId;
  return typeof value === "string" ? value : null;
};

export async function generateMetadata({ params, searchParams }: Props) {
  const profile = await getPerson((await params).personId, await clubIdOf(searchParams));
  return { title: personLabel(profile.person) };
}

/** What people copy to call or write (ADR 0055, rule 11). */
const COPIED_ROWS: ReadonlySet<string> = new Set(["phone", "email"]);

export default async function PersonPage({ params, searchParams }: Props) {
  const { personId } = await params;
  const clubId = await clubIdOf(searchParams);
  const [t, locale, profile, me, mine, query] = await Promise.all([
    getTranslations(),
    getLocale(),
    getPerson(personId, clubId),
    getMe(),
    getMyClubs(),
    searchParams,
  ]);
  // Club managers start appointments and hand-overs from an active member's profile (P1.1).
  const managedClub = profile.club
    ? mine.clubs.find(
        (c) => c.club.id === profile.club!.clubId && c.permissions.includes("club.roles.manage"),
      )
    : undefined;
  const isActiveMember = profile.club?.membership?.status === "active";
  // Club roles (P1.15 A2): read with club.roles.read, given and ended with club.roles.manage.
  const roleClub = profile.club
    ? mine.clubs.find(
        (c) => c.club.id === profile.club!.clubId && c.permissions.includes("club.roles.read"),
      )
    : undefined;
  // Registrars and club managers change memberships here (P1.2).
  const registerClub = profile.club?.membership
    ? mine.clubs.find(
        (c) => c.club.id === profile.club!.clubId && c.permissions.includes("club.members.manage"),
      )
    : undefined;
  const membership = profile.club?.membership;
  // Guardians as the club sees them, from paper applications and forms (P1.3).
  const guardianClub = profile.club
    ? mine.clubs.find(
        (c) =>
          c.club.id === profile.club!.clubId && c.permissions.includes("club.guardians.manage"),
      )
    : undefined;
  const clubGuardians = guardianClub
    ? await getClubGuardians(guardianClub.club.id, personId)
    : null;
  const guardianQ = typeof query.guardianQ === "string" ? query.guardianQ.trim().slice(0, 100) : "";
  const candidates =
    guardianClub && clubGuardians && guardianQ.length >= 2
      ? (
          await getRegister(
            guardianClub.club.id,
            new URLSearchParams({ q: guardianQ, limit: "10" }).toString(),
          )
        ).items.filter((m) => m.person.id !== personId)
      : [];
  const managers =
    managedClub && isActiveMember && personId !== me.personId
      ? await getClubManagers(managedClub.club.id)
      : null;
  const alreadyManager = managers?.items.some((m) => m.person.id === personId) ?? false;
  const groupNames = profile.club?.groups?.length
    ? new Map((await getClubGroups(profile.club.clubId)).map((g) => [g.id, g.name]))
    : new Map<string, string>();
  // Who pays a child's fees (P3.7, decision 1): shown to whom the API shows it.
  const feePayer =
    profile.club && personId !== me.personId
      ? await getFeePayer(personId, profile.club.clubId)
      : null;
  const protectedLabel = t("protected.tooltip");
  const rows: { key: string; label: string; value: string }[] = [];
  if (profile.birthDate)
    rows.push({
      key: "birthDate",
      label: t("person.birthDate"),
      // A calendar date: formatted without a time zone shift.
      value: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
        new Date(`${profile.birthDate}T00:00:00Z`),
      ),
    });
  if (profile.gender)
    rows.push({
      key: "gender",
      label: t("person.gender"),
      value: t(enumKey("genders", profile.gender)),
    });
  if (profile.phone) rows.push({ key: "phone", label: t("person.phone"), value: profile.phone });
  if (profile.address)
    rows.push({
      key: "address",
      label: t("person.address"),
      value: [
        profile.address.street,
        `${profile.address.postalCode} ${profile.address.city}`,
        profile.address.country,
      ]
        .filter(Boolean)
        .join(", "),
    });
  // The login email, read-only (P2.7d, ADR 0057): the person changes it.
  if (profile.email) rows.push({ key: "email", label: t("contact.email"), value: profile.email });
  if (profile.club?.memberNumber !== undefined)
    rows.push({
      key: "memberNumber",
      label: t("person.memberNumber"),
      value: String(profile.club.memberNumber),
    });
  if (profile.club?.membership)
    rows.push({
      key: "membership",
      label: t("person.membership"),
      value: t(enumKey("membershipStatus", profile.club.membership.status)),
    });

  return (
    <div className="space-y-8" data-testid="person-profile">
      <PageHeading helpTopic="members.profile">
        <PersonName avatar="lg" person={profile.person} protectedLabel={protectedLabel} />
      </PageHeading>
      {profile.club ? (
        <HistoryLink
          clubId={profile.club.clubId}
          href={`/people/${personId}/history?clubId=${profile.club.clubId}`}
        />
      ) : null}
      {/* Chat (P2.1): a direct message; the API applies the child-safety rules (ADR 0047). */}
      {profile.club &&
      personId !== me.personId &&
      mine.clubs
        .find((c) => c.club.id === profile.club!.clubId)
        ?.permissions.includes("club.chats.direct") ? (
        <ActionForm action="open-direct-chat" testId="send-message">
          <input type="hidden" name="clubId" value={profile.club.clubId} />
          <input type="hidden" name="personId" value={personId} />
          <button type="submit" className={secondaryButtonClass}>
            {t("chat.sendMessage")}
          </button>
        </ActionForm>
      ) : null}
      {/* Profile pictures (P3.3): a leader takes the picture away in the club, with a reason. */}
      {profile.pictureRemoval && profile.person.picture && profile.club ? (
        <details className="space-y-2" data-testid="take-away-picture">
          <summary className={openerClass}>{t("pictures.takeAway.title")}</summary>
          <p className="text-sm text-muted">{t("pictures.takeAway.intro")}</p>
          <ActionForm action="take-away-picture" className="flex flex-wrap gap-2">
            <input type="hidden" name="personId" value={personId} />
            <input type="hidden" name="clubId" value={profile.club.clubId} />
            {profile.pictureRemoval.via === "group" ? (
              <input type="hidden" name="groupId" value={profile.pictureRemoval.groupId} />
            ) : null}
            {PICTURE_REMOVAL_REASONS.map((reason) => (
              <button
                key={reason}
                type="submit"
                name="reason"
                value={reason}
                className={secondaryButtonClass}
                data-testid={`take-away-${reason}`}
              >
                {t(`pictures.reasons.${reason}`)}
              </button>
            ))}
          </ActionForm>
        </details>
      ) : null}
      {query.saved === "contact" ? <Notice>{t("contact.saved")}</Notice> : null}
      {query.picture === "takenAway" ? <Notice>{t("pictures.takeAway.done")}</Notice> : null}
      {/* Protected identity (P1.12): the viewer is told that views are logged. */}
      {profile.viewsLogged && !profile.protection?.canChangeGlobal ? (
        <p className="rounded-md bg-surface px-3 py-2 text-sm" data-testid="views-logged">
          {t("protection.viewsLogged")}
        </p>
      ) : null}
      {profile.person.protected ? (
        <p className="text-sm">
          <TextLink href={helpAddress(locale, "protected-identity")}>
            {t("protection.help")}
          </TextLink>
        </p>
      ) : null}
      {rows.length > 0 ? (
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 break-words">
          {rows.map((row) => (
            <div key={row.key} className="contents" data-field={row.key}>
              <dt className="text-muted">{row.label}</dt>
              <dd>
                {row.value}
                {/* Not for a protected person: their number is not to be handed on. */}
                {COPIED_ROWS.has(row.key) && !profile.person.protected ? (
                  <>
                    {" "}
                    <Copy text={row.value} what={row.label} />
                  </>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-muted">{t("person.limited")}</p>
      )}
      {/* The same people change the name: the person, or a guardian acting for them. */}
      {profile.contactEditable === "self" ? (
        <details className="space-y-3" data-testid="edit-name" open={query.saved === "name"}>
          <summary className={openerClass}>{t("profileForm.nameTitle")}</summary>
          {query.saved === "name" ? <Notice>{t("profileForm.nameSaved")}</Notice> : null}
          <NameForm person={profile.person} own={personId === me.personId} />
        </details>
      ) : null}
      {/* Changing phone and address (P2.7d): the person or a guardian acting
          for them, or the club's registrars (second factor). */}
      {profile.contactEditable ? (
        <details className="space-y-3" data-testid="edit-contact">
          <summary className={openerClass}>{t("contact.edit")}</summary>
          <ContactForm
            personId={personId}
            phone={profile.phone}
            address={profile.address}
            scope={profile.contactEditable}
            clubId={profile.contactEditable === "club" ? (clubId ?? profile.club?.clubId) : null}
            protectedIdentity={profile.person.protected === true}
          />
        </details>
      ) : null}

      {profile.club?.groups?.length ? (
        <section aria-labelledby="person-groups">
          <h2 id="person-groups" className="mb-2 text-lg font-semibold">
            {t("person.groups")}
          </h2>
          <ul className="space-y-1">
            {profile.club.groups.map((g) => (
              <li key={g.groupId} className="flex flex-wrap items-center gap-2">
                <TextLink href={`/groups/${g.groupId}`}>
                  {groupNames.get(g.groupId) ?? g.groupId}
                </TextLink>
                {g.functions.map((fn) => (
                  <RoleBadge key={fn} label={t(enumKey("functions", fn))} />
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <FormError code={query.error} />
      {query.updated ? <Notice>{t("members.updated")}</Notice> : null}
      {registerClub &&
      membership &&
      membership.status !== "left" &&
      membership.status !== "applied" ? (
        <section
          aria-labelledby="person-membership"
          className="space-y-3"
          data-testid="membership-actions"
        >
          <h2 id="person-membership" className="text-lg font-semibold">
            {t("members.membershipTitle")}
          </h2>
          <p className="text-sm">
            {t(enumKey("membershipTypes", membership.membershipType))}
            {" · "}
            {t(enumKey("membershipStatus", membership.status))}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <ActionForm action="update-membership">
              <input type="hidden" name="clubId" value={registerClub.club.id} />
              <input type="hidden" name="personId" value={personId} />
              <input
                type="hidden"
                name="change"
                value={membership.status === "paused" ? "resume" : "pause"}
              />
              <button type="submit" className={secondaryButtonClass} data-testid="membership-pause">
                {membership.status === "paused" ? t("members.resume") : t("members.pause")}
              </button>
            </ActionForm>
            <ActionForm action="update-membership" className="flex items-end gap-2">
              <input type="hidden" name="clubId" value={registerClub.club.id} />
              <input type="hidden" name="personId" value={personId} />
              <input type="hidden" name="change" value="type" />
              <label className="block space-y-1">
                <span className="text-sm">{t("members.type")}</span>
                <select
                  name="membershipType"
                  defaultValue={membership.membershipType}
                  className={inputClass}
                >
                  {MEMBERSHIP_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(enumKey("membershipTypes", type))}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className={secondaryButtonClass}>
                {t("members.changeType")}
              </button>
            </ActionForm>
          </div>
          <ActionForm action="update-membership" className="space-y-2">
            <input type="hidden" name="clubId" value={registerClub.club.id} />
            <input type="hidden" name="personId" value={personId} />
            <input type="hidden" name="change" value="end" />
            <p className="text-sm text-muted">{t("members.endHint")}</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="block space-y-1">
                <span className="text-sm">{t("members.endedOn")}</span>
                <input type="date" name="endedOn" className={inputClass} />
              </label>
              <button type="submit" className={secondaryButtonClass} data-testid="membership-end">
                {t("members.end")}
              </button>
            </div>
          </ActionForm>
        </section>
      ) : null}
      {managers && managedClub && !alreadyManager ? (
        <section
          aria-labelledby="person-manager"
          className="space-y-2"
          data-testid="manager-actions"
        >
          <h2 id="person-manager" className="text-lg font-semibold">
            {t("managers.title")}
          </h2>
          <div className="flex flex-wrap gap-2">
            <ActionForm action="appoint-manager">
              <input type="hidden" name="clubId" value={managedClub.club.id} />
              <input type="hidden" name="personId" value={personId} />
              <button type="submit" className={buttonClass}>
                {t("managers.appoint")}
              </button>
            </ActionForm>
            <ActionForm action="propose-handover" back={`/clubs/${managedClub.club.id}/managers`}>
              <input type="hidden" name="clubId" value={managedClub.club.id} />
              <input type="hidden" name="personId" value={personId} />
              <button type="submit" className={secondaryButtonClass} data-testid="propose-handover">
                {t("managers.handOverTo")}
              </button>
            </ActionForm>
          </div>
        </section>
      ) : null}

      {roleClub && profile.club ? (
        <PersonClubRoles
          clubId={profile.club.clubId}
          personId={personId}
          canManage={roleClub.permissions.includes("club.roles.manage")}
          back={`/people/${personId}?clubId=${profile.club.clubId}`}
        />
      ) : null}

      {clubGuardians && guardianClub ? (
        <section
          aria-labelledby="club-guardians"
          className="space-y-3"
          data-testid="club-guardians"
        >
          <h2 id="club-guardians" className="text-lg font-semibold">
            {t("person.guardians")}
          </h2>
          {clubGuardians.guardians.length === 0 ? (
            <p className="text-muted">{t("family.club.none")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {clubGuardians.guardians.map((g) => (
                <GuardianRow
                  key={g.guardianshipId}
                  entry={g}
                  allowActOnBehalf={false}
                  clubId={guardianClub.club.id}
                />
              ))}
            </ul>
          )}
          <details>
            <summary className={openerClass} data-testid="open-club-guardian">
              {t("family.club.add")}
            </summary>
            <div className="mt-3 space-y-4">
              <form method="get" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="clubId" value={guardianClub.club.id} />
                <label className="block space-y-1">
                  <span className="text-sm">{t("family.club.search")}</span>
                  <LiveSearch
                    name="guardianQ"
                    defaultValue={guardianQ}
                    className={inputClass}
                    label={t("family.club.search")}
                    resultsId="guardian-candidates"
                    testId="guardian-search"
                  />
                </label>
                <SubmitWithoutScript>
                  <button type="submit" className={secondaryButtonClass}>
                    {t("family.club.searchButton")}
                  </button>
                </SubmitWithoutScript>
              </form>
              {candidates.length ? (
                <ul
                  id="guardian-candidates"
                  className="space-y-2"
                  data-testid="guardian-candidates"
                >
                  {candidates.map((m) => (
                    <li key={m.person.id}>
                      <ActionForm
                        action="club-add-guardian"
                        className="flex flex-wrap items-center gap-2"
                      >
                        <input type="hidden" name="clubId" value={guardianClub.club.id} />
                        <input type="hidden" name="personId" value={personId} />
                        <input type="hidden" name="guardianPersonId" value={m.person.id} />
                        <PersonName avatar="xs" person={m.person} protectedLabel={protectedLabel} />
                        <select
                          name="kind"
                          className="rounded-md border border-border bg-bg px-2 py-1"
                          defaultValue="parent"
                        >
                          <option value="parent">{t("guardianKinds.parent")}</option>
                          <option value="legal_guardian">
                            {t("guardianKinds.legal_guardian")}
                          </option>
                        </select>
                        <button
                          type="submit"
                          className={secondaryButtonClass}
                          data-testid="add-candidate"
                        >
                          {t("family.add")}
                        </button>
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              ) : null}
              <ActionForm
                action="club-add-guardian"
                className="space-y-2 rounded-md border border-border p-3"
                testId="club-guardian-form"
              >
                <h3 className="font-medium">{t("family.club.newPerson")}</h3>
                <input type="hidden" name="clubId" value={guardianClub.club.id} />
                <input type="hidden" name="personId" value={personId} />
                <div className="grid gap-2 sm:grid-cols-3">
                  <label className="block space-y-1">
                    <span className="text-sm">{t("family.givenName")}</span>
                    <input name="givenName" required maxLength={100} className={inputClass} />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-sm">{t("family.familyName")}</span>
                    <input name="familyName" required maxLength={100} className={inputClass} />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-sm">{t("family.phone")}</span>
                    <input type="tel" name="phone" className={inputClass} />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-sm">{t("family.kind")}</span>
                  <select name="kind" className={inputClass} defaultValue="contact_person">
                    {GUARDIANSHIP_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t(enumKey("guardianKinds", k))}
                      </option>
                    ))}
                  </select>
                </label>
                <RightsFields
                  selected={["view_schedule", "receive_messages"]}
                  allowActOnBehalf={false}
                  idPrefix="club-guardian"
                />
                <label className="block space-y-1">
                  <span className="text-sm">{t("family.club.consentNote")}</span>
                  <input
                    name="consentNote"
                    maxLength={500}
                    className={inputClass}
                    data-testid="consent-note"
                  />
                  <span className="block text-xs text-muted">{t("family.club.consentHint")}</span>
                </label>
                <button type="submit" className={buttonClass} data-testid="club-guardian-submit">
                  {t("family.add")}
                </button>
              </ActionForm>
            </div>
          </details>
        </section>
      ) : profile.guardians?.length ? (
        <section aria-labelledby="person-guardians">
          <h2 id="person-guardians" className="mb-2 text-lg font-semibold">
            {t("person.guardians")}
          </h2>
          <ul className="space-y-1">
            {profile.guardians.map((g) => (
              <li key={g.person.id} className="flex flex-wrap items-center gap-2">
                <PersonName avatar="xs" person={g.person} protectedLabel={protectedLabel} />
                <RoleBadge label={t(enumKey("guardianKinds", g.kind))} />
                {g.phone ? <span className="text-sm text-muted">{g.phone}</span> : null}
                {g.email ? <span className="text-sm text-muted">{g.email}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {/* The registrar reaches a child through the guardians (P2.7d, ADR 0057). */}
      {guardianClub && profile.guardians?.some((g) => g.phone || g.email) ? (
        <section aria-labelledby="guardian-contacts" data-testid="guardian-contacts">
          <h2 id="guardian-contacts" className="mb-2 text-lg font-semibold">
            {t("contact.guardiansTitle")}
          </h2>
          <ul className="space-y-1">
            {profile.guardians.map((g) => (
              <li key={g.person.id} className="flex flex-wrap items-center gap-2">
                <PersonName avatar="xs" person={g.person} protectedLabel={protectedLabel} />
                {g.phone ? <span className="text-sm text-muted">{g.phone}</span> : null}
                {g.email ? <span className="text-sm text-muted">{g.email}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {profile.club ? <PersonBadges personId={personId} clubId={profile.club.clubId} /> : null}
      {profile.club ? <PersonConsents personId={personId} clubId={profile.club.clubId} /> : null}
      {profile.protection?.canChangeGlobal ? (
        <section aria-labelledby="person-protection" className="space-y-2">
          <h2 id="person-protection" className="text-lg font-semibold">
            {t("protection.name")}
          </h2>
          <ProtectionControls
            personId={personId}
            protection={profile.protection}
            ward={profile.person.id !== me.personId}
          />
          <LinkButton href={`/people/${personId}/access-log`}>
            {t("protection.accessLogOf")}
          </LinkButton>
        </section>
      ) : null}
      {profile.club && feePayer && feePayer.candidates.length > 0 ? (
        <section className="space-y-2" aria-labelledby="fee-payer" data-testid="fee-payer">
          <h2 id="fee-payer" className="text-lg font-semibold">
            {t("fees.payerTitle")}
          </h2>
          <p className="text-sm">
            {feePayer.payer ? (
              <>
                {t("fees.payerIs")}{" "}
                <PersonName person={feePayer.payer} protectedLabel={protectedLabel} />
              </>
            ) : (
              t("fees.payerNone")
            )}
          </p>
          {feePayer.candidates.length > 1 ? (
            <ActionForm action="set-fee-payer" className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="clubId" value={profile.club.clubId} />
              <input type="hidden" name="personId" value={personId} />
              <input
                type="hidden"
                name="back"
                value={`/people/${personId}?clubId=${profile.club.clubId}`}
              />
              <select
                name="payerPersonId"
                defaultValue={feePayer.payer?.id}
                className={inputClass}
                aria-label={t("fees.payerTitle")}
                data-testid="fee-payer-select"
              >
                {feePayer.candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {personLabel(c)}
                  </option>
                ))}
              </select>
              <button type="submit" className={secondaryButtonClass}>
                {t("fees.payerChoose")}
              </button>
            </ActionForm>
          ) : null}
        </section>
      ) : null}
      {profile.club && profile.protection?.canChangeClub ? (
        <ClubProtectionPanel
          personId={personId}
          clubId={profile.club.clubId}
          protection={profile.protection}
        />
      ) : null}
    </div>
  );
}
