// SPDX-License-Identifier: AGPL-3.0-only
// Picks a club member by part of the name or the member number (P3.2):
// the register's search, at most ten matches, people as the presenter shows
// them.
import { personLabel } from "@laganda/shared";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useMemberSearch } from "../api/admin.ts";
import { useTheme } from "../theme.ts";
import { PersonName } from "./person-name.tsx";
import { TextInput } from "./text.tsx";
import { Muted, Row } from "./ui.tsx";

type Person = {
  id: string;
  displayName: string;
  givenName: string;
  familyName: string;
  protected: boolean;
};

export function PersonSearch({
  clubId,
  onPick,
  exclude = [],
  testID = "person-search",
}: {
  clubId: string;
  onPick: (person: Person) => void;
  exclude?: readonly string[];
  testID?: string;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const [q, setQ] = useState("");
  const search = useMemberSearch(clubId, q);
  const people = (search.data?.items ?? [])
    .map((m) => m.person)
    .filter((p) => !exclude.includes(p.id));
  return (
    <View style={{ gap: theme.space(1) }}>
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder={t("mobile.admin.searchMember")}
        accessibilityLabel={t("mobile.admin.searchMember")}
        placeholderTextColor={theme.colors.muted}
        autoCorrect={false}
        testID={testID}
        style={{
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 8,
          minHeight: theme.touch,
          paddingHorizontal: theme.space(3),
          color: theme.colors.fg,
          fontSize: theme.type.body,
        }}
      />
      {q.trim().length >= 2 && search.data && people.length === 0 ? (
        <Muted>{t("mobile.admin.noMatches")}</Muted>
      ) : null}
      {people.map((person, index) => (
        <Row
          key={person.id}
          onPress={() => {
            onPick(person);
            setQ("");
          }}
          accessibilityLabel={personLabel(person)}
          last={index === people.length - 1}
          testID={`${testID}-result-${person.id}`}
        >
          <PersonName person={person} />
        </Row>
      ))}
    </View>
  );
}
