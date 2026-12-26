// SPDX-License-Identifier: AGPL-3.0-only
// Club overview: name, logo, managers, top-level groups, the club's time zone.
import { enumKey, profileName } from "@laganda/i18n";
import { EmptyState, PersonName } from "@laganda/ui";
import { getTranslations } from "next-intl/server";

import { clubProfile } from "../../../../components/activity-profiles.tsx";
import { AdministratorsBanner } from "../../../../components/administrators-banner.tsx";
import { ClubSetupBanner } from "../../../../components/club-setup-banner.tsx";
import { ClubTime } from "../../../../components/club-time.tsx";
import { Copy } from "../../../../components/copy.tsx";
import { Notice } from "../../../../components/form-error.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { UndeliveredEmails } from "../../../../components/undelivered-emails.tsx";
import {
  getActivityProfiles,
  getAdministrators,
  getClub,
  getClubGroups,
  getEntitlements,
  getMyClubs,
} from "../../../../server/data.ts";

type Params = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Params) {
  return { title: (await getClub((await params).clubId)).name };
}

export default async function ClubPage({ params, searchParams }: Params) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, club, groups, mine, entitlements, profiles] = await Promise.all([
    getTranslations(),
    getClub(clubId),
    getClubGroups(clubId),
    getMyClubs(),
    getEntitlements(clubId),
    getActivityProfiles(clubId, true),
  ]);
  const permissions = mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? [];
  const canManage = permissions.includes("club.roles.manage");
  const canSettings = permissions.includes("club.settings.update");
  // History and the audit log (P1.9): club managers.
  const canHistory = permissions.includes("club.history.read");
  const canAudit = permissions.includes("club.audit.read");
  // Billing (P1.13): club managers and treasurers, only with billing on.
  const canBilling =
    entitlements?.billingEnabled === true && permissions.includes("billing.subscription.read");
  // What the club does (P3.23): chosen, or a way there for those who choose.
  const activity = profiles.defaultProfile ? clubProfile(profiles).profile : null;
  const topLevel = groups.filter((g) => g.parentGroupId === null && !g.archived);
  // The administrator state (P1.15 A3) for those who read the roles.
  const canReadRoles = permissions.includes("club.roles.read");
  const administrators = canReadRoles ? await getAdministrators(club.id) : null;

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-4">
        {club.logo ? (
          <img
            src={club.logo}
            alt={t("club.logo", { club: club.name })}
            width={64}
            height={64}
            className="rounded-md"
          />
        ) : null}
        <PageHeading
          helpTopic="club.home"
          className="text-2xl font-semibold"
          data-testid="club-name"
        >
          {club.name}
        </PageHeading>
      </div>

      {query.welcome ? <Notice>{t("club.welcome")}</Notice> : null}
      {query.created ? <Notice>{t("club.created")}</Notice> : null}
      {query.setup ? <Notice>{t("clubSetup.closed")}</Notice> : null}
      <UndeliveredEmails flag={query.undelivered} />
      {canSettings ? <ClubSetupBanner clubId={club.id} /> : null}
      {administrators ? <AdministratorsBanner clubId={club.id} overview={administrators} /> : null}

      <section
        aria-labelledby="club-details"
        className="rounded-lg border border-border bg-raised p-4"
      >
        <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="club-details" className="text-lg font-semibold">
            {t("club.details")}
          </h2>
          {canSettings ? (
            <a
              href={`/clubs/${club.id}/settings`}
              className="text-sm text-accent underline"
              data-testid="club-settings-link"
            >
              {t("clubSettings.title")}
            </a>
          ) : null}
          {canBilling ? (
            <a
              href={`/clubs/${club.id}/billing`}
              className="text-sm text-accent underline"
              data-testid="club-billing-link"
            >
              {t("billing.nav")}
            </a>
          ) : null}
          {canReadRoles ? (
            <a
              href={`/clubs/${club.id}/roles`}
              className="text-sm text-accent underline"
              data-testid="club-roles-link"
            >
              {t("rolesAdmin.title")}
            </a>
          ) : null}
          {canReadRoles ? (
            <a
              href={`/clubs/${club.id}/administrators`}
              className="text-sm text-accent underline"
              data-testid="club-administrators-link"
            >
              {t("administrators.title")}
            </a>
          ) : null}
          <a
            href={`/clubs/${club.id}/privacy`}
            className="text-sm text-accent underline"
            data-testid="club-privacy-link"
          >
            {t("privacy.clubTitle")}
          </a>
          {canHistory ? (
            <>
              <a
                href={`/clubs/${club.id}/history?scope=club`}
                className="text-sm text-accent underline"
                data-testid="history-link"
              >
                {t("history.show")}
              </a>
              <a
                href={`/clubs/${club.id}/history`}
                className="text-sm text-accent underline"
                data-testid="club-history-link"
              >
                {t("history.clubTitle")}
              </a>
            </>
          ) : null}
          {permissions.includes("club.duties.read") ||
          permissions.includes("club.duty_types.manage") ? (
            <a
              href={`/clubs/${club.id}/duties`}
              className="text-sm text-accent underline"
              data-testid="club-duties-link"
            >
              {t("duties.title")}
            </a>
          ) : null}
          {permissions.includes("club.activities.read") ||
          permissions.includes("club.programmes.use") ? (
            <a
              href={`/clubs/${club.id}/programmes`}
              className="text-sm text-accent underline"
              data-testid="club-programmes-link"
            >
              {t("programmes.title")}
            </a>
          ) : null}
          {permissions.includes("club.sizes.read") ? (
            <a
              href={`/clubs/${club.id}/sizes`}
              className="text-sm text-accent underline"
              data-testid="club-sizes-link"
            >
              {t("sizes.clubTitle")}
            </a>
          ) : null}
          {permissions.includes("club.grants.read") ? (
            <a
              href={`/clubs/${club.id}/grants`}
              className="text-sm text-accent underline"
              data-testid="club-grants-link"
            >
              {t("grants.title")}
            </a>
          ) : null}
          {permissions.includes("club.plugins.manage") ? (
            <a
              href={`/clubs/${club.id}/plugins`}
              className="text-sm text-accent underline"
              data-testid="club-plugins-link"
            >
              {t("plugins.title")}
            </a>
          ) : null}
          {canAudit ? (
            <a
              href={`/clubs/${club.id}/audit`}
              className="text-sm text-accent underline"
              data-testid="club-audit-link"
            >
              {t("audit.title")}
            </a>
          ) : null}
          {permissions.includes("club.profile_views.read") ? (
            <>
              <a
                href={`/clubs/${club.id}/protected`}
                className="text-sm text-accent underline"
                data-testid="club-protected-link"
              >
                {t("protection.protectedMembers")}
              </a>
              <a
                href={`/clubs/${club.id}/profile-views`}
                className="text-sm text-accent underline"
                data-testid="club-profile-views-link"
              >
                {t("protection.profileViews")}
              </a>
            </>
          ) : null}
        </div>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          {activity || profiles.canManage ? (
            <>
              <dt className="text-muted">{t("administration.activity")}</dt>
              <dd data-testid="club-activity">
                {activity
                  ? profileName(t, { key: activity.key, name: activity.content.name })
                  : t("profiles.admin.none")}{" "}
                {profiles.canManage ? (
                  <a
                    href={`/clubs/${club.id}/activity-profiles`}
                    className="text-accent underline"
                    aria-label={`${t(activity ? "profiles.group.change" : "profiles.admin.pick")}: ${t("administration.activity")}`}
                    data-testid="club-activity-change"
                  >
                    {t(activity ? "profiles.group.change" : "profiles.admin.pick")}
                  </a>
                ) : null}
              </dd>
            </>
          ) : null}
          <dt className="text-muted">{t("club.timeZone")}</dt>
          <dd>{club.timeZone}</dd>
          <dt className="text-muted">{t("club.localTime")}</dt>
          <dd data-testid="club-time">
            <ClubTime value={new Date()} timeZone={club.timeZone} timeStyle="short" />
          </dd>
          {club.email ? (
            <>
              <dt className="text-muted">{t("clubSettings.email")}</dt>
              <dd>
                <a href={`mailto:${club.email}`} className="underline">
                  {club.email}
                </a>{" "}
                <Copy text={club.email} what={t("clubSettings.email")} />
              </dd>
            </>
          ) : null}
          {(club.phoneNumbers ?? []).map((p) => (
            <div key={p.id} className="contents" data-testid="club-phone">
              <dt className="text-muted">{p.label}</dt>
              <dd>
                <a href={`tel:${p.number.replace(/[^+0-9]/g, "")}`} className="underline">
                  {p.number}
                </a>{" "}
                <Copy text={p.number} what={p.label} />
              </dd>
            </div>
          ))}
          {club.address ? (
            <>
              <dt className="text-muted">{t("clubSettings.address")}</dt>
              <dd>
                {club.address.street}, {club.address.postalCode} {club.address.city}
              </dd>
            </>
          ) : null}
          {club.organizationNumber ? (
            <>
              <dt className="text-muted">{t("clubSettings.organizationNumber")}</dt>
              <dd>{club.organizationNumber}</dd>
            </>
          ) : null}
        </dl>
      </section>

      <section aria-labelledby="club-managers">
        <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="club-managers" className="text-lg font-semibold">
            {t("club.managers")}
          </h2>
          {canManage ? (
            <a href={`/clubs/${club.id}/managers`} className="text-sm text-accent underline">
              {t("managers.manage")}
            </a>
          ) : null}
        </div>
        {club.managers.length === 0 ? (
          <p className="text-muted">{t("club.noManagers")}</p>
        ) : (
          <ul className="space-y-1" data-testid="club-managers">
            {club.managers.map((person) => (
              <li key={person.id}>
                <PersonName
                  person={person}
                  href={`/people/${person.id}?clubId=${club.id}`}
                  protectedLabel={t("protected.tooltip")}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="club-groups">
        <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="club-groups" className="text-lg font-semibold">
            {t("club.groups")}
          </h2>
          <a href={`/clubs/${club.id}/groups`} className="text-sm text-accent underline">
            {t("club.allGroups")}
          </a>
          <a
            href={`/clubs/${club.id}/events`}
            className="text-sm text-accent underline"
            data-testid="club-events-link"
          >
            {t("events.title")}
          </a>
        </div>
        {topLevel.length === 0 ? (
          <EmptyState title={t("groups.empty")} headingLevel={3} />
        ) : (
          <ul className="flex flex-wrap gap-2">
            {topLevel.map((group) => (
              <li key={group.id}>
                <a
                  href={`/groups/${group.id}`}
                  className="inline-block rounded-md border border-border px-3 py-1.5 hover:bg-surface"
                >
                  {group.name}{" "}
                  <span className="text-sm text-muted">· {t(enumKey("kinds", group.kind))}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
