import { createElement, Fragment, memo, type ReactNode } from "react";
import type { ColorDisplayMode, ColorPalette, DeviceStateVisual, ModelNode } from "./model";
// 扩展名不能省：DeviceGlyph 在 server/*.mjs 的 Node 原生直载链上（server/test/nativeLoad.test.mjs 守卫）。
import type { CanvasThemeMode } from "./canvasTheme.ts";
import { themeGlyphColor } from "./canvasTheme.ts";
import {
  baseDeviceKind,
  CONVERTER_GLYPH_BORDER_INSET,
  CUSTOM_DEVICE_TEMPLATE_KEY,
  DEFAULT_COLOR_PALETTE,
  getDeviceGlyphVariant,
  getDeviceStrokeColor,
  getDeviceStrokeWidth,
  getNodeScaleX,
  getNodeScaleY,
  getSwitchVisualState,
  isContainerKind,
  isLineSegmentBusNode,
  modelAssociationModelTypeForKind,
  isRoutableLineDeviceKind,
  isStaticGraphicNode,
  isThreeWindingNeutralTransformerKind,
  isThreeWindingTransformerKind,
  staticRenderKindForNode,
  pointsToOrthogonalPath,
  getTerminalDisplayColor
} from "./model.ts";
import { formatSvgNumber, isPlatformDeviceVisualReplacementImage, svgStrokeDashArray } from "./svgUtils.ts";
import {
  DEVICE_GLYPH_DESIGN_LONGEST_SIDE,
  deviceStateVisualToken,
  estimateSvgTextWidth,
  nodeCounterTransformMatrix,
  unskewedCornerRadiusAttrs,
  renderBusGlyphRect,
  routableLineDeviceRenderLocalPoints,
  stateVisualText,
  staticConnectorMarker,
  staticConnectorPath,
  staticDrawPointsForNode,
  staticFrameHandles,
  staticHandleDot,
  staticNumericParam,
  staticShapeText,
  staticSymbolMiniatureTextValue,
  staticSymbolShadowStyle,
  staticSymbolTextValue,
  uprightText
} from "./staticRenderUtils.ts";
import { clampNumber } from "./canvasViewport.ts";
import { staticConnectorDrawingPath } from "./staticConnectorCurves.ts";

export type DeviceGlyphMode = "full" | "geometry" | "text";
// 变压器族判定（单源）：三绕组/端子变负荷/两绕组等含 "transformer" 的 kind 才用端子槽（var(--tN)）
// —— 只有变压器需要按端子区分电压色；其余器件内部单色，靠 <use class> 继承即可。
// 新增消费槽的 kind 时必须同步本文件渲染分支（renderNodeSymbolBody 内的变压器族分支）与 svg.ts 的 slotTerminals。
export function usesTransformerTerminalSlotPaint(kind: string) {
  return kind.includes("transformer");
}
export type DeviceGlyphVoltagePaint = {
  /** 节点级电压色引用；不传时用 "currentColor"。变压器族多端子传 "var(--t1)" */
  nodeRef?: string;
  /** 端子级电压色引用；返回 undefined 表示回落到 nodeRef。仅变压器族使用 */
  terminalRef?: (terminalId: string) => string | undefined;
};
export type DeviceGlyphProps = {
  node: ModelNode;
  miniature?: boolean;
  mode?: DeviceGlyphMode;
  colorDisplayMode?: ColorDisplayMode;
  colorPalette?: ColorPalette;
  /** 画布主题：决定从配色表里取浅色值还是深色值。不传按浅色（保持存量调用行为）。 */
  themeMode?: CanvasThemeMode;
  stateVisual?: DeviceStateVisual | null;
  /** 导出态专用：非空时电压色改为 class 驱动（currentColor / var(--tN)）。活画布不传 */
  voltagePaint?: DeviceGlyphVoltagePaint | null;
};

type ModelHierarchyGlyphFamily = "station" | "feeder" | "district";
type ModelHierarchyGlyphRole = "source" | "load";
type ModelHierarchyGlyphEnergy = "ac" | "dc";

const MODEL_HIERARCHY_GLYPH_DESIGN_BOUNDS: Record<ModelHierarchyGlyphFamily, { width: number; height: number }> = {
  station: { width: 32, height: 25 },
  feeder: { width: 35, height: 26 },
  district: { width: 32, height: 29 }
};

function modelHierarchyGlyphFamilyForModelType(modelType: string): ModelHierarchyGlyphFamily | "" {
  if (modelType === "厂站") return "station";
  if (modelType === "馈线") return "feeder";
  if (modelType === "台区") return "district";
  return "";
}

function modelHierarchyGlyphRoleForKind(kind: string): ModelHierarchyGlyphRole {
  const baseKind = baseDeviceKind(kind).toLowerCase();
  return baseKind.endsWith("-source") ? "source" : "load";
}

function modelHierarchyGlyphEnergyForKind(kind: string): ModelHierarchyGlyphEnergy {
  const baseKind = baseDeviceKind(kind).toLowerCase();
  return baseKind.startsWith("dc-") ? "dc" : "ac";
}

function deviceVisualReplacesGlyph(node: ModelNode, stateVisual: DeviceStateVisual | null) {
  if (String(stateVisual?.imageCleared ?? "").trim() === "1" || String(node.params.backgroundImageCleared ?? "").trim() === "1") {
    return true;
  }
  const generatedDefaultVisual = [
    stateVisual?.image,
    stateVisual?.backgroundImage,
    node.params.backgroundImage
  ].some(isPlatformDeviceVisualReplacementImage);
  // 模型关联派生图元的默认状态图是平台生成的 DeviceGlyph 快照。旧快照可能
  // 使用过 preserveAspectRatio="none"，继续拿它替换当前 glyph 会让画布与编辑器比例分裂。
  // 这类图元回退到当前路径绘制；用户自定义图片仍按原逻辑替换 glyph。
  if (modelAssociationModelTypeForKind(node.kind) && generatedDefaultVisual) {
    return false;
  }
  return [
    stateVisual?.image,
    stateVisual?.backgroundImage,
    node.params.backgroundImage
  ].some(isPlatformDeviceVisualReplacementImage);
}

function circleEdgePoint(
  centerX: number,
  centerY: number,
  targetX: number,
  targetY: number,
  radius: number
) {
  const deltaX = targetX - centerX;
  const deltaY = targetY - centerY;
  const distance = Math.hypot(deltaX, deltaY);
  if (distance === 0) {
    return { x: centerX, y: centerY };
  }
  return {
    x: centerX + (deltaX * radius) / distance,
    y: centerY + (deltaY * radius) / distance
  };
}

export function DeviceGlyph({ node, miniature = false, mode = "full", colorDisplayMode = "energy", colorPalette = DEFAULT_COLOR_PALETTE, themeMode = "light", stateVisual = null, voltagePaint = null }: DeviceGlyphProps) {
  if (deviceVisualReplacesGlyph(node, stateVisual)) {
    return null;
  }
  const rawW = miniature ? 58 : node.size.width;
  const rawH = miniature ? 38 : node.size.height;
  const modelAssociationModelType = modelAssociationModelTypeForKind(node.kind);
  const modelHierarchyGlyphFamily = modelHierarchyGlyphFamilyForModelType(modelAssociationModelType);
  const isStaticGlyph = isStaticGraphicNode(node);
  const isRoutableLineGlyph = isRoutableLineDeviceKind(node.kind);
  const isLineSegmentBusGlyph = isLineSegmentBusNode(node);
  const isContainerGlyph = isContainerKind(node.kind);
  // 容器按节点真实尺寸绘制(同静态图元/母线):否则 180×112 会走 1.8 倍图元设计基准缩放,描边与字号被等比放大
  const glyphContentScale = miniature || isStaticGlyph || isRoutableLineGlyph || isLineSegmentBusGlyph || isContainerGlyph || modelAssociationModelType
    ? 1
    : Math.max(1, Math.max(rawW, rawH) / DEVICE_GLYPH_DESIGN_LONGEST_SIDE);
  const w = rawW / glyphContentScale;
  const h = rawH / glyphContentScale;
  const glyphScaleX = miniature ? 1 : getNodeScaleX(node);
  const glyphScaleY = miniature ? 1 : getNodeScaleY(node);
  const staticRenderKind = isStaticGlyph ? staticRenderKindForNode(node) : node.kind;
  const glyphVariant = getDeviceGlyphVariant(node.kind);
  const renderGeometry = mode !== "text";
  const renderText = mode !== "geometry";
  const stateColor = stateVisual?.color?.trim();
  const deviceStroke = stateVisual?.strokeColor || stateColor || getDeviceStrokeColor(node, colorDisplayMode, colorPalette, themeMode);
  // 导出态：电压着色改为 class 驱动。nodeRef 缺省为 currentColor —— 它取元素自身的 color，
  // 由 <use class="kvN"> 上的 .kvN{color:...} 继承而来；多端子器件由调用方传 var(--t1)。
  // 状态色（stateVisual.strokeColor / color）优先于电压色（spec §5.2）：状态 symbol 的
  // 开合色必须字面存活，不能因 class/槽驱动被电压色顶掉。
  const stroke = stateVisual?.strokeColor || stateColor || (voltagePaint ? (voltagePaint.nodeRef ?? "currentColor") : deviceStroke);
  // 导出态：端子级电压色由调用方按端子 id 返回槽引用（如 "var(--t2)"）
  const terminalPaint = (terminal: { id?: string }, fallback: string) =>
    voltagePaint?.terminalRef?.(String(terminal?.id ?? "")) ?? fallback;
  const baseFill = glyphVariant.includes("converter")
    ? "#ecfeff"
    : glyphVariant === "ac-generator"
      ? "#eff6ff"
      : glyphVariant === "dc-generator"
        ? "#ecfdf5"
        : glyphVariant === "battery-storage"
          ? "#f0fdf4"
          : glyphVariant === "diesel-source"
            ? "#fff7ed"
          : glyphVariant.startsWith("hydrogen")
            ? "#faf5ff"
            : glyphVariant.startsWith("heat")
              ? "#fff1f2"
              : glyphVariant === "switch" || glyphVariant === "disconnector"
                ? "#fff7ed"
                : glyphVariant === "ground-disconnector" || glyphVariant === "ground-disconnector-vertical"
                  ? "#fff7ed"
                  : glyphVariant === "terminal-transformer-load"
                    ? "#f8fafc"
                    : glyphVariant === "box-breaker"
                      ? "#f8fafc"
                      : glyphVariant === "breaker"
                      ? "#eef2ff"
                      : "#ffffff";
  // 图元填充随主题换算。填充在**两种主题下一律透明**（用户要求：除盒型开关外，
  // 设备填充都改成透明）：图元只靠描边和文字表达，底色交给画布自己 —— 深色下不会
  // 被亮块糊住内部笔画，浅色下也不会出现一块块和画布底色不一样的色疤。
  // baseFill 是「节点没设 fillColor」时的按类型兜底色，它同样过主题层，保证同一结果。
  const fill = themeGlyphColor(stateVisual?.fillColor, themeMode, "fill") || themeGlyphColor(baseFill, themeMode, "fill") || "transparent";
  const stateText = stateVisualText(stateVisual);
  const stateTextFill = themeGlyphColor(stateVisual?.textColor, themeMode, "stroke") || stateColor || stroke;
  const renderStateTextOverlay = () => stateText
    ? uprightText(
        node,
        0,
        0,
        {
          fill: stateTextFill,
          fontSize: miniature ? 11 : clampNumber(Math.min(w, h) * 0.34, 10, 22),
          fontWeight: "800",
          textAnchor: "middle",
          dominantBaseline: "middle",
          paintOrder: "stroke",
          stroke: "rgba(255,255,255,0.88)",
          strokeWidth: 3,
          strokeLinejoin: "round"
        },
        stateText
      )
    : null;

  const renderDeviceGlyphContent = (): ReactNode => {
    if (stateText && mode === "text") {
      return renderStateTextOverlay();
    }
    if (isContainerGlyph) {
      // 交流容器:填充不可命中(点内部空白穿透到下层),仅描边加宽透明命中带与名称可点。
      // 必须早于 glyphVariant 分派 —— getDeviceGlyphVariant 的 includes("switch") 会把 ac-switch-box 误判成开关符号。
      const corner = staticNumericParam(node, "cornerRadius", 8, 0);
      const lineWidth = Number(node.params.lineWidth || 2);
      const containerStroke = themeGlyphColor(node.params.strokeColor, themeMode, "stroke") || deviceStroke;
      const labelFontSize = staticNumericParam(node, "fontSize", 16, 8);
      const labelPad = Math.min(staticNumericParam(node, "padding", 12, 0), Math.max(0, Math.min(w, h) / 2 - 2));
      const align = node.params.textAlign || "left";
      const verticalAlign = node.params.verticalAlign || "top";
      // 名称取 node.name(容器不落 text 死参数);左上默认,风格同分组框 header
      const label = uprightText(
        node,
        align === "left" ? -w / 2 + labelPad : align === "right" ? w / 2 - labelPad : 0,
        verticalAlign === "top" ? -h / 2 + labelPad + labelFontSize / 2 : verticalAlign === "bottom" ? h / 2 - labelPad - labelFontSize / 2 : 0,
        {
          fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || containerStroke,
          fontSize: labelFontSize,
          fontFamily: node.params.fontFamily || "Arial",
          fontWeight: node.params.fontWeight || "500",
          textAnchor: align === "left" ? "start" : align === "right" ? "end" : "middle",
          dominantBaseline: "middle",
          style: { userSelect: "none" }
        },
        node.name
      );
      if (mode === "text") {
        return renderText ? label : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const boxProps = { x: -w / 2, y: -h / 2, width: w, height: h, rx: corner };
      return (
        createElement("g", { "data-container-box": "1" }, createElement("rect", { ...boxProps, className: "ac-container-fill", fill: themeGlyphColor(node.params.fillColor, themeMode, "fill") || "transparent", style: { pointerEvents: "none" } }), createElement("rect", { ...boxProps, className: "ac-container-stroke-hit", fill: "none", stroke: "transparent", strokeWidth: 8 }), createElement("rect", { ...boxProps, fill: "none", stroke: containerStroke, strokeWidth: lineWidth, strokeDasharray: svgStrokeDashArray(node.params.strokeStyle), style: { pointerEvents: "none" } }), renderText && label)
      );
    }
    if (isRoutableLineGlyph) {
      if (mode === "text") {
        return null;
      }
      const routePoints = miniature
        ? [{ x: -w / 2 + 6, y: 0 }, { x: w / 2 - 6, y: 0 }]
        : routableLineDeviceRenderLocalPoints(node);
      if (routePoints.length < 2) {
        return null;
      }
      const inverseGlyphScaleTransform = glyphContentScale === 1 || miniature
        ? undefined
        : `scale(${formatSvgNumber(1 / glyphContentScale)})`;
      return (
        createElement("g", { className: "routable-line-device-glyph", transform: inverseGlyphScaleTransform, fill: "none", stroke, strokeWidth: getDeviceStrokeWidth(node), strokeLinecap: "round", strokeLinejoin: "round" }, createElement("path", { d: pointsToOrthogonalPath(routePoints) }))
      );
    }
    if (modelHierarchyGlyphFamily) {
      const hierarchyRole = modelHierarchyGlyphRoleForKind(node.kind);
      const hierarchyEnergy = modelHierarchyGlyphEnergyForKind(node.kind);
      const associationStroke = themeGlyphColor(node.params.strokeColor, themeMode, "stroke") || deviceStroke;
      const associationAccent = themeGlyphColor(node.params.accentColor, themeMode, "stroke") || associationStroke;
      const associationLineWidth = clampNumber(Number(node.params.lineWidth || 2), 1, 3.5);
      const iconAvailableHeight = Math.max(30, h - 6);
      const designBounds = MODEL_HIERARCHY_GLYPH_DESIGN_BOUNDS[modelHierarchyGlyphFamily];
      const iconScale = miniature
        ? clampNumber(Math.min(w * 0.54, iconAvailableHeight), 28, 40) / 48 * (modelHierarchyGlyphFamily === "district" ? 1.84 : 2)
        : Math.min(
            (w * 0.84) / designBounds.width,
            (iconAvailableHeight * 0.84) / designBounds.height
          );
      const hierarchyGlyphStrokeWidth = associationLineWidth / Math.max(0.001, iconScale);
      if (mode === "text") {
        return null;
      }
      if (!renderGeometry) {
        return null;
      }
      const hierarchyClassName = [
        "model-hierarchy-glyph",
        `model-hierarchy-glyph-${modelHierarchyGlyphFamily}`,
        `model-hierarchy-glyph-role-${hierarchyRole}`,
        `model-hierarchy-glyph-energy-${hierarchyEnergy}`,
        "model-association-glyph",
        `model-association-glyph-${modelHierarchyGlyphFamily}`
      ].join(" ");
      return (
        createElement("g", { className: hierarchyClassName, "data-model-hierarchy-family": modelHierarchyGlyphFamily, "data-model-hierarchy-role": hierarchyRole, "data-model-hierarchy-energy": hierarchyEnergy }, createElement("g", { transform: `translate(0 0) scale(${formatSvgNumber(iconScale)})` }, createElement("g", { className: `model-hierarchy-icon model-hierarchy-icon-${modelHierarchyGlyphFamily}`, fill: "none", stroke: associationStroke, strokeWidth: hierarchyGlyphStrokeWidth, strokeLinecap: "round", strokeLinejoin: "round" }, modelHierarchyGlyphFamily === "station" && (
                createElement(Fragment, null, createElement("path", { d: "M -15 -4 L 0 -14 L 15 -4" }), createElement("path", { d: "M -12 -4 V 11 H 12 V -4" }), createElement("path", { d: "M -7 11 V 2 H -2 V 11 M 3 11 V 2 H 8 V 11" }), createElement("path", { d: "M -16 11 H 16" }))
              ), modelHierarchyGlyphFamily === "feeder" && (
                createElement(Fragment, null, createElement("path", { d: "M -16 0 H -7 M -7 0 L 4 -11 H 15 M -7 0 H 15 M -7 0 L 4 11 H 15" }), createElement("circle", { cx: "-16", cy: "0", r: "1.8", fill: associationAccent, stroke: "none" }), createElement("circle", { cx: "15", cy: "-11", r: "1.8", fill: associationAccent, stroke: "none" }), createElement("circle", { cx: "15", cy: "0", r: "1.8", fill: associationAccent, stroke: "none" }), createElement("circle", { cx: "15", cy: "11", r: "1.8", fill: associationAccent, stroke: "none" }))
              ), modelHierarchyGlyphFamily === "district" && (
                createElement(Fragment, null, createElement("circle", { cx: "-3.5", cy: "-9", r: "5" }), createElement("circle", { cx: "3.5", cy: "-9", r: "5" }), createElement("path", { d: "M 0 -4 V 1 M -12 1 H 12 M -10 1 V 7 M 10 1 V 7" }), createElement("path", { d: "M -16 10 L -10 5 L -4 10 V 15 H -16 Z M 4 10 L 10 5 L 16 10 V 15 H 4 Z" }))
              ))))
      );
    }
    if (isStaticGlyph) {
    const rawStaticFill = typeof node.params.fillColor === "string" ? node.params.fillColor.trim() : "";
    const rawStaticStroke = typeof node.params.strokeColor === "string" ? node.params.strokeColor.trim() : "";
    // 基本图形缩略图不能沿用“白色填充 + 透明描边 + 0 线宽”的画布默认值，否则卡片上会完全不可见。
    const basicShapeThumbnail = miniature && [
      "static-circle",
      "static-ellipse",
      "static-rect",
      "static-point",
      "static-ring",
      "static-hexagon",
      "static-parallelogram",
      "static-triangle"
    ].includes(staticRenderKind);
    const staticStroke = basicShapeThumbnail && (!rawStaticStroke || rawStaticStroke === "transparent" || rawStaticStroke === "none")
      ? themeGlyphColor("#64748b", themeMode, "stroke")
      : themeGlyphColor(node.params.strokeColor, themeMode, "stroke") || deviceStroke;
    const staticFill = basicShapeThumbnail
      ? (rawStaticFill && rawStaticFill !== "transparent" && rawStaticFill !== "none" ? rawStaticFill : "transparent")
      : themeGlyphColor(node.params.fillColor, themeMode, "fill") || "transparent";
    // 文字图元默认 fillColor 为 transparent；用户显式配置背景色时直接按配置着色，不被主题透明化吞掉。
    const staticTextFill = rawStaticFill && rawStaticFill.toLowerCase() !== "transparent" && rawStaticFill.toLowerCase() !== "none"
      ? rawStaticFill
      : "transparent";
    const rawLineWidth = Number(node.params.lineWidth || 2);
    const lineWidth = basicShapeThumbnail && rawLineWidth <= 0 ? 1.5 : rawLineWidth;
    const dashArray = svgStrokeDashArray(node.params.strokeStyle);
    const cornerRadius = staticNumericParam(node, "cornerRadius", 8, 0);
    const accentColor = themeGlyphColor(node.params.accentColor, themeMode, "stroke") || staticStroke;
    const explicitAccentColor = node.params.accentColor?.trim();
    const simpleAccentVisible = Boolean(explicitAccentColor && explicitAccentColor !== "transparent" && explicitAccentColor !== "none");
    const hasStaticText = Boolean(node.params.text?.trim());
    const staticPaintVisible = (value: string) => Boolean(value && value !== "transparent" && value !== "none");
    const renderSimpleAccentRule = (width: number, height: number) => simpleAccentVisible
      ? (
        createElement("path", { d: `M ${-width / 2 + 8} ${height / 2 - 6} H ${width / 2 - 8}`, stroke: accentColor, strokeWidth: Math.max(1, lineWidth), strokeLinecap: "round" })
      )
      : null;
    const renderStaticTextBoxFrame = (width: number, height: number) => {
      const hasVisibleBox =
        staticPaintVisible(staticTextFill) ||
        (lineWidth > 0 && staticPaintVisible(staticStroke)) ||
        simpleAccentVisible;
      if (!hasVisibleBox) {
        return null;
      }
      return (
        createElement("g", null, createElement("rect", { x: -width / 2, y: -height / 2, width, height, ...unskewedCornerRadiusAttrs(cornerRadius, width, height, glyphScaleX, glyphScaleY), fill: staticTextFill, stroke: lineWidth > 0 ? staticStroke : "transparent", strokeWidth: lineWidth, strokeDasharray: dashArray }), renderSimpleAccentRule(width, height))
      );
    };
    if (staticRenderKind === "static-text") {
      const fontSize = miniature ? 18 : Number(node.params.fontSize || 24);
      const textLines = (miniature ? "文" : staticSymbolTextValue(node, node.name)).split(/\r?\n/);
      const textContent = uprightText(
        node,
        0,
        -((textLines.length - 1) * fontSize * 0.6),
        {
          fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || staticStroke,
          fontSize,
          fontFamily: node.params.fontFamily || "Arial",
          fontWeight: node.params.fontWeight || "400",
          fontStyle: node.params.fontStyle || "normal",
          textDecoration: node.params.textDecoration || "none",
          textAnchor: "middle",
          dominantBaseline: "middle",
          style: { userSelect: "none" }
        },
        createElement(Fragment, null, textLines.map((line, index) => (
            createElement("tspan", { key: index, x: "0", dy: index === 0 ? 0 : fontSize * 1.2 }, line || " ")
          )))
      );
      if (!renderGeometry) {
        return renderText ? textContent : null;
      }
      const frame = renderStaticTextBoxFrame(w, h);
      if (!renderText) {
        return frame;
      }
      return (
        createElement("g", null, frame, textContent)
      );
    }
    if (staticRenderKind === "static-line") {
      const points = staticDrawPointsForNode(node, [{ x: -w / 2, y: 0 }, { x: w / 2, y: 0 }]);
      return renderGeometry ? staticConnectorPath(node, points, staticStroke, lineWidth, dashArray) : null;
    }
    if (staticRenderKind === "static-polyline") {
      const points = staticDrawPointsForNode(node, [
        { x: -w / 2, y: h / 3 },
        { x: 0, y: -h / 3 },
        { x: w / 2, y: h / 3 }
      ]);
      return renderGeometry ? staticConnectorPath(node, points, staticStroke, lineWidth, dashArray) : null;
    }
    if (staticRenderKind === "static-circle") {
      return renderGeometry ? createElement("circle", { cx: "0", cy: "0", r: Math.min(w, h) / 2, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }) : null;
    }
    if (staticRenderKind === "static-ellipse") {
      return renderGeometry ? createElement("ellipse", { cx: "0", cy: "0", rx: w / 2, ry: h / 2, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }) : null;
    }
    if (staticRenderKind === "static-rect") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", null, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, ...unskewedCornerRadiusAttrs(cornerRadius, w, h, glyphScaleX, glyphScaleY), fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), renderSimpleAccentRule(w, h), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-image") {
      if (mode === "text") {
        return !node.params.backgroundImage
          ? uprightText(
              node,
              0,
              0,
              {
                fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || "#64748b",
                fontSize: miniature ? 14 : Number(node.params.fontSize || 16),
                textAnchor: "middle",
                dominantBaseline: "middle"
              },
              "图片"
            )
          : null;
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", null, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: "4", fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), renderText && !node.params.backgroundImage && uprightText(node, 0, 0, { fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || "#64748b", fontSize: miniature ? 14 : Number(node.params.fontSize || 16), textAnchor: "middle", dominantBaseline: "middle" }, "图片"))
      );
    }
    if (staticRenderKind === "static-rounded-rect") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: cornerRadius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-diamond") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const points = `0,${-h / 2} ${w / 2},0 0,${h / 2} ${-w / 2},0`;
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("polygon", { points, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinejoin: "round" }), renderText && staticShapeText(node, w * 0.7, h * 0.7, miniature))
      );
    }
    if (staticRenderKind === "static-pill") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: h / 2, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-database") {
      if (mode === "text") {
        return staticShapeText(node, w, h * 0.72, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const capHeight = Math.max(14, h * 0.22);
      return (
        createElement("g", { style: staticSymbolShadowStyle(node), fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinejoin: "round" }, createElement("path", { d: `M ${-w / 2} ${-h / 2 + capHeight / 2} V ${h / 2 - capHeight / 2} C ${-w / 2} ${h / 2 + capHeight * 0.22}, ${w / 2} ${h / 2 + capHeight * 0.22}, ${w / 2} ${h / 2 - capHeight / 2} V ${-h / 2 + capHeight / 2}` }), createElement("ellipse", { cx: "0", cy: -h / 2 + capHeight / 2, rx: w / 2, ry: capHeight / 2 }), createElement("path", { d: `M ${-w / 2} ${-h / 2 + capHeight / 2} C ${-w / 2} ${-h / 2 + capHeight * 1.22}, ${w / 2} ${-h / 2 + capHeight * 1.22}, ${w / 2} ${-h / 2 + capHeight / 2}`, fill: "none", stroke: accentColor }), renderText && staticShapeText(node, w, h * 0.68, miniature))
      );
    }
    if (staticRenderKind === "static-document") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const fold = Math.min(24, Math.min(w, h) * 0.22);
      return (
        createElement("g", { style: staticSymbolShadowStyle(node), strokeLinejoin: "round" }, createElement("path", { d: `M ${-w / 2} ${-h / 2} H ${w / 2 - fold} L ${w / 2} ${-h / 2 + fold} V ${h / 2} H ${-w / 2} Z`, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), createElement("path", { d: `M ${w / 2 - fold} ${-h / 2} V ${-h / 2 + fold} H ${w / 2}`, fill: "none", stroke: accentColor, strokeWidth: lineWidth }), createElement("path", { d: `M ${-w / 2 + 16} ${-h / 2 + 34} H ${w / 2 - 16} M ${-w / 2 + 16} ${-h / 2 + 50} H ${w / 2 - 16} M ${-w / 2 + 16} ${-h / 2 + 66} H ${w / 2 - 28}`, stroke: accentColor, strokeWidth: Math.max(1, lineWidth * 0.8), strokeLinecap: "round" }), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-note") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const fold = Math.min(22, Math.min(w, h) * 0.24);
      return (
        createElement("g", { style: staticSymbolShadowStyle(node), strokeLinejoin: "round" }, createElement("path", { d: `M ${-w / 2} ${-h / 2} H ${w / 2} V ${h / 2 - fold} L ${w / 2 - fold} ${h / 2} H ${-w / 2} Z`, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), createElement("path", { d: `M ${w / 2} ${h / 2 - fold} H ${w / 2 - fold} V ${h / 2}`, fill: "none", stroke: accentColor, strokeWidth: lineWidth }), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-group-box") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const fontSize = miniature ? 12 : staticNumericParam(node, "fontSize", 16, 8);
      const padding = Math.min(staticNumericParam(node, "padding", 12, 0), Math.max(0, Math.min(w, h) / 2 - 2));
      const title = (miniature ? staticSymbolMiniatureTextValue(node, "图元") : staticSymbolTextValue(node, node.name)).split(/\r?\n/)[0]?.trim() ?? "";
      const titleWidth = title ? estimateSvgTextWidth(title, fontSize) : 0;
      const ruleLeft = -w / 2 + padding + titleWidth + Math.max(12, fontSize * 0.6);
      const ruleRight = w / 2 - 12;
      const ruleY = -h / 2 + 24;
      return (
        createElement("g", null, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: cornerRadius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray || "6 4" }), ruleLeft < ruleRight - 8 && (
            createElement("path", { className: "static-group-box-header-rule", d: `M ${ruleLeft} ${ruleY} H ${ruleRight}`, stroke: accentColor, strokeWidth: Math.max(1, lineWidth), strokeLinecap: "round" })
          ), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-swimlane") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const headerHeight = clampNumber(h * 0.32, 28, 42);
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: cornerRadius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: headerHeight, rx: cornerRadius, fill: accentColor, stroke: "none" }), createElement("path", { d: `M ${-w / 2} ${-h / 2 + headerHeight} H ${w / 2}`, stroke: staticStroke, strokeWidth: lineWidth }), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-point") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const radius = Math.max(4, Math.min(w, h) / 2 - lineWidth / 2);
      return (
        createElement("g", null, createElement("circle", { cx: "0", cy: "0", r: radius, fill: staticFill || accentColor, stroke: staticStroke, strokeWidth: lineWidth }), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-ring") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const radius = Math.max(5, Math.min(w, h) / 2 - lineWidth / 2);
      return (
        createElement("g", null, createElement("circle", { cx: "0", cy: "0", r: radius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), createElement("circle", { cx: "0", cy: "0", r: Math.max(1.8, radius * 0.28), fill: accentColor, stroke: "none" }), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-circle-node") {
      if (mode === "text") {
        return staticShapeText(node, Math.min(w, h), Math.min(w, h), miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const radius = Math.max(8, Math.min(w, h) / 2 - lineWidth / 2);
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("circle", { cx: "0", cy: "0", r: radius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), renderText && staticShapeText(node, radius * 1.45, radius * 1.45, miniature))
      );
    }
    if (staticRenderKind === "static-straight-connector") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const points = staticDrawPointsForNode(node, [{ x: -w / 2, y: 0 }, { x: w / 2, y: 0 }]);
      return (
        createElement("g", null, staticConnectorPath(node, points, staticStroke, lineWidth, dashArray), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-arrow-connector") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const points = staticDrawPointsForNode(node, [{ x: -w / 2, y: 0 }, { x: w / 2, y: 0 }]);
      return (
        createElement("g", null, staticConnectorPath(node, points, staticStroke, lineWidth, dashArray), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-double-arrow-connector") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const points = staticDrawPointsForNode(node, [{ x: -w / 2, y: 0 }, { x: w / 2, y: 0 }]);
      return (
        createElement("g", null, staticConnectorPath(node, points, staticStroke, lineWidth, dashArray), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-elbow-connector") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const points = staticDrawPointsForNode(node, [
        { x: -w / 2, y: h / 3 },
        { x: -w / 6, y: h / 3 },
        { x: -w / 6, y: -h / 3 },
        { x: w / 2, y: -h / 3 }
      ]);
      return (
        createElement("g", null, staticConnectorPath(node, points, staticStroke, lineWidth, dashArray), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-hexagon") {
      if (mode === "text") {
        return staticShapeText(node, w * 0.78, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const inset = w * 0.18;
      const points = `${-w / 2 + inset},${-h / 2} ${w / 2 - inset},${-h / 2} ${w / 2},0 ${w / 2 - inset},${h / 2} ${-w / 2 + inset},${h / 2} ${-w / 2},0`;
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("polygon", { points, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinejoin: "round" }), renderText && staticShapeText(node, w * 0.78, h, miniature))
      );
    }
    if (staticRenderKind === "static-parallelogram") {
      if (mode === "text") {
        return staticShapeText(node, w * 0.76, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const skew = w * 0.18;
      const points = `${-w / 2 + skew},${-h / 2} ${w / 2},${-h / 2} ${w / 2 - skew},${h / 2} ${-w / 2},${h / 2}`;
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("polygon", { points, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinejoin: "round" }), renderText && staticShapeText(node, w * 0.72, h, miniature))
      );
    }
    if (staticRenderKind === "static-triangle") {
      if (mode === "text") {
        return staticShapeText(node, w * 0.66, h * 0.66, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const points = `0,${-h / 2} ${w / 2},${h / 2} ${-w / 2},${h / 2}`;
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("polygon", { points, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinejoin: "round" }), renderText && staticShapeText(node, w * 0.66, h * 0.58, miniature))
      );
    }
    if (staticRenderKind === "static-callout") {
      if (mode === "text") {
        return staticShapeText(node, w, h * 0.82, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const tail = Math.min(24, h * 0.26);
      const bodyBottom = h / 2 - tail;
      const path = `M ${-w / 2 + cornerRadius} ${-h / 2} H ${w / 2 - cornerRadius} Q ${w / 2} ${-h / 2} ${w / 2} ${-h / 2 + cornerRadius} V ${bodyBottom - cornerRadius} Q ${w / 2} ${bodyBottom} ${w / 2 - cornerRadius} ${bodyBottom} H ${w * 0.1} L ${-w * 0.08} ${h / 2} L ${-w * 0.08} ${bodyBottom} H ${-w / 2 + cornerRadius} Q ${-w / 2} ${bodyBottom} ${-w / 2} ${bodyBottom - cornerRadius} V ${-h / 2 + cornerRadius} Q ${-w / 2} ${-h / 2} ${-w / 2 + cornerRadius} ${-h / 2} Z`;
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("path", { d: path, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinejoin: "round" }), createElement("path", { d: `M ${-w / 2 + 14} ${-h / 2 + 24} H ${w / 2 - 14}`, stroke: accentColor, strokeWidth: Math.max(1, lineWidth), strokeLinecap: "round" }), renderText && staticShapeText(node, w, h * 0.82, miniature))
      );
    }
    if (staticRenderKind === "static-default-node") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: cornerRadius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), staticHandleDot(node, -w / 2, 0), staticHandleDot(node, w / 2, 0), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-input-node") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("path", { d: `M ${-w / 2 + 14} ${-h / 2} H ${w / 2} V ${h / 2} H ${-w / 2 + 14} L ${-w / 2} 0 Z`, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinejoin: "round" }), staticHandleDot(node, w / 2, 0), renderText && staticShapeText(node, w * 0.78, h, miniature))
      );
    }
    if (staticRenderKind === "static-output-node") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("path", { d: `M ${-w / 2} ${-h / 2} H ${w / 2 - 14} L ${w / 2} 0 L ${w / 2 - 14} ${h / 2} H ${-w / 2} Z`, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinejoin: "round" }), staticHandleDot(node, -w / 2, 0), renderText && staticShapeText(node, w * 0.78, h, miniature))
      );
    }
    if (staticRenderKind === "static-port-node") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: cornerRadius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), staticHandleDot(node, -w / 2, 0), staticHandleDot(node, w / 2, 0), staticHandleDot(node, 0, -h / 2), staticHandleDot(node, 0, h / 2), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-card-node") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const headerHeight = clampNumber(h * 0.32, 24, 36);
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: cornerRadius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: headerHeight, rx: cornerRadius, fill: accentColor, opacity: "0.14", stroke: "none" }), createElement("path", { d: `M ${-w / 2 + 12} ${-h / 2 + headerHeight + 14} H ${w / 2 - 12} M ${-w / 2 + 12} ${-h / 2 + headerHeight + 30} H ${w / 2 - 32}`, stroke: accentColor, strokeWidth: Math.max(1, lineWidth * 0.75), strokeLinecap: "round" }), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-toolbar-node") {
      if (mode === "text") {
        return staticShapeText(node, w, h * 0.7, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const toolbarY = -h / 2 - 18;
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: cornerRadius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), createElement("rect", { x: -52, y: toolbarY, width: "104", height: "24", rx: "6", fill: accentColor, stroke: staticStroke, strokeWidth: "1", opacity: "0.92" }), createElement("circle", { cx: "-28", cy: toolbarY + 12, r: "4", fill: themeGlyphColor("#ffffff", themeMode, "fill") }), createElement("rect", { x: "-4", y: toolbarY + 8, width: "8", height: "8", rx: "2", fill: themeGlyphColor("#ffffff", themeMode, "fill") }), createElement("path", { d: `M 24 ${toolbarY + 16} L 32 ${toolbarY + 8} M 24 ${toolbarY + 8} L 32 ${toolbarY + 16}`, stroke: themeGlyphColor("#ffffff", themeMode, "stroke"), strokeWidth: "2", strokeLinecap: "round" }), renderText && staticShapeText(node, w, h * 0.7, miniature))
      );
    }
    if (staticRenderKind === "static-resizer-frame") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", null, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: cornerRadius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray || "6 4" }), staticFrameHandles(node, w, h), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-subflow-box") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      const headerHeight = clampNumber(h * 0.28, 26, 38);
      return (
        createElement("g", null, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: cornerRadius, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: headerHeight, rx: cornerRadius, fill: accentColor, stroke: "none" }), createElement("path", { d: `M ${-w / 2} ${-h / 2 + headerHeight} H ${w / 2}`, stroke: staticStroke, strokeWidth: lineWidth }), createElement("rect", { x: -w / 2 + 16, y: -h / 2 + headerHeight + 22, width: w * 0.34, height: h * 0.28, rx: "6", fill: themeGlyphColor("#ffffff", themeMode, "fill"), stroke: accentColor, strokeWidth: "1.5" }), createElement("rect", { x: w / 2 - w * 0.34 - 16, y: h / 2 - h * 0.28 - 16, width: w * 0.34, height: h * 0.28, rx: "6", fill: themeGlyphColor("#ffffff", themeMode, "fill"), stroke: accentColor, strokeWidth: "1.5" }), createElement("path", { d: `M ${-w * 0.08} ${-h * 0.02} H ${w * 0.08}`, stroke: accentColor, strokeWidth: "2", strokeLinecap: "round" }), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-bezier-connector") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const points = staticDrawPointsForNode(node, [{ x: -w / 2, y: h / 4 }, { x: w / 2, y: -h / 4 }]);
      const start = points[0];
      const end = points[points.length - 1];
      const second = points[1] ?? start;
      const previous = points[points.length - 2] ?? start;
      return (
        createElement("g", null, createElement("path", { d: staticConnectorDrawingPath(staticRenderKind, points), fill: "none", stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinecap: "round" }), staticConnectorMarker(node.params.markerStart || "none", start.x, start.y, start.x - second.x, start.y - second.y, staticNumericParam(node, "arrowSize", 10, 4), staticStroke, lineWidth), staticConnectorMarker(node.params.markerEnd || "none", end.x, end.y, end.x - previous.x, end.y - previous.y, staticNumericParam(node, "arrowSize", 10, 4), staticStroke, lineWidth), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-smoothstep-connector") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const points = staticDrawPointsForNode(node, [{ x: -w / 2, y: h / 4 }, { x: w / 2, y: -h / 2 }]);
      const start = points[0];
      const end = points[points.length - 1];
      const second = points[1] ?? start;
      const previous = points[points.length - 2] ?? start;
      return (
        createElement("g", null, createElement("path", { d: staticConnectorDrawingPath(staticRenderKind, points), fill: "none", stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinecap: "round", strokeLinejoin: "round" }), staticConnectorMarker(node.params.markerStart || "none", start.x, start.y, start.x - second.x, start.y - second.y, staticNumericParam(node, "arrowSize", 10, 4), staticStroke, lineWidth), staticConnectorMarker(node.params.markerEnd || "none", end.x, end.y, end.x - previous.x, end.y - previous.y, staticNumericParam(node, "arrowSize", 10, 4), staticStroke, lineWidth), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-self-loop") {
      if (mode === "text") {
        return hasStaticText ? staticShapeText(node, w, h, miniature) : null;
      }
      if (!renderGeometry) {
        return null;
      }
      const endX = w * 0.18;
      const endY = h * 0.2;
      const points = staticDrawPointsForNode(node, [
        { x: -endX, y: endY },
        { x: -w / 2, y: -h * 0.14 },
        { x: 0, y: -h / 2 },
        { x: w / 2, y: -h * 0.14 },
        { x: endX, y: endY }
      ]);
      const start = points[0];
      const second = points[1] ?? start;
      const end = points[points.length - 1];
      const previous = points[points.length - 2] ?? start;
      return (
        createElement("g", null, createElement("path", { d: staticConnectorDrawingPath(staticRenderKind, points), fill: "none", stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray, strokeLinecap: "round" }), staticConnectorMarker(node.params.markerStart || "none", start.x, start.y, start.x - second.x, start.y - second.y, staticNumericParam(node, "arrowSize", 10, 4), staticStroke, lineWidth), staticConnectorMarker(node.params.markerEnd || "arrow", end.x, end.y, end.x - previous.x, end.y - previous.y, staticNumericParam(node, "arrowSize", 10, 4), staticStroke, lineWidth), renderText && hasStaticText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-edge-label") {
      if (mode === "text") {
        return staticShapeText(node, w, h, miniature);
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", { style: staticSymbolShadowStyle(node) }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: h / 2, fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), createElement("path", { d: `M ${-w / 2 - 22} 0 H ${-w / 2} M ${w / 2} 0 H ${w / 2 + 22}`, stroke: accentColor, strokeWidth: Math.max(1, lineWidth), strokeLinecap: "round" }), renderText && staticShapeText(node, w, h, miniature))
      );
    }
    if (staticRenderKind === "static-web") {
      if (mode === "text") {
        return uprightText(node, 0, 12, { fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || "#334155", fontSize: miniature ? 10 : 13, textAnchor: "middle" }, miniature ? "WEB" : staticSymbolTextValue(node, "https://"));
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", null, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: "4", fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: "22", rx: "4", fill: themeGlyphColor("#e2e8f0", themeMode, "fill") }), renderText && uprightText(node, 0, 12, { fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || "#334155", fontSize: miniature ? 10 : 13, textAnchor: "middle" }, miniature ? "WEB" : staticSymbolTextValue(node, "https://")))
      );
    }
    if (["static-date", "static-time", "static-datetime", "static-input"].includes(staticRenderKind)) {
      if (mode === "text") {
        return uprightText(node, -w / 2 + 10, 0, { fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || "#111827", fontSize: miniature ? 11 : Number(node.params.fontSize || 16), dominantBaseline: "middle" }, miniature ? "控件" : staticSymbolTextValue(node, node.name));
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", null, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: "5", fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), renderText && uprightText(node, -w / 2 + 10, 0, { fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || "#111827", fontSize: miniature ? 11 : Number(node.params.fontSize || 16), dominantBaseline: "middle" }, miniature ? "控件" : staticSymbolTextValue(node, node.name)))
      );
    }
    if (staticRenderKind === "static-button") {
      if (mode === "text") {
        return uprightText(node, 0, 0, { fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || "#111827", fontSize: miniature ? 12 : Number(node.params.fontSize || 16), textAnchor: "middle", dominantBaseline: "middle" }, miniature ? "按钮" : staticSymbolTextValue(node, node.name));
      }
      if (!renderGeometry) {
        return null;
      }
      return (
        createElement("g", null, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: "6", fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }), renderText && uprightText(node, 0, 0, { fill: themeGlyphColor(node.params.textColor, themeMode, "stroke") || "#111827", fontSize: miniature ? 12 : Number(node.params.fontSize || 16), textAnchor: "middle", dominantBaseline: "middle" }, miniature ? "按钮" : staticSymbolTextValue(node, node.name)))
      );
    }
    return renderGeometry ? createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: "4", fill: staticFill, stroke: staticStroke, strokeWidth: lineWidth, strokeDasharray: dashArray }) : null;
  }

  if (glyphVariant === "ac-generator" || glyphVariant === "dc-generator") {
    const radius = miniature ? 15 : Math.min(w, h) * 0.37;
    const markerTextSize = miniature ? 7 : 10;
    const symbolY = miniature ? 2 : 1;
    const markerText = glyphVariant === "ac-generator" ? "AC" : "DC";
    if (mode === "text") {
      return uprightText(node, radius + 9, -radius * 0.42, { fill: stroke, stroke: "none", fontSize: markerTextSize, fontWeight: "800", textAnchor: "middle" }, markerText);
    }
    if (!renderGeometry) {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("circle", { cx: "0", cy: "0", r: radius, fill }), glyphVariant === "ac-generator" ? (
          createElement(Fragment, null, createElement("path", { d: `M ${-radius * 0.58} ${symbolY} C ${-radius * 0.35} ${symbolY - radius * 0.42}, ${-radius * 0.12} ${symbolY - radius * 0.42}, 0 ${symbolY} C ${radius * 0.14} ${symbolY + radius * 0.42}, ${radius * 0.38} ${symbolY + radius * 0.42}, ${radius * 0.6} ${symbolY}` }), renderText && uprightText(node, radius + 9, -radius * 0.42, { fill: stroke, stroke: "none", fontSize: markerTextSize, fontWeight: "800", textAnchor: "middle" }, "AC"))
        ) : (
          createElement(Fragment, null, createElement("path", { d: `M ${-radius * 0.58} ${symbolY - radius * 0.18} H ${radius * 0.58} M ${-radius * 0.42} ${symbolY + radius * 0.28} H ${radius * 0.42} M ${radius * 0.24} ${symbolY + radius * 0.12} V ${symbolY + radius * 0.44}` }), renderText && uprightText(node, radius + 9, -radius * 0.42, { fill: stroke, stroke: "none", fontSize: markerTextSize, fontWeight: "800", textAnchor: "middle" }, "DC"))
        ), createElement("path", { d: `M ${radius * 0.58} ${-radius * 0.76} L ${radius * 0.96} ${-radius * 0.76} L ${radius * 0.72} ${-radius * 0.28} L ${radius * 1.08} ${-radius * 0.28}` }))
    );
  }

  if (glyphVariant === "ac-shunt-capacitor" || glyphVariant === "ac-shunt-reactor") {
    if (mode === "text") {
      return null;
    }
    const anchor = node.terminals[0]?.anchor ?? { x: 0, y: -0.5 };
    const terminalRotation = Math.abs(anchor.x) > Math.abs(anchor.y)
      ? (anchor.x > 0 ? 90 : -90)
      : (anchor.y > 0 ? 180 : 0);
    const extent = Math.min(w, h);
    const terminalY = -extent / 2;
    const groundY = extent / 2 - 5;
    const symbolStrokeWidth = miniature ? 2.2 : 2.8;
    return (
      createElement("g", { className: `ac-shunt-compensator-glyph ${glyphVariant}`, transform: `rotate(${terminalRotation})`, fill: "none", stroke, strokeWidth: symbolStrokeWidth, strokeLinecap: "round", strokeLinejoin: "round" }, glyphVariant === "ac-shunt-capacitor" ? (
          createElement(Fragment, null, createElement("path", { d: `M 0 ${terminalY} V -8 M -14 -8 H 14 M -14 0 H 14 M 0 0 V ${groundY - 8}` }))
        ) : (
          createElement("path", { className: "ac-reactor-coil", d: `M 0 ${terminalY} V -7 M 0 -7 H -18 C -18 -17 -10 -25 0 -25 C 10 -25 18 -17 18 -7 C 18 3 10 11 0 11 V ${groundY - 8}` })
        ), createElement("path", { d: `M -13 ${groundY - 8} H 13 M -9 ${groundY - 3} H 9 M -4 ${groundY + 2} H 4` }))
    );
  }

  if (glyphVariant === "ac-series-capacitor" || glyphVariant === "ac-series-reactor") {
    if (mode === "text") {
      return null;
    }
    const left = -w / 2;
    const right = w / 2;
    const symbolStrokeWidth = miniature ? 2.4 : 3;
    return (
      createElement("g", { className: `ac-series-compensator-glyph ${glyphVariant}`, fill: "none", stroke, strokeWidth: symbolStrokeWidth, strokeLinecap: "round", strokeLinejoin: "round" }, glyphVariant === "ac-series-capacitor" ? (
          createElement("path", { d: `M ${left} 0 H -7 M -7 -15 V 15 M 7 -15 V 15 M 7 0 H ${right}` })
        ) : (
          createElement("g", { transform: "rotate(-90)" }, createElement("path", { className: "ac-reactor-coil", d: `M 0 ${left} V -7 M 0 -7 H -18 C -18 -17 -10 -25 0 -25 C 10 -25 18 -17 18 -7 C 18 3 10 11 0 11 V ${right}` }))
        ))
    );
  }

  if (glyphVariant === "battery-storage") {
    if (mode === "text") {
      return null;
    }
    const bodyWidth = miniature ? 34 : Math.min(w * 0.68, 56);
    const bodyHeight = miniature ? 20 : Math.min(h * 0.58, 32);
    const capWidth = miniature ? 4 : 6;
    const capHeight = bodyHeight * 0.44;
    const cellGap = bodyWidth / 6;
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("rect", { x: -bodyWidth / 2, y: -bodyHeight / 2, width: bodyWidth, height: bodyHeight, rx: "4", fill }), createElement("rect", { x: bodyWidth / 2, y: -capHeight / 2, width: capWidth, height: capHeight, rx: "1.5", fill }), createElement("path", { d: `M ${-bodyWidth / 2 + cellGap * 2} ${-bodyHeight / 2 + 5} V ${bodyHeight / 2 - 5}` }), createElement("path", { d: `M ${-bodyWidth / 2 + cellGap * 4} ${-bodyHeight / 2 + 5} V ${bodyHeight / 2 - 5}` }), createElement("path", { d: `M ${-bodyWidth / 2 + 7} 0 H ${-bodyWidth / 2 + 15} M ${bodyWidth / 2 - 15} 0 H ${bodyWidth / 2 - 7} M ${bodyWidth / 2 - 11} -4 V 4` }))
    );
  }

  if (glyphVariant === "hydrogen-source") {
    const radius = miniature ? 15 : Math.min(w, h) * 0.35;
    if (mode === "text") {
      return uprightText(node, 0, 1, { fill: stroke, stroke: "none", fontSize: miniature ? 9 : 13, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2");
    }
    if (!renderGeometry) {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("circle", { cx: "0", cy: "0", r: radius, fill }), renderText && uprightText(node, 0, 1, { fill: stroke, stroke: "none", fontSize: miniature ? 9 : 13, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2"), createElement("path", { d: `M ${radius * 0.8} ${-radius * 0.65} H ${radius * 1.22} M ${radius * 1.02} ${-radius * 0.85} L ${radius * 1.22} ${-radius * 0.65} L ${radius * 1.02} ${-radius * 0.45}` }))
    );
  }

  if (glyphVariant === "hydrogen-load") {
    if (mode === "text") {
      return uprightText(node, 0, miniature ? -2 : -3, { fill: stroke, stroke: "none", fontSize: miniature ? 11 : 18, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2");
    }
    if (!renderGeometry) {
      return null;
    }
    const bodyWidth = (w * 2) / 9;
    const bodyHeight = (h * 2) / 9;
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("path", { d: `M ${-bodyWidth} ${-bodyHeight} L ${bodyWidth} ${-bodyHeight} L 0 ${bodyHeight} Z`, fill }), renderText && uprightText(node, 0, miniature ? -2 : -3, { fill: stroke, stroke: "none", fontSize: miniature ? 11 : 18, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2"))
    );
  }

  if (
    glyphVariant === "hydrogen-electrolyzer" ||
    glyphVariant === "ac-hydrogen-electrolyzer" ||
    glyphVariant === "dc-hydrogen-electrolyzer"
  ) {
    if (mode === "text") {
      return uprightText(node, 11, 1, { fill: stroke, stroke: "none", fontSize: miniature ? 9 : 13, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2");
    }
    if (!renderGeometry) {
      return null;
    }
    const electrolyzerClass =
      glyphVariant === "ac-hydrogen-electrolyzer"
        ? "ac-electrolyzer-glyph"
        : glyphVariant === "dc-hydrogen-electrolyzer"
          ? "dc-electrolyzer-glyph"
          : "hydrogen-electrolyzer-glyph";
    return (
      createElement("g", { className: electrolyzerClass, fill: "none", stroke, strokeWidth: "2.3", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("rect", { x: -w / 2 + 6, y: -h / 2 + 5, width: w - 12, height: h - 10, rx: "6", fill }), createElement("path", { d: "M -24 0 H -12 M 12 0 H 24" }), glyphVariant === "ac-hydrogen-electrolyzer" && (
          createElement("path", { className: "ac-wave-marker", d: "M -29 -13 C -25 -19 -20 -19 -16 -13 S -7 -7 -3 -13" })
        ), glyphVariant === "dc-hydrogen-electrolyzer" && (
          createElement("g", { className: "dc-battery-marker" }, createElement("rect", { x: "-32", y: "-18", width: "20", height: "12", rx: "2" }), createElement("path", { d: "M -10 -14 H -7" }), createElement("path", { d: "M -28 -12 H -24 M -26 -14 V -10 M -20 -12 H -15" }))
        ), createElement("path", { d: "M -7 -12 L -1 -2 H -7 L -1 12" }), renderText && uprightText(node, 11, 1, { fill: stroke, stroke: "none", fontSize: miniature ? 9 : 13, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2"))
    );
  }

  if (
    glyphVariant === "hydrogen-fuel-cell" ||
    glyphVariant === "ac-hydrogen-fuel-cell" ||
    glyphVariant === "dc-hydrogen-fuel-cell"
  ) {
    if (mode === "text") {
      return uprightText(node, -20, -12, { fill: stroke, stroke: "none", fontSize: miniature ? 7 : 10, fontWeight: "800", textAnchor: "middle" }, "H2");
    }
    if (!renderGeometry) {
      return null;
    }
    const fuelCellClass =
      glyphVariant === "ac-hydrogen-fuel-cell"
        ? "ac-fuel-cell-glyph"
        : glyphVariant === "dc-hydrogen-fuel-cell"
          ? "dc-fuel-cell-glyph"
          : "hydrogen-fuel-cell-glyph";
    return (
      createElement("g", { className: fuelCellClass, fill: "none", stroke, strokeWidth: "2.3", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("rect", { x: -w / 2 + 7, y: -h / 2 + 6, width: w - 14, height: h - 12, rx: "6", fill }), createElement("path", { d: "M -24 0 H -12 M 12 0 H 24" }), glyphVariant === "ac-hydrogen-fuel-cell" && (
          createElement("path", { className: "fuel-cell-ac-wave-marker", d: "M -35 -13 C -31 -19 -26 -19 -22 -13 S -13 -7 -9 -13" })
        ), glyphVariant === "dc-hydrogen-fuel-cell" && (
          createElement("g", { className: "fuel-cell-dc-battery-marker" }, createElement("rect", { x: "-36", y: "-18", width: "20", height: "12", rx: "2" }), createElement("path", { d: "M -14 -14 H -11" }), createElement("path", { d: "M -32 -12 H -28 M -30 -14 V -10 M -24 -12 H -19" }))
        ), createElement("path", { d: "M -10 -10 H 8 M -10 0 H 8 M -10 10 H 8" }), createElement("path", { d: "M 13 -8 L 20 0 L 13 8" }), renderText && uprightText(node, -20, -12, { fill: stroke, stroke: "none", fontSize: miniature ? 7 : 10, fontWeight: "800", textAnchor: "middle" }, "H2"))
    );
  }

  if (glyphVariant === "hydrogen-storage") {
    if (mode === "text") {
      return uprightText(node, 0, 4, { fill: stroke, stroke: "none", fontSize: miniature ? 9 : 13, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2");
    }
    if (!renderGeometry) {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("path", { d: `M ${-w / 2 + 10} ${-h / 4} C ${-w / 3} ${-h / 2}, ${w / 3} ${-h / 2}, ${w / 2 - 10} ${-h / 4} V ${h / 4} C ${w / 3} ${h / 2}, ${-w / 3} ${h / 2}, ${-w / 2 + 10} ${h / 4} Z`, fill }), createElement("path", { d: `M ${-w / 2 + 10} ${-h / 4} C ${-w / 3} 0, ${w / 3} 0, ${w / 2 - 10} ${-h / 4}` }), renderText && uprightText(node, 0, 4, { fill: stroke, stroke: "none", fontSize: miniature ? 9 : 13, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2"))
    );
  }

  if (glyphVariant === "hydrogen-storage-horizontal") {
    if (mode === "text") {
      return uprightText(node, 0, 4, { fill: stroke, stroke: "none", fontSize: miniature ? 9 : 13, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2");
    }
    if (!renderGeometry) {
      return null;
    }
    const radius = Math.min(h / 2, w / 4);
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: radius, fill }), createElement("path", { d: `M ${-w / 2 + radius} ${-h / 2} C ${-w / 2 + radius * 0.35} ${-h / 2} ${-w / 2} ${-h / 4} ${-w / 2} 0 C ${-w / 2} ${h / 4} ${-w / 2 + radius * 0.35} ${h / 2} ${-w / 2 + radius} ${h / 2}` }), createElement("path", { d: `M ${w / 2 - radius} ${-h / 2} C ${w / 2 - radius * 0.35} ${-h / 2} ${w / 2} ${-h / 4} ${w / 2} 0 C ${w / 2} ${h / 4} ${w / 2 - radius * 0.35} ${h / 2} ${w / 2 - radius} ${h / 2}` }), createElement("path", { d: `M ${-w / 2 + radius + 8} ${-h / 4} H ${w / 2 - radius - 8} M ${-w / 2 + radius + 8} ${h / 4} H ${w / 2 - radius - 8}`, opacity: "0.7" }), renderText && uprightText(node, 0, 4, { fill: stroke, stroke: "none", fontSize: miniature ? 9 : 13, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2"))
    );
  }

  if (glyphVariant === "hydrogen-storage-container") {
    if (mode === "text") {
      return uprightText(node, 0, 4, { fill: stroke, stroke: "none", fontSize: miniature ? 8 : 12, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2");
    }
    if (!renderGeometry) {
      return null;
    }
    const innerLeft = -w / 2 + 9;
    const innerRight = w / 2 - 9;
    const tankTop = -h / 2 + 14;
    const tankGap = miniature ? 8 : 10;
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: "2", fill }), createElement("path", { d: `M ${-w / 2 + 8} ${-h / 2} V ${h / 2} M ${w / 2 - 8} ${-h / 2} V ${h / 2}` }), createElement("path", { d: `M ${innerLeft} ${tankTop} H ${innerRight} M ${innerLeft} ${tankTop + tankGap} H ${innerRight} M ${innerLeft} ${tankTop + tankGap * 2} H ${innerRight}` }), createElement("path", { d: `M ${-w / 2 + 18} ${-h / 2 + 8} V ${h / 2 - 8} M ${w / 2 - 18} ${-h / 2 + 8} V ${h / 2 - 8}`, opacity: "0.65" }), renderText && uprightText(node, 0, h / 2 - (miniature ? 9 : 12), { fill: stroke, stroke: "none", fontSize: miniature ? 7 : 10, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, "H2"))
    );
  }

  if (glyphVariant === "hydrogen-bus") {
    if (mode === "text") {
      return null;
    }
    return renderBusGlyphRect(w, h, stroke, glyphScaleX, glyphScaleY);
  }

  if (glyphVariant === "hydrogen-pipeline") {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.8", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("line", { x1: -w / 2 + 8, y1: "-5", x2: w / 2 - 8, y2: "-5" }), createElement("line", { x1: -w / 2 + 8, y1: "5", x2: w / 2 - 8, y2: "5" }), createElement("path", { d: "M -20 -10 V 10 M 0 -10 V 10 M 20 -10 V 10", strokeWidth: "1.6" }))
    );
  }

  if (glyphVariant === "hydrogen-compressor") {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("circle", { cx: "0", cy: "0", r: miniature ? 15 : 20, fill }), createElement("path", { d: "M -24 0 H -9 M 10 0 H 24" }), createElement("path", { d: "M -5 -10 L 10 0 L -5 10 Z", fill }))
    );
  }

  if (glyphVariant === "hydrogen-regulator" || glyphVariant === "hydrogen-valve") {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("path", { d: "M -28 0 H -12 M 12 0 H 28" }), createElement("path", { d: "M -12 -12 L 0 0 L -12 12 Z M 12 -12 L 0 0 L 12 12 Z", fill }), glyphVariant === "hydrogen-regulator" ? createElement("path", { d: "M 0 -20 V -8 M -6 -14 H 6 M -5 10 H 5" }) : createElement("path", { d: "M 0 -18 V -3 M -8 -18 H 8" }))
    );
  }

  if (
    glyphVariant === "heat-boiler" ||
    glyphVariant === "single-heat-boiler" ||
    glyphVariant === "two-port-heat-boiler" ||
    glyphVariant === "heat-source" ||
    glyphVariant === "single-heat-source" ||
    glyphVariant === "two-port-heat-source"
  ) {
    if (mode === "text") {
      return null;
    }
    const isSourceGlyph = glyphVariant === "heat-source" || glyphVariant === "single-heat-source" || glyphVariant === "two-port-heat-source";
    const isTwoPortGlyph = glyphVariant === "two-port-heat-boiler" || glyphVariant === "two-port-heat-source";
    const heatGlyphClass =
      glyphVariant === "two-port-heat-boiler"
        ? "two-port-heat-boiler-glyph"
        : glyphVariant === "two-port-heat-source"
          ? "two-port-heat-source-glyph"
          : isSourceGlyph
            ? "single-heat-source-glyph"
            : "single-heat-boiler-glyph";
    const bodyWidth = miniature ? 34 : Math.min(w * 0.66, 58);
    const bodyHeight = miniature ? 26 : Math.min(h * 0.66, 40);
    const sourceRadius = miniature ? 15 : Math.min(w, h) * 0.27;
    return (
      createElement("g", { className: heatGlyphClass, fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, isSourceGlyph ? (
          createElement("circle", { cx: "0", cy: "2", r: sourceRadius, fill })
        ) : (
          createElement("rect", { x: -bodyWidth / 2, y: -bodyHeight / 2 + 5, width: bodyWidth, height: bodyHeight, rx: "6", fill })
        ), createElement("path", { d: "M -8 2 C -16 -8 -2 -13 -6 -24 C 4 -17 13 -10 6 2 C 3 8 -4 8 -8 2 Z", fill }), isSourceGlyph ? createElement("path", { d: "M -11 16 H 11" }) : createElement("path", { d: "M -18 18 H 18" }), isTwoPortGlyph ? (
          createElement(Fragment, null, createElement("path", { className: "two-port-heat-flow-marker", d: "M -30 -12 H -18 M -25 -16 L -31 -12 L -25 -8" }), createElement("path", { className: "two-port-heat-return-marker", d: "M 18 12 H 30 M 25 8 L 19 12 L 25 16" }))
        ) : (
          createElement("path", { d: "M 20 -8 H 30 M 26 -12 L 31 -8 L 26 -4" })
        ))
    );
  }

  if (
    glyphVariant === "heat-electric-heater" ||
    glyphVariant === "ac-heat-electric-heater" ||
    glyphVariant === "ac-two-port-heat-electric-heater" ||
    glyphVariant === "dc-heat-electric-heater" ||
    glyphVariant === "dc-two-port-heat-electric-heater"
  ) {
    if (mode === "text") {
      return null;
    }
    const isAcHeater = glyphVariant === "ac-heat-electric-heater" || glyphVariant === "ac-two-port-heat-electric-heater";
    const isDcHeater = glyphVariant === "dc-heat-electric-heater" || glyphVariant === "dc-two-port-heat-electric-heater";
    const isTwoPortHeater = glyphVariant === "ac-two-port-heat-electric-heater" || glyphVariant === "dc-two-port-heat-electric-heater";
    const heaterClass =
      glyphVariant === "ac-heat-electric-heater"
        ? "ac-heat-electric-heater-glyph"
        : glyphVariant === "ac-two-port-heat-electric-heater"
          ? "ac-two-port-heat-electric-heater-glyph"
          : glyphVariant === "dc-heat-electric-heater"
            ? "dc-heat-electric-heater-glyph"
            : glyphVariant === "dc-two-port-heat-electric-heater"
              ? "dc-two-port-heat-electric-heater-glyph"
              : "heat-electric-heater-glyph";
    const heaterPortY = miniature ? 13 : h * 0.25;
    return (
      createElement("g", { className: heaterClass, fill: "none", stroke, strokeWidth: "2.3", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("rect", { x: -w / 2 + 7, y: -h / 2 + 6, width: w - 14, height: h - 12, rx: "6", fill }), createElement("path", { d: "M -28 0 H -16 M 16 0 H 28" }), isAcHeater && createElement("path", { className: "heater-ac-wave-marker", d: "M -36 -14 C -32 -20 -27 -20 -23 -14 S -14 -8 -10 -14" }), isDcHeater && (
          createElement("g", { className: "heater-dc-battery-marker" }, createElement("rect", { x: "-37", y: "-19", width: "20", height: "12", rx: "2" }), createElement("path", { d: "M -15 -15 H -12" }), createElement("path", { d: "M -33 -13 H -29 M -31 -15 V -11 M -25 -13 H -20" }))
        ), createElement("path", { d: "M -8 -13 L -1 -2 H -8 L -1 13" }), createElement("path", { d: "M 9 -12 C 15 -7 15 -2 9 3 C 15 8 15 13 9 18" }), isTwoPortHeater ? (
          createElement("g", { className: "heater-two-port-heat-marker" }, createElement("path", { className: "heater-two-port-supply-marker", d: `M 23 ${-heaterPortY} H 34 M 29 ${-heaterPortY - 4} L 35 ${-heaterPortY} L 29 ${-heaterPortY + 4}` }), createElement("path", { className: "heater-two-port-return-marker", d: `M 23 ${heaterPortY} H 34 M 29 ${heaterPortY - 4} L 23 ${heaterPortY} L 29 ${heaterPortY + 4}` }))
        ) : (
          createElement("path", { d: "M 25 -11 H 34 M 30 -15 L 35 -11 L 30 -7" })
        ))
    );
  }

  if (glyphVariant === "heat-exchanger-two" || glyphVariant === "heat-exchanger-three" || glyphVariant === "heat-exchanger-four") {
    const exchangerKind = glyphVariant === "heat-exchanger-two" ? "two" : glyphVariant === "heat-exchanger-three" ? "three" : "four";
    const tag = exchangerKind === "two" ? "2" : exchangerKind === "three" ? "3" : "4";
    if (mode === "text") {
      return uprightText(node, 0, miniature ? 15 : 23, { fill: stroke, stroke: "none", fontSize: miniature ? 7 : 10, fontWeight: "800", textAnchor: "middle" }, `${tag}P`);
    }
    if (!renderGeometry) {
      return null;
    }
    const coilRadius = miniature ? 10 : 16;
    const branchY = miniature ? 11 : h * 0.25;
    return (
      createElement("g", { className: `heat-exchanger-${exchangerKind}-glyph`, fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("circle", { cx: "-13", cy: "0", r: coilRadius, fill }), createElement("circle", { cx: "13", cy: "0", r: coilRadius, fill }), exchangerKind === "two" && createElement("path", { d: "M -28 0 H -23 M 23 0 H 28" }), exchangerKind === "three" && (
          createElement(Fragment, null, createElement("path", { d: "M -30 0 H -23" }), createElement("path", { className: "three-port-heat-exchanger-branch", d: `M 23 0 H 30 V ${-branchY} H 36 M 30 0 V ${branchY} H 36` }), createElement("path", { className: "three-port-heat-exchanger-supply-arrow", d: `M 31 ${-branchY} H 38 M 32 ${-branchY - 4} L 38 ${-branchY} L 32 ${-branchY + 4}` }), createElement("path", { className: "three-port-heat-exchanger-return-arrow", d: `M 31 ${branchY} H 38 M 34 ${branchY - 4} L 28 ${branchY} L 34 ${branchY + 4}` }))
        ), exchangerKind === "four" && (
          createElement(Fragment, null, createElement("path", { className: "four-port-heat-exchanger-left-branch", d: `M -23 0 H -30 V ${-branchY} H -36 M -30 0 V ${branchY} H -36` }), createElement("path", { className: "four-port-heat-exchanger-right-branch", d: `M 23 0 H 30 V ${-branchY} H 36 M 30 0 V ${branchY} H 36` }), createElement("path", { className: "four-port-heat-exchanger-left-supply-arrow", d: `M -38 ${-branchY} H -31 M -37 ${-branchY - 4} L -31 ${-branchY} L -37 ${-branchY + 4}` }), createElement("path", { className: "four-port-heat-exchanger-left-return-arrow", d: `M -31 ${branchY} H -38 M -32 ${branchY - 4} L -38 ${branchY} L -32 ${branchY + 4}` }), createElement("path", { className: "four-port-heat-exchanger-right-supply-arrow", d: `M 31 ${-branchY} H 38 M 32 ${-branchY - 4} L 38 ${-branchY} L 32 ${-branchY + 4}` }), createElement("path", { className: "four-port-heat-exchanger-right-return-arrow", d: `M 31 ${branchY} H 38 M 34 ${branchY - 4} L 28 ${branchY} L 34 ${branchY + 4}` }))
        ), createElement("path", { d: "M -15 -9 C -6 -3 -22 3 -13 9 M 15 -9 C 6 -3 22 3 13 9" }), renderText && uprightText(node, 0, miniature ? 15 : 23, { fill: stroke, stroke: "none", fontSize: miniature ? 7 : 10, fontWeight: "800", textAnchor: "middle" }, `${tag}P`))
    );
  }

  if (glyphVariant === "heat-storage") {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("path", { d: `M ${-w / 2 + 10} ${-h / 4} C ${-w / 3} ${-h / 2}, ${w / 3} ${-h / 2}, ${w / 2 - 10} ${-h / 4} V ${h / 4} C ${w / 3} ${h / 2}, ${-w / 3} ${h / 2}, ${-w / 2 + 10} ${h / 4} Z`, fill }), createElement("path", { d: `M ${-w / 2 + 10} ${-h / 4} C ${-w / 3} 0, ${w / 3} 0, ${w / 2 - 10} ${-h / 4}` }), createElement("path", { d: "M -10 -1 C -4 4 -4 9 -10 14 M 3 -1 C 9 4 9 9 3 14" }))
    );
  }

  if (glyphVariant === "heat-load" || glyphVariant === "single-heat-load" || glyphVariant === "two-port-heat-load") {
    if (mode === "text") {
      return null;
    }
    const isTwoPortLoad = glyphVariant === "two-port-heat-load";
    const loadClass =
      glyphVariant === "two-port-heat-load"
        ? "two-port-heat-load-glyph"
        : glyphVariant === "single-heat-load"
          ? "single-heat-load-glyph"
          : "heat-load-glyph";
    const singleBodyWidth = (w * 2) / 9;
    const singleBodyHeight = (h * 2) / 9;
    const twoPortBodyWidth = (w - 20) * 2 / 3;
    const twoPortBodyHeight = (h - 16) * 2 / 3;
    return (
      createElement("g", { className: loadClass, fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, isTwoPortLoad ? (
          createElement("rect", { x: -twoPortBodyWidth / 2, y: -twoPortBodyHeight / 2, width: twoPortBodyWidth, height: twoPortBodyHeight, rx: "5", fill })
        ) : (
          createElement("path", { d: `M ${-singleBodyWidth} ${-singleBodyHeight} L ${singleBodyWidth} ${-singleBodyHeight} L 0 ${singleBodyHeight} Z`, fill })
        ), createElement("path", { d: "M -9 -4 H 9 M -7 2 H 7 M -5 8 H 5" }), isTwoPortLoad ? (
          createElement("path", { className: "heat-load-two-port-marker", d: "M -30 -13 H -17 M -23 -17 L -17 -13 L -23 -9 M 17 13 H 30 M 24 9 L 31 13 L 24 17" })
        ) : (
          createElement("path", { className: "heat-load-single-marker", d: "M 20 -18 V -6 M 15 -11 L 20 -6 L 25 -11" })
        ))
    );
  }

  if (glyphVariant === "heat-bus") {
    if (mode === "text") {
      return null;
    }
    return renderBusGlyphRect(w, h, stroke, glyphScaleX, glyphScaleY);
  }

  if (glyphVariant === "heat-pipeline") {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.8", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("line", { x1: -w / 2 + 8, y1: "-5", x2: w / 2 - 8, y2: "-5" }), createElement("line", { x1: -w / 2 + 8, y1: "5", x2: w / 2 - 8, y2: "5" }), createElement("path", { d: "M -24 0 C -18 -8 -12 8 -6 0 C 0 -8 6 8 12 0 C 18 -8 24 8 30 0", strokeWidth: "1.6" }))
    );
  }

  if (glyphVariant === "heat-pump") {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("circle", { cx: "0", cy: "0", r: miniature ? 15 : 20, fill }), createElement("path", { d: "M -24 0 H -10 M 10 0 H 24" }), createElement("path", { d: "M -5 -11 L 12 0 L -5 11 Z", fill }), createElement("path", { d: "M -3 -15 C 5 -20 15 -13 15 -4" }))
    );
  }

  if (glyphVariant === "heat-valve") {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("path", { d: "M -28 0 H -12 M 12 0 H 28" }), createElement("path", { d: "M -12 -12 L 0 0 L -12 12 Z M 12 -12 L 0 0 L 12 12 Z", fill }), createElement("path", { d: "M 0 -18 V -3 M -8 -18 H 8" }))
    );
  }

  if (node.kind.includes("wind-source")) {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: themeGlyphColor(fill, themeMode, "fill"), stroke, strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("circle", { cx: "0", cy: "0", r: miniature ? 4 : 6 }), createElement("path", { d: "M 0 0 L 0 -18 M 0 0 L 16 10 M 0 0 L -16 10" }), createElement("path", { d: "M 0 6 V 22" }))
    );
  }

  if (node.kind.includes("pv-source")) {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: themeGlyphColor(fill, themeMode, "fill"), stroke, strokeWidth: "2.2", strokeLinejoin: "round" }, createElement("path", { d: "M -22 -12 H 22 V 14 H -22 Z" }), createElement("path", { d: "M -7 -12 V 14 M 8 -12 V 14 M -22 1 H 22" }), createElement("path", { d: "M 0 -22 V -17 M -18 -20 L -14 -16 M 18 -20 L 14 -16" }))
    );
  }

  if (node.kind.includes("diesel-source")) {
    if (mode === "text") {
      return null;
    }
    const bodyWidth = miniature ? 36 : Math.min(w * 0.7, 56);
    const bodyHeight = miniature ? 22 : Math.min(h * 0.58, 32);
    const bodyX = -bodyWidth / 2;
    const bodyY = -bodyHeight / 2 + 4;
    const wheelRadius = miniature ? 5 : 7;
    const exhaustX = bodyX + bodyWidth - 9;
    const exhaustTop = bodyY - (miniature ? 10 : 14);
    return (
      createElement("g", { className: "diesel-source-glyph", fill: "none", stroke, strokeWidth: "2.3", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("rect", { x: bodyX, y: bodyY, width: bodyWidth, height: bodyHeight, rx: "5", fill }), createElement("circle", { cx: bodyX + 11, cy: bodyY + bodyHeight / 2, r: wheelRadius, fill }), createElement("path", { d: `M ${bodyX + 22} ${bodyY + 7} H ${bodyX + bodyWidth - 10} M ${bodyX + 22} ${bodyY + bodyHeight - 7} H ${bodyX + bodyWidth - 14}` }), createElement("path", { d: `M ${bodyX + 7} ${bodyY + bodyHeight} V ${bodyY + bodyHeight + 6} H ${bodyX + bodyWidth - 6} V ${bodyY + bodyHeight}` }), createElement("path", { d: `M ${exhaustX} ${bodyY} V ${exhaustTop} H ${exhaustX + 8}` }), createElement("path", { d: `M ${exhaustX + 8} ${exhaustTop - 2} C ${exhaustX + 13} ${exhaustTop - 8}, ${exhaustX + 20} ${exhaustTop - 7}, ${exhaustX + 23} ${exhaustTop - 13}`, strokeWidth: "1.6" }), createElement("path", { d: `M ${bodyX + bodyWidth / 2 - 3} ${bodyY - 4} L ${bodyX + bodyWidth / 2 + 7} ${bodyY - 4} L ${bodyX + bodyWidth / 2 + 1} ${bodyY + 8} H ${bodyX + bodyWidth / 2 + 10} L ${bodyX + bodyWidth / 2 - 4} ${bodyY + bodyHeight - 5} L ${bodyX + bodyWidth / 2 + 1} ${bodyY + 8} H ${bodyX + bodyWidth / 2 - 7} Z`, fill }))
    );
  }

  if (node.kind.includes("thermal-source")) {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill, stroke, strokeWidth: "2.3", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("path", { d: "M -20 18 H 20 V -4 L 8 4 V -4 L -4 4 V -4 L -20 8 Z" }), createElement("path", { d: "M -6 -12 C -12 -22 6 -22 0 -32 M 10 -12 C 4 -22 22 -22 16 -32", fill: "none" }))
    );
  }

  if (node.kind.includes("hydro-source")) {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("path", { d: "M -20 -12 C -8 -24 8 -24 20 -12 C 12 10 4 20 0 22 C -4 20 -12 10 -20 -12 Z", fill }), createElement("path", { d: "M -16 6 C -8 0 -2 12 6 6 C 12 1 15 5 18 8" }))
    );
  }

  if (node.kind.includes("nuclear-source")) {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { fill: themeGlyphColor(fill, themeMode, "fill"), stroke, strokeWidth: "2.2" }, createElement("circle", { cx: "0", cy: "0", r: miniature ? 16 : 22 }), createElement("ellipse", { cx: "0", cy: "0", rx: "6", ry: "20", fill: "none", transform: "rotate(0)" }), createElement("ellipse", { cx: "0", cy: "0", rx: "6", ry: "20", fill: "none", transform: "rotate(60)" }), createElement("ellipse", { cx: "0", cy: "0", rx: "6", ry: "20", fill: "none", transform: "rotate(120)" }), createElement("circle", { cx: "0", cy: "0", r: "3", fill: stroke }))
    );
  }

  if (node.kind.includes("bus")) {
    if (mode === "text") {
      return null;
    }
    return renderBusGlyphRect(w, h, stroke, glyphScaleX, glyphScaleY);
  }

  if (glyphVariant === "ac-line") {
    if (mode === "text") {
      return null;
    }
    const left = -w / 2 + 8;
    const right = w / 2 - 8;
    const symbolWidth = Math.min(Math.max(w - 24, 34), miniature ? 36 : 54);
    const symbolLeft = -symbolWidth / 2;
    const resistorWidth = symbolWidth * 0.34;
    const resistorLeft = symbolLeft;
    const resistorRight = resistorLeft + resistorWidth;
    const coilGap = 4;
    const coilStart = resistorRight + coilGap;
    const coilEnd = symbolLeft + symbolWidth;
    const loopWidth = (coilEnd - coilStart) / 3;
    const resistorHeight = miniature ? 9 : 12;
    const coilHeight = miniature ? 8 : 11;
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "3.6", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("line", { x1: left, y1: "0", x2: resistorLeft, y2: "0" }), createElement("rect", { x: resistorLeft, y: -resistorHeight / 2, width: resistorWidth, height: resistorHeight, rx: "1.5" }), createElement("line", { x1: resistorRight, y1: "0", x2: coilStart, y2: "0" }), createElement("path", { d: [
            `M ${coilStart} 0`,
            `C ${coilStart + loopWidth * 0.25} ${-coilHeight} ${coilStart + loopWidth * 0.75} ${-coilHeight} ${coilStart + loopWidth} 0`,
            `C ${coilStart + loopWidth * 1.25} ${-coilHeight} ${coilStart + loopWidth * 1.75} ${-coilHeight} ${coilStart + loopWidth * 2} 0`,
            `C ${coilStart + loopWidth * 2.25} ${-coilHeight} ${coilStart + loopWidth * 2.75} ${-coilHeight} ${coilEnd} 0`
          ].join(" ") }), createElement("line", { x1: coilEnd, y1: "0", x2: right, y2: "0" }))
    );
  }

  if (glyphVariant === "dc-line") {
    if (mode === "text") {
      return null;
    }
    const left = -w / 2 + 8;
    const right = w / 2 - 8;
    const resistorWidth = Math.min(Math.max(w * 0.32, 20), miniature ? 22 : 34);
    const resistorLeft = -resistorWidth / 2;
    const resistorHeight = miniature ? 9 : 12;
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "3.6", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("line", { x1: left, y1: "0", x2: resistorLeft, y2: "0" }), createElement("rect", { x: resistorLeft, y: -resistorHeight / 2, width: resistorWidth, height: resistorHeight, rx: "1.5" }), createElement("line", { x1: resistorWidth / 2, y1: "0", x2: right, y2: "0" }))
    );
  }

  if (glyphVariant === "line") {
    if (mode === "text") {
      return null;
    }
    return (
      createElement("g", { stroke, strokeWidth: "4", strokeLinecap: "round" }, createElement("line", { x1: -w / 2 + 8, y1: "0", x2: w / 2 - 8, y2: "0" }), createElement("line", { x1: -w / 4, y1: "-10", x2: w / 4, y2: "10" }))
    );
  }

  if (isThreeWindingTransformerKind(node.kind)) {
    if (mode === "text") {
      return null;
    }
    const hasNeutralTerminal = isThreeWindingNeutralTransformerKind(node.kind);
    const windingRadius = miniature ? 9 : hasNeutralTerminal ? 14 : 15;
    const topY = miniature ? -5 : -8;
    // 三个等半径绕组按等边三角形布置：三对圆心距离相同，故三处交叠区域大小一致。
    const sideX = miniature ? 8 : 13;
    const bottomY = topY + Math.sqrt(3) * sideX;
    const neutralLeadTop = topY - windingRadius - (miniature ? 6 : 20);
    const windingColors = node.terminals.slice(0, 3).map((t) =>
      terminalPaint(t, getTerminalDisplayColor(node, t, colorDisplayMode, colorPalette, themeMode))
    );
    return (
      createElement("g", { className: `three-winding-transformer-glyph${hasNeutralTerminal ? " three-winding-transformer-neutral-glyph" : ""}`, fill: themeGlyphColor(fill, themeMode, "fill"), strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("circle", { className: "transformer-winding", cx: -sideX, cy: topY, r: windingRadius, stroke: windingColors[0] ?? stroke }), createElement("circle", { className: "transformer-winding", cx: sideX, cy: topY, r: windingRadius, stroke: windingColors[1] ?? stroke }), createElement("circle", { className: "transformer-winding", cx: "0", cy: bottomY, r: windingRadius, stroke: windingColors[2] ?? stroke }), createElement("path", { className: "transformer-terminal-lead", d: `M ${-sideX - windingRadius - 8} ${topY} H ${-sideX - windingRadius}`, stroke: windingColors[0] ?? stroke }), createElement("path", { className: "transformer-terminal-lead", d: `M ${sideX + windingRadius} ${topY} H ${sideX + windingRadius + 8}`, stroke: windingColors[1] ?? stroke }), createElement("path", { className: "transformer-terminal-lead", d: `M 0 ${bottomY + windingRadius} V ${bottomY + windingRadius + 10}`, stroke: windingColors[2] ?? stroke }), createElement("path", { className: "transformer-winding-intersection", d: `M ${-sideX + windingRadius * 0.55} ${topY + windingRadius * 0.55} L ${-windingRadius * 0.28} ${bottomY - windingRadius * 0.72} M ${sideX - windingRadius * 0.55} ${topY + windingRadius * 0.55} L ${windingRadius * 0.28} ${bottomY - windingRadius * 0.72}`, stroke, strokeWidth: "1.6" }), hasNeutralTerminal && (
          createElement(Fragment, null, createElement("path", { d: `M 0 ${neutralLeadTop} V ${topY - windingRadius}`, stroke }), createElement("circle", { cx: "0", cy: topY - windingRadius, r: miniature ? 2.2 : 3.2, fill: stroke, stroke: "none" }))
        ))
    );
  }

  if (glyphVariant === "terminal-transformer-load") {
    if (mode === "text") {
      return null;
    }
    const windingRadius = miniature ? 11 : 18;
    const leftCoilX = miniature ? -11 : -14;
    const rightCoilX = miniature ? 11 : 14;
    const loadTop = miniature ? 1 : 5;
    const loadWidth = miniature ? 11 : 15;
    const loadHeight = miniature ? 10 : 13;
    const windingColors = node.terminals.slice(0, 2).map((t) =>
      terminalPaint(t, getTerminalDisplayColor(node, t, colorDisplayMode, colorPalette, themeMode))
    );
    return (
      createElement("g", { className: "terminal-transformer-load-glyph", fill, strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("circle", { cx: leftCoilX, cy: "0", r: windingRadius, stroke: windingColors[0] ?? stroke }), createElement("circle", { cx: rightCoilX, cy: "0", r: windingRadius, stroke: windingColors[1] ?? stroke }), createElement("path", { d: `M ${-loadWidth / 2} ${loadTop} H ${loadWidth / 2} L 0 ${loadTop + loadHeight} Z`, fill: themeGlyphColor("#ffffff", themeMode, "fill"), stroke: deviceStroke }))
    );
  }

  if (usesTransformerTerminalSlotPaint(node.kind)) {
    if (mode === "text") {
      return null;
    }
    const windingColors = node.terminals.slice(0, 2).map((t) =>
      terminalPaint(t, getTerminalDisplayColor(node, t, colorDisplayMode, colorPalette, themeMode))
    );
    const windingScale = miniature ? 0.75 : 1;
    const windingCenterX = 14 * windingScale;
    const windingRadius = 18 * windingScale;
    return (
      // 缩略图只改变外层视口尺寸，绕组相对圆心距必须与画布保持一致；
      // 否则缩略图会把两个绕组画成分离的圆。
      createElement("g", { fill: themeGlyphColor(fill, themeMode, "fill"), strokeWidth: "2.5" }, createElement("circle", { cx: -windingCenterX, cy: "0", r: windingRadius, stroke: windingColors[0] ?? stroke }), createElement("circle", { cx: windingCenterX, cy: "0", r: windingRadius, stroke: windingColors[1] ?? stroke }))
    );
  }

  if (glyphVariant === "switch" || glyphVariant === "disconnector") {
    if (mode === "text") {
      return null;
    }
    const closed = getSwitchVisualState(node) === "closed";
    const contactRadius = 3.2;
    const leftContact = circleEdgePoint(-13, 0, closed ? 13 : 10, closed ? 0 : -15, contactRadius);
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("line", { x1: -w / 2 + 8, y1: "0", x2: -13 - contactRadius, y2: "0" }), createElement("line", { x1: 13 + contactRadius, y1: "0", x2: w / 2 - 8, y2: "0" }), createElement("circle", { cx: "-13", cy: "0", r: contactRadius, fill: themeGlyphColor("#ffffff", themeMode, "fill") }), createElement("circle", { cx: "13", cy: "0", r: contactRadius, fill: themeGlyphColor("#ffffff", themeMode, "fill") }), createElement("line", { x1: leftContact.x, y1: leftContact.y, x2: closed ? 13 - contactRadius : 10, y2: closed ? 0 : -15 }), !closed && createElement("line", { x1: "8", y1: "-15", x2: "16", y2: "-15" }))
    );
  }

  if (glyphVariant === "ground-disconnector") {
    if (mode === "text") {
      return null;
    }
    const closed = getSwitchVisualState(node) === "closed";
    const contactRadius = 3.2;
    const leftContact = circleEdgePoint(-18, 0, closed ? 8 : 2, closed ? 0 : -15, contactRadius);
    return (
      createElement("g", { className: "ground-disconnector-glyph", fill: "none", stroke, strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("line", { x1: -w / 2 + 8, y1: "0", x2: -18 - contactRadius, y2: "0" }), createElement("circle", { cx: "-18", cy: "0", r: contactRadius, fill: themeGlyphColor("#ffffff", themeMode, "fill") }), createElement("circle", { cx: "8", cy: "0", r: contactRadius, fill: themeGlyphColor("#ffffff", themeMode, "fill") }), createElement("line", { x1: leftContact.x, y1: leftContact.y, x2: closed ? 8 - contactRadius : 2, y2: closed ? 0 : -15 }), !closed && createElement("line", { x1: "0", y1: "-15", x2: "12", y2: "-15" }), createElement("path", { d: `M ${8 + contactRadius} 0 H 18 V 15 M 18 15 V 20 M 8 20 H 28 M 11 24 H 25 M 14 28 H 22` }))
    );
  }

  if (glyphVariant === "ground-disconnector-vertical") {
    if (mode === "text") {
      return null;
    }
    const closed = getSwitchVisualState(node) === "closed";
    const contactRadius = 3.2;
    const topContact = circleEdgePoint(0, -18, closed ? 0 : 14, closed ? 8 : -6, contactRadius);
    return (
      createElement("g", { className: "ground-disconnector-vertical-glyph", fill: "none", stroke, strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("line", { x1: "0", y1: -h / 2 + 8, x2: "0", y2: -18 - contactRadius }), createElement("circle", { cx: "0", cy: "-18", r: contactRadius, fill: themeGlyphColor("#ffffff", themeMode, "fill") }), createElement("circle", { cx: "0", cy: "8", r: contactRadius, fill: themeGlyphColor("#ffffff", themeMode, "fill") }), createElement("line", { x1: topContact.x, y1: topContact.y, x2: closed ? 0 : 14, y2: closed ? 8 - contactRadius : -6 }), !closed && createElement("line", { x1: "14", y1: "-8", x2: "14", y2: "0" }), createElement("path", { d: `M 0 ${8 + contactRadius} V 18 M 0 18 V 24 M -10 24 H 10 M -7 28 H 7 M -4 32 H 4` }))
    );
  }

  if (glyphVariant === "breaker") {
    if (mode === "text") {
      return null;
    }
    const closed = getSwitchVisualState(node) === "closed";
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("line", { x1: -w / 2 + 8, y1: "0", x2: "-20", y2: "0" }), createElement("line", { x1: "20", y1: "0", x2: w / 2 - 8, y2: "0" }), createElement("rect", { x: "-20", y: "-15", width: "40", height: "30", rx: "5", fill }), createElement("path", { d: "M -10 -8 V 8 M 10 -8 V 8" }), closed ? createElement("path", { d: "M -10 0 H 10" }) : createElement("path", { d: "M -8 8 L 8 -8" }))
    );
  }

  if (glyphVariant === "box-breaker") {
    if (mode === "text") {
      return null;
    }
    const closed = getSwitchVisualState(node) === "closed";
    const boxWidth = Math.min(Math.max(w * 0.42, 34), miniature ? 36 : 48);
    const boxHeight = miniature ? 16 : 20;
    const leftWireEnd = -boxWidth / 2;
    const rightWireStart = boxWidth / 2;
    // 盒型开关是唯一保留实心填充的图元（用户明确豁免）：
    // 闭合时用描边色填满方框 —— 这是它表达「导通」的语义，不能改成透明。
    // 断开时用 none，让它和其余设备一样透出画布底色。
    return (
      createElement("g", { className: "box-breaker-glyph", fill: "none", stroke, strokeWidth: "2.8", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("line", { x1: -w / 2 + 8, y1: "0", x2: leftWireEnd, y2: "0" }), createElement("line", { x1: rightWireStart, y1: "0", x2: w / 2 - 8, y2: "0" }), createElement("rect", { x: -boxWidth / 2, y: -boxHeight / 2, width: boxWidth, height: boxHeight, rx: "2", fill: closed ? stroke : "none" }))
    );
  }

  if (glyphVariant === "load") {
    if (mode === "text") {
      return null;
    }
    const bodyHalfWidth = w * 2 / 9;
    const bodyHalfHeight = h * 2 / 9;
    return (
      createElement("g", { className: "electric-load-glyph", fill: themeGlyphColor(fill, themeMode, "fill"), stroke, strokeWidth: "2.5", strokeLinejoin: "round" }, createElement("path", { d: `M ${-bodyHalfWidth} ${-bodyHalfHeight} L ${bodyHalfWidth} ${-bodyHalfHeight} L 0 ${bodyHalfHeight} Z` }))
    );
  }

  if (glyphVariant === "dcdc-converter" || glyphVariant === "acdc-converter" || glyphVariant === "dcac-converter" || glyphVariant === "acac-converter") {
    if (mode === "text") {
      return null;
    }
    const borderInset = CONVERTER_GLYPH_BORDER_INSET;
    const borderX = -w / 2 + borderInset;
    const borderY = -h / 2 + borderInset;
    const borderWidth = Math.max(2, w - borderInset * 2);
    const borderHeight = Math.max(2, h - borderInset * 2);
    const showTerminalOrder =
      node.terminals.length >= 2 &&
      (glyphVariant === "dcdc-converter" || glyphVariant === "acac-converter");
    const leftX = -w / 2 + borderInset + 2;
    const rightX = w / 2 - borderInset - 24;
    const symbolY = showTerminalOrder && miniature ? 2 : 0;
    const markerScale = miniature ? 0.55 : 0.85;
    const markerY = borderY + (miniature ? 4 : 6);
    const markerInsetX = miniature ? 10 : 12;
    const markerOneX = borderX + markerInsetX;
    const markerTwoX = borderX + borderWidth - markerInsetX;
    const terminalOnePath = [
      `M ${formatSvgNumber(-1.75 * markerScale)} ${formatSvgNumber(-2.25 * markerScale)}`,
      `L 0 ${formatSvgNumber(-4.5 * markerScale)}`,
      `V ${formatSvgNumber(4.5 * markerScale)}`,
      `M ${formatSvgNumber(-2.4 * markerScale)} ${formatSvgNumber(4.5 * markerScale)}`,
      `H ${formatSvgNumber(2.4 * markerScale)}`
    ].join(" ");
    const terminalTwoPath = [
      `M ${formatSvgNumber(-3 * markerScale)} ${formatSvgNumber(-2.2 * markerScale)}`,
      `C ${formatSvgNumber(-2.6 * markerScale)} ${formatSvgNumber(-4.7 * markerScale)}, ${formatSvgNumber(3 * markerScale)} ${formatSvgNumber(-4.7 * markerScale)}, ${formatSvgNumber(3 * markerScale)} ${formatSvgNumber(-1.8 * markerScale)}`,
      `C ${formatSvgNumber(3 * markerScale)} ${formatSvgNumber(0.2 * markerScale)}, ${formatSvgNumber(1.4 * markerScale)} ${formatSvgNumber(1.2 * markerScale)}, ${formatSvgNumber(-3 * markerScale)} ${formatSvgNumber(4.5 * markerScale)}`,
      `H ${formatSvgNumber(3 * markerScale)}`
    ].join(" ");
    const dcSymbol = (x: number) => (
      createElement("g", null, createElement("path", { d: `M ${x} ${symbolY - 7} H ${x + 14} M ${x + 3} ${symbolY + 7} H ${x + 11}` }), createElement("path", { d: `M ${x + 7} ${symbolY - 7} V ${symbolY + 7}`, strokeWidth: "1.4" }))
    );
    const acSymbol = (x: number) => (
      createElement("path", { d: `M ${x} ${symbolY} C ${x + 3} ${symbolY - 9}, ${x + 8} ${symbolY - 9}, ${x + 11} ${symbolY} C ${x + 14} ${symbolY + 9}, ${x + 19} ${symbolY + 9}, ${x + 22} ${symbolY}` })
    );
    const leftSymbol = glyphVariant === "dcdc-converter" || glyphVariant === "dcac-converter" ? dcSymbol(leftX) : acSymbol(leftX - 1);
    const rightSymbol = glyphVariant === "acdc-converter" || glyphVariant === "dcdc-converter" ? dcSymbol(rightX + 4) : acSymbol(rightX);
    return (
      createElement("g", { fill: "none", stroke, strokeWidth: "2.2", strokeLinecap: "round", strokeLinejoin: "round" }, createElement("rect", { x: borderX, y: borderY, width: borderWidth, height: borderHeight, rx: "6", fill }), leftSymbol, rightSymbol, createElement("path", { d: glyphVariant === "acac-converter" ? "M -5 -8 L 0 0 L -5 8 M 5 -8 L 0 0 L 5 8" : "M -7 0 H 7 M 2 -5 L 7 0 L 2 5" }), showTerminalOrder && (
          createElement("g", { className: "converter-terminal-order-markers", strokeWidth: miniature ? 1 : 1.4 }, createElement("g", { transform: `translate(${formatSvgNumber(markerOneX)} ${formatSvgNumber(markerY)}) ${nodeCounterTransformMatrix(node)}` }, createElement("path", { d: terminalOnePath })), createElement("g", { transform: `translate(${formatSvgNumber(markerTwoX)} ${formatSvgNumber(markerY)}) ${nodeCounterTransformMatrix(node)}` }, createElement("path", { d: terminalTwoPath })))
        ))
    );
  }

  if (glyphVariant === "custom-device" || node.params[CUSTOM_DEVICE_TEMPLATE_KEY] === "1") {
    const label = node.name || node.kind;
    const abbreviation = label.slice(0, 4).toUpperCase();
    // 自定义元件：填充同样透明（与内置图元一致，见 themeGlyphColor 的说明）。
    const baseRectFill = themeGlyphColor(node.params.fillColor, themeMode, "fill") || "transparent";
    if (mode === "text") {
      return uprightText(node, 0, -2, { fill: stroke, fontSize: miniature ? 10 : 15, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, abbreviation);
    }
    if (!renderGeometry) {
      return null;
    }
    return (
      createElement("g", { fill: "none", stroke: "none" }, createElement("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: "6", fill: baseRectFill }), renderText && uprightText(node, 0, -2, { fill: stroke, fontSize: miniature ? 10 : 15, fontWeight: "800", textAnchor: "middle", dominantBaseline: "middle" }, abbreviation))
    );
  }

  if (mode === "text") {
    return null;
  }
  return (
    createElement("g", null, createElement("circle", { cx: "0", cy: "0", r: miniature ? 16 : 24, fill: themeGlyphColor(fill, themeMode, "fill") || "transparent", stroke, strokeWidth: "2.5" }), createElement("path", { d: "M -10 0 H 10 M 0 -10 V 10", stroke, strokeWidth: "2.5", strokeLinecap: "round" }))
  );
  };

  const content = renderDeviceGlyphContent();
  if (!content) {
    return null;
  }
  if (glyphContentScale === 1) {
    return content;
  }
  return (
    createElement("g", { transform: `scale(${formatSvgNumber(glyphContentScale)})` }, content)
  );
}

export const MemoDeviceGlyph = memo(
  DeviceGlyph,
  (previous, next) =>
    previous.node === next.node &&
    previous.miniature === next.miniature &&
    previous.mode === next.mode &&
    previous.colorDisplayMode === next.colorDisplayMode &&
    previous.colorPalette === next.colorPalette && previous.themeMode === next.themeMode &&
    deviceStateVisualToken(previous.stateVisual) === deviceStateVisualToken(next.stateVisual)
);

export type SvgMarkupChunkProps = {
  className: string;
  markup: string;
};

export const SvgMarkupChunk = memo(function SvgMarkupChunk({ className, markup }: SvgMarkupChunkProps) {
  return createElement("g", { className, dangerouslySetInnerHTML: { __html: markup } });
});
