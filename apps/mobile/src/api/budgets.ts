// SPDX-License-Identifier: AGPL-3.0-only
// A group's budget in the app (P3.10, ADR 0076): the follow-up of the
// adopted budget and, for its cash keepers, the lines of a draft. Cached
// like the rest (ADR 0040): the group page prefetches both, so "Budget"
// opens at once and without coverage. Saving lines needs coverage.

import type { ApiClient } from "@laganda/api-client";
import { onlineManager, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { PREFETCH_FRESH_MS } from "../state/prefetch.ts";
import { useSession } from "../state/session.tsx";
import { data, type Scope, useScope } from "./queries.ts";

export type GroupBudget = NonNullable<ReturnType<typeof useGroupBudget>["data"]>;
export type BudgetFollowUp = NonNullable<GroupBudget["followUp"]>;
export type GroupBudgetLines = NonNullable<ReturnType<typeof useGroupBudgetLines>["data"]>;
export type BudgetItem = NonNullable<GroupBudgetLines["items"][number]>;
export type BudgetLine = GroupBudgetLines["lines"][number];

const groupBudgetQuery = (api: ApiClient, scope: Scope, groupId: string) => ({
  queryKey: ["budget", "group", groupId, ...scope] as const,
  queryFn: async () =>
    data(await api.GET("/api/v1/groups/{groupId}/budget", { params: { path: { groupId } } })),
});

const groupLinesQuery = (api: ApiClient, scope: Scope, groupId: string, versionId: string) => ({
  queryKey: ["budget", "lines", groupId, versionId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/groups/{groupId}/budget-versions/{versionId}/lines", {
        params: { path: { groupId, versionId } },
      }),
    ),
});

export function useGroupBudget(groupId: string) {
  const { api } = useSession();
  return useQuery(groupBudgetQuery(api, useScope(), groupId));
}

export function useGroupBudgetLines(groupId: string, versionId: string) {
  const { api } = useSession();
  return useQuery(groupLinesQuery(api, useScope(), groupId, versionId));
}

export interface LineChange {
  accountId?: string;
  categoryId?: string;
  /** Null removes the line. */
  amountMinor: number | null;
  months: number[] | null;
}

/** Saves the group's own changed lines. */
export function useSaveGroupLines(groupId: string, versionId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (lines: LineChange[]) =>
      data(
        await api.PUT("/api/v1/groups/{groupId}/budget-versions/{versionId}/lines", {
          params: { path: { groupId, versionId } },
          body: { lines },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: ["budget"] }),
  });
}

/** The budget and its drafts' lines, before "Budget" is opened. */
export function usePrefetchBudget(groupId: string, enabled: boolean) {
  const client = useQueryClient();
  const { api } = useSession();
  const [personId, viewing] = useScope();
  useEffect(() => {
    if (!enabled || !personId || !onlineManager.isOnline()) return;
    const options = { staleTime: PREFETCH_FRESH_MS };
    const scope: Scope = [personId, viewing];
    const budget = groupBudgetQuery(api, scope, groupId);
    void client.prefetchQuery({ ...budget, ...options }).then(() => {
      for (const draft of client.getQueryData<GroupBudget>(budget.queryKey)?.drafts ?? []) {
        void client.prefetchQuery({
          ...groupLinesQuery(api, scope, groupId, draft.versionId),
          ...options,
        });
      }
    });
  }, [api, client, groupId, enabled, personId, viewing]);
}
