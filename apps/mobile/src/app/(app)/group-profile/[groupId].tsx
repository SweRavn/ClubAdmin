// SPDX-License-Identifier: AGPL-3.0-only
// What a group does (P3.23, ADR 0073): its activity profile, chosen with one
// tap among the shipped ones and the club's own, or the same as the group
// above it or the club; and for a sport the forms it plays, with a second
// tap. A club's own are made on the web.
import { activityName, enumKey, matchFormChoiceName, profileName } from "@laganda/i18n";
import {
  formSuits,
  type GroupDetail,
  isSport,
  localDate,
  type MatchFormatCopy,
  offeredOn,
  PROFILE_FAMILIES,
} from "@laganda/shared";
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useFormsOfClub, useSetTeamForms, useTeamForms } from "../../../api/match-rules.ts";
import { useActivityProfiles, useSetGroupProfile } from "../../../api/profiles.ts";
import { useGroup } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { referTo } from "../../../components/match-parts.tsx";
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
  const sport = isSport(group.data?.profile);
  const team = useTeamForms(groupId, sport);
  const failed = group.isError ? group : list.isError ? list : null;
  if (failed)
    return (
      <Screen>
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    );
  if (!group.data || !list.data) return <Loading label={t("common.loading")} />;
  const { profile } = group.data;
  const canManage = group.data.canManage === true;
  // Who may see the page is known when the team's forms are.
  if (profile && !canManage && sport && team.isPending)
    return <Loading label={t("common.loading")} />;
  if (!profile || (!canManage && !team.data?.canManage)) return <NotFound />;
  const forms = (sport && team.data?.items.map((i) => i.format)) || [];
  const ownForms = team.data?.source === "group" ? forms : [];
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
        {`${t("profiles.group.now", { name: activityName(t, profile, forms) })}${from ? ` (${from})` : ""}`}
      </Body>
      {canManage ? <Muted>{t("profiles.group.chooseHint")}</Muted> : null}
      {online ? null : <Muted testID="needs-connection">{t("mobile.needsConnection")}</Muted>}
      <FormError errors={formErrorsOf(save.error)} />
      {sport && team.data?.canManage ? (
        <Forms group={group.data} chosen={ownForms} online={online} />
      ) : null}
      {canManage && ownForms.length > 0 ? (
        <Muted testID="group-forms-replaced">
          {t("profiles.group.formsReplaced", {
            forms: ownForms.map((f) => matchFormChoiceName(t, f, profile)).join(", "),
          })}
        </Muted>
      ) : null}
      {canManage ? choice("inherit", t("profiles.group.inherit"), !own, true, null) : null}
      {(canManage ? PROFILE_FAMILIES : []).map((family) => {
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

/** The sport's forms: a tap adds one or takes it away; the first is suggested at a match. */
function Forms({
  group,
  chosen,
  online,
}: {
  group: GroupDetail;
  chosen: readonly MatchFormatCopy[];
  online: boolean;
}) {
  const t = useTranslations();
  const list = useFormsOfClub(group.clubId, true);
  const save = useSetTeamForms(group.id);
  const { profile } = group;
  // A form's dates are its federation's: all shipped ones are Swedish.
  const today = localDate(new Date(), "Europe/Stockholm");
  const offered = (list.data?.items ?? [])
    .map((i) => i.format)
    .filter((f) => profile && formSuits({ ...profile, sport: group.sport }, f))
    .filter((f) => offeredOn(f, today));
  if (!profile || offered.length === 0) return null;
  const same = (a: MatchFormatCopy, b: MatchFormatCopy) => a.id === b.id && a.key === b.key;
  return (
    <Section title={t("profiles.group.forms")} testID="group-forms">
      <Muted>{t("profiles.group.formsHint")}</Muted>
      <FormError errors={formErrorsOf(save.error)} />
      {offered.map((f, i) => {
        const on = chosen.some((c) => same(c, f));
        const label = matchFormChoiceName(t, f, profile);
        const next = on ? chosen.filter((c) => !same(c, f)) : [...chosen, f];
        return (
          <Row
            key={f.id ?? f.key}
            last={i === offered.length - 1}
            accessibilityLabel={label}
            testID={`group-form-${f.key ?? f.id}`}
            {...(online && !save.isPending
              ? { onPress: () => save.mutate(next.map(referTo)) }
              : {})}
          >
            <Body style={{ fontWeight: on ? "700" : "400" }}>{on ? `✓ ${label}` : label}</Body>
            {chosen[0] && same(chosen[0], f) ? <Muted>{t("matchRules.suggested")}</Muted> : null}
          </Row>
        );
      })}
    </Section>
  );
}
