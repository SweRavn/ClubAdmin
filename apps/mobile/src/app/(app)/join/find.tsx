// SPDX-License-Identifier: AGPL-3.0-only
// Find a club (P3.2, #17): the listed clubs by name or town; a club opens
// its groups and the request to join. Invite-only clubs are not listed.
import { enumKey } from "@clubadmin/i18n";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useClubSearch } from "../../../api/joining.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { TextField } from "../../../components/form.tsx";
import { Body, EmptyState, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";

export default function FindClub() {
  const t = useTranslations();
  const [q, setQ] = useState("");
  const search = useClubSearch(q);
  const items = search.data?.items ?? [];
  return (
    <Screen testID="find-club-screen">
      <Stack.Screen options={{ title: t("findClub.title") }} />
      <TextField label={t("findClub.search")} value={q} onChange={setQ} name="find-club-q" />
      {q.trim().length < 2 ? (
        <Muted>{t("findClub.prompt")}</Muted>
      ) : search.isError ? (
        <ErrorView error={search.error} onRetry={() => void search.refetch()} />
      ) : !search.data ? (
        <Loading label={t("common.loading")} />
      ) : items.length === 0 ? (
        <EmptyState title={t("findClub.empty")} />
      ) : (
        <Section title={t("findClub.title")}>
          {items.map((club, index) => (
            <Row
              key={club.id}
              onPress={() =>
                router.push({
                  pathname: "/join/club/[clubId]",
                  params: { clubId: club.id, name: club.name },
                })
              }
              accessibilityLabel={club.name}
              last={index === items.length - 1}
              testID={`find-club-${club.id}`}
            >
              <Body style={{ fontWeight: "600" }}>{club.name}</Body>
              <Muted>
                {[club.city, t(enumKey("joinPolicies", club.joinPolicy))]
                  .filter(Boolean)
                  .join(" · ")}
              </Muted>
            </Row>
          ))}
        </Section>
      )}
    </Screen>
  );
}
