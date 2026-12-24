// SPDX-License-Identifier: AGPL-3.0-only
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react-native";
import * as Updates from "expo-updates";
import { AppState } from "react-native";

import { I18nProvider } from "../i18n/provider.tsx";
import { ThemeProvider } from "../theme.ts";
import { CriticalUpdates } from "./app-update.tsx";

let mockRoute = "/schedule";
jest.mock("expo-router", () => ({ usePathname: () => mockRoute }));
jest.mock("expo-updates", () => ({
  isEnabled: true,
  createdAt: new Date("2026-12-01T12:00:00.000Z"),
  useUpdates: jest.fn(),
  reloadAsync: jest.fn(() => Promise.resolve()),
  checkForUpdateAsync: jest.fn(),
  fetchUpdateAsync: jest.fn(() => Promise.resolve()),
}));

const updates = jest.mocked(Updates);
const manifest = (criticalSince: string | null) => ({ extra: { update: { criticalSince } } });
const CRITICAL = manifest("2026-12-02T12:00:00.000Z");

let foreground: () => Promise<void>;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockRoute = "/schedule";
  AppState.currentState = "active";
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    foreground = () =>
      act(async () => {
        listener("active");
        await jest.advanceTimersByTimeAsync(10_000);
      });
    return { remove: jest.fn() };
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const client = new QueryClient();

const tree = () => (
  <QueryClientProvider client={client}>
    <ThemeProvider preference="system">
      <I18nProvider locale="sv" timeZone="Europe/Stockholm">
        <CriticalUpdates />
      </I18nProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

/** Starts the app, then downloads an update while it is in use. */
function show(downloaded: object | null) {
  updates.useUpdates.mockReturnValue({ isUpdatePending: false } as never);
  const { rerender } = render(tree());
  if (!downloaded) return;
  updates.useUpdates.mockReturnValue({
    isUpdatePending: true,
    downloadedUpdate: { type: "new", manifest: downloaded },
  } as never);
  rerender(tree());
}

it("uses a critical update when the app comes to the foreground, not before", async () => {
  show(CRITICAL);
  await act(() => jest.advanceTimersByTimeAsync(60_000));
  expect(updates.reloadAsync).not.toHaveBeenCalled();
  await foreground();
  expect(updates.reloadAsync).toHaveBeenCalledTimes(1);
});

it("leaves an ordinary update for the next start", async () => {
  show(manifest(null));
  await foreground();
  expect(updates.reloadAsync).not.toHaveBeenCalled();
});

it("waits where work may be unsaved", async () => {
  mockRoute = "/activities/1";
  show(CRITICAL);
  await foreground();
  expect(updates.reloadAsync).not.toHaveBeenCalled();
});

it("waits while changes are not sent", async () => {
  jest.spyOn(client, "isMutating").mockReturnValue(1);
  show(CRITICAL);
  await foreground();
  expect(updates.reloadAsync).not.toHaveBeenCalled();
});

it("looks for one at most every fifteen minutes, and fetches only critical ones", async () => {
  show(null);
  await foreground();
  expect(updates.checkForUpdateAsync).not.toHaveBeenCalled();

  updates.checkForUpdateAsync.mockResolvedValue({ manifest: manifest(null) } as never);
  jest.setSystemTime(Date.now() + 16 * 60_000);
  await foreground();
  await foreground();
  expect(updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
  expect(updates.fetchUpdateAsync).not.toHaveBeenCalled();

  updates.checkForUpdateAsync.mockResolvedValue({ manifest: CRITICAL } as never);
  jest.setSystemTime(Date.now() + 16 * 60_000);
  await foreground();
  expect(updates.fetchUpdateAsync).toHaveBeenCalledTimes(1);
});
