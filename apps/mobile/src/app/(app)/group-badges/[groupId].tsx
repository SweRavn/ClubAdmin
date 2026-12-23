// SPDX-License-Identifier: AGPL-3.0-only
// Giving badges (P3.23 part C, ADR 0073): choose one, tap those who get it
// (or a whole patrol) and give it to them at once. Those who have it are
// marked, and a mistake is taken back here. The club's list is on the web.
import { personLabel } from "@laganda/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import {
  type GroupBadges,
  useGiveBadge,
  useGroupBadges,
  useTakeBackBadge,
} from "../../../api/badges.ts";
import { useGroupParts } from "../../../api/profiles.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  Choice,
  DateTimeField,
  FormError,
  formErrorsOf,
  SwitchField,
  useOnline,
} from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Button, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

/** The phone's own day, as the leader sees it. */
const today = () => {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

export default function GroupBadgesScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <Badges groupId={groupId} />;
}

function Badges({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const view = useGroupBadges(groupId);
  const division = useGroupParts(groupId);
  const give = useGiveBadge(groupId);
  const takeBack = useTakeBackBadge(groupId);
  const [badgeId, setBadgeId] = useState("");
  const [awardedOn, setAwardedOn] = useState(today);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  if (!view.data) {
    if (view.isError)
      return (
        <Screen>
          <ErrorView error={view.error} onRetry={() => void view.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const { badges, people, offered, hidden } = view.data;
  const badge = badges.find((b) => b.id === badgeId);
  const canGive = offered && badge !== undefined && !badge.archived;
  const awardOf = (p: GroupBadges["people"][number]) => p.awards.find((a) => a.badgeId === badgeId);
  const parts = division.data?.parts ?? [];
  const inPart = new Map(parts.flatMap((p) => p.members.map((m) => [m.person.id, p.id] as const)));
  const sections = [
    ...parts.map((p) => ({
      id: p.id,
      name: p.name,
      people: people.filter((x) => inPart.get(x.person.id) === p.id),
    })),
    {
      id: "others",
      name: parts.length > 0 ? t("profiles.parts.others") : t("badges.who"),
      people: people.filter((x) => !inPart.has(x.person.id)),
    },
  ].filter((s) => s.people.length > 0);
  const choose = (ids: readonly string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setChosen(next);
  };
  const chosenNow = people.filter((p) => chosen.has(p.person.id) && !awardOf(p));
  const busy = !online || give.isPending || takeBack.isPending;
  return (
    <Screen
      refreshing={view.isRefetching}
      onRefresh={() => void view.refetch()}
      testID="group-badges-screen"
    >
      <Stack.Screen options={{ title: t("badges.title") }} />
      <DataAge updatedAt={view.dataUpdatedAt} />
      {online ? null : <Muted testID="needs-connection">{t("badges.needsNetwork")}</Muted>}
      {offered ? null : <Muted>{t("badges.off")}</Muted>}
      <FormError errors={formErrorsOf(give.error ?? takeBack.error)} />
      {badges.length === 0 ? <Muted>{t("badges.noneInClub")}</Muted> : null}
      {badges.length > 0 ? (
        <Choice
          label={t("badges.which")}
          name="badge"
          value={badgeId}
          options={badges.map((b) => ({
            value: b.id,
            label: b.archived ? `${b.name} · ${t("badges.archived")}` : b.name,
          }))}
          onChange={(id) => {
            setBadgeId(id);
            setChosen(new Set());
          }}
          hint={badge?.description ?? undefined}
        />
      ) : null}
      {badge ? (
        <>
          {canGive ? (
            <DateTimeField
              label={t("badges.when")}
              mode="date"
              name="awardedOn"
              value={awardedOn}
              onChange={setAwardedOn}
            />
          ) : null}
          {sections.map((section) => {
            const without = section.people.filter((p) => !awardOf(p)).map((p) => p.person.id);
            return (
              <Section key={section.id} title={section.name}>
                {canGive && without.length > 1 && section.id !== "others" ? (
                  <SwitchField
                    label={t("badges.everyoneIn", { name: section.name })}
                    name={`everyone-${section.name}`}
                    value={without.every((id) => chosen.has(id))}
                    onChange={(on) => choose(without, on)}
                  />
                ) : null}
                {section.people.map((p, i, all) => {
                  const award = awardOf(p);
                  const label = personLabel(p.person);
                  return (
                    <Row key={p.person.id} last={i === all.length - 1}>
                      <PersonName avatar="xs" person={p.person} />
                      {award ? (
                        <>
                          <Muted>{t("badges.has")}</Muted>
                          <Button
                            kind="secondary"
                            label={t("badges.takeBack")}
                            accessibilityLabel={t("badges.takeBackFrom", {
                              badge: badge.name,
                              name: label,
                            })}
                            disabled={busy}
                            onPress={() => takeBack.mutate(award.id)}
                          />
                        </>
                      ) : canGive ? (
                        <SwitchField
                          label={t("badges.give")}
                          name={`give-${p.person.id}`}
                          value={chosen.has(p.person.id)}
                          onChange={(on) => choose([p.person.id], on)}
                        />
                      ) : null}
                    </Row>
                  );
                })}
              </Section>
            );
          })}
          {hidden > 0 ? <Muted>{t("badges.hidden", { count: hidden })}</Muted> : null}
          {canGive ? (
            <Button
              label={t("badges.giveTo", { count: chosenNow.length })}
              disabled={busy || chosenNow.length === 0}
              busy={give.isPending}
              onPress={() =>
                give.mutate(
                  { badgeId, awardedOn, personIds: chosenNow.map((p) => p.person.id) },
                  { onSuccess: () => setChosen(new Set()) },
                )
              }
              testID="give-badge"
            />
          ) : null}
        </>
      ) : null}
      <Muted>{t("badges.manageOnWeb")}</Muted>
    </Screen>
  );
}
