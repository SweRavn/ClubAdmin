// SPDX-License-Identifier: AGPL-3.0-only
// Settings → "Kost och allergier" (P3.4, ADR 0062): my and my children's
// dietary choices and allergies, each allergy optionally severe, and a
// short note. Saving needs the consent switched on (the person from the
// consent age, a guardian for a younger child); "Ta bort uppgifterna"
// withdraws it and deletes them. Shown to the team's leaders and to the
// organisers of an event that serves food. Needs a connection.

import {
  DIETARY_ALLERGIES,
  DIETARY_NOTE_MAX,
  DIETARY_PREFERENCES,
  isDietaryAllergy,
  isDietaryChoice,
  personLabel,
} from "@laganda/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useMyDietary, useSaveDietary } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  FormError,
  formErrorsOf,
  SaveButton,
  SwitchField,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { Body, Button, Loading, Muted, Screen, Section } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";

type Item = NonNullable<ReturnType<typeof useMyDietary>["data"]>["items"][number];

export default function DietaryScreen() {
  const t = useTranslations();
  const mine = useMyDietary();
  // Whose needs were saved last: kept here, as a save makes their form anew.
  const [savedFor, setSavedFor] = useState<string | null>(null);
  if (!mine.data) {
    if (mine.isError)
      return (
        <Screen>
          <ErrorView error={mine.error} onRetry={() => void mine.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return (
    <Screen
      testID="dietary-screen"
      refreshing={mine.isRefetching}
      onRefresh={() => void mine.refetch()}
    >
      <Stack.Screen options={{ title: t("dietary.title") }} />
      <Muted>{t("dietary.intro")}</Muted>
      {mine.data.items.map((item) => (
        <PersonDietary
          // A saved change resets the form to what the server has.
          key={`${item.person.id}:${item.needs?.updatedAt ?? "none"}`}
          item={item}
          saved={savedFor === item.person.id}
          onSaved={setSavedFor}
        />
      ))}
    </Screen>
  );
}

/** A choice's name; a value from a newer catalogue is "Other". */
function useChoiceName() {
  const t = useTranslations();
  return (choice: string) =>
    isDietaryChoice(choice) ? t(`dietary.choices.${choice}`) : t("dietary.choices.other");
}

function PersonDietary({
  item,
  saved,
  onSaved,
}: {
  item: Item;
  saved: boolean;
  onSaved: (personId: string | null) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const save = useSaveDietary();
  const name = useChoiceName();
  const [choices, setChoices] = useState<string[]>(item.needs?.choices ?? []);
  const [severe, setSevere] = useState<string[]>(item.needs?.severe ?? []);
  const [note, setNote] = useState(item.needs?.note ?? "");
  const [consent, setConsent] = useState(false);
  const toggle = (list: string[], value: string, on: boolean) =>
    on ? [...list.filter((v) => v !== value), value] : list.filter((v) => v !== value);
  const summary = (item.needs?.choices ?? [])
    .map((c) =>
      item.needs?.severe.includes(c) ? t("dietary.severeChoice", { choice: name(c) }) : name(c),
    )
    .join(", ");
  return (
    <Section title={personLabel(item.person)}>
      <View
        style={{ gap: theme.space(3), padding: theme.space(3) }}
        testID={`dietary-person-${item.person.id}`}
      >
        <PersonName person={item.person} />
        {item.needs ? (
          <View testID="dietary-current">
            <Body>{summary || t("dietary.noChoices")}</Body>
            {item.needs.note ? <Muted>{item.needs.note}</Muted> : null}
            <Muted>
              {t("dietary.consentedAt", {
                date: format.dateTime(new Date(item.needs.consentedAt), { dateStyle: "medium" }),
              })}
            </Muted>
          </View>
        ) : (
          <Muted testID="dietary-none">{t("dietary.none")}</Muted>
        )}
        {item.canEdit ? (
          <>
            <Body style={{ fontWeight: "600" }}>{t("dietary.preferences")}</Body>
            {DIETARY_PREFERENCES.map((c) => (
              <SwitchField
                key={c}
                name={`dietary-${c}`}
                label={name(c)}
                value={choices.includes(c)}
                onChange={(on) => setChoices(toggle(choices, c, on))}
              />
            ))}
            <Body style={{ fontWeight: "600" }}>{t("dietary.allergies")}</Body>
            <Muted>{t("dietary.severeHint")}</Muted>
            {DIETARY_ALLERGIES.map((c) => (
              <View key={c}>
                <SwitchField
                  name={`dietary-${c}`}
                  label={name(c)}
                  value={choices.includes(c)}
                  onChange={(on) => {
                    setChoices(toggle(choices, c, on));
                    if (!on) setSevere(toggle(severe, c, false));
                  }}
                />
                {choices.includes(c) ? (
                  <View style={{ paddingLeft: theme.space(6) }}>
                    <SwitchField
                      name={`dietary-severe-${c}`}
                      label={t("dietary.severe")}
                      value={severe.includes(c)}
                      onChange={(on) => setSevere(toggle(severe, c, on))}
                    />
                  </View>
                ) : null}
              </View>
            ))}
            <TextField
              name="dietary-note"
              label={t("dietary.note")}
              hint={t("dietary.noteHint")}
              value={note}
              onChange={setNote}
              multiline
              maxLength={DIETARY_NOTE_MAX}
            />
            <SwitchField
              name="dietary-consent"
              label={t("dietary.consent")}
              value={consent}
              onChange={setConsent}
            />
            <SaveButton
              label={t("dietary.save")}
              changed={consent}
              saved={saved}
              disabled={!online || !consent}
              busy={save.isPending}
              onPress={() =>
                save.mutate(
                  {
                    personId: item.person.id,
                    needs: {
                      choices: choices.filter(isDietaryChoice),
                      severe: severe.filter((c) => choices.includes(c)).filter(isDietaryAllergy),
                      note: note.trim() === "" ? null : note.trim(),
                      consent,
                    },
                  },
                  { onSuccess: () => onSaved(item.person.id) },
                )
              }
              testID="dietary-save"
            />
          </>
        ) : (
          <Muted>{t("dietary.cannotEdit")}</Muted>
        )}
        {item.needs && item.canWithdraw ? (
          <Button
            label={t("dietary.withdraw")}
            kind="danger"
            disabled={!online}
            busy={save.isPending}
            onPress={() =>
              save.mutate(
                { personId: item.person.id, withdraw: true },
                { onSuccess: () => onSaved(null) },
              )
            }
            testID="dietary-withdraw"
          />
        ) : null}
        {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
        <FormError errors={formErrorsOf(save.error)} />
      </View>
    </Section>
  );
}
