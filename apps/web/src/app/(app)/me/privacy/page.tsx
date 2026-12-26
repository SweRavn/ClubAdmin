// SPDX-License-Identifier: AGPL-3.0-only
// "Integritet och skydd", everything about one's own data on one page: my
// privacy (P1.8a): the consents of me and my children per club, with
// the club's text; my assignments and leaving a club; the clubs' privacy
// policies. P1.8b: "download my data" for me and my children, and deleting
// my account. P1.12 (ADR 0022): my protected identity and who has viewed my
// profile; children's protection is on the family page. Every change is a
// plain form (works without JavaScript).

import { helpAddress } from "@laganda/help";
import { enumKey } from "@laganda/i18n";
import { isFullGuardianshipKind } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { foldClass, LinkButton, secondaryButtonClass, TextLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../components/action-form.tsx";
import { Appearances } from "../../../../components/appearances.tsx";
import { DownloadNow } from "../../../../components/download-now.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { HelpButton } from "../../../../components/help-button.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { ProtectionControls } from "../../../../components/protection.tsx";
import {
  getDataExports,
  getMe,
  getMyConsents,
  getMyWards,
  getPerson,
} from "../../../../server/data.ts";
import { downloadAgain, idParam } from "../../../../server/return-to.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const EXPORT_STATUS = {
  queued: "privacy.exports.status.queued",
  ready: "privacy.exports.status.ready",
  failed: "privacy.exports.status.failed",
  expired: "privacy.exports.status.expired",
} as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("privacy.title") };
}

export default async function MyPrivacyPage({ searchParams }: Props) {
  const [t, locale, timeZone, query, me, consents, exports, wards] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    searchParams,
    getMe(),
    getMyConsents(),
    getDataExports(),
    getMyWards(),
  ]);
  const profile = await getPerson(me.personId, null);
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "medium" });
  const [failed, download] = [idParam(query.export), idParam(query.download)];
  const children = wards.wards.filter((w) => isFullGuardianshipKind(w.kind));
  return (
    <div className="max-w-3xl space-y-8">
      <PageHeading helpTopic="privacy.mine">{t("privacy.title")}</PageHeading>
      <p className="text-sm text-muted">{t("privacy.intro")}</p>
      <nav aria-label={t("privacy.onThisPage")}>
        <ul className="flex flex-wrap gap-x-4 text-sm" data-testid="privacy-sections">
          {(
            [
              ["consents", t("privacy.consents")],
              ["protected-identity", t("protection.name")],
              ["access-log", t("protection.accessLog")],
              ["ask", t("dataProtection.ask.title")],
              ["exports", t("privacy.exports.title")],
              ["deletion", t("privacy.deletion.title")],
            ] as const
          ).map(([id, label]) => (
            <li key={id}>
              <TextLink href={`#${id}`}>{label}</TextLink>
            </li>
          ))}
        </ul>
      </nav>
      {query.protection === "on" ? <Notice>{t("protection.turnedOn")}</Notice> : null}
      {query.protection === "off" ? <Notice>{t("protection.turnedOff")}</Notice> : null}
      {query.consent === "given" ? <Notice>{t("privacy.consentGiven")}</Notice> : null}
      {query.consent === "withdrawn" ? <Notice>{t("privacy.consentWithdrawn")}</Notice> : null}
      {query.left ? <Notice>{t("privacy.left")}</Notice> : null}
      {query.steppedDown ? <Notice>{t("privacy.steppedDown")}</Notice> : null}
      {query.exported ? <Notice>{t("privacy.exports.requested")}</Notice> : null}
      <FormError
        code={query.error}
        returnTo={failed ? downloadAgain("/me/privacy", failed) : undefined}
      />
      {download && !query.error ? (
        <DownloadNow href={`/me/privacy/exports/${download}/download`} />
      ) : null}

      <section className="space-y-4" aria-labelledby="consents">
        <h2 id="consents" className="text-xl font-semibold">
          {t("privacy.consents")}
        </h2>
        {consents.clubs.length === 0 ? (
          <p className="text-sm text-muted">{t("privacy.noClubs")}</p>
        ) : null}
        {consents.clubs.map((club) => (
          <div
            key={club.clubId}
            className="space-y-3 rounded-lg border border-border bg-raised p-4"
            data-testid={`consents-${club.clubId}`}
          >
            <div className="flex flex-wrap items-baseline gap-3">
              <h3 className="text-lg font-semibold">{club.clubName}</h3>
              <TextLink href={`/clubs/${club.clubId}/privacy`} className="text-sm">
                {t("privacy.policyLink")}
              </TextLink>
            </div>
            {club.texts.length === 0 ? (
              <p className="text-sm text-muted">{t("privacy.noneAsked")}</p>
            ) : null}
            {club.people.map(({ person, purposes }) => (
              <div key={person.id} className="space-y-2">
                <h4 className="font-medium">
                  {person.id === me.personId ? t("privacy.me") : personLabel(person)}
                </h4>
                <ul className="divide-y divide-border">
                  {purposes.map((p) => {
                    const text = club.texts.find((x) => x.purpose === p.purpose);
                    return (
                      <li
                        key={p.purpose}
                        className="space-y-1 py-2"
                        data-testid={`consent-${person.id}-${p.purpose}`}
                      >
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="font-medium">
                            {t(enumKey("consentPurposes", p.purpose))}
                          </span>
                          <span className="text-sm text-muted">
                            {!p.applicable
                              ? t("privacy.notApplicable")
                              : p.consent
                                ? t("privacy.givenOn", {
                                    when: formatDateTime(p.consent.givenAt, {
                                      locale,
                                      timeZone,
                                      dateStyle: "medium",
                                    }),
                                    by: p.consent.givenBy ? personLabel(p.consent.givenBy) : "–",
                                  })
                                : t("privacy.notGiven")}
                          </span>
                          {p.waitingFor ? (
                            <span className="basis-full text-sm" data-testid="consent-waiting">
                              {t(
                                p.waitingFor === "guardian"
                                  ? "privacy.waitingForGuardian"
                                  : "privacy.waitingForPerson",
                              )}
                            </span>
                          ) : null}
                          {p.consent && !p.consent.current ? (
                            <span className="text-sm text-accent">{t("privacy.newText")}</span>
                          ) : null}
                          <span className="ml-auto flex gap-2">
                            {p.mayConfirm ? (
                              <ActionForm action="confirm-consent" back="/me/privacy">
                                <input type="hidden" name="personId" value={person.id} />
                                <input type="hidden" name="clubId" value={club.clubId} />
                                <input type="hidden" name="purpose" value={p.purpose} />
                                <button
                                  type="submit"
                                  className={buttonClass}
                                  data-testid={`confirm-${person.id}-${p.purpose}`}
                                >
                                  {t("privacy.confirm")}
                                </button>
                              </ActionForm>
                            ) : null}
                            {p.mayGive && text ? (
                              <ActionForm action="give-consent" back="/me/privacy">
                                <input type="hidden" name="personId" value={person.id} />
                                <input type="hidden" name="clubId" value={club.clubId} />
                                <input type="hidden" name="purpose" value={p.purpose} />
                                <input type="hidden" name="textVersion" value={text.textVersion} />
                                <button
                                  type="submit"
                                  className={buttonClass}
                                  data-testid={`give-${person.id}-${p.purpose}`}
                                >
                                  {t("privacy.give")}
                                </button>
                              </ActionForm>
                            ) : null}
                            {p.mayWithdraw ? (
                              <ActionForm action="withdraw-consent" back="/me/privacy">
                                <input type="hidden" name="personId" value={person.id} />
                                <input type="hidden" name="clubId" value={club.clubId} />
                                <input type="hidden" name="purpose" value={p.purpose} />
                                <button
                                  type="submit"
                                  className={secondaryButtonClass}
                                  data-testid={`withdraw-${person.id}-${p.purpose}`}
                                >
                                  {t("privacy.withdraw")}
                                </button>
                              </ActionForm>
                            ) : null}
                          </span>
                        </div>
                        {text ? (
                          <details className="text-sm">
                            <summary className={foldClass}>{t("privacy.readText")}</summary>
                            <p className="mt-1 whitespace-pre-line">{text.body}</p>
                          </details>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <LinkButton
                  href={`/me/privacy/leave?clubId=${club.clubId}&personId=${person.id}`}
                  data-testid={`leave-${club.clubId}-${person.id}`}
                >
                  {person.id === me.personId
                    ? t("privacy.leaveSelf", { club: club.clubName })
                    : t("privacy.leaveFor", { club: club.clubName, name: personLabel(person) })}
                </LinkButton>
              </div>
            ))}
          </div>
        ))}
      </section>

      <Appearances
        meId={me.personId}
        cursor={typeof query.appearances === "string" ? query.appearances : null}
        removed={query.appearance === "removed"}
      />

      <section
        className="space-y-2"
        aria-labelledby="protected-identity"
        data-testid="protection-section"
      >
        <div className="flex items-center gap-1">
          <h2 id="protected-identity" className="text-xl font-semibold">
            {t("protection.name")}
          </h2>
          <HelpButton topic="protection.mine" about={t("protection.name")} />
        </div>
        {profile.protection ? (
          <ProtectionControls personId={me.personId} protection={profile.protection} />
        ) : null}
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <TextLink href={helpAddress(locale, "protected-identity")}>
            {t("protection.help")}
          </TextLink>
          <LinkButton href="/me/family">{t("family.title")}</LinkButton>
        </p>
      </section>

      <section className="space-y-2" aria-labelledby="access-log">
        <h2 id="access-log" className="text-xl font-semibold">
          {t("protection.accessLog")}
        </h2>
        <p className="text-sm text-muted">{t("protection.accessLogIntro")}</p>
        <LinkButton href={`/people/${me.personId}/access-log`} data-testid="my-access-log">
          {t("protection.accessLogOpen")}
        </LinkButton>
      </section>

      {/* P3.31 (ADR 0091): the club answers, within the time the law gives. */}
      <section className="space-y-2" aria-labelledby="ask">
        <div className="flex items-center gap-1">
          <h2 id="ask" className="text-xl font-semibold">
            {t("dataProtection.ask.title")}
          </h2>
          <HelpButton topic="data-protection.ask" about={t("dataProtection.ask.title")} />
        </div>
        <p className="text-sm text-muted">{t("dataProtection.ask.short")}</p>
        <LinkButton href="/me/privacy/questions" data-testid="open-privacy-questions">
          {t("dataProtection.ask.open")}
        </LinkButton>
      </section>

      <section className="space-y-3" aria-labelledby="exports" id="exports" data-testid="exports">
        <h2 id="exports-title" className="text-xl font-semibold">
          {t("privacy.exports.title")}
        </h2>
        <p className="text-sm text-muted">{t("privacy.exports.intro")}</p>
        {/* P1.9: history panels are for club managers and registrars; the person's own history is here. */}
        <p className="text-sm text-muted">{t("privacy.exports.includesHistory")}</p>
        <div className="flex flex-wrap gap-2">
          <ActionForm action="request-export" back="/me/privacy">
            <button type="submit" className={buttonClass} data-testid="request-export-self">
              {t("privacy.exports.requestSelf")}
            </button>
          </ActionForm>
          {children.map((w) => (
            <ActionForm key={w.person.id} action="request-export" back="/me/privacy">
              <input type="hidden" name="personId" value={w.person.id} />
              <button
                type="submit"
                className={secondaryButtonClass}
                data-testid={`request-export-${w.person.id}`}
              >
                {t("privacy.exports.requestFor", { name: personLabel(w.person) })}
              </button>
            </ActionForm>
          ))}
        </div>
        {exports.items.length === 0 ? (
          <p className="text-sm text-muted">{t("privacy.exports.none")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {exports.items.map((x) => (
              <li
                key={x.id}
                className="flex flex-wrap items-center gap-3 px-3 py-2"
                data-testid="data-export"
                data-status={x.status}
              >
                <span className="font-medium">
                  {x.subjectPersonId === me.personId
                    ? t("privacy.me")
                    : x.subject
                      ? personLabel(x.subject)
                      : "–"}
                </span>
                <span className="text-sm text-muted">
                  {t("privacy.exports.created", { date: date(x.createdAt) })}
                </span>
                <span className="text-sm">{t(EXPORT_STATUS[x.status])}</span>
                {x.status === "ready" && x.expiresAt ? (
                  <>
                    <span className="text-sm text-muted">
                      {t("privacy.exports.expires", { date: date(x.expiresAt) })}
                    </span>
                    <LinkButton
                      href={`/me/privacy/exports/${x.id}/download`}
                      className="ml-auto"
                      data-testid="download-export"
                    >
                      {t("privacy.exports.download")}
                    </LinkButton>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="deletion" data-testid="deletion">
        <h2 id="deletion" className="text-xl font-semibold">
          {t("privacy.deletion.title")}
        </h2>
        {me.pendingDeletion ? (
          <p className="text-sm">
            {t("privacy.deletion.scheduled", { date: date(me.pendingDeletion.scheduledFor) })}
          </p>
        ) : null}
        <LinkButton href="/me/privacy/delete" data-testid="open-deletion">
          {t("privacy.deletion.open")}
        </LinkButton>
      </section>
    </div>
  );
}
