import {
  getNodeScaleX,
  getNodeScaleY,
  normalizeScaleValue,
  type ModelNode,
  type Point
} from "./model";
import { normalizeRotationDegrees } from "./formatUtils";

/** 将终端锚点吸附到设备最近的边中点 */
export function snapSingleTerminalAnchorToNearestSide(node: ModelNode, point: Point): Point {
  const radians = (-normalizeRotationDegrees(node.rotation) * Math.PI) / 180;
  const dx = point.x - node.position.x;
  const dy = point.y - node.position.y;
  const local = {
    x: dx * Math.cos(radians) - dy * Math.sin(radians),
    y: dx * Math.sin(radians) + dy * Math.cos(radians)
  };
  const signedWidth = node.size.width * (getNodeScaleX(node) || 1);
  const signedHeight = node.size.height * (getNodeScaleY(node) || 1);
  const candidates: Point[] = [
    { x: 0.5, y: 0 },
    { x: -0.5, y: 0 },
    { x: 0, y: 0.5 },
    { x: 0, y: -0.5 }
  ];
  let best = candidates[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const candidateLocal = {
      x: candidate.x * signedWidth,
      y: candidate.y * signedHeight
    };
    const distance = (local.x - candidateLocal.x) ** 2 + (local.y - candidateLocal.y) ** 2;
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return { ...best };
}

export type SingleTerminalCanvasSide = "top" | "bottom" | "left" | "right";

export type SingleTerminalPerimeterSnapOptions = {
  /** 为 true 时（如按住 Shift）强制仅吸附四边正中点 */
  snapToMidpointsOnly?: boolean;
  /** 已连对端端子的画布坐标列表：沿边滑动经过其同轴投影时自动磁吸对齐拉直 */
  alignTargets?: readonly Point[];
  /** 边中点磁吸像素阈值，默认 10px */
  midpointSnapPx?: number;
  /** 对端同轴对齐磁吸像素阈值，默认 12px */
  alignSnapPx?: number;
  /** 端角内缩比例（占边长比例），默认 0.1（沿边范围 [-0.4, 0.4]），避免压角导致外法向歧义 */
  cornerInsetRatio?: number;
};

function cleanAnchorCoord(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * 将单端设备端子沿图元四条外边框连续自由滑移并智能磁吸：
 * - 自动兼容节点旋转（rotation）与镜像/缩放（scaleX/scaleY）
 * - 优先磁吸对齐已连对端端子同轴投影线，其次磁吸边中点
 * - 沿边坐标夹取在 [-(0.5 - cornerInsetRatio), +(0.5 - cornerInsetRatio)] 内，保证外法向清晰无歧义
 */
export function snapSingleTerminalAnchorToPerimeter(
  node: ModelNode,
  point: Point,
  options: SingleTerminalPerimeterSnapOptions = {}
): Point {
  if (options.snapToMidpointsOnly) {
    return snapSingleTerminalAnchorToNearestSide(node, point);
  }
  const radians = (-normalizeRotationDegrees(node.rotation) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const toLocal = (target: Point): Point => {
    const dx = target.x - node.position.x;
    const dy = target.y - node.position.y;
    return {
      x: dx * cos - dy * sin,
      y: dx * sin + dy * cos
    };
  };
  const local = toLocal(point);
  const signedWidth = node.size.width * (getNodeScaleX(node) || 1);
  const signedHeight = node.size.height * (getNodeScaleY(node) || 1);
  const absWidth = Math.max(1, Math.abs(signedWidth));
  const absHeight = Math.max(1, Math.abs(signedHeight));
  const halfW = absWidth / 2;
  const halfH = absHeight / 2;
  const cornerInset = Math.min(0.45, Math.max(0.05, options.cornerInsetRatio ?? 0.1));
  const maxAlong = 0.5 - cornerInset;
  const maxAlongX = absWidth * maxAlong;
  const maxAlongY = absHeight * maxAlong;
  const clampAlong = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

  const sides: Array<{ axis: "x" | "y"; sign: 1 | -1; projX: number; projY: number; distSq: number }> = [
    {
      axis: "x",
      sign: 1,
      projX: halfW,
      projY: clampAlong(local.y, maxAlongY),
      distSq: 0
    },
    {
      axis: "x",
      sign: -1,
      projX: -halfW,
      projY: clampAlong(local.y, maxAlongY),
      distSq: 0
    },
    {
      axis: "y",
      sign: 1,
      projX: clampAlong(local.x, maxAlongX),
      projY: halfH,
      distSq: 0
    },
    {
      axis: "y",
      sign: -1,
      projX: clampAlong(local.x, maxAlongX),
      projY: -halfH,
      distSq: 0
    }
  ];
  let best = sides[0];
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (const side of sides) {
    side.distSq = (local.x - side.projX) ** 2 + (local.y - side.projY) ** 2;
    if (side.distSq < bestDistSq) {
      best = side;
      bestDistSq = side.distSq;
    }
  }

  const midpointSnapPx = options.midpointSnapPx ?? 10;
  const alignSnapPx = options.alignSnapPx ?? 12;
  const alignLocals = (options.alignTargets ?? []).map(toLocal);

  let finalX = best.projX;
  let finalY = best.projY;
  if (best.axis === "x") {
    let snappedY: number | null = null;
    let bestAlignDelta = alignSnapPx + 1e-6;
    for (const target of alignLocals) {
      if (Math.abs(target.y) <= maxAlongY + 1e-6) {
        const delta = Math.abs(target.y - finalY);
        if (delta <= bestAlignDelta) {
          bestAlignDelta = delta;
          snappedY = clampAlong(target.y, maxAlongY);
        }
      }
    }
    if (snappedY !== null) {
      finalY = snappedY;
    } else if (Math.abs(finalY) <= midpointSnapPx) {
      finalY = 0;
    }
    const edgeAnchorX = best.sign * (Math.sign(signedWidth) || 1) * 0.5;
    return {
      x: cleanAnchorCoord(edgeAnchorX),
      y: cleanAnchorCoord(finalY / signedHeight)
    };
  }

  let snappedX: number | null = null;
  let bestAlignDelta = alignSnapPx + 1e-6;
  for (const target of alignLocals) {
    if (Math.abs(target.x) <= maxAlongX + 1e-6) {
      const delta = Math.abs(target.x - finalX);
      if (delta <= bestAlignDelta) {
        bestAlignDelta = delta;
        snappedX = clampAlong(target.x, maxAlongX);
      }
    }
  }
  if (snappedX !== null) {
    finalX = snappedX;
  } else if (Math.abs(finalX) <= midpointSnapPx) {
    finalX = 0;
  }
  const edgeAnchorY = best.sign * (Math.sign(signedHeight) || 1) * 0.5;
  return {
    x: cleanAnchorCoord(finalX / signedWidth),
    y: cleanAnchorCoord(edgeAnchorY)
  };
}

/** 计算单端端子当前对应的画布视觉方位（已抵消节点旋转与镜像） */
export function singleTerminalCanvasSide(node: ModelNode, anchor: Point): SingleTerminalCanvasSide {
  const scaledX = anchor.x * (Math.sign(getNodeScaleX(node)) || 1);
  const scaledY = anchor.y * (Math.sign(getNodeScaleY(node)) || 1);
  const raw =
    Math.abs(scaledX) >= Math.abs(scaledY)
      ? { x: Math.sign(scaledX || 1), y: 0 }
      : { x: 0, y: Math.sign(scaledY || 1) };
  const radians = (normalizeRotationDegrees(node.rotation) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const worldX = raw.x * cos - raw.y * sin;
  const worldY = raw.x * sin + raw.y * cos;
  if (Math.abs(worldX) >= Math.abs(worldY)) {
    return worldX >= 0 ? "right" : "left";
  }
  return worldY >= 0 ? "bottom" : "top";
}

/** 根据期望的画布视觉方位（上/下/左/右），计算单端端子的局部锚点（已抵消旋转与镜像） */
export function singleTerminalAnchorForCanvasSide(node: ModelNode, side: SingleTerminalCanvasSide): Point {
  const dir: Record<SingleTerminalCanvasSide, Point> = {
    top: { x: 0, y: -1 },
    bottom: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 }
  };
  const d = dir[side];
  const probeDistance = Math.max(1000, node.size.width * 10, node.size.height * 10);
  return snapSingleTerminalAnchorToNearestSide(node, {
    x: node.position.x + d.x * probeDistance,
    y: node.position.y + d.y * probeDistance
  });
}

/** 按比例缩放时，将手柄位移投影到对角线方向计算缩放比例 */
export function projectedProportionalScaleFromHandleDelta({
  currentScale,
  width,
  height,
  handleXDirection,
  handleYDirection,
  deltaX,
  deltaY
}: {
  currentScale: number;
  width: number;
  height: number;
  handleXDirection?: -1 | 0 | 1;
  handleYDirection?: -1 | 0 | 1;
  deltaX: number;
  deltaY: number;
}) {
  const safeCurrentScale = Math.abs(normalizeScaleValue(currentScale, 1));
  const projectionVector = {
    x: handleXDirection ? (handleXDirection * Math.max(1, width)) / 2 : 0,
    y: handleYDirection ? (handleYDirection * Math.max(1, height)) / 2 : 0
  };
  const projectionLengthSquared = projectionVector.x ** 2 + projectionVector.y ** 2;
  if (projectionLengthSquared <= 0) {
    return safeCurrentScale;
  }
  const scaleDelta =
    (deltaX * projectionVector.x + deltaY * projectionVector.y) / projectionLengthSquared;
  return normalizeScaleValue(Math.max(0, safeCurrentScale + scaleDelta), safeCurrentScale);
}

/**
 * Resize a line-segment bus as geometry rather than as a transform.
 * The dragged side follows the pointer while the opposite side remains fixed;
 * existing scale values are preserved so resizing does not become bus scaling.
 *
 * 交流容器拖角复用本函数(同为「几何 resize 而非 transform」):下限按轴给,
 * 见 minSize —— 容器的最小尺寸 = 成员视觉包围盒 + 内侧留白(无成员 = CONTAINER_MIN_SIZE),
 * 由调用方(src/acContainer.containerResizeMinSize)算出后传入。
 */
export function resizeLineSegmentBusGeometryFromHandleDrag({
  node,
  startPoint,
  point,
  handleXDirection = 0,
  handleYDirection = 0,
  resizeX,
  resizeY,
  minDimension = 8,
  minSize
}: {
  node: ModelNode;
  startPoint: Point;
  point: Point;
  handleXDirection?: -1 | 0 | 1;
  handleYDirection?: -1 | 0 | 1;
  resizeX: boolean;
  resizeY: boolean;
  minDimension?: number;
  /** 逐轴下限(取 minDimension 与该值的较大者);缺省只吃 minDimension */
  minSize?: { width: number; height: number };
}): ModelNode {
  const inverseRadians = (-normalizeRotationDegrees(node.rotation) * Math.PI) / 180;
  const pointerDelta = {
    x: point.x - startPoint.x,
    y: point.y - startPoint.y
  };
  const localDelta = {
    x: pointerDelta.x * Math.cos(inverseRadians) - pointerDelta.y * Math.sin(inverseRadians),
    y: pointerDelta.x * Math.sin(inverseRadians) + pointerDelta.y * Math.cos(inverseRadians)
  };
  const safeScaleX = Math.abs(getNodeScaleX(node)) || 1;
  const safeScaleY = Math.abs(getNodeScaleY(node)) || 1;
  const xDirection = handleXDirection || 1;
  const yDirection = handleYDirection || 1;
  const minWidth = Math.max(minDimension, minSize?.width ?? 0);
  const minHeight = Math.max(minDimension, minSize?.height ?? 0);
  const nextWidth = resizeX
    ? Math.max(minWidth, node.size.width + (localDelta.x * xDirection) / safeScaleX)
    : node.size.width;
  const nextHeight = resizeY
    ? Math.max(minHeight, node.size.height + (localDelta.y * yDirection) / safeScaleY)
    : node.size.height;
  const localCenterShift = {
    x: resizeX ? ((nextWidth - node.size.width) * safeScaleX * xDirection) / 2 : 0,
    y: resizeY ? ((nextHeight - node.size.height) * safeScaleY * yDirection) / 2 : 0
  };
  const rotationRadians = (normalizeRotationDegrees(node.rotation) * Math.PI) / 180;
  const canvasCenterShift = {
    x: localCenterShift.x * Math.cos(rotationRadians) - localCenterShift.y * Math.sin(rotationRadians),
    y: localCenterShift.x * Math.sin(rotationRadians) + localCenterShift.y * Math.cos(rotationRadians)
  };

  return {
    ...node,
    position: {
      x: node.position.x + canvasCenterShift.x,
      y: node.position.y + canvasCenterShift.y
    },
    size: {
      width: nextWidth,
      height: nextHeight
    }
  };
}
