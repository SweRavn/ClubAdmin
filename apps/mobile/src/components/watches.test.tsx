// SPDX-License-Identifier: AGPL-3.0-only
// Watches in the app (P3.19): an item of the inbox with its source, date
// and state; opening it at the source, marking it read and forwarding it
// (only for those who may); a change to one item in the cached pages.
import { withFallback } from "@clubadmin/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { IntlProvider } from "use-intl";

import { patchItem, type WatchItem } from "../api/watches.ts";
import { sourceName, WatchItemRow } from "./watches.tsx";

jest.mock("../state/session.tsx", () => ({ useSession: () => ({}) }));

const wrap = (node: ReactNode) => (
  <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
    {node}
  </IntlProvider>
);

const item: WatchItem = {
  id: "0192f7a0-0000-7000-8000-000000000001",
  source: {
    id: "0192f7a0-0000-7000-8000-000000000002",
    name: { sv: "Riksidrottsförbundet", en: "Swedish Sports Confederation (RF)" },
  },
  title: "Ändrade regler för LOK-stöd från den 1 juli",
  link: "https://feeds.clubadmin.localhost/riksidrottsforbundet/lok-stod-1-juli",
  publishedAt: "2026-12-10T08:30:00.000Z",
  fetchedAt: "2026-12-10T09:00:00.000Z",
  summary: "Riksidrottsstyrelsen har beslutat om ändrade regler för LOK-stödet.",
  categories: ["LOK-stöd"],
  readAt: null,
  handledAt: null,
  forwardedAnnouncementId: null,
};

const row = (
  overrides: Partial<WatchItem>,
  props: { canForward?: boolean; disabled?: boolean } = {},
) => {
  const handlers = { onOpen: jest.fn(), onRead: jest.fn(), onForward: jest.fn() };
  render(
    wrap(
      <WatchItemRow
        item={{ ...item, ...overrides }}
        locale="sv"
        last
        canForward={props.canForward ?? true}
        disabled={props.disabled ?? false}
        {...handlers}
      />,
    ),
  );
  return handlers;
};

describe("watches in the app", () => {
  it("names a source in the app's language, else another one", () => {
    expect(sourceName(item.source.name, "en")).toBe("Swedish Sports Confederation (RF)");
    expect(sourceName(item.source.name, "nb")).toBe("Riksidrottsförbundet");
  });

  it("shows an unread item with its source, opens it, marks it read and forwards it", () => {
    const handlers = row({});
    expect(screen.getByTestId("watch-row-unread")).toBeTruthy();
    expect(screen.getByText(/^Riksidrottsförbundet · .+ · Oläst$/)).toBeTruthy();
    expect(screen.getByTestId("watch-item-title-unread").props.style).toEqual(
      expect.arrayContaining([{ fontWeight: "700" }]),
    );
    fireEvent.press(screen.getByTestId("watch-item-open"));
    expect(handlers.onOpen).toHaveBeenCalledWith(item.link);
    fireEvent.press(screen.getByTestId("watch-mark-read"));
    expect(handlers.onRead).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId("watch-item-forward"));
    expect(handlers.onForward).toHaveBeenCalledTimes(1);
  });

  it("offers forwarding only to those who may, and once", () => {
    row({}, { canForward: false });
    expect(screen.getByTestId("watch-mark-read")).toBeTruthy();
    expect(screen.queryByTestId("watch-item-forward")).toBeNull();
  });

  it("shows a forwarded item as read and forwarded, without the buttons", () => {
    row({
      readAt: item.fetchedAt,
      handledAt: item.fetchedAt,
      forwardedAnnouncementId: "0192f7a0-0000-7000-8000-000000000003",
    });
    expect(screen.getByTestId("watch-row-read")).toBeTruthy();
    expect(screen.getByTestId("watch-item-title-read")).toBeTruthy();
    expect(screen.getByText(/Skickad vidare$/)).toBeTruthy();
    expect(screen.queryByTestId("watch-item-forward")).toBeNull();
    expect(
      screen
        .getAllByRole("button")
        .map((b) => (b.props as { accessibilityLabel?: string }).accessibilityLabel),
    ).toEqual(["Öppna nyheten"]);
  });

  it("changes one item in every cached page", () => {
    const pages = {
      pageParams: [null],
      pages: [{ items: [item, { ...item, id: "other" }], nextCursor: null }],
    };
    const read = patchItem(pages, item.id, (i) => ({ ...i, readAt: "2026-12-12T10:00:00.000Z" }));
    expect(read?.pages[0]?.items.map((i) => i.readAt)).toEqual(["2026-12-12T10:00:00.000Z", null]);
    expect(patchItem(undefined, item.id, (i) => i)).toBeUndefined();
  });
});
