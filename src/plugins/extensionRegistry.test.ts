import { describe, expect, it } from "vitest";
import { createExtensionRegistry } from "./extensionRegistry";

describe("extension registry", () => {
  it("registers, sorts, and disposes UI extensions", () => {
    const registry = createExtensionRegistry();
    const first = registry.registerUi({ extensionPoint: "topbar.actions", id: "b", pluginId: "p", order: 20, render: () => null });
    registry.registerUi({ extensionPoint: "topbar.actions", id: "a", pluginId: "p", order: 10, render: () => null });
    expect(registry.getUi("topbar.actions").map((item) => item.id)).toEqual(["a", "b"]);
    expect(() => registry.registerUi({ extensionPoint: "topbar.actions", id: "a", pluginId: "p", render: () => null })).toThrow("duplicate");
    first.dispose();
    expect(registry.getUi("topbar.actions").map((item) => item.id)).toEqual(["a"]);
    first.dispose();
  });
});
