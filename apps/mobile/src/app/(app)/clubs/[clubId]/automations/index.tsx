// SPDX-License-Identifier: AGPL-3.0-only
// The club's automations in the app (P3.18, ADR 0066): each as a sentence
// with its state and on/off in one tap (shown at once, undone if
// refused); a tap opens the run log. Installing, settings and building
// applets are on the web.
import { Stack, useRouter } from "expo-router";
import { Pressable, View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useAutomations, useSetAutomationEnabled } from "../../../../../api/automations.ts";
import { AutomationSwitch, useAutomationText } from "../../../../../components/automations.tsx";
import { DataAge } from "../../../../../components/data-age.tsx";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../../../components/form.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import { ActionError } from "../../../../../components/step-up.tsx";
import {
  Body,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../../components/ui.tsx";
import { useTheme } from "../../../../../theme.ts";
import NotFound from "../../../../+not-found.tsx";

export default function AutomationsScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Automations clubId={clubId} />;
}

function Automations({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const router = useRouter();
  const online = useOnline();
  const list = useAutomations(clubId);
  const toggle = useSetAutomationEnabled(clubId);
  const text = useAutomationText();
  if (list.isError)
    return (
      <Screen>
        <ErrorView error={list.error} onRetry={() => void list.refetch()} />
      </Screen>
    );
  if (!list.data) return <Loading label={t("common.loading")} />;
  const items = list.data.items;
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      testID="automations-screen"
    >
      <Stack.Screen options={{ title: t("automations.title") }} />
      <DataAge updatedAt={list.dataUpdatedAt} />
      <Muted>{t("automations.intro")}</Muted>
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      <ActionError
        error={toggle.error}
        retry={() => toggle.variables && toggle.mutate(toggle.variables)}
      >
        <FormError errors={formErrorsOf(toggle.error)} />
      </ActionError>
      {items.length === 0 ? (
        <EmptyState title={t("automations.empty")} body={t("automations.webOnly")} />
      ) : (
        <Section title={t("automations.title")}>
          {items.map((a, index) => (
            <Row key={a.id} last={index === items.length - 1} testID={`automation-${a.id}`}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
                <Pressable
                  style={{ flex: 1, gap: theme.space(1) }}
                  onPress={() => router.push(`/clubs/${clubId}/automations/${a.id}`)}
                  accessibilityRole="link"
                  testID="automation-sentence"
                >
                  <Body style={{ fontWeight: "600" }}>{text.sentence(a)}</Body>
                  <Muted>
                    {[
                      text.state(a),
                      a.lastRunAt
                        ? t("automations.lastRun", {
                            when: format.dateTime(new Date(a.lastRunAt), { dateStyle: "medium" }),
                          })
                        : t("automations.neverRun"),
                    ].join(" · ")}
                  </Muted>
                </Pressable>
                <AutomationSwitch
                  automation={a}
                  disabled={!online}
                  onChange={(enabled) => toggle.mutate({ automationId: a.id, enabled })}
                />
              </View>
            </Row>
          ))}
        </Section>
      )}
      <Muted>{t("automations.webOnly")}</Muted>
    </Screen>
  );
}
