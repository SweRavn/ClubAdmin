// SPDX-License-Identifier: AGPL-3.0-only
// Repertoire in the app (P3.23 part B, ADR 0073): a group's works and the
// order at a concert, cached like the rest (ADR 0040), with a concert's sheet
// music on the phone. Changing the order needs a connection; works and sheet
// music are added on the web.

import type { ApiClient } from "@laganda/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import {
  isKept,
  keepSheetMusic,
  openSheetMusic,
  type SheetFile,
  sheetFiles,
  type SheetPlace,
} from "../cache/sheet-music.ts";
import { useSession } from "../state/session.tsx";
import { data, type Schemas, type Scope, useScope } from "./queries.ts";

export type Work = Schemas["Work"];
export type ActivityWorks = Schemas["ActivityWorks"];

export const activityWorksQuery = (api: ApiClient, scope: Scope, activityId: string) => ({
  queryKey: ["activityWorks", activityId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/activities/{activityId}/works", {
        params: { path: { activityId } },
      }),
    ),
});

export function useActivityWorks(activityId: string, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({ ...activityWorksQuery(api, scope, activityId), enabled });
}

export function usePutActivityWorks(activityId: string) {
  const { api } = useSession();
  const scope = useScope();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (items: Schemas["PutActivityWorks"]["items"]) =>
      data(
        await api.PUT("/api/v1/activities/{activityId}/works", {
          params: { path: { activityId } },
          body: { items },
        }),
      ),
    onSuccess: (order) =>
      client.setQueryData(activityWorksQuery(api, scope, activityId).queryKey, order),
  });
}

/** The group's works and those above it, by title (read whole; at most 1000). */
export const groupWorksQuery = (api: ApiClient, scope: Scope, groupId: string) => ({
  queryKey: ["group", groupId, "works", ...scope] as const,
  queryFn: async () => {
    const items: Work[] = [];
    let cursor: string | undefined;
    let canManage = false;
    for (let page = 0; page < 10; page++) {
      const found: Schemas["WorkList"] = data(
        await api.GET("/api/v1/groups/{groupId}/works", {
          params: { path: { groupId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } },
        }),
      );
      items.push(...found.items);
      canManage = found.canManage;
      cursor = found.nextCursor ?? undefined;
      if (!cursor) break;
    }
    return { canManage, items: items.sort((a, b) => a.title.localeCompare(b.title)) };
  },
});

export function useGroupWorks(groupId: string, enabled = true) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({ ...groupWorksQuery(api, scope, groupId), enabled });
}

/** The sheet music of these works, once each. */
export const worksFiles = (works: readonly Work[]): SheetFile[] => {
  const files = sheetFiles(works.flatMap((w) => w.documents));
  return files.filter((f, i) => files.findIndex((x) => x.versionId === f.versionId) === i);
};

/**
 * The sheet music of a list: which files are on the phone, and opening one.
 * With `keep` they are all fetched now, and those that are gone deleted.
 */
export function useSheetMusic(
  clubId: string | undefined,
  listId: string,
  works: readonly Work[] | undefined,
  keep: boolean,
) {
  const { api } = useSession();
  const [personId, viewing] = useScope();
  const [, setChanged] = useState(0);
  const place: SheetPlace | null = personId ? { personId, viewing, listId } : null;
  const files = works ? worksFiles(works) : null;
  const wanted = files?.map((f) => f.versionId).join();
  useEffect(() => {
    if (!keep || !clubId || !place || !files) return;
    let shown = true;
    void keepSheetMusic(api, clubId, place, files).then(() => {
      if (shown) setChanged((n) => n + 1);
    });
    return () => {
      shown = false;
    };
    // `place` and `files` are written as texts here: they are new at every render.
  }, [api, clubId, keep, personId, viewing, listId, wanted]);
  const open = useMutation({
    mutationFn: async (file: SheetFile) => {
      if (!clubId || !place) throw new Error("no account");
      await openSheetMusic(api, clubId, place, file);
    },
    // Without coverage it opens from the phone, or says at once that it cannot.
    networkMode: "always",
    onSettled: () => setChanged((n) => n + 1),
  });
  return {
    open,
    kept: (file: SheetFile) => place !== null && isKept(place, file),
  };
}
