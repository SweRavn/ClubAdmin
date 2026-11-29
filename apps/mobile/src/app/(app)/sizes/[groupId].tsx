// SPDX-License-Identifier: AGPL-3.0-only
// A team's sizes and jersey numbers (P2.11) for its leaders, read-only in
// the app (numbers are given and the list exported on the web); cached for
// the kit shop or the cup without coverage.

import { personLabel } from "@clubadmin/shared";
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useGroup, useGroupSizes } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, EmptyState, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function GroupSizesScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupSizes groupId={groupId} />;
}

function GroupSizes({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId);
  const list = useGroupSizes(groupId, true);
  if (!list.data) {
    if (list.isError)
      return (
        <Screen>
          <ErrorView error={list.error} onRetry={() => void list.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const items = [...list.data.items].sort(
    (a, b) =>
      (a.jerseyNumber ?? 1000) - (b.jerseyNumber ?? 1000) ||
      personLabel(a.person).localeCompare(personLabel(b.person)),
  );
  return (
    <Screen
      testID="group-sizes-screen"
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
    >
      <Stack.Screen options={{ title: t("sizes.groupTitle") }} />
      {group.data ? <Muted>{group.data.name}</Muted> : null}
      {items.length === 0 ? (
        <EmptyState title={t("sizes.never")} />
      ) : (
        <Section title={t("sizes.groupTitle")}>
          {items.map((i, index) => (
            <Row key={i.person.id} last={index === items.length - 1}>
              <Body>
                {i.jerseyNumber !== null && i.jerseyNumber !== undefined
                  ? `#${i.jerseyNumber} `
                  : ""}
              </Body>
              <PersonName person={i.person} />
              <Muted>
                {[
                  `${t("sizes.garments.top")}: ${i.sizes.top ?? "–"}`,
                  `${t("sizes.garments.bottom")}: ${i.sizes.bottom ?? "–"}`,
                  `${t("sizes.garments.shoe")}: ${i.sizes.shoe ?? "–"}`,
                ].join(" · ")}
              </Muted>
            </Row>
          ))}
        </Section>
      )}
      {list.data.hiddenCount > 0 ? (
        <Muted>{t("sizes.hidden", { count: list.data.hiddenCount })}</Muted>
      ) : null}
    </Screen>
  );
}
