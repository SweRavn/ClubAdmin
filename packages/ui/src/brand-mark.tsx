// SPDX-License-Identifier: AGPL-3.0-only
// The product's mark (docs/graphic-profile.md): an L whose foot is the bar of
// an A. With a club's look (ADR 0092) in the club's colours, with the picture
// of its variant in the corner. Decoration beside a name, so it has no text of
// its own. The drawings are the ones the app uses (packages/shared/src/look).

import {
  drawingOf,
  type LookBase,
  MARK_ALONE,
  MARK_L,
  MARK_LEG,
  MARK_WITH_MOTIF,
  markColours,
  MOTIF_PLACE,
  TILE_RADIUS,
} from "@laganda/shared";

const PRODUCT: LookBase = { variant: "general", primaryColour: null, accentColour: null };

export function BrandMark({
  className = "size-7",
  look,
}: {
  className?: string;
  look?: LookBase | null | undefined;
}) {
  const base = look ?? PRODUCT;
  const { motif } = drawingOf(base.variant);
  const { tile, leg } = markColours(base);
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={`shrink-0 ${className}`}>
      <rect width="64" height="64" rx={TILE_RADIUS} fill={tile} />
      <g transform={motif.length > 0 ? MARK_WITH_MOTIF : MARK_ALONE}>
        <path d={MARK_LEG} fill={leg} />
        <path d={MARK_L} fill="#fff" />
      </g>
      {motif.length > 0 ? (
        <g transform={MOTIF_PLACE}>
          {motif.map((shape) => {
            const colour = shape.cut ? tile : "#fff";
            return shape.line ? (
              <path
                key={shape.d}
                d={shape.d}
                fill="none"
                stroke={colour}
                strokeWidth={shape.line}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : (
              <path key={shape.d} d={shape.d} fill={colour} />
            );
          })}
        </g>
      ) : null}
    </svg>
  );
}
