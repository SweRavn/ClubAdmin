// SPDX-License-Identifier: AGPL-3.0-only
// A formation of the team's own, made in the app (P3.22): start from one in
// the list, tap a position and then where it should be, give it a name.
// Saving needs a connection; the web has the full editor (labels too).

import type { MatchFormationCopy } from "@laganda/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useMatch, useMatchFormats } from "../../../api/matches.ts";
import { data, useActivity } from "../../../api/queries.ts";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { positionTexts } from "../../../components/match-logic.ts";
import { FormationList, referTo } from "../../../components/match-parts.tsx";
import { MatchPitch, PositionButton } from "../../../components/match-pitch.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { TextInput } from "../../../components/text.tsx";
import { Button, Loading, Muted, Screen } from "../../../components/ui.tsx";
import { useSession } from "../../../state/session.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function NewFormationScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <NewFormation activityId={activityId} />;
}

const inside = (value: number) => Math.round(Math.min(0.97, Math.max(0.03, value)) * 100) / 100;

function NewFormation({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const { api } = useSession();
  const client = useQueryClient();
  const { doc, chosen } = useMatch(activityId);
  const activity = useActivity(activityId);
  const formats = useMatchFormats(activity.data?.clubId);
  const [positions, setPositions] = useState<MatchFormationCopy["positions"] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState("");
  const save = useMutation({
    mutationFn: async () =>
      data(
        await api.POST("/api/v1/groups/{groupId}/match-formations", {
          params: { path: { groupId: doc!.groupId } },
          body: { format: referTo(chosen!.format), name: name.trim(), positions: positions! },
        }),
      ),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["matchFormats"] });
      router.back();
    },
  });
  const entry = formats.data?.items.find(
    (f) => f.format.id === chosen?.format.id && f.format.key === chosen?.format.key,
  );
  if (!doc || !chosen || !entry) return <Loading label={t("common.loading")} />;
  if (!positions) {
    return (
      <Screen testID="formation-from">
        <FormationList
          format={entry}
          title={t("matches.formationEditor.from")}
          onChoose={(from) =>
            // The texts as shown: from now on they are the team's own.
            setPositions(from.positions.map((p) => ({ ...p, ...positionTexts(t, from, p) })))
          }
        />
      </Screen>
    );
  }
  return (
    <Screen testID="formation-editor">
      <Muted>{t("matches.formationEditor.help")}</Muted>
      <MatchPitch
        pitch={entry.format.pitch}
        formation={{ positions }}
        onPressAt={(x, y) => {
          if (!picked) return;
          setPositions(
            positions.map((p) => (p.id === picked ? { ...p, x: inside(x), y: inside(y) } : p)),
          );
          setPicked(null);
        }}
        renderPosition={(p, width) => (
          <PositionButton
            testID={`edit-${p.id}`}
            width={width}
            label={p.label}
            name={p.name}
            detail={null}
            accessibilityLabel={p.name}
            empty
            selected={picked === p.id}
            changed={false}
            onPress={() => setPicked(picked === p.id ? null : p.id)}
          />
        )}
      />
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder={t("matches.formationEditor.name")}
        accessibilityLabel={t("matches.formationEditor.name")}
        placeholderTextColor={theme.colors.muted}
        maxLength={60}
        testID="formation-name"
        style={{
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 8,
          padding: theme.space(3),
          color: theme.colors.fg,
        }}
      />
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      <FormError errors={formErrorsOf(save.error)} />
      <Button
        label={t("matches.formationEditor.save")}
        disabled={!online || name.trim() === ""}
        busy={save.isPending}
        onPress={() => save.mutate()}
        testID="formation-save"
      />
    </Screen>
  );
}
