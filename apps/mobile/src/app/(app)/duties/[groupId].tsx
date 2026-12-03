// SPDX-License-Identifier: AGPL-3.0-only
// A group's duty shifts for its planners (P3.2 part C): see DutyPlanner.
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useGroup } from "../../../api/queries.ts";
import { DutyPlanner } from "../../../components/duty-planner.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Loading, Screen } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function GroupDutiesScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupDuties groupId={groupId} />;
}

function GroupDuties({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId);
  if (group.isError)
    return (
      <Screen>
        <ErrorView error={group.error} onRetry={() => void group.refetch()} />
      </Screen>
    );
  if (!group.data) return <Loading label={t("common.loading")} />;
  return (
    <>
      <Stack.Screen options={{ title: `${t("duties.title")}: ${group.data.name}` }} />
      <DutyPlanner scope={{ clubId: group.data.clubId, groupId }} testID="group-duties-screen" />
    </>
  );
}
