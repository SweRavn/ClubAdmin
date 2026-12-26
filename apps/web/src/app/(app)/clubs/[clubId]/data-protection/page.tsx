// SPDX-License-Identifier: AGPL-3.0-only
// "Dataskydd" (P3.31 part A, ADR 0091): the questions about personal data
// that wait for the reader, with their last days; who answers them and
// whether they are the club's appointed officer; and the way to consents,
// retention and the logs. The club managers have it too: they choose who
// answers, see that something is late, and get the questions when nobody is
// appointed. The API decides which questions each of them sees.
import { enumKey } from "@laganda/i18n";
import { PRIVACY_CASE_STATES, type PrivacyCasePerson } from "@laganda/shared";
import { EmptyState, formatDateTime, PersonName, RoleBadge } from "@laganda/ui";
import { Choices, foldClass, LinkButton, RowLink, TextLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { HelpButton } from "../../../../../components/help-button.tsx";
import { HistoryError } from "../../../../../components/history-list.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { AuthorityLine } from "../../../../../components/privacy-cases.tsx";
import {
  getClub,
  getMyClubs,
  getPrivacyCases,
  getPrivacyOverview,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("dataProtection.title") };
}

export default async function DataProtectionPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const state = PRIVACY_CASE_STATES.find((s) => s === query.state) ?? "waiting";
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, locale, timeZone, club, overview, cases, mine] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getClub(clubId),
    getPrivacyOverview(clubId),
    getPrivacyCases(clubId, state, cursor),
    getMyClubs(),
  ]);
  const base = `/clubs/${club.id}/data-protection`;
  if (!overview.page) {
    return (
      <div className="space-y-4">
        <PageHeading helpTopic="data-protection.cases">{t("dataProtection.title")}</PageHeading>
        <HistoryError code={overview.error} />
      </div>
    );
  }
  const o = overview.page;
  const permissions = mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? [];
  const day = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "medium" });
  const who = (p: PrivacyCasePerson) =>
    p.person ? (
      <PersonName person={p.person} protectedLabel={t("protected.tooltip")} />
    ) : (
      t(p.kind === "outsider" ? "dataProtection.outsider" : "dataProtection.aMember")
    );
  const links = [
    { href: `/clubs/${club.id}/privacy`, label: t("dataProtection.links.consents"), show: true },
    {
      href: `/clubs/${club.id}/privacy#rules`,
      label: t("dataProtection.links.retention"),
      show: true,
    },
    {
      href: `/clubs/${club.id}/profile-views`,
      label: t("administration.profileViews"),
      show: permissions.includes("club.profile_views.read"),
    },
    {
      href: `/clubs/${club.id}/audit`,
      label: t("dataProtection.links.audit"),
      show: permissions.includes("club.audit.read"),
    },
  ].filter((l) => l.show);
  return (
    <div className="max-w-3xl space-y-8">
      <div className="space-y-1">
        <PageHeading helpTopic="data-protection.cases">{t("dataProtection.title")}</PageHeading>
        <p className="text-sm text-muted">{t("dataProtection.intro")}</p>
      </div>
      <FormError code={query.error} />
      {o.clubLate !== null && o.clubLate > o.late ? (
        <p className="rounded-md bg-protected-soft px-3 py-2" data-testid="privacy-club-late">
          {t("dataProtection.clubLate", { count: o.clubLate })}
        </p>
      ) : null}

      <section className="space-y-3" aria-labelledby="questions">
        <h2 id="questions" className="text-xl font-semibold">
          {t("dataProtection.questions")}
        </h2>
        <p className="text-sm text-muted">
          {t("dataProtection.deadline", { months: o.authority.answerMonths })}
        </p>
        <Choices aria-label={t("dataProtection.questions")}>
          {PRIVACY_CASE_STATES.map((s) => (
            <a
              key={s}
              href={`${base}?state=${s}`}
              aria-current={s === state ? "page" : undefined}
              data-testid={`privacy-state-${s}`}
            >
              {s === "waiting"
                ? t("dataProtection.waitingCount", { count: o.waiting })
                : t(enumKey("dataProtection.states", s))}
            </a>
          ))}
        </Choices>
        {!cases.page ? (
          <HistoryError code={cases.error} />
        ) : cases.page.items.length > 0 ? (
          <ul className="divide-y divide-border" data-testid="privacy-cases">
            {cases.page.items.map((c) => (
              <li key={c.id} className="space-y-1 py-2" data-testid="privacy-case">
                <div className="flex flex-wrap items-center gap-2">
                  <RowLink href={`${base}/${c.id}`}>
                    {t(enumKey("dataProtection.kinds", c.kind))}
                  </RowLink>
                  {c.late ? <RoleBadge label={t("dataProtection.late")} /> : null}
                  {c.opened ? null : <RoleBadge label={t("dataProtection.notOpened")} />}
                  {c.outcome ? (
                    <RoleBadge label={t(enumKey("dataProtection.outcomes", c.outcome))} />
                  ) : null}
                </div>
                <p className="text-sm text-muted">
                  {who(c.asker)}
                  {c.subject ? (
                    <> · {t.rich("dataProtection.aboutPerson", { who: () => who(c.subject!) })}</>
                  ) : null}
                  {" · "}
                  {c.state === "waiting"
                    ? t("dataProtection.answerBy", { date: day(c.dueAt) })
                    : t("dataProtection.askedOn", { date: day(c.askedAt) })}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={t(enumKey("dataProtection.empty", state))} />
        )}
        {cases.page?.nextCursor ? (
          <LinkButton href={`${base}?state=${state}&cursor=${cases.page.nextCursor}`}>
            {t("dataProtection.more")}
          </LinkButton>
        ) : null}
      </section>

      <section className="space-y-3" aria-labelledby="contacts" data-testid="privacy-contacts">
        <div className="flex items-center gap-1">
          <h2 id="contacts" className="text-xl font-semibold">
            {t("dataProtection.contacts")}
          </h2>
          <HelpButton topic="data-protection.officer" about={t("dataProtection.contacts")} />
        </div>
        {o.contacts.length === 0 ? <p>{t("dataProtection.nobody")}</p> : null}
        <ul className="space-y-3">
          {o.contacts.map((c, i) => (
            <li
              key={c.person?.id ?? i}
              className="space-y-2 rounded-lg border border-border bg-raised p-4"
              data-testid="privacy-contact"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {c.person ? (
                    <PersonName person={c.person} protectedLabel={t("protected.tooltip")} />
                  ) : (
                    t("dataProtection.aMember")
                  )}
                </span>
                <RoleBadge
                  label={t(c.officer ? "dataProtection.officer" : "roles.data_protection_contact")}
                />
              </div>
              {c.conflicts.length > 0 && (c.officer || o.canChoose) ? (
                <p className="text-sm" data-testid="officer-conflict">
                  {t("dataProtection.conflict", {
                    tasks: new Intl.ListFormat(locale, { type: "conjunction" }).format(
                      c.conflicts.map((k) => t(enumKey("dataProtection.conflicts", k))),
                    ),
                  })}
                </p>
              ) : null}
              {o.canChoose && c.person ? (
                <>
                  {c.officer ? null : (
                    <details className="text-sm">
                      <summary className={foldClass}>{t("dataProtection.officerWhat")}</summary>
                      <p className="mt-1 whitespace-pre-line">
                        {t("dataProtection.officerDuties", { authority: o.authority.name })}
                      </p>
                    </details>
                  )}
                  <ActionForm action="privacy-officer" back={base}>
                    <input type="hidden" name="clubId" value={club.id} />
                    <input type="hidden" name="personId" value={c.person.id} />
                    <input type="hidden" name="officer" value={c.officer ? "0" : "1"} />
                    <button
                      type="submit"
                      className={secondaryButtonClass}
                      data-testid="privacy-officer"
                    >
                      {t(c.officer ? "dataProtection.endOfficer" : "dataProtection.makeOfficer")}
                    </button>
                  </ActionForm>
                </>
              ) : null}
            </li>
          ))}
        </ul>
        {o.canChoose ? (
          <LinkButton
            href={`/clubs/${club.id}/roles`}
            className={o.contacts.length === 0 ? buttonClass : undefined}
            data-testid="choose-contact"
          >
            {t(o.contacts.length === 0 ? "dataProtection.choose" : "dataProtection.change")}
          </LinkButton>
        ) : null}
      </section>

      <section className="space-y-2" aria-labelledby="more">
        <h2 id="more" className="text-xl font-semibold">
          {t("dataProtection.links.title")}
        </h2>
        <ul className="space-y-1">
          {links.map((l) => (
            <li key={l.href}>
              <TextLink href={l.href}>{l.label}</TextLink>
            </li>
          ))}
          {o.publicForm ? (
            <li>
              <TextLink href={o.publicForm}>{t("dataProtection.links.publicForm")}</TextLink>
            </li>
          ) : null}
        </ul>
        <AuthorityLine authority={o.authority} />
      </section>
    </div>
  );
}
