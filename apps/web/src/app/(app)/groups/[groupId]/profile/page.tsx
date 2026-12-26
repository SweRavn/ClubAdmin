// SPDX-License-Identifier: AGPL-3.0-only
// What a group does (P3.23, ADR 0073): its activity profile, chosen with one
// tap among the built-in ones and the club's own, or the same as the group
// above it or the club; for a sport the forms it plays with a second tap;
// and what the group has through that.
import {
  activityName,
  copiedProfile,
  enumKey,
  matchFormChoiceName,
  profileName,
} from "@laganda/i18n";
import { isAnotherSport, isSport, PROFILE_FAMILIES } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { profileReferenceOf } from "../../../../../components/activity-profiles.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import {
  choosesActivity,
  FormChoice,
  formsOfGroup,
  GroupHas,
} from "../../../../../components/group-activity.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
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
  const team = await formsOfGroup(group);
  const { profile } = group;
  if (!profile || !choosesActivity(group, team)) forbidden();
  // The coaches choose the forms; what the group does is for those who manage it.
  const list = group.canManage ? await getActivityProfiles(group.clubId, false) : null;
  const own = profile.source === "group";
  const from =
    profile.source === "above" && profile.from
      ? t("profiles.group.above", { group: profile.from.name })
      : profile.source === "club"
        ? t("profiles.group.club")
        : null;
  const families = PROFILE_FAMILIES.map((family) => ({
    family,
    items: (list?.items ?? []).filter((p) => p.content.family === family),
  })).filter((f) => f.items.length > 0);
  const forms = team?.items.map((i) => i.format) ?? [];
  const nameless = isSport(profile) && !group.sport;
  const other = list?.items.find((p) => isAnotherSport(p));

  return (
    <div className="space-y-6" data-testid="group-profile">
      <div className="space-y-1">
        <p className="text-sm text-muted">
          <a href={`/groups/${group.id}`} className="underline">
            {group.name}
          </a>
        </p>
        <PageHeading helpTopic="groups.profile">
          {t("profiles.group.choose", { group: group.name })}
        </PageHeading>
        <p data-testid="group-profile-now">
          {t("profiles.group.now", { name: activityName(t, profile, forms) })}
          {from ? ` (${from})` : ""}
        </p>
        {list ? (
          <p className="max-w-prose text-sm text-muted">{t("profiles.group.chooseHint")}</p>
        ) : null}
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("profiles.admin.saved")}</Notice> : null}
      {nameless ? (
        <p
          role="note"
          className="rounded-md bg-notice px-3 py-2 text-notice-fg"
          data-testid="group-sport-missing"
        >
          {t(list?.canManage ? "profiles.group.sportMissing" : "profiles.group.sportMissingOther")}
        </p>
      ) : null}
      {list ? (
        <section className="space-y-4">
          {team?.source === "group" ? (
            <p className="max-w-prose text-sm" data-testid="group-forms-replaced">
              {t("profiles.group.formsReplaced", {
                forms: forms.map((f) => matchFormChoiceName(t, f, profile)).join(", "),
              })}
            </p>
          ) : null}
          <ActionForm action="group-profile" className="space-y-4" testId="group-profile-form">
            <input type="hidden" name="groupId" value={group.id} />
            <TapChoice name="profile" value="inherit" chosen={!own} testId="group-profile-inherit">
              {t("profiles.group.inherit")}
            </TapChoice>
            {families.map(({ family, items }) => (
              <fieldset key={family} className="space-y-2">
                <legend className="text-sm font-semibold">
                  {t(enumKey("profiles.families", family))}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {items.map((p) => {
                    const value = profileReferenceOf(p);
                    return (
                      <TapChoice
                        key={value}
                        name="profile"
                        value={value}
                        chosen={own && value === profileReferenceOf(profile)}
                        testId={`group-profile-${p.key ?? "own"}`}
                      >
                        {profileName(t, { key: p.key, name: p.content.name })}
                      </TapChoice>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </ActionForm>
          {list.canManage && other ? (
            <ActionForm
              action="group-own-sport"
              className="flex flex-wrap items-end gap-2"
              testId="group-own-sport"
            >
              <input type="hidden" name="groupId" value={group.id} />
              <input type="hidden" name="clubId" value={group.clubId} />
              {/* The words, kinds and tools of "Another sport", in the reader's language. */}
              <input
                type="hidden"
                name="content"
                value={JSON.stringify(copiedProfile(t, { key: other.key, content: other.content }))}
              />
              <label className="min-w-0 max-w-sm flex-1 basis-60 space-y-1">
                <span className="block text-sm">{t("profiles.group.otherSport")}</span>
                <input
                  name="name"
                  required
                  maxLength={50}
                  autoComplete="off"
                  className={inputClass}
                />
              </label>
              <button type="submit" className={secondaryButtonClass}>
                {t("profiles.group.otherSportAdd")}
              </button>
              <p className="basis-full text-sm text-muted">{t("profiles.group.otherSportHint")}</p>
            </ActionForm>
          ) : null}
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
        </section>
      ) : null}
      {team?.canManage ? <FormChoice group={group} team={team} /> : null}
      <GroupHas group={group} team={team} />
    </div>
  );
}
