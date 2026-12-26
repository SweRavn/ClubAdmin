// SPDX-License-Identifier: AGPL-3.0-only
// "Nytt utlägg" (P3.9): what was bought, for a group or the club, with
// photos of the receipts or an explanation. Opened from "Fota kvitto" the
// camera comes up first. The claim goes to the outbox, so sending never
// waits for the network or the upload.
import { EXPENSE_CLAIM_MAX_RECEIPTS, EXPENSE_PURCHASE_MAX_LINES } from "@laganda/shared";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useClaimable } from "../../../api/expenses.ts";
import { useOutbox } from "../../../api/outbox.ts";
import { useMyGroups } from "../../../api/queries.ts";
import { categoryLabel, parseAmountInput, todayDate } from "../../../components/cash-desks.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { claimErrors, ProjectChoice, type TypedLine } from "../../../components/expenses.tsx";
import { Choice, DateTimeField, FormError, TextField } from "../../../components/form.tsx";
import { ReceiptPhotos, useReceiptPhotos } from "../../../components/receipt-photos.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Button, Loading, Muted, Screen } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

/** The choice "the club itself" (no group). */
const CLUB = "club";

export default function NewExpenseScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <NewExpense clubId={clubId} />;
}

function NewExpense({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const locale = useLocale();
  const outbox = useOutbox();
  const { camera } = useLocalSearchParams<{ camera?: string }>();
  const claimable = useClaimable(clubId);
  const mine = useMyGroups();
  const photos = useReceiptPhotos();
  const empty = (): TypedLine => ({
    description: "",
    amount: "",
    spentOn: todayDate(),
    categoryId: "",
  });
  const [lines, setLines] = useState<TypedLine[]>([empty()]);
  const [chosenGroup, setGroup] = useState<string | null>(null);
  const [projectId, setProject] = useState<string | null>(null);
  const [explanation, setExplanation] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  // "Fota kvitto": the camera first, once.
  const opened = useRef(false);
  const { pick } = photos;
  useEffect(() => {
    if (camera !== "1" || opened.current) return;
    opened.current = true;
    void pick(true);
  }, [camera, pick]);

  if (!claimable.data) {
    if (claimable.isError)
      return (
        <Screen>
          <ErrorView error={claimable.error} onRetry={() => void claimable.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const { categories, currency } = claimable.data;
  const groups = [
    ...new Map(
      [...(mine.data?.groups ?? []), ...(mine.data?.wards ?? []).flatMap((w) => w.groups)]
        .filter((g) => g.group.clubId === clubId)
        .map((g) => [g.group.id, g.group.name]),
    ),
  ];
  const group = chosenGroup ?? groups[0]?.[0] ?? CLUB;
  const change = (index: number, patch: Partial<TypedLine>) =>
    setLines((list) => list.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  const send = () => {
    const found = claimErrors({ lines, receipts: photos.receipts.length, explanation });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    outbox({
      kind: "purchaseClaim",
      clubId,
      groupId: group === CLUB ? null : group,
      lines: lines.map((l) => ({
        spentOn: l.spentOn,
        description: l.description.trim(),
        amountMinor: parseAmountInput(l.amount) ?? 0,
        categoryId: l.categoryId,
      })),
      explanation: photos.receipts.length === 0 ? explanation.trim() : null,
      ...(projectId ? { projectId } : {}),
      currency,
      receipts: photos.receipts,
    });
    router.back();
  };
  return (
    <Screen testID="expense-new-screen">
      <Stack.Screen options={{ title: t("expenses.purchase.title") }} />
      <Muted>{t("expenses.purchase.intro")}</Muted>
      <View style={{ gap: theme.space(2) }}>
        <ReceiptPhotos photos={photos} max={EXPENSE_CLAIM_MAX_RECEIPTS} name="expense" />
      </View>
      <Choice<string>
        label={t("expenses.purchase.for")}
        name="expense-group"
        value={group}
        onChange={setGroup}
        options={[
          ...groups.map(([value, label]) => ({ value, label })),
          { value: CLUB, label: t("expenses.purchase.club") },
        ]}
      />
      <ProjectChoice projects={claimable.data.projects} value={projectId} onChange={setProject} />
      {lines.map((l, i) => (
        <View key={i} style={{ gap: theme.space(2) }}>
          {lines.length > 1 ? (
            <Muted>{t("expenses.purchase.line", { number: i + 1 })}</Muted>
          ) : null}
          <TextField
            label={t("expenses.purchase.what")}
            name={`expense-text-${i}`}
            value={l.description}
            onChange={(description) => change(i, { description })}
            maxLength={200}
            error={errors[`text-${i}`]}
          />
          <TextField
            label={t("expenses.purchase.amount", { currency })}
            name={`expense-amount-${i}`}
            value={l.amount}
            onChange={(amount) => change(i, { amount })}
            keyboardType="decimal-pad"
            error={errors[`amount-${i}`]}
          />
          <Choice<string>
            label={t("expenses.purchase.category")}
            name={`expense-category-${i}`}
            value={l.categoryId}
            onChange={(categoryId) => change(i, { categoryId })}
            error={errors[`category-${i}`]}
            options={categories.map((c) => ({
              value: c.id,
              label: categoryLabel(c.names, locale),
            }))}
          />
          <DateTimeField
            label={t("expenses.purchase.date")}
            mode="date"
            name={`expense-date-${i}`}
            value={l.spentOn}
            onChange={(spentOn) => change(i, { spentOn })}
            error={errors[`date-${i}`]}
          />
          {lines.length > 1 ? (
            <Button
              label={t("expenses.app.removeLine")}
              kind="secondary"
              onPress={() => setLines((list) => list.filter((_, n) => n !== i))}
            />
          ) : null}
        </View>
      ))}
      {lines.length < EXPENSE_PURCHASE_MAX_LINES ? (
        <Button
          label={t("expenses.app.addLine")}
          kind="secondary"
          onPress={() => setLines((list) => [...list, empty()])}
          testID="expense-add-line"
        />
      ) : null}
      {photos.receipts.length === 0 ? (
        <TextField
          label={t("expenses.purchase.explanation")}
          name="expense-explanation"
          value={explanation}
          onChange={setExplanation}
          multiline
          maxLength={1000}
          error={errors.explanation}
        />
      ) : null}
      <FormError errors={{ form: null, fields: errors }} />
      <Button
        label={t("expenses.submit")}
        onPress={send}
        disabled={photos.preparing}
        testID="expense-send"
      />
      <Button
        label={t("mobile.cancel")}
        kind="secondary"
        onPress={() => {
          photos.discard();
          router.back();
        }}
        testID="expense-cancel"
      />
    </Screen>
  );
}
