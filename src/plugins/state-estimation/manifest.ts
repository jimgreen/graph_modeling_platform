import type { PluginManifest } from "../types";
export const stateEstimationManifest: PluginManifest = {
  id: "state-estimation",
  version: "0.1.0",
  name: "状态估计",
  description: "调用状态估计服务并回写量测结果",
  hotUnload: false,
  toolbar: { label: "状态估计", order: 10, icon: "Σ" },
  panel: true
};
