// SPDX-License-Identifier: AGPL-3.0-only
// What someone does with an invitation they looked up (P1.1, P1.6b): log
// in or sign up (coming back here), complete the profile (coming back
// here), then accept. The link token or code stays in `here`.
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getMyProfile, getSession } from "../server/data.ts";
import { langParam } from "../server/invitation-path.ts";
import { ActionForm, buttonClass } from "./action-form.tsx";
import { WithEnglish } from "./in-club-language.tsx";

export async function JoinActions({
  clubName,
  clubLocale,
  here,
  secret,
}: {
  clubName: string;
  /** Goes with the links, so that the login is in the invitation's language. */
  clubLocale: string | null | undefined;
  /** This page, with the token or code. */
  here: string;
  secret: { token: string } | { code: string };
}) {
  const [t, session] = await Promise.all([getTranslations(), getSession()]);
  const lang = langParam(clubLocale);
  if (!session) {
    return (
      <LinkButton
        href={`/login?returnTo=${encodeURIComponent(here)}${lang}`}
        look="primary"
        data-testid="login-to-accept"
      >
        <WithEnglish text={(tr) => tr("joinLanding.login")} />
      </LinkButton>
    );
  }
  const profile = await getMyProfile();
  if (!profile.complete) {
    return (
      <div className="space-y-2">
        <p>{t("joinLanding.completeProfile")}</p>
        <LinkButton
          href={`/me/profile?next=${encodeURIComponent(here)}${lang}`}
          look="primary"
          data-testid="complete-profile-to-accept"
        >
          {t("profileForm.title")}
        </LinkButton>
      </div>
    );
  }
  return (
    <ActionForm action="accept-invitation" back={here}>
      {"token" in secret ? (
        <input type="hidden" name="token" value={secret.token} />
      ) : (
        <input type="hidden" name="code" value={secret.code} />
      )}
      <button type="submit" className={buttonClass} data-testid="accept-invitation">
        {t("joinLanding.accept", { club: clubName })}
      </button>
    </ActionForm>
  );
}
