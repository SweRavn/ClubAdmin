// SPDX-License-Identifier: AGPL-3.0-only
// A club's administration in the app (P3.2): only the entries my
// permissions allow (GET /me/permissions, never role keys); the API decides.
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { useAdminEntries } from "../../../../components/admin-entries.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import { Body, EmptyState, Loading, Row, Screen, Section } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function AdministrationScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Administration clubId={clubId} />;
}

function Administration({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const { entries, loading } = useAdminEntries(clubId);
  if (loading) return <Loading label={t("common.loading")} />;
  return (
    <Screen testID="club-admin-screen">
      <Section title={t("mobile.admin.title")}>
        {entries.length === 0 ? (
          <EmptyState title={t("errors.forbidden.title")} />
        ) : (
          entries.map((e, index) => (
            <Row
              key={e.key}
              onPress={() => router.push(e.href)}
              accessibilityLabel={e.label}
              last={index === entries.length - 1}
              testID={`admin-${e.key}`}
            >
              <Body style={{ fontWeight: "600" }}>{e.label}</Body>
            </Row>
          ))
        )}
      </Section>
    </Screen>
  );
}
