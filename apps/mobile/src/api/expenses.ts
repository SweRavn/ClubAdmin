// SPDX-License-Identifier: AGPL-3.0-only
// "Mina utlägg" and buying out duties in the app (P3.9): my claims with
// their status, what can be claimed in a club (drives, categories), a
// mileage claim, a receipt's short-lived link, and "Köp loss". Cached
// (ADR 0040) and fetched ahead with "Mina uppgifter"; a claim for something
// bought goes through the outbox (purchase-claims.ts), the rest needs a
// connection. The account for payouts is given on the web.

import type { ApiClient } from "@laganda/api-client";
import {
  onlineManager,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import { todayDate } from "../components/today.ts";
import { PREFETCH_FRESH_MS } from "../state/prefetch.ts";
import { useSession } from "../state/session.tsx";
import { data, type Scope, useScope } from "./queries.ts";

export type MyClaim = NonNullable<
  ReturnType<typeof useMyExpenseClaims>["data"]
>["pages"][number]["items"][number];
export type Claimable = NonNullable<ReturnType<typeof useClaimable>["data"]>;

const myClaimsQuery = (api: ApiClient, scope: Scope) => ({
  queryKey: ["expenses", "mine", ...scope] as const,
  initialPageParam: null as string | null,
  queryFn: async ({ pageParam }: { pageParam: string | null }) =>
    data(
      await api.GET("/api/v1/me/expense-claims", {
        params: { query: { limit: 30, ...(pageParam ? { cursor: pageParam } : {}) } },
      }),
    ),
  getNextPageParam: (page: { nextCursor: string | null }) => page.nextCursor ?? null,
});

const claimableQuery = (api: ApiClient, scope: Scope, clubId: string) => ({
  queryKey: ["expenses", "claimable", clubId, ...scope] as const,
  queryFn: async () =>
    data(await api.GET("/api/v1/me/expense-claims/claimable", { params: { query: { clubId } } })),
});

export function useMyExpenseClaims() {
  const { api } = useSession();
  return useInfiniteQuery(myClaimsQuery(api, useScope()));
}

/** My drives not claimed yet in a club, its rate and its cost categories. */
export function useClaimable(clubId: string | null) {
  const { api } = useSession();
  return useQuery({ ...claimableQuery(api, useScope(), clubId ?? ""), enabled: !!clubId });
}

/** "Begär ersättning" for drives of one group. */
export function useClaimMileage() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      clubId: string;
      groupId: string;
      offerIds: string[];
      projectId?: string;
    }) =>
      data(await api.POST("/api/v1/me/expense-claims", { body: { kind: "mileage", ...input } })),
    onSuccess: () => client.invalidateQueries({ queryKey: ["expenses"] }),
  });
}

/** A short-lived link to a claim's receipt. */
export function useClaimReceipt() {
  const { api } = useSession();
  return useMutation({
    mutationFn: async (path: { clubId: string; claimId: string; documentId: string }) =>
      data(
        await api.GET(
          "/api/v1/clubs/{clubId}/expense-claims/{claimId}/receipts/{documentId}/download",
          { params: { path } },
        ),
      ),
  });
}

/** Claims and what can be claimed are there when "Mina utlägg" opens, also without coverage. */
export function usePrefetchExpenses(clubIds: readonly string[]) {
  const client = useQueryClient();
  const { api } = useSession();
  const [personId, viewing] = useScope();
  const clubs = clubIds.slice(0, 3).join(",");
  useEffect(() => {
    if (!personId || !onlineManager.isOnline()) return;
    const scope: Scope = [personId, viewing];
    const options = { staleTime: PREFETCH_FRESH_MS };
    void client.prefetchInfiniteQuery({ ...myClaimsQuery(api, scope), ...options });
    for (const clubId of clubs.split(",").filter(Boolean)) {
      void client.prefetchQuery({ ...claimableQuery(api, scope, clubId), ...options });
    }
  }, [api, client, clubs, personId, viewing]);
}

// --- Buying out duties --------------------------------------------------------------

const refreshBuyouts = (client: ReturnType<typeof useQueryClient>) => {
  void client.invalidateQueries({ queryKey: ["duties"] });
  void client.invalidateQueries({ queryKey: ["tasks"] });
  void client.invalidateQueries({ queryKey: ["payments"] });
};

/** "Köp loss": shares or one shift, at the price the family was shown; answers with its request. */
export function useBuyOut() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      clubId,
      ...body
    }: {
      clubId: string;
      groupId: string;
      seasonId: string;
      countsForPersonId: string;
      shares?: number;
      assignmentId?: string;
      amountMinor: number;
      idempotencyKey: string;
    }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/duty-buyouts", {
          params: { path: { clubId } },
          body,
        }),
      ),
    onSuccess: () => refreshBuyouts(client),
  });
}

/** "Ångra friköpet": one not paid yet. */
export function useCancelBuyout() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (path: { clubId: string; buyoutId: string }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/duty-buyouts/{buyoutId}/cancellation", {
          params: { path },
        }),
      ),
    onSuccess: () => refreshBuyouts(client),
  });
}

/** A group's quota this season with its players' counts, and the bought-out shifts (planners). */
export function useGroupBuyouts(clubId: string, groupId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: ["duties", "buyouts", clubId, groupId, ...useScope()],
    queryFn: async () => {
      const seasons = data(
        await api.GET("/api/v1/clubs/{clubId}/seasons", { params: { path: { clubId } } }),
      ).items;
      const today = todayDate();
      const season =
        seasons.find((s) => s.startsOn <= today && s.endsOn >= today) ?? seasons[0] ?? null;
      if (!season) return null;
      const params = { path: { clubId, groupId }, query: { seasonId: season.id } };
      const [quota, bought] = await Promise.all([
        api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/duty-quotas", { params }),
        api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/duty-buyouts", {
          params: { ...params, query: { ...params.query, limit: 100 } },
        }),
      ]);
      return { season, quota: data(quota), buyouts: data(bought).items };
    },
  });
}

/** A planner marks one shift of a player's quota bought out, paid outside the app. */
export function useMarkBuyout(clubId: string, groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      seasonId: string;
      countsForPersonId: string;
      shares: number;
      amountMinor: number;
      paidOn: string;
      received: "cash" | "bank";
      idempotencyKey: string;
    }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/groups/{groupId}/duty-buyouts", {
          params: { path: { clubId, groupId } },
          body,
        }),
      ),
    onSuccess: () => refreshBuyouts(client),
  });
}
