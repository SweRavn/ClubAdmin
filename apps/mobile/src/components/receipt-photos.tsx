// SPDX-License-Identifier: AGPL-3.0-only
// "Fota kvitto" (P3.8, P3.9): the camera first, the library as the
// alternative; each photo is shrunk and kept on the phone until it has been
// uploaded (cash-desk-receipts.ts).
import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { discardReceipt, prepareReceipt } from "../api/cash-desk-receipts.ts";
import { useTheme } from "../theme.ts";
import { Button, Muted } from "./ui.tsx";

const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 0.9,
  exif: false,
};

export function useReceiptPhotos() {
  const t = useTranslations();
  const [receipts, setReceipts] = useState<string[]>([]);
  const [preparing, setPreparing] = useState(false);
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
    if (!asset) return;
    setPreparing(true);
    try {
      const uri = await prepareReceipt(asset.uri, asset.width, asset.height);
      setReceipts((list) => [...list, uri]);
    } catch {
      Alert.alert(t("cashDesks.app.photoFailed"));
    } finally {
      setPreparing(false);
    }
  };
  /** Removes them from the phone (nothing was saved). */
  const discard = () => {
    for (const uri of receipts) discardReceipt(uri);
    setReceipts([]);
  };
  return { receipts, preparing, pick, discard };
}

export function ReceiptPhotos({
  photos,
  max,
  name,
}: {
  photos: ReturnType<typeof useReceiptPhotos>;
  max: number;
  /** For the testIDs (`<name>-camera`, `<name>-library`, `<name>-receipts`). */
  name: string;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const { receipts, preparing, pick, discard } = photos;
  return (
    <>
      {receipts.length > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
          <Muted testID={`${name}-receipts`} style={{ flex: 1 }}>
            {t("cashDesks.app.photos", { count: receipts.length })}
          </Muted>
          <Button
            label={t("cashDesks.app.removePhotos")}
            kind="danger"
            onPress={discard}
            testID={`${name}-remove-photos`}
          />
        </View>
      ) : null}
      {receipts.length < max ? (
        <>
          <Button
            label={t("cashDesks.app.takePhoto")}
            onPress={() => void pick(true)}
            busy={preparing}
            testID={`${name}-camera`}
          />
          <Button
            label={t("cashDesks.app.fromLibrary")}
            kind="secondary"
            onPress={() => void pick(false)}
            disabled={preparing}
            testID={`${name}-library`}
          />
        </>
      ) : null}
    </>
  );
}
