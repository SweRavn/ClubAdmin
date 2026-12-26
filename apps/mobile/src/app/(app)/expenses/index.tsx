// SPDX-License-Identifier: AGPL-3.0-only
// "Mina utlägg" (P3.9, ADR 0048): "Nytt utlägg" and "Fota kvitto" for
// something bought, the drives of a club that can be claimed, and my claims
// from sent in to paid, those still waiting on the phone first. Shown from
// the cache at once. The account for payouts is given on the web.
import { enumKey } from "@laganda/i18n";
import { personLabel } from "@laganda/shared";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useClaimable, useClaimMileage, useMyExpenseClaims } from "../../../api/expenses.ts";
import { usePendingWrites } from "../../../api/outbox.ts";
import { useMyGroups } from "../../../api/queries.ts";
import { useCalendarDate, useCashMoney } from "../../../components/cash-desks.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  ClaimLines,
  ClaimReceipts,
  PendingClaimRow,
  ProjectChoice,
} from "../../../components/expenses.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { useFamilyClubs } from "../../../components/my-clubs.ts";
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

export default function MyExpensesScreen() {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const money = useCashMoney();
  const date = useCalendarDate();
  const claims = useMyExpenseClaims();
  const clubs = useFamilyClubs();
  const [chosen, setChosen] = useState<string | null>(null);
  const clubId = chosen ?? [...clubs.keys()][0] ?? null;
  const pending = usePendingWrites().flatMap((w) => (w.kind === "purchaseClaim" ? [w] : []));
  if (!claims.data) {
    if (claims.isError && pending.length === 0)
      return (
        <Screen>
          <ErrorView error={claims.error} onRetry={() => void claims.refetch()} />
        </Screen>
      );
    if (!claims.isError) return <Loading label={t("common.loading")} />;
  }
  const items = claims.data?.pages.flatMap((p) => p.items) ?? [];
  const add = (camera: boolean) =>
    router.push(`/expenses/new?${clubId ? `clubId=${clubId}` : ""}${camera ? "&camera=1" : ""}`);
  return (
    <Screen
      testID="my-expenses-screen"
      refreshing={claims.isRefetching}
      onRefresh={() => void claims.refetch()}
    >
      <Stack.Screen options={{ title: t("expenses.mine") }} />
      <DataAge updatedAt={claims.dataUpdatedAt} />
      <Muted>{t("expenses.mineIntro")}</Muted>
      {clubs.size > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
          {[...clubs].map(([id, name]) => (
            <Button
              key={id}
              label={name}
              kind={id === clubId ? "primary" : "secondary"}
              onPress={() => setChosen(id)}
              testID={`expenses-club-${id}`}
            />
          ))}
        </View>
      ) : null}
      {clubId ? <NewClaim key={clubId} clubId={clubId} onAdd={add} /> : null}
      <Section title={t("expenses.claims")} testID="my-claims">
        {pending.map((w, i) => (
          <PendingClaimRow
            key={w.key}
            claim={w}
            last={i === pending.length - 1 && items.length === 0}
          />
        ))}
        {items.length === 0 && pending.length === 0 ? (
          <EmptyState title={t("expenses.none")} />
        ) : null}
        {items.map((c, i) => (
          <Row key={c.id} last={i === items.length - 1} testID="my-claim">
            <Body style={{ fontWeight: "600" }} testID={`claim-status-${c.status}`}>
              {`${money(c.amountMinor, c.currency)} · ${
                c.status === "paid" && c.paidOn
                  ? t("expenses.paidOn", { date: date(c.paidOn) })
                  : t(enumKey("expenses.statuses", c.status))
              }`}
            </Body>
            <Muted>
              {[
                c.clubName,
                c.groupName ?? t("expenses.forClub"),
                c.project ? t("expenses.project.is", { name: c.project.name }) : null,
                format.dateTime(new Date(c.createdAt), { dateStyle: "medium" }),
                c.decidedBy ? t("expenses.decidedBy", { name: personLabel(c.decidedBy) }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Muted>
            <ClaimLines claim={c} />
            <ClaimReceipts claim={c} />
            {c.reason ? <Body>{c.reason}</Body> : null}
          </Row>
        ))}
      </Section>
      {claims.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("mobile.more")}
          busy={claims.isFetchingNextPage}
          onPress={() => void claims.fetchNextPage()}
        />
      ) : null}
      <Muted>{t("expenses.app.accountOnWeb")}</Muted>
    </Screen>
  );
}

/** What can be claimed in one club: something bought, and the drives per group. */
function NewClaim({ clubId, onAdd }: { clubId: string; onAdd: (camera: boolean) => void }) {
  const t = useTranslations();
  const online = useOnline();
  const money = useCashMoney();
  const claimable = useClaimable(clubId);
  const groups = useMyGroups();
  const claim = useClaimMileage();
  const [projectId, setProject] = useState<string | null>(null);
  if (!claimable.data) {
    if (!claimable.isError) return null;
    const plan = formErrorsOf(claimable.error).form === "finance";
    return plan ? (
      <Muted testID="expenses-not-in-plan">{t("expenses.notInPlan")}</Muted>
    ) : (
      <ErrorView error={claimable.error} onRetry={() => void claimable.refetch()} />
    );
  }
  // Without a rate decided by the board there is no mileage to claim.
  const { currency, mileageRate } = claimable.data;
  const drives = mileageRate === null ? [] : claimable.data.drives;
  const names = new Map(
    [...(groups.data?.groups ?? []), ...(groups.data?.wards ?? []).flatMap((w) => w.groups)].map(
      (g) => [g.group.id, g.group.name],
    ),
  );
  // One group at a time; a drive two of my groups share is offered for the first.
  const byGroup = new Map<string, typeof drives>();
  for (const d of drives) {
    const group = d.groupIds.find((g) => names.has(g));
    if (group) byGroup.set(group, [...(byGroup.get(group) ?? []), d]);
  }
  return (
    <>
      <Button
        label={t("cashDesks.app.takePhoto")}
        onPress={() => onAdd(true)}
        testID="expense-photo"
      />
      <Button
        label={t("expenses.purchase.title")}
        kind="secondary"
        onPress={() => onAdd(false)}
        testID="expense-new"
      />
      {claim.isSuccess ? <Banner testID="mileage-sent">{t("expenses.submitted")}</Banner> : null}
      <FormError errors={formErrorsOf(claim.error)} />
      {byGroup.size > 0 ? (
        <ProjectChoice projects={claimable.data.projects} value={projectId} onChange={setProject} />
      ) : null}
      {[...byGroup].map(([groupId, list]) => (
        <Section key={groupId} title={`${t("expenses.new")}: ${names.get(groupId) ?? ""}`}>
          <Muted>{t("expenses.rate", { rate: money((mileageRate ?? 0) * 10, currency) })}</Muted>
          {list.map((d) => (
            <Row key={d.offerId} testID="claimable-drive">
              <Body>{`${d.direction === "out" ? "→" : "←"} ${d.activityTitle}`}</Body>
              <Muted>
                {d.distanceKm === null
                  ? t("expenses.noDistance")
                  : t("expenses.km", { km: d.distanceKm })}
              </Muted>
            </Row>
          ))}
          <Button
            label={t("expenses.submit")}
            kind="secondary"
            busy={claim.isPending && claim.variables.groupId === groupId}
            disabled={!online || claim.isPending || list.every((d) => d.distanceKm === null)}
            onPress={() =>
              claim.mutate({
                clubId,
                groupId,
                offerIds: list.filter((d) => d.distanceKm !== null).map((d) => d.offerId),
                ...(projectId ? { projectId } : {}),
              })
            }
            testID={`claim-drives-${groupId}`}
          />
        </Section>
      ))}
    </>
  );
}
