import type { PluginManifest } from "../types";

export const ieeePresetsManifest: PluginManifest = {
  id: "ieee-presets",
  version: "0.1.0",
  name: "IEEE 预设模型",
  description: "内置 IEEE 39 节点输电网与 IEEE 13 节点配网算例，可新建为模型或拖入当前画布。",
  toolbar: { label: "IEEE 模型", icon: "⚡", order: 30 },
  panel: true,
  enabledByDefault: true
};
