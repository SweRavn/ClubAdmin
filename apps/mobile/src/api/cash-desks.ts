// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks in the app (P3.8): a group's desk (balance, open
// contributions, the categories keepers choose from), its latest entries,
// its contributions with paid and open shares, and the treasurer's
// overview. Cached like the rest (ADR 0040): the group page prefetches the
// desk, so "Lagkassa" opens at once and without coverage. Deposits and
// costs go through the outbox (cash-desk-receipts.ts); asking for a
// contribution (preview, then send) and reminders need coverage.

import { type ApiClient, ApiError } from "@laganda/api-client";
import { onlineManager, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { PREFETCH_FRESH_MS } from "../state/prefetch.ts";
import { useSession } from "../state/session.tsx";
import { data, type Scope, useScope } from "./queries.ts";

// The types as the API client returns them (nullable people included).
export type GroupCashDesk = NonNullable<ReturnType<typeof useGroupCashDesk>["data"]>;
export type CashDeskEntry = NonNullable<
  ReturnType<typeof useCashDeskEntries>["data"]
>["items"][number];
export type CashDeskCategory = GroupCashDesk["categories"][number];
export type CashDeskContributionSummary = NonNullable<
  ReturnType<typeof useCashDeskContributions>["data"]
>["items"][number];
export type CashDeskContribution = NonNullable<ReturnType<typeof useCashDeskContribution>["data"]>;
export type CashDeskContributionPreview = NonNullable<ReturnType<typeof useContribute>["data"]>;

/** How many of the latest entries the desk screen shows. */
export const LATEST_ENTRIES = 30;

export const groupCashDeskQuery = (
  api: ApiClient,
  scope: Scope,
  clubId: string,
  groupId: string,
) => ({
  queryKey: ["cashDesk", "group", groupId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/cash-desk", {
        params: { path: { clubId, groupId } },
      }),
    ),
});

export const cashDeskEntriesQuery = (
  api: ApiClient,
  scope: Scope,
  clubId: string,
  deskId: string,
) => ({
  queryKey: ["cashDesk", "entries", deskId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/clubs/{clubId}/cash-desks/{deskId}/entries", {
        params: { path: { clubId, deskId }, query: { limit: LATEST_ENTRIES } },
      }),
    ),
});

export function useGroupCashDesk(clubId: string, groupId: string) {
  const { api } = useSession();
  return useQuery({
    ...groupCashDeskQuery(api, useScope(), clubId, groupId),
    enabled: clubId !== "",
  });
}

export function useCashDeskEntries(clubId: string, deskId: string | undefined) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    ...cashDeskEntriesQuery(api, scope, clubId, deskId ?? ""),
    enabled: deskId !== undefined,
  });
}

export function useCashDeskContributions(clubId: string, deskId: string | undefined) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["cashDesk", "contributions", deskId, ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions", {
          params: { path: { clubId, deskId: deskId ?? "" }, query: { limit: 20 } },
        }),
      ),
    enabled: deskId !== undefined,
  });
}

export function useCashDeskContribution(clubId: string, deskId: string, contributionId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["cashDesk", "contribution", contributionId, ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions/{contributionId}", {
          params: { path: { clubId, deskId, contributionId } },
        }),
      ),
  });
}

/** The treasurer's overview of the club's desks (read only in the app). */
export function useCashDeskOverview(clubId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["cashDesk", "overview", clubId, ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/cash-desks", {
          params: { path: { clubId }, query: { limit: 50 } },
        }),
      ),
  });
}

export interface ContributionInput {
  title: string;
  amountMinor: number;
  dueDate: string;
  excludePersonIds: string[];
}

/** "Be om lagbidrag": a preview (nothing written) or the confirmation (with its key). */
export function useContribute(clubId: string, deskId: string) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ContributionInput & { confirm: boolean; idempotencyKey?: string }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions", {
          params: { path: { clubId, deskId } },
          body: input,
        }),
      ),
    onSuccess: (_result, input) => {
      if (input.confirm) void queryClient.invalidateQueries({ queryKey: ["cashDesk"] });
    },
  });
}

/** "Påminn": those who have not paid, at most once a day. */
export function useRemind(clubId: string, deskId: string, contributionId: string) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      data(
        await api.POST(
          "/api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions/{contributionId}/reminders",
          { params: { path: { clubId, deskId, contributionId } } },
        ),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["cashDesk", "contribution", contributionId] }),
  });
}

/** Cancels one family's unpaid share (with a reason) or all unpaid ones (P3.9). */
export function useCancelContribution(clubId: string, deskId: string, contributionId: string) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { shareId?: string; reason?: string }) =>
      data(
        await api.POST(
          "/api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions/{contributionId}/cancellations",
          { params: { path: { clubId, deskId, contributionId } }, body: input },
        ),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cashDesk"] }),
  });
}

/** The families' summary of a group's desk; null when it is not shared with them. */
export function useCashDeskSummary(clubId: string | undefined, groupId: string, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["cashDesk", "summary", groupId, ...scope],
    queryFn: async () => {
      try {
        return data(
          await api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/cash-desk/summary", {
            params: { path: { clubId: clubId ?? "", groupId } },
          }),
        );
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 402))
          return null;
        throw error;
      }
    },
    enabled: enabled && !!clubId,
  });
}

/**
 * The group page fetches the desk and its latest entries in the background
 * (for those who may read it), so "Lagkassa" opens at once, also without
 * coverage.
 */
export function usePrefetchCashDesk(clubId: string | undefined, groupId: string, enabled: boolean) {
  const client = useQueryClient();
  const { api } = useSession();
  const scope = useScope();
  const [personId, viewing] = scope;
  useEffect(() => {
    if (!enabled || !clubId || !personId || !onlineManager.isOnline()) return;
    const options = { staleTime: PREFETCH_FRESH_MS };
    const desk = groupCashDeskQuery(api, [personId, viewing], clubId, groupId);
    void client.prefetchQuery({ ...desk, ...options }).then(() => {
      const view = client.getQueryData<GroupCashDesk>(desk.queryKey);
      if (view) {
        void client.prefetchQuery({
          ...cashDeskEntriesQuery(api, [personId, viewing], clubId, view.desk.id),
          ...options,
        });
      }
    });
  }, [api, client, clubId, groupId, enabled, personId, viewing]);
}
