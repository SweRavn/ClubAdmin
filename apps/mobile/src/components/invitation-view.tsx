// SPDX-License-Identifier: AGPL-3.0-only
// An invitation in the app (P3.2, #17): looked up first (the club, the
// groups and roles it gives), then accepted; someone not signed in signs in
// first. The secret is never stored (the lookup is left out of the
// persisted cache).
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { type InvitationSecret, useAcceptInvitation, useInvitationLookup } from "../api/joining.ts";
import { appConfig } from "../config.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { FormError, formErrorsOf, useOnline } from "./form.tsx";
import { useRoleTexts } from "./roles.ts";
import { Banner, Body, Button, EmptyState, Loading, Muted } from "./ui.tsx";

export function InvitationView({ secret }: { secret: InvitationSecret }) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const texts = useRoleTexts();
  const online = useOnline();
  const { status, signIn } = useSession();
  const lookup = useInvitationLookup(secret);
  const accept = useAcceptInvitation();
  const [signingIn, setSigningIn] = useState(false);
  if (lookup.isError)
    return (
      <View testID="invitation-invalid">
        <EmptyState title={t("joinLanding.invalid")} />
      </View>
    );
  if (!lookup.data) return <Loading label={t("common.loading")} />;
  const invitation = lookup.data;
  const join = () =>
    accept.mutate(secret, {
      onSuccess: (result) => router.replace(`/clubs/${result.clubId}`),
    });
  const signInAndJoin = async () => {
    // Development builds without Zitadel sign in with a persona on the login
    // screen; the link is opened again afterwards.
    if (!appConfig.authClientId) {
      router.push("/login");
      return;
    }
    setSigningIn(true);
    try {
      if ((await signIn()) === "success") join();
    } catch {
      // The login failed or was interrupted: the button stays to try again.
    } finally {
      setSigningIn(false);
    }
  };
  const roleName = (
    role: { templateKey: string | null; names: Record<string, string> | null },
    scope: "club" | "group",
  ) => texts.roleName({ scope, templateKey: role.templateKey, names: role.names });
  return (
    <View style={{ gap: theme.layout.sections }} testID="invitation">
      <View style={{ gap: theme.space(1) }}>
        <Body style={{ fontWeight: "700", fontSize: theme.type.title }} testID="invitation-club">
          {t("joinLanding.title", { club: invitation.clubName })}
        </Body>
        <Muted>{t("joinLanding.intro", { club: invitation.clubName })}</Muted>
      </View>
      {invitation.groups.length > 0 || invitation.clubRole ? (
        <View style={{ gap: theme.space(1) }}>
          <Body style={{ fontWeight: "600" }}>{t("joinLanding.gives")}</Body>
          {invitation.groups.map((g) => (
            <Body key={g.groupId}>
              {t("joinLanding.groupAs", { group: g.groupName, role: roleName(g.role, "group") })}
            </Body>
          ))}
          {invitation.clubRole ? (
            <Body>
              {t("joinLanding.clubRole", { role: roleName(invitation.clubRole, "club") })}
            </Body>
          ) : null}
        </View>
      ) : null}
      {accept.isSuccess && accept.data.alreadyMember ? (
        <Banner>{t("pending.joined")}</Banner>
      ) : null}
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {invitation.acceptableFrom ? (
        <Banner testID="invitation-waits">
          {t("joinLanding.waits", {
            date: format.dateTime(new Date(invitation.acceptableFrom), {
              dateStyle: "long",
              timeZone: "UTC",
            }),
          })}
        </Banner>
      ) : status === "signedIn" ? (
        <Button
          label={t("joinLanding.accept", { club: invitation.clubName })}
          onPress={join}
          busy={accept.isPending}
          disabled={!online}
          testID="invitation-accept"
        />
      ) : (
        <>
          <Muted>{t("joinLanding.login")}</Muted>
          <Button
            label={t("joinLanding.accept", { club: invitation.clubName })}
            onPress={() => void signInAndJoin()}
            busy={signingIn || accept.isPending}
            disabled={!online}
            testID="invitation-sign-in"
          />
        </>
      )}
      <FormError errors={formErrorsOf(accept.error)} />
    </View>
  );
}
