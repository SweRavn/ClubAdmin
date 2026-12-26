// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the automations module (P3.18, ADR 0066).
export { appletsDir, loadOfficialApplets, readOfficialApplets } from "./automations.catalogue.ts";
export { AutomationsModule } from "./automations.module.ts";
export { AUTOMATION_PERSON_REFERENCES } from "./automations.references.ts";
export { AutomationsRunner } from "./automations.runner.ts";
export { AutomationsService } from "./automations.service.ts";
export { clubHolds, groupScopeOf } from "./automations.steps.ts";
export { AutomationsTriggers } from "./automations.triggers.ts";
