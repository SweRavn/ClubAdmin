// SPDX-License-Identifier: AGPL-3.0-only
// Messages from the operators (P3.26 part C, ADR 0084): read, and confirm a
// security message for the clubs one manages.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data } from "./queries.ts";

export function usePlatformMessage(messageId: string, locale: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["platform-message", personId, messageId, locale],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/platform-messages/{messageId}", {
          params: { path: { messageId }, query: { locale } },
        }),
      ),
    enabled: personId !== null,
  });
}

/** Opened, or confirmed (which also counts as read). */
export function useAnswerPlatformMessage(messageId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (answer: "read" | "confirm") => {
      await api.POST(`/api/v1/me/platform-messages/{messageId}/${answer}`, {
        params: { path: { messageId } },
      });
    },
    onSuccess: (_result, answer) =>
      answer === "confirm"
        ? client.invalidateQueries({ queryKey: ["platform-message", personId, messageId] })
        : undefined,
  });
}
