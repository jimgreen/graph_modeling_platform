import { createDefaultNode } from "../../model";
import type { Edge, ModelNode, Point } from "../../model/types.ts";
import { getTerminalPoint, projectPointToNodeBoundary, synchronizeBusTerminalsWithEdges } from "../../routing/routeGeometryPrimitives";
import { routeEdgesForStoredRendering } from "../../model-routing";
import { getNodeScaleX, getNodeScaleY } from "../../model-canvas-ops";
import { autoSpreadMovableRects, type SelectionRect } from "../../selectionActions";
import type { IeeePreset, PresetBranch } from "./types.ts";

export interface PresetGraph {
  nodes: ModelNode[];
  edges: Edge[];
  /** 生成图形的包围盒，用于画布尺寸与拖放居中。 */
  width: number;
  height: number;
}

const MARGIN = 220;

/** 母线分层布局的列距/行距：列距要放得下母线与中点处 150 宽的支路设备。 */
const COLUMN_GAP = 470;
const ROW_GAP = 380;
/** 挂接设备（电源/负荷/电容器）与母线的间距、同类设备之间的间距。 */
const ATTACH_GAP = 56;
const SIBLING_GAP = 28;
/** 末轮铺开：只移动挂接设备与支路设备，母线保持分层格点。 */
const SPREAD_PADDING = 14;
const SPREAD_SEPARATION = 26;
const ORDER_SWEEPS = 4;
/** 绕行时与挡路图元保持的间隙。 */
const CLEARANCE = 18;

/**
 * 母线端子只能落在四条边上：走线是正交的，端子方向一旦是斜角，路由就退化成斜线。
 * 宿主默认按边顺序套固定锚点表（左、右、上、下…），与几何无关，端子常落在母线背面，
 * 连线只能从母线身上绕过去，看起来就是「线横穿母线」。这里按几何选边。
 */
type BusSide = "left" | "right" | "top" | "bottom";

function busSideOf(bus: ModelNode, device: ModelNode): BusSide {
  const dx = device.position.x - bus.position.x;
  const dy = device.position.y - bus.position.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

/**
 * 母线在画面上是一条厚度 `max(8, height/3)` 的横条（staticRenderUtils.renderBusGlyphRect）。
 * 锚点若落在节点外框的上下边（±0.5），线路端点会离看得见的母排 6~12px，看起来就是「断开了」。
 * 这里返回母排半厚相对节点高度的比例，锚点一律压在这条带的范围内。
 */
function busBarHalfRatio(bus: ModelNode): number {
  const height = Math.abs(bus.size.height) || 1;
  return Math.max(8, height / 3) / 2 / (height / 2);
}

/** 锚点是相对尺寸的比例（±0.5 = 边界）；spread 让同一条边上的多个端子错开，但仍留在母排上。 */
function sideAnchor(bus: ModelNode, side: BusSide, spread: number): Point {
  const barHalf = busBarHalfRatio(bus);
  const lateral = round((spread / 0.35) * barHalf * 0.9);
  if (side === "right") return { x: 0.5, y: lateral };
  if (side === "left") return { x: -0.5, y: lateral };
  if (side === "top") return { x: spread, y: -barHalf };
  return { x: spread, y: barHalf };
}

/** 每个母线端点按边分组，沿边铺开；同一侧按设备的实际位置排序，避免同侧出线在母线口处互相打结。 */
function assignBusSideAnchors(
  edges: readonly Edge[],
  nodeById: ReadonlyMap<string, ModelNode>
): Map<string, Point> {
  const keysByBus = new Map<string, { bus: ModelNode; items: { key: string; side: BusSide; lateral: number }[] }>();
  const record = (bus: ModelNode, other: ModelNode, edgeId: string) => {
    const side = busSideOf(bus, other);
    const lateral = side === "left" || side === "right" ? other.position.y : other.position.x;
    const group = keysByBus.get(bus.id) ?? { bus, items: [] };
    group.items.push({ key: `${edgeId}:${bus.id}`, side, lateral });
    keysByBus.set(bus.id, group);
  };
  for (const edge of edges) {
    const source = nodeById.get(edge.sourceId);
    const target = nodeById.get(edge.targetId);
    if (!source || !target) continue;
    if (source.kind === "ac-bus" && target.kind !== "ac-bus") record(source, target, edge.id);
    if (target.kind === "ac-bus" && source.kind !== "ac-bus") record(target, source, edge.id);
  }
  const anchors = new Map<string, Point>();
  for (const group of keysByBus.values()) {
    const keysBySide = new Map<BusSide, { key: string; lateral: number }[]>();
    for (const item of group.items) {
      const keys = keysBySide.get(item.side) ?? [];
      keys.push({ key: item.key, lateral: item.lateral });
      keysBySide.set(item.side, keys);
    }
    for (const [side, keys] of keysBySide) {
      keys.sort((first, second) => first.lateral - second.lateral);
      keys.forEach((item, index) => {
        const spread = keys.length === 1 ? 0 : round(-0.35 + (0.7 * index) / (keys.length - 1));
        anchors.set(item.key, sideAnchor(group.bus, side, spread));
      });
    }
  }
  return anchors;
}

/** 锚点换算成世界坐标。 */
function busTerminalPoint(bus: ModelNode, anchor: Point): Point {
  return {
    x: Math.round(bus.position.x + anchor.x * bus.size.width),
    y: Math.round(bus.position.y + anchor.y * bus.size.height)
  };
}

type Link = { bus: ModelNode; device: ModelNode; terminal: string; reversed: boolean };

function directionAngle(bus: ModelNode, device: ModelNode): number {
  return Math.atan2(device.position.y - bus.position.y, device.position.x - bus.position.x);
}

/**
 * 把所有连线排成一个生成顺序：同一母线的连线按方向角度递增。
 * 母线端子 id 由边顺序决定（synchronizeBusTerminalsWithEdges），按角度排能让端子沿母线周边依次排开。
 * 两条母线互相把对方排在前面时无法两全，此时强行取最先的一条。
 */
function orderLinksByDirection(links: Link[]): Link[] {
  const perBus = new Map<string, Link[]>();
  for (const link of links) {
    const list = perBus.get(link.bus.id);
    if (list) list.push(link);
    else perBus.set(link.bus.id, [link]);
  }
  const slotIndex = new Map<Link, number>();
  for (const list of perBus.values()) {
    list.sort((first, second) => directionAngle(first.bus, first.device) - directionAngle(second.bus, second.device));
    list.forEach((link, index) => slotIndex.set(link, index));
  }
  const cursor = new Map<string, number>();
  const emitted = new Set<Link>();
  const ordered: Link[] = [];
  while (ordered.length < links.length) {
    const pick =
      links.find((link) => !emitted.has(link) && (cursor.get(link.bus.id) ?? 0) === slotIndex.get(link)) ??
      links.find((link) => !emitted.has(link));
    if (!pick) break;
    emitted.add(pick);
    ordered.push(pick);
    const next = (slotIndex.get(pick) ?? 0) + 1;
    if (next > (cursor.get(pick.bus.id) ?? 0)) cursor.set(pick.bus.id, next);
  }
  return ordered;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 节点坐标是图元中心（渲染用 translate(x y)），包围盒按缩放后的实际尺寸算，90° 旋转要交换宽高。 */
function nodeRect(node: ModelNode): SelectionRect {
  const width = node.size.width * Math.abs(getNodeScaleX(node));
  const height = node.size.height * Math.abs(getNodeScaleY(node));
  const quarterTurn = Math.abs(Math.round((node.rotation ?? 0) / 90)) % 2 === 1;
  const halfWidth = (quarterTurn ? height : width) / 2;
  const halfHeight = (quarterTurn ? width : height) / 2;
  return {
    left: node.position.x - halfWidth,
    right: node.position.x + halfWidth,
    top: node.position.y - halfHeight,
    bottom: node.position.y + halfHeight
  };
}

function halfExtentAlong(node: ModelNode, axis: Point): number {
  const width = node.size.width * Math.abs(getNodeScaleX(node));
  const height = node.size.height * Math.abs(getNodeScaleY(node));
  return (Math.abs(axis.x) * width + Math.abs(axis.y) * height) / 2;
}

function buildAdjacency(preset: IeeePreset): Map<string, string[]> {
  const adjacency = new Map<string, string[]>(preset.buses.map((bus) => [bus.key, []]));
  for (const branch of preset.branches) {
    const from = adjacency.get(branch.from);
    const to = adjacency.get(branch.to);
    if (!from || !to || branch.from === branch.to) continue;
    from.push(branch.to);
    to.push(branch.from);
  }
  return adjacency;
}

/** 以平衡节点为根做 BFS 分层；孤立母线兜到最后一层。 */
function layerBuses(preset: IeeePreset, adjacency: Map<string, string[]>): string[][] {
  const slack = preset.sources.find((source) => source.substation)?.bus ?? preset.sources[0]?.bus ?? preset.buses[0]?.key;
  const depth = new Map<string, number>();
  const queue: string[] = [];
  if (slack) {
    depth.set(slack, 0);
    queue.push(slack);
  }
  while (queue.length > 0) {
    const key = queue.shift() as string;
    const nextDepth = (depth.get(key) ?? 0) + 1;
    for (const next of adjacency.get(key) ?? []) {
      if (depth.has(next)) continue;
      depth.set(next, nextDepth);
      queue.push(next);
    }
  }
  const maxDepth = Math.max(0, ...depth.values());
  for (const bus of preset.buses) {
    if (!depth.has(bus.key)) depth.set(bus.key, maxDepth);
  }
  const layers = Array.from({ length: maxDepth + 1 }, () => [] as string[]);
  for (const bus of preset.buses) {
    layers[depth.get(bus.key) ?? 0].push(bus.key);
  }
  return layers;
}

function layerIndex(layers: string[][]): Map<string, number> {
  const index = new Map<string, number>();
  for (const layer of layers) {
    layer.forEach((key, position) => index.set(key, position));
  }
  return index;
}

/** 重心排序：按相邻层邻居的平均行号重排，用于压住层间交叉。 */
function sortLayerByBarycenter(layer: string[], index: Map<string, number>, adjacency: Map<string, string[]>): string[] {
  return layer
    .map((key, position) => {
      const rows = (adjacency.get(key) ?? [])
        .map((neighbor) => index.get(neighbor))
        .filter((row): row is number => row !== undefined);
      const score = rows.length > 0 ? rows.reduce((sum, row) => sum + row, 0) / rows.length : position;
      return { key, score, position };
    })
    .sort((first, second) => first.score - second.score || first.position - second.position)
    .map((entry) => entry.key);
}

function refineLayers(layers: string[][], adjacency: Map<string, string[]>, sweeps: number): string[][] {
  const next = layers.map((layer) => [...layer]);
  for (let sweep = 0; sweep < sweeps; sweep += 1) {
    for (let depth = 1; depth < next.length; depth += 1) {
      next[depth] = sortLayerByBarycenter(next[depth], layerIndex(next), adjacency);
    }
    for (let depth = next.length - 2; depth >= 0; depth -= 1) {
      next[depth] = sortLayerByBarycenter(next[depth], layerIndex(next), adjacency);
    }
  }
  return next;
}

/** 层号为列、层内行号为行；vertical 时两轴互换（自上而下的纵向布局）。 */
function positionLayers(layers: string[][], vertical: boolean): Map<string, Point> {
  const widest = Math.max(1, ...layers.map((layer) => layer.length));
  const positions = new Map<string, Point>();
  layers.forEach((layer, depth) => {
    const offset = (widest - layer.length) / 2;
    layer.forEach((key, row) => {
      const along = depth * COLUMN_GAP;
      const across = (row + offset - (widest - 1) / 2) * ROW_GAP;
      positions.set(key, vertical ? { x: across, y: along } : { x: along, y: across });
    });
  });
  return positions;
}

/**
 * 行坐标松弛：每层的母线按相邻层邻居的平均行位重排，再按最小行距撑开。
 * 层内顺序沿用重心排序的结果（松弛只调位置不调次序），连线因此更短、交叉更少。
 */
function relaxRowCoordinates(
  layers: string[][],
  adjacency: Map<string, string[]>,
  iterations: number
): Map<string, number> {
  const widest = Math.max(1, ...layers.map((layer) => layer.length));
  const rows = new Map<string, number>();
  layers.forEach((layer) => {
    const offset = (widest - layer.length) / 2;
    layer.forEach((key, index) => rows.set(key, (index + offset - (widest - 1) / 2) * ROW_GAP));
  });
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    for (const layer of layers) {
      const relaxed = layer.map((key) => {
        const neighborRows = (adjacency.get(key) ?? [])
          .map((neighbor) => rows.get(neighbor))
          .filter((value): value is number => value !== undefined);
        if (neighborRows.length === 0) return rows.get(key) ?? 0;
        return neighborRows.reduce((sum, value) => sum + value, 0) / neighborRows.length;
      });
      for (let index = 1; index < relaxed.length; index += 1) {
        relaxed[index] = Math.max(relaxed[index], relaxed[index - 1] + ROW_GAP);
      }
      for (let index = relaxed.length - 2; index >= 0; index -= 1) {
        relaxed[index] = Math.min(relaxed[index], relaxed[index + 1] - ROW_GAP);
      }
      layer.forEach((key, index) => rows.set(key, relaxed[index]));
    }
  }
  return rows;
}

function positionLayersFromRows(
  layers: string[][],
  rows: Map<string, number>,
  vertical: boolean
): Map<string, Point> {
  const positions = new Map<string, Point>();
  layers.forEach((layer, depth) => {
    layer.forEach((key) => {
      const along = depth * COLUMN_GAP;
      const across = rows.get(key) ?? 0;
      positions.set(key, vertical ? { x: across, y: along } : { x: along, y: across });
    });
  });
  return positions;
}

function segmentsCross(firstStart: Point, firstEnd: Point, secondStart: Point, secondEnd: Point): boolean {
  const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const firstA = cross(firstStart, firstEnd, secondStart);
  const firstB = cross(firstStart, firstEnd, secondEnd);
  const secondA = cross(secondStart, secondEnd, firstStart);
  const secondB = cross(secondStart, secondEnd, firstEnd);
  return firstA * firstB < 0 && secondA * secondB < 0;
}

/**
 * 路由只按端子朝向折线：同一个层间空档里并排两个设备时，横向走线会从另一个设备身上穿过去。
 * 这里在压到无关图元时换一条仍然全正交的路径（L 形，或把横段抬/压到挡路图元的另一侧）。
 * 返回 null 表示原路径就是最干净的。
 */
function dodgeRouteAroundBoxes(
  points: readonly Point[],
  boxes: readonly { id: string; rect: SelectionRect }[]
): Point[] | null {
  const countHits = (path: readonly Point[]): number => {
    let count = 0;
    for (let index = 1; index < path.length; index += 1) {
      for (const box of boxes) {
        if (segmentHitsRect(path[index - 1], path[index], box.rect)) count += 1;
      }
    }
    return count;
  };
  const originalHits = countHits(points);
  if (originalHits === 0) return null;
  const start = points[0];
  const end = points[points.length - 1];
  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);
  const candidates: Point[][] = [
    [start, { x: end.x, y: start.y }, end],
    [start, { x: start.x, y: end.y }, end]
  ];
  for (const box of boxes) {
    for (const lane of [box.rect.top - CLEARANCE, box.rect.bottom + CLEARANCE]) {
      if (lane <= minY + CLEARANCE || lane >= maxY - CLEARANCE) continue;
      candidates.push([start, { x: start.x, y: lane }, { x: end.x, y: lane }, end]);
    }
  }
  let best: Point[] | null = null;
  let bestHits = originalHits;
  for (const candidate of candidates) {
    const hits = countHits(candidate);
    if (hits < bestHits) {
      best = candidate;
      bestHits = hits;
    }
  }
  return best;
}

function segmentHitsRect(start: Point, end: Point, rect: SelectionRect): boolean {
  const inside = (point: Point) =>
    point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
  if (inside(start) || inside(end)) return true;
  const corners = [
    { x: rect.left, y: rect.top },
    { x: rect.right, y: rect.top },
    { x: rect.right, y: rect.bottom },
    { x: rect.left, y: rect.bottom }
  ];
  for (let index = 0; index < 4; index += 1) {
    if (segmentsCross(start, end, corners[index], corners[(index + 1) % 4])) return true;
  }
  return false;
}

/**
 * 布局评分：母线段之间的交叉 + 支路直连穿过无关母线。
 * 同一个预设固定比较有限个候选，取评分最低者，保证结果可复现。
 */
function layoutScore(preset: IeeePreset, positions: Map<string, Point>): number {
  const segments = preset.branches
    .map((branch) => ({ from: branch.from, to: branch.to }))
    .filter((segment) => positions.has(segment.from) && positions.has(segment.to));
  let crossings = 0;
  for (let i = 0; i < segments.length; i += 1) {
    for (let j = i + 1; j < segments.length; j += 1) {
      const first = segments[i];
      const second = segments[j];
      if (
        first.from === second.from ||
        first.from === second.to ||
        first.to === second.from ||
        first.to === second.to
      ) {
        continue;
      }
      if (
        segmentsCross(
          positions.get(first.from) as Point,
          positions.get(first.to) as Point,
          positions.get(second.from) as Point,
          positions.get(second.to) as Point
        )
      ) {
        crossings += 1;
      }
    }
  }
  let penetrations = 0;
  for (const segment of segments) {
    for (const bus of preset.buses) {
      if (bus.key === segment.from || bus.key === segment.to) continue;
      const center = positions.get(bus.key);
      if (!center) continue;
      const rect = { left: center.x - 85, right: center.x + 85, top: center.y - 28, bottom: center.y + 28 };
      if (segmentHitsRect(positions.get(segment.from) as Point, positions.get(segment.to) as Point, rect)) {
        penetrations += 1;
      }
    }
  }
  return crossings + penetrations * 1.5;
}

function chooseLayout(preset: IeeePreset): { positions: Map<string, Point>; vertical: boolean } {
  const adjacency = buildAdjacency(preset);
  const baseLayers = layerBuses(preset, adjacency);
  let best: { positions: Map<string, Point>; vertical: boolean; score: number } | null = null;
  for (const vertical of [true]) {
    for (const sweeps of [0, 2, ORDER_SWEEPS]) {
      const layers = refineLayers(baseLayers, adjacency, sweeps);
      const candidates: Map<string, Point>[] = [positionLayers(layers, vertical)];
      for (const relaxations of [3, 8]) {
        candidates.push(positionLayersFromRows(layers, relaxRowCoordinates(layers, adjacency, relaxations), vertical));
      }
      for (const positions of candidates) {
        const score = layoutScore(preset, positions);
        if (!best || score < best.score) best = { positions, vertical, score };
      }
    }
  }
  return { positions: best!.positions, vertical: best!.vertical };
}

/** 超过这个图元规模就改用「坐标直铺 + 直角折线」，跳过 O(n²) 的重叠检测与候选布局。 */
const COARSE_GRAPH_LIMIT = 1200;

function usesCoordinateLayout(preset: IeeePreset): boolean {
  return preset.buses.length > 0 && preset.buses.every((bus) => Number.isFinite(bus.x) && Number.isFinite(bus.y));
}

/** 相邻母线的中位距离，用来把算例坐标（米/英尺）换算成像素间距。 */
function medianBranchLength(preset: IeeePreset): number {
  const byKey = new Map(preset.buses.map((bus) => [bus.key, bus]));
  const lengths: number[] = [];
  for (const branch of preset.branches) {
    const from = byKey.get(branch.from);
    const to = byKey.get(branch.to);
    if (from?.x === undefined || from.y === undefined || to?.x === undefined || to.y === undefined) continue;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length > 0) lengths.push(length);
  }
  if (lengths.length === 0) return 1;
  lengths.sort((first, second) => first - second);
  return Math.max(lengths[Math.floor(lengths.length / 2)] ?? 1, 1e-6);
}

/** 地理坐标算例的最大画布跨度：8500 节点的原始坐标跨度能到百万像素，必须压回可操作范围。 */
const MAX_COORDINATE_EXTENT = 26000;

function coordinatePositions(preset: IeeePreset, targetGap: number): Map<string, Point> {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const bus of preset.buses) {
    const x = bus.x ?? 0;
    const y = bus.y ?? 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(maxX - minX, maxY - minY);
  const byMedian = targetGap / medianBranchLength(preset);
  const byExtent = span > 0 ? MAX_COORDINATE_EXTENT / span : byMedian;
  const scale = Math.min(byMedian, byExtent);
  const positions = new Map<string, Point>();
  for (const bus of preset.buses) {
    positions.set(bus.key, {
      x: round(((bus.x ?? 0) - minX) * scale),
      y: round(((bus.y ?? 0) - minY) * scale)
    });
  }
  return positions;
}

/** 只走横竖两段的折线：路由未就绪时画布按它画线，保证不会退化成斜线。 */
function cheapOrthogonalRoute(start: Point, end: Point, horizontalFirst: boolean): Point[] {
  const points: Point[] = [{ x: round(start.x), y: round(start.y) }];
  const push = (point: Point) => {
    const last = points[points.length - 1];
    const next = { x: round(point.x), y: round(point.y) };
    if (last.x === next.x && last.y === next.y) return;
    points.push(next);
  };
  if (Math.abs(start.x - end.x) > 0.5 && Math.abs(start.y - end.y) > 0.5) {
    push(horizontalFirst ? { x: end.x, y: start.y } : { x: start.x, y: end.y });
  }
  push(end);
  // 起终点重合时也得留两个点：画布按「无 routePoints」处理会画成两端直连的斜线。
  if (points.length < 2) points.push({ x: round(end.x), y: round(end.y) });
  return points;
}

function createNode(kind: string, name?: string, sizeScale = 1): ModelNode {
  const node = createDefaultNode(kind as ModelNode["kind"], { x: 0, y: 0 });
  // 变压器模板默认 scale=3（450×342），在预设图里与其它设备同尺度更易读。
  const sized =
    sizeScale === 1
      ? node.size
      : {
          width: Math.max(8, Math.round(node.size.width * sizeScale)),
          height: Math.max(4, Math.round(node.size.height * sizeScale))
        };
  return { ...node, size: sized, scale: 1, scaleX: 1, scaleY: 1, ...(name ? { name } : {}) };
}

function branchKind(branch: PresetBranch): ModelNode["kind"] {
  if (branch.kind === "transformer") return "ac-transformer";
  if (branch.switch) return "ac-switch";
  return "ac-line";
}

/**
 * 支路设备按两端母线的相对方向摆正：横向连接保持水平，纵向连接旋转 90°，
 * 反方向用镜像把 t1 转向起点母线。设备摆正后两端端子与母线端子共线，连线是一条直线，
 * 不再出现「竖着走 → 横穿设备 → 再竖着走」的折返。
 */
function orientBranch(node: ModelNode, fromBus: ModelNode, toBus: ModelNode): ModelNode {
  const dx = toBus.position.x - fromBus.position.x;
  const dy = toBus.position.y - fromBus.position.y;
  if (Math.abs(dy) > Math.abs(dx)) {
    // rotation 90 → t1 朝上、t2 朝下
    return { ...node, rotation: dy > 0 ? 90 : 270 };
  }
  // t1 默认朝左；起点在右边时镜像，让 t1 仍朝向起点母线
  return { ...node, rotation: 0, scaleX: dx < 0 ? -1 : 1 };
}

function applyBranchParams(node: ModelNode, branch: PresetBranch, unit: IeeePreset["branchUnit"]): ModelNode {
  const params = { ...node.params };
  if (branch.kind === "transformer") {
    params.r = String(branch.r ?? 0);
    params.x = String(branch.x ?? (branch.xPercent ?? 0) / 100);
    params.fromKv = String(branch.fromKv ?? "");
    params.toKv = String(branch.toKv ?? "");
    // 变压器模板用 i_vbase / j_vbase 表示两侧电压等级
    if (branch.fromKv) params.i_vbase = String(branch.fromKv);
    if (branch.toKv) params.j_vbase = String(branch.toKv);
    if (branch.ratingMva) params.rated_capacity = String(branch.ratingMva);
    if (branch.tap) params.tap = String(branch.tap);
    if (branch.shift) params.shift = String(branch.shift);
  } else if (unit === "ohm") {
    // 配网算例给的是欧姆值，标幺换算依赖电压基准，这里原样保留并标注单位
    params.r = String(branch.rOhm ?? 0);
    params.x = String(branch.xOhm ?? 0);
    params.b = String(branch.b ?? 0);
    params.impedance_unit = "ohm";
    if (branch.ratingMva) params.rated_capacity = String(branch.ratingMva);
  } else {
    params.r = String(branch.r ?? 0);
    params.x = String(branch.x ?? 0);
    params.b = String(branch.b ?? 0);
    if (branch.ratingMva) params.rated_capacity = String(branch.ratingMva);
  }
  return { ...node, params };
}

type Side = "right" | "left" | "down" | "up";

const SIDE_VECTORS: Record<Side, Point> = {
  right: { x: 1, y: 0 },
  left: { x: -1, y: 0 },
  down: { x: 0, y: 1 },
  up: { x: 0, y: -1 }
};

/** 挂在母线某侧的第 slot 个设备（同类设备沿垂直方向并排，避免叠在一起）。 */
function placeBeside(
  bus: ModelNode,
  node: ModelNode,
  side: Side,
  slot: number,
  slotCount: number
): ModelNode {
  const outward = SIDE_VECTORS[side];
  const lateral = { x: -outward.y, y: outward.x };
  const distance = halfExtentAlong(bus, outward) + ATTACH_GAP + halfExtentAlong(node, outward);
  const offset = (slot - (slotCount - 1) / 2) * (halfExtentAlong(node, lateral) * 2 + SIBLING_GAP);
  return {
    ...node,
    position: {
      x: round(bus.position.x + outward.x * distance + lateral.x * offset),
      y: round(bus.position.y + outward.y * distance + lateral.y * offset)
    }
  };
}

function groupByBus<T extends { bus: string }>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(item.bus);
    if (group) group.push(item);
    else groups.set(item.bus, [item]);
  }
  return groups;
}

/**
 * 把预设数据展开成画布上的节点与边：
 * 母线按「BFS 分层 + 重心排序」布局（两种朝向取交叉最少者），支路设备落在两端母线中点，
 * 电源/负荷/电容器挂在母线外侧，最后用宿主的自动铺开算法消除剩余重叠。
 */
/**
 * 末轮微调：个别设备的两条接线会压到同层另一个设备/负荷的图形上。
 * 只沿分层轴尝试几个偏移，取「压线最少且自身不与其它图元相碰」的位置，结果可复现。
 */
function polishDevicePositions(
  nodes: ModelNode[],
  devices: ModelNode[],
  links: Link[],
  vertical: boolean
): void {
  // 末轮微调：个别设备的两条接线会压到同层另一个设备/负荷的图形上。
  // 只沿分层轴尝试几个偏移，取「压线最少且自身不与其它图元相碰」的位置，结果可复现。
  const boxesOverlap = (first: SelectionRect, second: SelectionRect, padding: number) =>
    first.left < second.right + padding &&
    first.right + padding > second.left &&
    first.top < second.bottom + padding &&
    first.bottom + padding > second.top;
  const linksByDevice = new Map<string, Link[]>();
  for (const link of links) {
    const list = linksByDevice.get(link.device.id);
    if (list) list.push(link);
    else linksByDevice.set(link.device.id, [link]);
  }
  const clipCount = (device: ModelNode): number => {
    let count = 0;
    for (const link of linksByDevice.get(device.id) ?? []) {
      const start = projectPointToNodeBoundary(link.bus, device.position);
      const end = getTerminalPoint(device, link.terminal);
      for (const node of nodes) {
        if (node.id === device.id || node.id === link.bus.id) continue;
        if (segmentHitsRect(start, end, nodeRect(node))) count += 1;
      }
    }
    return count;
  };
  const collisionCount = (device: ModelNode): number => {
    const rect = nodeRect(device);
    let count = 0;
    for (const node of nodes) {
      if (node.id === device.id) continue;
      if (boxesOverlap(rect, nodeRect(node), SPREAD_SEPARATION / 2)) count += 1;
    }
    return count;
  };
  for (const device of devices) {
    const origin = { ...device.position };
    let bestPosition = origin;
    let bestScore = clipCount(device) + collisionCount(device) * 4;
    for (const offset of [90, -90, 180, -180]) {
      device.position = {
        x: round(origin.x + (vertical ? 0 : offset)),
        y: round(origin.y + (vertical ? offset : 0))
      };
      const score = clipCount(device) + collisionCount(device) * 4;
      if (score < bestScore) {
        bestScore = score;
        bestPosition = device.position;
      }
    }
    device.position = bestPosition;
  }

}

export function buildPresetGraph(preset: IeeePreset): PresetGraph {
  const coarse = preset.buses.length + preset.branches.length > COARSE_GRAPH_LIMIT;
  const coordinate = usesCoordinateLayout(preset);
  // 大算例把图元画小：8500 节点若用 150×36 的母线，任何缩放级别都是一团色块。
  const sizeScale = coarse ? 0.24 : 1;
  const { positions, vertical } = coordinate
    ? { positions: coordinatePositions(preset, coarse ? 46 : 160), vertical: false }
    : chooseLayout(preset);
  const nodes: ModelNode[] = [];
  const busByKey = new Map<string, ModelNode>();

  for (const bus of preset.buses) {
    const point = positions.get(bus.key) ?? { x: 0, y: 0 };
    const node = createNode("ac-bus", bus.label, sizeScale);
    const params = { ...node.params };
    params.rated_voltage = String(bus.voltageKv);
    params.vbase = String(bus.voltageKv);
    if (bus.loadP || bus.loadQ) {
      // 母线模板没有负荷字段，聚合负荷单独建成负荷设备，这里只记录备注
      params.preset_load_mw = String(bus.loadP ?? 0);
      params.preset_load_mvar = String(bus.loadQ ?? 0);
    }
    const busNode: ModelNode = { ...node, position: { x: round(point.x), y: round(point.y) }, params };
    nodes.push(busNode);
    busByKey.set(bus.key, busNode);
  }

  const devices: ModelNode[] = [];
  const links: Link[] = [];
  for (const branch of preset.branches) {
    const fromBus = busByKey.get(branch.from);
    const toBus = busByKey.get(branch.to);
    if (!fromBus || !toBus) continue;
    const midpoint = {
      x: round((fromBus.position.x + toBus.position.x) / 2),
      y: round((fromBus.position.y + toBus.position.y) / 2)
    };
    const branchNode: ModelNode = {
      ...orientBranch(
        applyBranchParams(createNode(branchKind(branch), undefined, sizeScale), branch, preset.branchUnit),
        fromBus,
        toBus
      ),
      name: branch.label ?? `${fromBus.name}—${toBus.name}`,
      position: midpoint
    };
    nodes.push(branchNode);
    devices.push(branchNode);
    links.push({ bus: fromBus, device: branchNode, terminal: "t1", reversed: false });
    links.push({ bus: toBus, device: branchNode, terminal: "t2", reversed: true });
  }

  // 挂接设备放在分层方向的侧向（层与层之间的空档留给支路设备与端点连线）。
  const loadSide: Side = vertical ? "right" : "down";
  const auxSide: Side = vertical ? "left" : "up";

  const sourceGroups = groupByBus(preset.sources);
  for (const [busKey, group] of sourceGroups) {
    const bus = busByKey.get(busKey);
    if (!bus) continue;
    group.forEach((source, slot) => {
      const node = createNode("ac-source", source.label, sizeScale);
      const params = { ...node.params };
      params.p = String(source.p);
      params.q = String(source.q);
      params.u = String(source.v);
      if (source.pMax !== undefined) params.p_max = String(source.pMax);
      if (source.qMax !== undefined) params.q_max = String(source.qMax);
      if (source.qMin !== undefined) params.q_min = String(source.qMin);
      if (source.voltageKv !== undefined) params.rated_voltage = String(source.voltageKv);
      // 平衡节点用 PH（交流发电机允许的控制模式只有 PV/PQ/PH，写 "Slack" 会被后端枚举校验拦下）
      if (source.substation) params.control_type = "PH";
      const sourceNode = placeBeside(bus, { ...node, params }, auxSide, slot, group.length);
      nodes.push(sourceNode);
      devices.push(sourceNode);
      links.push({ bus, device: sourceNode, terminal: sourceNode.terminals[0]?.id ?? "t1", reversed: false });
    });
  }

  const loadGroups = groupByBus(preset.loads ?? []);
  for (const [busKey, group] of loadGroups) {
    const bus = busByKey.get(busKey);
    if (!bus) continue;
    group.forEach((load, slot) => {
      const node = createNode("ac-load", load.label, sizeScale);
      const params = { ...node.params };
      params.p = String(load.p);
      params.q = String(load.q);
      params.rated_capacity = String(load.p);
      if (load.voltageKv !== undefined) params.rated_voltage = String(load.voltageKv);
      const loadNode = placeBeside(bus, { ...node, params }, loadSide, slot, group.length);
      nodes.push(loadNode);
      devices.push(loadNode);
      links.push({ bus, device: loadNode, terminal: loadNode.terminals[0]?.id ?? "t1", reversed: false });
    });
  }

  const shuntGroups = groupByBus(preset.shunts ?? []);
  for (const [busKey, group] of shuntGroups) {
    const bus = busByKey.get(busKey);
    if (!bus) continue;
    // 电容器与电源同侧排队，避免与负荷连成对角、线压设备
    const sourceCount = sourceGroups.get(busKey)?.length ?? 0;
    const total = sourceCount + group.length;
    group.forEach((shunt, slot) => {
      const node = createNode("ac-capacitor", shunt.label, sizeScale);
      const params = { ...node.params };
      params.rated_reactive_power = String(shunt.qMvar);
      params.q = String(shunt.qMvar);
      if (shunt.voltageKv !== undefined) params.rated_voltage = String(shunt.voltageKv);
      const shuntNode = placeBeside(bus, { ...node, params }, auxSide, sourceCount + slot, total);
      nodes.push(shuntNode);
      devices.push(shuntNode);
      links.push({ bus, device: shuntNode, terminal: shuntNode.terminals[0]?.id ?? "t1", reversed: false });
    });
  }

  // 母线格点固定，只把挂接设备/支路设备推开：既保证不重叠，也不打乱分层骨架。
  if (!coarse) {
    const busRects = [...busByKey.values()].map(nodeRect);
    const deltas = autoSpreadMovableRects(
      devices.map((node) => ({ id: node.id, rect: nodeRect(node) })),
      busRects,
      { padding: SPREAD_PADDING, minSeparation: SPREAD_SEPARATION }
    );
    if (deltas.size > 0) {
      for (const node of devices) {
        const delta = deltas.get(node.id);
        if (!delta) continue;
        node.position = { x: round(node.position.x + delta.x), y: round(node.position.y + delta.y) };
      }
    }
    polishDevicePositions(nodes, devices, links, vertical);
  }

  // 归一化到第一象限并留边距（坐标是中心点，按包围盒平移）。
  const rects = nodes.map(nodeRect);
  let minLeft = Number.POSITIVE_INFINITY;
  let minTop = Number.POSITIVE_INFINITY;
  for (const rect of rects) {
    if (rect.left < minLeft) minLeft = rect.left;
    if (rect.top < minTop) minTop = rect.top;
  }
  const shiftX = round(MARGIN - minLeft);
  const shiftY = round(MARGIN - minTop);
  for (const node of nodes) {
    node.position = { x: round(node.position.x + shiftX), y: round(node.position.y + shiftY) };
  }
  // 母线端子 id 由边顺序决定：先按方向角度排边，再让宿主同步出端子，
  // 最后把每个端子摆到「朝向它那台设备」的那条边，并沿边分散开。
  const draftEdges: Edge[] = orderLinksByDirection(links).map((link, index) => ({
    id: `edge-${index + 1}`,
    sourceId: link.reversed ? link.device.id : link.bus.id,
    targetId: link.reversed ? link.bus.id : link.device.id,
    sourceTerminalId: link.reversed ? link.terminal : "t1",
    targetTerminalId: link.reversed ? "t1" : link.terminal
  }));
  const synced = synchronizeBusTerminalsWithEdges(nodes, draftEdges);
  const nodeById = new Map(synced.nodes.map((node) => [node.id, node]));
  const busAnchors = assignBusSideAnchors(synced.edges, nodeById);
  const edges: Edge[] = synced.edges.map((edge) => {
    const source = nodeById.get(edge.sourceId);
    const target = nodeById.get(edge.targetId);
    // 端点必须取「这条边真正分到的那个端子」，不能用数组下标推算：
    // 端子 id 是宿主按边顺序重新分配的，下标与 id 一旦错位，端点就会落在别的锚点上，
    // 画面上表现为「线路没有连到锚点，拖动后才接上」。
    const pointOf = (
      self: ModelNode | undefined,
      terminalId: string | undefined,
      isBus: boolean
    ): Point | undefined => {
      if (!self) return undefined;
      if (!isBus) return getTerminalPoint(self, terminalId);
      const anchor = busAnchors.get(`${edge.id}:${self.id}`) ?? { x: 0.5, y: 0 };
      const terminal =
        self.terminals.find((candidate) => candidate.id === terminalId) ?? self.terminals[0];
      if (terminal) terminal.anchor = anchor;
      return busTerminalPoint(self, anchor);
    };
    return {
      ...edge,
      sourcePoint: pointOf(source, edge.sourceTerminalId, source?.kind === "ac-bus"),
      targetPoint: pointOf(target, edge.targetTerminalId, target?.kind === "ac-bus")
    };
  });

  // 节点已平移到从 MARGIN 开始，所以画布尺寸取「最大坐标」而不是跨度：
  // 路由 bounds 也用它，跨度会让最外侧图元落在 bounds 之外，路由直接返回空点。
  const shiftedRects = synced.nodes.map(nodeRect);
  let maxRight = 0;
  let maxBottom = 0;
  for (const rect of shiftedRects) {
    if (rect.right > maxRight) maxRight = rect.right;
    if (rect.bottom > maxBottom) maxBottom = rect.bottom;
  }
  const width = round(maxRight);
  const height = round(maxBottom);

  // 画布在「未就绪」阶段直接按 edge.routePoints 画线（routeEdgesForSavedPathRendering），
  // 没有 routePoints 的边会退化成两端直连的斜线。所以生成时就写入折线。
  // 宿主路由约 10ms/条且随图元数暴涨（IEEE 300 要 30s），只在算例不大时用它做绕障；
  // 大算例的连线本就由网格/地理坐标决定，直接用直角折线。
  const cheapRoute = coordinate || edges.length > 160;
  if (cheapRoute) {
    const allBoxes = synced.nodes.map((node) => ({ id: node.id, rect: nodeRect(node) }));
    // 绕障本身是 O(边 × 图元)，只在小算例上跑；大算例按几何朝向直连。
    const dodgeBudget = edges.length <= 1000;
    for (const edge of edges) {
      const anchor =
        busAnchors.get(`${edge.id}:${edge.sourceId}`) ?? busAnchors.get(`${edge.id}:${edge.targetId}`);
      const start = edge.sourcePoint ?? { x: 0, y: 0 };
      const end = edge.targetPoint ?? { x: 0, y: 0 };
      const preferHorizontal = anchor
        ? Math.abs(anchor.x) >= Math.abs(anchor.y)
        : Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
      // 只把「落在连线包围盒附近」的图元交给绕障：全量过滤会让大算例退化成 O(边 × 图元)。
      const margin = 320;
      const near = {
        left: Math.min(start.x, end.x) - margin,
        right: Math.max(start.x, end.x) + margin,
        top: Math.min(start.y, end.y) - margin,
        bottom: Math.max(start.y, end.y) + margin
      };
      const boxes = dodgeBudget
        ? allBoxes.filter(
            (box) =>
              box.id !== edge.sourceId &&
              box.id !== edge.targetId &&
              box.rect.left < near.right &&
              box.rect.right > near.left &&
              box.rect.top < near.bottom &&
              box.rect.bottom > near.top
          )
        : [];
      // 两种 L 形都试一次：取压到图元更少的那条（端子朝向只决定优先顺序）。
      const candidates = [
        cheapOrthogonalRoute(start, end, preferHorizontal),
        cheapOrthogonalRoute(start, end, !preferHorizontal)
      ].map((points) => {
        const dodged = boxes.length > 0 ? dodgeRouteAroundBoxes(points, boxes) : null;
        return dodged ?? points;
      });
      const hits = (points: Point[]) =>
        boxes.reduce(
          (total, box) =>
            total +
            (points.some((point, index) => index > 0 && segmentHitsRect(points[index - 1], point, box.rect)) ? 1 : 0),
          0
        );
      const chosen = candidates.length < 2 || hits(candidates[0]) <= hits(candidates[1]) ? candidates[0] : candidates[1];
      edge.routePoints = chosen.map((point) => ({ x: round(point.x), y: round(point.y) }));
    }
    return { nodes: synced.nodes, edges, width, height };
  }

  const routed = routeEdgesForStoredRendering(synced.nodes, edges, { width, height });
  const pointsByEdgeId = new Map(routed.map((route) => [route.edgeId, route.points]));
  // 路由只认端子方向，遇到同一条带里并排的另一个设备会直接横穿过去；
  // 这里在压到无关图元时换一条仍正交的绕行路径。
  const nodeBoxes = synced.nodes.map((node) => ({ id: node.id, rect: nodeRect(node) }));
  for (const edge of edges) {
    const points = pointsByEdgeId.get(edge.id);
    if (!points || points.length < 2) continue;
    const boxes = nodeBoxes.filter((box) => box.id !== edge.sourceId && box.id !== edge.targetId);
    const dodged = dodgeRouteAroundBoxes(points, boxes);
    edge.routePoints = (dodged ?? points).map((point) => ({ x: round(point.x), y: round(point.y) }));
  }
  return { nodes: synced.nodes, edges, width, height };
}









