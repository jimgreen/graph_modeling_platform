// SVG 自包含导出纯模块（Node 可直载，供后端 /webgrp/v1/runtime/export?format=svg 复用）。
// 来源：src/appExtracted/appPersistenceLibraryExport.tsx（Task 13 整段剪切）。
// 约束：不得 import 任何 .tsx 模块（闭包检查 tsx 0）。
// 图片资源读取经 setSvgImageAssetsReader 注入（.tsx 侧注册真实实现），Node 侧默认空表。
import type {
  CanvasBounds,
  ColorDisplayMode,
  ColorPalette,
  DeviceStateVisual,
  DeviceTemplate,
  Edge,
  ModelLayer,
  ModelNode,
  ProjectFile,
  TerminalType
} from "../model.ts";
import {
  CUSTOM_DEVICE_TEMPLATE_KEY,
  DEFAULT_COLOR_PALETTE,
  DEFAULT_MODEL_LAYER_ID,
  DEVICE_LIBRARY,
  containerAssociatedDeviceIdentityForTerminal,
  deviceParamValue,
  getConnectionStrokeColor,
  getDeviceGlyphVariant,
  getDeviceStrokeColor,
  getDeviceStrokeWidth,
  getSwitchVisualState,
  isThreeWindingTransformerKind,
  getTemplateStateDefinitions,
  getTerminalDisplayColor,
  isRoutableLineDeviceKind,
  isEndpointContainerKind,
  isStaticButtonCapableNode,
  isStaticNode,
  normalizeColorPalette,
  resolveDeviceStateVisual,
  resolveThemedPalette,
  switchingDeviceUsesClosedStatus,
  terminalVoltageBaseNumber,
  voltageLevelColor
} from "../model.ts";
import type { ElectricFlowSettings } from "../model.ts";
import type { ElectricFlowLinePath } from "./electric-flow.ts";
import {
  boundaryBusInternalConnectorSegment,
  boundaryBusInternalConnectorStrokeWidth,
  calculateElectricalTopology,
  getBusTerminalType,
  getEdgeEndpointPoint as getModelEdgeEndpointPoint,
  isBusNode,
  normalizeModelLayers,
  orderNodesByModelLayer,
  rebuildContainerExemptConnectionRoutes,
  rebuildContainerExemptRoutableLineDeviceRoutes,
  routeEdgesForSavedPathRendering,
  inferMissingRoutableLineDeviceEndpointRefs,
  pointsToOrthogonalPath,
  routableLineDeviceCanvasPoints,
  routableLineDeviceEndpointRefs,
  terminalRenderLocalPoint,
  terminalStubSegment,
  terminalStubStrokeWidth
} from "../model-routing.ts";
import { getNodeScaleX, getNodeScaleY } from "../model-canvas-ops.ts";
import { atLeastOneNumber } from "../canvasViewport.ts";
import { inferESection } from "../model-eexport.ts";
// 深浅两套画布底色与「未设置」语义统一在 canvasTheme.ts 里定义。
// 这里曾经自带一份 `#f1f5f9` 字面量副本，与共享常量分叉，导致改主题后导出仍走浅灰。
import { LIGHT_CANVAS_BACKGROUND, migrateLegacyCanvasBackground, themeCanvasFill, type CanvasThemeMode } from "../canvasTheme.ts";
import { nodeLabelShouldRender } from "../nodeLabelUtils.ts";
import { isContainerNode, withNodeUpdates } from "../acContainer.ts";
import {
  DEFAULT_MEASUREMENT_CONFIG,
  EMPTY_PROJECT_MEASUREMENTS,
  type PlatformMeasurementConfig,
  type ProjectMeasurementConfig
} from "../measurements.ts";
import {
  adjustGeneratedStateIconTerminalStub,
  backendImageIdFromHref,
  escapeXml,
  formatSvgNumber,
  generatedStateIconVisualTransform,
  inlineBackendImageRefsInSvgDataUrl,
  renderSvgElementMarkup,
  resolveNodeForegroundImage,
  resolveNodeImage,
  svgImageContentMarkup,
  svgStrokeDashArray
} from "../svgUtils.ts";
import {
  buildExportDeviceIdMap,
  buildExportMeasurementGroupMarkup,
  buildSvgNodeLabelMarkup,
  buildSvgNodeLabelTextElementsMarkup,
  exportDeviceMetadataAttributes,
  exportSvgLayerId,
  exportSvgLayerScriptMarkup,
  exportSvgSafeId,
  exportSvgUniqueId,
  svgDisplayAttribute
} from "../svgExportUtils.ts";
import { DeviceGlyph, usesTransformerTerminalSlotPaint } from "../DeviceGlyph.ts";
import { deviceStateVisualToken, resolveStateVisualImageHref } from "../staticRenderUtils.ts";
import { resolveStaticButtonTargetLayers } from "./static-button-targets.ts";
// 电流流水线：方向判定与标记渲染都是纯字符串模块，与画布（React）共用同一份实现，
// 导出 SVG 才能带上和界面一致的那层流动箭头。两个模块都不得引入 .tsx / DOM 依赖。
import { computeElectricFlowDirections } from "./electric-flow.ts";
import { buildElectricFlowLayerMarkup, buildElectricFlowStyleMarkup } from "./electric-flow-markup.ts";

// DEFAULT_CANVAS_* 原唯一定义在 appCoreCanvasUtilities.tsx（.tsx），此处本地定义同值常量
// （与 CanvasRenderOptions 同为 .tsx 唯一定义的本地化处理）。改值必须同时改两处：
// golden 基线显式传宽高/底色、不覆盖默认分支；默认底色的漂移由 src/export/svg.test.ts 的默认值断言守护，
// 宽高默认值暂无自动守护。
// 宽高导出供 server/svgExport.mjs 复用：适配层不再自带第三份默认字面量
export const DEFAULT_CANVAS_WIDTH = 1920;
export const DEFAULT_CANVAS_HEIGHT = 1024;
// 导出 SVG 没有「屏幕主题」概念：产出的是一张独立的图，默认就按浅色画布（纯白）出图。
const DEFAULT_CANVAS_BACKGROUND = LIGHT_CANVAS_BACKGROUND;

// 图元 Symbol / 独立 SVG 正文里，闭合形状的填充口径：除以下豁免外，一律显式
// fill="transparent"，不靠父级 <g fill> 继承 —— 下游工具直接读形状属性即可判定透明。
// 豁免：box-breaker 闭合时用 stroke 表达「导通」（用户明确豁免，见 DeviceGlyph.ts 对应分支）；
// 母线（kind 含 bus）本就是实心色带，fill 随 stroke（renderBusGlyphRect 输出两者同色）。
// 在 symbol 正文生成处统一后处理一次，覆盖 DeviceGlyph 各分支与静态图元，避免逐分支改。
// 文字（<text>）的 fill 是语义色，不在本口径内。
const SVG_CLOSED_SHAPE_TAG_NAMES = "circle|ellipse|rect|polygon|path";
const SVG_CLOSED_SHAPE_FILL_PATTERN = new RegExp(`<(${SVG_CLOSED_SHAPE_TAG_NAMES})\\b([^>]*?)(/?)>`, "gu");

function forceExplicitTransparentFill(markup: string, preserveFill: boolean): string {
  if (preserveFill) return markup;
  return markup.replace(SVG_CLOSED_SHAPE_FILL_PATTERN, (match, tag: string, attrs: string, slash: string) => {
    // 闭合形状一律显式 transparent：已有 fill 原地替换，无 fill 则追加。
    // 文字 <text> 不在本正则内，其语义色不受影响。
    const nextAttrs = /\bfill\s*=\s*"[^"]*"/u.test(attrs)
      ? attrs.replace(/\bfill\s*=\s*"[^"]*"/u, 'fill="transparent"')
      : `${attrs} fill="transparent"`;
    return `<${tag}${nextAttrs}${slash}>`;
  });
}

// CanvasRenderOptions 原唯一定义在 appCoreCanvasUtilities.tsx（.tsx），此处本地定义同构类型（纯类型，编译期擦除），
// 并按 Task 13 brief 新增 imageAssets 可注入字段。
export type CanvasRenderOptions = CanvasBounds & {
  backgroundColor?: string;
  customBackground?: string;
  backgroundImage?: string;
  backgroundImageFit?: string;
  backgroundPage?: {
    nodes?: ModelNode[];
    edges?: Edge[];
    project?: ProjectFile;
    backgroundBounds?: CanvasBounds;
    backgroundColor?: string;
    backgroundImageUrl?: string;
    transform?: string;
  } | null;
  imageExportPathById?: Record<string, string>;
  imageAssets?: Record<string, string>;
  colorDisplayMode?: ColorDisplayMode;
  colorPalette?: ColorPalette;
  /**
   * 图元本体导出：多电端子变压器族强制走端子槽 `var(--tN, 字面色)` 取色，
   * 使导出的 symbol / 独立 SVG 保留「每个绕组单独着色」能力。默认 false（整图导出不用）。
   */
  terminalSlotPaint?: boolean;
  /**
   * 图元本体导出：默认 true。false 时把端子当**不可见** —— 正文不输出引线/锚点，
   * 节点图片白底补丁仍按「无端子」口径输出；端子数据保留（供 terminalSlotPaint 取色）。
   * 端子几何由调用方注入（见 symbolExportSvg.ts 的 terminalAttachmentMarkupForTemplate）。
   */
  terminalGeometryVisible?: boolean;
  deviceTemplates?: DeviceTemplate[];
  layers?: ModelLayer[];
  activeLayerId?: string;
  measurements?: ProjectMeasurementConfig;
  measurementConfig?: PlatformMeasurementConfig;
  /** 全局设备标识显示开关（与画布顶栏「显示/隐藏设备标识」同口径）。缺省 true，不改变既有基线输出。 */
  deviceLabelsVisible?: boolean;
  /** 全局设备量测显示开关（与画布顶栏「显示/隐藏设备量测」同口径）。缺省 true，不改变既有基线输出。 */
  deviceMeasurementsVisible?: boolean;
  /** 画布深浅主题模式（与绘图区顶栏深浅主题切换同口径）。缺省 "light" 保持既有基线逐字节不变。 */
  themeMode?: CanvasThemeMode;
  /**
   * 电流流水线图层开关。**默认 false**：缺省必须与本选项引入前的输出逐字节一致
   * （既有 golden 基线与前端「导出 SVG」按钮都不传该字段，改默认值会炸基线）。
   * 关闭时既不跑方向判定（BFS 有成本）也不输出 `<style>` 与图层，一个字节都不多给。
   */
  electricFlowVisible?: boolean;
  /** 电流流水线外观设置（时长/填充/描边）：只在 electricFlowVisible 为 true 时参与输出。 */
  electricFlowSettings?: ElectricFlowSettings;
};

// readImageAssets 惰性注入：appCoreCanvasUtilities.tsx 是 .tsx，顶层 import 会把 React 拖进 Node 闭包。
// 真实实现由 appPersistenceLibraryExport.tsx（浏览器侧）注册。
let readImageAssetsImpl: () => Record<string, string> = () => ({});
export function setSvgImageAssetsReader(fn: () => Record<string, string>) {
  readImageAssetsImpl = fn;
}
function readImageAssets() {
  return readImageAssetsImpl();
}

// resolveNodeImage / resolveNodeForegroundImage 现从 ../svgUtils.ts 单源取用。
// 曾因「appCoreCanvasUtilities.tsx 是 .tsx 且 import 了 react，顶层 import 会把 React 拖进
// Node 直载闭包」而在此复制内联一份 —— 该理由已不成立：svgUtils.ts 本身就是本文件的既有依赖
// （上方 import 块），把它设为单源不给 server 直载链路新增任何 import 边。
// app 侧同步改为委托同一实现，两份拷贝不再存在，无需再手工同步。

export function exportSvgImageHref(value: string, imageExportPathById: Record<string, string> = {}) {
  const href = inlineBackendImageRefsInSvgDataUrl(String(value ?? ""), imageExportPathById);
  const id = backendImageIdFromHref(href);
  if (!id) {
    return href;
  }
  return imageExportPathById[id] || href;
}

export function nodeGeometryTransform(node: ModelNode) {
  if (isRoutableLineDeviceKind(node.kind)) {
    return "rotate(0) scale(1 1)";
  }
  return `rotate(${formatSvgNumber(node.rotation)}) scale(${formatSvgNumber(getNodeScaleX(node))} ${formatSvgNumber(getNodeScaleY(node))})`;
}

export function backgroundPageCanvasTransform(sourceBounds: CanvasBounds, targetBounds: CanvasBounds) {
  const sourceWidth = Math.max(1, sourceBounds.width);
  const sourceHeight = Math.max(1, sourceBounds.height);
  const targetWidth = Math.max(1, targetBounds.width);
  const targetHeight = Math.max(1, targetBounds.height);
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const x = (targetWidth - sourceWidth * safeScale) / 2;
  const y = (targetHeight - sourceHeight * safeScale) / 2;
  return `translate(${formatSvgNumber(x)} ${formatSvgNumber(y)}) scale(${formatSvgNumber(safeScale)})`;
}

export function buildSvgDeviceConnectorMarkup(
  node: ModelNode,
  colorDisplayMode: ColorDisplayMode = "energy",
  colorPalette: ColorPalette = DEFAULT_COLOR_PALETTE,
  voltagePaint: { terminalRef?: (terminalId: string) => string | undefined } | null = null,
  themeMode: CanvasThemeMode = "light",
  options?: {
    imageHref?: string;
    terminalStrokeWidth?: (terminal: ExportVoltageTerminal) => number;
  }
) {
  if (isBusNode(node) || isStaticNode(node) || isRoutableLineDeviceKind(node.kind)) {
    return "";
  }
  const nodeScaleX = getNodeScaleX(node);
  const nodeScaleY = getNodeScaleY(node);
  // 外层 <g transform={nodeGeometryTransform(node)}> 已施加 scale(nodeScaleX nodeScaleY)，
  // 而 terminalStubSegment 产出的 stub 偏移是在抵消外层翻转/缩放后的显示空间内计算的；
  // 与画布 appCanvasArea 同口径补上反向抵消 scale(1/scaleX 1/scaleY)，避免镜像图元引线反向成 T 字头。
  // 当缩放均为 1 时省略 scale 子句，保持标准图元 golden 基线逐字节不变。
  const inverseScaleX = nodeScaleX === 0 ? 1 : 1 / nodeScaleX;
  const inverseScaleY = nodeScaleY === 0 ? 1 : 1 / nodeScaleY;
  const inverseScaleTransform = inverseScaleX !== 1 || inverseScaleY !== 1
    ? ` scale(${formatSvgNumber(inverseScaleX)} ${formatSvgNumber(inverseScaleY)})`
    : "";
  const terminalVisualTransform = options?.imageHref
    ? generatedStateIconVisualTransform(options.imageHref, node.size)
    : null;
  const dashArray = isEndpointContainerKind(node.kind) ? "" : svgStrokeDashArray(node.params.strokeStyle);
  const dashAttribute = dashArray ? ` stroke-dasharray="${escapeXml(dashArray)}"` : "";
  const connectors = node.terminals
    .map((terminal) => {
      const renderPoint = terminalRenderLocalPoint(terminal, node.size, nodeScaleX, nodeScaleY, node.kind);
      const stub = adjustGeneratedStateIconTerminalStub(
        terminal,
        renderPoint,
        terminalStubSegment(terminal, nodeScaleX, nodeScaleY, 24, node.kind, node.size),
        nodeScaleX,
        nodeScaleY,
        terminalVisualTransform
      );
      const strokeWidth = options?.terminalStrokeWidth
        ? options.terminalStrokeWidth(terminal)
        : terminalStubStrokeWidth(node, terminal);
      const terminalColor = getTerminalDisplayColor(node, terminal, colorDisplayMode, colorPalette, themeMode);
      const paintRef = voltagePaint?.terminalRef?.(String(terminal.id ?? ""));
      // 导出态电压色走槽/class：有槽链 --tN，无槽删属性靠 <use class> 继承；
      // 仅电端子删属性 —— 非电端子（h2/heat）保留字面 terminalColor（身份色不归电压类管）
      const isElectric = terminal.type === "ac" || terminal.type === "dc";
      const strokeAttribute = paintRef
        ? ` stroke="${escapeXml(paintRef)}"`
        : voltagePaint && isElectric
          ? "" // 导出态电端子单电压：删属性，靠 <use class> 继承
          : ` stroke="${escapeXml(terminalColor)}"`;
      return `<g transform="translate(${formatSvgNumber(renderPoint.x)} ${formatSvgNumber(renderPoint.y)})${inverseScaleTransform}">
  <line x1="${formatSvgNumber(stub.from.x)}" y1="${formatSvgNumber(stub.from.y)}" x2="${formatSvgNumber(stub.to.x)}" y2="${formatSvgNumber(stub.to.y)}"${strokeAttribute} stroke-width="${formatSvgNumber(strokeWidth)}" stroke-linecap="round"${dashAttribute}/>
</g>`;
    })
    .join("\n");
  return connectors;
}

const BACKGROUND_PAGE_EXPORT_ID_PREFIX = "export_bg_";

function prefixNestedSvgDocumentIds(svg: string, prefix: string) {
  return svg
    .replace(/(\s)id="([^"]+)"/g, (_match, leadingSpace, id) => `${leadingSpace}id="${escapeXml(`${prefix}${id}`)}"`)
    .replace(/(\s)(href|xlink:href)="#([^"]+)"/g, (_match, leadingSpace, attributeName, id) => `${leadingSpace}${attributeName}="#${escapeXml(`${prefix}${id}`)}"`)
    .replace(/url\(#([^)]+)\)/g, (_match, id) => `url(#${escapeXml(`${prefix}${id}`)})`);
}

function nestedSvgDocumentRoot(svg: string, width: number, height: number) {
  const root = `<svg class="export-background-page-svg" x="0" y="0" width="${formatSvgNumber(width)}" height="${formatSvgNumber(height)}" preserveAspectRatio="xMidYMid meet" viewBox="0,0,${formatSvgNumber(width)},${formatSvgNumber(height)}">`;
  return svg.replace(/<svg\b[^>]*>/iu, root);
}

// ---------------------------------------------------------------------------
// 端子锚点（symbol 内的隐藏连接点）—— 画布导出与图元 Symbol 导出的唯一实现
// ---------------------------------------------------------------------------

type ExportVoltageTerminal = ModelNode["terminals"][number];
const isExportElectricTerminalType = (type?: TerminalType): type is "ac" | "dc" => type === "ac" || type === "dc";
// filter 谓词须带「元素」级守卫（value is S），否则 t.type is "ac"|"dc" 不生效，收窄参数会报 TS2345
// 导出供 symbolExportSvg.ts 复用：端子槽的口径（槽 = 电端子子序列序号）只有这一份实现。
export const exportElectricTerminals = (node: ModelNode) =>
  node.terminals.filter((terminal): terminal is ExportVoltageTerminal & { type: "ac" | "dc" } => isExportElectricTerminalType(terminal.type));

function transformerTerminalSlots(node: ModelNode) {
  return usesTransformerTerminalSlotPaint(node.kind) ? exportElectricTerminals(node) : [];
}

function transformerTerminalSlotIndex(
  slotTerminals: readonly ExportVoltageTerminal[],
  terminalId: string
) {
  return slotTerminals.findIndex((terminal) => terminal.id === terminalId);
}

/**
 * 锚点覆盖的端子范围，两条导出链各有自己的契约：
 * - `electric`（默认）：仅 ac/dc。**画布整图导出**的下游契约 —— 下游把 h2/heat 端子的接线
 *   交给「接图元盒边」，锚点只报电端子（`svgTerminalAnchor.test.ts` 的「非电端子（h2/heat）
 *   不生成锚点」钉住该行为，勿轻改）。
 * - `all`：全部端子（含 h2/heat）。**图元定义本体导出**用 —— 那边引线已覆盖全部端子
 *   （`buildSvgDeviceConnectorMarkup` 遍历 `node.terminals`），锚点必须与引线 1:1；
 *   否则非电端子「有引线、无连接点」，而下游以 `.terminal-anchor` 为端子的**唯一来源**，
 *   于是 ac-electrolyzer / dc-fuel-cell 这类「电 + 氢」图元导出后只剩 1 个端子。
 */
export type SymbolTerminalAnchorScope = "electric" | "all";

/**
 * 节点端子 → 隐藏锚点 `<circle>` 串（symbol 本地坐标系，原点 = 图元中心）。
 *
 * 画布导出（buildSvgDocument 的 renderNodeSymbolBody）与图元 Symbol 导出（symbolExportSvg）
 * 共用本函数，保证两路产物锚点口径永不漂移：
 * - 覆盖范围由 `options.terminalScope` 决定（默认仅电端子 ac/dc，见 SymbolTerminalAnchorScope）；
 * - 坐标走 terminalRenderLocalPoint（引线落点，含按 kind 的外伸偏移），缩放取节点 scaleX/scaleY；
 * - class 固定 `terminal terminal-anchor`（单类 `.terminal-anchor` 选择器仍命中，向后兼容）；
 * - display="none" 呈现属性隐藏，CSS 规则恒胜呈现属性，下游 `.terminal-anchor{display:inline}`
 *   一行即可显示。
 * - `terminal-index` = 在该 scope 的端子子序列里的 1-based 序号。scope=all 时即 `node.terminals`
 *   的完整序号（与 t1/t2/… 对齐）；scope=electric 时是电端子子序列序号（与端子槽同一基数）。
 *
 * options.nodeNumber：是否输出 node-number 属性，默认输出。画布导出必须带 —— node-number 参与
 * symbol 去重签名，不同端子号的设备不会复用同一 symbol，锚点各归其主（防 v1 串号回归）；
 * 模板级 Symbol 导出传 false —— 模板定义层没有实例编号，且编号源 makeNodeNumber 是全局自增
 * 计数器，带编号会让导出产物不可复现。
 */
export function buildSymbolTerminalAnchorMarkup(
  node: ModelNode,
  options?: { nodeNumber?: boolean; terminalScope?: SymbolTerminalAnchorScope }
): string {
  if (isStaticNode(node)) {
    return "";
  }
  const withNodeNumber = options?.nodeNumber !== false;
  const terminals = options?.terminalScope === "all" ? node.terminals : exportElectricTerminals(node);
  return terminals
    .map((terminal, index) => {
      const renderPoint = terminalRenderLocalPoint(terminal, node.size, getNodeScaleX(node), getNodeScaleY(node), node.kind);
      const nodeNumberAttribute = withNodeNumber ? ` node-number="${escapeXml(terminal.nodeNumber ?? "")}"` : "";
      return `<circle class="terminal terminal-anchor" cx="${formatSvgNumber(renderPoint.x)}" cy="${formatSvgNumber(renderPoint.y)}" r="4" display="none" terminal-id="${escapeXml(terminal.id)}" terminal-index="${index + 1}"${nodeNumberAttribute}/>`;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// 图元本体导出（无实例电压）的端子槽 —— 保留「每个绕组单独着色」能力
// ---------------------------------------------------------------------------

/**
 * 图元本体导出专用的端子槽 paint 构造器：把变压器族的绕组描边/引线改成
 * `var(--tN, <字面色>)` 槽引用，宿主（下游 `<use>`）声明 `--t1/--t2/--t3` 即可按绕组单独着色。
 *
 * 与 `renderNodeSymbolBody` 里电压模式的 glyphVoltagePaint **不可互换**：
 * - 本函数不要求 `colorDisplayMode === "voltage"`、不要求 voltageDescriptor（图元是模板层，没有实例电压）；
 * - 槽引用**带字面色兜底** —— 宿主不声明 `--tN` 时渲染结果与改前逐字节一致；
 * - 电压模式的产物必须保持裸 `var(--tN)`（`svgVoltagePaint.test.ts` 钉住 `stroke="var(--t1)"`），
 *   故兜底形式只在本路径出现。
 *
 * 只对 `usesTransformerTerminalSlotPaint` 的 kind 生效：其余器件内部单色，仍走字面色。
 * 槽序号口径 = 电端子子序列序号（与 `nodeVoltageSlotDeclarations` 同基数），故本函数与
 * symbolExportSvg.ts 的端子注入点共用同一份 `exportElectricTerminals`，两处槽位永不漂移。
 *
 * @param nodeFallback 节点级字面色（= 无 voltagePaint 时 DeviceGlyph 用的 stroke），槽缺失时的兜底
 * @returns 单电端子 / 非变压器族返回 null（调用方据此回落字面色）
 */
export function buildTemplateTerminalSlotPaint(
  node: ModelNode,
  colorDisplayMode: ColorDisplayMode,
  colorPalette: ColorPalette,
  nodeFallback: string | (() => string),
  themeMode: CanvasThemeMode = "light"
): { nodeRef: string; terminalRef: (terminalId: string) => string | undefined } | null {
  const slotTerminals = transformerTerminalSlots(node);
  // 只有一个电端子时没有可区分的「绕组」，给槽只会让所有元素同色，不如保持字面色
  if (slotTerminals.length <= 1) {
    return null;
  }
  const fallback = typeof nodeFallback === "function" ? nodeFallback() : nodeFallback;
  return {
    nodeRef: `var(--t1, ${fallback})`,
    terminalRef: (terminalId: string) => {
      const index = transformerTerminalSlotIndex(slotTerminals, terminalId);
      if (index < 0) {
        return undefined;
      }
      return `var(--t${index + 1}, ${getTerminalDisplayColor(node, slotTerminals[index], colorDisplayMode, colorPalette, themeMode)})`;
    }
  };
}

export function buildSvgDocument(nodes: ModelNode[], edges: Edge[], canvasSize: CanvasRenderOptions = { width: DEFAULT_CANVAS_WIDTH, height: DEFAULT_CANVAS_HEIGHT }) {
  const imageAssets = canvasSize.imageAssets ?? readImageAssets();
  const imageExportPathById = canvasSize.imageExportPathById ?? {};
  const svgTemplateByKind = new Map((canvasSize.deviceTemplates ?? DEVICE_LIBRARY).map((template) => [template.kind, template]));
  const resolveSvgNodeTemplate = (node: ModelNode) => svgTemplateByKind.get(node.kind);
  const resolveSvgNodeStateVisual = (node: ModelNode) => {
    const template = resolveSvgNodeTemplate(node);
    return template ? resolveDeviceStateVisual(template, node) : null;
  };
  const themeMode: CanvasThemeMode = canvasSize.themeMode === "dark" || canvasSize.themeMode === "custom" ? canvasSize.themeMode : "light";
  // 存量项目历史默认浅灰底色（#f1f5f9）与绘图区同口径归一为纯白；自定义模式由全局 customBackground 控制。
  const migratedBackgroundColor = migrateLegacyCanvasBackground(canvasSize.backgroundColor);
  const backgroundColor = themeMode === "custom"
    ? themeCanvasFill("custom", undefined, canvasSize.customBackground)
    : themeMode === "dark"
      ? themeCanvasFill("dark", migratedBackgroundColor)
      : (migratedBackgroundColor || DEFAULT_CANVAS_BACKGROUND);
  const backgroundImage = exportSvgImageHref(canvasSize.backgroundImage ?? "", imageExportPathById);
  const escapedBackgroundColor = escapeXml(backgroundColor);
  const colorDisplayMode = canvasSize.colorDisplayMode ?? "energy";
  const colorPalette = normalizeColorPalette(canvasSize.colorPalette ?? DEFAULT_COLOR_PALETTE);
  const deviceLabelsVisible = canvasSize.deviceLabelsVisible !== false;
  const deviceMeasurementsVisible = canvasSize.deviceMeasurementsVisible !== false;
  const terminalSlotPaint = canvasSize.terminalSlotPaint === true;
  const terminalGeometryVisible = canvasSize.terminalGeometryVisible !== false;
  // 主画布尺寸兜底：与下方背景页 :378-379 的 atLeastOneNumber 同口径。
  // ⚠ fallback 不能传 canvasSize.width —— 那与入参同源，两侧同为非法值时兜底值本身是 NaN，
  //   viewBox 会重新产出 "0,0,NaN,600"。故此处 fallback 用本文件的 DEFAULT_CANVAS_* 常量。
  // ⚠ atLeastOneNumber 刻意**不拦** +Infinity（见 canvasViewport.test.ts 的钉住用例），
  //   故 Infinity 原样透传仍会进 viewBox。这是该函数的既定语义，不在此另造判据。
  const canvasWidth = atLeastOneNumber(canvasSize.width, DEFAULT_CANVAS_WIDTH);
  const canvasHeight = atLeastOneNumber(canvasSize.height, DEFAULT_CANVAS_HEIGHT);
  const buildBackgroundPageExportMarkup = () => {
    const backgroundPage = canvasSize.backgroundPage;
    if (!backgroundPage) {
      return "";
    }
    const backgroundProject = backgroundPage.project;
    const backgroundBounds = backgroundPage.backgroundBounds ?? {
      width: backgroundProject?.canvasWidth ?? canvasSize.width,
      height: backgroundProject?.canvasHeight ?? canvasSize.height
    };
    const backgroundWidth = atLeastOneNumber(backgroundBounds.width, canvasWidth);
    const backgroundHeight = atLeastOneNumber(backgroundBounds.height, canvasHeight);
    const backgroundNodes = backgroundPage.nodes ?? backgroundProject?.nodes ?? [];
    const backgroundEdges = backgroundPage.edges ?? backgroundProject?.edges ?? [];
    const backgroundSvg = buildSvgDocument(backgroundNodes, backgroundEdges, {
      width: backgroundWidth,
      height: backgroundHeight,
      backgroundColor: themeMode === "custom"
        ? canvasSize.customBackground
        : backgroundPage.backgroundColor ?? backgroundProject?.canvasBackgroundColor ?? (themeMode === "dark" ? undefined : DEFAULT_CANVAS_BACKGROUND),
      backgroundImage: backgroundPage.backgroundImageUrl ?? backgroundProject?.canvasBackgroundImage ?? "",
      backgroundImageFit: backgroundProject?.canvasBackgroundImageFit,
      imageExportPathById,
      colorDisplayMode,
      colorPalette,
      themeMode,
      customBackground: canvasSize.customBackground,
      deviceTemplates: canvasSize.deviceTemplates
    });
    const scopedBackgroundSvg = nestedSvgDocumentRoot(
      prefixNestedSvgDocumentIds(backgroundSvg, BACKGROUND_PAGE_EXPORT_ID_PREFIX),
      backgroundWidth,
      backgroundHeight
    );
    const transform = backgroundPage.transform ?? backgroundPageCanvasTransform(
      { width: backgroundWidth, height: backgroundHeight },
      { width: canvasWidth, height: canvasHeight }
    );
    return `<g class="export-background-page-layer" transform="${escapeXml(transform)}" pointer-events="none">
${scopedBackgroundSvg}
<rect class="export-background-page-frame" x="0" y="0" width="${formatSvgNumber(backgroundWidth)}" height="${formatSvgNumber(backgroundHeight)}" fill="transparent" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="10 8" vector-effect="non-scaling-stroke" pointer-events="none"/>
</g>`;
  };
  const normalizedLayers = normalizeModelLayers(canvasSize.layers, nodes, canvasSize.activeLayerId);
  const orderedNodes = orderNodesByModelLayer(nodes, normalizedLayers);
  // 容器豁免存量回填(设备型线路):端点 refs 连容器内设备的线路设备,存量路径按豁免口径重算
  // (与下方连线回填同批;同样的口径也用在加载路径 createLoadSavedProject)
  const containerExemptedLineNodes = rebuildContainerExemptRoutableLineDeviceRoutes(orderedNodes, canvasSize);
  const exportNodes = containerExemptedLineNodes.length > 0
    ? withNodeUpdates(orderedNodes, containerExemptedLineNodes)
    : orderedNodes;
  const existingNumericNodeNumber = (value: unknown) => {
    const normalized = String(value ?? "").trim();
    if (/^\d+$/.test(normalized)) {
      return normalized;
    }
    return /^N(\d+)$/i.exec(normalized)?.[1] ?? "";
  };
  const calculatedTopologyNodeById = new Map(
    calculateElectricalTopology(nodes, edges).map((node) => [node.id, node])
  );
  const topologyNodeById = new Map(nodes.map((node) => {
    const calculated = calculatedTopologyNodeById.get(node.id) ?? node;
    const originalTerminalById = new Map(node.terminals.map((terminal) => [terminal.id, terminal]));
    const terminals = calculated.terminals.map((terminal, index) => ({
      ...terminal,
      nodeNumber: existingNumericNodeNumber(
        originalTerminalById.get(terminal.id)?.nodeNumber ?? node.terminals[index]?.nodeNumber
      ) || terminal.nodeNumber
    }));
    return [node.id, {
      ...calculated,
      nodeNumber: existingNumericNodeNumber(node.nodeNumber) || calculated.nodeNumber,
      terminals
    }];
  }));
  const activeExportLayerId = normalizedLayers.some((layer) => layer.id === canvasSize.activeLayerId)
    ? canvasSize.activeLayerId!
    : normalizedLayers[0]?.id ?? DEFAULT_MODEL_LAYER_ID;
  const layerById = new Map(normalizedLayers.map((layer) => [layer.id, layer]));
  const layerVisible = (layerId: string) => layerById.get(layerId)?.visible !== false;
  const nodeLayerId = (node: ModelNode) =>
    layerById.has(node.layerId ?? "") ? node.layerId! : DEFAULT_MODEL_LAYER_ID;
  const usedSvgIds = new Set<string>(["root_g"]);
  const rootId = "root_g";
  const defsId = exportSvgUniqueId("svg_defs", usedSvgIds, "svg_defs");
  const backgroundLayerId = exportSvgUniqueId(exportSvgLayerId("Background", "Background"), usedSvgIds, "Background_Layer");
  // 电流流水线层：单独的语义 id（Flow_Layer），供外部联动脚本按层定位流水线 <g>。
  // 注意这不是 svgModelImport 的语义层（导入只认 Segment/Text/Measurement/Other 四个 id，
  // Flow_Layer 会被导入忽略），仅是导出物上的定位锚点。线路节点本体的箭头在设备层之上
  // 另有一层（无 id，按 data-edge-id 寻址），方向判定与主层同源。
  const electricFlowLayerId = exportSvgUniqueId(exportSvgLayerId("Flow", "Flow"), usedSvgIds, "Flow_Layer");
  const segmentLayerId = exportSvgUniqueId(exportSvgLayerId("Segment", "Segment"), usedSvgIds, "Segment_Layer");
  const textLayerId = exportSvgUniqueId(exportSvgLayerId("Text", "Text"), usedSvgIds, "Text_Layer");
  const measurementLayerId = exportSvgUniqueId(exportSvgLayerId("Measurement", "Measurement"), usedSvgIds, "Measurement_Layer");
  const otherLayerId = exportSvgUniqueId(exportSvgLayerId("Other", "Other"), usedSvgIds, "Other_Layer");
  const exportNodeType = (node: ModelNode) => inferESection(node.kind, node.params) || node.kind || "Other";
  const exportNodeLayerKey = (node: ModelNode) => isStaticNode(node) ? "Other" : exportNodeType(node);
  // 语义层 id 是导入契约的一部分(svgModelImport.platformSvg 只认这几个 id):
  // 既不可重命名,也不可退化成 `Other_Layer_2` 这种带序号的副本。
  // 设备层按层键派生的自然名撞上语义层时(静态图元层键恒为 "Other" → Other_Layer),
  // 让设备层退让到 <层键>_Device_Layer,语义层保持唯一。
  const semanticLayerIds = new Set([
    backgroundLayerId,
    segmentLayerId,
    textLayerId,
    measurementLayerId,
    otherLayerId
  ]);
  const nodeTypeLayerIds = new Map<string, string>();
  for (const node of exportNodes) {
    const layerKey = exportNodeLayerKey(node);
    if (!nodeTypeLayerIds.has(layerKey)) {
      const baseLayerId = exportSvgLayerId(layerKey, "Device");
      nodeTypeLayerIds.set(layerKey, exportSvgUniqueId(
        semanticLayerIds.has(baseLayerId) ? `${exportSvgSafeId(layerKey, "Device")}_Device_Layer` : baseLayerId,
        usedSvgIds,
        "Device_Layer"
      ));
    }
  }
  // 容器沉底:容器节点层在 segment(线路)层之前输出,与画布同口径(acContainer.containerFirstComparator)。
  // 层键按「节点的真实分层结果」派生而非按 kind 猜层名;判定口径 = **整层皆容器**才搬:
  // 静态图元层键恒为 "Other",容器若被手工塞入 static 库参数也会落进该层,此时整层搬会把装饰图元一并沉底。
  // 一趟判断「整层皆容器」:遇到非容器即置 false(逐层扫全部节点是 O(层数 × 节点数));
  // 键集与 nodeTypeLayerIds 同源(同一 exportNodes + 同一层键函数),插入序也一致
  const layerKeyAllContainer = new Map<string, boolean>();
  for (const node of exportNodes) {
    const layerKey = exportNodeLayerKey(node);
    layerKeyAllContainer.set(layerKey, (layerKeyAllContainer.get(layerKey) ?? true) && isContainerNode(node));
  }
  const containerLayerKeys = new Set(
    [...layerKeyAllContainer].filter(([, allContainer]) => allContainer).map(([layerKey]) => layerKey)
  );
  const exportDeviceIdByNodeId = buildExportDeviceIdMap(exportNodes, usedSvgIds);
  const resolveExportLayerButtonTargetIds = (node: ModelNode) => {
    if (!isStaticButtonCapableNode(node) || node.params.buttonEnabled !== "1" || node.params.buttonActionType !== "layer") {
      return [];
    }
    return resolveStaticButtonTargetLayers(node, normalizedLayers).map((layer) => layer.id);
  };
  const exportLayerDefinitionsMarkup = normalizedLayers
    .map((layer) =>
      `<g layer-id="${escapeXml(layer.id)}" name="${escapeXml(layer.name)}" visible="${layer.visible === false ? "0" : "1"}" active="${layer.id === activeExportLayerId ? "1" : "0"}"/>`
    )
    .join("\n");
  const hasLayerButtons = exportNodes.some((node) => resolveExportLayerButtonTargetIds(node).length > 0);
  const includeLayerScript = hasLayerButtons || normalizedLayers.length > 1;
  const nodeById = new Map(exportNodes.map((node) => [node.id, node]));
  const edgeById = new Map(edges.map((edge) => [edge.id, edge]));
  const exportVoltageValue = (value?: string) => terminalVoltageBaseNumber(value) || "0";
  const nonZeroExportVoltageValue = (value?: string) => {
    const normalized = terminalVoltageBaseNumber(value);
    return normalized && Number(normalized) !== 0 ? normalized : "";
  };
  const firstNonZeroExportVoltageValue = (values: Array<string | undefined>) => {
    for (const value of values) {
      const normalized = nonZeroExportVoltageValue(value);
      if (normalized) {
        return normalized;
      }
    }
    return "";
  };
  const terminalIndexForExportVoltage = (node: ModelNode, terminal?: ExportVoltageTerminal) =>
    terminal?.id ? node.terminals.findIndex((candidate) => candidate.id === terminal.id) : node.terminals.length === 1 ? 0 : -1;
  const terminalSideExportVoltage = (node: ModelNode, terminalIndex: number) => {
    if (terminalIndex < 0) {
      return "";
    }
    if (isThreeWindingTransformerKind(node.kind)) {
      return firstNonZeroExportVoltageValue(([
        [node.params.i_vbase, node.params.high_vbase, node.params.highVbase],
        [node.params.k_vbase, node.params.medium_vbase, node.params.mediumVbase],
        [node.params.j_vbase, node.params.low_vbase, node.params.lowVbase],
        [node.params.neutral_vbase]
      ] as Array<Array<string | undefined>>)[terminalIndex] ?? []);
    }
    if (terminalIndex === 0) {
      return firstNonZeroExportVoltageValue([node.params.i_vbase, node.params.sourceVbase, node.params.high_vbase, node.params.highVbase]);
    }
    if (terminalIndex === 1) {
      return firstNonZeroExportVoltageValue([node.params.j_vbase, node.params.targetVbase, node.params.low_vbase, node.params.lowVbase]);
    }
    return "";
  };
  const terminalExportVoltage = (node: ModelNode, terminal?: ExportVoltageTerminal) => {
    const rawTerminalVoltage = exportVoltageValue(terminal?.vbase);
    const terminalVoltage = nonZeroExportVoltageValue(terminal?.vbase);
    if (terminalVoltage) {
      return terminalVoltage;
    }
    const sideVoltage = terminalSideExportVoltage(node, terminalIndexForExportVoltage(node, terminal));
    if (sideVoltage) {
      return sideVoltage;
    }
    if (rawTerminalVoltage !== "0") {
      return rawTerminalVoltage;
    }
    return firstNonZeroExportVoltageValue([
      node.params.vbase,
      node.params.voltageLevel
    ]) || rawTerminalVoltage;
  };
  const exportVoltageClassSuffix = (voltage: string) => exportVoltageValue(voltage).replace(/[^A-Za-z0-9_-]+/g, "_") || "0";
  const exportVoltageDeviceClass = (type: "ac" | "dc", voltage: string) =>
    `${type === "dc" ? "dcv" : "kv"}${exportVoltageClassSuffix(voltage)}`;
  const exportVoltageLineClass = (type: "ac" | "dc", voltage: string) =>
    `${type === "dc" ? "ldcv" : "lkv"}${exportVoltageClassSuffix(voltage)}`;
  // 单一 token 派生：类规则把字面色写入 --c-<类名>，正文/端子/引线全部经 var() 引用
  const exportVoltageColorVar = (className: string) => `--c-${className}`;
  // 剥离集含 `<>{};` 与 `]`：`]]>` 是 CDATA 的终止符，一旦漏过就能提前闭合 <style> 块。
  // 注：`>` 早已在剥离集里，故现状下 `]]>` 实际退化成 `]]` —— CDATA **不会**被提前闭合，
  // 残留只是 CSS 自定义属性值里的垃圾文本（浏览器判为非法颜色值，丢弃该声明）。
  // 补 `]` 是把这层垃圾也清掉：色值里的 `]` 本就不合法，正常 hex 永不含 `]`，故对正常输入零影响。
  const exportVoltageCssColor = (color: string) => color.trim().replace(/[<>{};\]]/g, "") || "#64748b";
  const themedPalette = resolveThemedPalette(colorPalette, themeMode);
  const voltageStyleRules = new Map<string, { type: "ac" | "dc"; voltage: string; color: string }>();
  // 已登记过的类名集合：nodeVoltageSlotDeclarations 用它决定槽链到自身类还是回落到端子 1
  const registeredVoltageClasses = new Set<string>();
  const addVoltageStyleRule = (type: "ac" | "dc", voltage: string, color = voltageLevelColor(voltage, type, colorPalette, themeMode)) => {
    const normalizedVoltage = exportVoltageValue(voltage);
    voltageStyleRules.set(`${type}:${normalizedVoltage}`, { type, voltage: normalizedVoltage, color: exportVoltageCssColor(color) });
    registeredVoltageClasses.add(exportVoltageDeviceClass(type, normalizedVoltage));
  };
  if (colorDisplayMode === "voltage") {
    Object.entries(themedPalette.voltage).forEach(([key, color]) => {
      const [maybeType, maybeVoltage] = key.split(":", 2);
      if (maybeVoltage && (maybeType === "ac" || maybeType === "dc")) {
        addVoltageStyleRule(maybeType, maybeVoltage, color);
        return;
      }
      addVoltageStyleRule("ac", key, color);
    });
  }
  const nodeExportVoltageDescriptor = (node: ModelNode) => {
    const terminal = node.terminals.find((candidate) => isExportElectricTerminalType(candidate.type));
    const busTerminalType = terminal ? undefined : getBusTerminalType(node);
    const type = terminal?.type ?? busTerminalType;
    if (!isExportElectricTerminalType(type)) {
      return null;
    }
    const voltage = terminal ? terminalExportVoltage(node, terminal) : firstNonZeroExportVoltageValue([
      node.params.vbase,
      deviceParamValue(node.params, "voltage_level"),
      deviceParamValue(node.params, "rated_voltage"),
      node.params.voltage
    ]) || "0";
    return { type, voltage };
  };
  const nodeVoltageDescriptor = (node: ModelNode) => {
    if (colorDisplayMode !== "voltage") {
      return null;
    }
    // 多端子器件：每个端子电压都要有 --c-<类名> 定义，否则 var(--tN) 会静默解析失败
    exportElectricTerminals(node).forEach((terminal) => addVoltageStyleRule(terminal.type, terminalExportVoltage(node, terminal)));
    const descriptor = nodeExportVoltageDescriptor(node);
    if (!descriptor) {
      return null;
    }
    const { type, voltage } = descriptor;
    addVoltageStyleRule(type, voltage);
    return descriptor;
  };
  const nodeVoltageClasses = (node: ModelNode) => {
    if (colorDisplayMode !== "voltage") {
      return "";
    }
    const classes = exportElectricTerminals(node)
      .map((terminal) => exportVoltageDeviceClass(terminal.type, terminalExportVoltage(node, terminal)));
    if (classes.length === 0) {
      const descriptor = nodeExportVoltageDescriptor(node);
      return descriptor ? exportVoltageDeviceClass(descriptor.type, descriptor.voltage) : "";
    }
    return Array.from(new Set(classes)).join(" ");
  };
  const nodeVoltageSlotDeclarations = (node: ModelNode) => {
    if (colorDisplayMode !== "voltage" || !usesTransformerTerminalSlotPaint(node.kind)) {
      return "";
    }
    const electricTerminals = transformerTerminalSlots(node);
    if (electricTerminals.length <= 1) {
      return "";
    }
    const primaryClass = exportVoltageDeviceClass(electricTerminals[0].type, terminalExportVoltage(node, electricTerminals[0]));
    return electricTerminals
      .map((terminal, index) => {
        const className = exportVoltageDeviceClass(terminal.type, terminalExportVoltage(node, terminal));
        // 槽链失效时会静默取错色或元素消失，故宁可链到端子 1 也不留空槽。
        // 防御分支：正常路径下所有节点电压类已由 exportNodes.forEach(nodeVoltageDescriptor)（<use> 输出前）登记进 registeredVoltageClasses，
        // 走到这里时几乎必然命中；仅当端子电压源缺失/越界时才回落，保持槽始终有值。
        const source = registeredVoltageClasses.has(className) ? className : primaryClass;
        return `--t${index + 1}:var(${exportVoltageColorVar(source)})`;
      })
      .join(";");
  };
  const nodeVoltageAttributes = (node: ModelNode) => {
    if (isStaticNode(node)) {
      return "";
    }
    if (node.terminals.length === 0) {
      const descriptor = nodeExportVoltageDescriptor(node);
      return descriptor
        ? ` voltage-type="${descriptor.type}" vbase="${escapeXml(exportVoltageValue(descriptor.voltage))}"`
        : "";
    }
    const terminalVoltageDescriptors = node.terminals
      .filter((terminal) => isExportElectricTerminalType(terminal.type))
      .map((terminal) => ({
        type: terminal.type,
        voltage: terminalExportVoltage(node, terminal)
      }));
    if (terminalVoltageDescriptors.length > 0) {
      const descriptorKeys = terminalVoltageDescriptors.map((descriptor) => `${descriptor.type}:${exportVoltageValue(descriptor.voltage)}`);
      if (new Set(descriptorKeys).size <= 1) {
        const descriptor = terminalVoltageDescriptors[0];
        return ` voltage-type="${descriptor.type}" vbase="${escapeXml(exportVoltageValue(descriptor.voltage))}"`;
      }
    }
    if (node.terminals.length === 1) {
      const terminal = node.terminals[0];
      return isExportElectricTerminalType(terminal?.type)
        ? ` voltage-type="${terminal.type}" vbase="${escapeXml(terminalExportVoltage(node, terminal))}"`
        : "";
    }
    return node.terminals
      .map((terminal, index) => isExportElectricTerminalType(terminal.type)
        ? ` voltage-type-${index + 1}="${terminal.type}" vbase-${index + 1}="${escapeXml(terminalExportVoltage(node, terminal))}"`
        : "")
      .filter(Boolean)
      .join("");
  };
  const findExportDisplayTerminal = (node: ModelNode | undefined, terminalId?: string) =>
    node?.terminals.find((terminal) => terminal.id === terminalId) ??
      node?.terminals[0] ??
      ((node && isExportElectricTerminalType(getBusTerminalType(node)))
        ? { id: terminalId || "t1", label: "", type: getBusTerminalType(node) as "ac" | "dc", anchor: { x: 0, y: 0 }, nodeNumber: node.nodeNumber || "0", vbase: "0" }
        : undefined);
  const edgeExportVoltageDescriptor = (edge: Edge | undefined) => {
    if (!edge) {
      return null;
    }
    const sourceNode = nodeById.get(edge.sourceId);
    const targetNode = nodeById.get(edge.targetId);
    const sourceTerminal = findExportDisplayTerminal(sourceNode, edge.sourceTerminalId);
    const targetTerminal = findExportDisplayTerminal(targetNode, edge.targetTerminalId);
    const type = sourceTerminal?.type ?? targetTerminal?.type;
    if (!isExportElectricTerminalType(type)) {
      return null;
    }
    const sourceVoltage = sourceNode && sourceTerminal?.type === type ? terminalExportVoltage(sourceNode, sourceTerminal) : "";
    const targetVoltage = targetNode && targetTerminal?.type === type ? terminalExportVoltage(targetNode, targetTerminal) : "";
    const voltage = sourceVoltage && sourceVoltage !== "0" ? sourceVoltage : targetVoltage || sourceVoltage || "0";
    return { type, voltage };
  };
  const edgeVoltageDescriptor = (edge: Edge | undefined) => {
    if (colorDisplayMode !== "voltage") {
      return null;
    }
    const descriptor = edgeExportVoltageDescriptor(edge);
    if (!descriptor) {
      return null;
    }
    const { type, voltage } = descriptor;
    addVoltageStyleRule(type, voltage);
    return descriptor;
  };
  exportNodes.forEach(nodeVoltageDescriptor);
  edges.forEach(edgeVoltageDescriptor);
  const voltageColorStyleMarkup = (() => {
    if (colorDisplayMode !== "voltage" || voltageStyleRules.size === 0) {
      return "";
    }
    const rules = ["symbol{overflow:visible}"];
    Array.from(voltageStyleRules.values())
      .sort((left, right) => exportVoltageDeviceClass(left.type, left.voltage).localeCompare(exportVoltageDeviceClass(right.type, right.voltage)))
      .forEach(({ type, voltage, color }) => {
        const deviceClass = exportVoltageDeviceClass(type, voltage);
        const lineClass = exportVoltageLineClass(type, voltage);
        rules.push(`.${deviceClass}{${exportVoltageColorVar(deviceClass)}:${color};stroke:var(${exportVoltageColorVar(deviceClass)});color:var(${exportVoltageColorVar(deviceClass)});fill:var(${exportVoltageColorVar(deviceClass)})}`);
        rules.push(`.${lineClass}{${exportVoltageColorVar(lineClass)}:${color};fill:none;stroke:var(${exportVoltageColorVar(lineClass)});color:var(${exportVoltageColorVar(lineClass)})}`);
      });
    return `<style type="text/css"><![CDATA[
${rules.join("\n")}
]]></style>`;
  })();
  const glyphColorPalette: ColorPalette = colorDisplayMode === "voltage"
    ? {
        ...colorPalette,
        voltage: {
          ...colorPalette.voltage,
          ...Object.fromEntries(Array.from(voltageStyleRules.values()).flatMap(({ type, voltage, color }) => [
            [`${type}:${voltage}`, color],
            [voltage, color]
          ]))
        }
      }
    : colorPalette;
  const deviceTopologyNodeAttributes = (node: ModelNode) => {
    const topologyNode = topologyNodeById.get(node.id) ?? node;
    if (isStaticNode(topologyNode)) {
      return "";
    }
    if (isBusNode(topologyNode)) {
      return ` node="${escapeXml(topologyNode.terminals[0]?.nodeNumber || topologyNode.nodeNumber || "")}"`;
    }
    if (topologyNode.terminals.length === 0) {
      return "";
    }
    if (topologyNode.terminals.length === 1) {
      return ` node="${escapeXml(topologyNode.terminals[0]?.nodeNumber || topologyNode.nodeNumber || "")}"`;
    }
    return topologyNode.terminals.map((terminal, index) => ` node-${index + 1}="${escapeXml(terminal.nodeNumber ?? "")}"`).join("");
  };
  const buildBoundaryBusInternalConnectorMarkup = (edge: Edge, endpoint: "source" | "target", stroke: string, edgeAttributes: string, voltageLineClass = "", suppressStroke = false) => {
    const node = nodeById.get(endpoint === "source" ? edge.sourceId : edge.targetId);
    if (!node) {
      return "";
    }
    const point = getModelEdgeEndpointPoint(
      node,
      endpoint === "source" ? edge.sourcePoint : edge.targetPoint,
      endpoint === "source" ? edge.sourceTerminalId : edge.targetTerminalId
    );
    const segment = boundaryBusInternalConnectorSegment(node, point);
    if (!segment) {
      return "";
    }
    const dashArray = svgStrokeDashArray(node.params.strokeStyle);
    const dashAttribute = dashArray ? ` stroke-dasharray="${escapeXml(dashArray)}"` : "";
    return `<line class="export-boundary-bus-internal-connector${voltageLineClass ? ` ${voltageLineClass}` : ""}"${edgeAttributes} x1="${formatSvgNumber(segment.from.x)}" y1="${formatSvgNumber(segment.from.y)}" x2="${formatSvgNumber(segment.to.x)}" y2="${formatSvgNumber(segment.to.y)}"${suppressStroke ? "" : ` stroke="${escapeXml(stroke)}"`} stroke-width="${formatSvgNumber(boundaryBusInternalConnectorStrokeWidth(node, segment))}" stroke-linecap="round"${dashAttribute}/>`;
  };
  // 容器豁免存量回填:端点连容器内设备的连线按豁免口径重算后回放(容器是避让障碍物;服务容器内设备的线路豁免)
  // 路由结果留在变量里:电流流水线的箭头要沿**同一条**已算好的 path 走,再跑一遍路由不仅
  // 浪费(大模型上很贵),还可能因避让抖动而与线路像素错位。
  const routedEdges = routeEdgesForSavedPathRendering(
    exportNodes,
    rebuildContainerExemptConnectionRoutes(exportNodes, edges, canvasSize),
    canvasSize,
    { refreshCrossingArcs: true }
  );
  const edgeMarkup = routedEdges
    .map((route, index) => {
      const edge = edgeById.get(route.edgeId);
      const stroke = edge
        ? getConnectionStrokeColor(edge, nodeById, colorDisplayMode, colorPalette, themeMode)
        : (themeMode === "light" ? "#334155" : themeMode === "dark" ? "#cbd5e1" : "#dbeafe");
      const sourceNode = edge ? nodeById.get(edge.sourceId) : undefined;
      const targetNode = edge ? nodeById.get(edge.targetId) : undefined;
      const sourceLayerId = sourceNode ? nodeLayerId(sourceNode) : DEFAULT_MODEL_LAYER_ID;
      const targetLayerId = targetNode ? nodeLayerId(targetNode) : DEFAULT_MODEL_LAYER_ID;
      const edgeVisible = layerVisible(sourceLayerId) && layerVisible(targetLayerId);
      const edgeVoltage = edgeVoltageDescriptor(edge);
      const edgeExportVoltage = edgeExportVoltageDescriptor(edge);
      const edgeVoltageLineClass = edgeVoltage ? exportVoltageLineClass(edgeVoltage.type, edgeVoltage.voltage) : "";
      const edgeVoltageAttributes = colorDisplayMode !== "voltage" && edgeExportVoltage
        ? ` voltage-type="${edgeExportVoltage.type}" vbase="${escapeXml(exportVoltageValue(edgeExportVoltage.voltage))}"`
        : "";
      const edgeElementId = exportSvgUniqueId(`edge-${index + 1}`, usedSvgIds, "edge");
      const edgeClassAttribute = edgeVoltageLineClass ? ` class="${edgeVoltageLineClass}"` : "";
      // 电压模式下线路删字面 stroke，颜色交给 lkvN/ldcvN 类驱动
      const voltageModeEdgeStroke = colorDisplayMode === "voltage" && Boolean(edgeVoltage);
      const edgeVoltageStroke = voltageModeEdgeStroke ? "" : ` stroke="${escapeXml(stroke)}"`;
      const sourceExportDeviceId = edge ? exportDeviceIdByNodeId.get(edge.sourceId) ?? edge.sourceId : "";
      const targetExportDeviceId = edge ? exportDeviceIdByNodeId.get(edge.targetId) ?? edge.targetId : "";
      const edgeAttributes = `${svgDisplayAttribute(edgeVisible)} source-dev-id="${escapeXml(sourceExportDeviceId)}" target-dev-id="${escapeXml(targetExportDeviceId)}"`;
      const internalConnectors = edge
        ? [
            buildBoundaryBusInternalConnectorMarkup(edge, "source", stroke, edgeAttributes, edgeVoltageLineClass, voltageModeEdgeStroke),
            buildBoundaryBusInternalConnectorMarkup(edge, "target", stroke, edgeAttributes, edgeVoltageLineClass, voltageModeEdgeStroke)
          ]
            .filter(Boolean)
            .join("\n")
        : "";
      return `<path id="${escapeXml(edgeElementId)}"${edgeClassAttribute}${edgeAttributes}${edgeVoltageAttributes} d="${route.path}" fill="none"${edgeVoltageStroke} stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${internalConnectors ? `\n${internalConnectors}` : ""}`;
    })
    .join("\n");
  const nodeLayerMarkup = new Map<string, string[]>();
  for (const layerId of nodeTypeLayerIds.values()) {
    nodeLayerMarkup.set(layerId, []);
  }
  const nodeSymbolMarkup: string[] = [];
  const symbolIdBySignature = new Map<string, string>();
  const symbolIdByVisualInput = new Map<string, string>();
  const textLayerMarkup: string[] = [];
  // 设备端子直连自适应线路（routable-line）时，导出引线线宽自动对齐所连线路宽度，消除无编辑态圆点时的粗细断阶
  const connectedRoutableLineStrokeWidthByTerminalKey = new Map<string, number>();
  for (const candidateNode of exportNodes) {
    if (!isRoutableLineDeviceKind(candidateNode.kind)) {
      continue;
    }
    if (!layerVisible(nodeLayerId(candidateNode))) {
      continue;
    }
    const lineWidth = getDeviceStrokeWidth(candidateNode);
    const refs = routableLineDeviceEndpointRefs(inferMissingRoutableLineDeviceEndpointRefs(candidateNode, exportNodes));
    for (const endpoint of [refs.source, refs.target]) {
      if (endpoint?.nodeId && endpoint.terminalId) {
        const key = `${endpoint.nodeId}:${endpoint.terminalId}`;
        const prev = connectedRoutableLineStrokeWidthByTerminalKey.get(key) ?? 0;
        if (lineWidth > prev) {
          connectedRoutableLineStrokeWidthByTerminalKey.set(key, lineWidth);
        }
      }
    }
  }
  const exportTerminalConnectorStrokeWidth = (targetNode: ModelNode, terminal: ExportVoltageTerminal) =>
    connectedRoutableLineStrokeWidthByTerminalKey.get(`${targetNode.id}:${terminal.id}`)
      ?? terminalStubStrokeWidth(targetNode, terminal);
  const cacheableStandardSymbolVisualToken = (symbolNode: ModelNode, stateVisual: DeviceStateVisual | null) => {
    const glyphVariant = getDeviceGlyphVariant(symbolNode.kind);
    if (
      isStaticNode(symbolNode) ||
      isRoutableLineDeviceKind(symbolNode.kind) ||
      glyphVariant === "custom-device" ||
      symbolNode.params[CUSTOM_DEVICE_TEMPLATE_KEY] === "1"
    ) {
      return "";
    }
    const nodeScaleX = getNodeScaleX(symbolNode);
    const nodeScaleY = getNodeScaleY(symbolNode);
    const stateVisualImageHref = resolveStateVisualImageHref(stateVisual, imageAssets);
    const effectiveImageHref = exportSvgImageHref(stateVisualImageHref || resolveNodeImage(symbolNode, imageAssets), imageExportPathById);
    const terminalVisualTransform = effectiveImageHref
      ? generatedStateIconVisualTransform(effectiveImageHref, symbolNode.size)
      : null;
    const terminalVisuals = symbolNode.terminals.map((terminal) => {
      const renderPoint = terminalRenderLocalPoint(terminal, symbolNode.size, nodeScaleX, nodeScaleY, symbolNode.kind);
      const stub = adjustGeneratedStateIconTerminalStub(
        terminal,
        renderPoint,
        terminalStubSegment(terminal, nodeScaleX, nodeScaleY, 24, symbolNode.kind, symbolNode.size),
        nodeScaleX,
        nodeScaleY,
        terminalVisualTransform
      );
      return [
        terminal.type,
        terminal.anchor.x,
        terminal.anchor.y,
        terminal.vbase ?? "",
        // node-number 进 token：锚点已入 symbol 正文，不同端子号不得复用同一 symbol（防串号）
        terminal.nodeNumber ?? "",
        renderPoint.x,
        renderPoint.y,
        stub.from.x,
        stub.from.y,
        stub.to.x,
        stub.to.y,
        exportTerminalConnectorStrokeWidth(symbolNode, terminal),
        // 电压模式下剔除端子电压色：跨电压同种图元共用 symbol（颜色由 use 上的类/槽驱动）
        colorDisplayMode === "voltage" ? "" : getTerminalDisplayColor(symbolNode, terminal, colorDisplayMode, colorPalette, themeMode)
      ];
    });
    return JSON.stringify([
      symbolNode.kind,
      glyphVariant,
      symbolNode.size.width,
      symbolNode.size.height,
      nodeGeometryTransform(symbolNode),
      // 电压模式下剔除节点电压描边色：跨电压同种图元共用 symbol（颜色由 use 上的类/槽驱动）
      colorDisplayMode === "voltage" ? "" : getDeviceStrokeColor(symbolNode, colorDisplayMode, colorPalette, themeMode),
      getDeviceStrokeWidth(symbolNode),
      getSwitchVisualState(symbolNode),
      Boolean(nodeExportVoltageDescriptor(symbolNode)),
      symbolNode.params.strokeStyle ?? "",
      symbolNode.params.backgroundImageCleared ?? "",
      stateVisualImageHref,
      stateVisual?.imageFit ?? stateVisual?.backgroundImageFit ?? symbolNode.params.backgroundImageFit ?? "",
      resolveNodeImage(symbolNode, imageAssets),
      resolveNodeForegroundImage(symbolNode, imageAssets),
      symbolNode.params.foregroundImageFit ?? "",
      deviceStateVisualToken(stateVisual),
      terminalVisuals,
      ...(themeMode !== "light" ? [themeMode] : [])
    ]);
  };
  exportNodes.forEach((node) => {
      const layerId = nodeLayerId(node);
      const typeLayerId = nodeTypeLayerIds.get(exportNodeLayerKey(node)) ?? otherLayerId;
      const targetLayerIds = resolveExportLayerButtonTargetIds(node);
      const exportButtonAttributes = targetLayerIds.length > 0
        ? ` action="layer" target-layer-id="${escapeXml(targetLayerIds[0])}" target-layer-ids="${escapeXml(targetLayerIds.join(","))}"`
        : "";
      const exportButtonClass = targetLayerIds.length > 0 ? "export-static-button" : "";
      const allowNodeImage = !isBusNode(node);
      const exportDeviceId = exportDeviceIdByNodeId.get(node.id) ?? node.id;
      const deviceMetadataAttributes = exportDeviceMetadataAttributes(node, exportDeviceId);
      const labelMetadataAttributes = isStaticNode(node)
        ? ""
        : `dev-id="${escapeXml(exportDeviceId)}"`;
      const topologyNodeAttributes = deviceTopologyNodeAttributes(node);
      const voltageAttributes = nodeVoltageAttributes(node);
      const geometryTransform = nodeGeometryTransform(node);
      const labelMarkup = buildSvgNodeLabelMarkup(node, themeMode, canvasSize.customBackground);
      const template = resolveSvgNodeTemplate(node);
      const stateDefinitions = template ? getTemplateStateDefinitions(template) : [];
      const activeStateVisual = resolveSvgNodeStateVisual(node);
      const stateSymbolInputs = stateDefinitions.map((state) => {
        const stateParamKey = template && switchingDeviceUsesClosedStatus(template.kind, template.params)
          ? "closed_status"
          : "status";
        const stateNode = { ...node, params: { ...node.params, [stateParamKey]: state.value } };
        return {
          stateKey: `state_${state.value || "default"}`,
          node: stateNode,
          visual: template ? resolveDeviceStateVisual(template, stateNode) : null
        };
      });
      if (stateSymbolInputs.length === 0 || !activeStateVisual) {
        stateSymbolInputs.push({ stateKey: "default", node, visual: activeStateVisual });
      }
      const renderNodeSymbolBody = (symbolNode: ModelNode, stateVisual: DeviceStateVisual | null, patternScopeId: string) => {
        const stateVisualImageHref = resolveStateVisualImageHref(stateVisual, imageAssets);
        const imageHref = exportSvgImageHref(stateVisualImageHref || resolveNodeImage(symbolNode, imageAssets), imageExportPathById);
        const foregroundHref = exportSvgImageHref(resolveNodeForegroundImage(symbolNode, imageAssets), imageExportPathById);
        const backgroundImageFit = stateVisualImageHref
          ? stateVisual?.imageFit ?? stateVisual?.backgroundImageFit ?? symbolNode.params.backgroundImageFit
          : symbolNode.params.backgroundImageFit;
        const voltageDescriptor = nodeExportVoltageDescriptor(symbolNode);
        // foregroundColor 抹空是「取色来源 = 电压色」的隐形前提：节点身份色禁用后，
        // getDeviceStrokeColor 结果与电压类色一致，nodeRef 走槽/currentColor 而非字面色。勿顺手清理（spec §6）。
        const voltageColoredNode = colorDisplayMode === "voltage" && voltageDescriptor
          ? { ...symbolNode, params: { ...symbolNode.params, foregroundColor: "" } }
          : symbolNode;
        // 导出态：正文电压色改 class/槽驱动。多端子器件节点级链 --t1、端子级按顺序链 --tN（槽在 <use> 上声明）
        // I-1 身份色例外：氢/热耦合器件（电解槽/燃料电池/电热器）在电压模式下的身份色来自终端类型色
        // （h2 紫 / heat 红），不是电压色。getDeviceStrokeColor 的实际结果与该器件电压类对应色不一致时，
        // 机身保持字面身份色（nodeRef 指向身份色）；电端子引线仍按 class 驱动、非电端子（h2/heat）保留字面终端色。
        // 槽只对变压器族有用：非变压器即便多端子也是内部单色，一律不消耗 var(--tN)。
        // 构造一次 slotTerminals，nodeRef 的多端子判断与 terminalRef 的子序列序号共用同一份电端子表。
        const slotTerminals = transformerTerminalSlots(symbolNode);
        // energy 默认路径无需取色：身份/电压类色仅在电压模式且有电压描述符时才计算，避免白算
        const deviceIdentityColor = colorDisplayMode === "voltage" && voltageDescriptor ? getDeviceStrokeColor(voltageColoredNode, colorDisplayMode, colorPalette, themeMode) : "";
        const deviceVoltageClassColor = colorDisplayMode === "voltage" && voltageDescriptor ? voltageLevelColor(voltageDescriptor.voltage, voltageDescriptor.type, colorPalette, themeMode) : "";
        const glyphVoltagePaint = colorDisplayMode === "voltage" && voltageDescriptor
          ? {
              nodeRef: deviceIdentityColor.toLowerCase() === deviceVoltageClassColor.toLowerCase()
                // 变压器族多端子才链 --t1；其余器件（含开关等双端子器件）内部单色，走 currentColor 继承
                ? (slotTerminals.length > 1
                    ? "var(--t1)"
                    : undefined)
                : deviceIdentityColor,
              // 槽按「电端子序」声明（与 nodeVoltageSlotDeclarations 同基数）：terminalRef 返回电端子子序列序号，
              // 混合端子器件（电端之间夹非电端）不会指向未声明的槽；单电端子器件无槽，返回 undefined 走回落。
              // 仅变压器族提供端子槽：其余器件内部不消费 var(--tN)
              terminalRef: slotTerminals.length > 1
                ? (terminalId: string) => {
                    const index = transformerTerminalSlotIndex(slotTerminals, terminalId);
                    return index >= 0 ? `var(--t${index + 1})` : undefined;
                  }
                : undefined
            }
          : null;
        // 图元本体导出（terminalSlotPaint）：无实例电压，改走「带字面色兜底」的端子槽。
        // 既有电压路径优先，保证电压模式产物逐字节不变。
        const glyphTerminalPaint = glyphVoltagePaint ?? (terminalSlotPaint
          ? buildTemplateTerminalSlotPaint(
              voltageColoredNode,
              colorDisplayMode,
              colorPalette,
              () => stateVisual?.strokeColor
                || stateVisual?.color?.trim()
                || getDeviceStrokeColor(voltageColoredNode, colorDisplayMode, colorPalette, themeMode),
              themeMode
            )
          : null);
        const symbolKind = String(symbolNode.kind ?? "");
        // 母线是实心色带，fill 随 stroke；box-breaker 闭合时以 stroke 表导通——两者都不透明化。
        const preserveGlyphFill = symbolKind.includes("box-breaker") || symbolKind.includes("bus");
        const glyphMarkup = forceExplicitTransparentFill(renderSvgElementMarkup(DeviceGlyph({ node: voltageColoredNode, mode: "geometry", colorDisplayMode, colorPalette: glyphColorPalette, themeMode, stateVisual, voltagePaint: glyphTerminalPaint })), preserveGlyphFill);
        const glyphTextMarkup = renderSvgElementMarkup(DeviceGlyph({ node: voltageColoredNode, mode: "text", colorDisplayMode, colorPalette: glyphColorPalette, themeMode, stateVisual, voltagePaint: glyphTerminalPaint }));
        // terminalGeometryVisible=false：端子几何由调用方注入，正文不得重复输出（引线按端子类型着色）
        const connectorMarkup = terminalGeometryVisible
          ? buildSvgDeviceConnectorMarkup(voltageColoredNode, colorDisplayMode, colorPalette, glyphTerminalPaint, themeMode, {
              imageHref,
              terminalStrokeWidth: (terminal) => exportTerminalConnectorStrokeWidth(symbolNode, terminal)
            })
          : "";
        const imageMarkup = imageHref
          ? svgImageContentMarkup(imageHref, {
              x: -symbolNode.size.width / 2,
              y: -symbolNode.size.height / 2,
              width: symbolNode.size.width,
              height: symbolNode.size.height,
              imageFit: backgroundImageFit,
              patternId: exportSvgSafeId(`node_background_image_pattern_${patternScopeId}`, "node_background_image_pattern"),
              className: "node-background-image"
            })
          : "";
        const foregroundMarkup = foregroundHref
          ? svgImageContentMarkup(foregroundHref, {
              x: -symbolNode.size.width / 2,
              y: -symbolNode.size.height / 2,
              width: symbolNode.size.width,
              height: symbolNode.size.height,
              imageFit: symbolNode.params.foregroundImageFit,
              patternId: exportSvgSafeId(`node_foreground_image_pattern_${patternScopeId}`, "node_foreground_image_pattern"),
              className: "node-foreground-image"
            })
          : "";
        const imageCoverMarkup =
          imageHref && allowNodeImage && (symbolNode.terminals.length === 0 || !terminalGeometryVisible) && !isStaticNode(symbolNode)
            ? `<rect x="${-symbolNode.size.width / 2}" y="${-symbolNode.size.height / 2}" width="${symbolNode.size.width}" height="${symbolNode.size.height}" rx="8" fill="#ffffff" stroke="none"/>`
            : "";
        // terminal 锚点（symbol 内）：每电端子在引线落点输出一个隐藏圆点，与图元定义同处 symbol，
        // 下游复用 symbol 时经 terminal-id 直接定位连接点。与引线同帧（geometryTransform 内）。
        // node-number 参与去重签名（见 buildSymbolTerminalAnchorMarkup），不同端子号的设备
        // 不会复用同一 symbol，锚点各归其主（防 v1 串号回归）。
        const terminalAnchorMarkup = terminalGeometryVisible ? buildSymbolTerminalAnchorMarkup(symbolNode) : "";
        return `<title>${escapeXml(template?.label ?? exportNodeType(symbolNode))}</title>
  <g transform="${geometryTransform}">
  ${glyphMarkup}
  ${glyphTextMarkup}
  ${connectorMarkup}
  ${isStaticNode(symbolNode) ? imageMarkup : ""}
  ${imageCoverMarkup}
  ${allowNodeImage && !isStaticNode(symbolNode) ? imageMarkup : ""}
  ${allowNodeImage ? foregroundMarkup : ""}
  ${terminalAnchorMarkup}
  </g>`;
      };
      const symbolIdByStateKey = new Map<string, string>();
      for (const stateInput of stateSymbolInputs) {
        const symbolBaseId = exportSvgSafeId(`symbol_${exportNodeType(node)}_${node.kind}_${stateInput.stateKey}`, "device_symbol");
        const symbolScaleX = getNodeScaleX(stateInput.node);
        const symbolScaleY = getNodeScaleY(stateInput.node);
        // viewBox 随倍率放大：正文已挂在 <g transform=scale(sx sy)> 里，框若还是 1 倍尺寸，
        // 放大后的图元（含端子/锚点）只能靠 overflow 出水，任何按视口裁剪的下游都会把它切掉。
        const viewBoxWidth = node.size.width * symbolScaleX;
        const viewBoxHeight = node.size.height * symbolScaleY;
        const viewBox = `${formatSvgNumber(-viewBoxWidth / 2)} ${formatSvgNumber(-viewBoxHeight / 2)} ${formatSvgNumber(viewBoxWidth)} ${formatSvgNumber(viewBoxHeight)}`;
        const visualInputToken = cacheableStandardSymbolVisualToken(stateInput.node, stateInput.visual);
        const visualInputKey = visualInputToken ? `${symbolBaseId}\n${viewBox}\n${visualInputToken}` : "";
        let symbolId = visualInputKey ? symbolIdByVisualInput.get(visualInputKey) : undefined;
        if (!symbolId) {
          const signatureBody = renderNodeSymbolBody(stateInput.node, stateInput.visual, symbolBaseId);
          const signature = `${symbolBaseId}\n${viewBox}\n${signatureBody}`;
          symbolId = symbolIdBySignature.get(signature);
          if (!symbolId) {
            symbolId = exportSvgUniqueId(symbolBaseId, usedSvgIds, "device_symbol");
            const symbolBody = symbolId === symbolBaseId ? signatureBody : renderNodeSymbolBody(stateInput.node, stateInput.visual, symbolId);
            nodeSymbolMarkup.push(`<symbol id="${escapeXml(symbolId)}" viewBox="${viewBox}" overflow="visible">
  ${symbolBody}
</symbol>`);
            symbolIdBySignature.set(signature, symbolId);
          }
          if (visualInputKey) {
            symbolIdByVisualInput.set(visualInputKey, symbolId);
          }
        }
        symbolIdByStateKey.set(stateInput.stateKey, symbolId);
      }
      const activeStateKey = activeStateVisual ? `state_${activeStateVisual.value || "default"}` : "default";
      const symbolId = symbolIdByStateKey.get(activeStateKey) ?? symbolIdByStateKey.values().next().value ?? "";
      const useId = exportDeviceIdByNodeId.get(node.id) ?? exportSvgUniqueId(node.id, usedSvgIds, "device");
      const nodeVoltageClass = nodeVoltageClasses(node);
      const nodeSlotStyle = nodeVoltageSlotDeclarations(node);
      const nodeClassName = [exportButtonClass, nodeVoltageClass].filter(Boolean).join(" ");
      const nodeClassAttribute = nodeClassName ? ` class="${escapeXml(nodeClassName)}"` : "";
      if (labelMarkup) {
        const labelWrapperId = exportSvgUniqueId(`label_${exportDeviceId}`, usedSvgIds, "node_label");
        textLayerMarkup.push(buildSvgNodeLabelTextElementsMarkup(node, labelWrapperId, {
          attributes: `layer-id="${escapeXml(layerId)}"${labelMetadataAttributes ? ` ${labelMetadataAttributes}` : ""}`,
          visible: nodeLabelShouldRender(node, deviceLabelsVisible) && layerVisible(layerId),
          themeMode,
          customBackground: canvasSize.customBackground
        }));
      }
      const useScaleX = getNodeScaleX(node);
      const useScaleY = getNodeScaleY(node);
      // 视口与 viewBox 同口径（= 基准尺寸 × 倍率），并以节点位置为中心摆：图元在画布上就是绕中心放大的，
      // 这里若不放大视口，放大后的图元会被 1 倍视口裁掉。
      const useWidth = node.size.width * useScaleX;
      const useHeight = node.size.height * useScaleY;
      const useX = formatSvgNumber(node.position.x - useWidth / 2);
      const useY = formatSvgNumber(node.position.y - useHeight / 2);
      nodeLayerMarkup.get(typeLayerId)?.push(`<g transform="translate(${useX},${useY})"><use id="${escapeXml(useId)}"${nodeClassAttribute} layer-id="${escapeXml(layerId)}"${deviceMetadataAttributes ? ` ${deviceMetadataAttributes}` : ""}${topologyNodeAttributes}${voltageAttributes} href="#${escapeXml(symbolId)}" xlink:href="#${escapeXml(symbolId)}" width="${formatSvgNumber(useWidth)}" height="${formatSvgNumber(useHeight)}"${exportButtonAttributes}${svgDisplayAttribute(layerVisible(layerId), nodeSlotStyle)}/></g>`);
  });
  const measurementConfig = canvasSize.measurementConfig ?? DEFAULT_MEASUREMENT_CONFIG;
  const measurements = canvasSize.measurements ?? EMPTY_PROJECT_MEASUREMENTS;
  const measurementNodeById = new Map(exportNodes.map((node) => [node.id, node]));
  const associatedDeviceIdentityByNodeTerminal = new Map<string, ReturnType<typeof containerAssociatedDeviceIdentityForTerminal>>();
  const associatedDeviceIdentity = (node: ModelNode, terminalId?: string) => {
    const key = `${node.id}:${String(terminalId ?? "")}`;
    if (!associatedDeviceIdentityByNodeTerminal.has(key)) {
      associatedDeviceIdentityByNodeTerminal.set(
        key,
        containerAssociatedDeviceIdentityForTerminal(node, resolveSvgNodeTemplate(node), terminalId)
      );
    }
    return associatedDeviceIdentityByNodeTerminal.get(key);
  };
  const measurementMarkup = measurements.groups
    .map((group) => {
      const node = measurementNodeById.get(group.nodeId);
      if (!node || isStaticNode(node)) {
        return "";
      }
      const layerId = nodeLayerId(node);
      const ownerDeviceId = exportDeviceIdByNodeId.get(node.id) ?? node.id;
      const associatedDevice = associatedDeviceIdentity(node, group.terminalId);
      const groupMarkup = buildExportMeasurementGroupMarkup(node, group, measurementConfig, usedSvgIds, {
        deviceId: associatedDevice?.deviceId ?? ownerDeviceId,
        ownerDeviceId,
        layerId,
        visible: deviceMeasurementsVisible && layerVisible(layerId),
        themeMode,
        customBackground: canvasSize.customBackground
      });
      if (!groupMarkup) {
        return "";
      }
      return groupMarkup;
    })
    .filter(Boolean)
    .join("\n");
  const measurementAssociatedDevices = Array.from(associatedDeviceIdentityByNodeTerminal.values())
    .filter((identity): identity is NonNullable<typeof identity> => Boolean(identity))
    .filter((identity, index, identities) => identities.findIndex((candidate) => candidate.deviceId === identity.deviceId) === index);
  const associatedDeviceMetadataMarkup = Array.from(
    new Set(measurementAssociatedDevices.map((identity) => identity.deviceModel))
  )
    .sort((left, right) => left.localeCompare(right))
    .map((deviceModel) => `<g device-type="${escapeXml(deviceModel)}">
${measurementAssociatedDevices
      .filter((identity) => identity.deviceModel === deviceModel)
      .sort((left, right) => left.index.localeCompare(right.index))
      .map((identity) => `<g dev-id="${escapeXml(identity.deviceId)}" name="${escapeXml(identity.name)}" idx="${escapeXml(identity.index)}"/>`)
      .join("\n")}
</g>`)
    .join("\n");
  const backgroundMarkup = `<rect width="100%" height="100%" fill="${escapedBackgroundColor}"/>
${backgroundImage ? svgImageContentMarkup(backgroundImage, {
    x: 0,
    y: 0,
    width: canvasWidth,
    height: canvasHeight,
    imageFit: canvasSize.backgroundImageFit,
    patternId: exportSvgUniqueId("canvas_background_image_pattern", usedSvgIds, "canvas_background_image_pattern"),
    className: "export-canvas-background-image"
  }) : ""}`;
  const backgroundPageMarkup = buildBackgroundPageExportMarkup();
  const exportDeviceLayerGroup = ([layerKey, layerId]: [string, string]) => `<g id="${escapeXml(layerId)}" device-type="${escapeXml(layerKey)}">
${(nodeLayerMarkup.get(layerId) ?? []).join("\n")}
</g>`;
  const deviceLayerEntries = Array.from(nodeTypeLayerIds.entries());
  // 尾随换行写进变量:无容器时输出必须逐字节等于旧基线(golden 哈希守卫)
  const containerLayerEntries = deviceLayerEntries.filter(([layerKey]) => containerLayerKeys.has(layerKey));
  const containerLayerMarkup = containerLayerEntries.length > 0
    ? `${containerLayerEntries.map(exportDeviceLayerGroup).join("\n")}\n`
    : "";
  const deviceLayerMarkup = deviceLayerEntries
    .filter(([layerKey]) => !containerLayerKeys.has(layerKey))
    .map(exportDeviceLayerGroup)
    .join("\n");
  // 自适应线路（ac-routable-line 等）：本体是 2 端子**节点**而不是 edge，方向判定与箭头层
  // 原本只吃 edges ⇒ 本体永远没箭头。这里把每条线路合成一条虚拟边（id = 线路节点 id，
  // 两端 = 线路端点 ref 指向的设备）喂给 BFS，并把线路本体 path（与 DeviceGlyph 渲染同源：
  // pointsToOrthogonalPath(routableLineDeviceCanvasPoints(node))，局部点经 rotate(0) scale(1)
  // 变换等价于全局点）拼进箭头层输入。端点 ref 缺失时按线路首末点 + referenceNodes 推断
  // （inferMissingRoutableLineDeviceEndpointRefs，返回新 node，不改原对象）。
  const electricFlowLineEntries: ElectricFlowLinePath[] = [];
  if (canvasSize.electricFlowVisible === true) {
    for (const lineNode of exportNodes) {
      if (!isRoutableLineDeviceKind(lineNode.kind)) {
        continue;
      }
      const refs = routableLineDeviceEndpointRefs(inferMissingRoutableLineDeviceEndpointRefs(lineNode, exportNodes));
      if (!refs.source?.nodeId || !refs.target?.nodeId || refs.source.nodeId === refs.target.nodeId) {
        continue;
      }
      const path = pointsToOrthogonalPath(routableLineDeviceCanvasPoints(lineNode));
      if (!path) {
        continue;
      }
      electricFlowLineEntries.push({
        edgeId: lineNode.id,
        path,
        sourceId: refs.source.nodeId,
        targetId: refs.target.nodeId,
        sourceTerminalId: refs.source.terminalId,
        targetTerminalId: refs.target.terminalId
      });
    }
  }
  // 电流流水线（开关关闭 / 无可渲染内容时为 ""，插值处不产生任何多余字节）。
  // 两层：edge 箭头在设备层之下（主层，Flow_Layer）；线路节点本体的箭头压在设备层
  // 之上（Flow_Line_Layer）—— 本体是节点、画在主层之上，箭头放主层会被本体盖住。
  const electricFlowDirections = canvasSize.electricFlowVisible === true
    ? computeElectricFlowDirections(
        // 节点取 exportNodes：它是上方路由实际吃进去的那一份，方向判定与线路位置同源。
        // calculateElectricalTopology 的结果只用于取端子号，**不回写**（回写会把拓扑推导的
        // 派生字段渗进导出模型，污染既有输出），此处也不使用。
        exportNodes,
        edges,
        // 箭头形状/大小/密度与样式四项同源：都来自存档设置（缺省回落内置默认）。
        electricFlowLineEntries
      )
    : null;
  const electricFlowLayer = electricFlowDirections
    ? buildElectricFlowLayerMarkup(
        // 线路条目**不**并入主层：它们的箭头在上方独立层输出，并入会被设备本体盖住
        // （白画一遍），还会让 Flow_Layer 里出现永远不可见的重复箭头。
        routedEdges,
        electricFlowDirections,
        canvasSize.electricFlowSettings,
        // 语义 id：外部联动脚本按 Flow_Layer 定位流水线层、按边 g 的 data-edge-id
        // 挂 revert 类反转流向。
        electricFlowLayerId
      )
    : "";
  // 线路条目单列一层（无 id 需求 —— 定位锚点在主层，线路箭头随 data-edge-id 寻址）：
  // 只在真有线路条目时输出，确保开关开/关与「有/无线路」各状态输出逐字节可预期。
  const electricFlowLineLayer = electricFlowDirections && electricFlowLineEntries.length
    ? buildElectricFlowLayerMarkup(electricFlowLineEntries, electricFlowDirections, canvasSize.electricFlowSettings)
    : "";
  // 样式串只在真有图层时才输出：单独一段 <style> 而没有箭头是无意义的体积，
  // 也会让「开关打开但模型无电源」的空模型导出多出一段死代码。
  // 两块都自带尾随换行，插值处便能在关闭时与旧输出逐字节相同。
  const electricFlowStyleBlock = electricFlowLayer || electricFlowLineLayer
    ? `${buildElectricFlowStyleMarkup(canvasSize.electricFlowSettings)}\n`
    : "";
  // 线路箭头覆盖层：设备层**之后**、Text_Layer 之前（文字标识最靠后不变）。
  const electricFlowLayerBlock = electricFlowLayer ? `${electricFlowLayer}\n` : "";
  const electricFlowLineLayerBlock = electricFlowLineLayer ? `${electricFlowLineLayer}\n` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" preserveAspectRatio="xMidYMid meet" height="100%" width="100%" viewBox="0,0,${canvasWidth},${canvasHeight}" active-layer-id="${escapeXml(activeExportLayerId)}">
<defs id="${escapeXml(defsId)}">
${voltageColorStyleMarkup}
${nodeSymbolMarkup.join("\n")}
</defs>
<g id="${rootId}">
<g class="export-layer-definitions" style="display:none">
${exportLayerDefinitionsMarkup}
</g>
<g class="export-associated-device-definitions" style="display:none">
${associatedDeviceMetadataMarkup}
</g>
${electricFlowStyleBlock}<g id="${escapeXml(backgroundLayerId)}">
${backgroundMarkup}
${backgroundPageMarkup}
</g>
${containerLayerMarkup}<g id="${escapeXml(segmentLayerId)}">
${edgeMarkup}
</g>
${electricFlowLayerBlock}${deviceLayerMarkup}
${electricFlowLineLayerBlock}<g id="${escapeXml(textLayerId)}">
${textLayerMarkup.join("\n")}
</g>
<g id="${escapeXml(measurementLayerId)}">
${measurementMarkup}
</g>
<g id="${escapeXml(otherLayerId)}">
</g>
</g>
${exportSvgLayerScriptMarkup(includeLayerScript)}
</svg>`;
}
