import type { AppPlugin, PluginCommand, PluginDiagnostic, PluginEventName, PluginHost, PluginPanelProps } from "./types";
import { createExtensionRegistry } from "./extensionRegistry";
import { createCustomValidationRegistry } from "./customTopologyValidation";

export function createPluginManager(scope: () => unknown) {
  const registry = createExtensionRegistry();
  const validation = createCustomValidationRegistry();
  const loaded = new Map<string, { plugin: AppPlugin; host: PluginHost; cleanup?: () => void; renderPanel?: AppPlugin["renderPanel"] }>();
  const diagnostics = new Map<string, PluginDiagnostic>();
  const commands = new Map<string, { pluginId: string; command: PluginCommand }>();
  const events = new Map<PluginEventName, Array<{ pluginId: string; handler: (payload: unknown) => void }>>();
  const validateManifest = (manifest: AppPlugin["manifest"]) => {
    if (!manifest.id.trim() || !manifest.version.trim()) throw new Error("invalid plugin manifest");
    if (new Set(manifest.permissions ?? []).size !== (manifest.permissions ?? []).length) throw new Error(`duplicate plugin permissions: ${manifest.id}`);
  };
  const load = (plugin: AppPlugin) => {
    validateManifest(plugin.manifest);
    const missing = (plugin.manifest.requires ?? []).filter((dependency) => !loaded.has(dependency));
    if (missing.length) { diagnostics.set(plugin.manifest.id, { id: plugin.manifest.id, status: "failed", error: new Error(`missing plugin dependency: ${missing.join(", ")}`) }); return undefined; }
    const { id } = plugin.manifest;
    if (loaded.has(id) || diagnostics.get(id)?.status === "loaded") throw new Error(`duplicate plugin: ${id}`);
    const controller = new AbortController();
    const disposables: Array<{ dispose(): void }> = [];
    const host: PluginHost = {
      manifest: plugin.manifest,
      signal: controller.signal,
      ui: { register: (extension) => { const d = registry.registerUi(extension); disposables.push(d); return d; } },
      commands: { register: (command) => { if (commands.has(command.name)) throw new Error(`duplicate command: ${command.name}`); commands.set(command.name, { pluginId: id, command }); const d = { dispose: () => { if (commands.get(command.name)?.pluginId === id) commands.delete(command.name); } }; disposables.push(d); return d; } },
      events: { on: (name, handler) => { const list = events.get(name) ?? []; list.push({ pluginId: id, handler }); events.set(name, list); const d = { dispose: () => { const current = events.get(name) ?? []; events.set(name, current.filter((item) => item.handler !== handler)); } }; disposables.push(d); return d; } },
      runtime: { getSnapshot: () => scope() },
      dom: {
        mount: (mountPoint, content) => { const node = content.cloneNode(true); node instanceof Element && node.setAttribute("data-plugin-id", id); mountPoint.appendChild(node); const d = { dispose: () => { node.parentNode?.removeChild(node); } }; disposables.push(d); return d; },
        observe: (target, callback) => { if (typeof MutationObserver === "undefined") throw new Error("MutationObserver unavailable"); const observer = new MutationObserver(callback); observer.observe(target, { childList: true, subtree: true, attributes: true }); const d = { dispose: () => observer.disconnect() }; disposables.push(d); return d; }
      },
      validation: { register: (rule) => { const d = validation.register(rule); disposables.push(d); return d; }, run: (context) => validation.run(context) },
      dispose() { controller.abort(); for (const d of disposables.splice(0)) d.dispose(); registry.disposePlugin(id); for (const [name, entry] of commands) if (entry.pluginId === id) commands.delete(name); for (const [name, list] of events) events.set(name, list.filter((entry) => entry.pluginId !== id)); }
    };
    try {
      const cleanup = plugin.setup(host);
      loaded.set(id, { plugin, host, cleanup: typeof cleanup === "function" ? cleanup : undefined, renderPanel: plugin.renderPanel });
      diagnostics.set(id, { id, status: "loaded" });
      return host;
    } catch (error) {
      host.dispose();
      diagnostics.set(id, { id, status: "failed", error });
      return undefined;
    }
  };
  const loadAll = (plugins: readonly AppPlugin[]) => {
    const byId = new Map(plugins.map((plugin) => [plugin.manifest.id, plugin]));
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const ordered: AppPlugin[] = [];
    const visit = (plugin: AppPlugin) => {
      const id = plugin.manifest.id;
      if (visited.has(id)) return;
      if (visiting.has(id)) { diagnostics.set(id, { id, status: "failed", error: new Error(`cyclic plugin dependency: ${id}`) }); return; }
      visiting.add(id);
      for (const dependency of plugin.manifest.requires ?? []) {
        const required = byId.get(dependency);
        if (required) visit(required); else diagnostics.set(id, { id, status: "failed", error: new Error(`missing plugin dependency: ${dependency}`) });
      }
      visiting.delete(id); visited.add(id); ordered.push(plugin);
    };
    plugins.forEach(visit);
    return ordered.map(load).filter(Boolean);
  };

  const runValidation = (context: Parameters<ReturnType<typeof createCustomValidationRegistry>["run"]>[0]) => validation.run(context);

  const listLoadedPlugins = () => [...loaded.values()].sort((left, right) => (left.plugin.manifest.toolbar?.order ?? 0) - (right.plugin.manifest.toolbar?.order ?? 0) || left.plugin.manifest.id.localeCompare(right.plugin.manifest.id)).map(({ plugin, host, renderPanel }) => ({ manifest: plugin.manifest, host, renderPanel }));

  const unload = (id: string) => { const entry = loaded.get(id); if (!entry) return false; try { entry.cleanup?.(); } finally { entry.host.dispose(); loaded.delete(id); diagnostics.set(id, { id, status: "unloaded" }); } return true; };
  const execute = (name: string, params: Record<string, unknown> = {}) => { const entry = commands.get(name); if (!entry) throw new Error(`unknown-command: ${name}`); return entry.command.execute(params, scope()); };
  const emit = (name: PluginEventName, payload: unknown) => { for (const entry of [...(events.get(name) ?? [])]) { try { entry.handler(payload); } catch { /* plugin event isolation */ } } };
  return { registry, validation, runValidation, load, loadAll, unload, list: () => [...loaded.values()].map((x) => x.plugin.manifest), listLoadedPlugins, diagnostics: () => [...diagnostics.values()], execute, emit, getScope: scope, dispose: () => [...loaded.keys()].forEach(unload) };
}
