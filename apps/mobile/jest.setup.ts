// SPDX-License-Identifier: AGPL-3.0-only
// Native modules the unit tests do not exercise.

import type * as ReactModule from "react";
import type { ReactNode } from "react";
import type * as ReactNativeModule from "react-native";

jest.mock("expo-secure-store", () => {
  const values = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
    getItemAsync: jest.fn((key: string) => Promise.resolve(values.get(key) ?? null)),
    setItemAsync: jest.fn((key: string, value: string) => {
      values.set(key, value);
      return Promise.resolve();
    }),
    deleteItemAsync: jest.fn((key: string) => {
      values.delete(key);
      return Promise.resolve();
    }),
  };
});

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));

jest.mock("expo-screen-capture", () => ({
  preventScreenCaptureAsync: jest.fn(() => Promise.resolve()),
  allowScreenCaptureAsync: jest.fn(() => Promise.resolve()),
  enableAppSwitcherProtectionAsync: jest.fn(() => Promise.resolve()),
  disableAppSwitcherProtectionAsync: jest.fn(() => Promise.resolve()),
}));

// react-native-mmkv uses its in-memory mock under Jest; only the import of
// the native module system needs a stand-in.
jest.mock("react-native-nitro-modules", () => ({
  NitroModules: {
    createHybridObject: () => {
      throw new Error("no native modules in unit tests");
    },
  },
}));

jest.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(() => Promise.resolve(null)),
  getPermissionsAsync: jest.fn(() => Promise.resolve({ status: "undetermined" })),
  requestPermissionsAsync: jest.fn(() => Promise.resolve({ status: "denied" })),
  getExpoPushTokenAsync: jest.fn(() => Promise.resolve({ data: "ExponentPushToken[test]" })),
  getLastNotificationResponseAsync: jest.fn(() => Promise.resolve(null)),
  clearLastNotificationResponseAsync: jest.fn(() => Promise.resolve()),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// Spoken notes (P3.22): a recorder that leaves a file, and a silent player.
jest.mock("expo-audio", () => {
  const recorder = {
    uri: "file:///cache/Audio/recording.m4a",
    prepareToRecordAsync: jest.fn(() => Promise.resolve()),
    record: jest.fn(),
    stop: jest.fn(() => Promise.resolve()),
  };
  return {
    RecordingPresets: { HIGH_QUALITY: {} },
    getRecordingPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
    requestRecordingPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
    setAudioModeAsync: jest.fn(() => Promise.resolve()),
    useAudioRecorder: () => recorder,
    createAudioPlayer: jest.fn(() => ({
      play: jest.fn(),
      remove: jest.fn(),
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    })),
  };
});

// The swipeable row (P3.1): its actions are tested through the row's
// accessibility actions and long-press menu, which run the same handlers.
jest.mock("react-native-gesture-handler/ReanimatedSwipeable", () => {
  const React = jest.requireActual<typeof ReactModule>("react");
  const { View } = jest.requireActual<typeof ReactNativeModule>("react-native");
  const Swipeable = React.forwardRef(function Swipeable(
    { children, testID }: { children?: ReactNode; testID?: string },
    _ref: unknown,
  ) {
    return React.createElement(View, { testID }, children);
  });
  return {
    __esModule: true,
    default: Swipeable,
    SwipeDirection: { LEFT: "left", RIGHT: "right" },
  };
});
