// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims to attest in the app (P3.2 part C, P2.8): the club's
// submitted claims that the caller may see (club attesters see all, group
// attesters their groups'), each with its lines; approve, or reject with
// the reason the claimant is told. Nobody attests their own (the API
// decides: `canDecide`). Kept out of screenshots while a protected person
// is shown.
import { enumKey } from "@clubadmin/i18n";
import { personLabel } from "@clubadmin/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useDecideExpenseClaim, useExpenseClaims } from "../../../../api/group-admin.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../../../components/form.tsx";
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

export default function ExpensesScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Expenses clubId={clubId} />;
}

type Decision = { claimId: string; decision: "approve" | "reject"; reason?: string };

function Expenses({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const online = useOnline();
  const list = useExpenseClaims(clubId);
  const decide = useDecideExpenseClaim(clubId);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [last, setLast] = useState<Decision | null>(null);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  useProtectScreen(
    items.some((c) => c.claimant?.protected === true || c.routedTo?.protected === true),
    `expenses-${clubId}`,
  );
  const money = (minor: number, currency: string) =>
    format.number(minor / 100, { style: "currency", currency });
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
      testID="expenses-screen"
    >
      <Stack.Screen options={{ title: t("expenses.queue") }} />
      <DataAge updatedAt={list.dataUpdatedAt} />
      <Muted>{t("expenses.queueIntro")}</Muted>
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {decide.isSuccess ? <Banner>{t("expenses.decided")}</Banner> : null}
      <ActionError error={decide.error} retry={() => last && run(last)}>
        <FormError errors={formErrorsOf(decide.error)} />
      </ActionError>
      {items.length === 0 ? (
        <EmptyState title={t("expenses.queueEmpty")} />
      ) : (
        <Section title={t("expenses.queue")}>
          {items.map((c, index) => {
            const reason = (reasons[c.id] ?? "").trim();
            const busy = (kind: Decision["decision"]) =>
              decide.isPending && last?.claimId === c.id && last.decision === kind;
            return (
              <Row key={c.id} last={index === items.length - 1} testID={`expense-claim-${c.id}`}>
                <Body style={{ fontWeight: "600" }}>
                  {`${c.claimant ? personLabel(c.claimant) : t("expenses.hiddenClaimant")} · ${money(c.amountMinor, c.currency)}`}
                </Body>
                <Muted>
                  {[
                    c.groupName,
                    format.dateTime(new Date(c.createdAt), { dateStyle: "medium" }),
                    t(enumKey("expenses.statuses", c.status)),
                    c.routedTo ? t("expenses.routedTo", { name: personLabel(c.routedTo) }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Muted>
                {c.lines.map((l) => (
                  <Muted key={l.id}>
                    {`${l.description} · ${t("expenses.km", { km: l.quantity })} · ${money(l.amountMinor, c.currency)}`}
                  </Muted>
                ))}
                {c.canDecide ? (
                  <>
                    <TextField
                      label={t("expenses.reason")}
                      value={reasons[c.id] ?? ""}
                      onChange={(text) => setReasons({ ...reasons, [c.id]: text })}
                      name={`expense-reason-${c.id}`}
                      maxLength={500}
                    />
                    <View style={{ flexDirection: "row", gap: theme.space(2) }}>
                      <Button
                        label={t("expenses.approve")}
                        onPress={() =>
                          run({
                            claimId: c.id,
                            decision: "approve",
                            ...(reason ? { reason } : {}),
                          })
                        }
                        busy={busy("approve")}
                        disabled={!online || decide.isPending}
                        testID={`expense-approve-${c.id}`}
                      />
                      <Button
                        kind="secondary"
                        label={t("expenses.reject")}
                        onPress={() => run({ claimId: c.id, decision: "reject", reason })}
                        busy={busy("reject")}
                        disabled={!online || decide.isPending || reason === ""}
                        testID={`expense-reject-${c.id}`}
                      />
                    </View>
                  </>
                ) : null}
              </Row>
            );
          })}
        </Section>
      )}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("mobile.more")}
          onPress={() => void list.fetchNextPage()}
          busy={list.isFetchingNextPage}
        />
      ) : null}
    </Screen>
  );
}
