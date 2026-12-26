// SPDX-License-Identifier: AGPL-3.0-only
// A new role (P3.2): its name and where it applies; its permissions are
// chosen on the role's page afterwards (with the preview). The API needs a
// name in the club's language and in English (`role_names_required`).
import { router, Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useCreateRole } from "../../../../../api/admin.ts";
import { useClub } from "../../../../../api/queries.ts";
import { FormError, formErrorsOf, useOnline } from "../../../../../components/form.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import { ActionError } from "../../../../../components/step-up.tsx";
import { TextInput } from "../../../../../components/text.tsx";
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
  const club = useClub(clubId);
  const own = clubLanguage(club.data?.defaultLocale);
  const [name, setName] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [scope, setScope] = useState<"club" | "group">("club");
  // The club's language and English (one field when the club's is English).
  const english = (own === "en" ? name : nameEn).trim();
  const names: Partial<Record<"sv" | "nb" | "en", string>> = {};
  if (own !== "en" && name.trim()) names[own] = name.trim();
  if (english) names.en = english;
  const complete = Boolean(names[own] && names.en);
  const submit = () =>
    create.mutate(
      { scope, names, permissions: [] },
      { onSuccess: (role) => router.replace(`/clubs/${clubId}/roles/${role.id}`) },
    );
  return (
    <Screen testID="role-new-screen">
      <Stack.Screen options={{ title: t("rolesAdmin.newRole") }} />
      <Muted>{t("rolesAdmin.newRoleHint")}</Muted>
      <View style={{ gap: theme.space(1) }}>
        <Body>{t(OWN_LABEL[own])}</Body>
        <TextInput
          value={name}
          onChangeText={setName}
          maxLength={60}
          accessibilityLabel={t(OWN_LABEL[own])}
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
        {own !== "en" ? (
          <>
            <Body>{t("rolesAdmin.nameEn")}</Body>
            <TextInput
              value={nameEn}
              onChangeText={setNameEn}
              maxLength={60}
              accessibilityLabel={t("rolesAdmin.nameEn")}
              testID="role-new-name-en"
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
          </>
        ) : null}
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
        disabled={!online || !complete}
        testID="role-new-create"
      />
      <ActionError error={create.error} retry={submit}>
        <FormError errors={formErrorsOf(create.error)} />
      </ActionError>
    </Screen>
  );
}

const OWN_LABEL = {
  sv: "rolesAdmin.nameSv",
  nb: "rolesAdmin.nameNb",
  en: "rolesAdmin.nameEn",
} as const;

/** The club's language for role names, as the API reads it. */
function clubLanguage(defaultLocale: string | undefined): "sv" | "nb" | "en" {
  const own = (defaultLocale ?? "sv").slice(0, 2).toLowerCase();
  return own === "nb" || own === "no" ? "nb" : own === "sv" ? "sv" : "en";
}
