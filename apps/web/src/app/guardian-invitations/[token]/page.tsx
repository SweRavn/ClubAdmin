// SPDX-License-Identifier: AGPL-3.0-only
// Landing page of a guardian invitation link (P1.3): who invites to what,
// then log in or sign up and accept. Expired, revoked and used links say so
// without revealing whom they were for. The token stays in the path; the API
// stores only its hash.
import { enumKey } from "@laganda/i18n";
import { isLinkedGuardianshipKind } from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../components/action-form.tsx";
import { FormError } from "../../../components/form-error.tsx";
import { InClubLanguage, WithEnglish } from "../../../components/in-club-language.tsx";
import { getSession, lookupGuardianInvitation } from "../../../server/data.ts";
import { langParam } from "../../../server/invitation-path.ts";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("family.landing.title"), robots: { index: false } };
}

export default async function GuardianInvitationPage({ params, searchParams }: Props) {
  const [{ token }, query, t, session] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getSession(),
  ]);
  const invitation =
    token.length >= 20 && token.length <= 200 ? await lookupGuardianInvitation(token) : null;
  const here = `/guardian-invitations/${encodeURIComponent(token)}`;
  return (
    <main id="main" className="mx-auto w-full max-w-lg flex-1 space-y-4 px-4 py-8">
      {invitation === null ? (
        <>
          <h1 className="text-2xl font-semibold">{t("family.landing.title")}</h1>
          <p role="alert" data-testid="guardian-invitation-invalid">
            {t("family.landing.invalid")}
          </p>
        </>
      ) : (
        <>
          <InClubLanguage clubLocale={invitation.clubLocale}>
            {(text, _locale, first) => (
              <>
                {first ? (
                  <h1 className="text-2xl font-semibold">{text("family.landing.title")}</h1>
                ) : (
                  <h2 className="text-lg font-semibold">{text("family.landing.title")}</h2>
                )}
                <p data-testid={first ? "guardian-invitation" : undefined}>
                  {text("family.landing.intro", {
                    hasInviter: invitation.inviterName ? "yes" : "no",
                    inviter: invitation.inviterName ?? "",
                    hasWard: invitation.wardGivenName ? "yes" : "no",
                    ward: invitation.wardGivenName ?? "",
                    kind: text(enumKey("guardianKinds", invitation.kind)),
                  })}
                </p>
                {isLinkedGuardianshipKind(invitation.kind) ? (
                  <p className="text-sm">
                    {text("family.landing.rights", {
                      rights: invitation.rights
                        .map((r) => text(enumKey("guardianRights", r)))
                        .join(", "),
                    })}
                  </p>
                ) : null}
                <p className="text-sm text-muted">{text("family.landing.email")}</p>
              </>
            )}
          </InClubLanguage>
          <FormError code={query.error} />
          {session ? (
            <ActionForm action="accept-guardian-invitation" back={here}>
              <input type="hidden" name="token" value={token} />
              <button
                type="submit"
                className={buttonClass}
                data-testid="accept-guardian-invitation"
              >
                {t("family.landing.accept")}
              </button>
            </ActionForm>
          ) : (
            <div className="flex flex-wrap gap-2">
              <LinkButton
                href={`/login?returnTo=${encodeURIComponent(here)}${langParam(invitation.clubLocale)}`}
                look="primary"
                data-testid="login-to-accept"
              >
                <WithEnglish text={(tr) => tr("family.landing.login")} />
              </LinkButton>
            </div>
          )}
        </>
      )}
    </main>
  );
}
