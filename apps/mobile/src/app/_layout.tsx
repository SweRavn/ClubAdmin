// SPDX-License-Identifier: AGPL-3.0-only
// Root of the app: login and cache (SessionProvider), the current club,
// language and time zone (same chain as the web), theme and density (P3.1),
// and the gates for a required update and biometric unlock.

import "../i18n/types.ts";

import { getCalendars, getLocales } from "expo-localization";
import {
  Stack,
  ThemeProvider as NavigationThemeProvider,
  useTheme as useNavigationTheme,
} from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useTranslations } from "use-intl";

import { useMe } from "../api/queries.ts";
import { CriticalUpdates } from "../components/app-update.tsx";
import { BiometricGate, UpdateGate } from "../components/gates.tsx";
import {
  BackFromTestServer,
  TestServerFrame,
  TestServerRescue,
} from "../components/test-server.tsx";
import { acceptLanguage, resolveLocale, resolveTimeZone } from "../i18n/locale.ts";
import { I18nProvider } from "../i18n/provider.tsx";
import { ON_TEST_SERVER } from "../server.ts";
import { ClubProvider, useCurrentClub } from "../state/club.tsx";
import { SessionProvider, useSession } from "../state/session.tsx";
import { DensityProvider, ThemeProvider, useNavigationFonts, useTheme } from "../theme.ts";

export default function RootLayout() {
  return (
    // Gestures (swipe actions, P3.1) need the root view.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <TestServerRescue>
          <DensityProvider>
            <SessionProvider>
              <ClubProvider>
                <LocaleLayer />
              </ClubProvider>
            </SessionProvider>
          </DensityProvider>
        </TestServerRescue>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function LocaleLayer() {
  const { status, setAcceptLanguage } = useSession();
  const me = useMe();
  const { club } = useCurrentClub();
  const signedIn = status === "signedIn";
  const preferences = signedIn ? me.data?.preferences : undefined;
  const locale = resolveLocale({
    preference: preferences?.locale,
    clubLocale: signedIn ? club?.club.defaultLocale : null,
    deviceLocales: getLocales().map((l) => l.languageTag),
  });
  const timeZone = resolveTimeZone({
    preference: preferences?.timeZone,
    clubTimeZone: signedIn ? club?.club.timeZone : null,
    deviceTimeZone: getCalendars()[0]?.timeZone,
  });
  useEffect(() => setAcceptLanguage(acceptLanguage(locale)), [locale, setAcceptLanguage]);
  return (
    <ThemeProvider
      preference={preferences?.theme}
      // The chosen club's look (P3.32) comes with the clubs that are kept on the phone.
      look={signedIn && !preferences?.sameColours ? club?.club.look : null}
    >
      <I18nProvider locale={locale} timeZone={timeZone}>
        <TestServerFrame>
          <UpdateGate>
            <BiometricGate>
              <AppStack />
              <CriticalUpdates />
              <BackFromTestServer />
            </BiometricGate>
          </UpdateGate>
        </TestServerFrame>
      </I18nProvider>
    </ThemeProvider>
  );
}

function AppStack() {
  const theme = useTheme();
  const t = useTranslations();
  // The navigation's own texts (titles, tabs) take their font from its theme.
  const navigation = useNavigationTheme();
  const fonts = useNavigationFonts();
  const navigationTheme = useMemo(() => ({ ...navigation, fonts }), [navigation, fonts]);
  return (
    <NavigationThemeProvider value={navigationTheme}>
      {/* The test server's band has its own (S.4). */}
      {ON_TEST_SERVER ? null : <StatusBar style={theme.dark ? "light" : "dark"} />}
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.colors.surface },
          headerTintColor: theme.colors.fg,
          contentStyle: { backgroundColor: theme.colors.bg },
          headerBackButtonDisplayMode: "minimal",
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ title: t("login.title"), headerShown: false }} />
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
        <Stack.Screen name="+not-found" options={{ title: t("errors.notFound.title") }} />
      </Stack>
    </NavigationThemeProvider>
  );
}
