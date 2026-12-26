// SPDX-License-Identifier: AGPL-3.0-only
// "Skriv till ledarna" on a group and an activity (P3.34), as on the web:
// shown when the API says that the person may. The leaders are not named
// here (one may have a protected identity). Opening it needs a connection.

import { router } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useLeadersChat, useOpenLeadersChat } from "../api/leaders-chat.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { FormError, formErrorsOf, useOnline } from "./form.tsx";
import { Button } from "./ui.tsx";

export function WriteToLeaders({
  clubId,
  groupId,
  groupName,
}: {
  clubId: string;
  groupId: string;
  /** Said when there are several groups to choose from (an activity for two teams). */
  groupName?: string | undefined;
}) {
  const t = useTranslations("chat.leadersChat");
  const theme = useTheme();
  const online = useOnline();
  const { viewingAs } = useSession();
  const leaders = useLeadersChat(clubId, groupId);
  const open = useOpenLeadersChat();
  if (viewingAs || !leaders.data?.canWrite) return null;
  return (
    <View style={{ gap: theme.space(1) }}>
      <Button
        kind="secondary"
        label={groupName ? t("writeIn", { group: groupName }) : t("write")}
        disabled={!online}
        busy={open.isPending}
        onPress={() =>
          open.mutate(
            { clubId, groupId },
            { onSuccess: (chat) => router.push(`/chats/${clubId}/${chat.id}`) },
          )
        }
        testID={`write-to-leaders-${groupId}`}
      />
      <FormError errors={formErrorsOf(open.error)} />
    </View>
  );
}
