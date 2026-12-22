// SPDX-License-Identifier: AGPL-3.0-only
// Landing page of an invitation link (P1.1): which club it is for, then log
// in or sign up and accept. The token stays in the path; the API stores only
// its hash.
import { getTranslations } from "next-intl/server";

import { FormError } from "../../../components/form-error.tsx";
import { InvitationChallenge } from "../../../components/invitation-challenge.tsx";
import { InvitationGifts } from "../../../components/invitation-gifts.tsx";
import { JoinActions } from "../../../components/join-actions.tsx";
import { lookupInvitation } from "../../../server/data.ts";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("invitations.title"), robots: { index: false } };
}

export default async function JoinPage({ params, searchParams }: Props) {
  const [{ token }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const proof = typeof query.proof === "string" ? query.proof : undefined;
  const answer = token.length <= 100 ? await lookupInvitation(token, "token", proof) : null;
  const invitation = answer?.state === "found" ? answer.invitation : null;
  const here = `/join/${encodeURIComponent(token)}`;
  return (
    <main id="main" className="mx-auto w-full max-w-lg flex-1 space-y-4 px-4 py-8">
      {answer?.state === "challenge" ? (
        <>
          <h1 className="text-2xl font-semibold">{t("invitations.title")}</h1>
          <InvitationChallenge challenge={answer.challenge} here={here} proof={proof} />
        </>
      ) : invitation === null ? (
        <>
          <h1 className="text-2xl font-semibold">{t("invitations.title")}</h1>
          <p role="alert" data-testid="invitation-invalid">
            {t("joinLanding.invalid")}
          </p>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold" data-testid="invitation-club">
            {t("joinLanding.title", { club: invitation.clubName })}
          </h1>
          <p>{t("joinLanding.intro", { club: invitation.clubName })}</p>
          <InvitationGifts invitation={invitation} />
          <FormError code={query.error} />
          <JoinActions clubName={invitation.clubName} here={here} secret={{ token }} />
        </>
      )}
    </main>
  );
}
