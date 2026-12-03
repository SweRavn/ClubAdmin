// SPDX-License-Identifier: AGPL-3.0-only
// The club's own duty shifts (not a group's) for its duty planners (P3.2
// part C): see DutyPlanner.
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { DutyPlanner } from "../../../../components/duty-planner.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import NotFound from "../../../+not-found.tsx";

export default function ClubDutiesScreen() {
  const t = useTranslations();
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.admin.clubDuties") }} />
      <DutyPlanner scope={{ clubId, groupId: null }} testID="club-duties-screen" />
    </>
  );
}
