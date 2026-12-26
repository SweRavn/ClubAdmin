// SPDX-License-Identifier: AGPL-3.0-only
// The activity profile's details about a group's members (P3.23): those who
// manage the members open one person at a time. A choice is saved with one
// tap; a number with "Save".
import type { ProfileField } from "@laganda/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { usePutMemberFields } from "../../../api/profiles.ts";
import { type RosterEntry, useGroup, useRoster } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  FormError,
  formErrorsOf,
  SaveButton,
  SavedMark,
  useOnline,
} from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import {
  DetailInputs,
  detailPatch,
  detailTexts,
  useDetailLines,
  withValues,
} from "../../../components/profile-details.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { Button, Loading, Muted, Row, Screen } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function MemberDetailsScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <MemberDetails groupId={groupId} />;
}

function MemberDetails({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const lines = useDetailLines();
  const online = useOnline();
  const group = useGroup(groupId);
  const roster = useRoster(groupId);
  const [open, setOpen] = useState<string | null>(null);
  const entries: RosterEntry[] = roster.data?.pages.flatMap((p) => p.items) ?? [];
  useProtectScreen(
    entries.some((e) => e.person.protected),
    `member-details-${groupId}`,
  );
  if (roster.isError && !roster.data)
    return (
      <Screen>
        <ErrorView error={roster.error} onRetry={() => void roster.refetch()} />
      </Screen>
    );
  if (!group.data || !roster.data) return <Loading label={t("common.loading")} />;
  if (!group.data.canManageMembers) return <NotFound />;
  const fields = (group.data.profile?.fields ?? []).filter((f) => f.on === "member");
  return (
    <Screen
      refreshing={roster.isRefetching}
      onRefresh={() => void roster.refetch()}
      testID="member-details-screen"
    >
      <Stack.Screen options={{ title: t("profiles.memberDetails.title") }} />
      {online ? null : <Muted testID="needs-connection">{t("mobile.needsConnection")}</Muted>}
      {entries.map((entry, i) => {
        // The membership that takes part, if there is one: the details are kept there.
        const membership =
          entry.memberships?.find((m) => m.function === "member") ?? entry.memberships?.[0];
        if (!membership) return null;
        return (
          <Row
            key={entry.person.id}
            last={i === entries.length - 1}
            onPress={() => setOpen(open === membership.id ? null : membership.id)}
            testID={`member-details-${entry.person.id}`}
          >
            <PersonName avatar="xs" person={entry.person} />
            {open === membership.id ? (
              <OneMember
                groupId={groupId}
                membershipId={membership.id}
                fields={fields}
                entry={entry}
              />
            ) : (
              lines(withValues(fields, "member", entry.fieldValues)).map((d) => (
                <Muted key={d.key}>{`${d.label}: ${d.text}`}</Muted>
              ))
            )}
          </Row>
        );
      })}
      {roster.hasNextPage ? (
        <Button
          label={t("common.loadMore")}
          kind="secondary"
          busy={roster.isFetchingNextPage}
          onPress={() => void roster.fetchNextPage()}
          testID="member-details-more"
        />
      ) : null}
    </Screen>
  );
}

function OneMember({
  groupId,
  membershipId,
  fields,
  entry,
}: {
  groupId: string;
  membershipId: string;
  fields: readonly ProfileField[];
  entry: RosterEntry;
}) {
  const t = useTranslations();
  const online = useOnline();
  const save = usePutMemberFields(groupId);
  const [texts, setTexts] = useState(() => detailTexts(entry.fieldValues ?? {}));
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const send = (changed: readonly ProfileField[], values: typeof texts) => {
    const typed = detailPatch(changed, "member", values, true);
    setWrong("fields" in typed ? typed.fields : {});
    if ("patch" in typed) save.mutate({ membershipId, fields: typed.patch });
  };
  const numbers = fields.filter((f) => f.type === "number");
  const kept = detailTexts(entry.fieldValues ?? {});
  return (
    <>
      <DetailInputs
        fields={fields}
        on="member"
        texts={texts}
        errors={wrong}
        onChange={(field, text) => {
          if (!online) return;
          const next = { ...texts, [field.key]: text };
          setTexts(next);
          if (field.type !== "number") send([field], next);
        }}
      />
      <FormError errors={formErrorsOf(save.error)} />
      {save.isSuccess && numbers.length === 0 ? <SavedMark /> : null}
      {numbers.length > 0 ? (
        <SaveButton
          label={t("profiles.memberDetails.save")}
          changed={numbers.some((f) => (texts[f.key] ?? "") !== (kept[f.key] ?? ""))}
          saved={save.isSuccess}
          busy={save.isPending}
          disabled={!online}
          onPress={() => send(numbers, texts)}
          testID={`member-details-save-${entry.person.id}`}
        />
      ) : null}
    </>
  );
}
