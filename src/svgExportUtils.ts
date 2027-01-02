import type { ModelNode, Point } from "./model";
import { getTerminalPoint, inferESection, isStaticNode } from "./model.ts";
import type { MeasurementGroup, MeasurementItemBinding, PlatformMeasurementConfig } from "./measurements";
import {
  DEFAULT_MEASUREMENT_GROUP_BACKGROUND_COLOR,
  DEFAULT_MEASUREMENT_GROUP_BORDER_COLOR,
  DEFAULT_MEASUREMENT_GROUP_BORDER_STYLE,
  measurementFontScaleForNode,
  measurementOffsetScaleForNode,
  measurementRowLineHeight,
  resolveMeasurementItemBindingMetadata,
  resolveMeasurementItemDisplay,
  formatMeasurementDisplayValue,
  MEASUREMENT_FONT_FAMILY,
  MEASUREMENT_LABEL_VISUAL_WIDTH,
  MEASUREMENT_VALUE_TOTAL_WIDTH,
  MEASUREMENT_CHAR_WIDTH_RATIO,
  MEASUREMENT_VALUE_UNIT_GAP_FACTOR,
  MEASUREMENT_INTER_COLUMN_GAP,
  measurementVisualWidth,
  measurementPadTextToVisualWidth,
  measurementFormatValueText
} from "./measurements.ts";
import { escapeXml, formatSvgNumber, svgStrokeDashArray } from "./svgUtils.ts";
import { nodeLabelText, nodeLabelExplicitColor, nodeLabelFontSize, nodeLabelShouldRender, nodeLabelTextAnchor, nodeLabelTransform, nodeLabelVertical, nodeLabelVerticalSegments, nodeLabelVerticalTokenY, nodeLabelCanvasCenter } from "./nodeLabelUtils.ts";
import { clampNumber } from "./canvasViewport.ts";
import { themedMeasurementTextColor } from "./themedColors.ts";
import { customCanvasThemeColorsFor, type CanvasThemeMode } from "./canvasTheme.ts";

function customThemeIsDark(customBackground?: string) {
  return customCanvasThemeColorsFor(customBackground).primary === "#f8fafc";
}

function svgNodeLabelBaseAttributes(node: ModelNode, themeMode: CanvasThemeMode = "light", customBackground?: string) {
  const dark = themeMode === "dark" || (themeMode === "custom" && customThemeIsDark(customBackground));
  const fill = dark
    ? (nodeLabelExplicitColor(node) || "#e2e8f0")
    : (node.params._labelColor || "#334155");
  const haloStroke = dark ? "rgba(0,0,0,0.85)" : "rgba(255,255,255,0.85)";
  return `dominant-baseline="middle" fill="${escapeXml(fill)}" font-family="${escapeXml(node.params._labelFontFamily || "Arial")}" font-size="${formatSvgNumber(nodeLabelFontSize(node))}" font-weight="${escapeXml(node.params._labelFontWeight || "500")}" font-style="${escapeXml(node.params._labelFontStyle || "normal")}" text-decoration="${escapeXml(node.params._labelTextDecoration || "none")}" paint-order="stroke" stroke="${haloStroke}" stroke-width="3" stroke-linejoin="round"`;
}

function buildSvgNodeLabelTextMarkup(node: ModelNode, themeMode: CanvasThemeMode = "light", customBackground?: string) {
  const text = nodeLabelText(node);
  if (!text) {
    return "";
  }
  const baseAttributes = svgNodeLabelBaseAttributes(node, themeMode, customBackground);
  if (nodeLabelVertical(node)) {
    return nodeLabelVerticalSegments(text)
      .map(
        (segment, index) =>
          `<text class="node-label-vertical-token ${segment.numeric ? "numeric" : ""}" x="0" y="${formatSvgNumber(nodeLabelVerticalTokenY(index, nodeLabelVerticalSegments(text).length, node))}" text-anchor="middle" ${baseAttributes} style="writing-mode: horizontal-tb; text-orientation: mixed; letter-spacing: 0;">${escapeXml(segment.text)}</text>`
      )
      .join("");
  }
  return `<text x="0" y="0" text-anchor="${escapeXml(nodeLabelTextAnchor(node))}" ${baseAttributes} style="writing-mode: horizontal-tb;">${escapeXml(text)}</text>`;
}

export function buildSvgNodeLabelMarkup(node: ModelNode, themeMode: CanvasThemeMode = "light", customBackground?: string) {
  const text = nodeLabelText(node);
  if (!nodeLabelShouldRender(node, true) || !text) {
    return "";
  }
  return `<g class="export-node-label ${nodeLabelVertical(node) ? "vertical" : "horizontal"}" transform="${nodeLabelTransform(node)}">${buildSvgNodeLabelTextMarkup(node, themeMode, customBackground)}</g>`;
}

export function buildSvgNodeLabelTextElementsMarkup(
  node: ModelNode,
  id: string,
  options: { attributes?: string; visible?: boolean; themeMode?: CanvasThemeMode; customBackground?: string } = {}
) {
  const text = nodeLabelText(node);
  if (!nodeLabelShouldRender(node, true) || !text) {
    return "";
  }
  const center = nodeLabelCanvasCenter(node);
  const commonAttributes = `${options.attributes ? `${options.attributes} ` : ""}${svgNodeLabelBaseAttributes(node, options.themeMode ?? "light", options.customBackground)}`;
  const stylePrefix = options.visible === false ? "display:none; " : "";
  if (nodeLabelVertical(node)) {
    const segments = nodeLabelVerticalSegments(text);
    return segments
      .map((segment, index) => {
        const tokenId = segments.length === 1 ? id : `${id}_${index + 1}`;
        const tokenY = center.y + nodeLabelVerticalTokenY(index, segments.length, node);
        return `<text id="${escapeXml(tokenId)}" ${commonAttributes} x="${formatSvgNumber(center.x)}" y="${formatSvgNumber(tokenY)}" text-anchor="middle" style="${stylePrefix}writing-mode: horizontal-tb; text-orientation: mixed; letter-spacing: 0;">${escapeXml(segment.text)}</text>`;
      })
      .join("\n");
  }
  return `<text id="${escapeXml(id)}" ${commonAttributes} x="${formatSvgNumber(center.x)}" y="${formatSvgNumber(center.y)}" text-anchor="${escapeXml(nodeLabelTextAnchor(node))}" style="${stylePrefix}writing-mode: horizontal-tb;">${escapeXml(text)}</text>`;
}

export function svgDisplayAttribute(visible: boolean, extraDeclarations = "") {
  // 追加声明必须合并进同一个 style：<use> 上可能已带 display:none，另开一个 style= 会顶掉隐藏属性
  const declarations = [visible ? "" : "display:none", extraDeclarations].filter(Boolean).join(";");
  return declarations ? ` style="${declarations}"` : "";
}

export function exportSvgSafeId(value: string, fallback: string) {
  const normalized = value.trim().replace(/[^A-Za-z0-9_.:-]+/g, "_").replace(/^[^A-Za-z_]+/, "");
  return normalized || fallback;
}

export function exportSvgLayerId(value: string, fallback: string) {
  return `${exportSvgSafeId(value, fallback)}_Layer`;
}

export function exportSvgUniqueId(rawId: string, usedIds: Set<string>, fallback: string) {
  const baseId = exportSvgSafeId(rawId, fallback);
  let candidate = baseId;
  let index = 2;
  while (usedIds.has(candidate)) {
    candidate = `${baseId}_${index}`;
    index += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

/**
 * 解析图元 params.idx，取不到「可安全用于重编号」的正整数时返回 0。
 *
 * `Number.parseInt` 对超出 2^53-1 的十进制串会静默舍入成相邻的 double，
 * 而重编号是 `while (usedIndexes.has(exportIndex)) exportIndex += 1`：
 * 一旦 `exportIndex + 1 === exportIndex`，这个循环永远退不出来，导出时标签页直接卡死。
 * （idx 来自可导入的项目 JSON，是外部输入。）
 * 故此处必须用 `Number.isSafeInteger` 判定 —— 光有 `/^[1-9]\d*$/` 挡不住超长数字串。
 */
function exportSvgRequestedIndex(value: unknown) {
  const text = String(value ?? "").trim();
  if (!/^[1-9]\d*$/.test(text)) {
    return 0;
  }
  const parsed = Number.parseInt(text, 10);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

// 碰撞重编号到 MAX_SAFE_INTEGER 后回到 1，避免 `index += 1` 在边界处原地不动。
// 单个 MAX_SAFE_INTEGER 仍保留原编号；只有继续寻找空位时才回绕。
function nextExportIndex(index: number) {
  return index >= Number.MAX_SAFE_INTEGER ? 1 : index + 1;
}

export function buildExportDeviceIdMap(nodes: readonly ModelNode[], usedIds: Set<string>) {
  const usedIndexesByType = new Map<string, Set<number>>();
  const staticNodesByType = new Map<string, ModelNode[]>();
  const result = new Map<string, string>();
  for (const node of nodes) {
    if (isStaticNode(node)) {
      const typeId = exportSvgSafeId(String(node.kind), "static");
      const typeNodes = staticNodesByType.get(typeId) ?? [];
      typeNodes.push(node);
      staticNodesByType.set(typeId, typeNodes);
      continue;
    }
    const typeId = exportSvgSafeId(inferESection(node.kind, node.params) || String(node.kind), "device");
    const usedIndexes = usedIndexesByType.get(typeId) ?? new Set<number>();
    usedIndexesByType.set(typeId, usedIndexes);
    const requestedIndex = exportSvgRequestedIndex(node.params.idx);
    if (requestedIndex <= 0) {
      result.set(node.id, exportSvgUniqueId(node.id, usedIds, "device"));
      continue;
    }
    let exportIndex = requestedIndex;
    while (usedIndexes.has(exportIndex)) {
      exportIndex = nextExportIndex(exportIndex);
    }
    usedIndexes.add(exportIndex);
    result.set(node.id, exportSvgUniqueId(`${typeId}-${exportIndex}`, usedIds, "device"));
  }

  for (const [typeId, typeNodes] of Array.from(staticNodesByType.entries()).sort(([left], [right]) => left.localeCompare(right))) {
    const usedIndexes = new Set<number>();
    const indexedNodes: Array<{ node: ModelNode; requestedIndex: number }> = [];
    const unindexedNodes: ModelNode[] = [];
    for (const node of typeNodes) {
      const requestedIndex = exportSvgRequestedIndex(node.params.idx);
      if (requestedIndex > 0) {
        indexedNodes.push({ node, requestedIndex });
      } else {
        unindexedNodes.push(node);
      }
    }
    indexedNodes.sort((left, right) => left.requestedIndex - right.requestedIndex || left.node.id.localeCompare(right.node.id));
    for (const { node, requestedIndex } of indexedNodes) {
      let exportIndex = requestedIndex;
      while (usedIndexes.has(exportIndex)) {
        exportIndex = nextExportIndex(exportIndex);
      }
      usedIndexes.add(exportIndex);
      result.set(node.id, exportSvgUniqueId(`${typeId}-${exportIndex}`, usedIds, "static"));
    }
    unindexedNodes.sort((left, right) => left.id.localeCompare(right.id));
    let exportIndex = 1;
    for (const node of unindexedNodes) {
      while (usedIndexes.has(exportIndex)) {
        exportIndex = nextExportIndex(exportIndex);
      }
      usedIndexes.add(exportIndex);
      result.set(node.id, exportSvgUniqueId(`${typeId}-${exportIndex}`, usedIds, "static"));
      exportIndex += 1;
    }
  }
  return result;
}

export function exportSvgLayerScriptMarkup(includeScript: boolean) {
  if (!includeScript) {
    return "";
  }
  return `<style><![CDATA[
.export-static-button { cursor: pointer; }
.export-static-button.export-active-layer-button { filter: drop-shadow(0 0 5px rgba(37, 99, 235, 0.42)); }
]]></style>
<script><![CDATA[
(function () {
  const root = document.currentScript && document.currentScript.ownerSVGElement;
  if (!root) {
    return;
  }
  const layerState = Object.create(null);
  const layerDefs = root.querySelectorAll(".export-layer-definitions > [layer-id]");
  layerDefs.forEach((layer) => {
    const id = layer.getAttribute("layer-id");
    if (id) {
      layerState[id] = layer.getAttribute("visible") !== "0";
    }
  });
  const deviceLayerById = Object.create(null);
  root.querySelectorAll("use[id][layer-id]").forEach((device) => {
    const id = device.getAttribute("id");
    if (id) {
      deviceLayerById[id] = device.getAttribute("layer-id") || "";
    }
  });
  function exportSvgLayerVisible(layerId) {
    return !layerId || layerState[layerId] !== false;
  }
  const intrinsicHiddenNodes = new WeakSet();
  root.querySelectorAll("[layer-id]").forEach((node) => {
    const layerId = node.getAttribute("layer-id") || "";
    if (exportSvgLayerVisible(layerId) && node.style.display === "none") {
      intrinsicHiddenNodes.add(node);
    }
  });
  function exportSvgApplyLayerVisibility() {
    root.querySelectorAll("[layer-id]").forEach((node) => {
      const layerId = node.getAttribute("layer-id") || "";
      node.style.display = !intrinsicHiddenNodes.has(node) && exportSvgLayerVisible(layerId) ? "" : "none";
    });
    root.querySelectorAll("[source-dev-id][target-dev-id]").forEach((edge) => {
      const sourceLayerId = deviceLayerById[edge.getAttribute("source-dev-id") || ""] || "";
      const targetLayerId = deviceLayerById[edge.getAttribute("target-dev-id") || ""] || "";
      edge.style.display = exportSvgLayerVisible(sourceLayerId) && exportSvgLayerVisible(targetLayerId) ? "" : "none";
    });
    const activeLayerId = root.getAttribute("active-layer-id") || "";
    root.querySelectorAll("[action='layer']").forEach((button) => {
      const targetLayerIds = exportSvgButtonTargetLayerIds(button);
      button.classList.toggle("export-active-layer-button", targetLayerIds.includes(activeLayerId));
    });
  }
  function exportSvgButtonTargetLayerIds(button) {
    const encodedLayerIds = button.getAttribute("target-layer-ids") || button.getAttribute("target-layer-id") || "";
    return encodedLayerIds.split(",").map((id) => id.trim()).filter(Boolean);
  }
  function exportSvgActivateLayers(layerIds) {
    const validLayerIds = layerIds.filter((layerId) => layerId && layerId in layerState);
    if (validLayerIds.length === 0) {
      return;
    }
    const targetLayerIdSet = new Set(validLayerIds);
    Object.keys(layerState).forEach((layerId) => {
      layerState[layerId] = targetLayerIdSet.has(layerId);
    });
    root.setAttribute("active-layer-id", validLayerIds[0]);
    exportSvgApplyLayerVisibility();
  }
  function exportSvgActivateLayer(layerId) {
    exportSvgActivateLayers([layerId]);
  }
  root.exportSvgApplyLayerVisibility = exportSvgApplyLayerVisibility;
  root.exportSvgActivateLayer = exportSvgActivateLayer;
  root.exportSvgActivateLayers = exportSvgActivateLayers;
  root.querySelectorAll("[action='layer']").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const targetLayerIds = exportSvgButtonTargetLayerIds(button);
      exportSvgActivateLayers(targetLayerIds);
    });
  });
  exportSvgApplyLayerVisibility();
})();
]]></script>`;
}

export function exportDeviceMetadataAttributes(node: ModelNode, deviceId = node.id) {
  if (isStaticNode(node)) {
    return "";
  }
  return [
    `idx="${escapeXml(node.params.idx ?? "")}"`,
    `name="${escapeXml(node.name)}"`,
    `dev-id="${escapeXml(deviceId)}"`,
    `dev-kind="${escapeXml(node.kind)}"`
  ].join(" ");
}

function exportMeasurementScopedId(value: string, nodeId: string, deviceId: string) {
  const rawValue = String(value ?? "").trim();
  const internalNodeId = String(nodeId ?? "").trim();
  const stableDeviceId = String(deviceId ?? "").trim();
  if (!rawValue || !internalNodeId || !stableDeviceId || internalNodeId === stableDeviceId) {
    return rawValue;
  }
  return rawValue.replace(internalNodeId, stableDeviceId);
}

function exportMeasurementSourcePoint(value: string, nodeId: string, deviceId: string) {
  const rawValue = String(value ?? "").trim();
  const internalNodeId = String(nodeId ?? "").trim();
  const stableDeviceId = String(deviceId ?? "").trim();
  if (!rawValue) {
    return rawValue;
  }
  for (const prefix of [internalNodeId, stableDeviceId]) {
    if (prefix && rawValue.startsWith(`${prefix}.`)) {
      return rawValue.slice(prefix.length + 1);
    }
  }
  return rawValue;
}

function exportMeasurementValueElementId(itemId: string, deviceId: string) {
  const rawItemId = String(itemId ?? "").trim();
  const stableDeviceId = String(deviceId ?? "").trim();
  const itemKey = rawItemId.startsWith("measurement-")
    ? rawItemId.slice("measurement-".length)
    : [stableDeviceId, rawItemId].filter(Boolean).join("-");
  return `mv-${itemKey || stableDeviceId || "measurement"}`;
}

export function exportMeasurementGroupMetadataAttributes(
  node: ModelNode,
  group: MeasurementGroup,
  deviceId = node.id,
  ownerDeviceId = deviceId
) {
  const terminalId = String(group.terminalId ?? "").trim();
  return [
    `dev="${escapeXml(deviceId)}"`,
    ownerDeviceId && ownerDeviceId !== deviceId ? `owner-dev="${escapeXml(ownerDeviceId)}"` : "",
    terminalId ? `term="${escapeXml(terminalId)}"` : ""
  ].filter(Boolean).join(" ");
}

export function exportMeasurementItemMetadataAttributes(
  item: MeasurementItemBinding,
  nodeId = "",
  deviceId = nodeId,
  bindingSourcePoint = item.sourcePoint,
  bindingField = item.measurementTypeId
) {
  const role = String(item.role ?? "").trim();
  const measurementTypeId = String(item.measurementTypeId ?? "").trim();
  const sourceField = exportMeasurementSourcePoint(bindingSourcePoint, nodeId, deviceId);
  const canonicalBindingField = String(bindingField ?? "").trim() || measurementTypeId;
  // mt is the runtime binding field; mti preserves the platform type id for SVG round trips.
  return [
    `mt="${escapeXml(canonicalBindingField)}"`,
    `mti="${escapeXml(measurementTypeId)}"`,
    sourceField && sourceField !== canonicalBindingField ? `mf="${escapeXml(sourceField)}"` : "",
    role ? `mr="${escapeXml(role)}"` : ""
  ].filter(Boolean).join(" ");
}

export const exportMeasurementGroupBackgroundColor = (group: MeasurementGroup) => group.backgroundColor ?? DEFAULT_MEASUREMENT_GROUP_BACKGROUND_COLOR;
export const exportMeasurementGroupBorderColor = (group: MeasurementGroup) => group.borderColor ?? DEFAULT_MEASUREMENT_GROUP_BORDER_COLOR;
export const exportMeasurementGroupBorderWidth = (group: MeasurementGroup) => {
  if ((group.borderStyle ?? DEFAULT_MEASUREMENT_GROUP_BORDER_STYLE) === "none") {
    return 0;
  }
  // `Number("abc")` 是 NaN 而非 nullish，`?? 1` 拦不住；不兜底会写出 stroke-width="NaN" 的非法 SVG。
  const parsed = Number(group.borderWidth ?? 1);
  return Number.isFinite(parsed) ? clampNumber(parsed, 0, 12) : 1;
};
export const exportMeasurementGroupBorderDashArray = (group: MeasurementGroup) =>
  exportMeasurementGroupBorderWidth(group) <= 0 || group.borderStyle === "none"
    ? undefined
    : svgStrokeDashArray(group.borderStyle);

export function exportMeasurementGroupAnchorPoint(node: ModelNode, group: MeasurementGroup): Point {
  if (group.terminalId && node.terminals.some((terminal) => terminal.id === group.terminalId)) {
    return getTerminalPoint(node, group.terminalId);
  }
  return node.position;
}

export function exportMeasurementGroupLocalOffset(node: ModelNode, group: MeasurementGroup): Point {
  const offsetScale = measurementOffsetScaleForNode(node);
  return {
    x: group.offset.x * offsetScale.x,
    y: group.offset.y * offsetScale.y
  };
}

export function exportMeasurementGroupMetrics(node: ModelNode, group: MeasurementGroup, measurementConfig: PlatformMeasurementConfig) {
  if (!group.visible) {
    return null;
  }
  const measurementFontScale = measurementFontScaleForNode(node);
  const formatValueText = measurementFormatValueText;
  const rawRows = group.items.flatMap((item) => {
    const display = resolveMeasurementItemDisplay({ config: measurementConfig, node, group, item });
    if (!display.visible) {
      return [];
    }
    const rawLabelText = group.labelVisible === false ? "" : display.label;
    const labelText = measurementPadTextToVisualWidth(rawLabelText, MEASUREMENT_LABEL_VISUAL_WIDTH);
    const rawValueText = formatMeasurementDisplayValue(
      { sourcePoint: item.sourcePoint, value: display.defaultValue, quality: "good", timestamp: 0 },
      display.decimals,
      "",
      display.format
    );
    const unitText = group.unitVisible === false ? "" : display.unit;
    return [{ item, display, rawFormat: display.format, labelText, rawValueText, unitText, fontSize: display.fontSize * measurementFontScale }];
  });
  if (rawRows.length === 0) {
    return null;
  }
  // 与画布渲染保持一致：按组内实际最大小数位数对齐小数列，消除多余尾随空格
  let hasConcreteValue = false;
  let maxConcreteDecimals = 0;
  for (const row of rawRows) {
    if (row.rawValueText === "--") continue;
    hasConcreteValue = true;
    const dotIndex = row.rawValueText.indexOf(".");
    if (dotIndex >= 0) {
      maxConcreteDecimals = Math.max(maxConcreteDecimals, row.rawValueText.length - dotIndex - 1);
    }
  }
  const groupDecimalWidth = hasConcreteValue ? maxConcreteDecimals : undefined;
  const rows = rawRows.map(({ rawFormat, rawValueText, ...rest }) => ({
    ...rest,
    valueText: formatValueText(rawValueText, rawFormat, groupDecimalWidth)
  }));
  let maxFontSize = 0;
  for (const row of rows) if (row.fontSize > maxFontSize) maxFontSize = row.fontSize;
  const lineHeight = measurementRowLineHeight(maxFontSize);
  const columns = group.layout === "grid" ? 2 : group.layout === "horizontal" ? rows.length : 1;
  const charWidthFor = (fontSize: number) => fontSize * MEASUREMENT_CHAR_WIDTH_RATIO;
  const rowsPerColumn = Math.ceil(rows.length / columns);
  const columnMetrics = Array.from({ length: columns }, (_, column) => {
    let unitWidth = 0;
    for (let rowIndex = 0; rowIndex < rowsPerColumn; rowIndex++) {
      const row = rows[rowIndex * columns + column];
      if (!row) continue;
      if (row.unitText) {
        unitWidth = Math.max(unitWidth, measurementVisualWidth(row.unitText) * charWidthFor(row.fontSize));
      }
    }
    const labelWidth = MEASUREMENT_LABEL_VISUAL_WIDTH * charWidthFor(maxFontSize);
    const valueWidth = MEASUREMENT_VALUE_TOTAL_WIDTH * charWidthFor(maxFontSize);
    return { labelWidth, valueWidth, unitWidth };
  });
  const columnWidths = columnMetrics.map((m) => m.labelWidth + m.valueWidth + m.unitWidth + 2 * MEASUREMENT_INTER_COLUMN_GAP);
  const columnWidth = Math.max(...columnWidths);
  const width = columnWidth * columns;
  const height = rowsPerColumn * lineHeight;
  return {
    rows,
    maxFontSize,
    lineHeight,
    columnWidth,
    columns,
    width,
    height,
    columnMetrics,
    interColumnGap: MEASUREMENT_INTER_COLUMN_GAP,
    fontFamily: MEASUREMENT_FONT_FAMILY
  };
}

export function buildExportMeasurementGroupMarkup(
  node: ModelNode,
  group: MeasurementGroup,
  measurementConfig: PlatformMeasurementConfig,
  usedSvgIds?: Set<string>,
  options: { layerId?: string; visible?: boolean; deviceId?: string; ownerDeviceId?: string; themeMode?: CanvasThemeMode; customBackground?: string } = {}
) {
  const metrics = exportMeasurementGroupMetrics(node, group, measurementConfig);
  if (!metrics) {
    return "";
  }
  const anchor = exportMeasurementGroupAnchorPoint(node, group);
  const localOffset = exportMeasurementGroupLocalOffset(node, group);
  const position = { x: anchor.x + localOffset.x, y: anchor.y + localOffset.y };
  const borderDashArray = exportMeasurementGroupBorderDashArray(group);
  const borderDashAttribute = borderDashArray ? ` stroke-dasharray="${escapeXml(borderDashArray)}"` : "";
  const deviceId = options.deviceId ?? node.id;
  const ownerDeviceId = options.ownerDeviceId ?? deviceId;
  const themeMode: CanvasThemeMode = options.themeMode === "dark" || options.themeMode === "custom" ? options.themeMode : "light";
  const charWidthFor = (fontSize: number) => fontSize * MEASUREMENT_CHAR_WIDTH_RATIO;
  const rowsMarkup = metrics.rows.map((row, index) => {
    const col = metrics.columns <= 1 ? 0 : index % metrics.columns;
    const rowIndex = metrics.columns <= 1 ? index : Math.floor(index / metrics.columns);
    const columnStartX = -metrics.width / 2 + col * metrics.columnWidth;
    const columnMetric = metrics.columnMetrics[col];
    const labelEndX = columnStartX + columnMetric.labelWidth;
    const textY = -metrics.height / 2 + rowIndex * metrics.lineHeight + metrics.lineHeight / 2;
    const exportedItemId = exportMeasurementScopedId(row.item.id, node.id, ownerDeviceId);
    const binding = resolveMeasurementItemBindingMetadata({ config: measurementConfig, node, group, item: row.item });
    const itemMetadata = exportMeasurementItemMetadataAttributes(row.item, node.id, deviceId, binding.sourcePoint, binding.bindingField);
    const valueTextId = usedSvgIds
      ? exportSvgUniqueId(exportMeasurementValueElementId(exportedItemId, deviceId), usedSvgIds, "mv")
      : "";
    const valueIdAttribute = valueTextId ? ` id="${escapeXml(valueTextId)}"` : "";
    const itemColor = themeMode !== "light" ? themedMeasurementTextColor(row.display.color, themeMode, options.customBackground) : row.display.color;
    const commonAttributes = `fill="${escapeXml(itemColor)}" font-family="${escapeXml(metrics.fontFamily)}" font-size="${formatSvgNumber(row.fontSize)}" font-weight="${escapeXml(row.display.fontWeight)}" font-style="${escapeXml(row.display.fontStyle)}" text-decoration="${escapeXml(row.display.textDecoration)}"`;
    const labelMarkup = row.labelText
      ? `<tspan class="measurement-label ml" x="${formatSvgNumber(labelEndX)}" text-anchor="end">${escapeXml(row.labelText)}</tspan>`
      : "";
    const valueMarkup = `<tspan class="measurement-value mv"${valueIdAttribute} x="${formatSvgNumber(labelEndX + metrics.interColumnGap)}" text-anchor="start" xml:space="preserve" ${itemMetadata}>${escapeXml(row.valueText)}</tspan>`;
    const unitMarkup = `<tspan class="measurement-unit mu" dx="${formatSvgNumber(charWidthFor(row.fontSize) * MEASUREMENT_VALUE_UNIT_GAP_FACTOR)}" text-anchor="start">${escapeXml(row.unitText)}</tspan>`;
    return `<text class="measurement-item mi" ${commonAttributes} y="${formatSvgNumber(textY)}" dominant-baseline="middle">${labelMarkup}${valueMarkup}${unitMarkup}</text>`;
  }).join("");
  const layerAttribute = options.layerId ? ` layer-id="${escapeXml(options.layerId)}"` : "";
  return `<g class="mg"${layerAttribute} transform="translate(${formatSvgNumber(position.x)} ${formatSvgNumber(position.y)})" ${exportMeasurementGroupMetadataAttributes(node, group, deviceId, options.ownerDeviceId ?? deviceId)}${svgDisplayAttribute(options.visible !== false)}>
  <rect x="${formatSvgNumber(-metrics.width / 2)}" y="${formatSvgNumber(-metrics.height / 2)}" width="${formatSvgNumber(metrics.width)}" height="${formatSvgNumber(metrics.height)}" rx="4" fill="${escapeXml(exportMeasurementGroupBackgroundColor(group))}" stroke="${escapeXml(exportMeasurementGroupBorderColor(group))}" stroke-width="${formatSvgNumber(exportMeasurementGroupBorderWidth(group))}"${borderDashAttribute}/>
  ${rowsMarkup}
</g>`;
}
