// SPDX-License-Identifier: AGPL-3.0-only
// What people see once something is saved, and the copy button (ADR 0055, rules 10 and 11).
import { withFallback } from "@laganda/i18n";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { setStringAsync } from "expo-clipboard";
import type { ReactNode } from "react";
import { AccessibilityInfo, Text } from "react-native";
import { IntlProvider } from "use-intl";

import { Copyable } from "./copy-button.tsx";
import { EditButton, SaveButton } from "./form.tsx";

const wrap = (node: ReactNode) => (
  <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
    {node}
  </IntlProvider>
);

const announce = jest
  .spyOn(AccessibilityInfo, "announceForAccessibility")
  .mockImplementation(() => undefined);
beforeEach(() => announce.mockClear());

const nothing = () => undefined;

describe("SaveButton", () => {
  const button = (changed: boolean, saved: boolean, busy = false) =>
    wrap(
      <SaveButton
        label="Spara"
        changed={changed}
        saved={saved}
        busy={busy}
        onPress={nothing}
        testID="save"
      />,
    );

  it("marks and reads out a save once, until something is changed again", () => {
    render(button(true, false));
    expect(screen.queryByTestId("save-saved")).toBeNull();
    screen.rerender(button(true, false, true));
    screen.rerender(button(false, true));
    expect(screen.getByText("✓ Sparat")).toBeTruthy();
    expect(announce.mock.calls).toEqual([["Sparat"]]);
    screen.rerender(button(true, true));
    expect(screen.queryByTestId("save-saved")).toBeNull();
  });

  it("says nothing when it was not saved", () => {
    render(button(true, false, true));
    screen.rerender(button(true, false));
    expect(screen.queryByTestId("save-saved")).toBeNull();
    expect(announce).not.toHaveBeenCalled();
  });
});

describe("EditButton", () => {
  it("has the mark beside it when its editor was saved", () => {
    render(wrap(<EditButton label="Ändra" saved onPress={nothing} testID="edit" />));
    expect(screen.getByTestId("edit-saved")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("Sparat");
  });
});

describe("Copyable", () => {
  it("copies the text, says so and goes back to what it was", async () => {
    jest.useFakeTimers();
    render(
      wrap(
        <Copyable text="1234567" what="OCR-nummer">
          <Text>1234567</Text>
        </Copyable>,
      ),
    );
    const button = screen.getByLabelText("Kopiera OCR-nummer");
    await act(async () => {
      fireEvent.press(button);
      await Promise.resolve();
    });
    expect(setStringAsync).toHaveBeenCalledWith("1234567");
    expect(announce).toHaveBeenCalledWith("Kopierad");
    expect(screen.getByLabelText("Kopierad")).toBeTruthy();
    act(() => jest.advanceTimersByTime(3000));
    expect(screen.getByLabelText("Kopiera OCR-nummer")).toBeTruthy();
    jest.useRealTimers();
  });
});
