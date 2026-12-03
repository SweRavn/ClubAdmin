// SPDX-License-Identifier: AGPL-3.0-only
// A new role (P3.2): its name and where it applies; its permissions are
// chosen on the role's page afterwards (with the preview).
import { router, Stack } from "expo-router";
import { useState } from "react";
import { TextInput, View } from "react-native";
import { useTranslations } from "use-intl";

import { useCreateRole } from "../../../../../api/admin.ts";
import { FormError, formErrorsOf, useOnline } from "../../../../../components/form.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import { ActionError } from "../../../../../components/step-up.tsx";
import { Body, Button, Muted, Row, Screen, Section } from "../../../../../components/ui.tsx";
import { useTheme } from "../../../../../theme.ts";
import NotFound from "../../../../+not-found.tsx";

export default function NewRoleScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <NewRole clubId={clubId} />;
}

function NewRole({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const create = useCreateRole(clubId);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"club" | "group">("club");
  const submit = () =>
    create.mutate(
      { scope, names: { sv: name.trim() }, permissions: [] },
      { onSuccess: (role) => router.replace(`/clubs/${clubId}/roles/${role.id}`) },
    );
  return (
    <Screen testID="role-new-screen">
      <Stack.Screen options={{ title: t("rolesAdmin.newRole") }} />
      <Muted>{t("rolesAdmin.newRoleHint")}</Muted>
      <View style={{ gap: theme.space(1) }}>
        <Body>{t("rolesAdmin.nameSv")}</Body>
        <TextInput
          value={name}
          onChangeText={setName}
          maxLength={60}
          accessibilityLabel={t("rolesAdmin.nameSv")}
          testID="role-new-name"
          style={{
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 8,
            minHeight: theme.touch,
            paddingHorizontal: theme.space(3),
            color: theme.colors.fg,
            fontSize: theme.type.body,
          }}
        />
      </View>
      <Section title={t("rolesAdmin.scope")}>
        {(["club", "group"] as const).map((value, index) => (
          <Row
            key={value}
            onPress={() => setScope(value)}
            accessibilityLabel={
              value === "club" ? t("rolesAdmin.scopeClub") : t("rolesAdmin.scopeGroup")
            }
            last={index === 1}
            testID={`role-new-scope-${value}`}
          >
            <Body style={{ fontWeight: scope === value ? "700" : "400" }}>
              {value === "club" ? t("rolesAdmin.scopeClub") : t("rolesAdmin.scopeGroup")}
              {scope === value ? ` · ${t("mobile.selected")}` : ""}
            </Body>
          </Row>
        ))}
      </Section>
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      <Button
        label={t("rolesAdmin.create")}
        onPress={submit}
        busy={create.isPending}
        disabled={!online || name.trim() === ""}
        testID="role-new-create"
      />
      <ActionError error={create.error} retry={submit}>
        <FormError errors={formErrorsOf(create.error)} />
      </ActionError>
    </Screen>
  );
}
