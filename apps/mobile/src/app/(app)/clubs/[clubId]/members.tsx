// SPDX-License-Identifier: AGPL-3.0-only
// The club's members (P3.2): search, status and group, keyset paged; a
// member opens the profile the presenter allows. Those who manage members
// pause, resume or end a membership from the row (swipe, long-press or the
// screen reader's actions). Kept out of screenshots while protected people
// are shown (ADR 0022).
import { enumKey } from "@clubadmin/i18n";
import { personLabel } from "@clubadmin/shared";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type RegisterStatus,
  useMemberRegister,
  useUpdateMembership,
} from "../../../../api/joining.ts";
import { useClubGroups, useMyPermissions } from "../../../../api/queries.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  TextField,
  useOnline,
} from "../../../../components/form.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { holds } from "../../../../components/roles.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import { ActionError } from "../../../../components/step-up.tsx";
import {
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  type RowAction,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function MembersScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Members clubId={clubId} />;
}

type Change = { personId: string; status: RegisterStatus };

function Members({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<RegisterStatus>("active");
  const [groupId, setGroupId] = useState<string>("");
  const [showGroups, setShowGroups] = useState(false);
  const my = useMyPermissions(clubId);
  const groups = useClubGroups(clubId);
  const list = useMemberRegister(clubId, { q, status, groupId: groupId || null });
  const update = useUpdateMembership(clubId);
  const [last, setLast] = useState<Change | null>(null);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  useProtectScreen(
    items.some((m) => m.person.protected === true),
    `members-${clubId}`,
  );
  const manage = holds(my.data, "club.members.manage");
  const run = (change: Change) => {
    setLast(change);
    update.mutate(change);
  };
  const confirmEnd = (personId: string, name: string) =>
    Alert.alert(t("members.end"), `${name}\n\n${t("members.endHint")}`, [
      { text: t("mobile.roles.cancel"), style: "cancel" },
      {
        text: t("members.end"),
        style: "destructive",
        onPress: () => run({ personId, status: "left" }),
      },
    ]);
  const actionsFor = (
    personId: string,
    name: string,
    current: RegisterStatus | undefined,
  ): RowAction[] =>
    !manage || !online
      ? []
      : current === "paused"
        ? [
            {
              key: "resume",
              label: t("members.resume"),
              onAction: () => run({ personId, status: "active" }),
            },
            { key: "end", label: t("members.end"), onAction: () => confirmEnd(personId, name) },
          ]
        : current === "active"
          ? [
              {
                key: "pause",
                label: t("members.pause"),
                onAction: () => run({ personId, status: "paused" }),
              },
              { key: "end", label: t("members.end"), onAction: () => confirmEnd(personId, name) },
            ]
          : [];
  const groupName = (groups.data ?? []).find((g) => g.id === groupId)?.name;
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      testID="members-screen"
    >
      <Stack.Screen options={{ title: t("administration.register") }} />
      <DataAge updatedAt={list.dataUpdatedAt} />
      <TextField label={t("members.searchLabel")} value={q} onChange={setQ} name="members-q" />
      <Choice
        label={t("members.status")}
        name="members-status"
        value={status}
        onChange={setStatus}
        options={(["active", "paused", "left"] as const).map((s) => ({
          value: s,
          label: t(enumKey("membershipStatus", s)),
        }))}
      />
      <Button
        kind="secondary"
        label={`${t("members.group")}: ${groupName ?? t("members.any")}`}
        onPress={() => setShowGroups(!showGroups)}
        testID="members-group"
      />
      {showGroups ? (
        <View>
          {[{ id: "", name: t("members.any") }, ...(groups.data ?? [])].map((g) => (
            <Row
              key={g.id || "any"}
              onPress={() => {
                setGroupId(g.id);
                setShowGroups(false);
              }}
              accessibilityLabel={g.name}
              testID={`members-group-${g.id || "any"}`}
            >
              <Muted style={{ fontWeight: g.id === groupId ? "700" : "400" }}>{g.name}</Muted>
            </Row>
          ))}
        </View>
      ) : null}
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      <ActionError error={update.error} retry={() => last && run(last)}>
        <FormError errors={formErrorsOf(update.error)} />
      </ActionError>
      {list.isError ? (
        <ErrorView error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <Loading label={t("common.loading")} />
      ) : items.length === 0 ? (
        <EmptyState title={t("members.empty")} />
      ) : (
        <Section title={t("administration.register")}>
          {items.map((m, index) => {
            const name = personLabel(m.person);
            const groupsText = m.groups.map((g) => g.name).join(", ");
            return (
              <Row
                key={m.person.id}
                onPress={() => router.push(`/people/${m.person.id}?clubId=${clubId}`)}
                accessibilityLabel={name}
                actions={actionsFor(m.person.id, name, m.membership?.status)}
                actionsTitle={name}
                last={index === items.length - 1}
                testID={`member-${m.person.id}`}
              >
                <PersonName avatar="xs" person={m.person} />
                <Muted>
                  {[
                    t("members.memberNumber", { number: m.memberNumber }),
                    t(enumKey("membershipTypes", m.membershipType)),
                    m.membership && m.membership.status !== "active"
                      ? t(enumKey("membershipStatus", m.membership.status))
                      : null,
                    groupsText || null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Muted>
              </Row>
            );
          })}
        </Section>
      )}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("common.loadMore")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
        />
      ) : null}
    </Screen>
  );
}
