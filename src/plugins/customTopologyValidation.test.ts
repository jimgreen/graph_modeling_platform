import { describe, expect, it } from "vitest";
import { createCustomValidationRegistry } from "./customTopologyValidation";

describe("custom topology validation", () => {
  it("isolates a rule failure as an error result", () => {
    const registry = createCustomValidationRegistry([{ id: "broken", name: "坏规则", run: () => { throw new Error("boom"); } }]);
    expect(registry.run({ nodes: [], edges: [] })).toEqual([expect.objectContaining({ ruleId: "broken", severity: "error", message: expect.stringContaining("boom") })]);
  });
});
