// SPDX-License-Identifier: AGPL-3.0-only
// Settings → name: my own, and my children's that I act for (the API's rules
// decide). The installer's name for the first account is asked for, not
// shown. Needs a connection.

import { isPlaceholderName, personLabel } from "@laganda/shared";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useChangeName, useMe, useMyWards } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../../components/form.tsx";
import { Body, Button, Loading, Muted, Screen, Section } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";

type Named = NonNullable<ReturnType<typeof useMe>["data"]>["person"];

const FIELDS = ["givenName", "familyName"] as const;
type Field = (typeof FIELDS)[number];
const nameOf = (value: (field: Field) => string): Record<Field, string> =>
  Object.fromEntries(FIELDS.map((field) => [field, value(field)])) as Record<Field, string>;

export default function NameScreen() {
  const t = useTranslations();
  const me = useMe();
  const wards = useMyWards();
  if (!me.data) {
    if (me.isError)
      return (
        <Screen>
          <ErrorView error={me.error} onRetry={() => void me.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return (
    <Screen testID="name-screen">
      <NameSection person={me.data.person} own />
      {(wards.data?.wards ?? [])
        .filter((w) => w.rights.includes("act_on_behalf"))
        .map((w) => (
          <NameSection key={w.person.id} person={w.person} own={false} />
        ))}
    </Screen>
  );
}

function NameSection({ person, own }: { person: Named; own: boolean }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const change = useChangeName();
  const ask = isPlaceholderName(person);
  // The name as it is stored: what the form starts with and compares to.
  const stored = nameOf((field) => person[field]);
  const [typed, setTyped] = useState(ask ? nameOf(() => "") : stored);
  const name = nameOf((field) => typed[field].trim());
  const same = FIELDS.every((field) => name[field] === stored[field]);
  const complete = FIELDS.every((field) => name[field] !== "");
  const testID = own ? "name-own" : `name-${person.id}`;
  return (
    <Section title={ask ? t("profileForm.askTitle") : personLabel(person)}>
      <View style={{ gap: theme.space(3), padding: theme.space(3) }} testID={testID}>
        {FIELDS.map((field) => (
          <TextField
            key={field}
            name={`${testID}-${field}`}
            label={t(`family.${field}`)}
            value={typed[field]}
            onChange={(value) => setTyped({ ...typed, [field]: value })}
          />
        ))}
        <Muted>{t(own ? "profileForm.nameHelp" : "profileForm.wardNameHelp")}</Muted>
        <Button
          label={t("profileForm.saveName")}
          disabled={!online || !complete || same}
          busy={change.isPending}
          onPress={() => change.mutate({ personId: person.id, name })}
          testID={`${testID}-save`}
        />
        {change.isSuccess && same ? <Body>{t("profileForm.nameSaved")}</Body> : null}
        {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
        <FormError errors={formErrorsOf(change.error)} />
      </View>
    </Section>
  );
}
