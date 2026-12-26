// SPDX-License-Identifier: AGPL-3.0-only
// Roles in a group (P3.2, ADR 0046): each member with their group roles
// (one membership per role); those who manage the group's members give a
// role from the ones they may give (no escalation) or end one, and add a
// club member to the group as a participant or a guest (part C, P2.10).
import { enumKey } from "@laganda/i18n";
import { personLabel } from "@laganda/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { useAssignableRoles, useGroupRoleChange } from "../../../api/admin.ts";
import { useAddGroupMember, useGroupCandidates } from "../../../api/group-admin.ts";
import { type RosterEntry, useGroup, useRoster } from "../../../api/queries.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  EditButton,
  FormError,
  formErrorsOf,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useRoleTexts } from "../../../components/roles.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { ActionError } from "../../../components/step-up.tsx";
import { Banner, Button, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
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
  useProtectScreen(
    (roster.data?.pages ?? []).some((p) => p.items.some((e) => e.person.protected === true)),
    `group-roles-${groupId}`,
  );
  const [last, setLast] = useState<Change | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const run = (next: Change) => {
    setLast(next);
    setSaved(null);
    change.mutate(next, {
      onSuccess: () => {
        setOpen(null);
        if (next.kind === "add") setSaved(next.personId);
      },
    });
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
      <DataAge updatedAt={roster.dataUpdatedAt} />
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {assignable.data && roles.length === 0 ? (
        <Muted>{t("mobile.groupRoles.noAssignable")}</Muted>
      ) : null}
      <ActionError error={change.error} retry={() => last && run(last)}>
        <FormError errors={formErrorsOf(change.error)} />
      </ActionError>
      {roles.length > 0 ? <AddMember groupId={groupId} roles={roles} /> : null}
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
                  <EditButton
                    label={t("mobile.groupRoles.add")}
                    saved={saved === entry.person.id}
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

type AssignableRole = NonNullable<ReturnType<typeof useAssignableRoles>["data"]>["items"][number];

/** Adds a club member who is not in the group yet, with a role (a guest takes no place). */
function AddMember({ groupId, roles }: { groupId: string; roles: AssignableRole[] }) {
  const t = useTranslations();
  const theme = useTheme();
  const texts = useRoleTexts();
  const online = useOnline();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null);
  const [last, setLast] = useState<{ roleId: string; overCapacity?: boolean } | null>(null);
  const [bypass, setBypass] = useState("");
  const candidates = useGroupCandidates(groupId, picked ? "" : q);
  const add = useAddGroupMember(groupId);
  const run = (input: { roleId: string; overCapacity?: boolean }) => {
    if (!picked) return;
    setLast(input);
    add.mutate(
      {
        personId: picked.id,
        ...input,
        ...(bypass.trim() ? { queueBypassReason: bypass.trim() } : {}),
      },
      {
        onSuccess: () => {
          setPicked(null);
          setQ("");
          setBypass("");
        },
      },
    );
  };
  const code = formErrorsOf(add.error).form;
  const full = code === "group_full";
  // The group's own roles first, the guest role last.
  const ordered = [...roles].sort((a, b) => Number(Boolean(a.guest)) - Number(Boolean(b.guest)));
  return (
    <Section title={t("groupAdmin.addMemberTitle")} testID="group-add">
      <View style={{ paddingVertical: theme.space(2), gap: theme.space(2) }}>
        {add.isSuccess && !picked ? <Banner>{t("groupAdmin.memberAdded")}</Banner> : null}
        {picked ? (
          <>
            <Muted>{picked.label}</Muted>
            {ordered.map((r) => (
              <Button
                key={r.id}
                kind={r.guest ? "secondary" : "primary"}
                label={
                  r.guest
                    ? `${texts.roleName({ ...r, scope: "group" })} · ${t("group.addGuest")}`
                    : texts.roleName({ ...r, scope: "group" })
                }
                onPress={() => run({ roleId: r.id })}
                busy={add.isPending && last?.roleId === r.id}
                disabled={!online || add.isPending}
                testID={`group-add-role-${r.id}`}
              />
            ))}
            {full && last ? (
              <Button
                kind="secondary"
                label={t("groupAdmin.overCapacity")}
                onPress={() => run({ roleId: last.roleId, overCapacity: true })}
                testID="group-add-over-capacity"
              />
            ) : null}
            {code === "queue_bypass_reason_required" || bypass ? (
              <TextField
                label={t("history.columns.queue_bypass_reason")}
                value={bypass}
                onChange={setBypass}
                name="group-add-bypass"
                maxLength={500}
              />
            ) : null}
            <ActionError error={add.error} retry={() => last && run(last)}>
              <FormError errors={formErrorsOf(add.error)} />
            </ActionError>
            <Button
              kind="secondary"
              label={t("mobile.roles.cancel")}
              onPress={() => setPicked(null)}
              testID="group-add-cancel"
            />
          </>
        ) : (
          <>
            <TextField
              label={t("groupAdmin.search")}
              value={q}
              onChange={setQ}
              name="group-add-q"
            />
            {(candidates.data?.items ?? []).map((c) => {
              const label = [
                personLabel(c.person),
                c.birthYear !== null ? t("groupAdmin.born", { year: String(c.birthYear) }) : null,
                c.memberNumber !== null
                  ? t("groupAdmin.memberNumber", { number: c.memberNumber })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <Row
                  key={c.person.id}
                  onPress={() => {
                    add.reset();
                    setPicked({ id: c.person.id, label });
                  }}
                  accessibilityLabel={label}
                  testID={`group-add-candidate-${c.person.id}`}
                >
                  <PersonName person={c.person} />
                  <Muted>{label}</Muted>
                </Row>
              );
            })}
            {candidates.data && candidates.data.items.length === 0 ? (
              <Muted>{t("mobile.admin.noMatches")}</Muted>
            ) : null}
          </>
        )}
      </View>
    </Section>
  );
}
