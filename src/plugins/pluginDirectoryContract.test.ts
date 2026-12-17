import { describe, expect, it } from "vitest";
import { builtinPlugins } from "./builtinPlugins";

describe("built-in plugin directory contract", () => {
  it("keeps each business plugin in its own directory with a panel", () => {
    expect(builtinPlugins.map((plugin) => plugin.manifest.id)).toEqual([
      "state-estimation",
      "topology-validation",
      "ieee-presets",
      "all-elements"
    ]);
    for (const plugin of builtinPlugins) {
      expect(plugin.manifest.toolbar?.label).toBeTruthy();
      expect(plugin.manifest.panel).toBe(true);
      expect(plugin.renderPanel).toBeTypeOf("function");
    }
  });
});
