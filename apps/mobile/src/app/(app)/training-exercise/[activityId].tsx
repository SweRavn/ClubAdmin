// SPDX-License-Identifier: AGPL-3.0-only
// Writing a simple exercise (P3.13 part B): what it is called, how it is
// done, how long, and a photo of the sketch. It becomes the last part of the
// activity's plan; everything else about it is written on the web.
import { TRAINING_MINUTES_MAX } from "@laganda/shared";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useActivity } from "../../../api/queries.ts";
import { type Photo, useTrainingPlans, useWriteExercise } from "../../../api/training.ts";
import {
  Field,
  FormError,
  formErrorsOf,
  mergeErrors,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { plansOffered } from "../../../components/training-plan.tsx";
import { Button, Loading, Muted, Screen } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 0.9,
  exif: false,
};

export default function WriteExerciseScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <Exercise activityId={activityId} />;
}

function Exercise({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const online = useOnline();
  const activity = useActivity(activityId);
  const plans = useTrainingPlans(activityId, activity.data?.canPlan === true);
  const write = useWriteExercise(activity.data?.clubId ?? "", activityId, locale, plans.data);
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [minutes, setMinutes] = useState("");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (activity.data && !(activity.data.canPlan && plansOffered(activity.data))) return <NotFound />;
  // Without the plan as it is now, saving would replace it.
  if (!activity.data || !plans.data) return <Loading label={t("common.loading")} />;

  const pick = async (camera: boolean) => {
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      Alert.alert(t("pictures.cameraDenied"));
      return;
    }
    const result = camera
      ? await ImagePicker.launchCameraAsync(PICKER_OPTIONS)
      : await ImagePicker.launchImageLibraryAsync(PICKER_OPTIONS);
    const asset = result.canceled ? null : result.assets[0];
    if (asset) setPhoto({ uri: asset.uri, width: asset.width, height: asset.height });
  };
  const save = () => {
    const length = minutes.trim() === "" ? null : Number(minutes);
    const found: Record<string, string> = {};
    if (!title.trim()) found.title = "required";
    if (
      length !== null &&
      !(Number.isInteger(length) && length > 0 && length <= TRAINING_MINUTES_MAX)
    )
      found.minutes = "invalid_number";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    write.mutate(
      { title: title.trim(), instructions: instructions.trim(), minutes: length, photo },
      {
        onSuccess: ({ photoLost }) => {
          if (photoLost) Alert.alert(t("training.plan.photoFailed"));
          router.back();
        },
      },
    );
  };
  const shown = mergeErrors(errors, formErrorsOf(write.error));
  return (
    <Screen testID="training-exercise-screen">
      {online ? null : <Muted testID="needs-connection">{t("training.plan.needsNetwork")}</Muted>}
      <Muted>{t("training.plan.writeHint")}</Muted>
      <TextField
        label={t("training.fields.title")}
        name="title"
        value={title}
        onChange={setTitle}
        maxLength={120}
        error={shown.fields.title}
      />
      <TextField
        label={t("training.fields.instructions")}
        name="instructions"
        value={instructions}
        onChange={setInstructions}
        multiline
        maxLength={5000}
        hint={t("training.noNames")}
        error={shown.fields.instructions}
      />
      <TextField
        label={t("training.fields.minutes")}
        name="minutes"
        value={minutes}
        onChange={setMinutes}
        keyboardType="number-pad"
        maxLength={3}
        error={shown.fields.minutes}
      />
      <Field label={t("training.plan.photo")} name="photo" hint={t("training.plan.photoHelp")}>
        {photo ? (
          <Image
            source={{ uri: photo.uri }}
            contentFit="contain"
            cachePolicy="none"
            style={{ width: "100%", height: 220 }}
            accessible={false}
            testID="exercise-photo"
          />
        ) : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {photo ? (
            <Button
              kind="secondary"
              label={t("training.plan.photoRemove")}
              onPress={() => setPhoto(null)}
              testID="photo-remove"
            />
          ) : (
            <>
              <Button
                kind="secondary"
                label={t("training.plan.photoTake")}
                onPress={() => void pick(true)}
                testID="photo-camera"
              />
              <Button
                kind="secondary"
                label={t("training.plan.photoChoose")}
                onPress={() => void pick(false)}
                testID="photo-library"
              />
            </>
          )}
        </View>
      </Field>
      <FormError errors={shown} />
      <Button
        label={t("training.plan.saveExercise")}
        disabled={!online}
        busy={write.isPending}
        onPress={save}
        testID="save-exercise"
      />
    </Screen>
  );
}
