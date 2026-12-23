// SPDX-License-Identifier: AGPL-3.0-only
// Badges in the app (P3.23 part C, ADR 0073): a group's and a person's,
// cached like the rest (ADR 0040). Giving and taking back need a connection;
// the club's list is changed on the web.

import type { ApiClient } from "@laganda/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, type Schemas, type Scope, useScope } from "./queries.ts";

export type GroupBadges = Schemas["GroupBadges"];

export const groupBadgesQuery = (api: ApiClient, scope: Scope, groupId: string) => ({
  queryKey: ["group", groupId, "badges", ...scope] as const,
  queryFn: async () =>
    data(await api.GET("/api/v1/groups/{groupId}/badge-awards", { params: { path: { groupId } } })),
});

export function useGroupBadges(groupId: string, enabled = true) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({ ...groupBadgesQuery(api, scope, groupId), enabled });
}

export function useGiveBadge(groupId: string) {
  const { api } = useSession();
  const scope = useScope();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: Schemas["GiveBadge"]) =>
      data(
        await api.POST("/api/v1/groups/{groupId}/badge-awards", {
          params: { path: { groupId } },
          body,
        }),
      ),
    onSuccess: (view) => {
      client.setQueryData(groupBadgesQuery(api, scope, groupId).queryKey, view);
      void client.invalidateQueries({ queryKey: ["personBadges"] });
    },
  });
}

export function useTakeBackBadge(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (awardId: string) =>
      data(
        await api.DELETE("/api/v1/groups/{groupId}/badge-awards/{awardId}", {
          params: { path: { groupId, awardId } },
        }),
      ),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["group", groupId, "badges"] });
      void client.invalidateQueries({ queryKey: ["personBadges"] });
    },
  });
}

/** For the person, their guardians and their groups' leaders; others get an error, shown as nothing. */
export function usePersonBadges(personId: string, clubId: string | null) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["personBadges", personId, clubId, ...scope] as const,
    enabled: clubId !== null,
    queryFn: async () =>
      data(
        await api.GET("/api/v1/people/{personId}/badges", {
          params: { path: { personId }, query: { clubId: clubId! } },
        }),
      ),
  });
}
