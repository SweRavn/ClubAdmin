// SPDX-License-Identifier: AGPL-3.0-only
// Step-up in the app (P3.2, ADR 0060): when the API answers `403
// mfa-required` or `reauthentication-required`, the person signs in again on
// the spot ("Bekräfta med inloggning") and the action is retried once.
// Someone without a second factor is told how to add one.

import { ApiError } from "@clubadmin/api-client";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { appConfig } from "../config.ts";
import { type StepUpNeed, type StepUpResult, useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { Body, Button, LinkButton, Muted } from "./ui.tsx";

/** What signing in again would give, or null when the error is not about that. */
export function stepUpNeed(error: unknown): StepUpNeed | null {
  if (!(error instanceof ApiError)) return null;
  if (error.type === "mfa-required") return "mfa";
  if (error.type === "reauthentication-required") return "recent";
  return null;
}

/** Zitadel's own account page, where the person adds a second factor. */
export const accountPageUrl = () => `${appConfig.authIssuer}/ui/console/users/me`;

/**
 * Explains why and offers "Bekräfta med inloggning"; after a successful
 * sign-in it calls `onDone` (the caller retries its request once).
 */
export function StepUpPrompt({
  need,
  onDone,
  testID = "step-up",
}: {
  need: StepUpNeed;
  onDone: () => void;
  testID?: string;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const { stepUp } = useSession();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<StepUpResult | "failed" | null>(null);
  const run = async () => {
    setBusy(true);
    setOutcome(null);
    try {
      const result = await stepUp(need);
      setOutcome(result);
      if (result === "done") onDone();
    } catch {
      setOutcome("failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: theme.space(2) }} testID={testID} accessibilityRole="alert">
      <Body style={{ fontWeight: "700" }}>{t("mobile.stepUp.title")}</Body>
      <Muted>{need === "mfa" ? t("mobile.stepUp.mfa") : t("mobile.stepUp.recent")}</Muted>
      <Button
        label={t("mobile.stepUp.button")}
        onPress={() => void run()}
        busy={busy}
        testID={`${testID}-button`}
      />
      {outcome === "no-second-factor" ? (
        <View style={{ gap: theme.space(1) }} testID={`${testID}-no-second-factor`}>
          <Body style={{ color: theme.colors.danger }}>{t("mobile.stepUp.noSecondFactor")}</Body>
          <LinkButton
            label={t("mobile.stepUp.addSecondFactor")}
            onPress={() => void WebBrowser.openBrowserAsync(accountPageUrl())}
          />
        </View>
      ) : null}
      {outcome === "other-account" ? (
        <Body style={{ color: theme.colors.danger }}>{t("mobile.stepUp.otherAccount")}</Body>
      ) : null}
      {outcome === "failed" ? (
        <Body style={{ color: theme.colors.danger }}>{t("mobile.stepUp.failed")}</Body>
      ) : null}
    </View>
  );
}

/**
 * A failed action's message: the step-up prompt when signing in again would
 * help (then `retry` runs), else the form's error.
 */
export function ActionError({
  error,
  retry,
  children,
}: {
  error: unknown;
  retry: () => void;
  /** The ordinary error display (e.g. <FormError errors={formErrorsOf(error)} />). */
  children: React.ReactNode;
}) {
  const need = stepUpNeed(error);
  if (need) return <StepUpPrompt need={need} onDone={retry} />;
  return <>{children}</>;
}
