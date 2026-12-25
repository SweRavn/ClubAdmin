// SPDX-License-Identifier: AGPL-3.0-only
// A team's own lines in the club's budget draft (P3.10): an amount per
// account or category, for the whole period (month by month on the web).
// Shown from the cache; saving needs coverage. Once the treasurer has
// accepted the lines they are only shown.

import { Stack } from "expo-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";

import {
  type BudgetItem,
  type GroupBudgetLines,
  useGroupBudgetLines,
  useSaveGroupLines,
} from "../../../../api/budgets.ts";
import {
  amountText,
  changedLines,
  itemKey,
  itemLabel,
  useWholeAmount,
} from "../../../../components/budgets.tsx";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import {
  FormError,
  formErrorsOf,
  mergeErrors,
  TextField,
  useOnline,
} from "../../../../components/form.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { ActionError } from "../../../../components/step-up.tsx";
import { Body, Button, Loading, Muted, Row, Screen, Section } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function BudgetLinesScreen() {
  const groupId = useIdParam("groupId");
  const versionId = useIdParam("versionId");
  if (!groupId || !versionId) return <NotFound />;
  return <Loader groupId={groupId} versionId={versionId} />;
}

function Loader({ groupId, versionId }: { groupId: string; versionId: string }) {
  const t = useTranslations();
  const lines = useGroupBudgetLines(groupId, versionId);
  if (!lines.data) {
    if (lines.error) {
      return (
        <Screen>
          <ErrorView error={lines.error} onRetry={() => void lines.refetch()} />
        </Screen>
      );
    }
    return <Loading label={t("common.loading")} />;
  }
  return (
    <Lines
      groupId={groupId}
      versionId={versionId}
      view={lines.data}
      updatedAt={lines.dataUpdatedAt}
    />
  );
}

function Lines({
  groupId,
  versionId,
  view,
  updatedAt,
}: {
  groupId: string;
  versionId: string;
  view: GroupBudgetLines;
  updatedAt: number;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const online = useOnline();
  const whole = useWholeAmount();
  const save = useSaveGroupLines(groupId, versionId);
  // Only what was typed; the rest follows the saved lines.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState<BudgetItem["kind"] | null>(null);
  const known = view.items.filter((i) => i !== null);
  const group = view.groups.find((g) => g.id === groupId);
  const own = new Map(
    view.lines.filter((l) => l.groupId === groupId).map((l) => [itemKey(l), l] as const),
  );
  const { changes, invalid } = changedLines(view, groupId, typed);
  const shown = (i: BudgetItem) =>
    i.categoryId !== null || own.has(itemKey(i)) || itemKey(i) in typed;
  if (group?.locked) {
    return (
      <Screen testID="budget-lines-screen">
        <Stack.Screen options={{ title: view.budget.name }} />
        <DataAge updatedAt={updatedAt} />
        <Muted testID="budget-lines-locked">{t("budgets.lockedHelp")}</Muted>
        <Section title={t("budgets.app.lines")}>
          {known
            .filter((i) => own.has(itemKey(i)))
            .map((i, n, all) => (
              <Row key={itemKey(i)} last={n === all.length - 1}>
                <Body>{itemLabel(i, locale)}</Body>
                <Muted>
                  {t(`budgets.${i.kind}`)}: {whole(own.get(itemKey(i))?.amountMinor ?? 0)}
                </Muted>
              </Row>
            ))}
        </Section>
      </Screen>
    );
  }
  return (
    <Screen testID="budget-lines-screen">
      <Stack.Screen options={{ title: view.budget.name }} />
      <DataAge updatedAt={updatedAt} />
      <Muted>{group?.name}</Muted>
      <Muted>{t("budgets.linesHelp")}</Muted>
      {(["income", "cost"] as const).map((kind) => {
        const items = known.filter((i) => i.kind === kind);
        const rest = items.filter((i) => !shown(i));
        return (
          <Section key={kind} title={t(`budgets.${kind}`)}>
            {items.filter(shown).map((i) => {
              const key = itemKey(i);
              const line = own.get(key);
              return (
                <TextField
                  key={key}
                  label={itemLabel(i, locale)}
                  name={`budget-${i.number ?? key}`}
                  value={typed[key] ?? amountText(line?.amountMinor)}
                  onChange={(value) => setTyped((was) => ({ ...was, [key]: value }))}
                  keyboardType="decimal-pad"
                  hint={line?.months ? t("budgets.app.months") : undefined}
                  error={invalid.includes(key) ? "invalid" : undefined}
                />
              );
            })}
            {rest.length === 0 ? null : adding === kind ? (
              rest.map((i, n) => (
                <Row
                  key={itemKey(i)}
                  last={n === rest.length - 1}
                  accessibilityLabel={itemLabel(i, locale)}
                  onPress={() => {
                    setTyped((was) => ({ ...was, [itemKey(i)]: "" }));
                    setAdding(null);
                  }}
                >
                  <Body>{itemLabel(i, locale)}</Body>
                </Row>
              ))
            ) : (
              <Button
                label={t("budgets.app.addLine")}
                kind="secondary"
                onPress={() => setAdding(kind)}
                testID={`budget-add-${kind}`}
              />
            )}
          </Section>
        );
      })}
      <ActionError error={save.error} retry={() => save.reset()}>
        <FormError errors={mergeErrors({}, formErrorsOf(save.error))} />
      </ActionError>
      {save.isSuccess && changes.length === 0 ? (
        <Muted testID="budget-lines-saved">{t("budgets.saved")}</Muted>
      ) : null}
      {!online ? <Muted>{t("cashDesks.app.needsCoverage")}</Muted> : null}
      <Button
        label={t("budgets.save")}
        onPress={() => save.mutate(changes, { onSuccess: () => setTyped({}) })}
        busy={save.isPending}
        disabled={!online || changes.length === 0 || invalid.length > 0}
        testID="budget-lines-save"
      />
    </Screen>
  );
}
