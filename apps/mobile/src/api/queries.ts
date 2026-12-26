// SPDX-License-Identifier: AGPL-3.0-only
// Data hooks over the typed client. Keys include the ward when viewing as
// one, so a guardian's and a ward's data never mix in the cache. Responses
// are used as the generated types describe them, never parsed strictly:
// unknown fields and enum values from a newer server are tolerated (ADR 0029).

import { type ApiClient, ApiError, type components } from "@laganda/api-client";
import { DEFAULT_ATTENDANCE_LOCK_DAYS } from "@laganda/shared";
import {
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data } from "./response.ts";
import { serverNow } from "./server-clock.ts";

export type Schemas = components["schemas"];
export type Me = Schemas["Me"];
export type MyClubs = Schemas["MyClubs"];
export type MyClub = MyClubs["clubs"][number];
export type MyGroups = Schemas["MyGroups"];
export type MyWards = Schemas["MyWards"];
export type ClubDetail = Schemas["ClubDetail"];
export type Group = Schemas["Group"];
export type GroupDetail = Schemas["GroupDetail"];
export type RosterEntry = Schemas["GroupMemberList"]["items"][number];
export type PersonProfile = Schemas["PersonProfile"];
export type SessionEntry = Schemas["SessionList"]["sessions"][number];
export type ClientInfo = Schemas["ClientInfoResponse"];
export type Preferences = Schemas["Preferences"];

export { data };

/** The logged-in person's own data (never on behalf of a ward). */
export function useMe() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["me", personId],
    queryFn: async () => data(await api.GET("/api/v1/me")),
    enabled: personId !== null,
  });
}

/** One's own name, or a ward's one acts for: shown again wherever names are. */
export function useChangeName() {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: { personId: string; name: Schemas["UpdateNameRequest"] }) => {
      await api.PATCH("/api/v1/people/{personId}/name", {
        params: { path: { personId: change.personId } },
        body: change.name,
      });
    },
    // Names are in every list: all of them are read again when next shown.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

export function useMyWards() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["me", personId, "wards"],
    queryFn: async () => data(await api.GET("/api/v1/me/wards")),
    enabled: personId !== null,
  });
}

export type WardGuardians = Schemas["WardGuardians"];

/** A ward's guardians, relatives and contact persons (P1.3, read-only in the app). */
export function useWardGuardians(wardId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["me", personId, "wards", wardId, "guardians"],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/wards/{personId}/guardians", {
          params: { path: { personId: wardId } },
        }),
      ),
    enabled: personId !== null,
  });
}

/** Keys for data that follows "viewing as". */
export function useScope() {
  const { personId, viewingAs } = useSession();
  return [personId, viewingAs ?? "self"] as const;
}

export function useMyClubs() {
  const { api, personId } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["clubs", ...scope],
    queryFn: async () => data(await api.GET("/api/v1/me/clubs")),
    enabled: personId !== null,
  });
}

/** My permissions and roles in a club (P1.15 A2; "My roles"). */
export const myPermissionsQuery = (api: ApiClient, personId: string | null, clubId: string) => ({
  queryKey: ["me", personId, "permissions", clubId] as const,
  queryFn: async () =>
    data(await api.GET("/api/v1/me/permissions", { params: { query: { clubId } } })),
});

export function useMyPermissions(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({
    ...myPermissionsQuery(api, personId, clubId),
    enabled: personId !== null && clubId !== "",
  });
}

export const myGroupsQuery = (api: ApiClient, scope: Scope) => ({
  queryKey: ["groups", ...scope] as const,
  queryFn: async () => data(await api.GET("/api/v1/me/groups")),
});

export function useMyGroups() {
  const { api, personId } = useSession();
  return useQuery({ ...myGroupsQuery(api, useScope()), enabled: personId !== null });
}

export function useClub(clubId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["club", clubId, ...scope],
    queryFn: async () =>
      data(await api.GET("/api/v1/clubs/{clubId}", { params: { path: { clubId } } })),
    enabled: clubId !== "",
  });
}

/** The club's access state and plan (billing banners, P1.13). */
export function useEntitlements(clubId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["entitlements", clubId, ...scope],
    queryFn: async () =>
      data(await api.GET("/api/v1/clubs/{clubId}/entitlements", { params: { path: { clubId } } })),
  });
}

export function useClubGroups(clubId: string | null) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    enabled: clubId !== null,
    queryKey: ["club", clubId, "groups", ...scope],
    queryFn: async () => {
      // Clubs have tens of groups: read all pages for the tree.
      const items: Group[] = [];
      let cursor: string | undefined;
      do {
        const page = data(
          await api.GET("/api/v1/clubs/{clubId}/groups", {
            params: {
              path: { clubId: clubId ?? "" },
              query: { limit: 200, ...(cursor ? { cursor } : {}) },
            },
          }),
        );
        items.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return items;
    },
  });
}

export function useGroup(groupId: string, enabled = true) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["group", groupId, ...scope],
    enabled: enabled && groupId !== "",
    queryFn: async () =>
      data(await api.GET("/api/v1/groups/{groupId}", { params: { path: { groupId } } })),
  });
}

/** A collection's groups (P3.20): picked or by its rule, as the API gives them today. */
export function useCollection(groupId: string, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    enabled,
    queryKey: ["group", groupId, "collection", ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/collection", {
          params: { path: { groupId } },
        }),
      ),
  });
}

export const ROSTER_PAGE_SIZE = 50;

export function useRoster(groupId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useInfiniteQuery({
    queryKey: ["group", groupId, "members", ...scope],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/groups/{groupId}/members", {
          params: {
            path: { groupId },
            query: { limit: ROSTER_PAGE_SIZE, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
  });
}

export function usePerson(personId: string, clubId: string | null) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["person", personId, clubId, ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/people/{personId}", {
          params: { path: { personId }, query: clubId ? { clubId } : {} },
        }),
      ),
  });
}

export function useSessions() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["me", personId, "sessions"],
    queryFn: async () => data(await api.GET("/api/v1/me/sessions")),
    // Never shown from an old cache: it is a security screen.
    staleTime: 0,
  });
}

// Protected identity (P1.12): turning the global flag on or off. Afterwards
// every cached view may show the person differently: everything is
// refetched (the persisted cache of the affected clubs included).
export function useSetProtection() {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { personId: string; protected: boolean }) =>
      data(
        await api.PUT("/api/v1/people/{personId}/protection", {
          params: { path: { personId: input.personId }, query: {} },
          body: { protected: input.protected },
        }),
      ),
    onSettled: () => queryClient.invalidateQueries(),
  });
}

// Calendar subscriptions (P1.11): the list (never secrets) and creating one
// for my schedule and all my children; the app opens its webcal URL once.
export function useCalendarFeeds() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["me", personId, "calendar-feeds"],
    queryFn: async () => data(await api.GET("/api/v1/me/calendar-feeds")),
    enabled: personId !== null,
  });
}

export function useCreateCalendarFeed() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => data(await api.POST("/api/v1/me/calendar-feeds", { body: {} })),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["me", personId, "calendar-feeds"] }),
  });
}

export function useRevokeSession() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sessionId: string) => {
      await api.DELETE("/api/v1/me/sessions/{sessionId}", {
        params: { path: { sessionId } },
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["me", personId, "sessions"] }),
  });
}

export function useUpdatePreferences() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: Partial<Preferences>) =>
      data(await api.PATCH("/api/v1/me/preferences", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me", personId] }),
  });
}

/** Supported app versions, flags and server capabilities (ADR 0029). */
export function useClientInfo() {
  const { api } = useSession();
  return useQuery({
    queryKey: ["meta", "client"],
    queryFn: async () => data(await api.GET("/api/v1/meta/client")),
    staleTime: 3 * 60 * 60 * 1000,
    refetchOnWindowFocus: true,
  });
}

export function useSource() {
  const { api } = useSession();
  return useQuery({
    queryKey: ["meta", "source"],
    queryFn: async () => data(await api.GET("/api/v1/meta/source")),
    staleTime: 24 * 60 * 60 * 1000,
  });
}

// Activities (P1.4).
export type ScheduleEntry = Schemas["ScheduleEntry"];
export type SchedulePage = Schemas["SchedulePage"];
export type ActivityDetail = Schemas["ActivityDetail"];

/** How far ahead "My schedule" reads (one request; the API pages at 500). */
export const SCHEDULE_DAYS = 28;

/**
 * My schedule (and my wards'), across clubs. One key per viewer, not per
 * day, so the persisted cache still opens the screen offline tomorrow (the
 * screen leaves out what has ended).
 */
export function useSchedule() {
  const { api, personId } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["schedule", ...scope],
    queryFn: async () => {
      const now = Date.now();
      return data(
        await api.GET("/api/v1/me/schedule", {
          params: {
            query: {
              from: new Date(now - 2 * 3_600_000).toISOString(),
              to: new Date(now + SCHEDULE_DAYS * 86_400_000).toISOString(),
              limit: 500,
            },
          },
        }),
      );
    },
    enabled: personId !== null,
  });
}

export type Scope = readonly [string | null, string];

/** Query options shared by the screens and the prefetch (state/prefetch.ts): one cache entry each. */
export const activityQuery = (api: ApiClient, scope: Scope, activityId: string) => ({
  queryKey: ["activity", activityId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/activities/{activityId}", {
        params: { path: { activityId } },
      }),
    ),
});

export const responseSummaryQuery = (api: ApiClient, scope: Scope, activityId: string) => ({
  queryKey: ["responses", activityId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/activities/{activityId}/responses/summary", {
        params: { path: { activityId } },
      }),
    ),
});

export const eventQuery = (api: ApiClient, scope: Scope, eventId: string) => ({
  queryKey: ["event", eventId, ...scope] as const,
  queryFn: async () =>
    data(await api.GET("/api/v1/events/{eventId}", { params: { path: { eventId } } })),
});

// Programmes (P2.9): a programme's header and one day of it; cache first.
export type ProgrammeDetail = Schemas["ProgrammeDetail"];
export type ProgrammeTimeline = Schemas["ProgrammeTimeline"];

export const programmeQuery = (
  api: ApiClient,
  scope: Scope,
  clubId: string,
  programmeId: string,
) => ({
  queryKey: ["programme", programmeId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/clubs/{clubId}/programmes/{programmeId}", {
        params: { path: { clubId, programmeId } },
      }),
    ),
});

export const programmeTimelineQuery = (
  api: ApiClient,
  scope: Scope,
  clubId: string,
  programmeId: string,
  day: string,
) => ({
  queryKey: ["programme-timeline", programmeId, day, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/clubs/{clubId}/programmes/{programmeId}/timeline", {
        params: { path: { clubId, programmeId }, query: { day } },
      }),
    ),
});

export function useProgramme(clubId: string, programmeId: string) {
  const { api } = useSession();
  return useQuery(programmeQuery(api, useScope(), clubId, programmeId));
}

export function useProgrammeTimeline(clubId: string, programmeId: string, day: string | null) {
  const { api } = useSession();
  return useQuery({
    ...programmeTimelineQuery(api, useScope(), clubId, programmeId, day ?? ""),
    enabled: day !== null,
  });
}

export function useActivity(activityId: string) {
  const { api } = useSession();
  return useQuery(activityQuery(api, useScope(), activityId));
}

// Responses and attendance (P1.5); writes go through the outbox (outbox.ts).
export type ResponseSummary = Schemas["ResponseSummary"];
export type Attendance = Schemas["Attendance"];

export function useResponseSummary(activityId: string) {
  const { api } = useSession();
  return useQuery(responseSummaryQuery(api, useScope(), activityId));
}

/** The leaders' list of answers (P1.6b: leaders answer for participants); first 200. */
export function useResponseList(activityId: string, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["responses", activityId, "list", ...scope],
    enabled,
    queryFn: async () =>
      data(
        await api.GET("/api/v1/activities/{activityId}/responses", {
          params: { path: { activityId }, query: { limit: 200 } },
        }),
      ),
  });
}

/** The attendance sheet (leaders); kept in the cache for taking attendance offline. */
export const attendanceQuery = (api: ApiClient, scope: Scope, activityId: string) => ({
  queryKey: ["attendance", activityId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/activities/{activityId}/attendance", {
        params: { path: { activityId } },
      }),
    ),
});

export function useAttendance(activityId: string, enabled = true) {
  const { api } = useSession();
  return useQuery({ ...attendanceQuery(api, useScope(), activityId), enabled });
}

/** The sheets this phone has, without asking for any ("Närvaro" counts with them). */
export function useCachedSheets(activityIds: readonly string[]) {
  const { api } = useSession();
  const scope = useScope();
  return useQueries({
    queries: activityIds.map((id) => ({ ...attendanceQuery(api, scope, id), enabled: false })),
  });
}

// Events with sign-up (P1.6). Sign-up needs a connection (the server decides
// places): these are plain mutations, never queued in the outbox.
export type EventDetail = Schemas["EventDetail"];
export type MyEvents = Schemas["MyEvents"];
export type EventQuestion = Schemas["EventQuestion"];

export function useMyEvents() {
  const { api, personId } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["events", ...scope],
    queryFn: async () =>
      data(await api.GET("/api/v1/me/events", { params: { query: { limit: 50 } } })),
    enabled: personId !== null,
  });
}

export function useEvent(eventId: string) {
  const { api } = useSession();
  return useQuery(eventQuery(api, useScope(), eventId));
}

type RegistrationChange =
  | { action: "register"; personId: string; answers: Record<string, unknown> }
  | { action: "cancel" | "accept" | "decline"; personId: string };

/** Sign up, cancel, or answer an offer; the answer is the updated event. */
export function useRegistration(eventId: string) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  const scope = useScope();
  return useMutation({
    mutationFn: async (change: RegistrationChange) => {
      const path = { eventId, personId: change.personId };
      switch (change.action) {
        case "register":
          return data(
            await api.PUT("/api/v1/events/{eventId}/registrations/{personId}", {
              params: { path },
              body: { answers: change.answers },
            }),
          );
        case "cancel":
          return data(
            await api.DELETE("/api/v1/events/{eventId}/registrations/{personId}", {
              params: { path },
            }),
          );
        case "accept":
          return data(
            await api.POST("/api/v1/events/{eventId}/registrations/{personId}/accept", {
              params: { path },
            }),
          );
        case "decline":
          return data(
            await api.POST("/api/v1/events/{eventId}/registrations/{personId}/decline", {
              params: { path },
            }),
          );
      }
    },
    onSuccess: (event) => {
      queryClient.setQueryData(["event", eventId, ...scope], event);
      void queryClient.invalidateQueries({ queryKey: ["events"] });
      void queryClient.invalidateQueries({ queryKey: ["schedule"] });
    },
  });
}

// Notifications (P1.7): always the logged-in person's, never a ward's.
export type NotificationItem = Schemas["Notification"];
export type NotificationSettings = Schemas["NotificationSettingsResponse"];
export type NotificationSettingsUpdate = Schemas["UpdateNotificationSettings"];

export function useNotifications() {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: ["me", personId, "notifications"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/me/notifications", {
          params: { query: pageParam ? { cursor: pageParam } : {} },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null,
  });
}

export function useUnreadCount(enabled: boolean) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["me", personId, "notifications", "unread"],
    queryFn: async () => data(await api.GET("/api/v1/me/notifications/unread-count")).count,
    enabled: enabled && personId !== null,
    refetchOnWindowFocus: true,
  });
}

export function useMarkNotificationsRead() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: { ids: string[] } | { before: string }) =>
      data(await api.POST("/api/v1/me/notifications/read", { body })),
    onSuccess: (unread) => {
      queryClient.setQueryData(["me", personId, "notifications", "unread"], unread.count);
      void queryClient.invalidateQueries({
        queryKey: ["me", personId, "notifications"],
        exact: true,
      });
    },
  });
}

export function useNotificationSettings() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["me", personId, "notification-settings"],
    queryFn: async () => data(await api.GET("/api/v1/me/notification-settings")),
    enabled: personId !== null,
  });
}

/** What clubs' automations send me and my children (P3.10): beside the settings, which do not wait for it. */
export function useMessageAutomations() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["me", personId, "message-automations"],
    queryFn: async () => data(await api.GET("/api/v1/me/message-automations")),
    enabled: personId !== null,
  });
}

export function useUpdateNotificationSettings() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: NotificationSettingsUpdate) =>
      data(await api.PUT("/api/v1/me/notification-settings", { body })),
    onSuccess: (settings) =>
      queryClient.setQueryData(["me", personId, "notification-settings"], settings),
  });
}

// Privacy (P1.8a). The person's own data (never on behalf of a ward: the
// guardian's overview covers the wards). Cache first: the screen shows the
// cached consents at once; a change is shown at once and rolled back if the
// server refuses it.
export type MyConsents = Schemas["MyConsents"];
export type PrivacyPolicy = Schemas["PrivacyPolicy"];

export const myConsentsQuery = (api: ApiClient, personId: string | null) => ({
  queryKey: ["me", personId, "consents"] as const,
  queryFn: async () => data(await api.GET("/api/v1/me/consents")),
});

export function useMyConsents() {
  const { api, personId } = useSession();
  return useQuery({ ...myConsentsQuery(api, personId), enabled: personId !== null });
}

export const privacyPolicyQuery = (api: ApiClient, personId: string | null, clubId: string) => ({
  queryKey: ["me", personId, "privacy-policy", clubId] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/clubs/{clubId}/privacy-policy", {
        params: { path: { clubId } },
      }),
    ),
});

export function usePrivacyPolicy(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({ ...privacyPolicyQuery(api, personId, clubId), enabled: personId !== null });
}

interface ConsentChange {
  clubId: string;
  personId: string;
  purpose: Schemas["ConsentStatus"]["purpose"];
  /** The text version to give; null withdraws. */
  give: string | null;
}

export function useChangeConsent() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  const key = ["me", personId, "consents"];
  return useMutation({
    mutationFn: async (change: ConsentChange) => {
      const params = {
        path: { personId: change.personId, purpose: change.purpose },
        query: { clubId: change.clubId },
      };
      if (change.give) {
        await api.PUT("/api/v1/people/{personId}/consents/{purpose}", {
          params,
          body: { textVersion: change.give },
        });
      } else {
        await api.DELETE("/api/v1/people/{personId}/consents/{purpose}", { params });
      }
    },
    // Shown at once (optimistic), rolled back when the server refuses.
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<MyConsents>(key);
      if (previous) {
        queryClient.setQueryData<MyConsents>(key, {
          clubs: previous.clubs.map((club) =>
            club.clubId !== change.clubId
              ? club
              : {
                  ...club,
                  people: club.people.map((p) =>
                    p.person.id !== change.personId
                      ? p
                      : {
                          ...p,
                          purposes: p.purposes.map((s) =>
                            s.purpose !== change.purpose
                              ? s
                              : {
                                  ...s,
                                  mayGive: change.give === null,
                                  mayWithdraw: change.give !== null,
                                  // The server's answer (onSettled) fills in who gave it.
                                  consent: change.give
                                    ? ({
                                        textVersion: change.give,
                                        current: true,
                                        source: "self",
                                        givenAt: new Date().toISOString(),
                                        givenBy: null,
                                      } as unknown as Schemas["OpenConsent"])
                                    : null,
                                },
                          ),
                        },
                  ),
                },
          ),
        });
      }
      return { previous };
    },
    onError: (_error, _change, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
}

// Account deletion (P1.8b): the preview is cached like everything else but
// always refreshed before confirming; scheduling and cancelling update /me
// (the banner) and the preview.
export type AccountDeletionPreview = Schemas["AccountDeletionPreview"];

export const deletionPreviewQuery = (api: ApiClient, personId: string | null) => ({
  queryKey: ["me", personId, "account-deletion"] as const,
  queryFn: async () => data(await api.GET("/api/v1/me/account/deletion")),
});

export function useDeletionPreview() {
  const { api, personId } = useSession();
  return useQuery({ ...deletionPreviewQuery(api, personId), enabled: personId !== null });
}

export function useAccountDeletion() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  const settle = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["me", personId, "account-deletion"] }),
      queryClient.invalidateQueries({ queryKey: ["me", personId], exact: true }),
    ]);
  const schedule = useMutation({
    mutationFn: async (eraseWardIds: string[]) =>
      data(await api.POST("/api/v1/me/account/deletion", { body: { eraseWardIds } })),
    onSettled: settle,
  });
  const cancel = useMutation({
    mutationFn: async () => {
      data(await api.DELETE("/api/v1/me/account/deletion"));
    },
    onSettled: settle,
  });
  return { schedule, cancel };
}

// --- Chat (P2.1, ADR 0047) -------------------------------------------------

export type ChatSummary = Schemas["ChatSummary"];
export type ChatDetail = Schemas["ChatDetail"];
export type ChatMessage = Schemas["ChatMessage"];
export type ChatPerson = Schemas["ChatPerson"];

/**
 * "Mina kanaler": every chat the person is in, across clubs and groups (the
 * logged-in person's own, never a ward's). Refreshed by real-time events.
 */
export function useMyChats() {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: ["chats", personId],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/me/chats", {
          params: { query: { limit: 100, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null,
  });
}

export function useGroupChats(clubId: string | undefined, groupId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["chats", personId, "group", groupId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/chats", {
          params: { path: { clubId: clubId!, groupId } },
        }),
      ),
    enabled: personId !== null && clubId !== undefined,
  });
}

export function useChat(clubId: string, chatId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["chat", personId, chatId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/chats/{chatId}", {
          params: { path: { clubId, chatId } },
        }),
      ),
    enabled: personId !== null,
  });
}

/** A chat's messages, newest first (older pages with the cursor). */
export function useChatMessages(clubId: string, chatId: string, enabled: boolean) {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: ["chat", personId, chatId, "messages"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/chats/{chatId}/messages", {
          params: {
            path: { clubId, chatId },
            query: { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: enabled && personId !== null,
  });
}

/** Joining, accepting, leaving, push, reactions, edits and hiding: online actions. */
export function useChatActions(clubId: string, chatId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const path = { clubId, chatId };
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["chat", personId, chatId] });
    void client.invalidateQueries({ queryKey: ["chats", personId] });
  };
  return {
    join: useMutation({
      mutationFn: async () =>
        api.POST("/api/v1/clubs/{clubId}/chats/{chatId}/join", { params: { path } }),
      onSuccess: refresh,
    }),
    leave: useMutation({
      mutationFn: async () =>
        api.POST("/api/v1/clubs/{clubId}/chats/{chatId}/leave", { params: { path } }),
      onSuccess: refresh,
    }),
    push: useMutation({
      mutationFn: async (push: "all" | "mentions" | "off") =>
        api.PUT("/api/v1/clubs/{clubId}/chats/{chatId}/settings", {
          params: { path },
          body: { push },
        }),
      onSuccess: refresh,
    }),
    react: useMutation({
      mutationFn: async (input: { messageId: string; emoji: string; on: boolean }) =>
        api.POST("/api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}/reactions", {
          params: { path: { ...path, messageId: input.messageId } },
          body: { emoji: input.emoji, on: input.on },
        }),
      onSuccess: refresh,
    }),
    edit: useMutation({
      mutationFn: async (input: { messageId: string; body: string }) =>
        api.PATCH("/api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}", {
          params: { path: { ...path, messageId: input.messageId } },
          body: { body: input.body },
        }),
      onSuccess: refresh,
    }),
    hide: useMutation({
      mutationFn: async (messageId: string) =>
        api.DELETE("/api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}", {
          params: { path: { ...path, messageId } },
        }),
      onSuccess: refresh,
    }),
    read: useMutation({
      mutationFn: async (messageId: string) =>
        api.POST("/api/v1/clubs/{clubId}/chats/{chatId}/read", {
          params: { path },
          body: { messageId },
        }),
      onSuccess: () => void client.invalidateQueries({ queryKey: ["chats", personId] }),
    }),
  };
}

/** A ward's chats for their parent (who is in them, never the messages; P2.1 part B). */
export function useWardChats(wardId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["chats", personId, "ward", wardId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/wards/{personId}/chats", {
          params: { path: { personId: wardId }, query: { limit: 100 } },
        }),
      ),
    enabled: personId !== null,
  });
}

/** One-tap reports and moderation in a chat (P2.1 part B; online only). */
export function useChatSafety(clubId: string, chatId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const path = { clubId, chatId };
  return {
    report: useMutation({
      mutationFn: async (input: {
        messageId?: string;
        reason: "bullying" | "inappropriate" | "unsafe_contact" | "self_harm" | "other";
      }) =>
        data(
          await api.POST("/api/v1/clubs/{clubId}/chats/{chatId}/reports", {
            params: { path },
            body: input,
          }),
        ),
    }),
    moderate: useMutation({
      mutationFn: async (messageId: string) =>
        api.POST("/api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}/moderate", {
          params: { path: { ...path, messageId } },
          body: {},
        }),
      onSuccess: () => void client.invalidateQueries({ queryKey: ["chat", personId, chatId] }),
    }),
  };
}

/** Opens (or finds) the direct chat with a person; the API applies the rules (ADR 0047). */
export function useOpenDirectChat() {
  const { api } = useSession();
  return useMutation({
    mutationFn: async (input: { clubId: string; personId: string }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/direct-chats", {
          params: { path: { clubId: input.clubId } },
          body: { personId: input.personId },
        }),
      ),
  });
}

// --- Documents (P2.2, ADR 0049) ---------------------------------------------------

export type DocumentSummary = Schemas["DocumentSummary"];
export type MyDocument = Schemas["MyDocument"];

/**
 * "Mina dokument": the newest files of the person's (and their children's)
 * groups and clubs, the logged-in person's own. Cache first.
 */
export function useMyDocuments() {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: ["documents", personId, "mine"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/me/documents", {
          params: { query: { limit: 30, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null,
  });
}

/** A group's top-level folders (403/402 without access or the feature: the section stays hidden). */
export function useGroupFolders(clubId: string | undefined, groupId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["documents", personId, "group", groupId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/folders", {
          params: { path: { clubId: clubId!, groupId }, query: { limit: 100 } },
        }),
      ),
    enabled: personId !== null && clubId !== undefined,
  });
}

export function useFolder(clubId: string, folderId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["documents", personId, "folder", folderId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/folders/{folderId}", {
          params: { path: { clubId, folderId }, query: { limit: 100 } },
        }),
      ),
    enabled: personId !== null,
  });
}

/** The documents attached to an activity's or event's notice. */
export function useNoticeAttachments(kind: "activities" | "events", noticeId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["documents", personId, kind, noticeId],
    queryFn: async () =>
      data(
        kind === "activities"
          ? await api.GET("/api/v1/activities/{activityId}/attachments", {
              params: { path: { activityId: noticeId } },
            })
          : await api.GET("/api/v1/events/{eventId}/attachments", {
              params: { path: { eventId: noticeId } },
            }),
      ),
    enabled: personId !== null,
  });
}

/** A short-lived download link for a file's current version (opened in the browser). */
export function useDocumentLink() {
  const { api } = useSession();
  return useMutation({
    mutationFn: async ({ clubId, documentId }: { clubId: string; documentId: string }) =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/documents/{documentId}/download", {
          params: { path: { clubId, documentId } },
        }),
      ),
  });
}

/** The person looked at a group's documents: nothing there is new now. */
export function useMarkDocumentsSeen() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ clubId, groupId }: { clubId: string; groupId: string | null }) => {
      await api.POST("/api/v1/clubs/{clubId}/documents/seen", {
        params: { path: { clubId } },
        body: { groupId },
      });
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ["documents", personId, "mine"] }),
  });
}

// --- Announcements (P2.3, ADR 0053) -----------------------------------------------

export type Announcement = Schemas["Announcement"];
export type AnnouncementBoard = Schemas["AnnouncementBoard"];

/**
 * "Anslagstavlan": pinned announcements and the newest of the person's (and
 * their children's) clubs and groups, the logged-in person's own. Cache first.
 */
export function useMyAnnouncements() {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: ["announcements", personId, "board"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/me/announcements", {
          params: { query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null,
  });
}

/** A group's board (the first page); hidden without access. */
export function useGroupAnnouncements(clubId: string | undefined, groupId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["announcements", personId, "group", groupId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/announcements", {
          params: { path: { clubId: clubId!, groupId }, query: { limit: 10 } },
        }),
      ),
    enabled: personId !== null && clubId !== undefined,
  });
}

export function useAnnouncement(clubId: string, announcementId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["announcements", personId, "one", announcementId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/announcements/{announcementId}", {
          params: { path: { clubId, announcementId } },
        }),
      ),
    enabled: personId !== null,
  });
}

/** The person read an announcement: its board and inbox marks follow. */
export function useMarkAnnouncementRead() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ clubId, announcementId }: { clubId: string; announcementId: string }) => {
      await api.POST("/api/v1/clubs/{clubId}/announcements/{announcementId}/read", {
        params: { path: { clubId, announcementId } },
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["announcements", personId, "board"] });
      void queryClient.invalidateQueries({ queryKey: ["me", personId, "notifications"] });
    },
  });
}

// --- Governing documents and tasks (P2.4) ------------------------------------------

/** "Mina uppgifter": my and my children's open tasks (or the closed ones), by day. */
export function useMyTasks(status: "open" | "closed") {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: ["tasks", personId, status],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/me/tasks", {
          params: { query: { status, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null,
  });
}

/** Marks one of my (or my child's) tasks done or not done; the lists follow. */
export function useSetTaskStatus() {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      assignmentId,
      status,
    }: {
      assignmentId: string;
      status: "planned" | "done" | "missed";
    }) => {
      await api.POST("/api/v1/me/task-assignments/{assignmentId}/status", {
        params: { path: { assignmentId } },
        body: { status },
      });
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["tasks", personId] }),
  });
}

/** Documents waiting for my signature (signing happens on the web, with a second factor). */
export function useMySignatureRequests() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["documents", personId, "signatures"],
    queryFn: async () => data(await api.GET("/api/v1/me/signature-requests")),
    enabled: personId !== null,
  });
}

/** A governing document: the text in force (and a draft for its signers). */
export function useGoverningDocument(clubId: string, documentId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["documents", personId, "governing", documentId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/governing-documents/{documentId}", {
          params: { path: { clubId, documentId } },
        }),
      ),
    enabled: personId !== null,
  });
}

// --- Car pools (P2.5) ---------------------------------------------------------------

export const carpoolQuery = (api: ApiClient, scope: Scope, activityId: string) => ({
  queryKey: ["carpool", activityId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/activities/{activityId}/carpool", {
        params: { path: { activityId } },
      }),
    ),
});

/** The response types (nullable people are typed as the endpoints return them). */
export type Carpool = Awaited<ReturnType<ReturnType<typeof carpoolQuery>["queryFn"]>>;
export type CarpoolOffer = Carpool["offers"][number];

/** An activity's car pool (own travel only: `enabled` follows its transport mode). */
export function useCarpool(activityId: string, enabled: boolean) {
  const { api, personId } = useSession();
  return useQuery({ ...carpoolQuery(api, useScope(), activityId), enabled: enabled && !!personId });
}

/**
 * The car pools of the schedule's activities (P2.7c): one request per club,
 * cached with the car pools (refreshed after a booking). By activity ID.
 */
export function useCarpoolSummaries(items: readonly { activityId: string; clubId: string }[]) {
  const { api, personId } = useSession();
  const byClub = new Map<string, string[]>();
  for (const i of items) byClub.set(i.clubId, [...(byClub.get(i.clubId) ?? []), i.activityId]);
  const results = useQueries({
    queries: [...byClub].map(([clubId, ids]) => {
      const activityIds = ids.slice(0, 60).join(",");
      return {
        queryKey: ["carpool", "summaries", personId, clubId, activityIds],
        queryFn: async () =>
          data(
            await api.GET("/api/v1/clubs/{clubId}/carpool-summaries", {
              params: { path: { clubId }, query: { activityIds } },
            }),
          ),
        enabled: personId !== null && activityIds !== "",
      };
    }),
  });
  return new Map(
    results.flatMap((r) => r.data?.items ?? []).map((s) => [s.activityId, s] as const),
  );
}
export type CarpoolSummary =
  ReturnType<typeof useCarpoolSummaries> extends Map<string, infer S> ? S : never;

/** "Mina samåkningar": my drives and my own and my children's seats. */
export function useMyCarpools() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["carpool", "mine", personId],
    queryFn: async () => data(await api.GET("/api/v1/me/carpools")),
    enabled: personId !== null,
  });
}

/** After a change the activity's car pool and "Mina samåkningar" are fetched again. */
function useCarpoolRefresh() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["carpool"] });
}

/** Offers seats in my car (and the return trip). */
export function useOfferCarpool(activityId: string) {
  const { api } = useSession();
  const refresh = useCarpoolRefresh();
  return useMutation({
    mutationFn: async (body: Schemas["CreateCarpoolOffer"]) =>
      data(
        await api.POST("/api/v1/activities/{activityId}/carpool/offers", {
          params: { path: { activityId } },
          body,
        }),
      ),
    onSuccess: refresh,
  });
}

/** Books a seat for me or my child. */
export function useBookCarpoolSeat(activityId: string) {
  const { api } = useSession();
  const refresh = useCarpoolRefresh();
  return useMutation({
    mutationFn: async ({ offerId, ...body }: { offerId: string } & Schemas["BookCarpoolSeat"]) =>
      data(
        await api.POST("/api/v1/activities/{activityId}/carpool/offers/{offerId}/bookings", {
          params: { path: { activityId, offerId } },
          body,
        }),
      ),
    onSuccess: refresh,
  });
}

/** Cancels a seat (the passenger, who booked it, a guardian or the driver). */
export function useCancelCarpoolSeat(activityId: string) {
  const { api } = useSession();
  const refresh = useCarpoolRefresh();
  return useMutation({
    mutationFn: async ({ offerId, bookingId }: { offerId: string; bookingId: string }) => {
      await api.DELETE(
        "/api/v1/activities/{activityId}/carpool/offers/{offerId}/bookings/{bookingId}",
        { params: { path: { activityId, offerId, bookingId } } },
      );
    },
    onSuccess: refresh,
  });
}

/** A guardian confirms that the child may be the only child with the driver. */
export function useConfirmCarpoolSeat() {
  const { api } = useSession();
  const refresh = useCarpoolRefresh();
  return useMutation({
    mutationFn: async (bookingId: string) => {
      await api.POST("/api/v1/me/carpool-bookings/{bookingId}/confirm", {
        params: { path: { bookingId } },
      });
    },
    onSuccess: refresh,
  });
}

// --- Volunteer duties (P2.6) ---------------------------------------------------------

export const activityDutiesQuery = (api: ApiClient, scope: Scope, activityId: string) => ({
  queryKey: ["duties", "activity", activityId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/activities/{activityId}/duty-shifts", {
        params: { path: { activityId } },
      }),
    ),
});

export const myDutiesQuery = (api: ApiClient, scope: Scope, clubId: string) => ({
  queryKey: ["duties", "mine", clubId, ...scope] as const,
  queryFn: async () => data(await api.GET("/api/v1/me/duties", { params: { query: { clubId } } })),
});

/** The response types (nullable people are typed as the endpoints return them). */
export type DutyShift = Awaited<
  ReturnType<ReturnType<typeof activityDutiesQuery>["queryFn"]>
>["items"][number];
export type MyDuties = Awaited<ReturnType<ReturnType<typeof myDutiesQuery>["queryFn"]>>;

/** An activity's shifts (who is on them as the club's visibility allows). */
export function useActivityDuties(activityId: string) {
  const { api, personId } = useSession();
  return useQuery({ ...activityDutiesQuery(api, useScope(), activityId), enabled: !!personId });
}

/** My family's quotas, open shifts and swaps in a club ("Mina uppgifter"). */
export function useMyDuties(clubId: string | null) {
  const { api, personId } = useSession();
  return useQuery({
    ...myDutiesQuery(api, useScope(), clubId ?? ""),
    enabled: !!personId && !!clubId,
  });
}

/** After a change the shifts, "Mina uppgifter" and the schedule are fetched again. */
function useDutyRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["duties"] });
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["schedule"] });
  };
}

/** Signs me (or my child) up for a shift, counting for one of my players. */
export function useDutySignUp() {
  const { api } = useSession();
  const refresh = useDutyRefresh();
  return useMutation({
    mutationFn: async ({
      clubId,
      shiftId,
      ...body
    }: { clubId: string; shiftId: string } & Schemas["DutySignUp"]) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/duty-shifts/{shiftId}/signups", {
          params: { path: { clubId, shiftId } },
          body,
        }),
      ),
    onSuccess: refresh,
  });
}

/** Cancels my own sign-up (an assigned shift is changed by its planner or by a swap). */
export function useDutyCancel() {
  const { api } = useSession();
  const refresh = useDutyRefresh();
  return useMutation({
    mutationFn: async ({
      clubId,
      shiftId,
      assignmentId,
    }: {
      clubId: string;
      shiftId: string;
      assignmentId: string;
    }) => {
      await api.DELETE("/api/v1/clubs/{clubId}/duty-shifts/{shiftId}/signups/{assignmentId}", {
        params: { path: { clubId, shiftId, assignmentId } },
      });
    },
    onSuccess: refresh,
  });
}

/** Offers my shift to another family, or asks to take over someone's. */
export function useCreateDutySwap() {
  const { api } = useSession();
  const refresh = useDutyRefresh();
  return useMutation({
    mutationFn: async ({
      clubId,
      assignmentId,
      ...body
    }: { clubId: string; assignmentId: string } & Schemas["CreateDutySwap"]) => {
      await api.POST("/api/v1/clubs/{clubId}/duty-assignments/{assignmentId}/swaps", {
        params: { path: { clubId, assignmentId } },
        body,
      });
    },
    onSuccess: refresh,
  });
}

/** Takes an offered shift, accepts or declines a request, or withdraws my own swap. */
export function useAnswerDutySwap() {
  const { api } = useSession();
  const refresh = useDutyRefresh();
  return useMutation({
    mutationFn: async ({
      clubId,
      swapId,
      answer,
      body,
    }: {
      clubId: string;
      swapId: string;
      answer: "take" | "accept" | "decline" | "withdraw";
      body?: Schemas["TakeDutySwap"];
    }) => {
      const params = { path: { clubId, swapId } };
      if (answer === "take") {
        await api.POST("/api/v1/clubs/{clubId}/duty-swaps/{swapId}/take", {
          params,
          body: body ?? {},
        });
      } else if (answer === "accept") {
        await api.POST("/api/v1/clubs/{clubId}/duty-swaps/{swapId}/accept", { params });
      } else if (answer === "decline") {
        await api.POST("/api/v1/clubs/{clubId}/duty-swaps/{swapId}/decline", { params });
      } else {
        await api.POST("/api/v1/clubs/{clubId}/duty-swaps/{swapId}/withdraw", { params });
      }
    },
    onSuccess: refresh,
  });
}

// --- Everyday actions (P2.7g) --------------------------------------------------------
// Creating and changing need a connection (no queued creates): plain mutations
// that refresh what they change. Field errors come back in the ApiError's
// problem details (components/form.tsx).

export type Location = NonNullable<Schemas["Location"]>;
export type GroupCalendar = Schemas["GroupCalendar"];
export type PersonalCarpoolSettings = NonNullable<Schemas["PersonalCarpoolSettings"]>;

/**
 * A group's coming activities (four weeks) and whether the viewer manages
 * them. `enabled`: false for sections and collections, which have no
 * activities of their own (P3.20).
 */
export function useGroupCalendar(groupId: string, enabled = true) {
  const { api, personId } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["group", groupId, "calendar", ...scope],
    queryFn: async () => {
      const now = Date.now();
      return data(
        await api.GET("/api/v1/groups/{groupId}/activities", {
          params: {
            path: { groupId },
            query: {
              from: new Date(now - 2 * 3_600_000).toISOString(),
              to: new Date(now + SCHEDULE_DAYS * 86_400_000).toISOString(),
              limit: 50,
            },
          },
        }),
      );
    },
    enabled: personId !== null && enabled,
  });
}

/** The club's places for the activity form (archived ones left out). */
export function useLocations(clubId: string | undefined) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["club", clubId, "locations", personId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/locations", {
          params: { path: { clubId: clubId! }, query: { limit: 200, usage: "false" } },
        }),
      ).items.filter((l): l is Location => l !== null && !l.archived),
    enabled: personId !== null && clubId !== undefined,
  });
}

/** A group's members for the call-up list, the guests and the channel's leaders (first 200). */
export function useGroupMembers(groupId: string | null) {
  const { api, personId } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["group", groupId, "members", "all", ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/members", {
          params: { path: { groupId: groupId! }, query: { limit: 200 } },
        }),
      ).items,
    enabled: personId !== null && groupId !== null,
  });
}

/** After an activity changes: the activity, the schedule and the group's lists. */
function useActivityRefresh() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of ["activity", "schedule", "group", "responses", "carpool", "attendance"]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
}

export type ActivityDefaults = Schemas["ActivityDefaults"];
/** The kind a new activity of the group begins with (P3.33 B5); an older server has none. */
export function useActivityDefaults(groupId: string, enabled = true) {
  const { api, personId } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["group", groupId, "activityDefaults", ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/activity-defaults", {
          params: { path: { groupId } },
        }),
      ),
    enabled: enabled && personId !== null,
  });
}

/** How many are told if the activity is cancelled now (P3.33): asked for each time, never kept. */
export function useCancellation(activityId: string, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["activity", activityId, "cancellation", ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/activities/{activityId}/cancellation", {
          params: { path: { activityId } },
        }),
      ),
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useCreateActivity(groupId: string) {
  const { api } = useSession();
  const refresh = useActivityRefresh();
  return useMutation({
    mutationFn: async (body: Schemas["CreateActivityRequest"]) =>
      data(
        await api.POST("/api/v1/groups/{groupId}/activities", {
          params: { path: { groupId } },
          body,
        }),
      ),
    onSuccess: refresh,
  });
}

export function useUpdateActivity(activityId: string) {
  const { api } = useSession();
  const refresh = useActivityRefresh();
  return useMutation({
    mutationFn: async (body: Schemas["UpdateActivityRequest"]) =>
      data(
        await api.PATCH("/api/v1/activities/{activityId}", {
          params: { path: { activityId } },
          body,
        }),
      ),
    onSuccess: refresh,
  });
}

/** Cancels (with a reason) or restores an activity. */
export function useCancelActivity(activityId: string) {
  const { api } = useSession();
  const refresh = useActivityRefresh();
  return useMutation({
    mutationFn: async (change: { cancel: true; reason: string } | { cancel: false }) => {
      if (change.cancel) {
        const reason = change.reason.trim();
        await api.POST("/api/v1/activities/{activityId}/cancel", {
          params: { path: { activityId } },
          body: reason ? { reason } : {},
        });
      } else {
        await api.POST("/api/v1/activities/{activityId}/restore", {
          params: { path: { activityId } },
        });
      }
    },
    onSuccess: refresh,
  });
}

/** My and my wards' clothing sizes (P2.11); kept in the cache like the settings. */
export type MySizes = Schemas["MySizes"];
export function useMySizes() {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["sizes", "mine", ...scope],
    queryFn: async () => data(await api.GET("/api/v1/me/sizes")),
  });
}

/** Saves one person's sizes, or confirms them ("Ja, stämmer"). */
export function useSaveSizes() {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      change:
        | {
            personId: string;
            sizes: { top: string | null; bottom: string | null; shoe: string | null };
          }
        | { personId: string; confirm: true },
    ) => {
      if ("confirm" in change) {
        return data(
          await api.POST("/api/v1/me/sizes/{personId}/confirm", {
            params: { path: { personId: change.personId } },
          }),
        );
      }
      return data(
        await api.PUT("/api/v1/me/sizes/{personId}", {
          params: { path: { personId: change.personId } },
          body: change.sizes as Schemas["SetClothingSizesRequest"],
        }),
      );
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["sizes"] }),
  });
}

/** A team's sizes and jersey numbers (its leaders, read-only in the app). */
export function useGroupSizes(groupId: string, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["sizes", "group", groupId, ...scope],
    enabled,
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/sizes", {
          params: { path: { groupId }, query: { limit: 500 } },
        }),
      ),
  });
}

/** My and my wards' dietary needs (P3.4, ADR 0062); kept in the cache like the sizes. */
export type MyDietary = Schemas["MyDietary"];
export function useMyDietary() {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["dietary", "mine", ...scope],
    queryFn: async () => data(await api.GET("/api/v1/me/dietary")),
  });
}

/** Saves one person's needs with the consent given, or withdraws it (deletes them). */
export function useSaveDietary() {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      change:
        | { personId: string; needs: Schemas["SetDietaryNeedsRequest"] }
        | { personId: string; withdraw: true },
    ) => {
      const params = { path: { personId: change.personId } };
      if ("withdraw" in change) {
        await api.DELETE("/api/v1/me/dietary/{personId}", { params });
        return null;
      }
      return data(await api.PUT("/api/v1/me/dietary/{personId}", { params, body: change.needs }));
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["dietary"] }),
  });
}

/** A team's dietary needs and counts (its leaders, read-only in the app; cached for the cup). */
export function useGroupDietary(groupId: string, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["dietary", "group", groupId, ...scope],
    enabled,
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/dietary", {
          params: { path: { groupId }, query: { limit: 500 } },
        }),
      ),
  });
}

/** An activity's call-up (P2.10): leaders toggle single people. */
export type Invitees = Schemas["Invitees"];
export function useInvitees(activityId: string, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["invitees", activityId, ...scope],
    enabled,
    queryFn: async () =>
      data(
        await api.GET("/api/v1/activities/{activityId}/invitees", {
          params: { path: { activityId } },
        }),
      ),
  });
}

/** Calls one person up or takes the call-up back (with a reason once it went out). */
export function useSetInvitee(activityId: string) {
  const { api } = useSession();
  const refresh = useActivityRefresh();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: { personId: string; calledUp: boolean; reason?: string }) => {
      const reason = change.reason?.trim();
      return data(
        await api.PUT("/api/v1/activities/{activityId}/invitees/{personId}", {
          params: { path: { activityId, personId: change.personId } },
          body: { calledUp: change.calledUp, ...(reason ? { revocationReason: reason } : {}) },
        }),
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["invitees", activityId] });
      refresh();
    },
  });
}

/** How far back "Närvaro" looks until the club has said how long its attendance is open. */
export const ATTENDANCE_LOOKBACK_DAYS = DEFAULT_ATTENDANCE_LOCK_DAYS;

/**
 * "Närvaro": the sessions of the groups I lead that have started, as far
 * back as they are open for marks; how many marks they lack is in
 * attendance-logic.ts. One request per group, cached.
 */
export function useSessionsWaitingForAttendance(groupIds: readonly string[]) {
  const { api, personId } = useSession();
  const scope = useScope();
  const client = useQueryClient();
  const results = useQueries({
    queries: groupIds.map((groupId) => {
      const queryKey = ["attendance", "group", groupId, ...scope];
      const read = async (days: number) => {
        const now = serverNow();
        return data(
          await api.GET("/api/v1/groups/{groupId}/attendance", {
            params: {
              path: { groupId },
              query: {
                from: new Date(now - days * 86_400_000).toISOString(),
                to: new Date(now).toISOString(),
                // The sessions only: the member statistics' page is one person.
                limit: 1,
              },
            },
          }),
        );
      };
      return {
        queryKey,
        queryFn: async () => {
          const known =
            client.getQueryData<Schemas["GroupAttendance"]>(queryKey)?.lockDays ??
            ATTENDANCE_LOOKBACK_DAYS;
          const page = await read(known);
          // A club that locks later than most, the first time.
          return page.lockDays && page.lockDays > known ? read(page.lockDays) : page;
        },
        enabled: personId !== null,
      };
    }),
  });
  return {
    results,
    sessions: results.flatMap((r, index) =>
      (r.data?.sessions ?? []).map((s) => ({
        ...s,
        groupId: groupIds[index]!,
        lockDays: r.data!.lockDays,
        readAt: r.dataUpdatedAt,
        timeZone: r.data!.timeZone,
      })),
    ),
  };
}

// Car pools (P2.7f in the app): my defaults, changing and removing my car.

export function useMyCarpoolSettings() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["carpool", "settings", personId],
    queryFn: async () => data(await api.GET("/api/v1/me/carpool-settings")),
    enabled: personId !== null,
  });
}

export function useSaveMyCarpoolSettings() {
  const { api } = useSession();
  const refresh = useCarpoolRefresh();
  return useMutation({
    mutationFn: async (settings: PersonalCarpoolSettings | null) =>
      data(await api.PUT("/api/v1/me/carpool-settings", { body: { settings } })),
    onSuccess: refresh,
  });
}

export function useUpdateCarpoolOffer(activityId: string) {
  const { api } = useSession();
  const refresh = useCarpoolRefresh();
  return useMutation({
    // 204 No Content: nothing to unwrap.
    mutationFn: async ({
      offerId,
      ...body
    }: { offerId: string } & Schemas["UpdateCarpoolOffer"]) => {
      await api.PATCH("/api/v1/activities/{activityId}/carpool/offers/{offerId}", {
        params: { path: { activityId, offerId } },
        body,
      });
    },
    onSuccess: refresh,
  });
}

/** Removes my car; the API tells the passengers' bookers. */
export function useDeleteCarpoolOffer(activityId: string) {
  const { api } = useSession();
  const refresh = useCarpoolRefresh();
  return useMutation({
    mutationFn: async (offerId: string) => {
      await api.DELETE("/api/v1/activities/{activityId}/carpool/offers/{offerId}", {
        params: { path: { activityId, offerId } },
      });
    },
    onSuccess: refresh,
  });
}

/** "Skapa samåkning" (P2.7f): my car there and home from my defaults, one tap. */
export function useQuickCarpool() {
  const { api } = useSession();
  const refresh = useCarpoolRefresh();
  return useMutation({
    mutationFn: async ({
      activityId,
      settings,
      returnPlace,
    }: {
      activityId: string;
      settings: PersonalCarpoolSettings;
      returnPlace: string | null;
    }) =>
      data(
        await api.POST("/api/v1/activities/{activityId}/carpool/offers", {
          params: { path: { activityId } },
          body: {
            direction: "out",
            willingOnly: false,
            seats: settings.seats,
            departurePlace: settings.departurePlace,
            note: settings.note,
            withReturn: true,
            returnDeparturePlace: returnPlace,
          },
        }),
      ),
    onSuccess: refresh,
  });
}

// Announcements (P2.3 in the app): write and send, edit, withdraw.

export type AnnouncementAudience = Schemas["AnnouncementAudience"];

/** How many an audience reaches, before sending. */
/**
 * A group's own audience: a section with every group below it, a
 * collection's groups (P3.20, ADR 0069), else the group.
 */
export function groupAudience(
  groupId: string,
  kind: string | undefined,
): [{ kind: "group" | "group_tree" | "collection"; groupId: string }] {
  return [
    {
      kind: kind === "section" ? "group_tree" : kind === "collection" ? "collection" : "group",
      groupId,
    },
  ];
}

export function useAnnouncementPreview(
  clubId: string,
  groupId: string | null,
  enabled: boolean,
  groupKind?: string,
) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["announcements", personId, "preview", clubId, groupId, groupKind ?? null],
    queryFn: async () =>
      groupId
        ? data(
            await api.POST("/api/v1/clubs/{clubId}/groups/{groupId}/announcements/preview", {
              params: { path: { clubId, groupId } },
              body: { audience: groupAudience(groupId, groupKind) },
            }),
          )
        : data(
            await api.POST("/api/v1/clubs/{clubId}/announcements/preview", {
              params: { path: { clubId } },
              body: { audience: [{ kind: "club" }] },
            }),
          ),
    enabled: personId !== null && enabled,
  });
}

function useAnnouncementRefresh() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["announcements"] });
}

export function useCreateAnnouncement() {
  const { api } = useSession();
  const refresh = useAnnouncementRefresh();
  return useMutation({
    mutationFn: async ({
      clubId,
      groupId,
      body,
    }: {
      clubId: string;
      groupId: string | null;
      body: Schemas["CreateAnnouncement"];
    }) =>
      groupId
        ? data(
            await api.POST("/api/v1/clubs/{clubId}/groups/{groupId}/announcements", {
              params: { path: { clubId, groupId } },
              body,
            }),
          )
        : data(
            await api.POST("/api/v1/clubs/{clubId}/announcements", {
              params: { path: { clubId } },
              body,
            }),
          ),
    onSuccess: refresh,
  });
}

export function useUpdateAnnouncement(clubId: string, announcementId: string) {
  const { api } = useSession();
  const refresh = useAnnouncementRefresh();
  return useMutation({
    // 204 No Content: nothing to unwrap.
    mutationFn: async (body: Schemas["UpdateAnnouncement"]) => {
      await api.PATCH("/api/v1/clubs/{clubId}/announcements/{announcementId}", {
        params: { path: { clubId, announcementId } },
        body,
      });
    },
    onSuccess: refresh,
  });
}

export function useWithdrawAnnouncement(clubId: string, announcementId: string) {
  const { api } = useSession();
  const refresh = useAnnouncementRefresh();
  return useMutation({
    mutationFn: async () => {
      await api.POST("/api/v1/clubs/{clubId}/announcements/{announcementId}/withdraw", {
        params: { path: { clubId, announcementId } },
      });
    },
    onSuccess: refresh,
  });
}

// Chat (P2.1 in the app): a new channel in a group.

export function useCreateGroupChannel(clubId: string, groupId: string) {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: Schemas["CreateChannel"]) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/groups/{groupId}/chats", {
          params: { path: { clubId, groupId } },
          body,
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["chats", personId] }),
  });
}

/** The members of several groups (the attendance's guests): one request each, first 200. */
export function useGroupsMembers(groupIds: readonly string[]) {
  const { api, personId } = useSession();
  const scope = useScope();
  return useQueries({
    queries: groupIds.map((groupId) => ({
      queryKey: ["group", groupId, "members", "all", ...scope],
      queryFn: async () =>
        data(
          await api.GET("/api/v1/groups/{groupId}/members", {
            params: { path: { groupId }, query: { limit: 200 } },
          }),
        ).items,
      enabled: personId !== null,
    })),
  });
}

// --- Payments (P3.6, ADR 0064) -------------------------------------------------------------
// "Mina betalningar" (cached like other lists) and one request; paying and
// asking about a pending payment need a connection. Each answer is the
// request as it now stands, so the screen shows it at once.

export type PaymentRequest = Schemas["PaymentRequest"];

export function useMyPayments() {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["payments", "mine", ...scope],
    queryFn: async () => data(await api.GET("/api/v1/me/payments")),
  });
}

export type MyPayment = NonNullable<ReturnType<typeof useMyPayments>["data"]>["items"][number];

const paymentRequestKey = (scope: Scope, requestId: string) =>
  ["payments", "request", requestId, ...scope] as const;

export function usePaymentRequest(clubId: string, requestId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: paymentRequestKey(scope, requestId),
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/payment-requests/{requestId}", {
          params: { path: { clubId, requestId } },
        }),
      ),
  });
}

/** A short-lived link to the PDF receipt of a payment, or of its latest refund (P3.9). */
export function usePaymentReceipt(clubId: string, requestId: string) {
  const { api } = useSession();
  return useMutation({
    mutationFn: async (kind: "payment" | "refund") =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/payment-requests/{requestId}/receipt", {
          params: { path: { clubId, requestId }, query: { kind } },
        }),
      ),
  });
}

/** Starts a payment (`start`) or asks about a pending one (`refresh`). */
export function usePayment(clubId: string, requestId: string) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  const scope = useScope();
  return useMutation({
    mutationFn: async (
      change:
        | { action: "start"; method: PaymentRequest["methods"][number] }
        | { action: "refresh"; paymentId: string },
    ) =>
      change.action === "start"
        ? data(
            await api.POST("/api/v1/clubs/{clubId}/payment-requests/{requestId}/payments", {
              params: { path: { clubId, requestId } },
              body: { method: change.method },
            }),
          )
        : data(
            await api.POST("/api/v1/clubs/{clubId}/payments/{paymentId}/refresh", {
              params: { path: { clubId, paymentId: change.paymentId } },
            }),
          ),
    onSuccess: (request) => {
      // The answer leaves out the receipt and methods (the request's own page has them).
      const before = queryClient.getQueryData<PaymentRequest>(paymentRequestKey(scope, requestId));
      queryClient.setQueryData(paymentRequestKey(scope, requestId), {
        ...request,
        methods: request.methods.length > 0 ? request.methods : (before?.methods ?? []),
      });
      if (request.payment?.status !== "pending") {
        void queryClient.invalidateQueries({ queryKey: ["payments"] });
        // An invoice's request (P3.7): the invoice is paid with it.
        if (request.purpose === "invoice")
          void queryClient.invalidateQueries({ queryKey: ["fees"] });
        if (request.eventId)
          void queryClient.invalidateQueries({ queryKey: ["event", request.eventId] });
      }
    },
  });
}

// --- Member fees (P3.7, ADR 0065) ------------------------------------------------------------
// My and my wards' invoices in "Avgifter och betalningar" (cached; the open
// ones are prefetched, so opening one never waits), one invoice, its PDF
// link (needs a connection) and a group's paid-or-not list for leaders.

export type FeeInvoiceSummary = Schemas["FeeInvoiceSummary"];
export type FeeInvoice = Schemas["FeeInvoice"];

const feeInvoiceKey = (scope: Scope, invoiceId: string) =>
  ["fees", "invoice", invoiceId, ...scope] as const;

async function fetchFeeInvoice(api: ApiClient, clubId: string, invoiceId: string) {
  return data(
    await api.GET("/api/v1/clubs/{clubId}/fee-invoices/{invoiceId}", {
      params: { path: { clubId, invoiceId } },
    }),
  );
}

export function useMyFees() {
  const { api } = useSession();
  const queryClient = useQueryClient();
  const scope = useScope();
  return useQuery({
    queryKey: ["fees", "mine", ...scope],
    queryFn: async () => {
      const page = data(await api.GET("/api/v1/me/fees", { params: { query: { limit: 50 } } }));
      for (const i of page.items) {
        if (i.kind === "invoice" && i.status !== "credited" && i.balanceMinor > 0) {
          void queryClient.prefetchQuery({
            queryKey: feeInvoiceKey(scope, i.id),
            queryFn: () => fetchFeeInvoice(api, i.clubId, i.id),
          });
        }
      }
      return page;
    },
  });
}

export function useFeeInvoice(clubId: string, invoiceId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: feeInvoiceKey(scope, invoiceId),
    queryFn: () => fetchFeeInvoice(api, clubId, invoiceId),
  });
}

/** A short-lived link to the invoice's PDF (or a reminder's), opened at once. */
export function useFeeInvoicePdf(clubId: string, invoiceId: string) {
  const { api } = useSession();
  return useMutation({
    mutationFn: async (reminderId: string | null) =>
      reminderId
        ? data(
            await api.GET(
              "/api/v1/clubs/{clubId}/fee-invoices/{invoiceId}/reminders/{reminderId}/pdf",
              {
                params: { path: { clubId, invoiceId, reminderId } },
              },
            ),
          )
        : data(
            await api.GET("/api/v1/clubs/{clubId}/fee-invoices/{invoiceId}/pdf", {
              params: { path: { clubId, invoiceId } },
            }),
          ),
  });
}

export function useGroupFees(clubId: string, groupId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["fees", "group", groupId, ...scope],
    // null: the club has not turned the leaders' view on.
    queryFn: async () => {
      try {
        return data(
          await api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/fees", {
            params: { path: { clubId, groupId } },
          }),
        );
      } catch (error) {
        if (error instanceof ApiError && error.problem?.detail === "fees_leader_view_off")
          return null;
        throw error;
      }
    },
  });
}
