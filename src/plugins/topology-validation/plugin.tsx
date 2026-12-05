import type { AppPlugin } from "../types";
import type { CustomValidationRule } from "./rules";
import { TopologyValidationPanel } from "./Panel";

const danglingEdgeRule: CustomValidationRule = {
  id: "builtin.dangling-edge",
  name: "孤立边引用",
  scope: "model",
  run: ({ nodes, edges }) => {
    const ids = new Set(nodes.map((node) => node.id));
    return edges.filter((edge) => !ids.has(edge.sourceId) || !ids.has(edge.targetId)).map((edge) => ({
      id: `builtin.dangling-edge:${edge.id}`,
      ruleId: "builtin.dangling-edge",
      severity: "error" as const,
      message: `边 ${edge.id} 引用了不存在的节点`,
      relatedNodeIds: [edge.sourceId, edge.targetId]
    }));
  }
};

import { topologyValidationManifest } from "./manifest";

export const topologyValidationPlugin: AppPlugin = {
  manifest: topologyValidationManifest,
  setup: (host) => { host.validation.register(danglingEdgeRule); },
  renderPanel: TopologyValidationPanel
};
