// SPDX-License-Identifier: AGPL-3.0-only
// Members and joining in the app (P3.2 part B, #17): finding a club and
// asking to join, waiting lists, invitations by link or code, hand-overs,
// and for the club's registrars the members, join requests and
// invitations. Reads are cached (ADR 0040); writes need a connection.

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, type Schemas } from "./queries.ts";

export type ClubListing = Schemas["ClubListing"];
export type OpenGroups = Schemas["OpenGroups"];
export type MyJoinRequests = Schemas["MyJoinRequests"];
export type MyWaitlists = Schemas["MyWaitlists"];
export type MyHandovers = Schemas["MyHandovers"];
export type InvitationLookup = Schemas["InvitationLookup"];
export type RegisterMember = Schemas["RegisterMember"];
export type JoinRequestList = Schemas["JoinRequestList"];
export type Invitation = Schemas["Invitation"];
export type InvitationOptions = Schemas["InvitationOptions"];
export type InvitationCreated = Schemas["InvitationCreated"];

/** An invitation's secret: the token of a link, or a typed code. */
export type InvitationSecret = { token: string } | { code: string };

// --- Members joining ---------------------------------------------------------

export function useClubSearch(q: string) {
  const { api, personId } = useSession();
  const query = q.trim();
  return useQuery({
    queryKey: ["joining", personId, "club-search", query],
    queryFn: async () =>
      data(await api.GET("/api/v1/clubs", { params: { query: { q: query, limit: 20 } } })),
    enabled: personId !== null && query.length >= 2,
    staleTime: 60_000,
  });
}

export function useOpenGroups(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["joining", personId, "open-groups", clubId],
    queryFn: async () =>
      data(await api.GET("/api/v1/clubs/{clubId}/open-groups", { params: { path: { clubId } } })),
    enabled: personId !== null && clubId !== "",
  });
}

/** My (and my wards') applications, places in queues and hand-overs. */
export function useMyJoining() {
  const { api, personId } = useSession();
  const requests = useQuery({
    queryKey: ["joining", personId, "my-join-requests"],
    queryFn: async () => data(await api.GET("/api/v1/me/join-requests")),
    enabled: personId !== null,
  });
  const waitlists = useQuery({
    queryKey: ["joining", personId, "my-waitlists"],
    queryFn: async () => data(await api.GET("/api/v1/me/waitlists")),
    enabled: personId !== null,
  });
  const handovers = useQuery({
    queryKey: ["joining", personId, "my-handovers"],
    queryFn: async () => data(await api.GET("/api/v1/me/manager-handovers")),
    enabled: personId !== null,
  });
  return { requests, waitlists, handovers };
}

/** After joining or answering: my applications, clubs and groups. */
function useJoiningRefresh() {
  const client = useQueryClient();
  const { personId } = useSession();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["joining", personId] }),
      client.invalidateQueries({ queryKey: ["clubs"] }),
      client.invalidateQueries({ queryKey: ["groups"] }),
      client.invalidateQueries({ queryKey: ["me", personId] }),
    ]);
}

export function useAskToJoin(clubId: string) {
  const { api } = useSession();
  const refresh = useJoiningRefresh();
  return useMutation({
    mutationFn: async (input: {
      personIds: string[];
      preferredGroupIds: string[];
      message?: string;
    }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/join-requests", {
          params: { path: { clubId } },
          body: input,
        }),
      ),
    onSuccess: refresh,
  });
}

export function useApplyWaitlist() {
  const { api } = useSession();
  const refresh = useJoiningRefresh();
  return useMutation({
    mutationFn: async (input: { groupId: string; personId: string }) =>
      data(
        await api.POST("/api/v1/groups/{groupId}/waitlist", {
          params: { path: { groupId: input.groupId } },
          body: { personId: input.personId },
        }),
      ),
    onSuccess: refresh,
  });
}

export type JoiningAction =
  | { kind: "withdraw-request"; id: string }
  | { kind: "accept-offer" | "decline-offer" | "leave-queue"; id: string }
  | { kind: "accept-handover" | "decline-handover" | "cancel-handover"; id: string };

export function useJoiningAction() {
  const { api } = useSession();
  const refresh = useJoiningRefresh();
  return useMutation({
    mutationFn: async (action: JoiningAction) => {
      const entry = { params: { path: { entryId: action.id } } };
      const handover = { params: { path: { handoverId: action.id } } };
      switch (action.kind) {
        case "withdraw-request":
          await api.POST("/api/v1/me/join-requests/{joinRequestId}/withdraw", {
            params: { path: { joinRequestId: action.id } },
          });
          return;
        case "accept-offer":
          await api.POST("/api/v1/me/waitlists/{entryId}/accept", entry);
          return;
        case "decline-offer":
          await api.POST("/api/v1/me/waitlists/{entryId}/decline", entry);
          return;
        case "leave-queue":
          await api.POST("/api/v1/me/waitlists/{entryId}/withdraw", entry);
          return;
        case "accept-handover":
          await api.POST("/api/v1/manager-handovers/{handoverId}/accept", handover);
          return;
        case "decline-handover":
          await api.POST("/api/v1/manager-handovers/{handoverId}/decline", handover);
          return;
        case "cancel-handover":
          await api.POST("/api/v1/manager-handovers/{handoverId}/cancel", handover);
      }
    },
    onSuccess: refresh,
  });
}

/** What an invitation gives (a public lookup: also before signing in). */
export function useInvitationLookup(secret: InvitationSecret | null) {
  const { api } = useSession();
  return useQuery({
    queryKey: ["joining", "invitation", secret],
    queryFn: async () =>
      data(await api.GET("/api/v1/invitations/lookup", { params: { query: secret! } })),
    enabled: secret !== null,
    retry: false,
    gcTime: 0,
  });
}

export function useAcceptInvitation() {
  const { api } = useSession();
  const refresh = useJoiningRefresh();
  return useMutation({
    mutationFn: async (secret: InvitationSecret) =>
      data(await api.POST("/api/v1/invitations/accept", { body: secret })),
    onSuccess: refresh,
  });
}

// --- The club's registrars -----------------------------------------------------

export type RegisterStatus = "active" | "paused" | "left";

export function useMemberRegister(
  clubId: string,
  filter: { q: string; status: RegisterStatus; groupId: string | null },
) {
  const { api, personId } = useSession();
  const q = filter.q.trim();
  return useInfiniteQuery({
    queryKey: ["admin", personId, clubId, "members", q, filter.status, filter.groupId],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/members", {
          params: {
            path: { clubId },
            query: {
              limit: 50,
              status: filter.status as never,
              ...(q.length >= 1 ? { q } : {}),
              ...(filter.groupId ? { groupId: filter.groupId } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null && clubId !== "",
  });
}

export function useUpdateMembership(clubId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: { personId: string; status: RegisterStatus }) =>
      data(
        await api.PATCH("/api/v1/clubs/{clubId}/members/{personId}/membership", {
          params: { path: { clubId, personId: input.personId } },
          body: { status: input.status },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", personId, clubId, "members"] }),
  });
}

export function useJoinRequests(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["admin", personId, clubId, "join-requests"],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/join-requests", {
          params: { path: { clubId }, query: { status: "pending", limit: 50 } },
        }),
      ),
    enabled: personId !== null && clubId !== "",
  });
}

export function useDecideJoinRequest(clubId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      joinRequestId: string;
      decision: "approve" | "reject";
      message?: string;
    }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/join-requests/{joinRequestId}/decision", {
          params: { path: { clubId, joinRequestId: input.joinRequestId } },
          body: {
            decision: input.decision,
            ...(input.message ? { message: input.message } : {}),
          },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", personId, clubId] }),
  });
}

export function useInvitations(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["admin", personId, clubId, "invitations"],
    queryFn: async () =>
      data(await api.GET("/api/v1/clubs/{clubId}/invitations", { params: { path: { clubId } } })),
    enabled: personId !== null && clubId !== "",
  });
}

export function useInvitationOptions(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["admin", personId, clubId, "invitation-options"],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/invitation-options", {
          params: { path: { clubId } },
        }),
      ),
    enabled: personId !== null && clubId !== "",
  });
}

export function useCreateInvitation(clubId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      kind: "link" | "code";
      groups: { groupId: string; roleId?: string }[];
      clubRoleId?: string;
      expiresInDays: number;
      maxUses?: number;
    }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/invitations", {
          params: { path: { clubId } },
          body: input as never,
        }),
      ),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["admin", personId, clubId, "invitations"] }),
  });
}

export function useRevokeInvitation(clubId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (invitationId: string) => {
      await api.POST("/api/v1/clubs/{clubId}/invitations/{invitationId}/revoke", {
        params: { path: { clubId, invitationId } },
      });
    },
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["admin", personId, clubId, "invitations"] }),
  });
}
