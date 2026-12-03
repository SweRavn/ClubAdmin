// SPDX-License-Identifier: AGPL-3.0-only
// Administration in the app (P3.2 part A): the club's roles and who holds
// them, group roles and the club's managers. Reads are cached like the
// rest (ADR 0040); writes need a connection and are never queued.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, type Schemas } from "./queries.ts";

export type Role = Schemas["Role"];
export type RoleList = Schemas["RoleList"];
export type RolePreview = Schemas["RolePreview"];
export type RoleMatrix = Schemas["RoleMatrix"];
export type ManagerList = Schemas["ManagerList"];
export type AssignableRoles = Schemas["AssignableRoles"];

export function useClubRoles(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["admin", personId, clubId, "roles"],
    queryFn: async () =>
      data(await api.GET("/api/v1/clubs/{clubId}/roles", { params: { path: { clubId } } })),
    enabled: personId !== null && clubId !== "",
  });
}

/** Who holds a club role (the role matrix narrowed to it; first 50, alphabetical). */
export function useRoleHolders(clubId: string, roleId: string, enabled = true) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["admin", personId, clubId, "role-holders", roleId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/role-matrix", {
          params: { path: { clubId }, query: { roleId, limit: 50 } },
        }),
      ),
    enabled: enabled && personId !== null && clubId !== "" && roleId !== "",
  });
}

/** Members matching a name or member number, to pick someone (at most 10). */
export function useMemberSearch(clubId: string, q: string) {
  const { api, personId } = useSession();
  const query = q.trim();
  return useQuery({
    queryKey: ["admin", personId, clubId, "member-search", query],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/members", {
          params: { path: { clubId }, query: { q: query, limit: 10 } },
        }),
      ),
    enabled: personId !== null && query.length >= 2,
    staleTime: 30_000,
  });
}

/** After a change to roles: the roles, their holders and my own permissions. */
function useRolesRefresh(clubId: string) {
  const client = useQueryClient();
  const { personId } = useSession();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["admin", personId, clubId] }),
      client.invalidateQueries({ queryKey: ["me", personId, "permissions", clubId] }),
    ]);
}

/** What a change of a role's permissions would do (who gains and loses what). */
export function useRolePreview(clubId: string, roleId: string) {
  const { api } = useSession();
  return useMutation({
    mutationFn: async (permissions: string[]) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/roles/{roleId}/preview", {
          params: { path: { clubId, roleId } },
          body: { permissions: permissions as never },
        }),
      ),
  });
}

export function useUpdateRole(clubId: string, roleId: string) {
  const { api } = useSession();
  const refresh = useRolesRefresh(clubId);
  return useMutation({
    mutationFn: async (change: {
      version: number;
      permissions?: string[];
      names?: { sv?: string; en?: string; nb?: string } | null;
    }) =>
      data(
        await api.PATCH("/api/v1/clubs/{clubId}/roles/{roleId}", {
          params: { path: { clubId, roleId } },
          body: change as never,
        }),
      ),
    onSuccess: refresh,
  });
}

/** A new role: empty, a copy of another (its permissions), or the template's. */
export function useCreateRole(clubId: string) {
  const { api } = useSession();
  const refresh = useRolesRefresh(clubId);
  return useMutation({
    mutationFn: async (input: {
      scope: "club" | "group";
      names: { sv?: string; en?: string; nb?: string };
      permissions: string[];
    }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/roles", {
          params: { path: { clubId } },
          body: input as never,
        }),
      ),
    onSuccess: refresh,
  });
}

export function useCopyTemplateRole(clubId: string) {
  const { api } = useSession();
  const refresh = useRolesRefresh(clubId);
  return useMutation({
    mutationFn: async (input: { scope: "club" | "group"; key: string }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/roles/from-template", {
          params: { path: { clubId } },
          body: input,
        }),
      ),
    onSuccess: refresh,
  });
}

/** Archives a role; its holders move to `replacementRoleId` or lose it. */
export function useDeleteRole(clubId: string, roleId: string) {
  const { api } = useSession();
  const refresh = useRolesRefresh(clubId);
  return useMutation({
    mutationFn: async (replacementRoleId: string | null) =>
      data(
        await api.DELETE("/api/v1/clubs/{clubId}/roles/{roleId}", {
          params: {
            path: { clubId, roleId },
            query: replacementRoleId ? { replacementRoleId } : {},
          },
        }),
      ),
    onSuccess: refresh,
  });
}

export function useAssignRole(clubId: string) {
  const { api } = useSession();
  const refresh = useRolesRefresh(clubId);
  return useMutation({
    mutationFn: async (input: { personId: string; roleId: string }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/role-assignments", {
          params: { path: { clubId } },
          body: input,
        }),
      ),
    onSuccess: refresh,
  });
}

export function useEndRoleAssignment(clubId: string) {
  const { api } = useSession();
  const refresh = useRolesRefresh(clubId);
  return useMutation({
    mutationFn: async (assignmentId: string) => {
      await api.DELETE("/api/v1/clubs/{clubId}/role-assignments/{assignmentId}", {
        params: { path: { clubId, assignmentId } },
      });
    },
    onSuccess: refresh,
  });
}

// --- Club managers (the locked role, ADR 0018) --------------------------------

export function useManagers(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["admin", personId, clubId, "managers"],
    queryFn: async () =>
      data(await api.GET("/api/v1/clubs/{clubId}/managers", { params: { path: { clubId } } })),
    enabled: personId !== null && clubId !== "",
  });
}

export function useManagerChange(clubId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const refresh = useRolesRefresh(clubId);
  return useMutation({
    mutationFn: async (
      change:
        | { kind: "appoint"; personId: string }
        | { kind: "remove"; personId: string }
        | { kind: "handover"; personId: string },
    ) => {
      if (change.kind === "appoint")
        await api.POST("/api/v1/clubs/{clubId}/managers", {
          params: { path: { clubId } },
          body: { personId: change.personId },
        });
      else if (change.kind === "remove")
        await api.DELETE("/api/v1/clubs/{clubId}/managers/{personId}", {
          params: { path: { clubId, personId: change.personId } },
        });
      else
        await api.POST("/api/v1/clubs/{clubId}/manager-handovers", {
          params: { path: { clubId } },
          body: { toPersonId: change.personId },
        });
    },
    onSuccess: () =>
      Promise.all([refresh(), client.invalidateQueries({ queryKey: ["club", clubId] })]),
  });
}

// --- Group roles (P1.15 A2) ----------------------------------------------------

/** The group roles I may give in a group (no escalation). */
export function useAssignableRoles(groupId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["admin", personId, "group", groupId, "assignable-roles"],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/assignable-roles", {
          params: { path: { groupId } },
        }),
      ),
    enabled: personId !== null && groupId !== "",
  });
}

/** Gives a member a group role (another membership) or ends one. */
export function useGroupRoleChange(groupId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (
      change:
        { kind: "add"; personId: string; roleId: string } | { kind: "end"; membershipId: string },
    ) => {
      if (change.kind === "add")
        await api.POST("/api/v1/groups/{groupId}/members", {
          params: { path: { groupId } },
          // The club's group role wins over the function (P1.15 A2).
          body: { personId: change.personId, function: "member", roleId: change.roleId },
        });
      else
        await api.DELETE("/api/v1/groups/{groupId}/memberships/{membershipId}", {
          params: { path: { groupId, membershipId: change.membershipId } },
        });
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["group", groupId, "members"] }),
        client.invalidateQueries({ queryKey: ["admin", personId, "group", groupId] }),
      ]),
  });
}
