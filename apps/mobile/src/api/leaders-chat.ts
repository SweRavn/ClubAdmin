// SPDX-License-Identifier: AGPL-3.0-only
// "Skriv till ledarna" (P3.33, ADR 0047): one chat with all the group's
// leaders, opened or found again with one tap. Always the logged-in
// person's own chat, never for a ward.

import { ApiError } from "@laganda/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data } from "./response.ts";

/** Whether I may write to them. A server or a club without it says no. */
export function useLeadersChat(clubId: string | undefined, groupId: string | undefined) {
  const { api, personId, viewingAs } = useSession();
  return useQuery({
    queryKey: ["chats", personId, "leaders", groupId],
    queryFn: async () => {
      try {
        return data(
          await api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/leaders-chat", {
            params: { path: { clubId: clubId!, groupId: groupId! } },
          }),
        );
      } catch (error) {
        if (error instanceof ApiError && [402, 403, 404].includes(error.status))
          return { canWrite: false };
        throw error;
      }
    },
    enabled: personId !== null && !viewingAs && clubId !== undefined && groupId !== undefined,
  });
}

export function useOpenLeadersChat() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (group: { clubId: string; groupId: string }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/groups/{groupId}/leaders-chat", {
          params: { path: group },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: ["chats"] }),
  });
}
