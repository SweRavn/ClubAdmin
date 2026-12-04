// SPDX-License-Identifier: AGPL-3.0-only
// The club's join requests (P3.2): who asks, for whom, the groups they
// would like and their message; approve or decline with a message to the
// applicant. Kept out of screenshots while protected people are shown.
import { personLabel } from "@clubadmin/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useDecideJoinRequest, useJoinRequests } from "../../../../api/joining.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../../../components/form.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import { ActionError } from "../../../../components/step-up.tsx";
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
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function JoinRequestsScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <JoinRequests clubId={clubId} />;
}

type Decision = { joinRequestId: string; decision: "approve" | "reject"; message?: string };

function JoinRequests({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const online = useOnline();
  const list = useJoinRequests(clubId);
  const decide = useDecideJoinRequest(clubId);
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [last, setLast] = useState<Decision | null>(null);
  const items = list.data?.items ?? [];
  useProtectScreen(
    items.some((r) => r.person.protected === true || r.requestedBy?.protected === true),
    `join-requests-${clubId}`,
  );
  const run = (next: Decision) => {
    setLast(next);
    decide.mutate(next);
  };
  if (list.isError)
    return (
      <Screen>
        <ErrorView error={list.error} onRetry={() => void list.refetch()} />
      </Screen>
    );
  if (!list.data) return <Loading label={t("common.loading")} />;
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      testID="join-requests-screen"
    >
      <Stack.Screen options={{ title: t("joinRequests.title") }} />
      <DataAge updatedAt={list.dataUpdatedAt} />
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {decide.isSuccess ? <Banner>{t("joinRequests.decided")}</Banner> : null}
      <ActionError error={decide.error} retry={() => last && run(last)}>
        <FormError errors={formErrorsOf(decide.error)} />
      </ActionError>
      {items.length === 0 ? (
        <EmptyState title={t("joinRequests.empty")} />
      ) : (
        <Section title={t("joinRequests.title")}>
          {items.map((r, index) => {
            const message = messages[r.id] ?? "";
            const decision = (kind: Decision["decision"]) =>
              run({
                joinRequestId: r.id,
                decision: kind,
                ...(message.trim() ? { message: message.trim() } : {}),
              });
            return (
              <Row key={r.id} last={index === items.length - 1} testID={`join-request-${r.id}`}>
                <PersonName person={r.person} />
                <Muted>
                  {[
                    format.dateTime(new Date(r.createdAt), { dateStyle: "medium" }),
                    r.requestedBy && r.requestedBy.id !== r.person.id
                      ? t("joinRequests.requestedBy", { name: personLabel(r.requestedBy) })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Muted>
                {r.preferredGroups.length > 0 ? (
                  <Muted>
                    {t("joinRequests.preferred", {
                      groups: r.preferredGroups.map((g) => g.name).join(", "),
                    })}
                  </Muted>
                ) : null}
                {r.message ? <Body>{r.message}</Body> : null}
                <TextField
                  label={t("joinRequests.decisionMessage")}
                  value={message}
                  onChange={(text) => setMessages({ ...messages, [r.id]: text })}
                  name={`join-request-message-${r.id}`}
                  maxLength={1000}
                />
                <View style={{ flexDirection: "row", gap: theme.space(2) }}>
                  <Button
                    label={t("joinRequests.approve")}
                    onPress={() => decision("approve")}
                    busy={
                      decide.isPending &&
                      last?.joinRequestId === r.id &&
                      last.decision === "approve"
                    }
                    disabled={!online || decide.isPending}
                    testID={`join-request-approve-${r.id}`}
                  />
                  <Button
                    kind="secondary"
                    label={t("joinRequests.reject")}
                    onPress={() => decision("reject")}
                    busy={
                      decide.isPending && last?.joinRequestId === r.id && last.decision === "reject"
                    }
                    disabled={!online || decide.isPending}
                    testID={`join-request-reject-${r.id}`}
                  />
                </View>
              </Row>
            );
          })}
        </Section>
      )}
    </Screen>
  );
}
