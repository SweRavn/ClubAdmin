// SPDX-License-Identifier: AGPL-3.0-only
// Joining with a code (P1.6b), public: a code field (or /join?code=XXXX
// from a link), the club it is for, then log in or sign up, complete the
// profile and accept; the code stays in the return path throughout.
import { getTranslations } from "next-intl/server";

import { buttonClass, inputClass } from "../../components/action-form.tsx";
import { FormError } from "../../components/form-error.tsx";
import { InvitationChallenge } from "../../components/invitation-challenge.tsx";
import { InvitationText } from "../../components/invitation-text.tsx";
import { JoinActions } from "../../components/join-actions.tsx";
import { lookupInvitation } from "../../server/data.ts";
import { normalizedCode } from "../../server/invitation-path.ts";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("joinCode.title"), robots: { index: false } };
}

export default async function JoinWithCodePage({ searchParams }: Props) {
  const [query, t] = await Promise.all([searchParams, getTranslations()]);
  const code = typeof query.code === "string" ? normalizedCode(query.code) : "";
  const proof = typeof query.proof === "string" ? query.proof : undefined;
  const answer = code ? await lookupInvitation(code, "code", proof) : null;
  const invitation = answer?.state === "found" ? answer.invitation : null;
  const here = `/join?code=${encodeURIComponent(code)}`;
  return (
    <main id="main" className="mx-auto w-full max-w-lg flex-1 space-y-4 px-4 py-8">
      {invitation ? null : <h1 className="text-2xl font-semibold">{t("joinCode.title")}</h1>}
      {invitation ? (
        <>
          <InvitationText invitation={invitation} />
          <FormError code={query.error} />
          {invitation.acceptableFrom ? null : (
            <JoinActions
              clubLocale={invitation.clubLocale}
              clubName={invitation.clubName}
              here={here}
              secret={{ code }}
            />
          )}
        </>
      ) : answer?.state === "challenge" ? (
        <InvitationChallenge challenge={answer.challenge} here={here} proof={proof} />
      ) : (
        <>
          <p>{t("joinCode.intro")}</p>
          {code ? (
            <p role="alert" data-testid="invitation-invalid">
              {t("joinLanding.invalid")}
            </p>
          ) : null}
          <form method="get" action="/join" className="space-y-2" data-testid="join-code-form">
            <label className="block space-y-1">
              <span className="text-sm">{t("onboarding.code")}</span>
              <input
                name="code"
                required
                defaultValue={code}
                autoComplete="off"
                autoCapitalize="characters"
                className={inputClass}
                data-testid="join-code"
              />
            </label>
            <button type="submit" className={buttonClass} data-testid="join-code-submit">
              {t("joinCode.lookUp")}
            </button>
          </form>
        </>
      )}
    </main>
  );
}
