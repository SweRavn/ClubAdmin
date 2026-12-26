// SPDX-License-Identifier: AGPL-3.0-only
// Club overview: name, logo, managers, top-level groups, the club's time zone.
import { enumKey, profileName } from "@laganda/i18n";
import { EmptyState, PersonName } from "@laganda/ui";
import { LinkButton, LinkRows, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { clubProfile } from "../../../../components/activity-profiles.tsx";
import { AdministratorsBanner } from "../../../../components/administrators-banner.tsx";
import { ClubSetupBanner } from "../../../../components/club-setup-banner.tsx";
import { ClubTime } from "../../../../components/club-time.tsx";
import { Copy } from "../../../../components/copy.tsx";
import { Notice } from "../../../../components/form-error.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { PageHeader } from "../../../../components/thing-header.tsx";
import { UndeliveredEmails } from "../../../../components/undelivered-emails.tsx";
import {
  getActivityProfiles,
  getAdministrators,
  getClub,
  getClubGroups,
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
  const [t, club, groups, mine, profiles] = await Promise.all([
    getTranslations(),
    getClub(clubId),
    getClubGroups(clubId),
    getMyClubs(),
    getActivityProfiles(clubId, true),
  ]);
  const permissions = mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? [];
  const canManage = permissions.includes("club.roles.manage");
  const canSettings = permissions.includes("club.settings.update");
  // History (P1.9): club managers.
  const canHistory = permissions.includes("club.history.read");
  // What the club does (P3.23): chosen, or a way there for those who choose.
  const activity = profiles.defaultProfile ? clubProfile(profiles).profile : null;
  const topLevel = groups.filter((g) => g.parentGroupId === null && !g.archived);
  // The administrator state (P1.15 A3) for those who read the roles.
  const canReadRoles = permissions.includes("club.roles.read");
  const administrators = canReadRoles ? await getAdministrators(club.id) : null;

  return (
    <div className="space-y-8">
      <PageHeader
        heading={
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
        }
        actions={
          canSettings ? (
            <LinkButton href={`/clubs/${club.id}/settings`} data-testid="club-settings-link">
              {t("clubSettings.title")}
            </LinkButton>
          ) : null
        }
        parts={{
          name: club.name,
          tabs: [],
          more: [
            {
              key: "privacy",
              href: `/clubs/${club.id}/privacy`,
              label: t("privacy.clubTitle"),
              testId: "club-privacy-link",
            },
            canHistory && {
              key: "history",
              href: `/clubs/${club.id}/history?scope=club`,
              label: t("history.show"),
              testId: "history-link",
            },
            canHistory && {
              key: "club-history",
              href: `/clubs/${club.id}/history`,
              label: t("history.clubTitle"),
              testId: "club-history-link",
            },
          ],
        }}
      />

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
        <h2 id="club-details" className="mb-2 text-lg font-semibold">
          {t("club.details")}
        </h2>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          {activity || profiles.canManage ? (
            <>
              <dt className="text-muted">{t("administration.activity")}</dt>
              <dd data-testid="club-activity">
                {activity
                  ? profileName(t, { key: activity.key, name: activity.content.name })
                  : t("profiles.admin.none")}{" "}
                {profiles.canManage ? (
                  <TextLink
                    href={`/clubs/${club.id}/activity-profiles`}
                    aria-label={`${t(activity ? "profiles.group.change" : "profiles.admin.pick")}: ${t("administration.activity")}`}
                    data-testid="club-activity-change"
                  >
                    {t(activity ? "profiles.group.change" : "profiles.admin.pick")}
                  </TextLink>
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
                <TextLink href={`mailto:${club.email}`}>{club.email}</TextLink>{" "}
                <Copy text={club.email} what={t("clubSettings.email")} />
              </dd>
            </>
          ) : null}
          {(club.phoneNumbers ?? []).map((p) => (
            <div key={p.id} className="contents" data-testid="club-phone">
              <dt className="text-muted">{p.label}</dt>
              <dd>
                <TextLink href={`tel:${p.number.replace(/[^+0-9]/g, "")}`}>{p.number}</TextLink>{" "}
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
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id="club-managers" className="text-lg font-semibold">
            {t("club.managers")}
          </h2>
          {canManage ? (
            <LinkButton href={`/clubs/${club.id}/managers`}>{t("managers.manage")}</LinkButton>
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
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id="club-groups" className="text-lg font-semibold">
            {t("club.groups")}
          </h2>
          <LinkButton href={`/clubs/${club.id}/groups`}>{t("club.allGroups")}</LinkButton>
        </div>
        {topLevel.length === 0 ? (
          <EmptyState title={t("groups.empty")} headingLevel={3} />
        ) : (
          <LinkRows
            testId="club-top-groups"
            items={topLevel.map((group) => ({
              key: group.id,
              href: `/groups/${group.id}`,
              label: group.name,
              hint: t(enumKey("kinds", group.kind)),
            }))}
          />
        )}
      </section>
    </div>
  );
}
