// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles in the app (P3.23, ADR 0073): what a group can be, its
// parts, and the details about its members. Reads are cached (ADR 0040);
// writes need a connection. A group's own profile comes with the group.
import type { components } from "@laganda/api-client";
import type { ProfileField, ProfileKind } from "@laganda/shared";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, useScope } from "./queries.ts";

type Schemas = components["schemas"];
export type GroupParts = Schemas["GroupParts"];

/** The shipped profiles and the club's own. */
export function useActivityProfiles(clubId: string | undefined) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["club", clubId, "activity-profiles", ...scope],
    enabled: clubId !== undefined,
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/activity-profiles", {
          params: { path: { clubId: clubId! } },
        }),
      ),
  });
}

/** The kinds and details of these groups' profiles; of two with the same key, the first group's. */
export function useProfilesOf(groupIds: readonly string[]): {
  ready: boolean;
  kinds: ProfileKind[];
  fields: ProfileField[];
} {
  const { api } = useSession();
  const scope = useScope();
  const results = useQueries({
    queries: groupIds.map((groupId) => ({
      queryKey: ["group", groupId, "profile", ...scope],
      queryFn: async () =>
        data(await api.GET("/api/v1/groups/{groupId}/profile", { params: { path: { groupId } } })),
    })),
  });
  const once = <T extends { key: string }>(items: T[]) =>
    items.filter((item, i) => items.findIndex((x) => x.key === item.key) === i);
  return {
    ready: results.every((r) => !r.isPending),
    kinds: once(results.flatMap((r) => r.data?.kinds ?? [])),
    fields: once(results.flatMap((r) => r.data?.fields ?? [])),
  };
}

export function useSetGroupProfile(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (profile: Schemas["PutProfileChoice"]["profile"]) =>
      data(
        await api.PUT("/api/v1/groups/{groupId}/profile", {
          params: { path: { groupId } },
          body: { profile },
        }),
      ),
    // Also the groups below it, which may have theirs from here.
    onSuccess: () => client.invalidateQueries({ queryKey: ["group"] }),
  });
}

const partsKey = (groupId: string, scope: ReturnType<typeof useScope>) =>
  ["group", groupId, "parts", ...scope] as const;

export function useGroupParts(groupId: string, enabled = true) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: partsKey(groupId, scope),
    enabled,
    queryFn: async () =>
      data(await api.GET("/api/v1/groups/{groupId}/parts", { params: { path: { groupId } } })),
  });
}

/** Saves the division; members who are not mentioned stay where they are. */
export function usePutGroupParts(groupId: string) {
  const { api } = useSession();
  const scope = useScope();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: Schemas["PutGroupParts"]) =>
      data(
        await api.PUT("/api/v1/groups/{groupId}/parts", { params: { path: { groupId } }, body }),
      ),
    onSuccess: (parts) => {
      client.setQueryData(partsKey(groupId, scope), parts);
      void client.invalidateQueries({ queryKey: ["attendance"] });
      void client.invalidateQueries({ queryKey: ["responses"] });
    },
  });
}

export function usePutMemberFields(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      membershipId: string;
      fields: Schemas["PutMemberFields"]["fields"];
    }) =>
      data(
        await api.PUT("/api/v1/groups/{groupId}/memberships/{membershipId}/fields", {
          params: { path: { groupId, membershipId: input.membershipId } },
          body: { fields: input.fields },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: ["group", groupId, "members"] }),
  });
}
