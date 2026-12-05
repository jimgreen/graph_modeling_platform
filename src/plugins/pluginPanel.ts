import type { PluginHost, PluginPanelProps } from "./types";
export type { PluginPanelProps } from "./types";
export function pluginScope(host: PluginHost): Record<string, unknown> {
  const snapshot = host.runtime.getSnapshot();
  return snapshot && typeof snapshot === "object" ? snapshot as Record<string, unknown> : {};
}
