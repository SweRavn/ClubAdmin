// SPDX-License-Identifier: AGPL-3.0-only
// A training plan in the app (P3.13 part B): as a few lines on the
// activity's page, and whole with large text for the hall, each part opened
// with a tap. Pictures come from the phone; a film is a link that opens
// elsewhere, and nothing of it is fetched before the tap.
import { enumKey, profileName } from "@laganda/i18n";
import {
  trainingLicenceKey,
  trainingPicturesBeside,
  trainingVersionMinutes,
  videoHost,
} from "@laganda/shared";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import type { Schemas } from "../api/queries.ts";
import {
  type ActivityTrainingPlans,
  type TrainingPicture,
  useTrainingPlans,
} from "../api/training.ts";
import { useTheme } from "../theme.ts";
import { Markdown } from "./markdown.tsx";
import { Text } from "./text.tsx";
import { Body, Button, Heading, Muted, Row, Section } from "./ui.tsx";

type Version = Schemas["TrainingVersion"];
type Content = Version["content"];
type Activity = Pick<Schemas["ActivityDetail"], "id" | "startsAt" | "endsAt" | "allDay" | "tools">;
/** Where a picture is on the phone. */
type Kept = (id: string) => string | null;

export const plansOffered = (activity: Pick<Activity, "tools">): boolean =>
  (activity.tools ?? []).includes("training_plans");

/** "80 av 90 minuter planerade", and whose plan it is when that is not obvious. */
export function usePlanTexts() {
  const t = useTranslations();
  return {
    length(plans: ActivityTrainingPlans, activity: Activity): string | null {
      const minutes = plans.items.reduce((sum, i) => sum + trainingVersionMinutes(i.version), 0);
      if (minutes === 0) return null;
      if (activity.allDay) return t("training.planned", { minutes });
      const length = Math.round(
        (Date.parse(activity.endsAt) - Date.parse(activity.startsAt)) / 60_000,
      );
      return t("training.plannedOf", { minutes, length });
    },
    source(plans: ActivityTrainingPlans): string | null {
      if (plans.source === "series") return t("training.plan.fromSeries");
      if (plans.source !== "activity" || !plans.seriesHasPlan) return null;
      return t(
        plans.items.length > 0 || plans.gone ? "training.plan.own" : "training.plan.noneThisTime",
      );
    },
  };
}

type Facts = Pick<
  Content,
  "profileKey" | "ageFrom" | "ageTo" | "playersFrom" | "playersTo" | "minutes"
> & { tags: readonly string[] };

/** "Volleyboll · 8–10 år · 3–18 deltagare · 15 min · Teknik" */
export function useTrainingFacts() {
  const t = useTranslations();
  const range = (unit: "years" | "people", from: number | null, to: number | null) => {
    if (from !== null && to !== null) return t(`training.${unit}.range`, { from, to });
    if (from !== null) return t(`training.${unit}.from`, { from });
    return to !== null ? t(`training.${unit}.to`, { to }) : null;
  };
  return (item: Facts): string =>
    [
      item.profileKey ? profileName(t, { key: item.profileKey, name: item.profileKey }) : null,
      range("years", item.ageFrom, item.ageTo),
      range("people", item.playersFrom, item.playersTo),
      item.minutes ? t("training.minutesShort", { minutes: item.minutes }) : null,
      ...item.tags.map((tag) => t(enumKey("training.tags", tag))),
    ]
      .filter(Boolean)
      .join(" · ");
}

/** What other clubs shared and have taken back since it was chosen (P3.13 part C). */
export function PlanGone({ count = 0 }: { count?: number | undefined }) {
  const t = useTranslations();
  return count > 0 ? <Body>{t("training.plan.gone", { count })}</Body> : null;
}

/** The plan on the activity's page, for its leaders. */
export function ActivityPlan({ activity }: { activity: Activity }) {
  const t = useTranslations();
  const texts = usePlanTexts();
  const plans = useTrainingPlans(activity.id);
  const offered = plansOffered(activity);
  // What was chosen before the tool was turned off can still be read.
  if (!plans.data || (plans.data.items.length === 0 && !plans.data.gone && !offered)) return null;
  const { items, gone = 0 } = plans.data;
  const source = texts.source(plans.data);
  return (
    <Section title={t("training.plan.title")} testID="activity-training-plan">
      {items.length === 0 && !source && gone === 0 ? (
        <Muted>{t("training.plan.none")}</Muted>
      ) : null}
      {items.map(({ version, note }, i) => (
        <Row key={`${version.id}.${i}`} last={i === items.length - 1}>
          <Body style={{ fontWeight: "600" }}>{version.content.title}</Body>
          {note ? <Body>{note}</Body> : null}
        </Row>
      ))}
      <PlanGone count={gone} />
      {[items.length > 0 ? texts.length(plans.data, activity) : null, source].map((text) =>
        text ? <Muted key={text}>{text}</Muted> : null,
      )}
      <Button
        kind="secondary"
        label={t(items.length > 0 ? "training.plan.open" : "training.plan.choose")}
        onPress={() =>
          router.push(
            items.length > 0
              ? `/training-plan/${activity.id}`
              : `/training-plan-edit/${activity.id}`,
          )
        }
        testID="open-training-plan"
      />
    </Section>
  );
}

// --- Reading ------------------------------------------------------------------

function useLargeText() {
  const theme = useTheme();
  return theme.type.body + 3;
}

function PlanPicture({ picture, kept }: { picture: TrainingPicture; kept: Kept }) {
  const t = useTranslations();
  const theme = useTheme();
  const uri = kept(picture.id);
  if (!picture.images && !uri)
    return (
      <Muted testID={`picture-waiting-${picture.id}`}>
        {t(picture.status === "failed" ? "training.pictureFailed" : "training.pictureProcessing")}
      </Muted>
    );
  const ratio = picture.width && picture.height ? picture.width / picture.height : 4 / 3;
  // The same room before and after it is here, so that the text does not move.
  return (
    <View
      style={{
        width: "100%",
        aspectRatio: ratio,
        borderRadius: 8,
        overflow: "hidden",
        backgroundColor: theme.colors.surface,
        justifyContent: "center",
      }}
    >
      {uri ? (
        <Image
          source={{ uri }}
          contentFit="contain"
          // Already a file on the phone: not stored once more.
          cachePolicy="memory"
          accessibilityLabel={picture.alt ?? t("training.altMissing")}
          style={{ width: "100%", height: "100%" }}
          testID={`training-picture-${picture.id}`}
        />
      ) : (
        <Muted style={{ textAlign: "center" }} testID={`picture-missing-${picture.id}`}>
          {t("training.plan.offlinePicture")}
        </Muted>
      )}
    </View>
  );
}

/** What it builds on; of what another club `shared`, also whose it is. */
function Credits({ credits, shared }: { credits: Version["credits"]; shared: boolean }) {
  const t = useTranslations();
  if (credits.length === 0) return null;
  return (
    <View>
      <Muted>{t(shared ? "training.source" : "training.credits")}</Muted>
      {credits.map((c) => {
        const licence = t(enumKey("training.licenceShort", trainingLicenceKey(c.licence)));
        const line = t("training.creditLine", { title: c.title, credit: c.credit, licence });
        return (
          <Muted key={c.sharedVersionId}>
            {c.changed ? `${line}, ${t("training.creditChanged")}` : line}
          </Muted>
        );
      })}
    </View>
  );
}

function ExerciseBody({
  content,
  pictures,
  kept,
}: {
  content: Content;
  pictures: readonly TrainingPicture[];
  kept: Kept;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const size = useLargeText();
  const texts = (["instructions", "variations", "coachingPoints"] as const).filter(
    (name) => content[name],
  );
  // A picture in a text stands where the text has it (ADR 0088).
  const inText = (id: string, alt: string) => {
    const picture = pictures.find((p) => p.id === id);
    return picture ? (
      <PlanPicture picture={{ ...picture, alt: alt || picture.alt }} kept={kept} />
    ) : null;
  };
  return (
    <View style={{ gap: theme.space(3) }}>
      {content.purpose ? <Markdown source={content.purpose} size={size} picture={inText} /> : null}
      {trainingPicturesBeside(content, pictures).map((p) => (
        <PlanPicture key={p.id} picture={p} kept={kept} />
      ))}
      {texts.map((name) => (
        <View key={name} style={{ gap: theme.space(1) }}>
          <Body style={{ fontWeight: "700", fontSize: size }}>{t(`training.fields.${name}`)}</Body>
          <Markdown source={content[name]!} size={size} picture={inText} />
        </View>
      ))}
      {(["equipment", "area"] as const).map((name) =>
        content[name] ? (
          <View key={name}>
            <Muted>{t(`training.fields.${name}`)}</Muted>
            <Body style={{ fontSize: size }}>{content[name]}</Body>
          </View>
        ) : null,
      )}
      {content.videos.map((video, i) => (
        <Pressable
          key={i}
          accessibilityRole="link"
          onPress={() => void Linking.openURL(video.url)}
          style={{ minHeight: theme.touch, justifyContent: "center" }}
          testID="training-video"
        >
          <Text style={{ color: theme.colors.accent, fontWeight: "600", fontSize: size }}>
            {t("training.video", { host: videoHost(video.url) })}
          </Text>
          {video.caption ? <Muted>{video.caption}</Muted> : null}
        </Pressable>
      ))}
    </View>
  );
}

/** One part of a session: its name, its time and the note; a tap shows the exercise. */
function Block({
  block,
  place,
  last,
  kept,
}: {
  block: Version["blocks"][number];
  place: number;
  last: boolean;
  kept: Kept;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const size = useLargeText();
  const [open, setOpen] = useState(false);
  const { exercise } = block;
  const title =
    exercise?.content.title ?? t(block.goneVersionId ? "training.gonePart" : "training.freeBlock");
  const minutes = t("training.minutesShort", { minutes: block.minutes });
  const head = (
    <View style={{ flexDirection: "row", gap: theme.space(2), alignItems: "center" }}>
      <Body style={{ fontWeight: "600", fontSize: size, flex: 1 }}>{`${place}. ${title}`}</Body>
      <Muted style={{ fontSize: theme.type.body }}>{minutes}</Muted>
      {exercise ? <Muted style={{ fontSize: size }}>{open ? "▾" : "▸"}</Muted> : null}
    </View>
  );
  return (
    <View
      style={{
        gap: theme.space(2),
        paddingVertical: theme.space(2),
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: theme.colors.border,
      }}
      testID={`training-block-${place}`}
    >
      {exercise ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${place}. ${title}, ${minutes}`}
          accessibilityHint={t("training.plan.showExercise", { title })}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={{ minHeight: theme.touch, justifyContent: "center" }}
          testID={`training-block-open-${place}`}
        >
          {head}
        </Pressable>
      ) : (
        head
      )}
      {block.text ? <Body style={{ fontSize: size }}>{block.text}</Body> : null}
      {exercise && open ? (
        <>
          <ExerciseBody content={exercise.content} pictures={exercise.pictures} kept={kept} />
          <Credits credits={exercise.credits} shared={Boolean(exercise.shared)} />
        </>
      ) : null}
    </View>
  );
}

/** One item of the plan, whole. */
export function PlanItem({
  item,
  kept,
}: {
  item: ActivityTrainingPlans["items"][number];
  kept: Kept;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const size = useLargeText();
  const facts = useTrainingFacts()(item.version.content);
  const { version, note } = item;
  return (
    <View style={{ gap: theme.space(3) }} testID={`plan-item-${version.id}`}>
      <View style={{ gap: theme.space(1) }}>
        <Heading level={2}>{version.content.title}</Heading>
        {facts ? <Muted>{facts}</Muted> : null}
      </View>
      {note ? (
        <View
          style={{
            backgroundColor: theme.colors.accentSoft,
            borderRadius: 8,
            padding: theme.space(3),
          }}
        >
          <Body style={{ fontSize: size }}>{note}</Body>
        </View>
      ) : null}
      <ExerciseBody content={version.content} pictures={version.pictures} kept={kept} />
      {version.kind === "session" ? (
        <View>
          {version.blocks.length === 0 ? <Muted>{t("training.noBlocks")}</Muted> : null}
          {version.blocks.map((block, i) => (
            <Block
              key={i}
              block={block}
              place={i + 1}
              last={i === version.blocks.length - 1}
              kept={kept}
            />
          ))}
        </View>
      ) : null}
      <Credits credits={version.credits} shared={Boolean(version.shared)} />
    </View>
  );
}
