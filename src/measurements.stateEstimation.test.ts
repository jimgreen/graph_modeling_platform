import { describe, expect, it } from "vitest";
import { updateMeasurementValuesById, type ProjectMeasurementConfig } from "./measurements";

describe("measurement value updates", () => {
  it("updates only mapped measurement defaults", () => {
    const input: ProjectMeasurementConfig = { version: 1, groups: [{ id: "g", nodeId: "n", visible: true, anchor: "bottom", offset: { x: 0, y: 0 }, layout: "vertical", items: [{ id: "m1", measurementTypeId: "p", sourcePoint: "n.p", defaultValue: 1 }, { id: "m2", measurementTypeId: "q", sourcePoint: "n.q", defaultValue: 2 }] }] };
    const output = updateMeasurementValuesById(input, [{ id: "m1", value: 9 }]);
    expect(output.groups[0].items.map((item) => item.defaultValue)).toEqual([9, 2]);
  });
});
