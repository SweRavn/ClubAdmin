// SPDX-License-Identifier: AGPL-3.0-only
import { PINNED, pinnedDependenciesGradle } from "./with-pinned-android-dependencies.ts";

describe("pinned Android dependencies", () => {
  it("uses a fixed version for each pinned module", () => {
    const gradle = pinnedDependenciesGradle();
    for (const [module, version] of Object.entries(PINNED)) {
      expect(gradle).toContain(`== "${module}") details.useVersion("${version}")`);
    }
    expect(gradle).toContain("resolutionStrategy.eachDependency");
  });

  it("keeps Gradle's own interpolation for the requested module", () => {
    expect(pinnedDependenciesGradle({ "a:b": "1" })).toContain(
      '"${details.requested.group}:${details.requested.name}" == "a:b"',
    );
  });
});
