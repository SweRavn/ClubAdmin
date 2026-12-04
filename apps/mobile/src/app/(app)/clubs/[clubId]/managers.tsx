// SPDX-License-Identifier: AGPL-3.0-only
// The club's managers (the locked club_manager role, ADR 0018) in the app
// (P3.2): appoint another, hand over to a successor (they accept), remove
// one or step down; never the last one (the API says so).
import { personLabel } from "@clubadmin/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useManagerChange, useManagers } from "../../../../api/admin.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../../components/form.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import { PersonSearch } from "../../../../components/person-search.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { ActionError } from "../../../../components/step-up.tsx";
import {
  Banner,
  Button,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useSession } from "../../../../state/session.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function ManagersScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Managers clubId={clubId} />;
}

type Change = Parameters<ReturnType<typeof useManagerChange>["mutate"]>[0];

function Managers({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const { personId: me } = useSession();
  const managers = useManagers(clubId);
  const change = useManagerChange(clubId);
  const [notice, setNotice] = useState<string | null>(null);
  const [last, setLast] = useState<Change | null>(null);
  const run = (next: Change, done?: string) => {
    setLast(next);
    setNotice(null);
    change.mutate(next, { onSuccess: () => setNotice(done ?? null) });
  };
  if (!managers.data) {
    if (managers.isError)
      return (
        <Screen>
          <ErrorView error={managers.error} onRetry={() => void managers.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const items = managers.data.items;
  const confirmRemove = (person: (typeof items)[number]["person"]) =>
    Alert.alert(
      person.id === me ? t("mobile.managers.stepDown") : t("mobile.managers.remove"),
      t("mobile.managers.removeConfirm", { name: personLabel(person) }),
      [
        { text: t("mobile.roles.cancel"), style: "cancel" },
        {
          text: person.id === me ? t("mobile.managers.stepDown") : t("mobile.managers.remove"),
          style: "destructive",
          onPress: () => run({ kind: "remove", personId: person.id }),
        },
      ],
    );
  return (
    <Screen
      refreshing={managers.isRefetching}
      onRefresh={() => void managers.refetch()}
      testID="managers-screen"
    >
      <Stack.Screen options={{ title: t("mobile.admin.managers") }} />
      <DataAge updatedAt={managers.dataUpdatedAt} />
      {notice ? <Banner testID="managers-notice">{notice}</Banner> : null}
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      <Section title={t("mobile.admin.managers")}>
        {items.map((m, index) => (
          <Row
            key={m.person.id}
            last={index === items.length - 1}
            testID={`manager-${m.person.id}`}
          >
            <PersonName avatar="xs" person={m.person} />
            <Muted>
              {t("mobile.managers.since", {
                date: format.dateTime(new Date(m.since), { dateStyle: "medium" }),
              })}
            </Muted>
            {items.length > 1 ? (
              <Button
                kind="secondary"
                label={
                  m.person.id === me ? t("mobile.managers.stepDown") : t("mobile.managers.remove")
                }
                onPress={() => confirmRemove(m.person)}
                disabled={!online}
                testID={`manager-remove-${m.person.id}`}
              />
            ) : null}
          </Row>
        ))}
      </Section>
      <ActionError error={change.error} retry={() => last && run(last)}>
        <FormError errors={formErrorsOf(change.error)} />
      </ActionError>
      <Section title={t("mobile.managers.appoint")} collapsible initiallyCollapsed>
        <View style={{ paddingVertical: theme.layout.rowPadding }}>
          <PersonSearch
            clubId={clubId}
            exclude={items.map((m) => m.person.id)}
            onPick={(person) => run({ kind: "appoint", personId: person.id })}
            testID="manager-appoint-search"
          />
        </View>
      </Section>
      <Section title={t("mobile.managers.handover")} collapsible initiallyCollapsed>
        <View style={{ paddingVertical: theme.layout.rowPadding, gap: theme.space(1) }}>
          <Muted>{t("mobile.managers.handoverHint")}</Muted>
          <PersonSearch
            clubId={clubId}
            exclude={items.map((m) => m.person.id)}
            onPick={(person) =>
              run(
                { kind: "handover", personId: person.id },
                t("mobile.managers.handoverSent", { name: personLabel(person) }),
              )
            }
            testID="manager-handover-search"
          />
        </View>
      </Section>
    </Screen>
  );
}
