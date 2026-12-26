// SPDX-License-Identifier: AGPL-3.0-only
// An invitation on the landing pages of a link and of a code: the club, and
// what accepting gives (P1.15 A4: the groups, each with its role, and the
// club role), in the club's language with English below.
import type { InvitationLookup } from "@laganda/shared";

import { InClubLanguage } from "./in-club-language.tsx";
import { roleName } from "./roles.ts";

export function InvitationText({ invitation }: { invitation: InvitationLookup }) {
  const club = invitation.clubName;
  return (
    <InClubLanguage clubLocale={invitation.clubLocale}>
      {(t, locale, first) => (
        <>
          {first ? (
            <h1 className="text-2xl font-semibold" data-testid="invitation-club">
              {t("joinLanding.title", { club })}
            </h1>
          ) : (
            <h2 className="text-lg font-semibold">{t("joinLanding.title", { club })}</h2>
          )}
          <p>{t("joinLanding.intro", { club })}</p>
          {invitation.acceptableFrom ? (
            // An operator's invitation waits while the club has a manager (P3.26).
            <p data-testid={first ? "invitation-waits" : undefined}>
              {t("joinLanding.waits", {
                date: new Intl.DateTimeFormat(locale, {
                  dateStyle: "long",
                  timeZone: "UTC",
                }).format(new Date(invitation.acceptableFrom)),
              })}
            </p>
          ) : null}
          {invitation.groups.length === 0 && !invitation.clubRole ? null : (
            <div className="space-y-1" data-testid={first ? "invitation-gifts" : undefined}>
              <p className="font-semibold">{t("joinLanding.gives")}</p>
              <ul className="list-disc pl-5">
                {invitation.groups.map((g) => (
                  <li key={g.groupId} data-testid={first ? "invitation-gift-group" : undefined}>
                    {t("joinLanding.groupAs", {
                      group: g.groupName,
                      role: roleName(t, locale, { ...g.role, scope: "group" }),
                    })}
                  </li>
                ))}
                {invitation.clubRole ? (
                  <li data-testid={first ? "invitation-gift-role" : undefined}>
                    {t("joinLanding.clubRole", {
                      role: roleName(t, locale, { ...invitation.clubRole, scope: "club" }),
                    })}
                  </li>
                ) : null}
              </ul>
            </div>
          )}
        </>
      )}
    </InClubLanguage>
  );
}
