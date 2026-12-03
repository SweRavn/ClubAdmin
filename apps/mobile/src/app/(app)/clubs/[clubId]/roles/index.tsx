// SPDX-License-Identifier: AGPL-3.0-only
// The club's roles (P3.2, ADR 0046): club and group roles with what they
// allow and how many hold them; a new role and the template's missing roles
// for those who manage roles (with a second factor, ADR 0060).
import { router, Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useClubRoles, useCopyTemplateRole } from "../../../../../api/admin.ts";
import { useMyPermissions } from "../../../../../api/queries.ts";
import { DataAge } from "../../../../../components/data-age.tsx";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../../../components/form.tsx";
import { RoleBadge } from "../../../../../components/role-badge.tsx";
import { holds, useRoleTexts } from "../../../../../components/roles.ts";
import { useIdParam } from "../../../../../components/route-id.ts";
import { ActionError } from "../../../../../components/step-up.tsx";
import {
  Body,
  Button,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../../components/ui.tsx";
import NotFound from "../../../../+not-found.tsx";

export default function RolesScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Roles clubId={clubId} />;
}

function Roles({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const texts = useRoleTexts();
  const roles = useClubRoles(clubId);
  const my = useMyPermissions(clubId);
  const online = useOnline();
  const copy = useCopyTemplateRole(clubId);
  const canManage = holds(my.data, "club.roles.manage");
  if (!roles.data) {
    if (roles.isError)
      return (
        <Screen>
          <ErrorView error={roles.error} onRetry={() => void roles.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const list = (scope: "club" | "group") => roles.data.items.filter((r) => r.scope === scope);
  const missing = roles.data.templateRoles.filter((r) => r.status !== "present");
  const section = (scope: "club" | "group") => {
    const items = list(scope);
    return (
      <Section
        title={scope === "club" ? t("rolesAdmin.clubRoles") : t("rolesAdmin.groupRoles")}
        collapsible
        summary={String(items.length)}
        testID={`roles-${scope}`}
      >
        {items.map((role, index) => (
          <Row
            key={role.id}
            onPress={() => router.push(`/clubs/${clubId}/roles/${role.id}`)}
            accessibilityLabel={texts.roleName(role)}
            last={index === items.length - 1}
            testID={`role-${role.id}`}
          >
            <Body style={{ fontWeight: "600" }}>
              {texts.roleName(role)}
              {role.locked ? ` · ${t("rolesAdmin.locked")}` : ""}
            </Body>
            <Muted>{texts.summary(role.permissions)}</Muted>
            <Muted>{t("rolesAdmin.holders", { count: role.holderCount })}</Muted>
          </Row>
        ))}
      </Section>
    );
  };
  return (
    <Screen
      refreshing={roles.isRefetching}
      onRefresh={() => void roles.refetch()}
      testID="roles-screen"
    >
      <Stack.Screen options={{ title: t("rolesAdmin.title") }} />
      <DataAge updatedAt={roles.dataUpdatedAt} />
      {canManage ? (
        <Button
          label={t("rolesAdmin.newRole")}
          kind="secondary"
          disabled={!online}
          onPress={() => router.push(`/clubs/${clubId}/roles/new`)}
          testID="role-new"
        />
      ) : (
        <Muted>{t("mobile.roles.manageHint")}</Muted>
      )}
      {!online && canManage ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {section("club")}
      {section("group")}
      {canManage && missing.length > 0 ? (
        <Section title={t("rolesAdmin.copyFromTemplate")} collapsible testID="roles-template">
          {missing.map((r, index) => (
            <Row
              key={`${r.scope}-${r.key}`}
              last={index === missing.length - 1}
              testID={`template-${r.key}`}
            >
              <Body>{texts.roleName({ ...r, templateKey: r.key })}</Body>
              <RoleBadge label={t("mobile.roles.missingTemplate")} />
              <Button
                kind="secondary"
                label={t("rolesAdmin.copyFromTemplate")}
                disabled={!online}
                busy={copy.isPending && copy.variables?.key === r.key}
                onPress={() => copy.mutate({ scope: r.scope, key: r.key })}
                testID={`template-copy-${r.key}`}
              />
            </Row>
          ))}
          <ActionError
            error={copy.error}
            retry={() => copy.variables && copy.mutate(copy.variables)}
          >
            <FormError errors={formErrorsOf(copy.error)} />
          </ActionError>
        </Section>
      ) : null}
    </Screen>
  );
}
