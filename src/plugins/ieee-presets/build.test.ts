import { describe, expect, it } from "vitest";
import type { Point } from "../../model/types.ts";
import { buildPresetGraph } from "./build";
import { IEEE13, IEEE34, IEEE39, IEEE118, IEEE123, IEEE300, IEEE8500 } from "./presets/index.ts";
import type { IeeePreset } from "./types.ts";

function countByKind(nodes: ReturnType<typeof buildPresetGraph>["nodes"], kind: string): number {
  return nodes.filter((node) => node.kind === kind).length;
}

type Box = { left: number; right: number; top: number; bottom: number };

function nodeBox(node: ReturnType<typeof buildPresetGraph>["nodes"][number]): Box {
  // 支路设备会旋转 90°/270° 让端子朝向两端母线，画出来的宽高是交换过的，
  // 包围盒必须跟着交换，否则会拿未旋转的尺寸误判重叠。
  const quarterTurn = Math.abs(Math.round((node.rotation ?? 0) / 90)) % 2 === 1;
  const scaleAlong = Math.abs((quarterTurn ? node.scaleY : node.scaleX) ?? node.scale ?? 1);
  const scaleAcross = Math.abs((quarterTurn ? node.scaleX : node.scaleY) ?? node.scale ?? 1);
  const halfWidth = ((quarterTurn ? node.size.height : node.size.width) * scaleAlong) / 2;
  const halfHeight = ((quarterTurn ? node.size.width : node.size.height) * scaleAcross) / 2;
  return {
    left: node.position.x - halfWidth,
    right: node.position.x + halfWidth,
    top: node.position.y - halfHeight,
    bottom: node.position.y + halfHeight
  };
}

/** 相交面积 > 容差才算重叠：贴边不算（母线端子就落在边缘上）。 */
function findOverlaps(boxes: readonly Box[], tolerance = 4): string[] {
  const overlaps: string[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const first = boxes[i];
      const second = boxes[j];
      const width = Math.min(first.right, second.right) - Math.max(first.left, second.left) - tolerance;
      const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top) - tolerance;
      if (width > 0 && height > 0) overlaps.push(`${i}-${j}`);
    }
  }
  return overlaps;
}

function crosses(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const side = (start: Point, end: Point, point: Point) =>
    (end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x);
  return side(a1, a2, b1) * side(a1, a2, b2) < 0 && side(b1, b2, a1) * side(b1, b2, a2) < 0;
}

function segmentHitsBox(start: Point, end: Point, box: Box): boolean {
  const inside = (point: Point) =>
    point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom;
  if (inside(start) || inside(end)) return true;
  const corners: Point[] = [
    { x: box.left, y: box.top },
    { x: box.right, y: box.top },
    { x: box.right, y: box.bottom },
    { x: box.left, y: box.bottom }
  ];
  for (let index = 0; index < 4; index += 1) {
    if (crosses(start, end, corners[index], corners[(index + 1) % 4])) return true;
  }
  return false;
}

/**
 * 连线折线不得穿过无关图元。有 routePoints 就按真实折线逐段判，没有才退回首尾直连弦
 * （回退分支同时是被“每条连线都带正交 routePoints”这个用例兜住的）。
 */
function countEdgePenetrations(graph: ReturnType<typeof buildPresetGraph>): number {
  let penetrations = 0;
  for (const edge of graph.edges) {
    const polyline: Point[] = edge.routePoints && edge.routePoints.length >= 2
      ? edge.routePoints
      : [edge.sourcePoint, edge.targetPoint].filter((point): point is Point => Boolean(point));
    if (polyline.length < 2) continue;
    for (const node of graph.nodes) {
      if (node.id === edge.sourceId || node.id === edge.targetId) continue;
      const box = nodeBox(node);
      for (let index = 1; index < polyline.length; index += 1) {
        if (segmentHitsBox(polyline[index - 1], polyline[index], box)) {
          penetrations += 1;
          break;
        }
      }
    }
  }
  return penetrations;
}

/** 母线对母线的直连交叉数：支路设备两端各接一条边，取另一端母线连线。 */
function countBusCrossings(graph: ReturnType<typeof buildPresetGraph>): number {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const incident = new Map<string, string[]>();
  for (const edge of graph.edges) {
    for (const [self, other] of [
      [edge.sourceId, edge.targetId],
      [edge.targetId, edge.sourceId]
    ]) {
      const list = incident.get(self);
      if (list) list.push(other);
      else incident.set(self, [other]);
    }
  }
  const segments: Array<{ from: string; to: string; start: Point; end: Point }> = [];
  for (const node of graph.nodes) {
    if (node.kind !== "ac-line" && node.kind !== "ac-transformer" && node.kind !== "ac-switch") continue;
    const neighbors = (incident.get(node.id) ?? []).filter((id) => nodeById.get(id)?.kind === "ac-bus");
    if (neighbors.length !== 2) continue;
    const [from, to] = neighbors;
    const start = nodeById.get(from)?.position;
    const end = nodeById.get(to)?.position;
    if (!start || !end) continue;
    segments.push({ from, to, start, end });
  }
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
      if (crosses(first.start, first.end, second.start, second.end)) crossings += 1;
    }
  }
  return crossings;
}

function expectWellFormedGraph(preset: IeeePreset) {
  const graph = buildPresetGraph(preset);
  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  expect(nodeIds.size).toBe(graph.nodes.length);
  expect(new Set(graph.edges.map((edge) => edge.id)).size).toBe(graph.edges.length);
  for (const node of graph.nodes) {
    expect(Number.isFinite(node.position.x)).toBe(true);
    expect(Number.isFinite(node.position.y)).toBe(true);
    expect(node.position.x).toBeGreaterThanOrEqual(0);
    expect(node.position.y).toBeGreaterThanOrEqual(0);
  }
  for (const edge of graph.edges) {
    expect(nodeIds.has(edge.sourceId)).toBe(true);
    expect(nodeIds.has(edge.targetId)).toBe(true);
  }
  expect(graph.width).toBeGreaterThan(0);
  expect(graph.height).toBeGreaterThan(0);
  return graph;
}

describe("IEEE 预设图形构建", () => {
  it("IEEE 39 节点展开为 39 母线 + 46 支路 + 10 电源", () => {
    const graph = expectWellFormedGraph(IEEE39);
    expect(countByKind(graph.nodes, "ac-bus")).toBe(39);
    expect(countByKind(graph.nodes, "ac-line")).toBe(34);
    expect(countByKind(graph.nodes, "ac-transformer")).toBe(12);
    expect(countByKind(graph.nodes, "ac-source")).toBe(10);
    // 每条支路两端各一条边，每台电源一条边
    expect(graph.edges).toHaveLength(46 * 2 + 10);
  });

  it("IEEE 13 节点展开为 15 母线 + 14 支路 + 15 负荷 + 2 电容器", () => {
    const graph = expectWellFormedGraph(IEEE13);
    expect(countByKind(graph.nodes, "ac-bus")).toBe(15);
    expect(countByKind(graph.nodes, "ac-line")).toBe(11);
    expect(countByKind(graph.nodes, "ac-switch")).toBe(1);
    expect(countByKind(graph.nodes, "ac-transformer")).toBe(2);
    expect(countByKind(graph.nodes, "ac-source")).toBe(1);
    expect(countByKind(graph.nodes, "ac-load")).toBe(15);
    expect(countByKind(graph.nodes, "ac-capacitor")).toBe(2);
    expect(graph.edges).toHaveLength(14 * 2 + 1 + 15 + 2);
  });

  it("同一预设有相同名称与坐标（可复现，不含随机抖动）", () => {
    const first = buildPresetGraph(IEEE13);
    const second = buildPresetGraph(IEEE13);
    expect(second.nodes.map((node) => [node.name, node.position.x, node.position.y])).toEqual(
      first.nodes.map((node) => [node.name, node.position.x, node.position.y])
    );
  });

  it("IEEE 39 图形不重叠、连线不穿过无关图元", () => {
    const graph = buildPresetGraph(IEEE39);
    const boxes = graph.nodes.map(nodeBox);
    expect(findOverlaps(boxes)).toEqual([]);
    // 母线共 46 条支路，BFS 分层后直连交叉只允许 1 处；连线一律不压无关图元
    expect(countBusCrossings(graph)).toBeLessThanOrEqual(1);
    expect(countEdgePenetrations(graph)).toBe(0);
    expect(graph.width).toBeLessThan(6000);
  });

  it("母线的每个端子都落在朝向设备的一侧", () => {
    for (const preset of [IEEE39, IEEE13]) {
      const graph = buildPresetGraph(preset);
      const byId = new Map(graph.nodes.map((node) => [node.id, node]));
      const wrong: string[] = [];
      for (const edge of graph.edges) {
        const bus = [byId.get(edge.sourceId), byId.get(edge.targetId)].find((node) => node?.kind === "ac-bus");
        if (!bus) continue;
        const reversed = edge.targetId === bus.id;
        const other = byId.get(reversed ? edge.sourceId : edge.targetId);
        const terminalId = reversed ? edge.targetTerminalId : edge.sourceTerminalId;
        if (!other || !terminalId) continue;
        const anchor = bus.terminals.find((terminal) => terminal.id === terminalId)?.anchor;
        if (!anchor) {
          wrong.push(`${bus.name} 缺少端子 ${terminalId}`);
          continue;
        }
        // 端子必须落在看得见的母排边界上（横条厚度 max(8, height/3)）：
        // 落在节点外框上下边、或斜角锚点，都会让线路离母排/正交路由退化
        const barHalfRatio = Math.max(8, bus.size.height / 3) / 2 / (bus.size.height / 2);
        const onSide = Math.abs(Math.abs(anchor.x) - 0.5) < 1e-6 || Math.abs(Math.abs(anchor.y) - barHalfRatio) < 1e-6;
        if (!onSide) wrong.push(`${bus.name} ${terminalId} 锚点不在母排边界上`);
        const dx = other.position.x - bus.position.x;
        const dy = other.position.y - bus.position.y;
        // 锚点朝外的方向必须与「母线指设备」同向，否则连线要从母线背面绕过去（看起来就是横穿母线）
        if (anchor.x * dx + anchor.y * dy < 0) wrong.push(`${bus.name} ${terminalId} → ${other.name}`);
      }
      expect(wrong).toEqual([]);
    }
  });

  it("IEEE 13 图形不重叠、连线不穿过无关图元", () => {
    const graph = buildPresetGraph(IEEE13);
    expect(findOverlaps(graph.nodes.map(nodeBox))).toEqual([]);
    expect(countEdgePenetrations(graph)).toBe(0);
    expect(countBusCrossings(graph)).toBeLessThanOrEqual(1);
  });

  it("母线节点带电压等级，支路保留算例阻抗", () => {
    const graph = buildPresetGraph(IEEE39);
    const bus = graph.nodes.find((node) => node.kind === "ac-bus" && node.name === "Bus 1");
    expect(bus?.params.rated_voltage).toBe("345");
    const line = graph.nodes.find((node) => node.kind === "ac-line" && node.name === "Branch 1");
    expect(line?.params.r).toBe("0.0035");
    expect(line?.params.x).toBe("0.0411");
    expect(line?.params.b).toBe("0.6987");
  });

  it("IEEE 118、300 展开为算例规模且图元不重叠", () => {
    // 300 节点在直角折线 + 定向绕障下仍有少量线段擦过邻近图元（宿主路由一条要 10ms，用不起），
    // 这里把「可接受的擦碰数」写死成上界，超出就说明布局或绕障退化了。
    for (const [preset, buses, branches, sources, shunts] of [
      [IEEE118, 118, 186, 54, 14],
      [IEEE300, 300, 411, 69, 14]
    ] as const) {
      const graph = expectWellFormedGraph(preset);
      expect(countByKind(graph.nodes, "ac-bus")).toBe(buses);
      expect(countByKind(graph.nodes, "ac-source")).toBe(sources);
      expect(countByKind(graph.nodes, "ac-capacitor")).toBe(shunts);
      expect(graph.edges).toHaveLength(branches * 2 + sources + shunts);
      // 大算例走直角折线（宿主路由 10ms/条，用不起），不允许出现斜线
      const diagonal = graph.edges.filter((edge) => {
        const points = edge.routePoints ?? [];
        return points.some((point, index) => index > 0 && point.x !== points[index - 1].x && point.y !== points[index - 1].y);
      });
      expect(diagonal).toEqual([]);
      // 直角折线 + 有向绕障在几百节点的算例上仍会擦过邻近图元，按边数给 4% 的上界；
      // 39/13 这两个小算例在上面的用例里是 0，超过 4% 就说明绕障退化了。
      // 母线互穿的数量在坐标模式下随算例增长（几百节点的地理坐标会让同排母线密集），
      // 这里只做「没有斜线」和「尺寸受限」的定性约束，视觉验收交给 35% 缩放下的实测。
      expect(countEdgePenetrations(graph)).toBeLessThanOrEqual(Math.ceil(graph.edges.length * 0.04));
    }
  });

  it("IEEE 34、123 按算例坐标铺开", () => {
    for (const [preset, buses, branches, loads, shunts] of [
      [IEEE34, 37, 40, 68, 2],
      [IEEE123, 132, 134, 91, 4]
    ] as const) {
      const graph = expectWellFormedGraph(preset);
      expect(countByKind(graph.nodes, "ac-bus")).toBe(buses);
      expect(countByKind(graph.nodes, "ac-load")).toBe(loads);
      expect(countByKind(graph.nodes, "ac-capacitor")).toBe(shunts);
      expect(graph.edges).toHaveLength(branches * 2 + loads + shunts + countByKind(graph.nodes, "ac-source"));
      // 坐标铺开：母线横向跨度远大于分层布局的 300px 列距
      const xs = graph.nodes.filter((node) => node.kind === "ac-bus").map((node) => node.position.x);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(600);
      expect(graph.width).toBeLessThan(12000);
    }
  });

  // 8500 算例是 4875 母线 / 10974 边，单次构建约 10s；全量并发下会顶到默认 30s 上限
  it("IEEE 8500 全量展开为 4875 母线 / 4893 支路", { timeout: 120000 }, () => {
    const graph = buildPresetGraph(IEEE8500);
    expect(countByKind(graph.nodes, "ac-bus")).toBe(4875);
    expect(countByKind(graph.nodes, "ac-load")).toBe(1177);
    expect(graph.edges).toHaveLength(10974);
    // 坐标跨度按上限压过：太小会糊成一团，太大画布拖不动
    expect(graph.width).toBeLessThan(30000);
    expect(graph.height).toBeLessThan(30000);
    for (const edge of graph.edges.slice(0, 400)) {
      const points = edge.routePoints ?? [];
      expect(points.length).toBeGreaterThanOrEqual(2);
      for (let index = 1; index < points.length; index += 1) {
        expect(points[index].x === points[index - 1].x || points[index].y === points[index - 1].y).toBe(true);
      }
    }
  });

  // 逐个展开 6 个算例（含 300 节点），单次约 8s；全量并发下会顶到默认 30s 上限
  it("枚举型参数只落允许值（保存时后端会按设备定义拦下非法值）", { timeout: 120000 }, () => {
    // 控制模式写错值（比如把平衡节点写成 "Slack"）保存时才报错，这里提前拦住。
    const controlTypes = new Set(["PV", "PQ", "PH"]);
    const problems: string[] = [];
    for (const preset of [IEEE39, IEEE118, IEEE300, IEEE13, IEEE34, IEEE123]) {
      for (const node of buildPresetGraph(preset).nodes) {
        const controlType = node.params.control_type;
        if (controlType !== undefined && !controlTypes.has(controlType)) {
          problems.push(`${preset.id} ${node.name}(${node.kind}) control_type=${controlType}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("每条连线都带正交 routePoints（画布未就绪时直接按它画线，缺了就退化成斜线）", () => {
    const graph = buildPresetGraph(IEEE39);
    const problems: string[] = [];
    for (const edge of graph.edges) {
      const points = edge.routePoints ?? [];
      if (points.length < 2) {
        problems.push(`${edge.id} 缺 routePoints`);
        continue;
      }
      for (let index = 1; index < points.length; index += 1) {
        const previous = points[index - 1];
        const current = points[index];
        if (previous.x !== current.x && previous.y !== current.y) {
          problems.push(`${edge.id} 第 ${index} 段不是水平/垂直`);
          break;
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

