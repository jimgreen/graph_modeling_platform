import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StateEstimationPanel } from "./state-estimation/Panel";
import { TopologyValidationPanel } from "./topology-validation/Panel";
import { stateEstimationPlugin } from "./state-estimation/plugin";
import { topologyValidationPlugin } from "./topology-validation/plugin";

describe("built-in plugin panels", () => {
  it("keeps state estimation operations inside its panel", () => {
    const html = renderToStaticMarkup(<StateEstimationPanel host={{ runtime: { getSnapshot: () => ({}) } } as never} close={() => {}} scope={{}} />);
    expect(html).toContain("状态估计计算");
    expect(stateEstimationPlugin.manifest.id).toBe("state-estimation");
  });
  it("keeps topology validation operations inside its panel", () => {
    const html = renderToStaticMarkup(<TopologyValidationPanel host={{ runtime: { getSnapshot: () => ({ nodes: [], edges: [] }) }, validation: { run: () => [] } } as never} close={() => {}} scope={{}} />);
    expect(html).toContain("运行拓扑校验");
    expect(topologyValidationPlugin.manifest.id).toBe("topology-validation");
  });
});
