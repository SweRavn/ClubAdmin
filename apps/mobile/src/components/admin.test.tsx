// SPDX-License-Identifier: AGPL-3.0-only
// Administration in the app (P3.2): signing in again on `mfa-required` /
// `reauthentication-required` (ADR 0060) and retrying once; what the
// screens offer comes from my permissions; a role's permissions by area.
import { ApiError } from "@clubadmin/api-client";
import { withFallback } from "@clubadmin/i18n";
import { PERMISSION_CATALOGUE } from "@clubadmin/shared";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Text } from "react-native";
import { IntlProvider } from "use-intl";

import { holds, permissionsByArea } from "./roles.ts";
import { ActionError, stepUpNeed, StepUpPrompt } from "./step-up.tsx";

const mockStepUp = jest.fn();
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ stepUp: mockStepUp }),
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));

const wrap = (node: ReactNode) => (
  <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
    {node}
  </IntlProvider>
);

const problem = (type: string) =>
  new ApiError(
    403,
    {
      type: `https://example.test/problems#${type}`,
      title: type,
      status: 403,
      requestId: "r",
    },
    "r",
  );

describe("step-up (ADR 0060)", () => {
  beforeEach(() => mockStepUp.mockReset());

  it("is offered for mfa-required and reauthentication-required only", () => {
    expect(stepUpNeed(problem("mfa-required"))).toBe("mfa");
    expect(stepUpNeed(problem("reauthentication-required"))).toBe("recent");
    expect(stepUpNeed(problem("forbidden"))).toBeNull();
    expect(stepUpNeed(new Error("x"))).toBeNull();
  });

  it("signs in again and retries once on success", async () => {
    mockStepUp.mockResolvedValue("done");
    const retry = jest.fn();
    render(wrap(<StepUpPrompt need="mfa" onDone={retry} />));
    fireEvent.press(screen.getByTestId("step-up-button"));
    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
    expect(mockStepUp).toHaveBeenCalledWith("mfa");
  });

  it("explains how to add a second factor and does not retry without one", async () => {
    mockStepUp.mockResolvedValue("no-second-factor");
    const retry = jest.fn();
    render(wrap(<StepUpPrompt need="mfa" onDone={retry} />));
    fireEvent.press(screen.getByTestId("step-up-button"));
    expect(await screen.findByTestId("step-up-no-second-factor")).toBeTruthy();
    expect(retry).not.toHaveBeenCalled();
  });

  it("leaves other errors to the form's error", () => {
    render(
      wrap(
        <ActionError error={problem("forbidden")} retry={jest.fn()}>
          <Text>form error</Text>
        </ActionError>,
      ),
    );
    expect(screen.queryByTestId("step-up")).toBeNull();
    expect(screen.getByText("form error")).toBeTruthy();
  });
});

describe("permissions in the app", () => {
  const my = {
    permissions: ["club.roles.read"],
    groups: [{ groupId: "g1", permissions: ["group.members.manage"] }],
  };

  it("are read from my permissions, club-wide or in the group", () => {
    expect(holds(my, "club.roles.read")).toBe(true);
    expect(holds(my, "club.roles.manage")).toBe(false);
    expect(holds(my, "group.members.manage", "g1")).toBe(true);
    expect(holds(my, "group.members.manage", "g2")).toBe(false);
    expect(holds(my, "group.members.manage")).toBe(false);
    expect(holds(undefined, "club.roles.read")).toBe(false);
  });

  it("group a role's permissions by area, group roles only group permissions", () => {
    const club = permissionsByArea("club").flatMap((a) => a.permissions);
    const group = permissionsByArea("group").flatMap((a) => a.permissions);
    expect(club).toContain("club.roles.manage");
    expect(group).not.toContain("club.roles.manage");
    for (const p of group) {
      const entry = PERMISSION_CATALOGUE[p as keyof typeof PERMISSION_CATALOGUE];
      expect(entry.kind === "role" && entry.scope).toBe("group");
    }
    expect(group.length).toBeGreaterThan(0);
    expect(club.length).toBeGreaterThan(group.length);
  });
});
