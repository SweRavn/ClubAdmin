// SPDX-License-Identifier: AGPL-3.0-only
// The forms a group plays and the club's notes on their rules (P3.24). The
// cards are part of the app; what is fetched is kept like the rest (ADR
// 0040). Choosing the forms needs a connection.

import type { ApiClient } from "@laganda/api-client";
import type { MatchFormatReference } from "@laganda/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { matchFormatsQuery } from "./matches.ts";
import { data, type Scope, useScope } from "./queries.ts";

export const teamFormsQuery = (api: ApiClient, scope: Scope, groupId: string) => ({
  queryKey: ["group", groupId, "matchFormats", ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/groups/{groupId}/match-formats", { params: { path: { groupId } } }),
    ),
});

export function useTeamForms(groupId: string, enabled = true) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({ ...teamFormsQuery(api, scope, groupId), enabled });
}

/** The forms to choose from: the shipped ones and the club's own. */
export function useFormsOfClub(clubId: string | undefined, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    ...matchFormatsQuery(api, scope, clubId ?? ""),
    enabled: enabled && clubId !== undefined,
  });
}

export function useSetTeamForms(groupId: string) {
  const { api } = useSession();
  const scope = useScope();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (formats: MatchFormatReference[]) =>
      data(
        await api.PUT("/api/v1/groups/{groupId}/match-formats", {
          params: { path: { groupId } },
          body: { formats },
        }),
      ),
    onSuccess: (forms) => client.setQueryData(teamFormsQuery(api, scope, groupId).queryKey, forms),
  });
}

/** The club's words on a form that is not one of the team's (theirs come with the list). */
export function useRuleNote(clubId: string | undefined, format: string | null) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["matchRuleNote", clubId, format, ...scope] as const,
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/match-formats/{format}/rules", {
          params: { path: { clubId: clubId!, format: format! } },
        }),
      ),
    enabled: clubId !== undefined && format !== null,
  });
}
