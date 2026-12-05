import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PluginFloatingToolbar, readRightPanelOffset, readToolbarPosition, writeToolbarPosition } from "./PluginFloatingToolbar";

function fakePanel(left: number, className = "") {
  return { getBoundingClientRect: () => ({ left }) as DOMRect, classList: { contains: (name: string) => className.split(" ").includes(name) } };
}

function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}

describe("PluginFloatingToolbar", () => {
  it("renders icon-only entries titled with the plugin name", () => {
    const html = renderToStaticMarkup(<PluginFloatingToolbar plugins={[{ manifest: { id: "state-estimation", version: "1", name: "状态估计", toolbar: { label: "状态估计", icon: "Σ" } }, host: {} as never }]} activePluginId={null} onOpen={() => {}} />);
    expect(html).toContain("plugin-floating-toolbar");
    expect(html).toContain("plugin-floating-toolbar-handle");
    expect(html).toContain("Σ");
    expect(html).toContain('title="状态估计"');
    expect(html).not.toContain(">状态估计<");
  });

  it("restores the dragged position and clamps it into the viewport", () => {
    const storage = memoryStorage();
    expect(readToolbarPosition(storage, { width: 1280, height: 800 })).toBeNull();
    writeToolbarPosition({ left: 120, top: 240 }, storage);
    expect(readToolbarPosition(storage, { width: 1280, height: 800 })).toEqual({ left: 120, top: 240 });
    expect(readToolbarPosition(storage, { width: 100, height: 100 })).toEqual({ left: 80, top: 80 });
  });

  it("ignores corrupt stored positions", () => {
    const storage = memoryStorage();
    storage.setItem("graph-modeling-platform.plugin-toolbar-position", "{not json");
    expect(readToolbarPosition(storage, { width: 1280, height: 800 })).toBeNull();
  });

  it("places the toolbar 5px left of the right panel and falls back to the viewport edge", () => {
    expect(readRightPanelOffset(1600, fakePanel(1418, "inspector-panel visible"))).toBe(187);
    expect(readRightPanelOffset(1600, fakePanel(1418, "inspector-panel hidden"))).toBe(5);
    expect(readRightPanelOffset(1600, null)).toBe(5);
  });
});
