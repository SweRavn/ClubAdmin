// SPDX-License-Identifier: AGPL-3.0-only
// Changing a concert's programme (P3.23 part B): move a work, take it out,
// add one from the repertoire. Each tap is saved at once; it needs a
// connection. Notes are written on the web.
import { Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useActivity } from "../../../api/queries.ts";
import { useActivityWorks, useGroupWorks, usePutActivityWorks } from "../../../api/repertoire.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../../components/form.tsx";
import { useWorkDetails } from "../../../components/repertoire.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, Button, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function ActivityWorksScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <Programme activityId={activityId} />;
}

function Programme({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const detailsOf = useWorkDetails();
  const activity = useActivity(activityId);
  const order = useActivityWorks(activityId, true);
  const groupId = activity.data?.groups[0]?.id ?? "";
  const works = useGroupWorks(groupId, groupId !== "");
  const save = usePutActivityWorks(activityId);
  const [search, setSearch] = useState("");
  if (order.isError && !order.data)
    return (
      <Screen>
        <ErrorView error={order.error} onRetry={() => void order.refetch()} />
      </Screen>
    );
  if (!order.data || !activity.data) return <Loading label={t("common.loading")} />;
  if (!activity.data.canManage) return <NotFound />;
  const rows = order.data.items.map((i) => ({ workId: i.work.id, note: i.note }));
  const busy = !online || save.isPending;
  /** The order with the row at `from` at another place, or taken out. */
  const change = (from: number, to: number | null) => {
    const next = [...rows];
    const [row] = next.splice(from, 1);
    if (row && to !== null) next.splice(to, 0, row);
    save.mutate(next);
  };
  const wanted = search.trim().toLowerCase();
  const found = (works.data?.items ?? []).filter((w) =>
    [w.title, w.composer, w.arranger].some((x) => x?.toLowerCase().includes(wanted)),
  );
  return (
    <Screen testID="activity-works-screen">
      <Stack.Screen options={{ title: t("repertoire.order") }} />
      {online ? null : <Muted testID="needs-connection">{t("repertoire.needsNetwork")}</Muted>}
      <FormError errors={formErrorsOf(save.error)} />
      <Section title={activity.data.title}>
        {order.data.items.length === 0 ? <Muted>{t("repertoire.noOrder")}</Muted> : null}
        {order.data.items.map(({ work, note }, i, all) => (
          <Row key={`${work.id}.${i}`} last={i === all.length - 1} testID={`programme-row-${i}`}>
            <Body style={{ fontWeight: "600" }}>{`${i + 1}. ${work.title}`}</Body>
            {note ? <Muted>{note}</Muted> : null}
            <View style={{ flexDirection: "row", gap: 8 }}>
              {i > 0 ? (
                <Button
                  kind="secondary"
                  label="↑"
                  accessibilityLabel={t("repertoire.up", { title: work.title })}
                  disabled={busy}
                  onPress={() => change(i, i - 1)}
                  testID={`programme-up-${i}`}
                />
              ) : null}
              {i < all.length - 1 ? (
                <Button
                  kind="secondary"
                  label="↓"
                  accessibilityLabel={t("repertoire.down", { title: work.title })}
                  disabled={busy}
                  onPress={() => change(i, i + 1)}
                  testID={`programme-down-${i}`}
                />
              ) : null}
              <Button
                kind="secondary"
                label="×"
                accessibilityLabel={t("repertoire.remove", { title: work.title })}
                disabled={busy}
                onPress={() => change(i, null)}
                testID={`programme-remove-${i}`}
              />
            </View>
          </Row>
        ))}
      </Section>
      <Section title={t("repertoire.addToOrder")}>
        <TextField
          label={t("repertoire.search")}
          name="search"
          value={search}
          onChange={setSearch}
        />
        {found.map((work, i) => (
          <Row
            key={work.id}
            last={i === found.length - 1}
            accessibilityLabel={`${t("repertoire.add")}: ${work.title}`}
            testID={`programme-add-${work.id}`}
            {...(busy
              ? {}
              : { onPress: () => save.mutate([...rows, { workId: work.id, note: null }]) })}
          >
            <Body>{work.title}</Body>
            <Muted>{detailsOf(work)}</Muted>
          </Row>
        ))}
        {works.data?.items.length === 0 ? <Muted>{t("repertoire.none")}</Muted> : null}
      </Section>
    </Screen>
  );
}
