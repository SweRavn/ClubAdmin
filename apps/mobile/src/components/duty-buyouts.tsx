// SPDX-License-Identifier: AGPL-3.0-only
// A group's bought-out shifts for its planners (P3.9), on the group's duty
// screen: the price, each player's count of the season's quota, who bought
// out, undoing one not paid, and marking a shift paid outside the app. The
// quota and the price are set on the web.
import { enumKey } from "@laganda/i18n";
import { randomUUID } from "expo-crypto";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useCancelBuyout, useGroupBuyouts, useMarkBuyout } from "../api/expenses.ts";
import { useTheme } from "../theme.ts";
import { Choice, FormError, formErrorsOf, useOnline } from "./form.tsx";
import { useMoney } from "./payments.ts";
import { PersonName } from "./person-name.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { todayDate } from "./today.ts";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

export function GroupBuyouts({ clubId, groupId }: { clubId: string; groupId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const money = useMoney();
  const list = useGroupBuyouts(clubId, groupId);
  const cancel = useCancelBuyout();
  const mark = useMarkBuyout(clubId, groupId);
  // The player whose shift is being marked, and one key while that form is open.
  const [marking, setMarking] = useState<{ personId: string; key: string } | null>(null);
  const [received, setReceived] = useState<"cash" | "bank">("cash");
  const players = list.data?.quota.players ?? [];
  useProtectScreen(
    players.some((p) => p.person?.protected === true),
    `duty-buyouts-${groupId}`,
  );
  // No quota, or a plan without payments: nothing to show here.
  if (!list.data?.quota.shiftsPerPlayer) return null;
  const { season, quota, buyouts } = list.data;
  const total = quota.shiftsPerPlayer ?? 0;
  const price = quota.buyoutPriceMinor;
  return (
    <>
      <Section title={t("duties.quota", { season: season.name })} testID="duty-quota-players">
        <Muted>
          {price === null
            ? t("duties.buyout.quotaHint")
            : `${t("duties.buyout.title")}: ${money(price, quota.currency)}`}
        </Muted>
        {players.map((p, i) => {
          const { person } = p;
          const left = total - p.done - p.planned - p.boughtOut;
          return (
            <Row key={person?.id ?? `hidden-${i}`} last={i === players.length - 1}>
              {person ? <PersonName person={person} /> : <Body>{t("duties.someone")}</Body>}
              <Muted>
                {[
                  t("duties.quotaLine", { done: p.done, planned: p.planned, quota: total }),
                  p.boughtOut > 0 ? t("duties.buyout.boughtOut", { count: p.boughtOut }) : null,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </Muted>
              {person && price !== null && left > 0 ? (
                marking?.personId === person.id ? (
                  <View style={{ gap: theme.space(2) }}>
                    <Muted>{t("duties.buyout.markHint")}</Muted>
                    <Choice
                      label={t("duties.buyout.received")}
                      name="buyout-received"
                      value={received}
                      onChange={setReceived}
                      options={[
                        { value: "cash", label: t("expenses.pay.cash") },
                        { value: "bank", label: t("expenses.pay.bank") },
                      ]}
                    />
                    <FormError errors={formErrorsOf(mark.error)} />
                    <Button
                      label={`${t("duties.buyout.mark")}: ${t("duties.buyout.shares", {
                        count: 1,
                        amount: money(price, quota.currency),
                      })}`}
                      busy={mark.isPending}
                      disabled={!online || mark.isPending}
                      onPress={() =>
                        mark.mutate(
                          {
                            seasonId: season.id,
                            countsForPersonId: person.id,
                            shares: 1,
                            amountMinor: price,
                            paidOn: todayDate(),
                            received,
                            idempotencyKey: marking.key,
                          },
                          { onSuccess: () => setMarking(null) },
                        )
                      }
                      testID="buyout-mark-confirm"
                    />
                    <LinkButton label={t("mobile.cancel")} onPress={() => setMarking(null)} />
                  </View>
                ) : (
                  <LinkButton
                    label={t("duties.buyout.markTitle")}
                    onPress={() => {
                      mark.reset();
                      setMarking({ personId: person.id, key: randomUUID() });
                    }}
                    testID={`buyout-mark-${person.id}`}
                  />
                )
              ) : null}
            </Row>
          );
        })}
      </Section>
      <Section title={t("duties.buyout.listTitle")} testID="group-buyouts">
        {buyouts.length === 0 ? <Muted>{t("duties.buyout.none")}</Muted> : null}
        <FormError errors={formErrorsOf(cancel.error)} />
        {buyouts.map((b, i) => (
          <Row key={b.id} last={i === buyouts.length - 1} testID={`group-buyout-${b.status}`}>
            {b.player ? <PersonName person={b.player} /> : <Body>{t("duties.someone")}</Body>}
            <Body>
              {[
                t("duties.buyout.shares", {
                  count: b.shares,
                  amount: money(b.amountMinor, b.currency),
                }),
                t(enumKey("duties.buyout.statuses", b.status)),
                b.source === "manual" ? t("duties.buyout.byHand") : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Body>
            {b.status === "open" ? (
              <Button
                label={t("duties.buyout.cancel")}
                kind="secondary"
                disabled={!online}
                busy={cancel.isPending && cancel.variables.buyoutId === b.id}
                onPress={() => cancel.mutate({ clubId, buyoutId: b.id })}
                testID="group-buyout-cancel"
              />
            ) : null}
          </Row>
        ))}
      </Section>
    </>
  );
}
