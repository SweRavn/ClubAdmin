// SPDX-License-Identifier: AGPL-3.0-only
// "Ny utgift" and "Ny insättning" (P3.8): amount, category, date and text,
// and for a cost the receipt: "Fota kvitto" opens the camera, the library
// is the alternative; without a receipt a cost needs an explanation. The
// photo is shrunk on the phone and the entry goes to the outbox, so saving
// never waits for the network or the upload; the receipt follows.

import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { type GroupCashDesk, useGroupCashDesk } from "../../../../api/cash-desks.ts";
import { useOutbox } from "../../../../api/outbox.ts";
import { useGroup } from "../../../../api/queries.ts";
import type { EntryKind } from "../../../../components/cash-desks.tsx";
import {
  categoryLabel,
  entryErrors,
  parseAmountInput,
  todayDate,
} from "../../../../components/cash-desks.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { ProjectChoice } from "../../../../components/expenses.tsx";
import { Choice, DateTimeField, FormError, TextField } from "../../../../components/form.tsx";
import { ReceiptPhotos, useReceiptPhotos } from "../../../../components/receipt-photos.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { Button, Loading, Muted, Screen } from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

/** At most this many photos per entry (the API takes five). */
const MAX_RECEIPTS = 5;

type Kind = EntryKind;

export default function CashDeskEntryScreen() {
  const groupId = useIdParam("groupId");
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  if (!groupId) return <NotFound />;
  return <EntryLoader groupId={groupId} kind={kind === "deposit" ? "deposit" : "cost"} />;
}

function EntryLoader({ groupId, kind }: { groupId: string; kind: Kind }) {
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
  return <EntryForm clubId={group.data.clubId} view={desk.data} initialKind={kind} />;
}

function EntryForm({
  clubId,
  view,
  initialKind,
}: {
  clubId: string;
  view: GroupCashDesk;
  initialKind: Kind;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const locale = useLocale();
  const outbox = useOutbox();
  const [kind, setKind] = useState<Kind>(initialKind);
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [date, setDate] = useState(todayDate());
  const [text, setText] = useState("");
  const [explanation, setExplanation] = useState("");
  const [projectId, setProject] = useState<string | null>(null);
  const photos = useReceiptPhotos();
  const { receipts, preparing } = photos;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const categoryKind = kind === "cost" ? "cost" : "income";
  const categories = view.categories.filter((c) => c.active && c.kind === categoryKind);

  const save = () => {
    const found = entryErrors({
      kind,
      amount,
      categoryId,
      date,
      text,
      receipts: receipts.length,
      explanation,
    });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    outbox({
      kind: "cashDeskEntry",
      clubId,
      deskId: view.desk.id,
      entry: {
        kind,
        date,
        amountMinor: parseAmountInput(amount) ?? 0,
        categoryId,
        text: text.trim(),
        ...(projectId ? { projectId } : {}),
        ...(kind === "cost" && receipts.length === 0 && explanation.trim()
          ? { explanation: explanation.trim() }
          : {}),
      },
      receipts: kind === "cost" ? receipts : [],
    });
    if (kind !== "cost") photos.discard();
    router.back();
  };

  const cancel = () => {
    photos.discard();
    router.back();
  };

  return (
    <Screen testID="cash-entry-screen">
      <Stack.Screen
        options={{
          title: kind === "cost" ? t("cashDesks.app.newCost") : t("cashDesks.app.newDeposit"),
        }}
      />
      <Muted>{view.desk.name}</Muted>
      <Choice<Kind>
        label={t("cashDesks.record.kind")}
        name="entry-kind"
        value={kind}
        onChange={(value) => {
          setKind(value);
          setCategoryId("");
        }}
        options={[
          { value: "cost", label: t("cashDesks.record.cost") },
          { value: "deposit", label: t("cashDesks.record.deposit") },
        ]}
      />
      <TextField
        label={t("cashDesks.amount")}
        name="entry-amount"
        value={amount}
        onChange={setAmount}
        keyboardType="decimal-pad"
        error={errors.amountMinor}
      />
      <Choice<string>
        label={t("cashDesks.category")}
        name="entry-category"
        value={categoryId}
        onChange={setCategoryId}
        error={errors.categoryId}
        options={categories.map((c) => ({
          value: c.id,
          label: categoryLabel(c.names, locale),
        }))}
      />
      <DateTimeField
        label={t("cashDesks.date")}
        mode="date"
        name="entry-date"
        value={date}
        onChange={setDate}
        error={errors.date}
      />
      <TextField
        label={t("cashDesks.text")}
        name="entry-text"
        value={text}
        onChange={setText}
        maxLength={200}
        error={errors.text}
      />
      <ProjectChoice projects={view.projects} value={projectId} onChange={setProject} />
      {kind === "cost" ? (
        <View style={{ gap: theme.space(2) }}>
          <Muted>{t("cashDesks.record.receipt")}</Muted>
          <ReceiptPhotos photos={photos} max={MAX_RECEIPTS} name="entry" />
          {receipts.length === 0 ? (
            <TextField
              label={t("cashDesks.record.explanation")}
              hint={t("cashDesks.record.explanationHelp")}
              name="entry-explanation"
              value={explanation}
              onChange={setExplanation}
              multiline
              maxLength={1000}
              error={errors.explanation}
            />
          ) : null}
        </View>
      ) : null}
      <FormError
        errors={{
          form: null,
          fields: errors,
        }}
      />
      <Button
        label={t("cashDesks.record.submit")}
        onPress={save}
        disabled={preparing}
        testID="entry-save"
      />
      <Button label={t("mobile.cancel")} kind="secondary" onPress={cancel} testID="entry-cancel" />
    </Screen>
  );
}
