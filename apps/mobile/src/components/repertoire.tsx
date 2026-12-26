// SPDX-License-Identifier: AGPL-3.0-only
// Works in the app (P3.23 part B): a work with its sheet music, which a tap
// opens, and a concert's programme on the activity's page.
import type { UseMutationResult } from "@tanstack/react-query";
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import { useActivityWorks, useSheetMusic, type Work } from "../api/repertoire.ts";
import { type SheetFile, sheetFiles } from "../cache/sheet-music.ts";
import { useTheme } from "../theme.ts";
import { Text } from "./text.tsx";
import { Body, Button, Muted, Row, Section } from "./ui.tsx";

interface Sheets {
  open: UseMutationResult<void, Error, SheetFile>;
  kept: (file: SheetFile) => boolean;
}

export function useWorkDetails() {
  const t = useTranslations();
  return (work: Work) =>
    [
      [work.composer, work.arranger ? t("repertoire.arrangedBy", { name: work.arranger }) : null]
        .filter(Boolean)
        .join(", "),
      work.minutes ? t("repertoire.minutesShort", { minutes: work.minutes }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
}

export function WorkRow({
  work,
  place,
  note,
  sheets,
  last,
}: {
  work: Work;
  /** Its place in the programme. */
  place?: number;
  note?: string | null;
  sheets: Sheets;
  last: boolean;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const details = useWorkDetails()(work);
  return (
    <Row last={last} testID={`work-${work.id}`}>
      <Body style={{ fontWeight: "600" }}>
        {place === undefined ? work.title : `${place}. ${work.title}`}
      </Body>
      {details ? <Muted>{details}</Muted> : null}
      {note ? <Body>{note}</Body> : null}
      {work.documents.map((d) => {
        const [file] = sheetFiles([d]);
        if (!file) return <Muted key={d.id}>{`${d.name} · ${t("repertoire.notReady")}`}</Muted>;
        const kept = sheets.kept(file);
        return (
          <Pressable
            key={d.id}
            accessibilityRole="button"
            accessibilityLabel={`${t("repertoire.sheetMusic")}: ${d.name}`}
            onPress={() => sheets.open.mutate(file)}
            style={{ minHeight: 44, justifyContent: "center" }}
            testID={`sheet-${d.id}`}
          >
            <Text style={{ color: theme.colors.accent, fontWeight: "600" }}>{d.name}</Text>
            {kept ? <Muted testID={`sheet-kept-${d.id}`}>{t("repertoire.onPhone")}</Muted> : null}
          </Pressable>
        );
      })}
      {sheets.open.isError && work.documents.some((d) => d.id === sheets.open.variables?.id) ? (
        <Muted testID="sheet-failed">{t("repertoire.openFailed")}</Muted>
      ) : null}
    </Row>
  );
}

/** The programme of a concert, with its sheet music fetched to the phone. */
export function ActivityProgramme({
  activityId,
  clubId,
  offered,
  canManage,
}: {
  activityId: string;
  clubId: string | undefined;
  /** The tool is on for one of the activity's groups. */
  offered: boolean;
  canManage: boolean;
}) {
  const t = useTranslations();
  const order = useActivityWorks(activityId, offered);
  const items = order.data?.items ?? [];
  const sheets = useSheetMusic(
    clubId,
    activityId,
    order.data?.items.map((i) => i.work),
    true,
  );
  if (!offered || !order.data || (items.length === 0 && !canManage)) return null;
  const minutes = items.reduce((sum, i) => sum + (i.work.minutes ?? 0), 0);
  return (
    <Section
      title={
        minutes > 0
          ? `${t("repertoire.order")} · ${t("repertoire.minutesShort", { minutes })}`
          : t("repertoire.order")
      }
      testID="activity-programme-works"
    >
      {items.length === 0 ? <Muted>{t("repertoire.noOrder")}</Muted> : null}
      {items.map(({ work, note }, i) => (
        <WorkRow
          key={`${work.id}.${i}`}
          work={work}
          place={i + 1}
          note={note}
          sheets={sheets}
          last={i === items.length - 1}
        />
      ))}
      {canManage ? (
        <View>
          <Button
            kind="secondary"
            label={t("repertoire.edit")}
            onPress={() => router.push(`/activity-works/${activityId}`)}
            testID="edit-programme"
          />
        </View>
      ) : null}
    </Section>
  );
}
