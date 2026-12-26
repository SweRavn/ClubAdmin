// SPDX-License-Identifier: AGPL-3.0-only
// A person's picture, or the generated avatar (P3.3, ADR 0061): the picture
// the API put on the PersonSummary (only for people the viewer sees, and
// only where the viewer may see it), otherwise initials on a colour from
// the person's ID (avatarFor, shared with the app). Decorative: the name is
// always shown next to it, so it has no alternative text of its own.

import { type AVATAR_COLORS, avatarFor, type Exactly, type PersonSummary } from "@laganda/shared";

/**
 * Pixel sizes: lists (ADR 0059's compact rows), headers, the profile. As
 * classes, never inline styles (the CSP has no 'unsafe-inline' for styles).
 */
const SIZES = {
  xs: { px: 20, className: "size-5 text-[8px]" },
  sm: { px: 28, className: "size-7 text-[11px]" },
  md: { px: 40, className: "size-10 text-base" },
  lg: { px: 96, className: "size-24 text-4xl" },
} as const;
export type PersonAvatarSize = keyof typeof SIZES;

/** The generated avatar's backgrounds (AVATAR_COLORS) as literal classes for Tailwind. */
export const AVATAR_BACKGROUND_CLASSES: Record<(typeof AVATAR_COLORS)[number], string> = {
  "#1d4ed8": "bg-[#1d4ed8]",
  "#0f766e": "bg-[#0f766e]",
  "#b45309": "bg-[#b45309]",
  "#7c3aed": "bg-[#7c3aed]",
  "#be123c": "bg-[#be123c]",
  "#15803d": "bg-[#15803d]",
  "#0369a1": "bg-[#0369a1]",
  "#a21caf": "bg-[#a21caf]",
  "#c2410c": "bg-[#c2410c]",
  "#4338ca": "bg-[#4338ca]",
  "#047857": "bg-[#047857]",
  "#9f1239": "bg-[#9f1239]",
};

export interface PersonAvatarProps<P extends PersonSummary> {
  person: Exactly<PersonSummary, P>;
  size?: PersonAvatarSize;
}

export function PersonAvatar<P extends PersonSummary>({
  person,
  size = "sm",
}: PersonAvatarProps<P>) {
  const { px, className } = SIZES[size];
  const picture = person.picture;
  if (picture) {
    // 64 px images for list sizes, 192 for the profile (sharp on high-density screens).
    const src = px <= 40 ? picture.small : picture.medium;
    return (
      <img
        src={src}
        srcSet={
          // Up to 32 px the 64 px image is sharp there too; its long address once is enough.
          px <= 32
            ? undefined
            : px <= 40
              ? `${picture.small} 1x, ${picture.medium} 2x`
              : `${picture.medium} 1x, ${picture.large} 2x`
        }
        alt=""
        aria-hidden="true"
        width={px}
        height={px}
        loading="lazy"
        decoding="async"
        className={`${className} shrink-0 rounded-full bg-surface object-cover`}
        data-picture-id={picture.id}
      />
    );
  }
  const avatar = avatarFor(person);
  return (
    <span
      aria-hidden="true"
      className={`${className} ${AVATAR_BACKGROUND_CLASSES[avatar.background]} inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none text-white`}
      data-avatar="generated"
    >
      {avatar.initials}
    </span>
  );
}
