// SPDX-License-Identifier: AGPL-3.0-only
// Groups, money and duties in the app (P3.2 part C): adding a member or a
// guest to a group, a group's waiting list, attesting expense claims and
// planning duty shifts. Reads are cached (ADR 0040); writes need a
// connection and refresh what they change. Keys start with "admin" and the
// person, so signing out or switching person drops them.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data } from "./queries.ts";

// --- A group's members and guests ---------------------------------------------

/** Club members who could be added (not in the group yet), by name or number. */
export function useGroupCandidates(groupId: string, q: string) {
  const { api, personId } = useSession();
  const query = q.trim();
  return useQuery({
    queryKey: ["admin", personId, "group", groupId, "candidates", query],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/candidates", {
          params: { path: { groupId }, query: { q: query, function: "member", limit: 10 } },
        }),
      ),
    enabled: personId !== null && query.length >= 2,
    staleTime: 30_000,
  });
}

export function useAddGroupMember(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      personId: string;
      roleId: string;
      overCapacity?: boolean;
      queueBypassReason?: string;
    }) =>
      data(
        await api.POST("/api/v1/groups/{groupId}/members", {
          params: { path: { groupId } },
          body: { function: "member", ...input },
        }),
      ),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["group", groupId] }),
        client.invalidateQueries({ queryKey: ["admin"] }),
      ]),
  });
}

// --- A group's waiting list ------------------------------------------------------

export type WaitlistEntry = NonNullable<
  ReturnType<typeof useGroupWaitlist>["entries"]["data"]
>["pages"][number]["items"][number];

export function useGroupWaitlist(groupId: string) {
  const { api, personId } = useSession();
  const summary = useQuery({
    queryKey: ["admin", personId, "group", groupId, "waitlist-summary"],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/waitlist/summary", {
          params: { path: { groupId } },
        }),
      ),
    enabled: personId !== null,
  });
  const entries = useInfiniteQuery({
    queryKey: ["admin", personId, "group", groupId, "waitlist"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/groups/{groupId}/waitlist", {
          params: {
            path: { groupId },
            query: { status: "open", limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null,
  });
  return { summary, entries };
}

export type WaitlistAction =
  | { kind: "offer" | "admit"; entryId: string; outOfOrderReason?: string; overCapacity?: boolean }
  | { kind: "withdraw-offer"; entryId: string }
  | {
      kind: "remove";
      entryId: string;
      reason: "no_longer_eligible" | "duplicate" | "no_reply" | "other";
    };

export function useWaitlistAction(groupId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (action: WaitlistAction) => {
      const params = { path: { groupId, entryId: action.entryId } };
      const extra = (a: { outOfOrderReason?: string; overCapacity?: boolean }) => ({
        ...(a.outOfOrderReason ? { outOfOrderReason: a.outOfOrderReason } : {}),
        ...(a.overCapacity ? { overCapacity: true } : {}),
      });
      switch (action.kind) {
        case "offer":
          return data(
            await api.POST("/api/v1/groups/{groupId}/waitlist/{entryId}/offer", {
              params,
              body: extra(action),
            }),
          );
        case "admit":
          return data(
            await api.POST("/api/v1/groups/{groupId}/waitlist/{entryId}/admit", {
              params,
              body: extra(action),
            }),
          );
        case "withdraw-offer":
          return data(
            await api.POST("/api/v1/groups/{groupId}/waitlist/{entryId}/withdraw-offer", {
              params,
            }),
          );
        case "remove":
          return data(
            await api.POST("/api/v1/groups/{groupId}/waitlist/{entryId}/remove", {
              params,
              body: { reason: action.reason },
            }),
          );
      }
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["admin", personId, "group", groupId] }),
        client.invalidateQueries({ queryKey: ["group", groupId] }),
      ]),
  });
}

// --- Expense claims ----------------------------------------------------------------

/** The claims I may attest (the club's for its attesters, a group's for its own). */
export function useExpenseClaims(clubId: string) {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: ["admin", personId, clubId, "expense-claims"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/expense-claims", {
          params: {
            path: { clubId },
            query: { status: "submitted", limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null && clubId !== "",
  });
}

export function useDecideExpenseClaim(clubId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      claimId: string;
      decision: "approve" | "reject";
      reason?: string;
      /** The team's cash desk bears the cost when the claim is paid (P3.9). */
      chargeCashDesk?: boolean;
    }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/expense-claims/{claimId}/decision", {
          params: { path: { clubId, claimId: input.claimId } },
          body: {
            decision: input.decision,
            ...(input.reason ? { reason: input.reason } : {}),
            ...(input.chargeCashDesk === undefined ? {} : { chargeCashDesk: input.chargeCashDesk }),
          },
        }),
      ),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["admin", personId, clubId, "expense-claims"] }),
  });
}

// --- Duty shifts ---------------------------------------------------------------------

/** A group's shifts, or the club's own (groupId null). */
export interface DutyScope {
  clubId: string;
  groupId: string | null;
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** Two weeks back (to mark done or missed) and six weeks ahead. */
export function dutyPeriod(now = new Date()): { from: string; to: string } {
  const day = 86_400_000;
  return {
    from: isoDay(new Date(now.getTime() - 14 * day)),
    to: isoDay(new Date(now.getTime() + 42 * day)),
  };
}

export type DutyShift = NonNullable<ReturnType<typeof useDutyShifts>["data"]>["items"][number];

export function useDutyShifts(scope: DutyScope) {
  const { api, personId } = useSession();
  const { from, to } = dutyPeriod();
  return useQuery({
    queryKey: ["admin", personId, scope.clubId, "duties", scope.groupId, from],
    queryFn: async () =>
      scope.groupId
        ? data(
            await api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts", {
              params: {
                path: { clubId: scope.clubId, groupId: scope.groupId },
                query: { from, to },
              },
            }),
          )
        : data(
            await api.GET("/api/v1/clubs/{clubId}/duty-shifts", {
              params: { path: { clubId: scope.clubId }, query: { from, to } },
            }),
          ),
    enabled: personId !== null && scope.clubId !== "",
  });
}

export function useDutyTypes(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["admin", personId, clubId, "duty-types"],
    queryFn: async () =>
      data(await api.GET("/api/v1/clubs/{clubId}/duty-types", { params: { path: { clubId } } })),
    enabled: personId !== null && clubId !== "",
    staleTime: 5 * 60_000,
  });
}

export type DutyChange =
  | {
      kind: "create";
      dutyTypeId: string;
      title?: string;
      startsAt: string;
      endsAt: string;
      needed: number;
    }
  | {
      kind: "update";
      shiftId: string;
      title?: string;
      startsAt: string;
      endsAt: string;
      needed: number;
    }
  | { kind: "delete"; shiftId: string }
  | { kind: "assign"; shiftId: string; personId: string }
  | { kind: "unassign"; shiftId: string; assignmentId: string }
  | {
      kind: "status";
      shiftId: string;
      assignmentId: string;
      status: "planned" | "done" | "missed";
    };

/** Every change to a shift, in the group's or the club's own paths. */
export function useDutyChange(scope: DutyScope) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const { clubId, groupId } = scope;
  return useMutation({
    mutationFn: async (change: DutyChange): Promise<void> => {
      if (change.kind === "create") {
        const body = {
          dutyTypeId: change.dutyTypeId,
          startsAt: change.startsAt,
          endsAt: change.endsAt,
          needed: change.needed,
          ...(change.title ? { title: change.title } : {}),
        };
        if (groupId)
          data(
            await api.POST("/api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts", {
              params: { path: { clubId, groupId } },
              body,
            }),
          );
        else
          data(
            await api.POST("/api/v1/clubs/{clubId}/duty-shifts", {
              params: { path: { clubId } },
              body,
            }),
          );
        return;
      }
      if (change.kind === "update") {
        const body = {
          startsAt: change.startsAt,
          endsAt: change.endsAt,
          needed: change.needed,
          title: change.title ? change.title : null,
        };
        if (groupId)
          await api.PATCH("/api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}", {
            params: { path: { clubId, groupId, shiftId: change.shiftId } },
            body,
          });
        else
          await api.PATCH("/api/v1/clubs/{clubId}/duty-shifts/{shiftId}", {
            params: { path: { clubId, shiftId: change.shiftId } },
            body,
          });
        return;
      }
      if (change.kind === "delete") {
        if (groupId)
          await api.DELETE("/api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}", {
            params: { path: { clubId, groupId, shiftId: change.shiftId } },
          });
        else
          await api.DELETE("/api/v1/clubs/{clubId}/duty-shifts/{shiftId}", {
            params: { path: { clubId, shiftId: change.shiftId } },
          });
        return;
      }
      if (change.kind === "assign") {
        const body = { personId: change.personId };
        if (groupId)
          data(
            await api.POST(
              "/api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}/assignments",
              { params: { path: { clubId, groupId, shiftId: change.shiftId } }, body },
            ),
          );
        else
          data(
            await api.POST("/api/v1/clubs/{clubId}/duty-shifts/{shiftId}/assignments", {
              params: { path: { clubId, shiftId: change.shiftId } },
              body,
            }),
          );
        return;
      }
      if (change.kind === "unassign") {
        if (groupId)
          await api.DELETE(
            "/api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}/assignments/{assignmentId}",
            {
              params: {
                path: {
                  clubId,
                  groupId,
                  shiftId: change.shiftId,
                  assignmentId: change.assignmentId,
                },
              },
            },
          );
        else
          await api.DELETE(
            "/api/v1/clubs/{clubId}/duty-shifts/{shiftId}/assignments/{assignmentId}",
            {
              params: {
                path: { clubId, shiftId: change.shiftId, assignmentId: change.assignmentId },
              },
            },
          );
        return;
      }
      const body = { status: change.status };
      if (groupId)
        await api.POST(
          "/api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}/assignments/{assignmentId}/status",
          {
            params: {
              path: { clubId, groupId, shiftId: change.shiftId, assignmentId: change.assignmentId },
            },
            body,
          },
        );
      else
        await api.POST(
          "/api/v1/clubs/{clubId}/duty-shifts/{shiftId}/assignments/{assignmentId}/status",
          {
            params: {
              path: { clubId, shiftId: change.shiftId, assignmentId: change.assignmentId },
            },
            body,
          },
        );
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["admin", personId, clubId, "duties"] }),
        client.invalidateQueries({ queryKey: ["me", personId] }),
      ]),
  });
}
