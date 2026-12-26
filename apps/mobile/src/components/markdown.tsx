// SPDX-License-Identifier: AGPL-3.0-only
// The shared Markdown subset (P2.3, ADR 0053) as native text: the tree from
// @laganda/shared, never HTML. Links (https or mailto, checked by the
// parser) open outside the app. Headings and, for governing documents
// (`settings`), settings markers (P2.4), shown as their marked value.
import { type MarkdownInline, parseMarkdown } from "@laganda/shared";
import { Fragment, type ReactNode } from "react";
import { Linking, View } from "react-native";

import { useTheme } from "../theme.ts";
import { Text } from "./text.tsx";

function Inline({ nodes }: { nodes: readonly MarkdownInline[] }): ReactNode {
  const theme = useTheme();
  return nodes.map((n, i) => {
    switch (n.type) {
      case "text":
        return n.text;
      case "break":
        return "\n";
      case "strong":
        return (
          <Text key={i} style={{ fontWeight: "700" }}>
            <Inline nodes={n.children} />
          </Text>
        );
      case "em":
        return (
          <Text key={i} style={{ fontStyle: "italic" }}>
            <Inline nodes={n.children} />
          </Text>
        );
      case "link":
        return (
          <Text
            key={i}
            accessibilityRole="link"
            onPress={() => void Linking.openURL(n.href)}
            style={{ color: theme.colors.accent, textDecorationLine: "underline" }}
          >
            <Inline nodes={n.children} />
          </Text>
        );
      case "setting":
        return (
          <Text key={i} style={{ fontWeight: "600", backgroundColor: theme.colors.accentSoft }}>
            {n.value}
          </Text>
        );
    }
  });
}

export function Markdown({
  source,
  testID,
  settings = false,
  size,
  picture,
}: {
  source: string;
  testID?: string;
  /** Larger text than the app's ordinary, for what is read at a distance. */
  size?: number;
  /** Show settings markers (governing documents). */
  settings?: boolean;
  /**
   * The text can have pictures of its own (ADR 0088): shows one, with what the
   * text says that it shows. Null: it is not there for this reader.
   */
  picture?: (id: string, alt: string) => ReactNode;
}) {
  const theme = useTheme();
  const heading = { 1: theme.type.h1, 2: theme.type.title, 3: theme.type.h2 } as const;
  const fontSize = size ?? theme.type.body;
  const text = { color: theme.colors.fg, fontSize, lineHeight: fontSize + 6 };
  return (
    <View style={{ gap: theme.space(2) }} testID={testID}>
      {parseMarkdown(source, { settings, pictures: Boolean(picture) }).map((block, i) =>
        block.type === "picture" ? (
          <Fragment key={i}>{picture?.(block.id, block.alt)}</Fragment>
        ) : block.type === "heading" ? (
          <Text
            key={i}
            accessibilityRole="header"
            style={{
              ...text,
              fontSize: heading[block.level],
              lineHeight: heading[block.level] + 6,
              fontWeight: "700",
            }}
          >
            <Inline nodes={block.children} />
          </Text>
        ) : block.type === "paragraph" ? (
          <Text key={i} style={text}>
            <Inline nodes={block.children} />
          </Text>
        ) : (
          <View key={i} style={{ gap: theme.space(1) }}>
            {block.items.map((item, j) => (
              <Text key={j} style={text}>
                {block.ordered ? `${j + 1}. ` : "• "}
                <Inline nodes={item} />
              </Text>
            ))}
          </View>
        ),
      )}
    </View>
  );
}
