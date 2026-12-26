// SPDX-License-Identifier: AGPL-3.0-only
// One role in the app (P3.2, ADR 0046): its permissions by area (sensitive
// ones marked, locked ones kept), a change reviewed in a preview (who gains
// and loses what) before it is saved, who holds it (club roles: give and
// end), copy and archive. Managing roles needs a second factor: the app
// asks to sign in again on the spot (ADR 0060).
import { personLabel } from "@laganda/shared";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { Alert, Switch, View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type Role,
  type RolePreview,
  useAssignRole,
  useClubRoles,
  useCreateRole,
  useDeleteRole,
  useEndRoleAssignment,
  useRoleHolders,
  useRolePreview,
  useUpdateRole,
} from "../../../../../api/admin.ts";
import { useMyPermissions } from "../../../../../api/queries.ts";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { FormError, formErrorsOf, SaveButton, useOnline } from "../../../../../components/form.tsx";
import { PersonName } from "../../../../../components/person-name.tsx";
import { PersonSearch } from "../../../../../components/person-search.tsx";
import { RoleBadge } from "../../../../../components/role-badge.tsx";
import {
  holds,
  isSensitive,
  permissionsByArea,
  useRoleTexts,
} from "../../../../../components/roles.ts";
import { useIdParam } from "../../../../../components/route-id.ts";
import { ActionError } from "../../../../../components/step-up.tsx";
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
} from "../../../../../components/ui.tsx";
import { useTheme } from "../../../../../theme.ts";
import NotFound from "../../../../+not-found.tsx";

export default function RoleScreen() {
  const clubId = useIdParam("clubId");
  const roleId = useIdParam("roleId");
  if (!clubId || !roleId) return <NotFound />;
  return <RoleLoader clubId={clubId} roleId={roleId} />;
}

function RoleLoader({ clubId, roleId }: { clubId: string; roleId: string }) {
  const t = useTranslations();
  const roles = useClubRoles(clubId);
  // The version just saved: the editor starts again from it, the notice stays.
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  if (!roles.data) {
    if (roles.isError)
      return (
        <Screen>
          <ErrorView error={roles.error} onRetry={() => void roles.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const role = roles.data.items.find((r) => r.id === roleId);
  if (!role) return <NotFound />;
  // A new version after saving: start the editor again from it.
  return (
    <RoleEditor
      key={`${role.id}-${role.version}`}
      clubId={clubId}
      role={role}
      justSaved={savedVersion === role.version}
      onSaved={setSavedVersion}
    />
  );
}

function RoleEditor({
  clubId,
  role,
  justSaved,
  onSaved,
}: {
  clubId: string;
  role: Role;
  justSaved: boolean;
  onSaved: (version: number) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const texts = useRoleTexts();
  const online = useOnline();
  const my = useMyPermissions(clubId);
  const canManage = holds(my.data, "club.roles.manage");
  const locked = new Set(role.lockedPermissions ?? []);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(role.permissions));
  const [preview, setPreview] = useState<RolePreview | null>(null);
  const [saved, setSaved] = useState(false);
  const [touched, setTouched] = useState(false);
  const previewing = useRolePreview(clubId, role.id);
  const update = useUpdateRole(clubId, role.id);
  const create = useCreateRole(clubId);
  const remove = useDeleteRole(clubId, role.id);
  const name = texts.roleName(role);
  const next = [...new Set([...chosen, ...locked])];
  const changed =
    next.length !== role.permissions.length || next.some((p) => !role.permissions.includes(p));

  const toggle = (permission: string, on: boolean) => {
    setPreview(null);
    setSaved(false);
    setTouched(true);
    setChosen((current) => {
      const copy = new Set(current);
      if (on) copy.add(permission);
      else copy.delete(permission);
      return copy;
    });
  };
  const review = () => previewing.mutate(next, { onSuccess: setPreview });
  // The promise, not mutate's callbacks: the refresh restarts this editor
  // (a new version) before they would run, and they do not run once it has.
  const save = () => {
    void update
      .mutateAsync({ version: role.version, permissions: next })
      .then((updated) => {
        onSaved(updated.version);
        setPreview(null);
        setSaved(true);
      })
      .catch(() => undefined); // shown from update.error
  };
  const copyRole = () =>
    create.mutate(
      {
        scope: role.scope,
        // Every language the API may require (the club's and English).
        names: Object.fromEntries(
          (["sv", "en", "nb"] as const).map((lang) => [
            lang,
            t("rolesAdmin.copyName", { name: role.names?.[lang] ?? name }).slice(0, 60),
          ]),
        ),
        permissions: role.permissions,
      },
      { onSuccess: (created) => router.replace(`/clubs/${clubId}/roles/${created.id}`) },
    );
  const archive = () =>
    Alert.alert(
      t("mobile.roles.archive"),
      t("mobile.roles.archiveConfirm", { name, count: role.holderCount }),
      [
        { text: t("mobile.roles.cancel"), style: "cancel" },
        {
          text: t("mobile.roles.archive"),
          style: "destructive",
          onPress: () => remove.mutate(null, { onSuccess: () => router.back() }),
        },
      ],
    );
  const list = (ps: readonly string[]) => ps.map(texts.permissionName).join(", ");

  return (
    <Screen testID="role-screen">
      <Stack.Screen options={{ title: name }} />
      <View style={{ gap: theme.space(1) }}>
        <Body style={{ fontWeight: "700", fontSize: theme.type.title }}>{name}</Body>
        <Muted>
          {role.scope === "club" ? t("rolesAdmin.clubRolesHint") : t("rolesAdmin.groupRolesHint")}
        </Muted>
        <Muted>
          {t("rolesAdmin.holders", { count: role.holderCount })}
          {role.locked ? ` · ${t("rolesAdmin.lockedHint")}` : ""}
        </Muted>
      </View>
      {saved || (justSaved && !touched) ? (
        <Banner testID="role-saved">{t("rolesAdmin.saved")}</Banner>
      ) : null}
      {!online && canManage ? <Muted>{t("mobile.admin.offline")}</Muted> : null}

      {permissionsByArea(role.scope).map(({ area, permissions }) => {
        const held = permissions.filter((p) => chosen.has(p) || locked.has(p)).length;
        return (
          <Section
            key={area}
            title={texts.areaName(area)}
            collapsible
            initiallyCollapsed={held === 0}
            summary={`${held}/${permissions.length}`}
            testID={`area-${area}`}
          >
            {permissions.map((permission, index) => {
              const isLocked = locked.has(permission);
              const on = isLocked || chosen.has(permission);
              return (
                <Row key={permission} last={index === permissions.length - 1}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
                    <View style={{ flex: 1, gap: theme.space(1) }}>
                      <Body>{texts.permissionName(permission)}</Body>
                      <Muted>{texts.permissionDescription(permission)}</Muted>
                      <View style={{ flexDirection: "row", gap: theme.space(1) }}>
                        {isSensitive(permission) ? (
                          <RoleBadge tone="accent" label={t("rolesAdmin.sensitive")} />
                        ) : null}
                        {isLocked ? <RoleBadge label={t("rolesAdmin.locked")} /> : null}
                      </View>
                    </View>
                    <Switch
                      value={on}
                      disabled={!canManage || isLocked}
                      onValueChange={(value) => toggle(permission, value)}
                      accessibilityLabel={texts.permissionName(permission)}
                      testID={`permission-${permission}`}
                    />
                  </View>
                </Row>
              );
            })}
          </Section>
        );
      })}

      {canManage ? (
        <View style={{ gap: theme.space(2) }}>
          {preview ? (
            <View
              style={{
                gap: theme.space(2),
                padding: theme.space(3),
                borderWidth: 1,
                borderColor: theme.colors.border,
                borderRadius: 8,
              }}
              testID="role-preview"
            >
              <Body style={{ fontWeight: "700" }}>{t("rolesAdmin.previewTitle")}</Body>
              {preview.added.length > 0 ? (
                <Body>{t("rolesAdmin.previewAdded", { list: list(preview.added) })}</Body>
              ) : null}
              {preview.removed.length > 0 ? (
                <Body>{t("rolesAdmin.previewRemoved", { list: list(preview.removed) })}</Body>
              ) : null}
              {preview.added.length === 0 && preview.removed.length === 0 ? (
                <Body>{t("rolesAdmin.previewNone")}</Body>
              ) : null}
              <Muted>{t("rolesAdmin.previewHolders", { count: preview.holderCount })}</Muted>
              {preview.losing
                .filter((l) => l.people.length + l.hiddenCount > 0)
                .map((l) => (
                  <Muted key={l.permission}>
                    {t("rolesAdmin.previewLosing", {
                      count: l.people.length + l.hiddenCount,
                      permission: texts.permissionName(l.permission),
                    })}{" "}
                    {l.people.map((p) => personLabel(p)).join(", ")}
                    {l.hiddenCount > 0
                      ? ` ${t("rolesAdmin.previewHidden", { count: l.hiddenCount })}`
                      : ""}
                  </Muted>
                ))}
              <Button
                label={t("rolesAdmin.save")}
                onPress={save}
                busy={update.isPending}
                disabled={!online}
                testID="role-save"
              />
              <ActionError error={update.error} retry={save}>
                <FormError errors={formErrorsOf(update.error)} />
              </ActionError>
            </View>
          ) : (
            <SaveButton
              label={t("rolesAdmin.preview")}
              changed={changed}
              saved={saved || (justSaved && !touched)}
              onPress={review}
              busy={previewing.isPending}
              disabled={!online || !changed}
              testID="role-review"
            />
          )}
          {!changed && !preview ? <Muted>{t("mobile.roles.unchanged")}</Muted> : null}
          <ActionError error={previewing.error} retry={review}>
            <FormError errors={formErrorsOf(previewing.error)} />
          </ActionError>
        </View>
      ) : null}

      {role.scope === "club" ? (
        <Holders clubId={clubId} role={role} canManage={canManage} online={online} />
      ) : (
        <Muted>{t("mobile.roles.groupHolderHint")}</Muted>
      )}

      {canManage ? (
        <View style={{ gap: theme.space(2) }}>
          <Button
            kind="secondary"
            label={t("rolesAdmin.copy")}
            onPress={copyRole}
            busy={create.isPending}
            disabled={!online}
            testID="role-copy"
          />
          <ActionError error={create.error} retry={copyRole}>
            <FormError errors={formErrorsOf(create.error)} />
          </ActionError>
          {role.locked ? null : (
            <>
              <Button
                kind="danger"
                label={t("mobile.roles.archive")}
                onPress={archive}
                busy={remove.isPending}
                disabled={!online}
                testID="role-archive"
              />
              <ActionError error={remove.error} retry={() => remove.mutate(null)}>
                <FormError errors={formErrorsOf(remove.error)} />
              </ActionError>
            </>
          )}
        </View>
      ) : null}
    </Screen>
  );
}

/** Who holds a club role: give it to a member, end an assignment. */
function Holders({
  clubId,
  role,
  canManage,
  online,
}: {
  clubId: string;
  role: Role;
  canManage: boolean;
  online: boolean;
}) {
  const t = useTranslations();
  const holders = useRoleHolders(clubId, role.id);
  const assign = useAssignRole(clubId);
  const end = useEndRoleAssignment(clubId);
  const [lastAssign, setLastAssign] = useState<string | null>(null);
  const rows = (holders.data?.rows ?? []).flatMap((row) =>
    row.assignments
      .filter((a) => a.roleId === role.id)
      .map((a) => ({ person: row.person, assignmentId: a.id, self: a.self })),
  );
  const give = (personId: string) => {
    setLastAssign(personId);
    assign.mutate({ personId, roleId: role.id });
  };
  return (
    <Section
      title={t("mobile.roles.holdersList")}
      collapsible
      summary={String(role.holderCount)}
      testID="role-holders"
    >
      {holders.isError ? (
        <ErrorView error={holders.error} onRetry={() => void holders.refetch()} />
      ) : rows.length === 0 && holders.data ? (
        <EmptyState title={t("rolesAdmin.holders", { count: 0 })} />
      ) : (
        rows.map((h, index) => (
          <Row
            key={h.assignmentId}
            last={!canManage && index === rows.length - 1}
            testID={`holder-${h.person.id}`}
          >
            <PersonName person={h.person} />
            {h.self ? <Muted>{t("rolesAdmin.selfMark")}</Muted> : null}
            {canManage ? (
              <Button
                kind="secondary"
                label={t("rolesAdmin.end")}
                onPress={() => end.mutate(h.assignmentId)}
                busy={end.isPending && end.variables === h.assignmentId}
                disabled={!online}
                testID={`holder-end-${h.person.id}`}
              />
            ) : null}
          </Row>
        ))
      )}
      <ActionError error={end.error} retry={() => end.variables && end.mutate(end.variables)}>
        <FormError errors={formErrorsOf(end.error)} />
      </ActionError>
      {canManage ? (
        <Row last>
          <Body style={{ fontWeight: "600" }}>{t("mobile.roles.assign")}</Body>
          <PersonSearch
            clubId={clubId}
            exclude={rows.map((r) => r.person.id)}
            onPick={(person) => give(person.id)}
            testID="role-assign-search"
          />
          {assign.isSuccess ? <Muted>{t("rolesAdmin.assigned")}</Muted> : null}
          <ActionError error={assign.error} retry={() => lastAssign && give(lastAssign)}>
            <FormError errors={formErrorsOf(assign.error)} />
          </ActionError>
        </Row>
      ) : null}
    </Section>
  );
}
