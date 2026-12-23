// SPDX-License-Identifier: AGPL-3.0-only
import { gwpAsanOff } from "./with-gwp-asan-off.ts";

describe("GWP-ASan", () => {
  it("is off for the whole app, and the application's other attributes stay", () => {
    const manifest = {
      manifest: {
        $: { "xmlns:android": "http://schemas.android.com/apk/res/android" },
        queries: [],
        application: [{ $: { "android:name": ".MainApplication" } }],
      },
    };
    expect(gwpAsanOff(manifest).manifest.application?.[0]?.$).toEqual({
      "android:name": ".MainApplication",
      "android:gwpAsanMode": "never",
    });
  });
});
