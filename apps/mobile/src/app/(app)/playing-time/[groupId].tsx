// SPDX-License-Identifier: AGPL-3.0-only
// A team's playing time over the season (P3.22 part B), least played first:
// for its coaches only (ADR 0072 decision 7). Cached like the roster.

import { Stack } from "expo-router";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { usePlayingTime } from "../../../api/match-notes.ts";
import { useGroup } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { playerName } from "../../../components/match-logic.ts";
import { PersonName } from "../../../components/person-name.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, Button, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function PlayingTimeScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <PlayingTimeOfTeam groupId={groupId} />;
}

function PlayingTimeOfTeam({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const group = useGroup(groupId);
  const summary = usePlayingTime(groupId);
  const first = summary.data?.pages[0];
  const items = summary.data?.pages.flatMap((p) => p.items) ?? [];
  useProtectScreen(
    items.some((p) => p.person === null || p.person.protected),
    `playing-time-${groupId}`,
  );
  if (!first) {
    return summary.isError ? (
      <Screen>
        <ErrorView error={summary.error} onRetry={() => void summary.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const day = (date: string) =>
    format.dateTime(new Date(`${date}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  return (
    <Screen
      testID="playing-time-screen"
      refreshing={summary.isRefetching}
      onRefresh={() => void summary.refetch()}
    >
      <Stack.Screen options={{ title: t("matches.season.title") }} />
      <View>
        <Muted>{group.data?.name ?? ""}</Muted>
        <Body>
          {t("matches.season.period", { from: day(first.period.from), to: day(first.period.to) })}
        </Body>
        <Muted>{t("matches.season.matches", { count: first.matches })}</Muted>
      </View>
      <Section title={t("matches.season.intro")}>
        {items.length === 0 ? (
          <Row last>
            <Muted>{t("matches.season.empty")}</Muted>
          </Row>
        ) : (
          items.map((p, index) => (
            <Row key={p.personId} last={index === items.length - 1} testID="playing-time-row">
              <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
                <View style={{ flex: 1 }}>
                  {p.person ? (
                    <PersonName avatar="xs" person={p.person} />
                  ) : (
                    <Body>{playerName(t, { ...p, expected: true })}</Body>
                  )}
                  <Muted>
                    {`${t("matches.season.played", { count: p.matches })}, ${t("matches.season.started", { count: p.started })}`}
                  </Muted>
                </View>
                <Body style={{ fontWeight: "600" }}>
                  {first.unit === "set"
                    ? t("matches.playedSets", { count: p.periods })
                    : t("matches.minutes", { minutes: Math.round(p.seconds / 60) })}
                </Body>
              </View>
            </Row>
          ))
        )}
      </Section>
      {summary.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("matches.season.more")}
          busy={summary.isFetchingNextPage}
          onPress={() => void summary.fetchNextPage()}
          testID="playing-time-more"
        />
      ) : null}
      <Muted>{t("matches.onlyCoaches")}</Muted>
    </Screen>
  );
}
