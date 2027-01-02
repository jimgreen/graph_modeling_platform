// 画布外围四边刻度尺：左上角 (0,0)，X 向右递增、Y 向下递增。
// 刻度口径与底图网格一致（大网格 25 单位 = 大刻度、细网格 5 单位 = 小刻度），只在大刻度标数值。
//
// 结构：一个零尺寸锚点容器放在「画布原点」处，四条尺子与四个角块相对它定位。
// 这样拖动/滚动时只要同步移动容器即可 —— 拖动过程画布是直接改 DOM 样式的
// （见 applyCanvasPanningVisualOffset），容器用同一个 left/top 一起挪才跟得上。
//
// 刻度线用 CSS 重复渐变画（整张画布有几百条细刻度，逐条渲染节点扛不住）；
// 数字只渲染可见范围内的，且缩放变小后按间隔抽稀，避免文字叠在一起。
import { useRef, type CSSProperties } from "react";
import {
  CANVAS_RULER_MAJOR_UNIT,
  CANVAS_RULER_MINOR_UNIT,
  CANVAS_RULER_SIZE,
  canvasRulerTicks
} from "../canvasViewport";

// 100% 缩放基准下的间距与阈值，实际渲染时按缩放比例平滑联动
const BASE_MIN_TICK_GAP = 8;
const BASE_MIN_MAJOR_TICK_GAP = 24;
const BASE_MIN_LABEL_GAP = 64;
const BASE_LABEL_SCALE = 0.78;
const BASE_MAJOR_TICK_LEN = 6;
const BASE_MINOR_TICK_LEN = 3;
// 标尺厚度小于该像素（极小缩略态）时自动隐藏坐标数字，仅留纤细刻度
const MIN_RULER_SIZE_FOR_LABELS = 10;

// 选用整洁倍率（1/2/4/8/10/20…），使刻度与标注优先落在 25/50/100/200/250/500 等整洁数值上
const NICE_STRIDE_STEPS = [1, 2, 4, 8, 10, 20, 40, 80, 100];

function niceRulerStride(step: number, minGap: number): number {
  if (!(step > 0)) {
    return 1;
  }
  const raw = Math.max(1, Math.ceil(minGap / step));
  for (const candidate of NICE_STRIDE_STEPS) {
    if (candidate >= raw) {
      return candidate;
    }
  }
  let fallback = 200;
  while (fallback < raw) {
    fallback *= 2;
  }
  return fallback;
}

export type RulerVisualMetrics = {
  rulerSize: number;
  labelScale: number;
  majorTickLen: number;
  minorTickLen: number;
  labelBand: number;
  showLabels: boolean;
  minLabelGap: number;
  minMajorTickGap: number;
  minTickGap: number;
  charWidth: number;
};

/**
 * 按当前画布缩放比例计算标尺边框厚度、刻度线长度、字号缩放系数与疏密阈值。
 * 缩小视图时同步收细边框与缩小文字（极小缩略态隐藏数字），放大时柔和增粗并设上限。
 */
export function computeRulerVisualMetrics(
  scaleX: number,
  scaleY: number,
  canvasDisplayWidth: number,
  canvasDisplayHeight: number
): RulerVisualMetrics {
  const validScales = [scaleX, scaleY].filter((s) => Number.isFinite(s) && s > 0);
  const effectiveZoom = validScales.length > 0 ? Math.min(...validScales) : 1;
  const zoomRatio = Math.min(1.22, Math.max(0.38, Math.pow(effectiveZoom, 0.55)));
  const rawSize = Math.round(CANVAS_RULER_SIZE * zoomRatio);
  const minCanvasEdge = Math.min(Number(canvasDisplayWidth) || 0, Number(canvasDisplayHeight) || 0);
  const maxByCanvas = minCanvasEdge > 0 ? Math.max(6, Math.round(minCanvasEdge * 0.14)) : rawSize;
  const rulerSize = Math.max(6, Math.min(rawSize, maxByCanvas));
  const ratio = rulerSize / CANVAS_RULER_SIZE;

  const majorTickLen = Number(Math.max(2.5, Math.min(8, BASE_MAJOR_TICK_LEN * ratio)).toFixed(1));
  const minorTickLen = Number(Math.max(1.5, Math.min(4, BASE_MINOR_TICK_LEN * ratio)).toFixed(1));
  const labelScale = Number(Math.max(0.46, Math.min(0.95, BASE_LABEL_SCALE * ratio)).toFixed(2));
  const labelBand = Number(Math.max(0, rulerSize - majorTickLen).toFixed(1));

  return {
    rulerSize,
    labelScale,
    majorTickLen,
    minorTickLen,
    labelBand,
    showLabels: rulerSize >= MIN_RULER_SIZE_FOR_LABELS,
    minLabelGap: Math.max(36, Math.round(BASE_MIN_LABEL_GAP * ratio)),
    minMajorTickGap: Math.max(14, Math.round(BASE_MIN_MAJOR_TICK_GAP * ratio)),
    minTickGap: Math.max(5, Math.round(BASE_MIN_TICK_GAP * ratio)),
    charWidth: Number(Math.max(3.2, 6.4 * labelScale).toFixed(2))
  };
}

// 贴边的标签（如左上角的 0）若仍居中，半边会被尺子的 overflow 裁掉，
// 边界处改成左/上对齐或右/下对齐，保证整段数字都露出来；
// 若贴边数字仍会越界或与前一个标签冲突，则跳过渲染避免半截裁切。
type RulerLabelsProps = {
  values: number[];
  scale: number;
  axis: "x" | "y";
  length: number;
  stride?: number;
  charWidth: number;
};

function RulerLabels({ values, scale, axis, length, stride = 1, charWidth }: RulerLabelsProps) {
  const labelUnit = CANVAS_RULER_MAJOR_UNIT * stride;
  let lastOccupiedEnd = Number.NEGATIVE_INFINITY;
  const minClearance = 6;

  return values.map((value) => {
    if (stride > 1 && Math.abs(value % labelUnit) > 1e-6) {
      return null;
    }
    const position = value * scale;
    const width = String(value).length * charWidth;
    const half = width / 2;
    const center = axis === "x" ? "translateX(-50%)" : "translateY(-50%)";
    const alignStart = axis === "x" ? "translateX(0)" : "translateY(0)";
    const alignEnd = axis === "x" ? "translateX(-100%)" : "translateY(-100%)";

    let translate = center;
    let spanStart = position - half;
    let spanEnd = position + half;
    if (position - half < 0) {
      translate = alignStart;
      spanStart = position;
      spanEnd = position + width;
    } else if (position + half > length) {
      translate = alignEnd;
      spanStart = position - width;
      spanEnd = position;
    }

    // 防止在极短边上发生负坐标越界、右侧裁半或与前一个数字重叠
    if (length > 0 && (spanStart < -0.5 || spanEnd > length + 0.5)) {
      return null;
    }
    if (spanStart < lastOccupiedEnd + minClearance) {
      return null;
    }
    lastOccupiedEnd = spanEnd;

    return (
      <span
        key={value}
        className="canvas-ruler-label"
        style={axis === "x" ? { left: position, transform: translate } : { top: position, transform: translate }}
      >
        <span className="canvas-ruler-label-text">{value}</span>
      </span>
    );
  });
}

export function CanvasRulers({ scope }: { scope: Record<string, any> }) {
  const rulersRef = useRef(null);
  // 拖动时由 applyCanvasPanningVisualOffset 直接改这个容器的 left/top
  Object.assign(scope, { canvasRulersRef: rulersRef });

  const {
    canvasDisplayOffsetX,
    canvasDisplayOffsetY,
    canvasDisplayWidth,
    canvasDisplayHeight,
    canvasScrollScale,
    viewBox
  } = scope;

  const scaleX = canvasScrollScale?.x ?? 1;
  const scaleY = canvasScrollScale?.y ?? 1;
  const metrics = computeRulerVisualMetrics(scaleX, scaleY, canvasDisplayWidth, canvasDisplayHeight);
  const { rulerSize } = metrics;

  const majorStepX = CANVAS_RULER_MAJOR_UNIT * scaleX;
  const minorStepX = CANVAS_RULER_MINOR_UNIT * scaleX;
  const majorStepY = CANVAS_RULER_MAJOR_UNIT * scaleY;
  const minorStepY = CANVAS_RULER_MINOR_UNIT * scaleY;
  // 按当前缩放自适应的最小标注间距选整洁倍率
  const strideFor = (step: number) => niceRulerStride(step, metrics.minLabelGap);

  // 只给可见范围内的刻度配数字，否则整张画布要渲染几百个标签
  const viewLeft = Number(viewBox?.x) || 0;
  const viewTop = Number(viewBox?.y) || 0;
  const viewRight = viewLeft + (Number(viewBox?.width) || 0);
  const viewBottom = viewTop + (Number(viewBox?.height) || 0);
  const xLabels = metrics.showLabels ? canvasRulerTicks(viewLeft, viewRight, CANVAS_RULER_MAJOR_UNIT) : [];
  const yLabels = metrics.showLabels ? canvasRulerTicks(viewTop, viewBottom, CANVAS_RULER_MAJOR_UNIT) : [];

  // 大刻度过密时按整洁倍率放宽视觉大刻度步长；细刻度小于阈值时退化成大刻度（永不糊成实心灰带）
  const rulerStyle = (step: number, minorStep: number): CSSProperties => {
    const majorMultiplier = step > 0 ? niceRulerStride(step, metrics.minMajorTickGap) : 1;
    const visualMajorStep = step * majorMultiplier;
    const candidateMinorStep = majorMultiplier > 1 ? step : minorStep;
    const visualMinorStep = candidateMinorStep < metrics.minTickGap ? visualMajorStep : candidateMinorStep;
    return {
      "--ruler-major-step": `${visualMajorStep}px`,
      "--ruler-minor-step": `${visualMinorStep}px`,
      "--ruler-tick-major-len": `${metrics.majorTickLen}px`,
      "--ruler-tick-minor-len": `${metrics.minorTickLen}px`,
      "--ruler-label-scale": `${metrics.labelScale}`,
      "--ruler-label-band": `${metrics.labelBand}px`
    } as CSSProperties;
  };

  return (
    <div
      className="canvas-rulers"
      ref={rulersRef}
      aria-hidden="true"
      style={{ left: canvasDisplayOffsetX, top: canvasDisplayOffsetY }}
    >
      {/* 四角补齐：两条尺子各自的端点之间会漏一块背景，拐角处看起来缺角 */}
      {[
        { key: "top-left", left: -rulerSize, top: -rulerSize },
        { key: "top-right", left: canvasDisplayWidth, top: -rulerSize },
        { key: "bottom-left", left: -rulerSize, top: canvasDisplayHeight },
        { key: "bottom-right", left: canvasDisplayWidth, top: canvasDisplayHeight }
      ].map((corner) => (
        <div
          key={corner.key}
          className="canvas-ruler-corner"
          style={{ left: corner.left, top: corner.top, width: rulerSize, height: rulerSize }}
        />
      ))}
      <div
        className="canvas-ruler canvas-ruler-top"
        style={{ left: 0, top: -rulerSize, width: canvasDisplayWidth, height: rulerSize, ...rulerStyle(majorStepX, minorStepX) }}
      >
        {metrics.showLabels && (
          <RulerLabels values={xLabels} scale={scaleX} axis="x" length={canvasDisplayWidth} stride={strideFor(majorStepX)} charWidth={metrics.charWidth}/>
        )}
      </div>
      <div
        className="canvas-ruler canvas-ruler-bottom"
        style={{ left: 0, top: canvasDisplayHeight, width: canvasDisplayWidth, height: rulerSize, ...rulerStyle(majorStepX, minorStepX) }}
      >
        {metrics.showLabels && (
          <RulerLabels values={xLabels} scale={scaleX} axis="x" length={canvasDisplayWidth} stride={strideFor(majorStepX)} charWidth={metrics.charWidth}/>
        )}
      </div>
      <div
        className="canvas-ruler canvas-ruler-left"
        style={{ left: -rulerSize, top: 0, width: rulerSize, height: canvasDisplayHeight, ...rulerStyle(majorStepY, minorStepY) }}
      >
        {metrics.showLabels && (
          <RulerLabels values={yLabels} scale={scaleY} axis="y" length={canvasDisplayHeight} stride={strideFor(majorStepY)} charWidth={metrics.charWidth}/>
        )}
      </div>
      <div
        className="canvas-ruler canvas-ruler-right"
        style={{ left: canvasDisplayWidth, top: 0, width: rulerSize, height: canvasDisplayHeight, ...rulerStyle(majorStepY, minorStepY) }}
      >
        {metrics.showLabels && (
          <RulerLabels values={yLabels} scale={scaleY} axis="y" length={canvasDisplayHeight} stride={strideFor(majorStepY)} charWidth={metrics.charWidth}/>
        )}
      </div>
    </div>
  );
}
