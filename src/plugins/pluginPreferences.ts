export type PluginPreference = { id: string; enabled: boolean };
const KEY = "graph-modeling-platform.plugins";
export function readPluginPreferences(storage: Storage = localStorage): Record<string, boolean> { try { const value = JSON.parse(storage.getItem(KEY) ?? "{}"); return value && typeof value === "object" ? value : {}; } catch { return {}; } }
export function writePluginPreference(id: string, enabled: boolean, storage: Storage = localStorage) { const current = readPluginPreferences(storage); storage.setItem(KEY, JSON.stringify({ ...current, [id]: enabled })); }
