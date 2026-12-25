// SPDX-License-Identifier: AGPL-3.0-only
// A contribution (P3.8): amount, due date, how many have paid, each share
// paid or open, and for the keepers "Påminn" (those who have not paid, at
// most once a day) and "Makulera": one family's unpaid share with a reason,
// or all that is unpaid (P3.9).

import { enumKey } from "@laganda/i18n";
import { Stack } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import {
  useCancelContribution,
  useCashDeskContribution,
  useGroupCashDesk,
  useRemind,
} from "../../../../../api/cash-desks.ts";
import { useGroup } from "../../../../../api/queries.ts";
import { ShareRow, useCalendarDate, useCashMoney } from "../../../../../components/cash-desks.tsx";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../../../../components/form.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import { ActionError } from "../../../../../components/step-up.tsx";
import {
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../../components/ui.tsx";
import NotFound from "../../../../+not-found.tsx";

export default function ContributionScreen() {
  const groupId = useIdParam("groupId");
  const contributionId = useIdParam("contributionId");
  const deskId = useIdParam("deskId");
  if (!groupId || !contributionId) return <NotFound />;
  return <ContributionLoader groupId={groupId} contributionId={contributionId} deskId={deskId} />;
}

function ContributionLoader({
  groupId,
  contributionId,
  deskId,
}: {
  groupId: string;
  contributionId: string;
  deskId: string | null;
}) {
  const t = useTranslations();
  const group = useGroup(groupId);
  const desk = useGroupCashDesk(group.data?.clubId ?? "", groupId);
  const id = deskId ?? desk.data?.desk.id;
  if (!group.data || !id) {
    const error = group.error ?? desk.error;
    if (error)
      return (
        <Screen>
          <ErrorView error={error} onRetry={() => void desk.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return (
    <Contribution
      clubId={group.data.clubId}
      deskId={id}
      contributionId={contributionId}
      keeper={desk.data?.canManage ?? false}
    />
  );
}

function Contribution({
  clubId,
  deskId,
  contributionId,
  keeper,
}: {
  clubId: string;
  deskId: string;
  contributionId: string;
  keeper: boolean;
}) {
  const t = useTranslations();
  const money = useCashMoney();
  const date = useCalendarDate();
  const online = useOnline();
  const contribution = useCashDeskContribution(clubId, deskId, contributionId);
  const remind = useRemind(clubId, deskId, contributionId);
  const cancel = useCancelContribution(clubId, deskId, contributionId);
  // The share (or "all") whose cancellation is being confirmed.
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const ask = (what: string | null) => {
    cancel.reset();
    setReason("");
    setCancelling(what);
  };
  if (!contribution.data) {
    if (contribution.isError)
      return (
        <Screen>
          <ErrorView error={contribution.error} onRetry={() => void contribution.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const c = contribution.data;
  const shares = c.shareList;
  const mayCancel = keeper && c.status === "open";
  return (
    <Screen
      testID="contribution-screen"
      refreshing={contribution.isRefetching}
      onRefresh={() => void contribution.refetch()}
    >
      <Stack.Screen options={{ title: t("cashDesks.contributions.title") }} />
      <Body style={{ fontWeight: "700" }}>{c.title}</Body>
      <Muted>
        {[
          money(c.amountMinor, c.currency),
          t("cashDesks.contributions.due", { date: date(c.dueDate) }),
          t(enumKey("cashDesks.contributionStatuses", c.status)),
        ].join(" · ")}
      </Muted>
      <Body testID="contribution-counts">
        {t("cashDesks.contributions.counts", { paid: c.paid, open: c.open })}
        {c.cancelled > 0
          ? ` · ${t("cashDesks.contributions.cancelledCount", { count: c.cancelled })}`
          : ""}
      </Body>
      {keeper && c.status === "open" && c.open > 0 ? (
        <>
          <ActionError error={remind.error} retry={() => remind.reset()}>
            <FormError errors={formErrorsOf(remind.error)} />
          </ActionError>
          {remind.isSuccess ? (
            <Muted testID="contribution-reminded">{t("cashDesks.notices.reminded")}</Muted>
          ) : (
            <Muted>
              {c.lastRemindedOn
                ? t("cashDesks.contributions.lastReminded", { date: date(c.lastRemindedOn) })
                : t("cashDesks.contributions.remindHelp")}
            </Muted>
          )}
          <Button
            label={t("cashDesks.contributions.remind")}
            kind="secondary"
            onPress={() => remind.mutate()}
            busy={remind.isPending}
            disabled={!online || remind.isSuccess}
            testID="contribution-remind"
          />
        </>
      ) : null}
      <Section title={t("cashDesks.app.shares")} testID="contribution-shares">
        {shares.map((s, i) => (
          <ShareRow key={s.id} share={s} last={i === shares.length - 1}>
            {mayCancel && s.status === "open" ? (
              cancelling === s.id ? (
                <>
                  <TextField
                    label={t("cashDesks.contributions.cancelReason")}
                    name="share-reason"
                    value={reason}
                    onChange={setReason}
                    maxLength={500}
                  />
                  <FormError errors={formErrorsOf(cancel.error)} />
                  <Button
                    label={t("cashDesks.contributions.cancelShare")}
                    kind="danger"
                    disabled={!online || cancel.isPending || reason.trim() === ""}
                    busy={cancel.isPending}
                    onPress={() =>
                      cancel.mutate(
                        { shareId: s.id, reason: reason.trim() },
                        { onSuccess: () => setCancelling(null) },
                      )
                    }
                    testID="share-cancel-confirm"
                  />
                  <LinkButton label={t("mobile.cancel")} onPress={() => ask(null)} />
                </>
              ) : (
                <LinkButton
                  label={t("cashDesks.contributions.cancelShare")}
                  onPress={() => ask(s.id)}
                  testID={`share-cancel-${s.id}`}
                />
              )
            ) : null}
          </ShareRow>
        ))}
      </Section>
      {c.hidden > 0 ? (
        <Muted>{t("cashDesks.contributions.hidden", { count: c.hidden })}</Muted>
      ) : null}
      {mayCancel ? (
        cancelling === "all" ? (
          <>
            <Muted>{t("cashDesks.contributions.cancelAllHelp")}</Muted>
            <FormError errors={formErrorsOf(cancel.error)} />
            <Button
              label={t("cashDesks.contributions.cancelAll")}
              kind="danger"
              disabled={!online || cancel.isPending}
              busy={cancel.isPending}
              onPress={() => cancel.mutate({}, { onSuccess: () => setCancelling(null) })}
              testID="contribution-cancel-confirm"
            />
            <LinkButton label={t("mobile.cancel")} onPress={() => ask(null)} />
          </>
        ) : (
          <LinkButton
            label={t("cashDesks.contributions.cancelAll")}
            onPress={() => ask("all")}
            testID="contribution-cancel"
          />
        )
      ) : null}
    </Screen>
  );
}
