import { describe, expect, it } from "vitest";
import { createPluginManager } from "./pluginManager";

describe("plugin manager", () => {
  it("loads and unloads a plugin with abort and UI disposal", () => {
    const manager = createPluginManager(() => ({ value: 1 }));
    const plugin = { manifest: { id: "test.plugin", version: "1.0.0", hotUnload: true }, setup(host: any) { host.ui.register({ extensionPoint: "topbar.actions", id: "action", pluginId: host.manifest.id, render: () => null }); return () => undefined; } };
    const host = manager.load(plugin);
    expect(host).toBeDefined();
    const loadedHost = host!;
    expect(manager.list()).toHaveLength(1);
    expect(manager.registry.getUi("topbar.actions")).toHaveLength(1);
    expect(loadedHost.signal.aborted).toBe(false);
    expect(manager.unload(plugin.manifest.id)).toBe(true);
    expect(loadedHost.signal.aborted).toBe(true);
    expect(manager.registry.getUi("topbar.actions")).toHaveLength(0);
  });

  it("isolates setup failures and exposes commands, events, and latest scope", async () => {
    let current = { value: 1 };
    const manager = createPluginManager(() => current);
    expect(manager.load({ manifest: { id: "broken", version: "1" }, setup: () => { throw new Error("boom"); } })).toBeUndefined();
    expect(manager.diagnostics().find((item) => item.id === "broken")?.status).toBe("failed");
    let seen = 0;
    const host = manager.load({ manifest: { id: "good", version: "1" }, setup: (pluginHost) => {
      pluginHost.commands.register({ name: "read", execute: (_params, scope) => (scope as { value: number }).value });
      pluginHost.events.on("model.changed", (payload) => { seen = Number(payload); });
    } });
    expect(host).toBeDefined();
    current = { value: 2 };
    expect(manager.execute("read")).toBe(2);
    manager.emit("model.changed", 3);
    expect(seen).toBe(3);
  });
  it("lists loaded plugin panel descriptors in toolbar order", () => {
    const manager = createPluginManager(() => ({}));
    const panel = () => null;
    manager.load({ manifest: { id: "z", version: "1", toolbar: { label: "Z", order: 20 }, panel: true }, setup: () => undefined, renderPanel: panel });
    manager.load({ manifest: { id: "a", version: "1", toolbar: { label: "A", order: 10 }, panel: true }, setup: () => undefined, renderPanel: panel });
    expect(manager.listLoadedPlugins().map((item) => item.manifest.id)).toEqual(["a", "z"]);
    expect(manager.listLoadedPlugins()[0]?.renderPanel).toBe(panel);
    manager.unload("a");
    expect(manager.listLoadedPlugins().map((item) => item.manifest.id)).toEqual(["z"]);
  });

  it("loads dependencies before dependents and diagnoses cycles", () => {
    const manager = createPluginManager(() => ({}));
    const order: string[] = [];
    const plugins = [
      { manifest: { id: "child", version: "1", requires: ["base"] }, setup: () => { order.push("child"); } },
      { manifest: { id: "base", version: "1" }, setup: () => { order.push("base"); } },
      { manifest: { id: "cycle-a", version: "1", requires: ["cycle-b"] }, setup: () => undefined },
      { manifest: { id: "cycle-b", version: "1", requires: ["cycle-a"] }, setup: () => undefined }
    ];
    manager.loadAll(plugins);
    expect(order).toEqual(["base", "child"]);
    expect(manager.diagnostics().find((item) => item.id === "cycle-a")?.status).toBe("failed");
  });
});
