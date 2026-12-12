// SPDX-License-Identifier: AGPL-3.0-only
// A group's training fees for its leaders (P3.7, ADR 0065): paid or not per
// participant, never amounts, and only when the club has turned the
// leaders' view on. Cached like the roster.

import { enumKey } from "@clubadmin/i18n";
import { personLabel } from "@clubadmin/shared";
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useGroup, useGroupFees } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function GroupFeesScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupFeesLoader groupId={groupId} />;
}

function GroupFeesLoader({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId);
  if (!group.data) {
    if (group.isError)
      return (
        <Screen>
          <ErrorView error={group.error} onRetry={() => void group.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return <GroupFees clubId={group.data.clubId} groupId={groupId} name={group.data.name} />;
}

function GroupFees({ clubId, groupId, name }: { clubId: string; groupId: string; name: string }) {
  const t = useTranslations();
  const fees = useGroupFees(clubId, groupId);
  if (fees.data === undefined) {
    if (fees.isError)
      return (
        <Screen>
          <ErrorView error={fees.error} onRetry={() => void fees.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const list = fees.data;
  const items = list
    ? [...list.items].sort((a, b) => personLabel(a.person).localeCompare(personLabel(b.person)))
    : [];
  return (
    <Screen
      testID="group-fees-screen"
      refreshing={fees.isRefetching}
      onRefresh={() => void fees.refetch()}
    >
      <Stack.Screen options={{ title: t("fees.groupTitle") }} />
      <Muted>{name}</Muted>
      {list === null ? (
        <Muted testID="group-fees-off">{t("fees.groupOff")}</Muted>
      ) : (
        <>
          <Body testID="group-fees-counts">{t("fees.groupCounts", list.counts)}</Body>
          <Section title={t("fees.groupTitle")}>
            {items.map((i, n) => (
              <Row key={i.person.id} last={n === items.length - 1} testID={`group-fee-${i.state}`}>
                <PersonName person={i.person} />
                <Muted>{t(enumKey("fees.groupStates", i.state))}</Muted>
              </Row>
            ))}
          </Section>
        </>
      )}
    </Screen>
  );
}
