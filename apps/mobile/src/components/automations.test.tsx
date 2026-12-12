// SPDX-License-Identifier: AGPL-3.0-only
// Automations in the app (P3.18): an installation as a sentence with its
// state, on/off in one tap, and a run log row (the person through the
// presenter's summary, never more).
import { withFallback } from "@clubadmin/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Text } from "react-native";
import { IntlProvider } from "use-intl";

import { AutomationSwitch, RunRow, useAutomationText } from "./automations.tsx";

jest.mock("expo-router", () => ({ Link: ({ children }: { children: ReactNode }) => children }));

const wrap = (node: ReactNode) => (
  <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
    {node}
  </IntlProvider>
);

const welcome = {
  id: "0192f7a0-0000-7000-8000-000000000001",
  name: "Välkommen till föreningen",
  enabled: true,
  pausedReason: null,
  trigger: "member.joined",
};

function Sentence({ a }: { a: Parameters<ReturnType<typeof useAutomationText>["state"]>[0] }) {
  const text = useAutomationText();
  return (
    <>
      <Text testID="sentence">{text.sentence(a)}</Text>
      <Text testID="state">{text.state(a)}</Text>
    </>
  );
}

describe("automations in the app", () => {
  it("reads as a sentence with its state, paused with the reason", () => {
    render(wrap(<Sentence a={welcome} />));
    expect(screen.getByTestId("sentence").props.children).toMatch(
      /^När .+ → Välkommen till föreningen$/,
    );
    expect(screen.getByTestId("state").props.children).toBe("På");
    render(
      wrap(<Sentence a={{ ...welcome, enabled: false, pausedReason: "permission_lapsed" }} />),
    );
    expect(screen.getByTestId("state").props.children).toMatch(/^Pausad: /);
  });

  it("turns on and off with one tap", () => {
    const onChange = jest.fn();
    render(wrap(<AutomationSwitch automation={welcome} onChange={onChange} />));
    fireEvent(screen.getByTestId(`automation-toggle-${welcome.id}`), "valueChange", false);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("shows a run: whom it was about, what happened, how many it reached", () => {
    render(
      wrap(
        <RunRow
          last
          run={{
            id: "0192f7a0-0000-7000-8000-000000000002",
            status: "done",
            reason: null,
            subject: {
              id: "0192f7a0-0000-7000-8000-000000000003",
              displayName: "Alva Ek",
              givenName: "Alva",
              familyName: "Ek",
              protected: false,
            },
            step: 2,
            recipients: 1,
            nextStepAt: null,
            createdAt: "2026-12-01T10:00:00.000Z",
            updatedAt: "2026-12-01T10:00:00.000Z",
          }}
        />,
      ),
    );
    expect(screen.getByTestId("automation-run-done")).toBeTruthy();
    expect(screen.getByText("Alva Ek")).toBeTruthy();
  });
});
