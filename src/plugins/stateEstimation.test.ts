import { describe, expect, it } from "vitest";
import { parseStateEstimationResponse } from "./stateEstimation";

describe("state estimation response", () => {
  it("parses meters_est and rejects duplicate ids", () => {
    expect(parseStateEstimationResponse({ ok: true, summary: { converged: true, meters_est: [{ id: "m1", field: "p", estimated_value: 1 }] } }).meters[0].value).toBe(1);
    expect(() => parseStateEstimationResponse({ summary: { meters_est: [{ id: "m1", field: "p", value: 1 }, { id: "m1", field: "q", value: 2 }] } })).toThrow("duplicate");
  });
});
