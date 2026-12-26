// SPDX-License-Identifier: AGPL-3.0-only
// Protection is a part of "Integritet och skydd" (./privacy.tsx): old links
// into the app end up there.
import { Redirect } from "expo-router";

export default function ProtectionScreen() {
  return <Redirect href="/settings/privacy" />;
}
