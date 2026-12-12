// SPDX-License-Identifier: AGPL-3.0-only
// Automations in the app (P3.18, ADR 0066): the club's installed
// automations with on/off and each one's run log, for those who manage
// them, and the messages an automation sent the caller. Building and
// installing applets is web only. Reads are cached like the rest (ADR
// 0040); turning one on or off shows at once and is undone if refused.

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, type Schemas } from "./queries.ts";

export type AutomationInstallation = Schemas["AutomationInstallation"];
export type AutomationInstallationList = Schemas["AutomationInstallationList"];
export type AutomationRun = Schemas["AutomationRun"];

const listKey = (personId: string | null, clubId: string) => [
  "admin",
  personId,
  clubId,
  "automations",
];

export function useAutomations(clubId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: listKey(personId, clubId),
    queryFn: async () =>
      data(await api.GET("/api/v1/clubs/{clubId}/automations", { params: { path: { clubId } } })),
    enabled: personId !== null && clubId !== "",
  });
}

export function useAutomation(clubId: string, automationId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useQuery({
    queryKey: [...listKey(personId, clubId), automationId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/automations/{automationId}", {
          params: { path: { clubId, automationId } },
        }),
      ),
    // Opened from the list: shown at once from it.
    initialData: () =>
      client
        .getQueryData<AutomationInstallationList>(listKey(personId, clubId))
        ?.items.find((a) => a.id === automationId),
    initialDataUpdatedAt: () => client.getQueryState(listKey(personId, clubId))?.dataUpdatedAt,
    enabled: personId !== null && clubId !== "" && automationId !== "",
  });
}

/** The run log, newest first. */
export function useAutomationRuns(clubId: string, automationId: string) {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: [...listKey(personId, clubId), automationId, "runs"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/automations/{automationId}/runs", {
          params: {
            path: { clubId, automationId },
            query: { limit: 25, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null && clubId !== "" && automationId !== "",
  });
}

/** On or off with one tap: shown at once, undone if the API refuses. */
export function useSetAutomationEnabled(clubId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const key = listKey(personId, clubId);
  const patch = (
    automationId: string,
    change: (a: AutomationInstallation) => AutomationInstallation,
  ) => {
    client.setQueryData<AutomationInstallationList>(key, (list) =>
      list ? { items: list.items.map((a) => (a.id === automationId ? change(a) : a)) } : list,
    );
    client.setQueryData<AutomationInstallation>([...key, automationId], (a) => (a ? change(a) : a));
  };
  return useMutation({
    mutationFn: async (input: { automationId: string; enabled: boolean }) =>
      data(
        await api.PATCH("/api/v1/clubs/{clubId}/automations/{automationId}", {
          params: { path: { clubId, automationId: input.automationId } },
          body: { enabled: input.enabled },
        }),
      ),
    onMutate: (input) => {
      const before = client
        .getQueryData<AutomationInstallationList>(key)
        ?.items.find((a) => a.id === input.automationId);
      patch(input.automationId, (a) => ({ ...a, enabled: input.enabled }));
      return { before };
    },
    onError: (_error, input, context) => {
      const before = context?.before;
      if (before) patch(input.automationId, () => before);
    },
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
}

/** A message an automation sent the caller, in the app's language. */
export function useAutomationMessage(clubId: string, messageId: string, locale: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["automation-message", personId, clubId, messageId, locale],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/automation-messages/{clubId}/{messageId}", {
          params: { path: { clubId, messageId }, query: { locale: locale as "sv" } },
        }),
      ),
    enabled: personId !== null && clubId !== "" && messageId !== "",
  });
}
