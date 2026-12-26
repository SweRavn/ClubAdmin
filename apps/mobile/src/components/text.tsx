// SPDX-License-Identifier: AGPL-3.0-only
// The app's Text and TextInput: React Native's in the app's typeface
// (docs/graphic-profile.md). Lint keeps React Native's own out of the rest of
// the app. `fontWeight` chooses the font file. Letters and signs the typeface
// lacks (Greek, Cyrillic, Arabic, emoji) come from the phone's own fonts.

import { type ComponentPropsWithRef, createContext, useContext } from "react";
import {
  StyleSheet,
  // eslint-disable-next-line no-restricted-imports -- the one place that wraps them
  Text as NativeText,
  // eslint-disable-next-line no-restricted-imports -- the one place that wraps them
  TextInput as NativeTextInput,
} from "react-native";

import { FONT_FAMILY, fontWeightOf, useFontWeight } from "../theme.ts";

const styles = StyleSheet.create({ font: { fontFamily: FONT_FAMILY } });

/** Only with bold text: a text in a text has its parent's weight, unless it sets its own. */
const InsideText = createContext(false);

export function Text({ style, ...props }: ComponentPropsWithRef<typeof NativeText>) {
  const weight = useFontWeight();
  const inside = useContext(InsideText);
  if (!weight.bold) return <NativeText {...props} style={[styles.font, style]} />;
  const own = StyleSheet.flatten(style)?.fontWeight;
  const bolder = own == null && inside ? null : { fontWeight: weight.of(fontWeightOf(own)) };
  return (
    <InsideText.Provider value={true}>
      <NativeText {...props} style={[styles.font, style, bolder]} />
    </InsideText.Provider>
  );
}

export function TextInput({ style, ...props }: ComponentPropsWithRef<typeof NativeTextInput>) {
  const weight = useFontWeight();
  const bolder = weight.bold
    ? { fontWeight: weight.of(fontWeightOf(StyleSheet.flatten(style)?.fontWeight)) }
    : null;
  return <NativeTextInput {...props} style={[styles.font, style, bolder]} />;
}

/** Is something being typed? */
export function isTyping(): boolean {
  return NativeTextInput.State.currentlyFocusedInput() !== null;
}
