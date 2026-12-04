// SPDX-License-Identifier: AGPL-3.0-only
// A person's picture, or the generated avatar (P3.3, ADR 0061): the picture
// the API put on the PersonSummary (only for people the viewer sees, and
// only where the viewer may see it), otherwise initials on a colour from
// the person's ID (avatarFor, shared with the app). Decorative: the name is
// always shown next to it, so it has no alternative text of its own.

import { avatarFor, type Exactly, type PersonSummary } from "@clubadmin/shared";

/** Pixel sizes: lists (ADR 0059's compact rows), headers, the profile. */
const SIZES = { xs: 20, sm: 28, md: 40, lg: 96 } as const;
export type PersonAvatarSize = keyof typeof SIZES;

export interface PersonAvatarProps<P extends PersonSummary> {
  person: Exactly<PersonSummary, P>;
  size?: PersonAvatarSize;
}

export function PersonAvatar<P extends PersonSummary>({
  person,
  size = "sm",
}: PersonAvatarProps<P>) {
  const px = SIZES[size];
  const picture = person.picture;
  if (picture) {
    // 64 px images for list sizes, 192 for the profile (sharp on high-density screens).
    const src = px <= 40 ? picture.small : picture.medium;
    return (
      <img
        src={src}
        srcSet={
          px <= 40
            ? `${picture.small} 1x, ${picture.medium} 2x`
            : `${picture.medium} 1x, ${picture.large} 2x`
        }
        alt=""
        aria-hidden="true"
        width={px}
        height={px}
        loading="lazy"
        decoding="async"
        className="shrink-0 rounded-full bg-surface object-cover"
        style={{ width: px, height: px }}
        data-picture-id={picture.id}
      />
    );
  }
  const avatar = avatarFor(person);
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none"
      style={{
        width: px,
        height: px,
        background: avatar.background,
        color: avatar.foreground,
        fontSize: Math.round(px * 0.4),
      }}
      data-avatar="generated"
    >
      {avatar.initials}
    </span>
  );
}
