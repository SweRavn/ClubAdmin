// SPDX-License-Identifier: AGPL-3.0-only
// Setting, changing and removing a profile picture in the app (P3.3, ADR
// 0061): one's own (settings) or a ward's (the family screen). The picture
// is chosen from the library or taken with the camera, cropped to a square
// in the system's editor, and uploaded; the earlier picture shows until the
// worker has checked the new one. A leader takes a member's picture away
// with a reason (TakeAwayPicture, on the person's screen).

import { type PersonSummary, PICTURE_REMOVAL_REASONS } from "@clubadmin/shared";
import * as ImagePicker from "expo-image-picker";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import {
  usePictureState,
  useRemovePicture,
  useSetPicture,
  useTakeAwayPicture,
} from "../api/pictures.ts";
import { useTheme } from "../theme.ts";
import { FormError, formErrorsOf } from "./form.tsx";
import { PersonAvatar } from "./person-avatar.tsx";
import { ActionError } from "./step-up.tsx";
import { Button, Muted } from "./ui.tsx";

const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  allowsEditing: true,
  aspect: [1, 1],
  quality: 0.9,
  exif: false,
};

export function PicturePicker({
  person,
  clubId = null,
  testID = "picture-picker",
}: {
  person: PersonSummary;
  clubId?: string | null;
  testID?: string;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const state = usePictureState(person.id, clubId);
  const set = useSetPicture(person.id, clubId);
  const remove = useRemovePicture(person.id, clubId);
  // Not theirs to change (or an older server): nothing to show.
  if (state.isError || !state.data) return null;
  const current = state.data;
  const busy =
    set.isPending ||
    current.upload?.status === "uploading" ||
    current.upload?.status === "processing";

  const pick = async (camera: boolean) => {
    if (camera) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t("pictures.cameraDenied"));
        return;
      }
    }
    const result = camera
      ? await ImagePicker.launchCameraAsync(PICKER_OPTIONS)
      : await ImagePicker.launchImageLibraryAsync(PICKER_OPTIONS);
    const asset = result.canceled ? null : result.assets[0];
    if (asset) set.mutate({ uri: asset.uri, width: asset.width, height: asset.height });
  };

  return (
    <View
      style={{ flexDirection: "row", gap: theme.space(3), paddingVertical: theme.space(2) }}
      testID={testID}
    >
      <PersonAvatar person={{ ...person, picture: current.picture }} size="lg" />
      <View style={{ flex: 1, gap: theme.space(2) }}>
        {current.picture ? null : (
          <Muted>{clubId ? t("pictures.noClubPicture") : t("pictures.noPicture")}</Muted>
        )}
        {busy ? <Muted testID={`${testID}-processing`}>{t("pictures.processing")}</Muted> : null}
        {current.upload?.status === "failed" && !set.isPending ? (
          <Muted testID={`${testID}-failed`}>{t("pictures.failed")}</Muted>
        ) : null}
        {current.hiddenInClub ? <Muted>{t("pictures.hiddenInClub")}</Muted> : null}
        <ActionError error={set.error ?? remove.error} retry={() => set.reset()}>
          <FormError errors={formErrorsOf(set.error ?? remove.error)} />
        </ActionError>
        <Button
          label={current.picture ? t("pictures.change") : t("pictures.fromLibrary")}
          onPress={() => void pick(false)}
          busy={set.isPending}
          disabled={busy}
          testID={`${testID}-library`}
        />
        <Button
          label={t("pictures.takePhoto")}
          kind="secondary"
          onPress={() => void pick(true)}
          disabled={busy}
          testID={`${testID}-camera`}
        />
        {current.picture || busy ? (
          <Button
            label={t("pictures.remove")}
            kind="danger"
            onPress={() => remove.mutate()}
            busy={remove.isPending}
            testID={`${testID}-remove`}
          />
        ) : null}
      </View>
    </View>
  );
}

/** A leader takes the picture away in the club, choosing the reason (told to the person). */
export function TakeAwayPicture({
  personId,
  via,
}: {
  personId: string;
  via: { clubId: string } | { groupId: string };
}) {
  const t = useTranslations();
  const theme = useTheme();
  const takeAway = useTakeAwayPicture(personId);
  if (takeAway.isSuccess) return <Muted>{t("pictures.takeAway.done")}</Muted>;
  return (
    <View style={{ gap: theme.space(2) }} testID="take-away-picture">
      <Muted>{t("pictures.takeAway.intro")}</Muted>
      <ActionError error={takeAway.error} retry={() => takeAway.reset()}>
        <FormError errors={formErrorsOf(takeAway.error)} />
      </ActionError>
      {PICTURE_REMOVAL_REASONS.map((reason) => (
        <Button
          key={reason}
          label={t(`pictures.reasons.${reason}`)}
          kind="secondary"
          onPress={() => takeAway.mutate({ via, reason })}
          disabled={takeAway.isPending}
          testID={`take-away-${reason}`}
        />
      ))}
    </View>
  );
}
