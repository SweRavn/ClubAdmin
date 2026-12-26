// SPDX-License-Identifier: AGPL-3.0-only
// Settings: language, time zone (one row that opens a searchable list) and theme (saved to the account, so the web app follows), biometric unlock, sessions, about, log out. Language and
// time zone are only offered by servers that have preferences (ADR 0029).

import { SUPPORTED_LOCALES } from "@laganda/i18n";
import { isPlaceholderName, personLabel, THEMES } from "@laganda/shared";
import * as LocalAuthentication from "expo-local-authentication";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, Switch, View } from "react-native";
import { useTranslations } from "use-intl";

import { usePendingWrites } from "../../../api/outbox.ts";
import { useClientInfo, useMe, useUpdatePreferences } from "../../../api/queries.ts";
import { appSettings } from "../../../cache/settings.ts";
import { PicturePicker } from "../../../components/picture-picker.tsx";
import { ServerChoice } from "../../../components/test-server.tsx";
import { TextInput } from "../../../components/text.tsx";
import { Body, Button, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import { hasFeature } from "../../../state/client-info.ts";
import { useSession } from "../../../state/session.tsx";
import { DENSITIES, useDensity, useTheme } from "../../../theme.ts";

/** IANA zone names as Intl accepts them. */
export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Zones offered when the engine cannot list them (Hermes without Intl.supportedValuesOf). */
const COMMON_ZONES = [
  "Europe/Stockholm",
  "Europe/Oslo",
  "Europe/Copenhagen",
  "Europe/Helsinki",
  "Europe/Berlin",
  "Europe/London",
  "Europe/Madrid",
  "Atlantic/Reykjavik",
  "UTC",
];

/** The IANA zones, or the common ones (P1.6b). */
export function timeZones(): readonly string[] {
  const intl = Intl as { supportedValuesOf?: (key: "timeZone") => string[] };
  return typeof intl.supportedValuesOf === "function"
    ? intl.supportedValuesOf("timeZone")
    : COMMON_ZONES;
}

/** Zones matching what was typed ("stock" → Europe/Stockholm), at most `limit`. */
export function matchingZones(query: string, limit = 20): string[] {
  const q = query.trim().toLowerCase().replaceAll(" ", "_");
  return timeZones()
    .filter((zone) => q === "" || zone.toLowerCase().includes(q))
    .slice(0, limit);
}

/**
 * The time zone (P1.6b): one row with the chosen one, which opens the search
 * with "The club's time zone" first (P3.34); a choice closes it again.
 */
function TimeZoneChoice({
  current,
  onChoose,
}: {
  current: string | null;
  onChoose: (zone: string | null) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const chosen = current ?? t("preferences.clubTimeZone");
  return (
    <Section>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityLabel={`${t("preferences.timeZone")}, ${chosen}`}
        accessibilityState={{ expanded: open }}
        testID="open-timezone"
        style={{
          minHeight: theme.touch,
          paddingVertical: theme.layout.rowPadding,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space(2),
        }}
      >
        <View style={{ flex: 1 }}>
          <Body>{t("preferences.timeZone")}</Body>
          <Muted>{chosen}</Muted>
        </View>
        <Body style={{ color: theme.colors.muted }}>{open ? "▾" : "▸"}</Body>
      </Pressable>
      {open ? (
        <>
          <View style={{ paddingBottom: theme.space(2), gap: theme.space(2) }}>
            <Muted>{t("preferences.timeZoneHint")}</Muted>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t("mobile.searchTimeZone")}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={t("mobile.searchTimeZone")}
              style={{
                color: theme.colors.fg,
                borderColor: theme.colors.border,
                borderWidth: 1,
                borderRadius: 6,
                minHeight: theme.touch,
                paddingHorizontal: theme.space(3),
              }}
              testID="timezone-input"
            />
          </View>
          {[null, ...matchingZones(query)].map((value, index, all) => {
            const label = value ?? t("preferences.clubTimeZone");
            return (
              <Row
                key={value ?? "club"}
                onPress={() => {
                  onChoose(value);
                  setQuery("");
                  setOpen(false);
                }}
                accessibilityLabel={label}
                last={index === all.length - 1}
                testID={`timezone-${value ?? "club"}`}
              >
                <Body style={{ fontWeight: current === value ? "700" : "400" }}>
                  {label}
                  {current === value ? ` · ${t("mobile.selected")}` : ""}
                </Body>
              </Row>
            );
          })}
        </>
      ) : null}
    </Section>
  );
}

export default function Settings() {
  const t = useTranslations();
  const theme = useTheme();
  const { signOut } = useSession();
  const me = useMe();
  const info = useClientInfo();
  const update = useUpdatePreferences();
  const unsent = usePendingWrites().length;
  const preferences = me.data?.preferences;
  const [biometric, setBiometric] = useState(appSettings.biometricUnlock());
  const [leaving, setLeaving] = useState(false);
  const { density, setDensity } = useDensity();

  const choose = <T extends string>(
    title: string,
    options: readonly (T | null)[],
    current: T | null | undefined,
    label: (value: T | null) => string,
    onChoose: (value: T | null) => void,
    testPrefix: string,
  ) => (
    <Section title={title}>
      {options.map((value, index) => (
        <Row
          key={value ?? "auto"}
          onPress={() => onChoose(value)}
          // The chosen one says so to screen readers too.
          accessibilityLabel={
            (current ?? null) === value ? `${label(value)} · ${t("mobile.selected")}` : label(value)
          }
          last={index === options.length - 1}
          testID={`${testPrefix}-${value ?? "auto"}`}
        >
          <Body style={{ fontWeight: (current ?? null) === value ? "700" : "400" }}>
            {label(value)}
            {(current ?? null) === value ? ` · ${t("mobile.selected")}` : ""}
          </Body>
        </Row>
      ))}
    </Section>
  );

  return (
    <Screen testID="settings-screen">
      {/* My profile picture (P3.3, ADR 0061). */}
      {me.data ? (
        <Section title={t("pictures.title")}>
          <PicturePicker person={me.data.person} testID="my-picture" />
        </Section>
      ) : null}
      {/* My name, and my children's. */}
      {me.data && hasFeature(info.data, "people.name") ? (
        <Section title={t("profileForm.nameTitle")}>
          <Row last onPress={() => router.push("/settings/name")} testID="open-name">
            <Body>
              {isPlaceholderName(me.data.person)
                ? t("profileForm.askTitle")
                : personLabel(me.data.person)}
            </Body>
          </Row>
        </Section>
      ) : null}
      {hasFeature(info.data, "me.preferences") && preferences ? (
        <>
          {choose(
            t("preferences.language"),
            [null, ...SUPPORTED_LOCALES],
            preferences.locale,
            (value) => (value ? t(`locales.${value}`) : t("preferences.automatic")),
            (locale) => update.mutate({ locale }),
            "locale",
          )}
          <TimeZoneChoice
            current={preferences.timeZone ?? null}
            onChoose={(timeZone) => update.mutate({ timeZone })}
          />
          {update.isError ? (
            <Body style={{ color: theme.colors.danger }}>{t("preferences.errors.failed")}</Body>
          ) : null}
          {choose(
            t("mobile.theme"),
            THEMES,
            preferences.theme,
            (value) => t(`mobile.themes.${value ?? "system"}`),
            (value) => update.mutate({ theme: value }),
            "theme",
          )}
          {/* The product's colours in all clubs (P3.32); offered by servers that have it. */}
          {preferences.sameColours === undefined ? null : (
            <Section title={t("clubLook.colours.title")}>
              <Row last>
                <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(3) }}>
                  <View style={{ flex: 1 }}>
                    <Body>{t("preferences.sameColours")}</Body>
                    <Muted>{t("preferences.sameColoursHint")}</Muted>
                  </View>
                  <Switch
                    value={
                      update.isPending && update.variables.sameColours !== undefined
                        ? update.variables.sameColours
                        : preferences.sameColours
                    }
                    accessibilityLabel={t("preferences.sameColours")}
                    onValueChange={(sameColours) => update.mutate({ sameColours })}
                    testID="same-colours"
                  />
                </View>
              </Row>
            </Section>
          )}
        </>
      ) : null}
      {/* Kompakt/Luftigt on this phone (P3.1, ADR 0059). */}
      {choose(
        t("mobile.density"),
        DENSITIES,
        density,
        (value) => t(`mobile.densities.${value ?? "compact"}`),
        (value) => setDensity(value ?? "compact"),
        "density",
      )}

      <Section title={t("mobile.security")}>
        <Row>
          <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(3) }}>
            <Body style={{ flex: 1 }}>{t("mobile.biometricUnlock")}</Body>
            <Switch
              value={biometric}
              accessibilityLabel={t("mobile.biometricUnlock")}
              onValueChange={(on) => {
                void (async () => {
                  if (on && !(await LocalAuthentication.hasHardwareAsync())) return;
                  appSettings.setBiometricUnlock(on);
                  setBiometric(on);
                })();
              }}
            />
          </View>
        </Row>
        {hasFeature(info.data, "notifications.inbox") ? (
          <Row
            onPress={() => router.push("/notifications/settings")}
            testID="open-notification-settings"
          >
            <Body>{t("notifications.settings.title")}</Body>
          </Row>
        ) : null}
        <Row onPress={() => router.push("/settings/privacy")} testID="open-privacy">
          <Body>{t("privacy.title")}</Body>
        </Row>
        {hasFeature(info.data, "calendar.feeds") ? (
          <Row onPress={() => router.push("/settings/calendar")} testID="open-calendar">
            <Body>{t("calendar.ui.title")}</Body>
          </Row>
        ) : null}
        <Row onPress={() => router.push("/settings/carpool")} testID="open-carpool-settings">
          <Body>{t("carpool.defaults.title")}</Body>
        </Row>
        <Row onPress={() => router.push("/settings/sizes")} testID="open-sizes">
          <Body>{t("sizes.title")}</Body>
        </Row>
        <Row onPress={() => router.push("/settings/dietary")} testID="open-dietary">
          <Body>{t("dietary.title")}</Body>
        </Row>
        {/* Moved to "Mer" (P3.34): points there for one version, then goes. */}
        <Row onPress={() => router.push("/settings/payments")} testID="open-payments-moved">
          <Body>{t("payments.title")}</Body>
          <Muted>{t("mobile.easier.feesMoved")}</Muted>
        </Row>
        <Row onPress={() => router.push("/settings/roles")} testID="open-my-roles">
          <Body>{t("rolesAdmin.myRoles")}</Body>
        </Row>
        <Row onPress={() => router.push("/settings/sessions")} testID="open-sessions">
          <Body>{t("userMenu.sessions")}</Body>
        </Row>
        <Row onPress={() => router.push("/settings/about")} last testID="open-about">
          <Body>{t("mobile.about")}</Body>
        </Row>
      </Section>

      <ServerChoice />

      <Button
        label={t("userMenu.logout")}
        kind="danger"
        busy={leaving}
        onPress={() => {
          const leave = () => {
            setLeaving(true);
            void signOut().finally(() => {
              setLeaving(false);
              router.replace("/login");
            });
          };
          // Answers or attendance taken offline would be lost with the cache.
          if (unsent === 0) return leave();
          Alert.alert(t("mobile.signOutPendingTitle"), t("mobile.signOutPendingBody"), [
            { text: t("mobile.cancel"), style: "cancel" },
            { text: t("mobile.signOutAnyway"), style: "destructive", onPress: leave },
          ]);
        }}
        testID="logout"
      />
    </Screen>
  );
}
