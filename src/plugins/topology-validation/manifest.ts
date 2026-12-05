import type { PluginManifest } from "../types";
export const topologyValidationManifest: PluginManifest = {
  id: "topology-validation",
  version: "0.1.0",
  name: "自定义模型校验",
  description: "运行代码内置拓扑校验规则",
  hotUnload: true,
  toolbar: { label: "拓扑校验", order: 20, icon: "✓" },
  panel: true
};
