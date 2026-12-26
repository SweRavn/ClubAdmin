// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Switches the current club (from GET /me/clubs). The web app remembers the
// last club per user.

import { Menu } from "./menu.tsx";

export interface ClubSwitcherProps {
  clubs: readonly { id: string; name: string; href: string }[];
  currentId: string | null;
  /** Accessible name, e.g. "Club: IK Norrbacka". */
  label: string;
  /** Shown when there is no current club. */
  placeholder: string;
  /** A visible label before the club's name (P2.7b), e.g. "Förening:". */
  prefix?: string;
  /**
   * The first entry, "Alla föreningar": the menu without a club. It changes
   * what is remembered, so it posts a form of the page. Current when no club is.
   */
  all?: { label: string; form: string };
  /** The current club's logo (ADR 0092), before its name, which says what it is. */
  logo?: string | undefined;
}

export function ClubSwitcher({
  clubs,
  currentId,
  label,
  placeholder,
  prefix,
  all,
  logo,
}: ClubSwitcherProps) {
  const current = clubs.find((c) => c.id === currentId);
  return (
    <Menu
      label={label}
      testId="club-switcher"
      trigger={
        <span className="flex min-w-0 items-center gap-2">
          {logo ? (
            <img
              src={logo}
              alt=""
              className="size-6 shrink-0 object-contain"
              data-testid="club-logo"
            />
          ) : null}
          <span className="truncate">
            {prefix ? <span className="text-muted">{prefix} </span> : null}
            <span data-testid="club-switcher-current">{current?.name ?? placeholder}</span>
          </span>
        </span>
      }
      items={[
        ...(all
          ? [
              {
                kind: "submit" as const,
                key: "all",
                label: all.label,
                form: all.form,
                current: currentId === null,
              },
            ]
          : []),
        ...clubs.map((club) => ({
          kind: "link" as const,
          key: club.id,
          label: club.name,
          href: club.href,
          current: club.id === currentId,
        })),
      ]}
    />
  );
}
