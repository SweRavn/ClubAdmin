// SPDX-License-Identifier: AGPL-3.0-only
// "Write to the leaders" (P3.33, ADR 0047): one chat with all the group's
// leaders, opened or found again with one tap. Shown when the API says that
// the person may; the leaders are not named here (one may have a protected
// identity).
import { getTranslations } from "next-intl/server";

import { getLeadersChatIfAllowed } from "../server/data.ts";
import { ActionForm, secondaryButtonClass } from "./action-form.tsx";

export async function WriteToLeaders({
  clubId,
  groupId,
  groupName,
}: {
  clubId: string;
  groupId: string;
  /** Said when there are several groups to choose from (an activity for two teams). */
  groupName?: string | undefined;
}) {
  const [t, leaders] = await Promise.all([
    getTranslations("chat.leadersChat"),
    getLeadersChatIfAllowed(clubId, groupId),
  ]);
  if (!leaders?.canWrite) return null;
  return (
    <ActionForm action="open-leaders-chat" testId="write-to-leaders">
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="groupId" value={groupId} />
      <button type="submit" className={secondaryButtonClass}>
        {groupName ? t("writeIn", { group: groupName }) : t("write")}
      </button>
    </ActionForm>
  );
}
