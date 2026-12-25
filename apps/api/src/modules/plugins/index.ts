// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the plugins module (P2.7, ADR 0051): the installation's
// plugins, a club's settings and calls into a plugin; the installed news
// sources and fetching one (plugin API 1.2.0, P3.19).
export { PluginsModule } from "./plugins.module.ts";
export { PLUGIN_PERSON_REFERENCES } from "./plugins.references.ts";
export { PLUGIN_REGISTRY, PluginRegistry } from "./plugins.registry.ts";
export {
  type HostHttpRequest,
  type InstalledNewsSource,
  type PluginCaller,
  type PluginRunResult,
  PluginsService,
  RequestNotSentError,
} from "./plugins.service.ts";
export type { NewsItem, NewsSourceInfo } from "@laganda/plugin-api";
