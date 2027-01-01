import { describe, expect, test } from "vitest";
import { snapSingleTerminalAnchorToNearestSide } from "./App";
import {
  singleTerminalAnchorForCanvasSide,
  singleTerminalCanvasSide,
  snapSingleTerminalAnchorToPerimeter
} from "./transformUtils";
import { createDefaultNode, DEVICE_LIBRARY, mirrorNodes, type ModelNode } from "./model";
import {
  createRoutableLineDeviceFromEndpoints,
  getTerminalPoint,
  getRouteEndpointNormal,
  normalizeNodeTerminalsByTemplate,
  rebuildSingleConnectionRoute,
  redrawRoutableLineDeviceRoutes,
  routableLineDeviceCanvasPoints
} from "./model-routing";

describe("single terminal anchor snapping", () => {
  test("snaps a dragged single terminal to the nearest side midpoint", () => {
    const node = createDefaultNode("ac-ground-disconnector", { x: 100, y: 100 });

    expect(snapSingleTerminalAnchorToNearestSide(node, { x: 100, y: -20 })).toEqual({ x: 0, y: -0.5 });
    expect(snapSingleTerminalAnchorToNearestSide(node, { x: 100, y: 220 })).toEqual({ x: 0, y: 0.5 });
    expect(snapSingleTerminalAnchorToNearestSide(node, { x: -40, y: 100 })).toEqual({ x: -0.5, y: 0 });
    expect(snapSingleTerminalAnchorToNearestSide(node, { x: 240, y: 100 })).toEqual({ x: 0.5, y: 0 });
  });

  test("only returns one of the four allowed side midpoints", () => {
    const node = createDefaultNode("ac-ground-disconnector", { x: 100, y: 100 });
    const allowed = new Set(["0:-0.5", "0.5:0", "0:0.5", "-0.5:0"]);

    for (const point of [
      { x: 100, y: -20 },
      { x: 240, y: 100 },
      { x: 100, y: 220 },
      { x: -40, y: 100 }
    ]) {
      const anchor = snapSingleTerminalAnchorToNearestSide(node, point);
      expect(allowed.has(`${anchor.x}:${anchor.y}`)).toBe(true);
    }
  });

  test("accounts for node rotation and mirror sign when snapping terminals", () => {
    const rotated = { ...createDefaultNode("ac-ground-disconnector", { x: 100, y: 100 }), rotation: 90 };
    const mirrored = { ...createDefaultNode("ac-ground-disconnector", { x: 100, y: 100 }), scaleX: -1 };

    expect(snapSingleTerminalAnchorToNearestSide(rotated, { x: 100, y: 220 })).toEqual({ x: 0.5, y: 0 });
    expect(snapSingleTerminalAnchorToNearestSide(mirrored, { x: 240, y: 100 })).toEqual({ x: -0.5, y: 0 });
  });
});

describe("单端设备端子四周自由滑移、磁吸对齐与全生命周期变换兼容", () => {
  test("支持沿四条外边框连续滑移、端角内缩、中点磁吸与对端同轴对齐磁吸", () => {
    const node: ModelNode = {
      ...createDefaultNode("dc-pv-source", { x: 200, y: 100 }),
      size: { width: 150, height: 100 }
    };
    // 底边偏右 30px（远离中点超过 10px）：落在底边非中点 x = 30/150 = 0.2
    expect(snapSingleTerminalAnchorToPerimeter(node, { x: 230, y: 170 })).toEqual({ x: 0.2, y: 0.5 });
    // 底边靠近中点 5px：自动磁吸到中点 0
    expect(snapSingleTerminalAnchorToPerimeter(node, { x: 205, y: 170 })).toEqual({ x: 0, y: 0.5 });
    // 贴近右下角：沿边内缩至 0.4，保持 y = 0.5 明确外法向
    expect(snapSingleTerminalAnchorToPerimeter(node, { x: 274, y: 180 })).toEqual({ x: 0.4, y: 0.5 });
    // 有已连对端端子在 x = 236：鼠标在 230（距 236 仅 6px <= 12px）自动磁吸对齐到 x = 236 -> 36/150 = 0.24
    expect(
      snapSingleTerminalAnchorToPerimeter(node, { x: 230, y: 170 }, { alignTargets: [{ x: 236, y: 300 }] })
    ).toEqual({ x: 0.24, y: 0.5 });
    // 按住 Shift（snapToMidpointsOnly）：强制仅吸附四边正中
    expect(
      snapSingleTerminalAnchorToPerimeter(node, { x: 230, y: 170 }, { snapToMidpointsOnly: true })
    ).toEqual({ x: 0, y: 0.5 });
  });

  test("镜像与旋转单端设备的画布方位换算和拖拽坐标保持精准一致", () => {
    const mirroredWind: ModelNode = {
      ...createDefaultNode("ac-wind-source", { x: 180, y: 174 }),
      size: { width: 150, height: 94 },
      scaleX: -1
    };
    // 拖到底边偏右 30px（x=210）：因 scaleX=-1，局部 anchor.x = -0.2，还原到画布点必须仍在 x=210
    const anchor = snapSingleTerminalAnchorToPerimeter(mirroredWind, { x: 210, y: 240 });
    expect(anchor).toEqual({ x: -0.2, y: 0.5 });
    const patchedWind: ModelNode = {
      ...mirroredWind,
      terminals: [{ ...mirroredWind.terminals[0], anchor }]
    };
    expect(getTerminalPoint(patchedWind, "t1").x).toBe(210);
    expect(singleTerminalCanvasSide(patchedWind, anchor)).toBe("bottom");

    // 旋转 180° 的单端储能：属性栏切到画布“上”，端子必须落在画布正上方且外法向向上 (0, -1)
    const rotatedStorage: ModelNode = {
      ...createDefaultNode("ac-storage", { x: 1620, y: 1450 }),
      rotation: 180
    };
    const topAnchor = singleTerminalAnchorForCanvasSide(rotatedStorage, "top");
    const patchedStorage: ModelNode = {
      ...rotatedStorage,
      terminals: [{ ...rotatedStorage.terminals[0], anchor: topAnchor }]
    };
    const topPoint = getTerminalPoint(patchedStorage, "t1");
    expect(topPoint.x).toBe(1620);
    expect(topPoint.y).toBeLessThan(1450);
    const topNormal = getRouteEndpointNormal(patchedStorage, topPoint, { x: 1620, y: 1200 }, "t1");
    expect(topNormal.x).toBeCloseTo(0, 5);
    expect(topNormal.y).toBe(-1);
    expect(singleTerminalCanvasSide(patchedStorage, topAnchor)).toBe("top");
  });

  test("单端设备移端子至底边/顶边后，相连普通联络线与自适应线路（routable-line）同步从破折形拉直", () => {
    const bounds = { width: 1200, height: 800 };
    // 1. 自适应线路（模拟交流风电 -> 风机变流器）：默认风电端子在右侧，连线呈破折状（>2 点）
    const wind: ModelNode = {
      ...createDefaultNode("ac-wind-source", { x: 200, y: 160 }),
      id: "wind-1",
      scaleX: -1
    };
    const converter: ModelNode = {
      ...createDefaultNode("acdc-converter", { x: 200, y: 360 }),
      id: "conv-1"
    };
    const converterTop = {
      ...converter,
      terminals: [
        { ...converter.terminals[0], anchor: { x: 0, y: -0.5 } },
        ...converter.terminals.slice(1)
      ]
    };
    const acLineTemplate = DEVICE_LIBRARY.find((item) => item.kind === "ac-routable-line")!;
    const rawRoutableLine = createRoutableLineDeviceFromEndpoints(
      acLineTemplate,
      getTerminalPoint(wind, "t1"),
      getTerminalPoint(converterTop, "t1"),
      undefined,
      {
        source: { nodeId: wind.id, terminalId: "t1" },
        target: { nodeId: converterTop.id, terminalId: "t1" }
      }
    );
    const [routableLine] = redrawRoutableLineDeviceRoutes([wind, converterTop, rawRoutableLine], [rawRoutableLine.id], bounds);
    expect(routableLine).toBeTruthy();
    expect(routableLineDeviceCanvasPoints(routableLine).length).toBeGreaterThan(2);

    // 将风电端子移至画布视觉底边（自动对准正下方变流器顶部端子），重路由后拉成 2 点笔直竖线
    const windBottomAnchor = singleTerminalAnchorForCanvasSide(wind, "bottom");
    const movedWind: ModelNode = { ...wind, terminals: [{ ...wind.terminals[0], anchor: windBottomAnchor }] };
    const nextNodes = [movedWind, converterTop, routableLine];
    const [straightLine] = redrawRoutableLineDeviceRoutes(nextNodes, [routableLine.id], bounds, [wind, converterTop, routableLine]);
    const straightPts = routableLineDeviceCanvasPoints(straightLine);
    expect(straightPts.length).toBeGreaterThanOrEqual(2);
    // 全部点落在同一条竖直线上（零弯折笔直连线，彻底消除旧破折形）
    expect(straightPts.every((pt) => pt.x === straightPts[0].x)).toBe(true);
    expect(straightPts[straightPts.length - 1].y).toBeGreaterThan(straightPts[0].y);

    // 2. 普通联络线（模拟柴油发电机 -> 上方开关）：移端子到顶边并清旧破折点后拉成笔直竖线
    const breaker: ModelNode = {
      ...createDefaultNode("ac-box-breaker", { x: 600, y: 200 }),
      id: "brk-1",
      rotation: 90
    };
    const diesel: ModelNode = {
      ...createDefaultNode("ac-diesel-source", { x: 600, y: 420 }),
      id: "diesel-1"
    };
    const dieselTopAnchor = singleTerminalAnchorForCanvasSide(diesel, "top");
    const movedDiesel: ModelNode = { ...diesel, terminals: [{ ...diesel.terminals[0], anchor: dieselTopAnchor }] };
    const draftDieselEdge = {
      id: "edge-diesel-brk",
      sourceId: movedDiesel.id,
      targetId: breaker.id,
      sourceTerminalId: "t1",
      targetTerminalId: "t2"
    };
    const [rebuiltEdge] = rebuildSingleConnectionRoute(
      [breaker, movedDiesel],
      [draftDieselEdge],
      draftDieselEdge.id,
      bounds
    );
    const rebuiltPts = rebuiltEdge?.routePoints ?? [];
    expect(rebuiltPts.length).toBeGreaterThanOrEqual(2);
    expect(rebuiltPts.every((pt) => pt.x === rebuiltPts[0].x)).toBe(true);
  });

  test("单端设备改完自定义端子位置后，移动、缩放、镜像、复制与重载归一化均完整保留且几何准确", () => {
    const base = createDefaultNode("ac-diesel-source", { x: 500, y: 400 });
    const customAnchor = { x: 0.25, y: -0.5 };
    const customized: ModelNode = {
      ...base,
      terminals: [{ ...base.terminals[0], anchor: customAnchor }]
    };

    // 1. 重载模板归一化：保留自定义单端锚点
    const normalized = normalizeNodeTerminalsByTemplate(customized);
    expect(normalized.terminals[0].anchor).toEqual(customAnchor);

    // 2. 移动（+120, -40）：端子点等量平移
    const beforePt = getTerminalPoint(customized, "t1");
    const moved: ModelNode = { ...customized, position: { x: 620, y: 360 } };
    const movedPt = getTerminalPoint(moved, "t1");
    expect(movedPt).toEqual({ x: beforePt.x + 120, y: beforePt.y - 40 });

    // 3. 缩放（scaleX=2, scaleY=1.5）：端子紧贴缩放后的顶边对应比例位置，外法向仍垂直向上
    const scaled: ModelNode = { ...customized, scale: 2, scaleX: 2, scaleY: 1.5 };
    const scaledPt = getTerminalPoint(scaled, "t1");
    expect(scaledPt.x).toBe(Math.round(500 + 0.25 * customized.size.width * 2));
    expect(scaledPt.y).toBeLessThan(beforePt.y);
    expect(getRouteEndpointNormal(scaled, scaledPt, { x: scaledPt.x, y: 100 }, "t1")).toEqual({ x: 0, y: -1 });

    // 4. 水平镜像：端子同步镜像到中心左侧对称位置
    const [mirrored] = mirrorNodes([customized], [customized.id], "horizontal");
    const mirroredPt = getTerminalPoint(mirrored, "t1");
    expect(mirroredPt.x).toBe(Math.round(500 - 0.25 * customized.size.width));
    expect(mirroredPt.y).toBe(beforePt.y);

    // 5. 深拷贝复制：保留自定义端子锚点
    const cloned: ModelNode = structuredClone({ ...customized, id: "cloned-diesel", position: { x: 800, y: 400 } });
    expect(cloned.terminals[0].anchor).toEqual(customAnchor);
    expect(getTerminalPoint(cloned, "t1").x).toBe(beforePt.x + 300);
  });
});
