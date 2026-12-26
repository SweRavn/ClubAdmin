// SPDX-License-Identifier: AGPL-3.0-only
// One row of a group's roster, rendered by the server page and by the
// client list alike.

import type { GroupFunction, PersonSummary } from "@laganda/shared";
import { PersonName, RoleBadge } from "@laganda/ui";
import type { ReactNode } from "react";

export interface RosterTexts {
  protectedTooltip: string;
  functions: Record<GroupFunction, string>;
  /** For a function a newer API added (ADR 0029). */
  otherFunction: string;
  /** A guest of the group (P2.10): takes part, takes no place. */
  guest: string;
  /** "Change role" (P3.33), for those who manage the members. */
  changeRole?: string;
}

export function RosterEntry({
  entry,
  clubId,
  texts,
  details,
  children,
}: {
  entry: { person: PersonSummary; functions: GroupFunction[]; guest?: boolean | undefined };
  clubId: string;
  texts: RosterTexts;
  /** The activity profile's details about the member (P3.23), as text. */
  details?: string | undefined;
  /** What one can do with the member, after the name and roles. */
  children?: ReactNode;
}) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <PersonName
        avatar="xs"
        person={entry.person}
        href={`/people/${entry.person.id}?clubId=${clubId}`}
        protectedLabel={texts.protectedTooltip}
      />
      {entry.guest ? (
        <RoleBadge tone="neutral" label={texts.guest} />
      ) : (
        entry.functions.map((fn) => (
          <RoleBadge
            key={fn}
            tone={fn === "member" ? "neutral" : "accent"}
            label={texts.functions[fn] ?? texts.otherFunction}
          />
        ))
      )}
      {details ? (
        <span className="text-sm text-muted" data-testid="member-details-text">
          {details}
        </span>
      ) : null}
      {children}
    </span>
  );
}
