// SPDX-License-Identifier: AGPL-3.0-only
// What a group does (P3.23, ADR 0073): its activity profile, chosen with one
// tap among the built-in ones and the club's own, or the same as the group
// above it or the club.
import { enumKey, profileName } from "@laganda/i18n";
import { PROFILE_FAMILIES } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { profileReferenceOf } from "../../../../../components/activity-profiles.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getActivityProfiles, getGroup } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("profiles.group.title") };
}

export default async function GroupProfilePage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const group = await getGroup(groupId);
  if (!group.canManage || group.archived || !group.profile) forbidden();
  const list = await getActivityProfiles(group.clubId, false);
  const { profile } = group;
  const own = profile.source === "group";
  const from =
    profile.source === "above" && profile.from
      ? t("profiles.group.above", { group: profile.from.name })
      : profile.source === "club"
        ? t("profiles.group.club")
        : null;
  const families = PROFILE_FAMILIES.map((family) => ({
    family,
    items: list.items.filter((p) => p.content.family === family),
  })).filter((f) => f.items.length > 0);

  return (
    <div className="space-y-6" data-testid="group-profile">
      <div className="space-y-1">
        <PageHeading helpTopic="groups.profile">
          {t("profiles.group.choose", { group: group.name })}
        </PageHeading>
        <p data-testid="group-profile-now">
          {t("profiles.group.now", { name: profileName(t, profile) })}
          {from ? ` (${from})` : ""}
        </p>
        <p className="max-w-prose text-sm text-muted">{t("profiles.group.chooseHint")}</p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("profiles.admin.saved")}</Notice> : null}
      <ActionForm action="group-profile" className="space-y-4" testId="group-profile-form">
        <input type="hidden" name="groupId" value={group.id} />
        <button
          type="submit"
          name="profile"
          value="inherit"
          aria-pressed={!own}
          className={own ? secondaryButtonClass : buttonClass}
          data-testid="group-profile-inherit"
        >
          {t("profiles.group.inherit")}
        </button>
        {families.map(({ family, items }) => (
          <fieldset key={family} className="space-y-2">
            <legend className="text-sm font-semibold">
              {t(enumKey("profiles.families", family))}
            </legend>
            <div className="flex flex-wrap gap-2">
              {items.map((p) => {
                const value = profileReferenceOf(p);
                const on = own && value === profileReferenceOf(profile);
                return (
                  <button
                    key={value}
                    type="submit"
                    name="profile"
                    value={value}
                    aria-pressed={on}
                    className={on ? buttonClass : secondaryButtonClass}
                    data-testid={`group-profile-${p.key ?? "own"}`}
                  >
                    {profileName(t, { key: p.key, name: p.content.name })}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
      </ActionForm>
      <p className="text-sm">
        {t("profiles.group.missing")}{" "}
        {list.canManage ? (
          <a className="underline" href={`/clubs/${group.clubId}/activity-profiles/edit`}>
            {t("profiles.group.missingManager")}
          </a>
        ) : (
          t("profiles.group.missingOther")
        )}
      </p>
    </div>
  );
}
