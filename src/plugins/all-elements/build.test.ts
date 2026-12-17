import { describe, expect, it } from "vitest";
import { DEVICE_LIBRARY, calculateNodeVisualBounds } from "../../model";
import {
  ALL_ELEMENTS_GRID_GAP,
  ALL_ELEMENTS_MARGIN,
  allElementsTemplateEntries,
  buildAllElementsGraph,
  buildAllElementsHierarchy
} from "./build";

describe("all-elements model builder", () => {
  it("collects every library template in its category/component hierarchy", () => {
    const hierarchy = buildAllElementsHierarchy({});
    const entries = allElementsTemplateEntries(hierarchy);
    expect(hierarchy.categories.map((category) => category.name)).toContain("静态图元");
    expect(entries.length).toBeGreaterThan(0);
    expect(new Set(entries.map((entry) => entry.kind)).size).toBe(entries.length);
    expect(entries.some((entry) => entry.category === "静态图元")).toBe(true);
    expect(entries.some((entry) => entry.category !== "静态图元")).toBe(true);
  });

  it("builds all templates as a non-overlapping grid without edges", () => {
    const entries = allElementsTemplateEntries(buildAllElementsHierarchy({}));
    const graph = buildAllElementsGraph(entries.map((entry) => entry.template));
    expect(graph.nodes).toHaveLength(entries.length);
    expect(graph.edges).toEqual([]);
    expect(graph.width).toBeGreaterThan(0);
    expect(graph.height).toBeGreaterThan(0);

    const bounds = graph.nodes.map((node) => calculateNodeVisualBounds(node));
    for (const box of bounds) {
      expect(box.left).toBeGreaterThanOrEqual(ALL_ELEMENTS_MARGIN);
      expect(box.top).toBeGreaterThanOrEqual(ALL_ELEMENTS_MARGIN);
      expect(box.right).toBeLessThanOrEqual(graph.width - ALL_ELEMENTS_MARGIN);
      expect(box.bottom).toBeLessThanOrEqual(graph.height - ALL_ELEMENTS_MARGIN);
    }
    for (let left = 0; left < bounds.length; left += 1) {
      for (let right = left + 1; right < bounds.length; right += 1) {
        const a = bounds[left];
        const b = bounds[right];
        const separated =
          a.right + ALL_ELEMENTS_GRID_GAP - 1 <= b.left ||
          b.right + ALL_ELEMENTS_GRID_GAP - 1 <= a.left ||
          a.bottom + ALL_ELEMENTS_GRID_GAP - 1 <= b.top ||
          b.bottom + ALL_ELEMENTS_GRID_GAP - 1 <= a.top;
        expect(separated).toBe(true);
      }
    }
  });

  it("keeps only the selected templates", () => {
    const picked = DEVICE_LIBRARY.filter((template) =>
      ["static-text", "ac-bus", "ac-transformer"].includes(template.kind)
    );
    const graph = buildAllElementsGraph(picked);
    expect(graph.nodes.map((node) => node.kind)).toEqual(
      picked.map((template) => template.kind)
    );
    expect(graph.edges).toEqual([]);
    expect(buildAllElementsGraph([])).toEqual({ nodes: [], edges: [], width: 0, height: 0 });
  });
});
