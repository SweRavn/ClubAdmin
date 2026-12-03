// SPDX-License-Identifier: AGPL-3.0-only
// Join a club (P3.2, #17): ask to join for myself and the children I act
// for (open clubs take us at once), and the groups that take applications
// for their waiting lists. No people of the club are shown.
import { enumKey } from "@clubadmin/i18n";
import { personLabel } from "@clubadmin/shared";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useApplyWaitlist, useAskToJoin, useOpenGroups } from "../../../../api/joining.ts";
import { useMe, useMyWards } from "../../../../api/queries.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import {
  FormError,
  formErrorsOf,
  SwitchField,
  TextField,
  useOnline,
} from "../../../../components/form.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Banner,
  Body,
  Button,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function JoinClubScreen() {
  const clubId = useIdParam("clubId");
  const { name } = useLocalSearchParams<{ name?: string }>();
  if (!clubId) return <NotFound />;
  return <JoinClub clubId={clubId} name={typeof name === "string" ? name : ""} />;
}

function JoinClub({ clubId, name }: { clubId: string; name: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const me = useMe();
  const wards = useMyWards();
  const groups = useOpenGroups(clubId);
  const ask = useAskToJoin(clubId);
  const apply = useApplyWaitlist();
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [preferred, setPreferred] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const [applyFor, setApplyFor] = useState<Record<string, string>>({});
  if (groups.isError)
    return (
      <Screen>
        <ErrorView error={groups.error} onRetry={() => void groups.refetch()} />
      </Screen>
    );
  if (!me.data || !groups.data) return <Loading label={t("common.loading")} />;
  const self = {
    id: me.data.personId,
    label: `${t("findClub.yourself")} (${personLabel(me.data.person)})`,
  };
  const people = [
    self,
    ...(wards.data?.wards ?? [])
      .filter((w) => w.rights.includes("act_on_behalf"))
      .map((w) => ({ id: w.person.id, label: personLabel(w.person) })),
  ];
  const selected = chosen ?? new Set([self.id]);
  const toggle = (set: Set<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  const outcome = ask.data?.items;
  return (
    <Screen
      refreshing={groups.isRefetching}
      onRefresh={() => void groups.refetch()}
      testID="join-club-screen"
    >
      <Stack.Screen options={{ title: name || t("findClub.title") }} />
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      <Section title={t("findClub.ask")}>
        <View style={{ paddingVertical: theme.space(2), gap: theme.space(1) }}>
          <Body style={{ fontWeight: "600" }}>{t("findClub.for")}</Body>
          {people.map((p) => (
            <SwitchField
              key={p.id}
              label={p.label}
              value={selected.has(p.id)}
              onChange={(on) => setChosen(toggle(selected, p.id, on))}
              name={`join-for-${p.id}`}
            />
          ))}
          {groups.data.items.length > 0 ? (
            <>
              <Body style={{ fontWeight: "600" }}>{t("mobile.joining.preferred")}</Body>
              {groups.data.items.slice(0, 20).map((g) => (
                <SwitchField
                  key={g.id}
                  label={g.name}
                  value={preferred.has(g.id)}
                  onChange={(on) => setPreferred(toggle(preferred, g.id, on))}
                  name={`join-prefer-${g.id}`}
                />
              ))}
            </>
          ) : null}
          <TextField
            label={t("findClub.message")}
            value={message}
            onChange={setMessage}
            name="join-message"
            multiline
            maxLength={1000}
          />
          <FormError errors={formErrorsOf(ask.error)} />
          {outcome ? (
            <Banner>
              {outcome.every((o) => o.result === "member")
                ? t("pending.joined")
                : t("pending.requested")}
            </Banner>
          ) : null}
          <Button
            label={t("findClub.send")}
            onPress={() =>
              ask.mutate(
                {
                  personIds: [...selected],
                  preferredGroupIds: [...preferred].slice(0, 5),
                  ...(message.trim() ? { message: message.trim() } : {}),
                },
                {
                  onSuccess: (result) => {
                    if (result.items.every((o) => o.result === "member"))
                      router.replace(`/clubs/${clubId}`);
                  },
                },
              )
            }
            busy={ask.isPending}
            disabled={!online || selected.size === 0 || ask.isSuccess}
            testID="join-send"
          />
        </View>
      </Section>
      <Section title={t("waitlist.openGroups")}>
        {groups.data.items.length === 0 ? (
          <Row last>
            <Muted>{t("waitlist.noOpenGroups")}</Muted>
          </Row>
        ) : (
          groups.data.items.map((g, index) => {
            const place = g.admissionMode === "direct" && !g.full;
            const person = applyFor[g.id] ?? self.id;
            return (
              <Row
                key={g.id}
                last={index === groups.data.items.length - 1}
                testID={`open-group-${g.id}`}
              >
                <Body style={{ fontWeight: "600" }}>{g.name}</Body>
                <Muted>
                  {[
                    g.parentName,
                    t(enumKey("kinds", g.kind)),
                    g.birthYearFrom !== null
                      ? g.birthYearTo !== null && g.birthYearTo !== g.birthYearFrom
                        ? `${g.birthYearFrom}–${g.birthYearTo}`
                        : String(g.birthYearFrom)
                      : null,
                    place
                      ? t("waitlist.directOpen")
                      : g.full
                        ? t("waitlist.full", { waiting: g.waiting })
                        : t("waitlist.notFull", { waiting: g.waiting }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Muted>
                {g.admissionMode === "closed" ? (
                  <Muted>{t("waitlist.closedGroup")}</Muted>
                ) : (
                  <>
                    {people.length > 1 ? (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(1) }}>
                        {people.map((p) => (
                          <Button
                            key={p.id}
                            kind={person === p.id ? "primary" : "secondary"}
                            label={p.label}
                            onPress={() => setApplyFor({ ...applyFor, [g.id]: p.id })}
                            testID={`apply-for-${g.id}-${p.id}`}
                          />
                        ))}
                      </View>
                    ) : null}
                    <Button
                      kind="secondary"
                      label={place ? t("waitlist.applyPlaceButton") : t("waitlist.apply")}
                      onPress={() => apply.mutate({ groupId: g.id, personId: person })}
                      busy={apply.isPending && apply.variables?.groupId === g.id}
                      disabled={!online || (apply.isSuccess && apply.variables?.groupId === g.id)}
                      testID={`apply-${g.id}`}
                    />
                  </>
                )}
              </Row>
            );
          })
        )}
      </Section>
      <FormError errors={formErrorsOf(apply.error)} />
      {apply.isSuccess ? <Banner>{t("pending.requested")}</Banner> : null}
    </Screen>
  );
}
