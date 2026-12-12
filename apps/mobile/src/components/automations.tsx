// SPDX-License-Identifier: AGPL-3.0-only
// An installed automation in the app (P3.18, ADR 0066): as a sentence ("När
// en ny medlem går med → Välkommen till föreningen") with its state, and
// the run log's rows. People only as the API presented them (ADR 0022).
import { enumKey } from "@clubadmin/i18n";
import type { AutomationRun } from "@clubadmin/shared";
import { Switch, View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import type { AutomationInstallation } from "../api/automations.ts";
import { useTheme } from "../theme.ts";
import { PersonName } from "./person-name.tsx";
import { Body, Muted, Row } from "./ui.tsx";

const part = (key: string) => key.replaceAll(".", "_");

/** What the sentence and the switch need (the list's and the detail's rows differ slightly). */
type Shown = Pick<AutomationInstallation, "id" | "name" | "enabled" | "pausedReason" | "trigger">;

/** "När en ny medlem går med → Välkommen till föreningen". */
export function useAutomationText() {
  const t = useTranslations();
  return {
    sentence: (a: Shown) =>
      t("automations.sentence", {
        trigger: t(enumKey("automations.sentenceTriggers", part(a.trigger))),
        name: a.name,
      }),
    state: (a: Shown) =>
      a.pausedReason
        ? t("automations.paused", {
            reason: t(enumKey("automations.reasons", a.pausedReason)),
          })
        : a.enabled
          ? t("automations.on")
          : t("automations.off"),
  };
}

/** On or off with one tap (the API refuses what the caller may not). */
export function AutomationSwitch({
  automation,
  onChange,
  disabled,
}: {
  automation: Shown;
  onChange: (enabled: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations();
  return (
    <Switch
      value={automation.enabled}
      onValueChange={onChange}
      disabled={disabled ?? false}
      accessibilityLabel={
        automation.enabled
          ? t("automations.turnOff", { name: automation.name })
          : t("automations.turnOn", { name: automation.name })
      }
      testID={`automation-toggle-${automation.id}`}
    />
  );
}

/** One run: when, about whom (if visible), what happened. */
export function RunRow({ run, last }: { run: AutomationRun; last: boolean }) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  return (
    <Row last={last} testID={`automation-run-${run.status}`}>
      <View style={{ flexDirection: "row", gap: theme.space(2), alignItems: "center" }}>
        {run.subject ? (
          <PersonName person={run.subject} />
        ) : (
          <Muted>{t("automations.run.noSubject")}</Muted>
        )}
      </View>
      <Body>{t(enumKey("automations.runStatus", run.status))}</Body>
      <Muted>
        {[
          format.dateTime(new Date(run.createdAt), { dateStyle: "medium", timeStyle: "short" }),
          run.reason ? t(enumKey("automations.reasons", run.reason)) : null,
          run.recipients !== null
            ? t("automations.run.recipients", { count: run.recipients })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Muted>
    </Row>
  );
}
