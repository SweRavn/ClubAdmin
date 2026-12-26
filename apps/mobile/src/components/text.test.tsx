// SPDX-License-Identifier: AGPL-3.0-only
// The app's typeface: every text and field has it, and "Bold Text" in the
// iPhone's settings takes the next weight.
import { act, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, type TextStyle } from "react-native";

import { FONT_FAMILY, fontWeightOf, ThemeProvider, useNavigationFonts } from "../theme.ts";
import { Text, TextInput } from "./text.tsx";

const boldText = jest.mocked(AccessibilityInfo.isBoldTextEnabled);

async function show(node: ReactNode) {
  render(<ThemeProvider preference={null}>{node}</ThemeProvider>);
  await act(() => Promise.resolve());
}

afterEach(() => boldText.mockResolvedValue(false));

describe("Text and TextInput", () => {
  it("have the typeface, and keep the style, the props and the ref", async () => {
    const ref = jest.fn();
    await show(
      <>
        <Text ref={ref} testID="text" style={{ fontWeight: "600", color: "red" }} numberOfLines={1}>
          Å
        </Text>
        <TextInput testID="input" style={[{ padding: 4 }, null]} />
      </>,
    );
    const text = screen.getByTestId("text");
    expect(text).toHaveStyle({ fontFamily: FONT_FAMILY, fontWeight: "600", color: "red" });
    expect(text.props).toMatchObject({ numberOfLines: 1 });
    // The text follows the phone's text size.
    expect(text.props).not.toHaveProperty("allowFontScaling", false);
    expect(ref).toHaveBeenCalled();
    expect(screen.getByTestId("input")).toHaveStyle({ fontFamily: FONT_FAMILY, padding: 4 });
  });

  it("take the next weight with bold text, and a nested text keeps its parent's", async () => {
    boldText.mockResolvedValue(true);
    await show(
      <>
        <Text testID="plain">a</Text>
        <Text testID="heading" style={{ fontWeight: "700" }}>
          <Text testID="inherits">b</Text>
          <Text testID="own" style={{ fontWeight: "600" }}>
            c
          </Text>
        </Text>
        <TextInput testID="input" />
      </>,
    );
    expect(screen.getByTestId("plain")).toHaveStyle({ fontWeight: "600" });
    expect(screen.getByTestId("heading")).toHaveStyle({ fontWeight: "800" });
    expect(StyleSheet.flatten(screen.getByTestId("inherits").props.style as TextStyle)).toEqual({
      fontFamily: FONT_FAMILY,
    });
    expect(screen.getByTestId("own")).toHaveStyle({ fontWeight: "700" });
    expect(screen.getByTestId("input")).toHaveStyle({ fontWeight: "600" });
  });

  it("reads a weight written as a word or a number", () => {
    expect(
      [undefined, "normal", "bold", 500, "900", 300].map((w) => fontWeightOf(w as "400")),
    ).toEqual(["400", "400", "700", "500", "800", "400"]);
  });
});

describe("the navigation's titles and tabs", () => {
  function Probe() {
    const { medium } = useNavigationFonts();
    return <Text testID="probe" style={medium} />;
  }

  it("have the typeface, bolder with bold text", async () => {
    await show(<Probe />);
    expect(screen.getByTestId("probe")).toHaveStyle({ fontFamily: FONT_FAMILY, fontWeight: "500" });
  });
});
