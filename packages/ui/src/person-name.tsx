// SPDX-License-Identifier: AGPL-3.0-only
// The only way the web app shows a person's name (ADR 0022). It takes a
// PersonSummary, which only the API's PersonPresenter produces: people the
// viewer may not see never reach the page, and protected people carry the
// flag that shows the icon. The text comes from personLabel
// (packages/shared), shared with the mobile app.

import { type Exactly, personLabel, type PersonSummary } from "@laganda/shared";
import type { ReactNode } from "react";

import { TextLink } from "./links.tsx";
import { PersonAvatar, type PersonAvatarSize } from "./person-avatar.tsx";
import { ProtectedBadge } from "./protected-badge.tsx";

export { personLabel };

export interface PersonNameProps<P extends PersonSummary> {
  person: Exactly<PersonSummary, P>;
  /** Link to the person's profile. */
  href?: string;
  /** The translated protected-identity tooltip; the icon shows when the person is protected. */
  protectedLabel: string;
  /** The picture or generated avatar before the name (P3.3): lists, headers. */
  avatar?: PersonAvatarSize;
  children?: ReactNode;
}

export function PersonName<P extends PersonSummary>({
  person,
  href,
  protectedLabel,
  avatar,
  children,
}: PersonNameProps<P>) {
  const name = personLabel(person);
  return (
    <span className="inline-flex items-center gap-1.5" data-person-id={person.id}>
      {avatar ? <PersonAvatar person={person} size={avatar} /> : null}
      {href ? (
        <TextLink href={href} className="font-medium">
          {name}
        </TextLink>
      ) : (
        <span className="font-medium">{name}</span>
      )}
      {person.protected ? <ProtectedBadge label={protectedLabel} /> : null}
      {children}
    </span>
  );
}
