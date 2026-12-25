// SPDX-License-Identifier: AGPL-3.0-only
// Signed-in part of the app: redirects to login when there is no login, shows
// the banners and the screens.

import { useQueryClient } from "@tanstack/react-query";
import { Redirect, Stack } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { onAuthzChanged } from "../../api/authz-version.ts";
import { useClientInfo } from "../../api/queries.ts";
import { Banners } from "../../components/banners.tsx";
import { hasFeature } from "../../state/client-info.ts";
import { usePush } from "../../state/push.ts";
import { useSession } from "../../state/session.tsx";
import { useTheme } from "../../theme.ts";

export default function SignedInLayout() {
  const { status, api, personId } = useSession();
  const theme = useTheme();
  const t = useTranslations();
  const info = useClientInfo();
  const queryClient = useQueryClient();
  // What the person may do changed (P1.15 A2, x-authz-version): refetch what
  // is shown; screens they may no longer see answer 403/404 and leave the cache.
  useEffect(() => onAuthzChanged(() => void queryClient.invalidateQueries()), [queryClient]);
  // Push only when the server has a push provider (P1.7, ADR 0029).
  usePush(
    api,
    status === "signedIn" ? personId : null,
    hasFeature(info.data, "notifications.push"),
  );
  if (status === "signedOut") return <Redirect href="/login" />;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.colors.surface },
          headerTintColor: theme.colors.fg,
          contentStyle: { backgroundColor: theme.colors.bg },
          headerBackButtonDisplayMode: "minimal",
        }}
        screenLayout={({ children }) => (
          <View style={{ flex: 1 }}>
            <Banners />
            {children}
          </View>
        )}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="activities/[activityId]"
          options={{ title: t("activities.calendar") }}
        />
        <Stack.Screen
          name="activities/new/[groupId]"
          options={{ title: t("activities.newTitle") }}
        />
        <Stack.Screen
          name="activities/edit/[activityId]"
          options={{ title: t("activities.edit") }}
        />
        <Stack.Screen name="attendance/index" options={{ title: t("attendance.title") }} />
        <Stack.Screen name="attendance/[activityId]" options={{ title: t("attendance.title") }} />
        <Stack.Screen
          name="training-plan/[activityId]"
          options={{ title: t("training.plan.title") }}
        />
        <Stack.Screen
          name="training-plan-edit/[activityId]"
          options={{ title: t("training.plan.change") }}
        />
        <Stack.Screen
          name="training-exercise/[activityId]"
          options={{ title: t("training.plan.write") }}
        />
        <Stack.Screen name="match/[activityId]" options={{ title: t("matches.title") }} />
        <Stack.Screen
          name="match-log/[activityId]"
          options={{ title: t("matches.timeline.title") }}
        />
        <Stack.Screen
          name="playing-time/[groupId]"
          options={{ title: t("matches.season.title") }}
        />
        <Stack.Screen
          name="match-formation/[activityId]"
          options={{ title: t("matches.formationEditor.title") }}
        />
        <Stack.Screen name="events/index" options={{ title: t("events.title") }} />
        <Stack.Screen name="events/[eventId]" options={{ title: t("events.title") }} />
        <Stack.Screen name="clubs/[clubId]/index" options={{ title: t("club.overview") }} />
        <Stack.Screen name="clubs/[clubId]/groups" options={{ title: t("club.groups") }} />
        <Stack.Screen name="clubs/[clubId]/admin" options={{ title: t("mobile.admin.title") }} />
        <Stack.Screen
          name="clubs/[clubId]/roles/index"
          options={{ title: t("rolesAdmin.title") }}
        />
        <Stack.Screen
          name="clubs/[clubId]/roles/new"
          options={{ title: t("rolesAdmin.newRole") }}
        />
        <Stack.Screen
          name="clubs/[clubId]/roles/[roleId]"
          options={{ title: t("rolesAdmin.title") }}
        />
        <Stack.Screen
          name="clubs/[clubId]/managers"
          options={{ title: t("mobile.admin.managers") }}
        />
        <Stack.Screen
          name="group-roles/[groupId]"
          options={{ title: t("mobile.admin.groupRoles") }}
        />
        <Stack.Screen name="groups/[groupId]" options={{ title: t("nav.groups") }} />
        <Stack.Screen name="group-fees/[groupId]" options={{ title: t("fees.groupTitle") }} />
        <Stack.Screen name="fees/[clubId]/[invoiceId]" options={{ title: t("payments.title") }} />
        <Stack.Screen name="chats/new" options={{ title: t("chat.newChannel") }} />
        <Stack.Screen name="chats/[clubId]/[chatId]" options={{ title: t("chat.nav") }} />
        <Stack.Screen name="chats/ward/[personId]" options={{ title: t("chat.wardChats") }} />
        <Stack.Screen name="announcements/new" options={{ title: t("mobile.newAnnouncement") }} />
        <Stack.Screen
          name="announcements/[clubId]/[announcementId]"
          options={{ title: t("announcements.title") }}
        />
        <Stack.Screen name="documents/index" options={{ title: t("documents.mine") }} />
        <Stack.Screen
          name="documents/[clubId]/[folderId]"
          options={{ title: t("documents.title") }}
        />
        <Stack.Screen name="people/[personId]" options={{ title: t("person.title") }} />
        <Stack.Screen name="settings/index" options={{ title: t("mobile.settings") }} />
        <Stack.Screen name="settings/sessions" options={{ title: t("sessions.title") }} />
        <Stack.Screen name="settings/calendar" options={{ title: t("calendar.ui.title") }} />
        <Stack.Screen name="settings/carpool" options={{ title: t("carpool.defaults.title") }} />
        <Stack.Screen name="settings/protection" options={{ title: t("protection.title") }} />
        <Stack.Screen name="settings/roles" options={{ title: t("rolesAdmin.myRoles") }} />
        <Stack.Screen name="settings/privacy" options={{ title: t("privacy.title") }} />
        <Stack.Screen name="settings/privacy-policy" options={{ title: t("privacy.policyLink") }} />
        <Stack.Screen
          name="settings/delete-account"
          options={{ title: t("privacy.deletion.heading") }}
        />
        <Stack.Screen name="settings/family" options={{ title: t("family.title") }} />
        <Stack.Screen name="settings/about" options={{ title: t("mobile.about") }} />
        <Stack.Screen name="notifications/index" options={{ title: t("notifications.title") }} />
        <Stack.Screen
          name="notifications/settings"
          options={{ title: t("notifications.settings.title") }}
        />
      </Stack>
    </View>
  );
}
