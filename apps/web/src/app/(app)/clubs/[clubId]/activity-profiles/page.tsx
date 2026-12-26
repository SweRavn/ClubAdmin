// SPDX-License-Identifier: AGPL-3.0-only
// "Idrott och verksamhet" (P3.23, ADR 0073): first what the club does, chosen
// with one tap, and what that gives its groups; then every activity profile,
// the club's own and the built-in ones, and each one's tools, on and off with
// one tap. Everyone in the club may read; club managers change.
import { enumKey, profileName } from "@laganda/i18n";
import { ACTIVITY_TOOL_KEYS, type ActivityProfile } from "@laganda/shared";
import { RoleBadge } from "@laganda/ui";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import {
  clubProfile,
  ClubProfileChoice,
  ProfileFacts,
  profileReferenceOf,
} from "../../../../../components/activity-profiles.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getActivityProfiles } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("profiles.admin.title") };
}

export default async function ActivityProfilesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const list = await getActivityProfiles(clubId, true);
  const { reference, profile: current } = clubProfile(list);
  const nameOf = (profile: ActivityProfile) =>
    profileName(t, { key: profile.key, name: profile.content.name });
  const base = `/clubs/${clubId}/activity-profiles`;

  const tools = (profile: ActivityProfile) => {
    const shown = ACTIVITY_TOOL_KEYS.filter(
      (tool) => profile.content.tools.includes(tool) || profile.enabledTools.includes(tool),
    );
    if (shown.length === 0) return null;
    return (
      <ul className="space-y-1">
        {shown.map((tool) => {
          const on = profile.enabledTools.includes(tool);
          const name = t(enumKey("profiles.toolNames", tool));
          return (
            <li key={tool} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-48">{name}</span>
              {list.canManage && !profile.archived ? (
                <ActionForm action="activity-profile-tool" className="flex gap-1">
                  <input type="hidden" name="clubId" value={clubId} />
                  <input type="hidden" name="profile" value={profileReferenceOf(profile)} />
                  <input type="hidden" name="tool" value={tool} />
                  {([true, false] as const).map((value) => (
                    <button
                      key={String(value)}
                      type="submit"
                      name="enabled"
                      value={String(value)}
                      aria-pressed={on === value}
                      aria-label={`${name}: ${t(value ? "profiles.admin.toolOn" : "profiles.admin.toolOff")}`}
                      className={on === value ? buttonClass : secondaryButtonClass}
                      data-testid={`tool-${tool}-${value ? "on" : "off"}`}
                    >
                      {t(value ? "profiles.admin.toolOn" : "profiles.admin.toolOff")}
                    </button>
                  ))}
                </ActionForm>
              ) : (
                <span className="text-muted">
                  {t(on ? "profiles.admin.toolOn" : "profiles.admin.toolOff")}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  const item = (profile: ActivityProfile) => {
    const mine = profileReferenceOf(profile);
    const isDefault = mine === reference;
    const name = nameOf(profile);
    return (
      <li
        key={mine}
        className="space-y-2 p-3"
        data-testid="activity-profile"
        data-profile={profile.key ?? profile.id}
      >
        <h4 className="flex flex-wrap items-center gap-2">
          <span className={profile.archived ? "text-muted line-through" : "font-medium"}>
            {name}
          </span>
          <span className="text-sm text-muted">
            {t(enumKey("profiles.families", profile.content.family))}
          </span>
          {isDefault ? <RoleBadge tone="accent" label={t("profiles.admin.clubDefault")} /> : null}
          {profile.archived ? <RoleBadge label={t("profiles.admin.archived")} /> : null}
        </h4>
        {profile.archived ? (
          <p className="text-sm text-muted">{t("profiles.admin.archivedHint")}</p>
        ) : null}
        <ProfileFacts content={profile.content} />
        {tools(profile)}
        {list.canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            {profile.id && !profile.archived ? (
              <a
                className={secondaryButtonClass}
                href={`${base}/edit?profile=${encodeURIComponent(mine)}`}
                aria-label={`${t("profiles.admin.edit")}: ${name}`}
              >
                {t("profiles.admin.edit")}
              </a>
            ) : null}
            <a
              className={secondaryButtonClass}
              href={`${base}/edit?from=${encodeURIComponent(mine)}`}
              aria-label={`${t("profiles.admin.copy")}: ${name}`}
              data-testid="profile-copy"
            >
              {t("profiles.admin.copy")}
            </a>
            {profile.id ? (
              <ActionForm action="activity-profile-archive">
                <input type="hidden" name="clubId" value={clubId} />
                <input type="hidden" name="profileId" value={profile.id} />
                <input type="hidden" name="archived" value={String(!profile.archived)} />
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  aria-label={`${t(profile.archived ? "profiles.admin.restore" : "profiles.admin.archive")}: ${name}`}
                >
                  {t(profile.archived ? "profiles.admin.restore" : "profiles.admin.archive")}
                </button>
              </ActionForm>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  };

  const own = list.items.filter((p) => p.id !== null);
  const listClass = "divide-y divide-border rounded-lg border border-border";
  return (
    <div className="space-y-6" data-testid="activity-profiles">
      <PageHeading helpTopic="groups.profile">{t("profiles.admin.title")}</PageHeading>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("profiles.admin.saved")}</Notice> : null}

      <section className="space-y-3" aria-labelledby="club-activity" data-testid="club-activity">
        <h2 id="club-activity" className="text-lg font-semibold">
          {t("profiles.admin.choose")}
        </h2>
        {list.canManage ? (
          <>
            {list.defaultProfile ? null : <p>{t("profiles.admin.notChosen")}</p>}
            <ClubProfileChoice clubId={clubId} list={list} testId="club-profile" />
            <p className="max-w-prose text-sm text-muted">
              {t("profiles.admin.clubDefaultHint")} {t("profiles.admin.several")}{" "}
              <a href={`/clubs/${clubId}/groups`} className="underline">
                {t("nav.groups")}
              </a>
            </p>
            <p className="text-sm text-muted">
              {t("profiles.group.missing")}{" "}
              <a href={`${base}/edit`} className="underline" data-testid="club-activity-own">
                {t("profiles.group.missingManager")}
              </a>
            </p>
          </>
        ) : (
          <p className="font-medium">
            {list.defaultProfile && current ? nameOf(current) : t("profiles.admin.none")}
          </p>
        )}
        {current ? (
          <div
            className="space-y-2 rounded-lg border border-border bg-raised p-4"
            data-testid="club-activity-brings"
          >
            <h3 className="font-medium">{t("profiles.admin.brings", { name: nameOf(current) })}</h3>
            <ProfileFacts content={current.content} />
            {current.enabledTools.length > 0 ? (
              <p className="text-sm">
                <span className="text-muted">{t("profiles.admin.tools")}</span>{" "}
                {ACTIVITY_TOOL_KEYS.filter((tool) => current.enabledTools.includes(tool))
                  .map((tool) => t(enumKey("profiles.toolNames", tool)))
                  .join(", ")}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="space-y-1" aria-labelledby="all-profiles">
        <h2 id="all-profiles" className="text-lg font-semibold">
          {t("profiles.admin.all")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("profiles.admin.intro")}</p>
      </section>
      <section className="space-y-2" data-testid="activity-profiles-own">
        <h3 className="font-semibold">{t("profiles.admin.own")}</h3>
        {own.length === 0 ? (
          <p className="max-w-prose text-sm text-muted">{t("profiles.admin.noOwn")}</p>
        ) : (
          <ul className={listClass}>{own.map(item)}</ul>
        )}
        {list.canManage ? (
          <a className={secondaryButtonClass} href={`${base}/edit`} data-testid="profile-new">
            {t("profiles.admin.new")}
          </a>
        ) : null}
      </section>
      <section className="space-y-2" data-testid="activity-profiles-shipped">
        <h3 className="font-semibold">{t("profiles.admin.shipped")}</h3>
        <ul className={listClass}>{list.items.filter((p) => p.id === null).map(item)}</ul>
      </section>
    </div>
  );
}
