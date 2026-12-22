// SPDX-License-Identifier: AGPL-3.0-only
// The invitation pages' check on suspicious traffic (S.1): solved by the
// browser, or a plain link without JavaScript (a small budget per hour).
import type { Challenge } from "@clubadmin/shared";
import { getTranslations } from "next-intl/server";

import { ChallengeGate } from "./challenge-gate.tsx";

export async function InvitationChallenge({
  challenge,
  here,
  proof,
}: {
  challenge: Challenge;
  here: string;
  proof: string | undefined;
}) {
  const t = await getTranslations();
  return (
    <>
      {proof === "none" ? (
        <p role="alert" data-testid="challenge-refused">
          {t("challenge.noScriptRefused")}
        </p>
      ) : null}
      <ChallengeGate
        challenge={challenge}
        here={here}
        retried={proof !== undefined}
        texts={{
          working: t("challenge.working"),
          retry: t("challenge.retry"),
          failed: t("challenge.failed"),
        }}
      />
      <noscript>
        <p>{t("challenge.noScript")}</p>
        <a
          href={`${here}${here.includes("?") ? "&" : "?"}proof=none`}
          className="underline"
          data-testid="challenge-noscript"
        >
          {t("challenge.noScriptContinue")}
        </a>
      </noscript>
    </>
  );
}
