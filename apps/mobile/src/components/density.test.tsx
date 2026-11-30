// SPDX-License-Identifier: AGPL-3.0-only
// The app's density (P3.1, ADR 0059): compact is the default, the touch
// target is 44 pt in both, sections fold away, and no screen sets a font
// size or the screen's spacing as a literal.
import fs from "node:fs";
import path from "node:path";

import { withFallback } from "@clubadmin/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert, Text } from "react-native";
import { IntlProvider } from "use-intl";

import { appSettings } from "../cache/settings.ts";
import { DensityProvider, themeFor, useDensity, useTheme } from "../theme.ts";
import { Row, Section } from "./ui.tsx";

const wrap = (node: ReactNode, initial?: "compact" | "comfortable") => (
  <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
    <DensityProvider {...(initial ? { initial } : {})}>{node}</DensityProvider>
  </IntlProvider>
);

describe("density tokens", () => {
  it("is compact by default, with smaller spacing and type than comfortable", () => {
    const compact = themeFor(null, "light");
    const comfortable = themeFor(null, "light", "comfortable");
    expect(compact.density).toBe("compact");
    expect(compact.layout.screen).toBeLessThan(comfortable.layout.screen);
    expect(compact.layout.rowPadding).toBeLessThan(comfortable.layout.rowPadding);
    expect(compact.type.body).toBeLessThan(comfortable.type.body);
    expect(compact.space(4)).toBeLessThan(comfortable.space(4));
    // The touch target is kept by the row, not by padding.
    expect(compact.touch).toBe(44);
    expect(comfortable.touch).toBe(44);
    // Comfortable keeps the earlier layout.
    expect(comfortable.layout).toEqual({ screen: 16, sections: 20, rowPadding: 8 });
    expect(comfortable.type.body).toBe(16);
  });

  it("is chosen on the phone and remembered", () => {
    function Probe() {
      const theme = useTheme();
      const { setDensity } = useDensity();
      return (
        <Text testID="density" onPress={() => setDensity("comfortable")}>
          {theme.density}
        </Text>
      );
    }
    render(wrap(<Probe />));
    expect(screen.getByTestId("density").props.children).toBe("compact");
    fireEvent.press(screen.getByTestId("density"));
    expect(screen.getByTestId("density").props.children).toBe("comfortable");
    expect(appSettings.density()).toBe("comfortable");
    appSettings.setDensity("compact");
  });

  it("keeps a row at least 44 pt high in both densities", () => {
    for (const density of ["compact", "comfortable"] as const) {
      render(
        wrap(
          <Row testID="row">
            <Text>x</Text>
          </Row>,
          density,
        ),
      );
      expect(
        (screen.getByTestId("row").props as { style: { minHeight: number } }).style.minHeight,
      ).toBe(44);
    }
  });
});

describe("Section", () => {
  it("folds away with a tap on its title and remembers it by its key", () => {
    const section = () => (
      <Section
        title="Deltagare"
        collapsible
        storageKey="test.participants"
        summary="3 här"
        testID="s"
      >
        <Text>Alva</Text>
      </Section>
    );
    render(wrap(section()));
    expect(screen.getByText("Alva")).toBeTruthy();
    const toggle = screen.getByTestId("s-toggle");
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: true });
    expect(toggle.props.accessibilityLabel).toBe("Deltagare, 3 här");
    fireEvent.press(toggle);
    expect(screen.queryByText("Alva")).toBeNull();
    expect(appSettings.collapsed("test.participants")).toBe(true);
    // A new screen starts folded.
    screen.unmount();
    render(wrap(section()));
    expect(screen.queryByText("Alva")).toBeNull();
    fireEvent.press(screen.getByTestId("s-toggle"));
    expect(screen.getByText("Alva")).toBeTruthy();
    expect(appSettings.collapsed("test.participants")).toBe(false);
  });

  it("is a plain titled group unless collapsible", () => {
    render(
      wrap(
        <Section title="När" testID="s">
          <Text>Måndag</Text>
        </Section>,
      ),
    );
    expect(screen.queryByTestId("s-toggle")).toBeNull();
    expect(screen.getByText("Måndag")).toBeTruthy();
  });
});

describe("a row's actions", () => {
  const actions = (calls: string[]) => [
    { key: "attending", label: "Kommer", onAction: () => calls.push("attending") },
    { key: "not_attending", label: "Kommer inte", onAction: () => calls.push("not_attending") },
  ];

  it("are offered to screen readers, with a hint for the swipe", () => {
    const calls: string[] = [];
    render(
      wrap(
        <Row actions={actions(calls)} actionsTitle="Träning" testID="row">
          <Text>Träning</Text>
        </Row>,
      ),
    );
    const row = screen.getByTestId("row");
    expect(
      (row.props as { accessibilityActions: { name: string; label: string }[] })
        .accessibilityActions,
    ).toEqual([
      { name: "attending", label: "Kommer" },
      { name: "not_attending", label: "Kommer inte" },
    ]);
    expect((row.props as { accessibilityHint: string }).accessibilityHint).toBe(
      "Svep åt höger för Kommer, åt vänster för Kommer inte",
    );
    fireEvent(row, "accessibilityAction", { nativeEvent: { actionName: "not_attending" } });
    expect(calls).toEqual(["not_attending"]);
    // The swipe container is there for the gestures.
    expect(screen.getByTestId("row-swipe")).toBeTruthy();
  });

  it("open a menu on a long-press", () => {
    const calls: string[] = [];
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    render(
      wrap(
        <Row actions={actions(calls)} actionsTitle="Träning" testID="row">
          <Text>Träning</Text>
        </Row>,
      ),
    );
    fireEvent(screen.getByTestId("row"), "longPress");
    const [title, , buttons] = alert.mock.calls[0]!;
    expect(title).toBe("Träning");
    const list = buttons as { text: string; onPress?: () => void }[];
    expect(list.map((b) => b.text).slice(0, 2)).toEqual(["Kommer", "Kommer inte"]);
    list[0]!.onPress?.();
    expect(calls).toEqual(["attending"]);
    alert.mockRestore();
  });

  it("are not there for an ordinary row", () => {
    render(
      wrap(
        <Row testID="row">
          <Text>x</Text>
        </Row>,
      ),
    );
    expect(screen.queryByTestId("row-swipe")).toBeNull();
  });
});

describe("screens", () => {
  it("take font sizes from the theme, never as literals", () => {
    const root = path.join(__dirname, "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (/\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)) {
          const source = fs.readFileSync(file, "utf8");
          if (/fontSize:\s*\d/.test(source)) offenders.push(path.relative(root, file));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
