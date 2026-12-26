// SPDX-License-Identifier: AGPL-3.0-only
// The pitch (P3.22): a drawing of the sport's lines and the positions at
// their places, one's own goal at the bottom. Each position is a button of
// at least 48 pt with the player's name, number and time; a screen reader
// reads them as a list from one's own goal outwards.

import { type MatchFormationCopy, type PitchDrawing, pitchDrawing } from "@laganda/shared";
import type { ReactNode } from "react";
import { memo, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";

import { useTheme } from "../theme.ts";
import { Text } from "./text.tsx";

const Drawing = memo(function Drawing({
  drawing,
  width,
  color,
}: {
  drawing: PitchDrawing;
  width: number;
  color: string;
}) {
  const line = { stroke: color, strokeWidth: 0.6, fill: "none" } as const;
  return (
    <Svg
      width={width}
      height={(width * drawing.height) / 100}
      viewBox={`0 0 100 ${drawing.height}`}
    >
      {drawing.shapes.map((shape, index) => {
        switch (shape.type) {
          case "line": {
            const { type: _, thick, ...at } = shape;
            return <Line key={index} {...at} {...line} strokeWidth={thick ? 1.6 : 0.6} />;
          }
          case "circle":
            return <Circle key={index} cx={shape.cx} cy={shape.cy} r={shape.r} {...line} />;
          case "rect": {
            const { type: _, ...at } = shape;
            return <Rect key={index} {...at} {...line} />;
          }
          case "path":
            return <Path key={index} d={shape.d} {...line} />;
        }
      })}
    </Svg>
  );
});

export function MatchPitch({
  pitch,
  formation,
  renderPosition,
  onPressAt,
  testID,
}: {
  pitch: string;
  formation: Pick<MatchFormationCopy, "positions">;
  renderPosition: (position: MatchFormationCopy["positions"][number], width: number) => ReactNode;
  /** A tap beside the positions, as fractions of the pitch (the formation editor). */
  onPressAt?: (x: number, y: number) => void;
  testID?: string;
}) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const drawing = useMemo(() => pitchDrawing(pitch), [pitch]);
  const height = (width * drawing.height) / 100;
  const most = Math.max(1, ...rows(formation.positions));
  const itemWidth = Math.max(48, Math.min(96, width / most - 4));
  // Read from one's own goal outwards, left to right.
  const ordered = [...formation.positions].sort((a, b) => b.y - a.y || a.x - b.x);
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{
        width: "100%",
        aspectRatio: 100 / drawing.height,
        borderRadius: 8,
        backgroundColor: theme.colors.accentSoft,
      }}
      testID={testID}
    >
      {onPressAt ? (
        <Pressable
          accessible={false}
          onPress={(e) =>
            onPressAt(e.nativeEvent.locationX / width, e.nativeEvent.locationY / height)
          }
          style={{ position: "absolute", width: "100%", height: "100%" }}
          testID="pitch-surface"
        >
          <Drawing drawing={drawing} width={width} color={theme.colors.muted} />
        </Pressable>
      ) : (
        <View style={{ position: "absolute" }} accessible={false} pointerEvents="none">
          <Drawing drawing={drawing} width={width} color={theme.colors.muted} />
        </View>
      )}
      {ordered.map((p) => (
        <View
          key={p.id}
          pointerEvents="box-none"
          style={{
            position: "absolute",
            width: itemWidth,
            // Whole on the pitch also at its edges.
            left: Math.max(0, Math.min(width - itemWidth, p.x * width - itemWidth / 2)),
            top: Math.max(0, Math.min(height - MARK - 30, p.y * height - MARK / 2)),
            alignItems: "center",
          }}
        >
          {renderPosition(p, itemWidth)}
        </View>
      ))}
    </View>
  );
}

/** How many positions stand beside each other, per position. */
const rows = (positions: MatchFormationCopy["positions"]) =>
  positions.map((p) => positions.filter((q) => Math.abs(q.y - p.y) < 0.08).length);

const MARK = 48;

export function PositionButton({
  label,
  name,
  detail,
  accessibilityLabel,
  accessibilityHint,
  empty,
  selected,
  changed,
  mark = null,
  disabled,
  width,
  onPress,
  onLongPress,
  testID,
}: {
  /** In the circle: the jersey number, or the position when it is empty. */
  label: string;
  name: string;
  detail: ReactNode;
  accessibilityLabel: string;
  accessibilityHint?: string;
  empty: boolean;
  selected: boolean;
  /** Prepared in "several substitutions". */
  changed: boolean;
  /** Said of the one who has the position now ("Serves"). */
  mark?: string | null;
  disabled?: boolean;
  width: number;
  onPress: () => void;
  onLongPress?: () => void;
  testID: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={mark ? `${accessibilityLabel}, ${mark}` : accessibilityLabel}
      {...(accessibilityHint ? { accessibilityHint } : {})}
      accessibilityState={{ selected, disabled: Boolean(disabled) }}
      testID={testID}
      style={({ pressed }) => ({ width, alignItems: "center", opacity: pressed ? 0.6 : 1 })}
    >
      <View
        style={{
          width: MARK,
          height: MARK,
          borderRadius: MARK / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: empty ? theme.colors.surface : theme.colors.accent,
          borderWidth: selected || changed ? 4 : empty ? 1 : 0,
          borderStyle: empty || changed ? "dashed" : "solid",
          borderColor: selected || changed ? theme.colors.fg : theme.colors.border,
        }}
      >
        <Text
          maxFontSizeMultiplier={1.3}
          style={{
            color: empty ? theme.colors.fg : theme.colors.accentFg,
            fontSize: theme.type.body,
            fontWeight: "700",
          }}
        >
          {label}
        </Text>
      </View>
      <View
        style={{
          backgroundColor: theme.colors.surface,
          borderRadius: 4,
          paddingHorizontal: 3,
          maxWidth: width,
          alignItems: "center",
        }}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={{ color: theme.colors.fg, fontSize: theme.type.tiny, fontWeight: "600" }}
        >
          {name}
        </Text>
        {mark ? (
          <Text
            maxFontSizeMultiplier={1.3}
            style={{ color: theme.colors.accent, fontSize: theme.type.tiny, fontWeight: "700" }}
          >
            {mark}
          </Text>
        ) : null}
        {detail}
      </View>
    </Pressable>
  );
}
