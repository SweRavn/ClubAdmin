// SPDX-License-Identifier: AGPL-3.0-only
// Critical updates (P3.17, src/state/app-update.ts): looked for when the app
// comes to the foreground, and used the time after that, with a short notice.
// Inside the biometric gate: a locked app is not restarted under its prompt.

import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "expo-router";
import * as Updates from "expo-updates";
import { useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, TextInput, View } from "react-native";
import { useTranslations } from "use-intl";

import {
  CHECK_EVERY_MS,
  criticalManifest,
  isCritical,
  nothingToLose,
} from "../state/app-update.ts";
import { useTheme } from "../theme.ts";
import { Body } from "./ui.tsx";

/** Long enough to read, short enough not to be in the way. */
const NOTICE_MS = 2_000;
/** What was changed offline is sent in this time after the app is opened, or next time. */
const SEND_WAIT_MS = 5_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function CriticalUpdates() {
  return Updates.isEnabled ? <Watcher /> : null;
}

function Watcher() {
  const t = useTranslations("mobile");
  const theme = useTheme();
  const client = useQueryClient();
  const route = usePathname();
  const { downloadedUpdate, isUpdatePending } = Updates.useUpdates();
  const [notice, setNotice] = useState(false);
  const pending = isUpdatePending && isCritical(downloadedUpdate, Updates.createdAt);

  const latest = useRef({ route, pending });
  useEffect(() => {
    latest.current = { route, pending };
  });

  useEffect(() => {
    let mounted = true;
    let busy = false;
    let checkedAt = Date.now();

    const calm = () =>
      mounted &&
      AppState.currentState === "active" &&
      nothingToLose({
        route: latest.current.route,
        unsent: client.isMutating(),
        typing: TextInput.State.currentlyFocusedInput() !== null,
      });

    const apply = async () => {
      const deadline = Date.now() + SEND_WAIT_MS;
      while (client.isMutating() > 0 && Date.now() < deadline) await wait(250);
      if (!calm()) return;
      setNotice(true);
      await wait(NOTICE_MS);
      // A notification may have opened something meanwhile.
      if (calm()) await Updates.reloadAsync();
      if (mounted) setNotice(false);
    };

    const look = async () => {
      if (Date.now() - checkedAt < CHECK_EVERY_MS) return;
      checkedAt = Date.now();
      const found = await Updates.checkForUpdateAsync();
      // Ordinary updates are fetched when the app starts.
      if (found.isRollBackToEmbedded || criticalManifest(found.manifest, Updates.createdAt)) {
        await Updates.fetchUpdateAsync();
      }
    };

    const foreground = () => {
      if (busy) return;
      busy = true;
      (latest.current.pending ? apply() : look())
        // No coverage, or the server is away: the next time.
        .catch(() => {
          if (mounted) setNotice(false);
        })
        .finally(() => {
          busy = false;
        });
    };

    // Mounted when the app starts and after the biometric prompt.
    if (latest.current.pending) foreground();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") foreground();
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [client]);

  if (!notice) return null;
  return (
    <View
      style={[StyleSheet.absoluteFill, styles.notice, { backgroundColor: theme.colors.bg }]}
      accessibilityLiveRegion="assertive"
      testID="app-updating"
    >
      <Body>{t("updating")}</Body>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { alignItems: "center", justifyContent: "center", padding: 24, zIndex: 10 },
});
