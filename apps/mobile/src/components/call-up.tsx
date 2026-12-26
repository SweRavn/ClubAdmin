// SPDX-License-Identifier: AGPL-3.0-only
// Call-ups in the app (P2.10, ADR 0056 as amended): a revoked call-up as the
// person and their guardians see it (the reason and who took it back), and
// for leaders the activity's call-up, one person at a time. Once the
// call-up went out, taking one back asks for the reason first; the grid of
// a series stays on the web. Changing it needs a connection.

import { personLabel } from "@laganda/shared";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { type Schemas, useInvitees, useSetInvitee } from "../api/queries.ts";
import { useTheme } from "../theme.ts";
import { FormError, formErrorsOf, useOnline } from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { RoleBadge } from "./role-badge.tsx";
import { TextInput } from "./text.tsx";
import { Body, Button, Muted, Row, Section } from "./ui.tsx";

type Revocation = Schemas["CallUpRevocation"];

/** "Kallelsen återkallades" with the reason, for me and my wards. */
export function RevokedCallUps({
  revocations,
  timeZone,
}: {
  revocations: readonly Revocation[];
  timeZone: string;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  if (revocations.length === 0) return null;
  return (
    <View style={{ gap: theme.space(2) }} testID="revoked-callups">
      {revocations.map((r) => (
        <View
          key={r.personId}
          style={{
            borderWidth: 1,
            backgroundColor: theme.colors.warning,
            borderColor: theme.colors.warningFg,
            borderRadius: 8,
            padding: theme.space(3),
            gap: theme.space(1),
          }}
          accessibilityRole="summary"
          testID="revoked-callup"
        >
          <Body style={{ fontWeight: "700" }}>{t("invitees.revokedNotice")}</Body>
          {r.person ? <PersonName avatar="xs" person={r.person} /> : null}
          <Body>“{r.reason}”</Body>
          <Muted>
            {r.revokedBy ? `${personLabel(r.revokedBy)} · ` : ""}
            {format.dateTime(new Date(r.revokedAt), {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone,
            })}
          </Muted>
        </View>
      ))}
    </View>
  );
}

/** The activity's call-up for those who manage it: a toggle per person. */
export function CallUpToggles({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const invitees = useInvitees(activityId, true);
  const set = useSetInvitee(activityId);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const view = invitees.data;
  if (!view || view.editable === false) return null;
  const announced = view.announced === true;
  return (
    <Section title={t("invitees.title")} collapsible initiallyCollapsed testID="activity-callup">
      <Row last={false}>
        <Muted testID="callup-status">
          {view.callUpSentAt
            ? announced
              ? t("invitees.sentHint")
              : t("invitees.graceHint")
            : t("invitees.notSent")}
        </Muted>
        {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      </Row>
      {view.candidates.map((c, index) => {
        const on = view.inviteesOnly ? c.invited : true;
        const asking = revoking === c.person.id;
        return (
          <Row key={c.person.id} last={index === view.candidates.length - 1}>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                gap: theme.space(2),
              }}
            >
              <PersonName avatar="xs" person={c.person} />
              {c.guest ? <RoleBadge label={t("invitees.guest")} /> : null}
            </View>
            <Button
              kind={on ? "primary" : "secondary"}
              label={on ? t("seriesInvitees.on") : t("seriesInvitees.off")}
              disabled={!online || set.isPending}
              onPress={() => {
                if (on && announced) {
                  setReason("");
                  setRevoking(c.person.id);
                } else {
                  set.mutate({ personId: c.person.id, calledUp: !on });
                }
              }}
              testID="callup-toggle"
            />
            {asking ? (
              <View style={{ gap: theme.space(2) }}>
                <Muted>{t("invitees.reasonHint")}</Muted>
                <TextInput
                  value={reason}
                  onChangeText={setReason}
                  placeholder={t("invitees.reason")}
                  accessibilityLabel={t("invitees.reason")}
                  placeholderTextColor={theme.colors.muted}
                  maxLength={500}
                  multiline
                  testID="callup-reason"
                  style={{
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    borderRadius: 8,
                    padding: theme.space(3),
                    color: theme.colors.fg,
                  }}
                />
                <View style={{ flexDirection: "row", gap: theme.space(2) }}>
                  <Button
                    kind="danger"
                    label={t("invitees.revoke")}
                    disabled={!online || reason.trim().length === 0}
                    busy={set.isPending}
                    onPress={() =>
                      set.mutate(
                        { personId: c.person.id, calledUp: false, reason },
                        { onSuccess: () => setRevoking(null) },
                      )
                    }
                    testID="callup-revoke"
                  />
                  <Button
                    kind="secondary"
                    label={t("mobile.cancel")}
                    onPress={() => setRevoking(null)}
                  />
                </View>
              </View>
            ) : null}
          </Row>
        );
      })}
      <FormError errors={formErrorsOf(set.error)} />
    </Section>
  );
}
