// SPDX-License-Identifier: AGPL-3.0-only
// A team's dietary choices and allergies (P3.4, ADR 0062) for its leaders,
// read-only in the app (the export is on the web): the counts first, then
// who by name; cached for the cup without coverage.

import { isDietaryChoice, personLabel } from "@clubadmin/shared";
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useGroup, useGroupDietary } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, EmptyState, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function GroupDietaryScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupDietary groupId={groupId} />;
}

function GroupDietary({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId);
  const list = useGroupDietary(groupId, true);
  if (!list.data) {
    if (list.isError)
      return (
        <Screen>
          <ErrorView error={list.error} onRetry={() => void list.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const name = (choice: string) =>
    isDietaryChoice(choice) ? t(`dietary.choices.${choice}`) : t("dietary.choices.other");
  const items = [...list.data.items].sort((a, b) =>
    personLabel(a.person).localeCompare(personLabel(b.person)),
  );
  const { counts } = list.data;
  return (
    <Screen
      testID="group-dietary-screen"
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
    >
      <Stack.Screen options={{ title: t("dietary.groupTitle") }} />
      {group.data ? <Muted>{group.data.name}</Muted> : null}
      <Muted testID="dietary-summary">
        {t("dietary.summary", {
          withNeeds: list.data.withNeeds,
          participants: list.data.participants,
        })}
      </Muted>
      {counts.length === 0 ? (
        <EmptyState title={t("dietary.noneRecorded")} />
      ) : (
        <>
          <Section title={t("dietary.counts")}>
            {counts.map((c, index) => (
              <Row
                key={c.choice}
                last={index === counts.length - 1}
                testID={`dietary-count-${c.choice}`}
              >
                <Body>{`${c.count} ${name(c.choice)}`}</Body>
                {c.severe > 0 ? (
                  <Muted>{t("dietary.severeCount", { count: c.severe })}</Muted>
                ) : null}
              </Row>
            ))}
          </Section>
          {items.length > 0 ? (
            <Section title={t("dietary.people")}>
              {items.map((i, index) => (
                <Row key={i.person.id} last={index === items.length - 1}>
                  <PersonName person={i.person} />
                  <Muted>
                    {i.needs.choices
                      .map((c) =>
                        i.needs.severe.includes(c)
                          ? t("dietary.severeChoice", { choice: name(c) })
                          : name(c),
                      )
                      .join(", ")}
                  </Muted>
                  {i.needs.note ? <Muted>{i.needs.note}</Muted> : null}
                </Row>
              ))}
            </Section>
          ) : null}
        </>
      )}
      {list.data.hiddenCount > 0 ? (
        <Muted>{t("dietary.hidden", { count: list.data.hiddenCount })}</Muted>
      ) : null}
    </Screen>
  );
}
