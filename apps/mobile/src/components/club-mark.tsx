// SPDX-License-Identifier: AGPL-3.0-only
// The mark in a club's look (P3.32, ADR 0092): the same drawings as on the
// web, drawn with react-native-svg, and the club's own logo when it has one.
// Decorative: the club's name is next to it. The logo is kept on the phone by
// its ID (its link changes every day), so it is there without a network.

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
import { Image } from "expo-image";
import { useState } from "react";
import Svg, { G, Path, Rect } from "react-native-svg";

import type { MyClub } from "../api/queries.ts";

export type Look = NonNullable<MyClub["club"]["look"]>;

const PRODUCT: LookBase = { variant: "general", primaryColour: null, accentColour: null };
const hidden = { accessible: false, importantForAccessibility: "no-hide-descendants" } as const;

export function BrandMark({ look, size = 28 }: { look?: LookBase | null; size?: number }) {
  const base = look ?? PRODUCT;
  const { motif } = drawingOf(base.variant);
  const { tile, leg } = markColours(base);
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      {...hidden}
      testID={`brand-mark-${base.variant}`}
    >
      <Rect width={64} height={64} rx={TILE_RADIUS} fill={tile} />
      <G transform={motif.length > 0 ? MARK_WITH_MOTIF : MARK_ALONE}>
        <Path d={MARK_LEG} fill={leg} />
        <Path d={MARK_L} fill="#ffffff" />
      </G>
      <G transform={MOTIF_PLACE}>
        {motif.map((shape) => {
          const colour = shape.cut ? tile : "#ffffff";
          return shape.line ? (
            <Path
              key={shape.d}
              d={shape.d}
              fill="none"
              stroke={colour}
              strokeWidth={shape.line}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            <Path key={shape.d} d={shape.d} fill={colour} />
          );
        })}
      </G>
    </Svg>
  );
}

/** The club's logo, else the mark in the club's look. */
export function ClubMark({ look, size = 28 }: { look?: Look | null | undefined; size?: number }) {
  const logo = look?.logo;
  const [failed, setFailed] = useState<string | null>(null);
  if (!logo || failed === logo.id) return <BrandMark look={look ?? null} size={size} />;
  return (
    <Image
      source={{ uri: logo.small, cacheKey: `club-logo:${logo.id}` }}
      recyclingKey={logo.id}
      cachePolicy="disk"
      contentFit="contain"
      transition={0}
      onError={() => setFailed(logo.id)}
      {...hidden}
      style={{ width: size, height: size }}
      testID={`club-logo-${logo.id}`}
    />
  );
}
