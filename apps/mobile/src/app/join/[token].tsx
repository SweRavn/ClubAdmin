// SPDX-License-Identifier: AGPL-3.0-only
// An invitation link opened in the app (P3.2, #17): the web's
// /join/<token> path (Android opens it in the app) or the app's scheme
// (<scheme>://join/<token>). Works before signing in.
import { Stack, useLocalSearchParams } from "expo-router";
import { useTranslations } from "use-intl";

import { normalizeToken } from "../../components/invitation-link.ts";
import { InvitationView } from "../../components/invitation-view.tsx";
import { Screen } from "../../components/ui.tsx";
import { ON_TEST_SERVER } from "../../server.ts";
import NotFound from "../+not-found.tsx";

export default function JoinByLink() {
  const t = useTranslations();
  const { token } = useLocalSearchParams<{ token?: string }>();
  const value = normalizeToken(typeof token === "string" ? token : "");
  // A link is production's, and never looked up on the test server (S.4).
  if (!value || ON_TEST_SERVER) return <NotFound />;
  return (
    <Screen testID="join-link-screen">
      <Stack.Screen options={{ title: t("invitations.title"), headerShown: true }} />
      <InvitationView secret={{ token: value }} />
    </Screen>
  );
}
