import type { PluginManifest } from "../types";

export const allElementsManifest: PluginManifest = {
  id: "all-elements",
  version: "0.1.0",
  name: "全部图元模型",
  description: "从图元库中自主选择图元，按网格生成包含所选全部图元的模型。",
  toolbar: { label: "全部图元", icon: "▦", order: 40 },
  panel: true,
  enabledByDefault: true,
  panelWidth: 1080
};
