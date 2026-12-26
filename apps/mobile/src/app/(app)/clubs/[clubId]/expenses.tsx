// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims to attest in the app (P3.2 part C, P2.8): the club's
// submitted claims that the caller may see (club attesters see all, group
// attesters their groups'), each with its lines and receipts; approve,
// for a team with a cash desk on it or not (P3.9), or reject with the reason
// the claimant is told. Nobody attests their own (the API decides:
// `canDecide`), and the row says so. Kept out of screenshots while a protected person
// is shown.
import { enumKey } from "@laganda/i18n";
import { personLabel } from "@laganda/shared";
import { Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useDecideExpenseClaim, useExpenseClaims } from "../../../../api/group-admin.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { ClaimLines, ClaimReceipts } from "../../../../components/expenses.tsx";
import {
  FormError,
  formErrorsOf,
  SwitchField,
  TextField,
  useOnline,
} from "../../../../components/form.tsx";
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
import { useSession } from "../../../../state/session.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function ExpensesScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Expenses clubId={clubId} />;
}

type Decision = {
  claimId: string;
  decision: "approve" | "reject";
  reason?: string;
  chargeCashDesk?: boolean;
};

function Expenses({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const online = useOnline();
  const list = useExpenseClaims(clubId);
  const decide = useDecideExpenseClaim(clubId);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  // "Belasta lagkassan" as changed here; otherwise as the club's rule suggests.
  const [desk, setDesk] = useState<Record<string, boolean>>({});
  const { personId } = useSession();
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
                    t(enumKey("expenses.kinds", c.kind)),
                    c.groupName ?? t("expenses.forClub"),
                    c.project ? t("expenses.project.is", { name: c.project.name }) : null,
                    c.costCentre
                      ? t("expenses.booking.costCentreIs", { name: c.costCentre.name })
                      : null,
                    format.dateTime(new Date(c.createdAt), { dateStyle: "medium" }),
                    t(enumKey("expenses.statuses", c.status)),
                    c.routedTo ? t("expenses.routedTo", { name: personLabel(c.routedTo) }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Muted>
                <ClaimLines claim={c} />
                <ClaimReceipts claim={c} />
                {!c.canDecide && c.claimant && c.claimant.id === personId ? (
                  <Muted testID="expense-own">{t("expenses.ownAttest")}</Muted>
                ) : null}
                {c.canDecide ? (
                  <>
                    <TextField
                      label={t("expenses.reason")}
                      value={reasons[c.id] ?? ""}
                      onChange={(text) => setReasons({ ...reasons, [c.id]: text })}
                      name={`expense-reason-${c.id}`}
                      maxLength={500}
                    />
                    {c.cashDesk?.available ? (
                      <SwitchField
                        label={t("expenses.desk.charge")}
                        value={desk[c.id] ?? c.cashDesk.suggested}
                        onChange={(value) => setDesk({ ...desk, [c.id]: value })}
                        name={`expense-desk-${c.id}`}
                      />
                    ) : null}
                    <View style={{ flexDirection: "row", gap: theme.space(2) }}>
                      <Button
                        label={t("expenses.approve")}
                        onPress={() =>
                          run({
                            claimId: c.id,
                            decision: "approve",
                            ...(reason ? { reason } : {}),
                            ...(c.cashDesk?.available
                              ? { chargeCashDesk: desk[c.id] ?? c.cashDesk.suggested }
                              : {}),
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
