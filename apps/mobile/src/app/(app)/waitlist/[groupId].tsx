// SPDX-License-Identifier: AGPL-3.0-only
// A group's waiting list in the app (P3.2 part C, P2.10): the places taken
// and the open entries in queue order; those who manage the queue offer a
// place, withdraw an offer, admit directly or remove an entry. Going past
// someone earlier in the queue needs a reason (the API asks for it), and a
// full group can be gone over on purpose. Kept out of screenshots while a
// protected person is shown.
import { enumKey } from "@clubadmin/i18n";
import { personLabel } from "@clubadmin/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import {
  useGroupWaitlist,
  useWaitlistAction,
  type WaitlistAction,
  type WaitlistEntry,
} from "../../../api/group-admin.ts";
import { useGroup } from "../../../api/queries.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { ActionError } from "../../../components/step-up.tsx";
import {
  Banner,
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

type RemovalReason = Extract<WaitlistAction, { kind: "remove" }>["reason"];
const REASONS: readonly RemovalReason[] = ["no_longer_eligible", "duplicate", "no_reply", "other"];

export default function WaitlistScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <Waitlist groupId={groupId} />;
}

function Waitlist({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId);
  const { summary, entries } = useGroupWaitlist(groupId);
  const action = useWaitlistAction(groupId);
  const [last, setLast] = useState<WaitlistAction | null>(null);
  const items = entries.data?.pages.flatMap((p) => p.items) ?? [];
  useProtectScreen(
    items.some((e) => e.person.protected === true || e.requestedBy?.protected === true),
    `waitlist-${groupId}`,
  );
  const run = (next: WaitlistAction) => {
    setLast(next);
    action.mutate(next);
  };
  if (entries.isError)
    return (
      <Screen>
        <ErrorView error={entries.error} onRetry={() => void entries.refetch()} />
      </Screen>
    );
  if (!entries.data) return <Loading label={t("common.loading")} />;
  const s = summary.data;
  return (
    <Screen
      refreshing={entries.isRefetching}
      onRefresh={() => {
        void entries.refetch();
        void summary.refetch();
      }}
      testID="waitlist-screen"
    >
      <Stack.Screen options={{ title: t("waitlist.title", { group: group.data?.name ?? "" }) }} />
      <DataAge updatedAt={entries.dataUpdatedAt} />
      {s ? (
        <Muted>
          {s.capacity === null
            ? t("waitlist.summaryUnlimited", {
                occupied: s.occupied,
                offers: s.offers,
                waiting: s.waiting,
              })
            : t("waitlist.summary", {
                occupied: s.occupied,
                capacity: s.capacity,
                offers: s.offers,
                waiting: s.waiting,
              })}
        </Muted>
      ) : null}
      {action.isSuccess && last ? (
        <Banner>
          {last.kind === "offer"
            ? t("waitlist.notices.offered")
            : last.kind === "admit"
              ? t("waitlist.notices.admitted")
              : last.kind === "remove"
                ? t("waitlist.notices.removed")
                : t("waitlist.notices.offerWithdrawn")}
        </Banner>
      ) : null}
      {items.length === 0 ? (
        <EmptyState title={t("waitlist.empty")} />
      ) : (
        <Section title={t("waitlist.open")}>
          {items.map((entry, index) => (
            <Entry
              key={entry.id}
              entry={entry}
              count={items.length}
              last={index === items.length - 1}
              run={run}
              pending={action.isPending ? last : null}
              error={last?.entryId === entry.id ? action.error : null}
              retry={() => last && run(last)}
            />
          ))}
        </Section>
      )}
      {entries.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("mobile.more")}
          onPress={() => void entries.fetchNextPage()}
          busy={entries.isFetchingNextPage}
        />
      ) : null}
    </Screen>
  );
}

function Entry({
  entry,
  count,
  last,
  run,
  pending,
  error,
  retry,
}: {
  entry: WaitlistEntry;
  count: number;
  last: boolean;
  run: (action: WaitlistAction) => void;
  pending: WaitlistAction | null;
  error: unknown;
  retry: () => void;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const online = useOnline();
  const [skip, setSkip] = useState("");
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState<RemovalReason>("no_reply");
  const code = formErrorsOf(error).form;
  const needsReason = code === "out_of_order_reason_required";
  const full = code === "group_full";
  const busy = (kind: WaitlistAction["kind"]) =>
    pending?.entryId === entry.id && pending.kind === kind;
  const place = (kind: "offer" | "admit", overCapacity?: boolean) =>
    run({
      kind,
      entryId: entry.id,
      ...(skip.trim() ? { outOfOrderReason: skip.trim() } : {}),
      ...(overCapacity ? { overCapacity: true } : {}),
    });
  const disabled = !online || pending !== null;
  const lines = [
    entry.position !== null && entry.position !== undefined
      ? t("waitlist.position", { position: entry.position, count })
      : t(enumKey("waitlist.statuses", entry.status)),
    entry.birthYear !== null && entry.birthYear !== undefined
      ? t("waitlist.born", { year: String(entry.birthYear) })
      : null,
    entry.requestedBy && entry.requestedBy.id !== entry.person.id
      ? t("waitlist.requestedBy", { name: personLabel(entry.requestedBy) })
      : null,
  ].filter(Boolean);
  return (
    <Row last={last} testID={`waitlist-entry-${entry.id}`}>
      <PersonName avatar="xs" person={entry.person} />
      <Muted>{lines.join(" · ")}</Muted>
      {entry.fitsBirthYears === false ? <Muted>{t("waitlist.outsideBirthYears")}</Muted> : null}
      {entry.status === "offered" && entry.offerExpiresAt ? (
        <Muted>
          {t("waitlist.offeredUntil", {
            date: format.dateTime(new Date(entry.offerExpiresAt), { dateStyle: "medium" }),
          })}
        </Muted>
      ) : null}
      {entry.awaitingClub ? <Muted>{t("waitlist.awaitingClub")}</Muted> : null}
      {entry.applicantNote ? <Body>{entry.applicantNote}</Body> : null}
      {needsReason || skip ? (
        <TextField
          label={t("waitlist.skipReason")}
          hint={t("waitlist.skipHint")}
          value={skip}
          onChange={setSkip}
          name={`waitlist-skip-${entry.id}`}
          maxLength={500}
        />
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
        {entry.status === "waiting" ? (
          <>
            <Button
              label={t("waitlist.offer")}
              onPress={() => place("offer")}
              busy={busy("offer")}
              disabled={disabled}
              testID={`waitlist-offer-${entry.id}`}
            />
            <Button
              kind="secondary"
              label={t("waitlist.admit")}
              onPress={() => place("admit")}
              busy={busy("admit")}
              disabled={disabled}
              testID={`waitlist-admit-${entry.id}`}
            />
          </>
        ) : null}
        {entry.status === "offered" ? (
          <Button
            kind="secondary"
            label={t("waitlist.withdrawOffer")}
            onPress={() => run({ kind: "withdraw-offer", entryId: entry.id })}
            busy={busy("withdraw-offer")}
            disabled={disabled}
            testID={`waitlist-withdraw-${entry.id}`}
          />
        ) : null}
        {!removing ? (
          <Button
            kind="danger"
            label={t("waitlist.remove")}
            onPress={() => setRemoving(true)}
            disabled={disabled}
            testID={`waitlist-remove-${entry.id}`}
          />
        ) : null}
      </View>
      {full && pending === null ? (
        <Button
          kind="secondary"
          label={t("waitlist.overCapacity")}
          onPress={() => place(entry.status === "accepted" ? "admit" : "offer", true)}
          testID={`waitlist-over-capacity-${entry.id}`}
        />
      ) : null}
      {removing ? (
        <>
          <Choice
            label={t("waitlist.removeReason")}
            options={REASONS.map((r) => ({
              value: r,
              label: t(enumKey("waitlist.removalReasons", r)),
            }))}
            value={reason}
            onChange={setReason}
            name={`waitlist-reason-${entry.id}`}
          />
          <View style={{ flexDirection: "row", gap: theme.space(2) }}>
            <Button
              kind="danger"
              label={t("waitlist.remove")}
              onPress={() => run({ kind: "remove", entryId: entry.id, reason })}
              busy={busy("remove")}
              disabled={disabled}
              testID={`waitlist-remove-confirm-${entry.id}`}
            />
            <Button
              kind="secondary"
              label={t("mobile.roles.cancel")}
              onPress={() => setRemoving(false)}
            />
          </View>
        </>
      ) : null}
      {error ? (
        <ActionError error={error} retry={retry}>
          {needsReason || full ? null : <FormError errors={formErrorsOf(error)} />}
        </ActionError>
      ) : null}
    </Row>
  );
}
