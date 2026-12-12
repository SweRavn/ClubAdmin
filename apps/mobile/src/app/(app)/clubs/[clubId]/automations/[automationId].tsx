// SPDX-License-Identifier: AGPL-3.0-only
// One automation in the app (P3.18, ADR 0066): its sentence, on/off in one
// tap, why it is paused, and the run log of the last 90 days (about whom,
// if the caller may see them; what happened). Kept out of screenshots
// while a protected person is shown.
import { Stack } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  useAutomation,
  useAutomationRuns,
  useSetAutomationEnabled,
} from "../../../../../api/automations.ts";
import {
  AutomationSwitch,
  RunRow,
  useAutomationText,
} from "../../../../../components/automations.tsx";
import { DataAge } from "../../../../../components/data-age.tsx";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../../../components/form.tsx";
import { useProtectScreen } from "../../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../../components/route-id.ts";
import { ActionError } from "../../../../../components/step-up.tsx";
import {
  Banner,
  Body,
  Button,
  EmptyState,
  Heading,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../../components/ui.tsx";
import { useTheme } from "../../../../../theme.ts";
import NotFound from "../../../../+not-found.tsx";

export default function AutomationScreen() {
  const clubId = useIdParam("clubId");
  const automationId = useIdParam("automationId");
  if (!clubId || !automationId) return <NotFound />;
  return <Automation clubId={clubId} automationId={automationId} />;
}

function Automation({ clubId, automationId }: { clubId: string; automationId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const automation = useAutomation(clubId, automationId);
  const runs = useAutomationRuns(clubId, automationId);
  const toggle = useSetAutomationEnabled(clubId);
  const text = useAutomationText();
  const items = runs.data?.pages.flatMap((p) => p.items) ?? [];
  useProtectScreen(
    items.some((r) => r.subject?.protected === true),
    `automation-${automationId}`,
  );
  if (automation.isError)
    return (
      <Screen>
        <ErrorView error={automation.error} onRetry={() => void automation.refetch()} />
      </Screen>
    );
  const a = automation.data;
  if (!a) return <Loading label={t("common.loading")} />;
  return (
    <Screen
      refreshing={automation.isRefetching || runs.isRefetching}
      onRefresh={() => {
        void automation.refetch();
        void runs.refetch();
      }}
      testID="automation-screen"
    >
      <Stack.Screen options={{ title: a.name }} />
      <DataAge updatedAt={automation.dataUpdatedAt} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
        <View style={{ flex: 1, gap: theme.space(1) }}>
          <Heading>{a.name}</Heading>
          <Body testID="automation-sentence">{text.sentence(a)}</Body>
          <Muted testID="automation-state">{text.state(a)}</Muted>
        </View>
        <AutomationSwitch
          automation={a}
          disabled={!online}
          onChange={(enabled) => toggle.mutate({ automationId: a.id, enabled })}
        />
      </View>
      {a.pausedReason ? (
        <Banner>
          {t("automations.pausedHelp", {
            reason: text.state(a),
          })}
        </Banner>
      ) : null}
      <ActionError
        error={toggle.error}
        retry={() => toggle.variables && toggle.mutate(toggle.variables)}
      >
        <FormError errors={formErrorsOf(toggle.error)} />
      </ActionError>
      <Section title={t("automations.runs")}>
        <Muted>{t("automations.runsIntro")}</Muted>
        {runs.isError ? (
          <ErrorView error={runs.error} onRetry={() => void runs.refetch()} />
        ) : !runs.data ? (
          <Loading label={t("common.loading")} />
        ) : items.length === 0 ? (
          <EmptyState title={t("automations.noRuns")} />
        ) : (
          items.map((r, index) => <RunRow key={r.id} run={r} last={index === items.length - 1} />)
        )}
      </Section>
      {runs.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("automations.olderRuns")}
          onPress={() => void runs.fetchNextPage()}
          busy={runs.isFetchingNextPage}
        />
      ) : null}
      <Muted>{t("automations.webOnly")}</Muted>
    </Screen>
  );
}
