// SPDX-License-Identifier: AGPL-3.0-only
// Config plugin: Android dependencies that other libraries request by a
// version range get one fixed version. expo-updates depends on
// bcutil-jdk15to18:1.81, which asks for bcprov-jdk15to18:[1.81,1.82); a
// range makes Gradle list the module's versions in every repository, and
// when that listing fails (CI, 2026-12-05: "no versions ... are
// available" while Maven Central had them) the build fails. A fixed
// version is fetched directly. The library and its licence are unchanged.

import { type ConfigPlugin, withAppBuildGradle } from "expo/config-plugins";

/** group:name → the version used instead of the requested range. */
export const PINNED: Readonly<Record<string, string>> = {
  "org.bouncycastle:bcprov-jdk15to18": "1.81",
};

const MARKER = "// clubadmin: pinned dependencies";

export function pinnedDependenciesGradle(pins: Readonly<Record<string, string>> = PINNED): string {
  const lines = Object.entries(pins).map(
    ([module, version]) =>
      `        if ("\${details.requested.group}:\${details.requested.name}" == "${module}") details.useVersion("${version}")`,
  );
  return `
${MARKER}
configurations.configureEach {
    resolutionStrategy.eachDependency { details ->
${lines.join("\n")}
    }
}
`;
}

const withPinnedAndroidDependencies: ConfigPlugin = (config) =>
  withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes(MARKER)) {
      c.modResults.contents += pinnedDependenciesGradle();
    }
    return c;
  });

export default withPinnedAndroidDependencies;
