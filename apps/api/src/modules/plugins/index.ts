// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the plugins module (P2.7, ADR 0051): the installation's
// plugins, a club's settings and calls into a plugin.
export { PluginsModule } from "./plugins.module.ts";
export { PLUGIN_PERSON_REFERENCES } from "./plugins.references.ts";
export { PLUGIN_REGISTRY, PluginRegistry } from "./plugins.registry.ts";
export { type PluginCaller, PluginsService } from "./plugins.service.ts";
