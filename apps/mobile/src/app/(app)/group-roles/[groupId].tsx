// SPDX-License-Identifier: AGPL-3.0-only
// Roles in a group (P3.2, ADR 0046): each member with their group roles
// (one membership per role); those who manage the group's members give a
// role from the ones they may give (no escalation) or end one.
import { enumKey } from "@clubadmin/i18n";
import { personLabel } from "@clubadmin/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { useAssignableRoles, useGroupRoleChange } from "../../../api/admin.ts";
import { type RosterEntry, useGroup, useRoster } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useRoleTexts } from "../../../components/roles.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { ActionError } from "../../../components/step-up.tsx";
import { Button, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function GroupRolesScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupRoles groupId={groupId} />;
}

type Change = Parameters<ReturnType<typeof useGroupRoleChange>["mutate"]>[0];

function GroupRoles({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const texts = useRoleTexts();
  const online = useOnline();
  const group = useGroup(groupId);
  const roster = useRoster(groupId);
  const assignable = useAssignableRoles(groupId);
  const change = useGroupRoleChange(groupId);
  const [last, setLast] = useState<Change | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const run = (next: Change) => {
    setLast(next);
    change.mutate(next, { onSuccess: () => setOpen(null) });
  };
  if (roster.isError)
    return (
      <Screen>
        <ErrorView error={roster.error} onRetry={() => void roster.refetch()} />
      </Screen>
    );
  if (!roster.data || !group.data) return <Loading label={t("common.loading")} />;
  const roles = assignable.data?.items ?? [];
  const roleLabel = (m: { roleId?: string; function: string }) => {
    const role = roles.find((r) => r.id === m.roleId);
    return role ? texts.roleName({ ...role, scope: "group" }) : t(enumKey("functions", m.function));
  };
  const entries: RosterEntry[] = roster.data.pages.flatMap((p) => p.items);
  const confirmEnd = (entry: RosterEntry, membershipId: string, label: string) =>
    Alert.alert(
      t("mobile.groupRoles.end"),
      t("mobile.groupRoles.endConfirm", { role: label, name: personLabel(entry.person) }),
      [
        { text: t("mobile.roles.cancel"), style: "cancel" },
        {
          text: t("mobile.groupRoles.end"),
          style: "destructive",
          onPress: () => run({ kind: "end", membershipId }),
        },
      ],
    );
  return (
    <Screen
      refreshing={roster.isRefetching}
      onRefresh={() => void roster.refetch()}
      testID="group-roles-screen"
    >
      <Stack.Screen options={{ title: `${t("mobile.admin.groupRoles")} · ${group.data.name}` }} />
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {assignable.data && roles.length === 0 ? (
        <Muted>{t("mobile.groupRoles.noAssignable")}</Muted>
      ) : null}
      <ActionError error={change.error} retry={() => last && run(last)}>
        <FormError errors={formErrorsOf(change.error)} />
      </ActionError>
      <Section title={group.data.name}>
        {entries.map((entry, index) => {
          const memberships = entry.memberships ?? [];
          const held = new Set(memberships.map((m) => m.roleId));
          return (
            <Row
              key={entry.person.id}
              last={index === entries.length - 1}
              testID={`group-role-person-${entry.person.id}`}
            >
              <PersonName person={entry.person} />
              {memberships.map((m) => {
                const label = roleLabel(m);
                return (
                  <View
                    key={m.id}
                    style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}
                  >
                    <Muted style={{ flex: 1 }}>{label}</Muted>
                    <Button
                      kind="secondary"
                      label={t("mobile.groupRoles.end")}
                      onPress={() => confirmEnd(entry, m.id, label)}
                      disabled={!online}
                      testID={`group-role-end-${m.id}`}
                    />
                  </View>
                );
              })}
              {roles.length > 0 ? (
                open === entry.person.id ? (
                  <View style={{ gap: theme.space(1) }}>
                    {roles
                      .filter((r) => !held.has(r.id))
                      .map((r) => (
                        <Button
                          key={r.id}
                          kind="secondary"
                          label={texts.roleName({ ...r, scope: "group" })}
                          onPress={() =>
                            run({ kind: "add", personId: entry.person.id, roleId: r.id })
                          }
                          busy={change.isPending}
                          disabled={!online}
                          testID={`group-role-add-${entry.person.id}-${r.id}`}
                        />
                      ))}
                  </View>
                ) : (
                  <Button
                    kind="secondary"
                    label={t("mobile.groupRoles.add")}
                    onPress={() => setOpen(entry.person.id)}
                    disabled={!online}
                    testID={`group-role-open-${entry.person.id}`}
                  />
                )
              ) : null}
            </Row>
          );
        })}
      </Section>
      {roster.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("common.loadMore")}
          busy={roster.isFetchingNextPage}
          onPress={() => void roster.fetchNextPage()}
        />
      ) : null}
    </Screen>
  );
}
