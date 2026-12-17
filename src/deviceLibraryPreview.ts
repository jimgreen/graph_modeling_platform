import { createNodeFromTemplate } from "./model-node-ops";
import type { DeviceTemplate } from "./model";

export function buildDeviceLibraryPreview(template: DeviceTemplate) {
  return {
    node: createNodeFromTemplate(template, { x: 0, y: 0 }),
    miniature: true,
    scale: 2
  } as const;
}
