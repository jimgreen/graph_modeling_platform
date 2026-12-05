import type { AppPlugin, PluginHost } from "../types";
import type { GraphTemplate } from "../../appExtracted/appCoreCanvasUtilities";
import { ieeePresetsManifest } from "./manifest";
import { IeeePresetsPanel, type IeeePresetsScope } from "./Panel";
import { buildPresetGraph } from "./build";
import { DRAG_TYPE } from "./dragType";
import { findIeeePreset, IEEE_PRESETS } from "./presets/index.ts";

/** 从屏幕坐标换算到画布坐标所需的宿主能力。 */
interface DropScope extends IeeePresetsScope {
  svgRef?: { current: SVGSVGElement | null };
  screenToSvgPoint?: (svg: SVGSVGElement, clientX: number, clientY: number) => { x: number; y: number };
  dropGraphTemplate?: (template: GraphTemplate, point: { x: number; y: number }, options?: { keepNames?: boolean }) => void;
  setActivePluginId?: (id: string | null) => void;
}

export function createPresetTemplate(id: string): GraphTemplate | null {
  const preset = findIeeePreset(id);
  if (!preset) return null;
  const graph = buildPresetGraph(preset);
  const now = new Date().toISOString();
  return {
    id: `ieee-preset-${preset.id}`,
    typeName: "IEEE 预设",
    name: preset.name,
    sourceSize: { width: graph.width, height: graph.height },
    clipboard: {
      nodes: graph.nodes,
      edges: graph.edges.map((edge) => ({
        edge,
        routePoints: [edge.sourcePoint, edge.targetPoint].filter(
          (point): point is { x: number; y: number } => point !== undefined
        )
      })),
      groups: []
    },
    createdAt: now,
    updatedAt: now
  };
}

export function handoffPresetDrop(scope: DropScope, presetId: string, clientX: number, clientY: number): boolean {
  const svg = scope.svgRef?.current;
  if (!svg || typeof scope.screenToSvgPoint !== "function" || typeof scope.dropGraphTemplate !== "function") {
    return false;
  }
  const rect = svg.getBoundingClientRect();
  if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
    return false;
  }
  const template = createPresetTemplate(presetId);
  if (!template) return false;
  scope.dropGraphTemplate(template, scope.screenToSvgPoint(svg, clientX, clientY), { keepNames: true });
  return true;
}

function setup(host: PluginHost) {
  const onDragOver = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes(DRAG_TYPE)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  };
  const onDrop = (event: DragEvent) => {
    const presetId = event.dataTransfer?.getData(DRAG_TYPE);
    if (!presetId) return;
    event.preventDefault();
    const scope = host.runtime.getSnapshot() as DropScope;
    if (handoffPresetDrop(scope, presetId, event.clientX, event.clientY)) {
      scope.setActivePluginId?.(null);
    } else {
      scope.showGlobalMessage?.("无法在当前位置放置预设：请拖到画布内。", "error");
    }
  };
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("drop", onDrop);
  return () => {
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("drop", onDrop);
  };
}

export const ieeePresetsPlugin: AppPlugin = {
  manifest: ieeePresetsManifest,
  setup,
  renderPanel: IeeePresetsPanel
};

export { IEEE_PRESETS };
