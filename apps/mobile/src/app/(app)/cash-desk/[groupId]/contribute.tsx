// SPDX-License-Identifier: AGPL-3.0-only
// "Be om lagbidrag" (P3.8): title, amount and due date, then a preview of
// who gets a request and who pays (a tap leaves someone out), then "Skicka".
// The confirmation carries an idempotency key chosen when the screen opens,
// so a repeat after a lost answer does not ask twice. Needs coverage.

import { personLabel } from "@laganda/shared";
import { randomUUID } from "expo-crypto";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type CashDeskContributionPreview,
  type GroupCashDesk,
  useContribute,
  useGroupCashDesk,
} from "../../../../api/cash-desks.ts";
import { useGroup } from "../../../../api/queries.ts";
import {
  parseAmountInput,
  todayDate,
  useCalendarDate,
  useCashMoney,
} from "../../../../components/cash-desks.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import {
  DateTimeField,
  FormError,
  formErrorsOf,
  mergeErrors,
  TextField,
  useOnline,
} from "../../../../components/form.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { ActionError } from "../../../../components/step-up.tsx";
import { Body, Button, Loading, Muted, Row, Screen, Section } from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function ContributeScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <ContributeLoader groupId={groupId} />;
}

function ContributeLoader({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId);
  const desk = useGroupCashDesk(group.data?.clubId ?? "", groupId);
  if (!group.data || !desk.data) {
    const error = group.error ?? desk.error;
    if (error)
      return (
        <Screen>
          <ErrorView error={error} onRetry={() => void desk.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  if (!desk.data.canManage || desk.data.desk.status !== "active") return <NotFound />;
  return <Contribute clubId={group.data.clubId} groupId={groupId} view={desk.data} />;
}

function Contribute({
  clubId,
  groupId,
  view,
}: {
  clubId: string;
  groupId: string;
  view: GroupCashDesk;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const money = useCashMoney();
  const date = useCalendarDate();
  const online = useOnline();
  const contribute = useContribute(clubId, view.desk.id);
  const [key] = useState(() => randomUUID());
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  // Two weeks to pay, unless changed.
  const [dueDate, setDueDate] = useState(() => todayDate(new Date(Date.now() + 14 * 86_400_000)));
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<CashDeskContributionPreview | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const amountMinor = parseAmountInput(amount);

  const input = () => ({
    title: title.trim(),
    amountMinor: amountMinor ?? 0,
    dueDate,
    excludePersonIds: [...excluded],
  });
  const check = () => {
    const errors: Record<string, string> = {};
    if (!title.trim()) errors.title = "required";
    if (amountMinor === null) errors.amountMinor = "invalid";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) errors.dueDate = "invalid_date";
    setLocal(errors);
    return Object.keys(errors).length === 0;
  };
  const showPreview = () => {
    if (!check()) return;
    contribute.mutate(
      { ...input(), excludePersonIds: [], confirm: false },
      {
        onSuccess: (result) => {
          setExcluded(new Set());
          setPreview(result);
        },
      },
    );
  };
  const send = () => {
    if (!check()) return;
    contribute.mutate(
      { ...input(), confirm: true, idempotencyKey: key },
      {
        onSuccess: (result) => {
          if (result.contributionId) {
            router.replace(
              `/cash-desk/${groupId}/contributions/${result.contributionId}?deskId=${view.desk.id}`,
            );
          } else router.back();
        },
      },
    );
  };
  const toggle = (personId: string) =>
    setExcluded((current) => {
      const next = new Set(current);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  const recipients = preview?.recipients ?? [];
  const included =
    recipients.filter((r) => !excluded.has(r.person.id)).length + (preview?.hidden ?? 0);

  return (
    <Screen testID="contribute-screen">
      <Stack.Screen options={{ title: t("cashDesks.contributions.ask") }} />
      <Muted>{view.desk.name}</Muted>
      <Muted>{t("cashDesks.contributions.intro")}</Muted>
      <TextField
        label={t("cashDesks.contributions.titleField")}
        name="contribution-title"
        value={title}
        onChange={(value) => {
          setTitle(value);
          setPreview(null);
        }}
        maxLength={100}
        error={local.title ?? formErrorsOf(contribute.error).fields.title}
      />
      <TextField
        label={t("cashDesks.contributions.amount")}
        name="contribution-amount"
        value={amount}
        onChange={(value) => {
          setAmount(value);
          setPreview(null);
        }}
        keyboardType="decimal-pad"
        error={local.amountMinor}
      />
      <DateTimeField
        label={t("cashDesks.contributions.dueDate")}
        mode="date"
        name="contribution-due"
        value={dueDate}
        onChange={(value) => {
          setDueDate(value);
          setPreview(null);
        }}
        error={local.dueDate}
      />
      <ActionError error={contribute.error} retry={() => contribute.reset()}>
        <FormError errors={mergeErrors(local, formErrorsOf(contribute.error))} />
      </ActionError>
      {!online ? <Muted>{t("cashDesks.app.needsCoverage")}</Muted> : null}
      {preview === null ? (
        <Button
          label={t("cashDesks.contributions.preview")}
          onPress={showPreview}
          busy={contribute.isPending}
          disabled={!online}
          testID="contribution-preview"
        />
      ) : (
        <>
          <Section
            title={t("cashDesks.contributions.previewTitle")}
            testID="contribution-recipients"
          >
            {recipients.map((r, i) => {
              const out = excluded.has(r.person.id);
              return (
                <Row
                  key={r.person.id}
                  last={i === recipients.length - 1}
                  onPress={() => toggle(r.person.id)}
                  accessibilityLabel={personLabel(r.person)}
                >
                  <PersonName person={r.person} />
                  {r.payer ? (
                    <View style={{ flexDirection: "row", gap: theme.space(1), flexWrap: "wrap" }}>
                      <Muted>{t("cashDesks.contributions.paidBy")}</Muted>
                      <PersonName person={r.payer} />
                    </View>
                  ) : (
                    <Muted>{t("cashDesks.contributions.anyGuardian")}</Muted>
                  )}
                  <Muted testID={out ? "contribution-recipient-out" : "contribution-recipient-in"}>
                    {out ? t("cashDesks.app.leftOut") : t("cashDesks.app.included")}
                  </Muted>
                </Row>
              );
            })}
          </Section>
          {preview.hidden > 0 ? (
            <Muted>{t("cashDesks.contributions.hidden", { count: preview.hidden })}</Muted>
          ) : null}
          {preview.withoutPayer.length > 0 ? (
            <Section title={t("cashDesks.contributions.withoutPayer")}>
              {preview.withoutPayer.map((p, i) => (
                <Row key={p.id} last={i === preview.withoutPayer.length - 1}>
                  <PersonName person={p} />
                </Row>
              ))}
            </Section>
          ) : null}
          <Body testID="contribution-total">
            {t("cashDesks.app.total", {
              count: included,
              amount: money((amountMinor ?? 0) * included, preview.currency),
              date: dueDate ? date(dueDate) : "",
            })}
          </Body>
          <Button
            label={t("cashDesks.contributions.send")}
            onPress={send}
            busy={contribute.isPending}
            disabled={!online || included === 0}
            testID="contribution-send"
          />
        </>
      )}
    </Screen>
  );
}
