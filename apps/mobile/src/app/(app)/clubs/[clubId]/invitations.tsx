// SPDX-License-Identifier: AGPL-3.0-only
// Invitations (P3.2, ADR 0020): create a link or a code to the club, to
// groups with a group role and, for club managers, with a club role; share
// it with the phone's share sheet (only the link or the code, shown once);
// the open invitations and revoking one.
import { enumKey } from "@laganda/i18n";
import { Stack } from "expo-router";
import { useState } from "react";
import { Alert, Share, View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import {
  useCreateInvitation,
  useInvitationOptions,
  useInvitations,
  useRevokeInvitation,
} from "../../../../api/joining.ts";
import { Copyable } from "../../../../components/copy-button.tsx";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  SwitchField,
  TextField,
  useOnline,
} from "../../../../components/form.tsx";
import { useRoleTexts } from "../../../../components/roles.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import { ActionError } from "../../../../components/step-up.tsx";
import {
  Banner,
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function InvitationsScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Invitations clubId={clubId} />;
}

type Role = { id: string; templateKey: string | null; names: Record<string, string> | null };
type Input = Parameters<ReturnType<typeof useCreateInvitation>["mutate"]>[0];

function Invitations({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const texts = useRoleTexts();
  const online = useOnline();
  const list = useInvitations(clubId);
  const options = useInvitationOptions(clubId);
  const create = useCreateInvitation(clubId);
  const revoke = useRevokeInvitation(clubId);
  const [kind, setKind] = useState<"link" | "code">("link");
  const [groupRoles, setGroupRoles] = useState<Record<string, string>>({});
  const [clubRoleId, setClubRoleId] = useState("");
  const [expires, setExpires] = useState<"7" | "14" | "30">("14");
  const [maxUses, setMaxUses] = useState("");
  const [created, setCreated] = useState<{ url: string | null; code: string | null } | null>(null);
  const [lastInput, setLastInput] = useState<Input | null>(null);
  if (list.isError || options.isError)
    return (
      <Screen>
        <ErrorView
          error={list.error ?? options.error}
          onRetry={() => void Promise.all([list.refetch(), options.refetch()])}
        />
      </Screen>
    );
  if (!list.data || !options.data) return <Loading label={t("common.loading")} />;
  const opts = options.data;
  const roleName = (role: Role, scope: "club" | "group") => texts.roleName({ ...role, scope });
  const groupRole = (id: string) => opts.groupRoles.find((r) => r.id === id);
  const clubRole = (id: string) => opts.clubRoles.find((r) => r.id === id);
  const groupName = (id: string) =>
    opts.groups.find((g) => g.id === id)?.name ?? t("invitations.unknownGroup");
  const submit = (input: Input) => {
    setLastInput(input);
    create.mutate(input, {
      onSuccess: (result) => {
        setCreated({ url: result.url, code: result.code });
        setGroupRoles({});
        setClubRoleId("");
        setMaxUses("");
      },
    });
  };
  const uses = Number.parseInt(maxUses, 10);
  const input: Input = {
    kind,
    groups: Object.entries(groupRoles).map(([groupId, roleId]) => ({ groupId, roleId })),
    ...(clubRoleId ? { clubRoleId } : {}),
    expiresInDays: Number(expires),
    ...(Number.isFinite(uses) && uses > 0 ? { maxUses: uses } : {}),
  };
  const mustPickGroup = !opts.clubWide && input.groups.length === 0;
  const shareText = created?.url ?? created?.code ?? null;
  const confirmRevoke = (id: string) =>
    Alert.alert(t("invitations.revoke"), undefined, [
      { text: t("mobile.roles.cancel"), style: "cancel" },
      { text: t("invitations.revoke"), style: "destructive", onPress: () => revoke.mutate(id) },
    ]);
  const active = list.data.items.filter((i) => i.state === "active");
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void Promise.all([list.refetch(), options.refetch()])}
      testID="invitations-screen"
    >
      <Stack.Screen options={{ title: t("invitations.title") }} />
      <DataAge updatedAt={list.dataUpdatedAt} />
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {created && shareText ? (
        <View style={{ gap: theme.space(2) }} testID="invitation-created">
          <Banner>{t("invitations.created")}</Banner>
          <Copyable text={shareText} what={t("forms.invitation")}>
            <Body
              style={{
                fontSize: created.code ? theme.type.title : theme.type.body,
                fontWeight: "700",
              }}
              testID="invitation-secret"
            >
              {shareText}
            </Body>
          </Copyable>
          <Button
            label={t("mobile.joining.share")}
            onPress={() => void Share.share({ message: shareText })}
            testID="invitation-share"
          />
        </View>
      ) : null}
      <Section title={t("invitations.create")} testID="invitation-form">
        <View style={{ paddingVertical: theme.space(2), gap: theme.space(2) }}>
          <Choice
            label={t("invitations.kind")}
            name="invitation-kind"
            value={kind}
            onChange={setKind}
            options={(["link", "code"] as const).map((k) => ({
              value: k,
              label: t(enumKey("invitationKinds", k)),
            }))}
          />
          <Body style={{ fontWeight: "600" }}>{t("invitations.groups")}</Body>
          <Muted>
            {opts.clubWide ? t("invitations.groupsHint") : t("invitations.groupsOwnerHint")}
          </Muted>
          {opts.groups.length === 0 ? <Muted>{t("invitations.noGroups")}</Muted> : null}
          {opts.groups.map((g) => {
            const chosen = groupRoles[g.id];
            const roles = g.roleIds.map(groupRole).filter((r): r is Role => r !== undefined);
            return (
              <View key={g.id} style={{ gap: theme.space(1) }}>
                <SwitchField
                  label={g.name}
                  value={chosen !== undefined}
                  onChange={(on) => {
                    const next = { ...groupRoles };
                    if (on) next[g.id] = opts.participantRoleId ?? roles[0]?.id ?? "";
                    else delete next[g.id];
                    setGroupRoles(next);
                  }}
                  name={`invitation-group-${g.id}`}
                />
                {chosen !== undefined && roles.length > 1 ? (
                  <Choice
                    label={t("invitations.groupRole")}
                    name={`invitation-group-role-${g.id}`}
                    value={chosen}
                    onChange={(roleId) => setGroupRoles({ ...groupRoles, [g.id]: roleId })}
                    options={roles.map((r) => ({ value: r.id, label: roleName(r, "group") }))}
                  />
                ) : null}
              </View>
            );
          })}
          {opts.clubRoles.length > 0 ? (
            <Choice
              label={t("invitations.role")}
              name="invitation-club-role"
              value={clubRoleId}
              onChange={setClubRoleId}
              options={[
                { value: "", label: t("invitations.noRole") },
                ...opts.clubRoles.map((r) => ({ value: r.id, label: roleName(r, "club") })),
              ]}
            />
          ) : null}
          <Choice
            label={t("invitations.expiresInDays")}
            name="invitation-expires"
            value={expires}
            onChange={setExpires}
            options={(["7", "14", "30"] as const).map((d) => ({ value: d, label: d }))}
          />
          <TextField
            label={t("invitations.maxUses")}
            value={maxUses}
            onChange={(text) => setMaxUses(text.replace(/\D/g, ""))}
            name="invitation-max-uses"
            keyboardType="number-pad"
            maxLength={4}
          />
          <ActionError error={create.error} retry={() => lastInput && submit(lastInput)}>
            <FormError errors={formErrorsOf(create.error)} />
          </ActionError>
          <Button
            label={t("invitations.submit")}
            onPress={() => submit(input)}
            busy={create.isPending}
            disabled={!online || mustPickGroup || input.groups.some((g) => g.roleId === "")}
            testID="invitation-submit"
          />
        </View>
      </Section>
      <Section title={t("invitations.title")} testID="invitation-list">
        {active.length === 0 ? (
          <EmptyState title={t("invitations.empty")} />
        ) : (
          active.map((i, index) => (
            <Row key={i.id} last={index === active.length - 1} testID={`invitation-${i.id}`}>
              <Body style={{ fontWeight: "600" }}>
                {t(enumKey("invitationKinds", i.kind))}
                {i.email ? ` · ${i.email}` : ""}
              </Body>
              {i.groups.map((g) => {
                const role = groupRole(g.roleId);
                return (
                  <Muted key={g.groupId}>
                    {t("invitations.groupAs", {
                      group: groupName(g.groupId),
                      role: role ? roleName(role, "group") : "–",
                    })}
                  </Muted>
                );
              })}
              {i.clubRoleId && clubRole(i.clubRoleId) ? (
                <Muted>{roleName(clubRole(i.clubRoleId)!, "club")}</Muted>
              ) : null}
              <Muted>
                {[
                  i.maxUses !== null
                    ? t("invitations.uses", { uses: i.uses, max: i.maxUses })
                    : t("invitations.usesUnlimited", { uses: i.uses }),
                  t("invitations.expires", {
                    date: format.dateTime(new Date(i.expiresAt), { dateStyle: "medium" }),
                  }),
                ].join(" · ")}
              </Muted>
              {i.byOperator ? <Body>{t("invitations.byOperator")}</Body> : null}
              <Button
                kind="secondary"
                label={t("invitations.revoke")}
                onPress={() => confirmRevoke(i.id)}
                busy={revoke.isPending && revoke.variables === i.id}
                disabled={!online}
                testID={`invitation-revoke-${i.id}`}
              />
            </Row>
          ))
        )}
      </Section>
      <FormError errors={formErrorsOf(revoke.error)} />
    </Screen>
  );
}
