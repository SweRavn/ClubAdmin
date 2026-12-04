// SPDX-License-Identifier: AGPL-3.0-only
// My applications (P3.2, #17): join requests for me and my children
// (withdraw), places in waiting lists (accept or decline an offer, leave the
// queue) and club-manager hand-overs (accept, decline, cancel mine).
import { personLabel } from "@clubadmin/shared";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { type JoiningAction, useJoiningAction, useMyJoining } from "../../../api/joining.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { ActionError } from "../../../components/step-up.tsx";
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

export default function Applications() {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const online = useOnline();
  const { requests, waitlists, handovers } = useMyJoining();
  const act = useJoiningAction();
  const [last, setLast] = useState<JoiningAction | null>(null);
  const run = (action: JoiningAction) => {
    setLast(action);
    act.mutate(action);
  };
  const refetch = () =>
    void Promise.all([requests.refetch(), waitlists.refetch(), handovers.refetch()]);
  const error = requests.error ?? waitlists.error ?? handovers.error;
  if (error && !(requests.data && waitlists.data && handovers.data))
    return (
      <Screen>
        <ErrorView error={error} onRetry={refetch} />
      </Screen>
    );
  if (!requests.data || !waitlists.data || !handovers.data)
    return <Loading label={t("common.loading")} />;
  const pending = requests.data.items.filter((r) => r.status === "pending");
  const entries = waitlists.data.entries.filter((e) =>
    ["waiting", "offered", "accepted"].includes(e.status),
  );
  const incoming = handovers.data.incoming.filter((h) => h.status === "proposed");
  const outgoing = handovers.data.outgoing.filter((h) => h.status === "proposed");
  const busy = (id: string) => act.isPending && last?.id === id;
  const buttons = (
    items: { kind: JoiningAction["kind"]; label: string; danger?: boolean }[],
    id: string,
  ) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
      {items.map((b) => (
        <Button
          key={b.kind}
          kind={b.danger ? "secondary" : "primary"}
          label={b.label}
          onPress={() => run({ kind: b.kind, id })}
          busy={busy(id) && last?.kind === b.kind}
          disabled={!online || act.isPending}
          testID={`${b.kind}-${id}`}
        />
      ))}
    </View>
  );
  const nothing = pending.length + entries.length + incoming.length + outgoing.length === 0;
  return (
    <Screen
      refreshing={requests.isRefetching || waitlists.isRefetching || handovers.isRefetching}
      onRefresh={refetch}
      testID="applications-screen"
    >
      <Stack.Screen options={{ title: t("pending.title") }} />
      <DataAge updatedAt={requests.dataUpdatedAt} />
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      <ActionError error={act.error} retry={() => last && run(last)}>
        <FormError errors={formErrorsOf(act.error)} />
      </ActionError>
      {nothing ? <EmptyState title={t("mobile.joining.nothing")} /> : null}
      {incoming.length + outgoing.length > 0 ? (
        <Section title={t("managers.title")} testID="handovers">
          {incoming.map((h, index) => (
            <Row
              key={h.id}
              last={index === incoming.length + outgoing.length - 1}
              testID={`handover-${h.id}`}
            >
              <Body>
                {t("pending.handover", {
                  from: h.from ? personLabel(h.from) : t("protected.label"),
                  club: h.club.name,
                })}
              </Body>
              {buttons(
                [
                  { kind: "accept-handover", label: t("pending.accept") },
                  { kind: "decline-handover", label: t("pending.decline"), danger: true },
                ],
                h.id,
              )}
            </Row>
          ))}
          {outgoing.map((h, index) => (
            <Row key={h.id} last={index === outgoing.length - 1} testID={`handover-${h.id}`}>
              <Body>{h.club.name}</Body>
              <Muted>
                {t("managers.pendingHandover", {
                  name: h.to ? personLabel(h.to) : t("protected.label"),
                  date: format.dateTime(new Date(h.expiresAt), { dateStyle: "medium" }),
                })}
              </Muted>
              {buttons(
                [{ kind: "cancel-handover", label: t("managers.cancel"), danger: true }],
                h.id,
              )}
            </Row>
          ))}
        </Section>
      ) : null}
      {pending.length > 0 ? (
        <Section title={t("joinRequests.title")} testID="my-join-requests">
          {pending.map((r, index) => (
            <Row key={r.id} last={index === pending.length - 1} testID={`my-join-request-${r.id}`}>
              <Body>
                {t("pending.joinRequest", { club: r.club.name, person: personLabel(r.person) })}
              </Body>
              <Muted>{format.dateTime(new Date(r.createdAt), { dateStyle: "medium" })}</Muted>
              {buttons(
                [{ kind: "withdraw-request", label: t("pending.withdraw"), danger: true }],
                r.id,
              )}
            </Row>
          ))}
        </Section>
      ) : null}
      {entries.length > 0 ? (
        <Section title={t("waitlist.myTitle")} testID="my-waitlists">
          {entries.map((e, index) => (
            <Row key={e.id} last={index === entries.length - 1} testID={`my-waitlist-${e.id}`}>
              <Body>
                {e.status === "offered"
                  ? t("pending.waitlistOffered", {
                      person: personLabel(e.person),
                      group: e.group.name,
                      club: e.club.name,
                    })
                  : e.status === "accepted"
                    ? `${e.group.name} (${e.club.name}): ${t("waitlist.awaitingClub")}`
                    : t("pending.waitlist", {
                        person: personLabel(e.person),
                        group: e.group.name,
                        club: e.club.name,
                        position: e.position ?? "–",
                        waiting: e.waiting,
                      })}
              </Body>
              {e.status === "offered" && e.offerExpiresAt ? (
                <Muted>
                  {t("waitlist.offeredUntil", {
                    date: format.dateTime(new Date(e.offerExpiresAt), {
                      dateStyle: "medium",
                      timeStyle: "short",
                      ...(e.clubTimeZone ? { timeZone: e.clubTimeZone } : {}),
                    }),
                  })}
                </Muted>
              ) : null}
              {e.canAct === false
                ? null
                : e.status === "offered"
                  ? buttons(
                      [
                        { kind: "accept-offer", label: t("waitlist.accept") },
                        { kind: "decline-offer", label: t("waitlist.decline"), danger: true },
                      ],
                      e.id,
                    )
                  : e.status === "waiting"
                    ? buttons(
                        [{ kind: "leave-queue", label: t("waitlist.leave"), danger: true }],
                        e.id,
                      )
                    : null}
            </Row>
          ))}
        </Section>
      ) : null}
      <LinkButton
        label={t("onboarding.findClub")}
        onPress={() => router.push("/join/find")}
        testID="open-find-club"
      />
      <LinkButton
        label={t("onboarding.haveCode")}
        onPress={() => router.push("/join/code")}
        testID="open-join-code"
      />
    </Screen>
  );
}
