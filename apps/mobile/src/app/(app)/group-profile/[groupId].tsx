// SPDX-License-Identifier: AGPL-3.0-only
// What a group does (P3.23, ADR 0073): its activity profile, chosen with one
// tap among the shipped ones and the club's own, or the same as the group
// above it or the club. A club's own are made on the web.
import { enumKey, profileName } from "@laganda/i18n";
import { PROFILE_FAMILIES } from "@laganda/shared";
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useActivityProfiles, useSetGroupProfile } from "../../../api/profiles.ts";
import { useGroup } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function GroupProfileScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupProfile groupId={groupId} />;
}

function GroupProfile({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const group = useGroup(groupId);
  const list = useActivityProfiles(group.data?.clubId);
  const save = useSetGroupProfile(groupId);
  const failed = group.isError ? group : list.isError ? list : null;
  if (failed)
    return (
      <Screen>
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    );
  if (!group.data || !list.data) return <Loading label={t("common.loading")} />;
  const { profile } = group.data;
  if (!profile || !group.data.canManage) return <NotFound />;
  const own = profile.source === "group";
  const from =
    profile.source === "above" && profile.from
      ? t("profiles.group.above", { group: profile.from.name })
      : profile.source === "club"
        ? t("profiles.group.club")
        : null;
  const choice = (
    key: string,
    label: string,
    on: boolean,
    last: boolean,
    reference: Parameters<typeof save.mutate>[0],
  ) => (
    <Row
      key={key}
      last={last}
      accessibilityLabel={label}
      testID={`profile-choice-${key}`}
      {...(online && !on && !save.isPending ? { onPress: () => save.mutate(reference) } : {})}
    >
      <Body style={{ fontWeight: on ? "700" : "400" }}>{on ? `✓ ${label}` : label}</Body>
    </Row>
  );
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      testID="group-profile-screen"
    >
      <Stack.Screen options={{ title: t("profiles.group.title") }} />
      <Body style={{ fontWeight: "700" }}>
        {t("profiles.group.choose", { group: group.data.name })}
      </Body>
      <Body testID="group-profile-now">
        {`${t("profiles.group.now", { name: profileName(t, profile) })}${from ? ` (${from})` : ""}`}
      </Body>
      <Muted>{t("profiles.group.chooseHint")}</Muted>
      {online ? null : <Muted testID="needs-connection">{t("mobile.needsConnection")}</Muted>}
      <FormError errors={formErrorsOf(save.error)} />
      {choice("inherit", t("profiles.group.inherit"), !own, true, null)}
      {PROFILE_FAMILIES.map((family) => {
        const items = list.data.items.filter((p) => p.content.family === family);
        return items.length === 0 ? null : (
          <Section key={family} title={t(enumKey("profiles.families", family))}>
            {items.map((p, i) =>
              choice(
                p.id ?? p.key ?? "",
                profileName(t, { key: p.key, name: p.content.name }),
                own && p.id === profile.id && p.key === profile.key,
                i === items.length - 1,
                p.id ? { id: p.id } : { key: p.key ?? "" },
              ),
            )}
          </Section>
        );
      })}
    </Screen>
  );
}
