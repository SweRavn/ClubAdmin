// SPDX-License-Identifier: AGPL-3.0-only
// Watches in the app (P3.19 part A): the club's inbox of news from the
// sources it follows (newest first, keyset pages), marking an item read
// (shown at once, undone if refused) and "Skicka vidare" (the club's
// announcement draft; reviewed and sent on the web). Reads are cached like
// the rest (ADR 0040): the inbox shows what it has at once. Choosing
// sources and keywords is web only.

import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, type Schemas } from "./queries.ts";

export type WatchItem = Schemas["WatchItem"];
export type WatchItemPage = Schemas["WatchItemPage"];

export const watchesKey = (personId: string | null, clubId: string) => [
  "admin",
  personId,
  clubId,
  "watches",
];

/** The inbox, newest first, 30 at a time. */
export function useWatchItems(clubId: string) {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: [...watchesKey(personId, clubId), "items"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/watches/items", {
          params: {
            path: { clubId },
            query: { limit: 30, state: "all", ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null && clubId !== "",
  });
}

/** How many items the club has not read (at most 100). */
export function useWatchUnreadCount(clubId: string, enabled = true) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: [...watchesKey(personId, clubId), "unread"],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/watches/items/unread-count", {
          params: { path: { clubId } },
        }),
      ),
    enabled: enabled && personId !== null && clubId !== "",
  });
}

type Pages = InfiniteData<WatchItemPage, string | null>;

/** An item's change in the cached inbox (every page). */
export function patchItem(
  pages: Pages | undefined,
  itemId: string,
  change: (item: WatchItem) => WatchItem,
): Pages | undefined {
  if (!pages) return pages;
  return {
    ...pages,
    pages: pages.pages.map((page) => ({
      ...page,
      items: page.items.map((item) => (item.id === itemId ? change(item) : item)),
    })),
  };
}

/** Marked read with one tap: shown at once, undone if the API refuses. */
export function useMarkWatchRead(clubId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const key = [...watchesKey(personId, clubId), "items"];
  return useMutation({
    mutationFn: async (itemId: string) => {
      await api.POST("/api/v1/clubs/{clubId}/watches/items/{itemId}/read", {
        params: { path: { clubId, itemId } },
      });
    },
    onMutate: (itemId) => {
      const before = client.getQueryData<Pages>(key);
      client.setQueryData<Pages>(key, (pages) =>
        patchItem(pages, itemId, (item) => ({
          ...item,
          readAt: item.readAt ?? new Date().toISOString(),
        })),
      );
      return { before };
    },
    onError: (_error, _itemId, context) => {
      if (context?.before) client.setQueryData(key, context.before);
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: [...watchesKey(personId, clubId), "unread"] }),
  });
}

/** "Skicka vidare": the club's announcement draft (to the whole club); its ID. */
export function useForwardWatchItem(clubId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (itemId: string) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/watches/items/{itemId}/forward", {
          params: { path: { clubId, itemId } },
          body: {},
        }),
      ),
    onSuccess: (result, itemId) => {
      const now = new Date().toISOString();
      client.setQueryData<Pages>([...watchesKey(personId, clubId), "items"], (pages) =>
        patchItem(pages, itemId, (item) => ({
          ...item,
          readAt: item.readAt ?? now,
          handledAt: item.handledAt ?? now,
          forwardedAnnouncementId: result.announcementId,
        })),
      );
      void client.invalidateQueries({ queryKey: watchesKey(personId, clubId) });
    },
  });
}
