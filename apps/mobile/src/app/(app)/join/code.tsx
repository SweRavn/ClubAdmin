// SPDX-License-Identifier: AGPL-3.0-only
// "Jag har en inbjudningskod" (P3.2, #17): eight characters without
// look-alikes, looked up and then accepted.
import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { normalizeCode } from "../../../components/invitation-link.ts";
import { InvitationView } from "../../../components/invitation-view.tsx";
import { TextInput } from "../../../components/text.tsx";
import { Banner, Body, Button, Screen } from "../../../components/ui.tsx";
import { ON_TEST_SERVER } from "../../../server.ts";
import { useTheme } from "../../../theme.ts";

export default function JoinByCode() {
  const t = useTranslations();
  const theme = useTheme();
  // <scheme>://join/code?code=… (a code in a link) fills it in; still looked up first.
  const params = useLocalSearchParams<{ code?: string }>();
  // On the test server a link is production's (S.4): only what is typed counts there.
  const initial =
    typeof params.code === "string" && !ON_TEST_SERVER ? params.code.slice(0, 12) : "";
  const [value, setValue] = useState(initial);
  const [code, setCode] = useState<string | null>(() => normalizeCode(initial));
  return (
    <Screen testID="join-code-screen">
      <Stack.Screen options={{ title: t("onboarding.haveCode") }} />
      <Body>{t("onboarding.code")}</Body>
      {ON_TEST_SERVER ? <Banner tone="warning">{t("mobile.testServer.codeHint")}</Banner> : null}
      <TextInput
        value={value}
        onChangeText={(text) => {
          setValue(text);
          setCode(null);
        }}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={12}
        accessibilityLabel={t("onboarding.code")}
        testID="join-code-input"
        style={{
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 8,
          minHeight: theme.touch,
          paddingHorizontal: theme.space(3),
          color: theme.colors.fg,
          fontSize: theme.type.h2,
          letterSpacing: 2,
        }}
      />
      <Button
        label={t("onboarding.useCode")}
        onPress={() => setCode(normalizeCode(value))}
        disabled={normalizeCode(value) === null}
        testID="join-code-use"
      />
      {code ? <InvitationView secret={{ code }} /> : null}
    </Screen>
  );
}
