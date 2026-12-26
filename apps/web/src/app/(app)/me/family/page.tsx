// SPDX-License-Identifier: AGPL-3.0-only
// My family (P1.3): duplicates to merge, my children with their guardians,
// relatives and contact persons (invite, link without login, change rights,
// resend or revoke invitations, give own login, end my guardianship), what
// is shared with me as a relative or contact person, the people who help me,
// and "Add child".

import { enumKey } from "@laganda/i18n";
import { isFullGuardianshipKind, isLinkedGuardianshipKind } from "@laganda/shared";
import { personLabel, PersonName, RoleBadge } from "@laganda/ui";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../components/action-form.tsx";
import { DismissibleHint } from "../../../../components/dismissible-hint.tsx";
import {
  ageOf,
  GuardianRow,
  LinkForms,
  PendingInvitations,
} from "../../../../components/family.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { PictureEditor } from "../../../../components/picture-editor.tsx";
import { ProtectionControls } from "../../../../components/protection.tsx";
import { UndeliveredEmails } from "../../../../components/undelivered-emails.tsx";
import {
  getCarpoolAge,
  getFamilyDuplicates,
  getMe,
  getMyWards,
  getPerson,
  getTrustedPeople,
  getWardGuardians,
} from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const NOTICES = [
  "added",
  "invited",
  "linked",
  "resent",
  "updated",
  "ended",
  "accepted",
  "ownLogin",
  "merged",
  "undone",
  "saved",
] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("family.title") };
}

export default async function FamilyPage({ searchParams }: Props) {
  const [t, me, mine, trusted, duplicates, query] = await Promise.all([
    getTranslations(),
    getMe(),
    getMyWards(),
    getTrustedPeople(),
    getFamilyDuplicates(),
    searchParams,
  ]);
  const children = mine.wards.filter((w) => isFullGuardianshipKind(w.kind));
  const sharedWithMe = mine.wards.filter((w) => isLinkedGuardianshipKind(w.kind));
  // One read per child (a family has a handful).
  const [guardians, shared, childProfiles, myProfile, carpoolAges] = await Promise.all([
    Promise.all(children.map((w) => getWardGuardians(w.person.id))),
    Promise.all(sharedWithMe.map((w) => getWardGuardians(w.person.id))),
    // The protection state per child (P1.12; a family has a handful).
    Promise.all(children.map((w) => getPerson(w.person.id, null))),
    getPerson(me.personId, null),
    // Car pools (P2.5): from which age the child books seats themselves.
    Promise.all(children.map((w) => getCarpoolAge(w.person.id))),
  ]);
  const meProtected = myProfile.protection?.global === true;
  const childProtected = children.some((w) => w.protectedIdentity === true);
  const notice = NOTICES.find((key) => typeof query[key] === "string");
  const protectedLabel = t("protected.tooltip");
  const date = (value: string) => new Date(value);

  return (
    <div className="space-y-8" data-testid="family">
      <PageHeading helpTopic="family.mine">{t("family.title")}</PageHeading>
      <FormError code={query.error} />
      {/* An email that is not sent says so instead of "sent" (ADR 0075). */}
      <UndeliveredEmails flag={query.undelivered} />
      {notice && !query.undelivered ? (
        <Notice>
          {notice === "accepted" && query.accepted === "protected"
            ? t("family.notices.acceptedProtected")
            : t(`family.notices.${notice}`)}
        </Notice>
      ) : null}

      {query.protection === "on" ? <Notice>{t("protection.turnedOn")}</Notice> : null}
      {query.picture === "processing" ? <Notice>{t("pictures.uploaded")}</Notice> : null}
      {query.picture === "removed" ? <Notice>{t("pictures.removed")}</Notice> : null}
      {query.protection === "off" ? <Notice>{t("protection.turnedOff")}</Notice> : null}
      {/* Protected identity (P1.12): a guardian's name can reveal the child. */}
      {childProtected && !meProtected ? (
        query.protectedChild ? (
          <div
            className="space-y-2 rounded-md border border-protected bg-protected-soft p-3"
            data-testid="protect-yourself"
          >
            <p>{t("protection.protectYourself")}</p>
            <ActionForm action="set-protection">
              <input type="hidden" name="personId" value={me.personId} />
              <input type="hidden" name="protected" value="1" />
              <button type="submit" className={buttonClass} data-testid="protect-yourself-confirm">
                {t("protection.protectYourselfAction")}
              </button>
            </ActionForm>
          </div>
        ) : (
          <DismissibleHint storageKey="protect-yourself-hint" hideLabel={t("protection.hide")}>
            <p>{t("protection.guardianHint")}</p>
            <a href="/me/privacy#protected-identity" className="underline">
              {t("protection.protectYourselfAction")}
            </a>
          </DismissibleHint>
        )
      ) : null}

      {duplicates.pairs.length > 0 || duplicates.merges.length > 0 ? (
        <section aria-labelledby="family-duplicates" className="space-y-3" data-testid="duplicates">
          <h2 id="family-duplicates" className="text-lg font-semibold">
            {t("family.duplicates.title")}
          </h2>
          {duplicates.pairs.map((pair) => (
            <div
              key={`${pair.person.person.id}-${pair.duplicate.person.id}`}
              className="space-y-2 rounded-md border border-protected p-3"
              data-testid="duplicate-pair"
            >
              <p>{t("family.duplicates.notice", { name: personLabel(pair.person.person) })}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {[pair.person, pair.duplicate].map((side) => (
                  <dl key={side.person.id} className="rounded-md bg-surface p-2 text-sm">
                    <dt className="font-medium">
                      <PersonName
                        avatar="xs"
                        person={side.person}
                        protectedLabel={protectedLabel}
                      />
                    </dt>
                    <dd>
                      {side.birthDate
                        ? t("family.born", { date: date(`${side.birthDate}T00:00:00Z`) })
                        : null}
                    </dd>
                    <dd>
                      {side.clubs.length
                        ? side.clubs.map((c) => c.name).join(", ")
                        : t("family.duplicates.noClubs")}
                    </dd>
                    <dd>
                      {t("family.duplicates.guardians", {
                        names: side.guardians.map((g) => personLabel(g)).join(", "),
                      })}
                    </dd>
                  </dl>
                ))}
              </div>
              {pair.canMerge ? (
                <ActionForm action="merge-people">
                  <input type="hidden" name="personId" value={pair.person.person.id} />
                  <input type="hidden" name="duplicatePersonId" value={pair.duplicate.person.id} />
                  <button type="submit" className={buttonClass} data-testid="merge">
                    {t("family.duplicates.merge")}
                  </button>
                </ActionForm>
              ) : (
                <p className="text-sm text-muted">{t("family.duplicates.otherMerges")}</p>
              )}
            </div>
          ))}
          {duplicates.merges.map((merge) => (
            <ActionForm
              key={merge.mergeId}
              action="undo-merge"
              className="flex flex-wrap items-center gap-2"
              testId="undo-merge"
            >
              <input type="hidden" name="mergeId" value={merge.mergeId} />
              <span className="text-sm">
                {t("family.duplicates.merged", {
                  name: personLabel(merge.kept),
                  date: date(merge.undoUntil),
                })}
              </span>
              <button type="submit" className={buttonClass} data-testid="undo">
                {t("family.duplicates.undo")}
              </button>
            </ActionForm>
          ))}
        </section>
      ) : null}

      <section aria-labelledby="family-children" className="space-y-6">
        <h2 id="family-children" className="text-lg font-semibold">
          {t("family.children")}
        </h2>
        {children.length === 0 ? <p className="text-muted">{t("family.noChildren")}</p> : null}
        {children.map((ward, index) => {
          const list = guardians[index]!;
          const age = ward.birthDate ? ageOf(ward.birthDate) : null;
          const ownLogin =
            ward.hasLogin === false &&
            age !== null &&
            ward.ownLoginFromAge !== undefined &&
            age >= ward.ownLoginFromAge;
          return (
            <article
              key={ward.person.id}
              className="space-y-3 rounded-md border border-border p-4"
              data-testid="ward"
              data-person={ward.person.id}
            >
              <h3 className="flex flex-wrap items-center gap-2 text-lg font-medium">
                <a href={`/people/${ward.person.id}`} className="underline">
                  <PersonName avatar="xs" person={ward.person} protectedLabel={protectedLabel} />
                </a>
                {age !== null ? (
                  <span className="text-sm text-muted">{t("family.age", { age })}</span>
                ) : null}
                {ward.hasLogin ? <RoleBadge label={t("family.hasLogin")} /> : null}
              </h3>
              {ward.clubs?.length ? (
                <p className="text-sm text-muted">{ward.clubs.map((c) => c.name).join(", ")}</p>
              ) : null}
              {/* Chat (P2.1 part B, ADR 0047 rule 6): the child's chats and who is in them. */}
              <p className="text-sm">
                <a
                  href={`/me/family/${ward.person.id}/chats`}
                  className="underline"
                  data-testid="ward-chats"
                >
                  {t("chat.wardChats")}
                </a>
              </p>
              <p className="text-sm">
                {t("family.myRights", {
                  rights: ward.rights.map((r) => t(enumKey("guardianRights", r))).join(", "),
                })}
              </p>
              {/* Profile picture (P3.3): below the consent age only a guardian sets it. */}
              {ward.rights.includes("act_on_behalf") ? (
                <details data-testid="ward-picture">
                  <summary className="cursor-pointer">{t("pictures.wardPicture")}</summary>
                  <div className="mt-3">
                    <PictureEditor person={ward.person} testId={`ward-picture-${ward.person.id}`} />
                  </div>
                </details>
              ) : null}
              {childProfiles[index]?.protection ? (
                <ProtectionControls
                  personId={ward.person.id}
                  protection={childProfiles[index].protection}
                  ward
                  testId="ward-protection"
                />
              ) : null}
              <h4 className="font-medium">
                {t("family.guardiansOf", { name: personLabel(ward.person) })}
              </h4>
              <ul className="divide-y divide-border">
                {list.guardians.map((g) => (
                  <GuardianRow key={g.guardianshipId} entry={g} allowActOnBehalf />
                ))}
              </ul>
              <PendingInvitations invitations={list.invitations} />
              <details>
                <summary className="cursor-pointer" data-testid="open-invite">
                  {t("family.invite")}
                </summary>
                <div className="mt-3">
                  <LinkForms
                    wardId={ward.person.id}
                    selfId={me.personId}
                    fullKinds
                    allowActOnBehalf
                  />
                </div>
              </details>
              {ownLogin ? (
                <details>
                  <summary className="cursor-pointer" data-testid="open-own-login">
                    {t("family.ownLogin.title")}
                  </summary>
                  <ActionForm action="give-own-login" className="mt-2 space-y-2">
                    <input type="hidden" name="personId" value={ward.person.id} />
                    <label className="block space-y-1">
                      <span className="text-sm">{t("family.ownLogin.email")}</span>
                      <input
                        type="email"
                        name="email"
                        required
                        className={inputClass}
                        data-testid="own-login-email"
                      />
                    </label>
                    <button type="submit" className={buttonClass} data-testid="own-login-submit">
                      {t("family.ownLogin.send")}
                    </button>
                  </ActionForm>
                </details>
              ) : null}
              {carpoolAges[index] ? (
                <ActionForm action="carpool-age" className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="personId" value={ward.person.id} />
                  <input type="hidden" name="back" value="/me/family" />
                  <label className="block space-y-1">
                    <span className="text-sm">{t("carpool.selfBookingAge")}</span>
                    <input
                      name="age"
                      type="number"
                      min={7}
                      max={18}
                      defaultValue={carpoolAges[index].age ?? ""}
                      placeholder={String(carpoolAges[index].defaultAge)}
                      className={inputClass}
                      data-testid="carpool-age"
                    />
                  </label>
                  <button type="submit" className={buttonClass}>
                    {t("carpool.save")}
                  </button>
                  <p className="w-full text-xs text-muted">
                    {t("carpool.selfBookingAgeHint", { age: carpoolAges[index].defaultAge })}
                  </p>
                </ActionForm>
              ) : null}
              {ward.hasLogin === false && ward.ownLoginFromAge !== undefined ? (
                <p className="text-xs text-muted">
                  {t("family.ownLogin.rule", { age: ward.ownLoginFromAge })}
                </p>
              ) : null}
              {ward.hasLogin === false ? (
                <a
                  href={`/me/family/${ward.person.id}/erase`}
                  className="text-sm text-accent underline"
                  data-testid="open-ward-erasure"
                >
                  {t("privacy.wardErasure.open", { name: personLabel(ward.person) })}
                </a>
              ) : null}
            </article>
          );
        })}
      </section>

      {sharedWithMe.length > 0 ? (
        <section aria-labelledby="family-shared" className="space-y-3" data-testid="shared-with-me">
          <h2 id="family-shared" className="text-lg font-semibold">
            {t("family.sharedWithMe")}
          </h2>
          <ul className="divide-y divide-border">
            {sharedWithMe.map((w, index) => {
              const own = shared[index]!.guardians.find((g) => g.isYou);
              return (
                <li key={w.person.id} className="space-y-1 py-2" data-testid="shared-ward">
                  <div className="flex flex-wrap items-center gap-2">
                    <PersonName avatar="xs" person={w.person} protectedLabel={protectedLabel} />
                  </div>
                  {own ? (
                    <ul>
                      <GuardianRow entry={own} allowActOnBehalf={false} />
                    </ul>
                  ) : null}
                  <p className="text-sm text-muted">
                    {t("family.sharedGuardians", {
                      names: shared[index]!.guardians.filter(
                        (g) => g.kind === "parent" || g.kind === "legal_guardian",
                      )
                        .map((g) => personLabel(g.person))
                        .join(", "),
                    })}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="family-helpers" className="space-y-3" data-testid="trusted-people">
        <h2 id="family-helpers" className="text-lg font-semibold">
          {t("family.helpers.title")}
        </h2>
        <p className="text-sm text-muted">{t("family.helpers.intro")}</p>
        {trusted.people.length === 0 ? (
          <p className="text-muted">{t("family.helpers.none")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {trusted.people.map((g) => (
              <GuardianRow key={g.guardianshipId} entry={g} allowActOnBehalf={trusted.canLink} />
            ))}
          </ul>
        )}
        <PendingInvitations invitations={trusted.invitations} />
        {trusted.canLink ? (
          <details>
            <summary className="cursor-pointer" data-testid="open-helper">
              {t("family.helpers.add")}
            </summary>
            <div className="mt-3">
              <LinkForms
                wardId={me.personId}
                selfId={me.personId}
                fullKinds={false}
                allowActOnBehalf
              />
            </div>
          </details>
        ) : (
          <p className="text-sm text-muted">{t("family.helpers.tooYoung")}</p>
        )}
      </section>

      <section aria-labelledby="family-add" className="space-y-3">
        <h2 id="family-add" className="text-lg font-semibold">
          {t("family.addChild.title")}
        </h2>
        <p className="text-sm text-muted">{t("family.addChild.intro")}</p>
        <ActionForm action="add-child" className="grid gap-3 sm:grid-cols-2" testId="add-child">
          <label className="block space-y-1">
            <span className="text-sm">{t("family.givenName")}</span>
            <input
              name="givenName"
              required
              maxLength={100}
              className={inputClass}
              data-testid="child-given"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm">{t("family.familyName")}</span>
            <input
              name="familyName"
              required
              maxLength={100}
              className={inputClass}
              data-testid="child-family"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm">{t("family.addChild.birthDate")}</span>
            <input
              type="date"
              name="birthDate"
              required
              className={inputClass}
              data-testid="child-birth"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm">{t("family.addChild.pin")}</span>
            <input name="personalIdentityNumber" maxLength={20} className={inputClass} />
          </label>
          <label className="block space-y-1">
            <span className="text-sm">{t("family.addChild.pinCountry")}</span>
            <select name="pinCountry" className={inputClass} defaultValue="SE">
              <option value="SE">{t("family.addChild.countries.SE")}</option>
              <option value="NO">{t("family.addChild.countries.NO")}</option>
            </select>
          </label>
          <label className="flex items-start gap-2 sm:col-span-2">
            <input
              type="checkbox"
              name="protectedIdentity"
              value="1"
              data-testid="add-child-protected"
            />
            <span>
              <span className="font-medium">{t("protection.addChild")}</span>
              <span className="block text-sm text-muted">{t("protection.addChildHint")}</span>
            </span>
          </label>
          <label className="block space-y-1">
            <span className="text-sm">{t("family.addChild.iAm")}</span>
            <select name="kind" className={inputClass} defaultValue="parent">
              <option value="parent">{t("guardianKinds.parent")}</option>
              <option value="legal_guardian">{t("guardianKinds.legal_guardian")}</option>
            </select>
          </label>
          <div className="sm:col-span-2">
            <button type="submit" className={buttonClass} data-testid="add-child-submit">
              {t("family.addChild.submit")}
            </button>
          </div>
        </ActionForm>
      </section>
    </div>
  );
}
