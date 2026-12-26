// SPDX-License-Identifier: AGPL-3.0-only
// The tab bar (P2.7g): Schema (the start), Chatt with the number of unread
// messages, Anslagstavla and Mer (clubs, groups, the rest of the app and
// settings). Other screens open above the tabs in the signed-in stack, so
// deep links and notifications work as before. Each has a symbol over its
// text (P3.34).

import { Tabs } from "expo-router";
import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslations } from "use-intl";

import { useMe, useMyChats } from "../../../api/queries.ts";
import { ClubMark } from "../../../components/club-mark.tsx";
import { BoardIcon, ChatIcon, MoreIcon, ScheduleIcon } from "../../../components/tab-icons.tsx";
import { useCurrentClub } from "../../../state/club.tsx";
import { useFontWeight, useTheme } from "../../../theme.ts";

const ICON_HEIGHT = 24;

export default function TabsLayout() {
  const t = useTranslations();
  const theme = useTheme();
  // The chosen club's logo or mark and its line (P3.32), as on the web.
  const { club } = useCurrentClub();
  const me = useMe();
  const look = me.data?.preferences?.sameColours ? null : club?.club.look;
  const weight = useFontWeight();
  // The chat list is cached and kept fresh by the realtime connection.
  const chats = useMyChats();
  const unread = (chats.data?.pages ?? [])
    .flatMap((page) => page.items)
    .reduce((sum, chat) => sum + chat.unreadCount, 0);
  const insets = useSafeAreaInsets();
  const { fontScale, width, height } = useWindowDimensions();
  // The symbol, the text in the phone's size, and the bar's padding (5 and 5).
  const label = Math.ceil(theme.type.tiny * 1.4 * fontScale);
  const bar = width > height ? undefined : Math.max(49, 10 + ICON_HEIGHT + label) + insets.bottom;
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerStyle: {
          backgroundColor: theme.colors.surface,
          ...(theme.clubLine ? { borderBottomColor: theme.clubLine, borderBottomWidth: 3 } : {}),
        },
        headerLeft: () => (
          <View style={{ paddingLeft: theme.layout.screen }}>
            <ClubMark look={look} />
          </View>
        ),
        headerTintColor: theme.colors.fg,
        tabBarStyle: {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
          ...(bar === undefined ? {} : { height: bar }),
        },
        tabBarActiveTintColor: theme.colors.accent,
        tabBarInactiveTintColor: theme.colors.muted,
        tabBarLabelStyle: { fontSize: theme.type.tiny, fontWeight: weight.of("600") },
        tabBarIconStyle: { height: ICON_HEIGHT },
        sceneStyle: { backgroundColor: theme.colors.bg },
      }}
    >
      <Tabs.Screen
        name="schedule"
        options={{
          title: t("schedule.title"),
          tabBarButtonTestID: "tab-schedule",
          tabBarIcon: ScheduleIcon,
        }}
      />
      <Tabs.Screen
        name="chats"
        options={{
          title: t("chat.nav"),
          tabBarButtonTestID: "tab-chats",
          tabBarIcon: ChatIcon,
          ...(unread > 0 ? { tabBarBadge: unread > 99 ? "99+" : unread } : {}),
        }}
      />
      <Tabs.Screen
        name="announcements"
        options={{
          title: t("announcements.board"),
          tabBarButtonTestID: "tab-board",
          tabBarIcon: BoardIcon,
        }}
      />
      <Tabs.Screen
        name="home"
        options={{ title: t("mobile.more"), tabBarButtonTestID: "tab-more", tabBarIcon: MoreIcon }}
      />
    </Tabs>
  );
}
