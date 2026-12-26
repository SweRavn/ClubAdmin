// SPDX-License-Identifier: AGPL-3.0-only
// A club's own activity profile (P3.23, ADR 0073): new, a copy of another
// one (its texts in the reader's language, from then on the club's own), or
// a change. Club managers only.
import { copiedProfile, profileName } from "@laganda/i18n";
import type { OwnProfileContent } from "@laganda/shared";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../../components/action-form.tsx";
import { profileReferenceOf } from "../../../../../../components/activity-profiles.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { OwnProfileFields } from "../../../../../../components/own-profile-fields.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getActivityProfiles } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("profiles.admin.title") };
}

const EMPTY: OwnProfileContent = {
  family: "general",
  name: "",
  sport: null,
  words: { member: null, leader: null, part: null },
  kinds: [],
  fields: [],
  tools: [],
};

export default async function EditActivityProfilePage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const list = await getActivityProfiles(clubId, true);
  if (!list.canManage) forbidden();
  const asked = query.profile ?? query.from;
  const profile = asked ? list.items.find((p) => profileReferenceOf(p) === asked) : undefined;
  if (asked && !profile) notFound();
  const editing = query.profile !== undefined && profile?.id ? profile : null;
  const content = editing ? editing.content : profile ? copiedProfile(t, profile) : EMPTY;
  return (
    <div className="space-y-6" data-testid="activity-profile-edit">
      <p className="text-sm text-muted">
        <a href={`/clubs/${clubId}/activity-profiles`} className="underline">
          {t("profiles.admin.title")}
        </a>
      </p>
      <div className="space-y-1">
        <PageHeading helpTopic="groups.profile">
          {t(editing ? "profiles.admin.editTitle" : "profiles.admin.newTitle")}
        </PageHeading>
        {profile && !editing ? (
          <p className="text-sm text-muted">
            {t("profiles.admin.copyOf", {
              name: profileName(t, { key: profile.key, name: profile.content.name }),
            })}
          </p>
        ) : null}
        <p className="text-sm text-muted">{t("profiles.admin.ownLanguage")}</p>
      </div>
      <FormError code={query.error} />
      <ActionForm action="activity-profile-save" guard className="space-y-6" testId="profile-form">
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="profileId" value={editing?.id ?? ""} />
        <OwnProfileFields content={content} />
        <button type="submit" className={buttonClass} data-testid="profile-save">
          {t("profiles.admin.save")}
        </button>
      </ActionForm>
    </div>
  );
}
