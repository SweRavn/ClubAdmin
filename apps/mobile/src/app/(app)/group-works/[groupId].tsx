// SPDX-License-Identifier: AGPL-3.0-only
// A group's repertoire (P3.23 part B): its works and those of the groups
// above it, searched by title or composer, with their sheet music. Works are
// added and changed on the web.
import { Stack } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useGroup } from "../../../api/queries.ts";
import { useGroupWorks, useSheetMusic } from "../../../api/repertoire.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { TextField } from "../../../components/form.tsx";
import { WorkRow } from "../../../components/repertoire.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Loading, Muted, Screen, Section } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

/** A search field when there are more works than fit on a screen. */
const SEARCH_FROM = 10;

export default function GroupWorksScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <Works groupId={groupId} />;
}

function Works({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId);
  const works = useGroupWorks(groupId);
  const [search, setSearch] = useState("");
  const sheets = useSheetMusic(group.data?.clubId, groupId, works.data?.items, false);
  if (works.isError && !works.data)
    return (
      <Screen>
        <ErrorView error={works.error} onRetry={() => void works.refetch()} />
      </Screen>
    );
  if (!works.data) return <Loading label={t("common.loading")} />;
  const all = works.data.items;
  const wanted = search.trim().toLowerCase();
  const found = all.filter((w) =>
    [w.title, w.composer, w.arranger].some((x) => x?.toLowerCase().includes(wanted)),
  );
  return (
    <Screen
      refreshing={works.isRefetching}
      onRefresh={() => void works.refetch()}
      testID="group-works-screen"
    >
      <Stack.Screen options={{ title: t("profiles.toolNames.repertoire") }} />
      <DataAge updatedAt={works.dataUpdatedAt} />
      {works.data.canManage ? <Muted>{t("repertoire.onWeb")}</Muted> : null}
      {all.length === 0 ? <Muted>{t("repertoire.none")}</Muted> : null}
      {all.length >= SEARCH_FROM ? (
        <TextField
          label={t("repertoire.search")}
          name="search"
          value={search}
          onChange={setSearch}
        />
      ) : null}
      {found.length > 0 ? (
        <Section title={group.data?.name ?? t("profiles.toolNames.repertoire")}>
          {found.map((work, i) => (
            <WorkRow key={work.id} work={work} sheets={sheets} last={i === found.length - 1} />
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}
