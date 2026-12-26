// SPDX-License-Identifier: AGPL-3.0-only
// Settings → "Storlekar" (P2.11, ADR 0058): my and my children's clothing
// sizes for the club's kit orders. Saving confirms them; when the club asks
// (twice a year until 20), "Ja, stämmer" confirms them in one tap. Shown to
// the team's leaders and the club's kit manager only. Needs a connection.

import { CLOTHING_GARMENTS, GARMENT_SIZES, personLabel, SHOE_SIZES } from "@laganda/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { type MySizes, useMySizes, useSaveSizes } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  SaveButton,
  useOnline,
} from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { Body, Button, Loading, Muted, Screen, Section } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";

type Item = MySizes["items"][number];
type Garment = (typeof CLOTHING_GARMENTS)[number];

export default function SizesScreen() {
  const t = useTranslations();
  const sizes = useMySizes();
  if (!sizes.data) {
    if (sizes.isError)
      return (
        <Screen>
          <ErrorView error={sizes.error} onRetry={() => void sizes.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return (
    <Screen
      testID="sizes-screen"
      refreshing={sizes.isRefetching}
      onRefresh={() => void sizes.refetch()}
    >
      <Stack.Screen options={{ title: t("sizes.title") }} />
      <Muted>{t("sizes.intro")}</Muted>
      {sizes.data.items.map((item) => (
        <PersonSizes key={item.person.id} item={item} />
      ))}
    </Screen>
  );
}

function PersonSizes({ item }: { item: Item }) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const save = useSaveSizes();
  // What was just saved counts at once, before the list has been read again.
  const saved = save.isSuccess && "sizes" in save.variables ? save.variables.sizes : item.sizes;
  const [values, setValues] = useState<Record<Garment, string>>({
    top: item.sizes.top ?? "",
    bottom: item.sizes.bottom ?? "",
    shoe: item.sizes.shoe ?? "",
  });
  const options = (garment: Garment) => [
    { value: "", label: t("sizes.none") },
    ...(garment === "shoe" ? SHOE_SIZES : GARMENT_SIZES).map((s) => ({ value: s, label: s })),
  ];
  return (
    <Section title={personLabel(item.person)}>
      <View style={{ gap: theme.space(3), padding: theme.space(3) }} testID="sizes-person">
        <PersonName person={item.person} />
        {item.dueForCheck ? (
          <View style={{ gap: theme.space(2) }} testID="sizes-due">
            <Body>{t("sizes.dueQuestion")}</Body>
            <Button
              label={t("sizes.confirm")}
              disabled={!online}
              busy={save.isPending}
              onPress={() => save.mutate({ personId: item.person.id, confirm: true })}
              testID="sizes-confirm"
            />
          </View>
        ) : null}
        {CLOTHING_GARMENTS.map((garment) => (
          <Choice
            key={garment}
            name={`sizes-${garment}`}
            label={t(`sizes.garments.${garment}`)}
            options={options(garment)}
            value={values[garment]}
            onChange={(v) => setValues({ ...values, [garment]: v })}
          />
        ))}
        <SaveButton
          label={t("sizes.save")}
          changed={CLOTHING_GARMENTS.some((g) => values[g] !== (saved[g] ?? ""))}
          saved={save.isSuccess && !("confirm" in save.variables)}
          disabled={!online}
          busy={save.isPending}
          onPress={() =>
            save.mutate({
              personId: item.person.id,
              sizes: {
                top: values.top || null,
                bottom: values.bottom || null,
                shoe: values.shoe || null,
              },
            })
          }
          testID="sizes-save"
        />
        <Muted testID="sizes-confirmed-at">
          {item.sizes.confirmedAt
            ? t("sizes.lastConfirmed", {
                date: format.dateTime(new Date(item.sizes.confirmedAt), { dateStyle: "medium" }),
              })
            : t("sizes.never")}
        </Muted>
        {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
        <FormError errors={formErrorsOf(save.error)} />
      </View>
    </Section>
  );
}
