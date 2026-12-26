// SPDX-License-Identifier: AGPL-3.0-only
// The parts of a group (P3.23, ADR 0073): voices, patrols or lines, with who
// is in each. Everyone who sees the roster reads them; those who manage the
// members move someone with a tap, add a part and take one away. People the
// reader may not see are only counted. Names and order are changed on the web.
import { profileWord } from "@laganda/i18n";
import { GROUP_PARTS_MAX, personLabel } from "@laganda/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";
import { useTranslations } from "use-intl";

import { type GroupParts, useGroupParts, usePutGroupParts } from "../../../api/profiles.ts";
import { useGroup } from "../../../api/queries.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  SavedMark,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { Button, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

type Member = GroupParts["others"][number];

export default function GroupPartsScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <Parts groupId={groupId} />;
}

function Parts({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const group = useGroup(groupId);
  const division = useGroupParts(groupId);
  const save = usePutGroupParts(groupId);
  const [open, setOpen] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const [name, setName] = useState("");
  const all = [
    ...(division.data?.parts.flatMap((p) => p.members) ?? []),
    ...(division.data?.others ?? []),
  ];
  useProtectScreen(
    all.some((m) => m.person.protected),
    `group-parts-${groupId}`,
  );
  if (division.isError && !division.data)
    return (
      <Screen>
        <ErrorView error={division.error} onRetry={() => void division.refetch()} />
      </Screen>
    );
  if (!division.data) return <Loading label={t("common.loading")} />;
  const { parts, others } = division.data;
  const word = profileWord(t, group.data?.profile?.words, "part");
  const title = word?.many ?? t("profiles.parts.title");
  const editable = division.data.canManage && group.data?.archived !== true;

  /** The parts as they stand; whoever is not mentioned stays where they are. */
  const taken = parts.some((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  const kept = parts.map((p) => ({ id: p.id, name: p.name, membershipIds: [] as string[] }));
  const move = (membershipId: string, partId: string) =>
    save.mutate(
      {
        parts: kept.map((p) => (p.id === partId ? { ...p, membershipIds: [membershipId] } : p)),
        withoutPart: partId === "" ? [membershipId] : [],
      },
      {
        onSuccess: () => {
          setOpen(null);
          setMoved(membershipId);
        },
      },
    );
  const remove = (part: { id: string; name: string }) => {
    const label = t("profiles.parts.remove", { name: part.name });
    Alert.alert(label, undefined, [
      { text: t("mobile.roles.cancel"), style: "cancel" },
      {
        text: label,
        style: "destructive",
        onPress: () =>
          save.mutate({ parts: kept.filter((p) => p.id !== part.id), withoutPart: [] }),
      },
    ]);
  };
  const row = (m: Member, partId: string, last: boolean) => (
    <Row
      key={m.membershipId}
      last={last}
      accessibilityLabel={personLabel(m.person)}
      testID={`part-member-${m.person.id}`}
      {...(editable && parts.length > 0
        ? {
            onPress: () => {
              setMoved(null);
              setOpen(open === m.membershipId ? null : m.membershipId);
            },
          }
        : {})}
    >
      <PersonName avatar="xs" person={m.person} />
      {moved === m.membershipId ? <SavedMark /> : null}
      {open === m.membershipId ? (
        <Choice
          label={word?.one ?? title}
          name={`part-of-${m.person.id}`}
          value={partId}
          onChange={(to) => {
            if (online && !save.isPending && to !== partId) move(m.membershipId, to);
          }}
          options={[
            ...parts.map((p) => ({ value: p.id, label: p.name })),
            { value: "", label: t("profiles.parts.others") },
          ]}
        />
      ) : null}
    </Row>
  );
  return (
    <Screen
      refreshing={division.isRefetching}
      onRefresh={() => void division.refetch()}
      testID="group-parts-screen"
    >
      <Stack.Screen options={{ title }} />
      <DataAge updatedAt={division.dataUpdatedAt} />
      <Muted>{t("profiles.parts.intro")}</Muted>
      {editable && !online ? (
        <Muted testID="needs-connection">{t("mobile.needsConnection")}</Muted>
      ) : null}
      <FormError errors={formErrorsOf(save.error)} />
      {parts.length === 0 ? <Muted>{t("profiles.parts.none")}</Muted> : null}
      {parts.map((part) => {
        const unseen = part.count - part.members.length;
        return (
          <Section
            key={part.id}
            title={`${part.name} · ${t("profiles.parts.count", { count: part.count })}`}
            testID={`group-part-${part.id}`}
          >
            {part.members.map((m, i) => row(m, part.id, i === part.members.length - 1))}
            {unseen > 0 ? <Muted>{t("profiles.parts.hidden", { count: unseen })}</Muted> : null}
            {editable ? (
              <Button
                kind="secondary"
                label={t("profiles.parts.remove", { name: part.name })}
                disabled={!online || save.isPending}
                onPress={() => remove(part)}
                testID={`part-remove-${part.id}`}
              />
            ) : null}
          </Section>
        );
      })}
      {others.length > 0 && parts.length > 0 ? (
        <Section title={t("profiles.parts.others")} testID="group-part-others">
          {others.map((m, i) => row(m, "", i === others.length - 1))}
        </Section>
      ) : null}
      {editable && parts.length < GROUP_PARTS_MAX ? (
        <>
          <TextField
            label={word?.one ?? t("profiles.parts.name")}
            name="new-part"
            value={name}
            onChange={setName}
            maxLength={60}
            error={taken ? "name_used_twice" : undefined}
          />
          <Button
            label={t("profiles.parts.add")}
            busy={save.isPending}
            disabled={!online || taken || name.trim() === ""}
            onPress={() =>
              save.mutate(
                { parts: [...kept, { name: name.trim(), membershipIds: [] }], withoutPart: [] },
                { onSuccess: () => setName("") },
              )
            }
            testID="part-add"
          />
        </>
      ) : null}
    </Screen>
  );
}
