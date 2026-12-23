// SPDX-License-Identifier: AGPL-3.0-only
// The rules at hand (P3.24, ADR 0073 decision 7): the card of the form the
// team plays, from the match, the activity or the group. The cards are part
// of the app, so they are there in a hall without a network. A coach
// chooses the team's forms here too.

import { enumKey, formFacts, ruleTexts } from "@laganda/i18n";
import {
  localDate,
  type MatchFormatCopy,
  ruleCard,
  SHIPPED_MATCH_FORMATS,
  shippedMatchFormat,
} from "@laganda/shared";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useRuleNote, useSetTeamForms, useTeamForms } from "../../../api/match-rules.ts";
import { useGroup } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { TextField } from "../../../components/form.tsx";
import { formatName } from "../../../components/match-logic.ts";
import {
  groupFormats,
  referTo,
  ReplacedNotice,
  useFormTexts,
} from "../../../components/match-parts.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

const SHIPPED = SHIPPED_MATCH_FORMATS.filter((f) => ruleCard(f.key)).map(({ key, format }) => ({
  format: { id: null, key, ...format } satisfies MatchFormatCopy,
}));
const idOf = (f: Pick<MatchFormatCopy, "id" | "key">) => f.id ?? f.key ?? "";

export default function MatchRulesScreen() {
  const groupId = useIdParam("groupId");
  const { format } = useLocalSearchParams<{ format?: string }>();
  if (!groupId) return <NotFound />;
  return <MatchRules groupId={groupId} wanted={typeof format === "string" ? format : null} />;
}

function MatchRules({ groupId, wanted }: { groupId: string; wanted: string | null }) {
  const t = useTranslations();
  const theme = useTheme();
  const group = useGroup(groupId);
  const team = useTeamForms(groupId);
  const save = useSetTeamForms(groupId);
  const [picked, setPicked] = useState<string | null>(wanted);
  const [choosing, setChoosing] = useState(false);
  const items = team.data?.items ?? [];
  const chosen = picked ?? (items[0] ? idOf(items[0].format) : null);
  const mine = items.find((i) => idOf(i.format) === chosen);
  const shipped = chosen ? shippedMatchFormat(chosen) : undefined;
  const form: MatchFormatCopy | null =
    mine?.format ?? (shipped ? { id: null, key: shipped.key, ...shipped.format } : null);
  const other = useRuleNote(group.data?.clubId, form && !mine ? chosen : null);
  const title = <Stack.Screen options={{ title: t("matchRules.title") }} />;
  // A form's dates are its federation's: all shipped ones are Swedish.
  const today = localDate(new Date(), "Europe/Stockholm");

  // Only the team's own list needs the network; a named form does not wait for it.
  if (!form && team.isPending) {
    return (
      <>
        {title}
        <Loading label={t("common.loading")} />
      </>
    );
  }
  const pick = (id: string) => {
    setPicked(id);
    setChoosing(false);
  };
  if (!form || choosing) {
    return (
      <Screen testID="match-rules-choose">
        {title}
        {!form && items.length === 0 ? <Muted>{t("matchRules.noForms")}</Muted> : null}
        {groupFormats(SHIPPED, []).map(({ key, items: forms }) => (
          <Section key={key} title={t(enumKey("matches.series", key))}>
            {forms.map(({ format }, index) => (
              <Row
                key={format.key}
                last={index === forms.length - 1}
                onPress={() => pick(idOf(format))}
                testID={`rules-form-${format.key}`}
              >
                <Body style={{ fontWeight: "600" }}>{formatName(t, format)}</Body>
              </Row>
            ))}
          </Section>
        ))}
        {form ? (
          <LinkButton label={t("matches.cancel")} onPress={() => setChoosing(false)} />
        ) : null}
      </Screen>
    );
  }
  const references = items.map((i) => referTo(i.format));
  const others = items.filter((i) => i !== mine).map((i) => referTo(i.format));
  return (
    <Screen testID="match-rules-screen">
      {title}
      {items.length > 1 || (items.length === 1 && !mine) ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
          {items.map(({ format }) => (
            <Button
              key={idOf(format)}
              kind={idOf(format) === chosen ? "primary" : "secondary"}
              label={formatName(t, format)}
              onPress={() => pick(idOf(format))}
              testID={`rules-team-${idOf(format)}`}
            />
          ))}
        </View>
      ) : null}
      <RuleCardView
        key={chosen}
        form={form}
        note={mine ? mine.note : (other.data?.note ?? null)}
        today={today}
      />
      <LinkButton
        label={t("matchRules.chooseForm")}
        onPress={() => setChoosing(true)}
        testID="rules-choose"
      />
      {team.data?.canManage ? (
        <Section title={t("matchRules.teamForms")} testID="team-forms">
          <Row last>
            <Muted>{t("matchRules.teamFormsHelp")}</Muted>
            {mine ? (
              <>
                {items[0] !== mine ? (
                  <LinkButton
                    label={t("matchRules.firstForm", { form: formatName(t, form) })}
                    onPress={() => save.mutate([referTo(form), ...others])}
                    testID="team-form-first"
                  />
                ) : (
                  <Muted>{t("matchRules.suggested")}</Muted>
                )}
                <LinkButton
                  label={t("matchRules.removeForm", { form: formatName(t, form) })}
                  onPress={() => {
                    // The card stays in view.
                    setPicked(chosen);
                    save.mutate(others);
                  }}
                  testID="team-form-remove"
                />
              </>
            ) : (
              <LinkButton
                label={t("matchRules.addNamed", { form: formatName(t, form) })}
                onPress={() => save.mutate([...references, referTo(form)])}
                testID="team-form-add"
              />
            )}
            {save.isError ? <ErrorView error={save.error} /> : null}
          </Row>
        </Section>
      ) : null}
    </Screen>
  );
}

/** One form's card: the facts, the club's words, the rules, and where they are from. */
function RuleCardView({
  form,
  note,
  today,
}: {
  form: MatchFormatCopy;
  note: string | null;
  today: string;
}) {
  const t = useTranslations();
  const texts = useFormTexts();
  const format = useFormatter();
  const theme = useTheme();
  const [search, setSearch] = useState("");
  const card = ruleCard(form.key);
  const facts = formFacts(texts, form);
  const found = card ? ruleTexts(texts, card, search) : [];
  return (
    <>
      <ReplacedIfNeeded form={form} today={today} />
      <Section title={formatName(t, form)} testID="rule-facts">
        {facts.map((fact, index) => (
          <Row key={fact.key} last={index === facts.length - 1}>
            <View
              accessible
              style={{ flexDirection: "row", flexWrap: "wrap", columnGap: theme.space(3) }}
            >
              <Muted style={{ width: 120 }}>{fact.label}</Muted>
              <View style={{ flex: 1, minWidth: 160 }}>
                {fact.values.map((value) => (
                  <Body key={value}>{value}</Body>
                ))}
              </View>
            </View>
          </Row>
        ))}
      </Section>
      {note ? (
        <Section title={t("matchRules.clubNotes")} testID="rule-note">
          <Row last>
            <Body>{note}</Body>
          </Row>
        </Section>
      ) : null}
      {card ? (
        <>
          <TextField
            label={t("matchRules.search")}
            name="rules-search"
            value={search}
            onChange={setSearch}
          />
          {found.length === 0 ? <Muted>{t("matchRules.noMatches")}</Muted> : null}
          {found.map((section) => (
            <Section key={section.key} title={section.title} testID={`rules-${section.key}`}>
              {section.rules.map((rule, index) => (
                <Row key={rule} last={index === section.rules.length - 1}>
                  <Body>{rule}</Body>
                </Row>
              ))}
            </Section>
          ))}
          <View style={{ gap: theme.space(1) }}>
            <Muted>{t("matchRules.intro")}</Muted>
            <Muted testID="rule-source">
              {t("matchRules.source", {
                source: card.source,
                version: card.version,
                date: format.dateTime(new Date(`${card.checkedOn}T12:00:00Z`), {
                  dateStyle: "long",
                  timeZone: "UTC",
                }),
              })}
            </Muted>
            <LinkButton
              label={t("matchRules.official")}
              onPress={() => void Linking.openURL(card.url)}
            />
          </View>
        </>
      ) : (
        <EmptyState title={t("matchRules.none")} />
      )}
    </>
  );
}

function ReplacedIfNeeded({ form, today }: { form: MatchFormatCopy; today: string }) {
  return form.validUntil && form.validUntil < today ? (
    <ReplacedNotice format={form} formats={SHIPPED} date={today} />
  ) : null;
}
