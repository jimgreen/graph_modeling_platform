/**
 * 自动在隔离临时空间中构建示范电网与多能流微网模型，并驱动真实无头浏览器采集软件说明书高清操作截图。
 * 输出目录：public/user-manual/screenshots/
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import net from "node:net";
import { chromium } from "@playwright/test";
import "../server/domShim.mjs";
import { apiPath, repositoryRoot } from "../server/config.mjs";
import { createDefaultNode, lockProjectEdgeTerminals } from "../src/model.ts";
import { captureExtendedBatch } from "./manual/captureExtendedBatch.mjs";

const CAPTURE_HOST = "127.0.0.1";
const CAPTURE_BACKEND_PORT = "5188";
const CAPTURE_VITE_PORT = "5187";
const SCREENSHOT_DIR = resolve(repositoryRoot, "public", "user-manual", "screenshots");

/** 探测本机可用的 Chromium / Chrome / Edge 可执行文件 */
function resolveBrowserExecutable() {
  if (process.env.E2E_BROWSER_EXECUTABLE && existsSync(process.env.E2E_BROWSER_EXECUTABLE)) {
    return process.env.E2E_BROWSER_EXECUTABLE;
  }
  const systemCandidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ];
  for (const candidate of systemCandidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  const pwRoot = join(homedir(), "AppData", "Local", "ms-playwright");
  if (existsSync(pwRoot)) {
    const dirs = readdirSync(pwRoot)
      .filter((d) => /^chromium_headless_shell-\d+$/u.test(d))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
    for (const dir of dirs) {
      const exe = join(pwRoot, dir, "chrome-headless-shell-win64", "chrome-headless-shell.exe");
      if (existsSync(exe)) return exe;
    }
  }
  return undefined;
}

async function waitForPort(host, port, timeoutMs = 35000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise((res, rej) => {
        const sock = net.connect({ host, port }, () => {
          sock.end();
          res(undefined);
        });
        sock.on("error", rej);
      });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`端口 ${port} 未在 ${timeoutMs}ms 内就绪`);
}

function spawnChild(command, args, env) {
  const child = spawn(command, args, {
    cwd: repositoryRoot,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32"
  });
  return {
    process: child,
    kill: () =>
      new Promise((res) => {
        if (child.killed || child.exitCode !== null) {
          res();
          return;
        }
        child.once("exit", () => res());
        if (process.platform === "win32") {
          spawn("taskkill", ["/pid", String(child.pid), "/f", "/t"], { shell: true });
        } else {
          child.kill("SIGTERM");
        }
      })
  };
}

/** 创建带指定名称、位置、电压基值与标准缩放尺寸的图元节点 */
function makeNode(kind, id, label, pos, opts = {}) {
  const base = createDefaultNode(kind, pos);
  const vbaseMap = opts.terminalVbase || {};
  const defaultVbase = opts.vbase || "";
  const terminals = (base.terminals || []).map((t) => ({
    ...t,
    vbase: vbaseMap[t.id] ?? (defaultVbase || t.vbase || "")
  }));
  const scale = opts.scale ?? 1;
  return {
    ...base,
    id,
    name: label,
    scale,
    scaleX: scale,
    scaleY: scale,
    size: opts.size ? { ...opts.size } : base.size,
    rotation: opts.rotation ?? base.rotation ?? 0,
    layerId: opts.layerId || "layer-default",
    terminals,
    params: {
      ...base.params,
      name: label,
      _labelText: label,
      _labelFontSize: "13",
      ...(defaultVbase ? { vbase: defaultVbase, rated_voltage: defaultVbase } : {}),
      ...(opts.params || {})
    }
  };
}

function makeEdge(id, sourceId, sourceTerminalId, targetId, targetTerminalId) {
  return {
    id,
    sourceId,
    targetId,
    sourceTerminalId: sourceTerminalId || "t1",
    targetTerminalId: targetTerminalId || "t1"
  };
}

/** 自动为连接到母线的边计算正交接入坐标，并调用 lockProjectEdgeTerminals 生成真实母线动态端子 */
function finalizeProject(rawProject) {
  const nodeMap = new Map((rawProject.nodes || []).map((n) => [n.id, n]));
  const isBus = (n) => Boolean(n && String(n.kind || "").includes("bus"));
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const computeBusPoint = (busNode, peerNode) => {
    const bw = busNode.size?.width ?? 150;
    const bh = busNode.size?.height ?? 14;
    const px = peerNode?.position?.x ?? busNode.position.x;
    const py = peerNode?.position?.y ?? busNode.position.y;
    if (bw >= bh) {
      return {
        x: clamp(px, busNode.position.x - bw / 2 + 16, busNode.position.x + bw / 2 - 16),
        y: busNode.position.y
      };
    }
    return {
      x: busNode.position.x,
      y: clamp(py, busNode.position.y - bh / 2 + 16, busNode.position.y + bh / 2 - 16)
    };
  };

  const normalizedEdges = (rawProject.edges || [])
    .filter((e) => nodeMap.has(e.sourceId) && nodeMap.has(e.targetId))
    .map((e) => {
      const sNode = nodeMap.get(e.sourceId);
      const tNode = nodeMap.get(e.targetId);
      const next = { ...e };
      if (isBus(sNode)) {
        next.sourcePoint = computeBusPoint(sNode, tNode);
      }
      if (isBus(tNode)) {
        next.targetPoint = computeBusPoint(tNode, sNode);
      }
      return next;
    });

  return lockProjectEdgeTerminals({
    ...rawProject,
    edges: normalizedEdges
  });
}

/** 构建模型 1：110kV城东变电站（双主变单母分段典型变电站） */
function buildSubstationEastProject() {
  const bus110 = makeNode("ac-bus", "bus-110", "110kV I段母线", { x: 690, y: 195 }, {
    size: { width: 760, height: 14 },
    vbase: "110"
  });
  const srcNorth = makeNode("ac-station-source", "src-north", "110kV城北电源", { x: 460, y: 60 }, {
    rotation: 90,
    vbase: "110",
    params: { p: "68.5", q: "18.2", u: "112.4" }
  });
  const brk111 = makeNode("ac-breaker-vertical", "brk-111", "111进线开关", { x: 460, y: 130 }, {
    vbase: "110"
  });
  const srcWind = makeNode("ac-wind-source", "src-wind110", "110kV风电专线", { x: 920, y: 60 }, {
    rotation: 90,
    vbase: "110",
    params: { p: "42.0", q: "6.4" }
  });
  const brk112 = makeNode("ac-breaker-vertical", "brk-112", "112风电开关", { x: 920, y: 130 }, {
    vbase: "110"
  });

  const brk101 = makeNode("ac-breaker-vertical", "brk-101", "101主变高开关", { x: 520, y: 265 }, { vbase: "110" });
  const tr1 = makeNode("ac-transformer-vertical", "tr-1", "#1主变 (50MVA)", { x: 520, y: 380 }, {
    scale: 1,
    terminalVbase: { t1: "110", t2: "10" },
    params: { i_vbase: "110", j_vbase: "10", rated_capacity: "50", i_rated_capacity: "50", j_rated_capacity: "50" }
  });
  const brk901 = makeNode("ac-breaker-vertical", "brk-901", "901主变低开关", { x: 520, y: 495 }, { vbase: "10" });

  const brk102 = makeNode("ac-breaker-vertical", "brk-102", "102主变高开关", { x: 880, y: 265 }, { vbase: "110" });
  const tr2 = makeNode("ac-transformer-vertical", "tr-2", "#2主变 (50MVA)", { x: 880, y: 380 }, {
    scale: 1,
    terminalVbase: { t1: "110", t2: "10" },
    params: { i_vbase: "110", j_vbase: "10", rated_capacity: "50", i_rated_capacity: "50", j_rated_capacity: "50" }
  });
  const brk902 = makeNode("ac-breaker-vertical", "brk-902", "902主变低开关", { x: 880, y: 495 }, { vbase: "10" });

  const bus10A = makeNode("ac-bus", "bus-10a", "10kV I段母线", { x: 455, y: 580 }, {
    size: { width: 380, height: 14 },
    vbase: "10"
  });
  const brk900 = makeNode("ac-breaker", "brk-900", "900分段开关", { x: 700, y: 580 }, { vbase: "10" });
  const bus10B = makeNode("ac-bus", "bus-10b", "10kV II段母线", { x: 945, y: 580 }, {
    size: { width: 380, height: 14 },
    vbase: "10"
  });

  const loadInd = makeNode("ac-feeder-load", "load-ind", "10kV工业园I线", { x: 330, y: 715 }, {
    rotation: -90,
    vbase: "10",
    params: { p: "24.6", q: "8.1" }
  });
  const pv10 = makeNode("ac-pv-source", "pv-10", "10kV屋顶光伏群", { x: 470, y: 715 }, {
    rotation: -90,
    vbase: "10",
    params: { p: "11.5", q: "1.2" }
  });
  const cap1 = makeNode("ac-capacitor", "cap-1", "#1并联电容器组", { x: 600, y: 715 }, {
    rotation: -90,
    vbase: "10",
    params: { q: "8.0" }
  });
  const loadCity = makeNode("ac-feeder-load", "load-city", "10kV政务中心线", { x: 830, y: 715 }, {
    rotation: -90,
    vbase: "10",
    params: { p: "19.8", q: "6.3" }
  });
  const ess1 = makeNode("ac-storage", "ess-1", "10kV构网型储能", { x: 1020, y: 715 }, {
    rotation: -90,
    vbase: "10",
    layerId: "layer-new-energy",
    params: { p: "15.0", q: "3.0" }
  });

  const nodes = [
    bus110, srcNorth, brk111, srcWind, brk112,
    brk101, tr1, brk901,
    brk102, tr2, brk902,
    bus10A, brk900, bus10B,
    loadInd, pv10, cap1, loadCity, ess1
  ];

  const edges = [
    makeEdge("e-north-brk", "src-north", "t1", "brk-111", "t1"),
    makeEdge("e-brk111-bus", "brk-111", "t2", "bus-110", ""),
    makeEdge("e-wind-brk", "src-wind110", "t1", "brk-112", "t1"),
    makeEdge("e-brk112-bus", "brk-112", "t2", "bus-110", ""),
    makeEdge("e-bus-brk101", "bus-110", "", "brk-101", "t1"),
    makeEdge("e-brk101-tr1", "brk-101", "t2", "tr-1", "t1"),
    makeEdge("e-tr1-brk901", "tr-1", "t2", "brk-901", "t1"),
    makeEdge("e-brk901-bus10a", "brk-901", "t2", "bus-10a", ""),
    makeEdge("e-bus-brk102", "bus-110", "", "brk-102", "t1"),
    makeEdge("e-brk102-tr2", "brk-102", "t2", "tr-2", "t1"),
    makeEdge("e-tr2-brk902", "tr-2", "t2", "brk-902", "t1"),
    makeEdge("e-brk902-bus10b", "brk-902", "t2", "bus-10b", ""),
    makeEdge("e-bus10a-900", "bus-10a", "", "brk-900", "t1"),
    makeEdge("e-900-bus10b", "brk-900", "t2", "bus-10b", ""),
    makeEdge("e-bus10a-ind", "bus-10a", "", "load-ind", "t1"),
    makeEdge("e-bus10a-pv", "bus-10a", "", "pv-10", "t1"),
    makeEdge("e-bus10a-cap", "bus-10a", "", "cap-1", "t1"),
    makeEdge("e-bus10b-city", "bus-10b", "", "load-city", "t1"),
    makeEdge("e-bus10b-ess", "bus-10b", "", "ess-1", "t1")
  ];

  return {
    version: 1,
    name: "110kV城东变电站",
    modelType: "厂站",
    canvasWidth: 1440,
    canvasHeight: 860,
    allowAutoExpandCanvas: true,
    canvasBackgroundColor: "",
    powerUnit: "MW",
    voltageUnit: "kV",
    currentUnit: "A",
    powerBaseValue: 100,
    subcontrolarea: "华东示范电网",
    substation: "110kV城东变",
    deviceIndexCounters: {},
    layers: [
      { id: "layer-default", name: "一次主接线层", visible: true },
      { id: "layer-new-energy", name: "新能源与储能层", visible: true },
      { id: "layer-notes", name: "运维校核标注层", visible: true }
    ],
    activeLayerId: "layer-default",
    electricFlowVisible: false,
    nodes,
    edges,
    groups: [
      {
        id: "grp-tr1-bay",
        name: "#1主变完整间隔",
        nodeIds: ["brk-101", "tr-1", "brk-901"],
        edgeIds: ["e-brk101-tr1", "e-tr1-brk901"]
      }
    ],
    measurements: {
      version: 1,
      groups: [
        {
          id: "mg-tr1",
          name: "#1主变运行遥测",
          ownerNodeId: "tr-1",
          position: { x: 585, y: 365 },
          visible: true,
          items: [
            { id: "m-tr1-p", typeId: "p", label: "P", pointId: "CD_TR1_P", value: "36.2", unit: "MW" },
            { id: "m-tr1-q", typeId: "q", label: "Q", pointId: "CD_TR1_Q", value: "9.4", unit: "MVar" },
            { id: "m-tr1-i", typeId: "i", label: "I", pointId: "CD_TR1_I", value: "198.5", unit: "A" }
          ]
        },
        {
          id: "mg-tr2",
          name: "#2主变运行遥测",
          ownerNodeId: "tr-2",
          position: { x: 945, y: 365 },
          visible: true,
          items: [
            { id: "m-tr2-p", typeId: "p", label: "P", pointId: "CD_TR2_P", value: "31.8", unit: "MW" },
            { id: "m-tr2-q", typeId: "q", label: "Q", pointId: "CD_TR2_Q", value: "7.6", unit: "MVar" }
          ]
        }
      ]
    }
  };
}

/** 构建模型 2：110kV城西变电站（含 1 个故意悬空断路器以真实触发拓扑告警定位面板演示） */
function buildSubstationWestProject() {
  const bus110 = makeNode("ac-bus", "w-bus-110", "110kV城西母线", { x: 600, y: 235 }, {
    size: { width: 580, height: 14 },
    vbase: "110"
  });
  const srcMain = makeNode("ac-station-source", "w-src", "220kV枢纽下送电源", { x: 500, y: 90 }, {
    rotation: 90,
    vbase: "110"
  });
  const trWest = makeNode("ac-transformer-vertical", "w-tr1", "#1主变 (63MVA)", { x: 640, y: 390 }, {
    scale: 1,
    terminalVbase: { t1: "110", t2: "10" },
    params: { i_vbase: "110", j_vbase: "10", rated_capacity: "63" }
  });
  const bus10 = makeNode("ac-bus", "w-bus-10", "10kV城西母线", { x: 600, y: 545 }, {
    size: { width: 520, height: 14 },
    vbase: "10"
  });
  const loadWest = makeNode("ac-feeder-load", "w-load", "10kV高新科技园线", { x: 560, y: 690 }, {
    rotation: -90,
    vbase: "10"
  });
  // 故意放置一个未接线的备用断路器与电压不匹配负荷用于真实触发拓扑校验告警演示
  const danglingBrk = makeNode("ac-breaker-vertical", "w-brk-open", "908待投运备用开关(悬空)", { x: 880, y: 660 }, {
    vbase: "35"
  });

  return {
    version: 1,
    name: "110kV城西变电站",
    modelType: "厂站",
    canvasWidth: 1440,
    canvasHeight: 860,
    allowAutoExpandCanvas: true,
    powerUnit: "MW",
    voltageUnit: "kV",
    currentUnit: "A",
    powerBaseValue: 100,
    subcontrolarea: "华东示范电网",
    substation: "110kV城西变",
    deviceIndexCounters: {},
    layers: [{ id: "layer-default", name: "默认图层", visible: true }],
    activeLayerId: "layer-default",
    nodes: [bus110, srcMain, trWest, bus10, loadWest, danglingBrk],
    edges: [
      makeEdge("we-1", "w-src", "t1", "w-bus-110", "t1"),
      makeEdge("we-2", "w-bus-110", "t1", "w-tr1", "t1"),
      makeEdge("we-3", "w-tr1", "t2", "w-bus-10", "t1"),
      makeEdge("we-4", "w-bus-10", "t1", "w-load", "t1")
    ],
    groups: [],
    measurements: { version: 1, groups: [] }
  };
}

/** 构建模型 3：风光储氢热综合能源微网（电-直-氢-热四网耦合） */
function buildMultiEnergyMicrogridProject() {
  const acBus = makeNode("ac-bus-vertical", "mg-ac-bus", "35kV交流汇集母线", { x: 390, y: 400 }, {
    size: { width: 14, height: 460 },
    vbase: "35"
  });
  const wind = makeNode("ac-wind-source", "mg-wind", "分散式风电场 (20MW)", { x: 190, y: 240 }, { vbase: "35" });
  const pv = makeNode("ac-pv-source", "mg-pv", "集中式光伏阵 (15MW)", { x: 190, y: 400 }, { vbase: "35" });
  const fuelCell = makeNode("ac-fuel-cell", "mg-fc", "氢燃料电池热电联产", { x: 580, y: 240 }, {
    terminalVbase: { t1: "35" }
  });

  const acdc = makeNode("acdc-converter", "mg-acdc", "双向AC/DC变流器", { x: 560, y: 390 }, {
    terminalVbase: { t1: "35", t2: "0.75" }
  });
  const dcBus = makeNode("dc-bus-vertical", "mg-dc-bus", "750V直流母线", { x: 730, y: 390 }, {
    size: { width: 14, height: 260 },
    vbase: "0.75"
  });
  const dcStorage = makeNode("dc-storage", "mg-dc-ess", "直流锂电储能舱", { x: 900, y: 320 }, {
    rotation: 180,
    vbase: "0.75"
  });
  const electrolyzer = makeNode("dc-electrolyzer", "mg-elz", "PEM直流电制氢槽", { x: 890, y: 450 }, {});

  const h2Bus = makeNode("hydrogen-bus-vertical", "mg-h2-bus", "中压储输氢母管", { x: 1060, y: 345 }, {
    size: { width: 14, height: 290 }
  });
  const h2Comp = makeNode("hydrogen-compressor", "mg-h2-comp", "氢气增压机", { x: 1190, y: 330 }, {});
  const h2Load = makeNode("hydrogen-load", "mg-h2-load", "化工合成绿氢负荷", { x: 1330, y: 330 }, {
    rotation: 180
  });

  const acHeater = makeNode("ac-heater", "mg-heater", "电极式交流电锅炉", { x: 560, y: 575 }, {
    terminalVbase: { t1: "35" }
  });
  const heatBus = makeNode("heat-bus-vertical", "mg-heat-bus", "95℃高温供热母管", { x: 760, y: 600 }, {
    size: { width: 14, height: 180 }
  });
  const heatPump = makeNode("heat-pump", "mg-heat-pump", "管网循环水泵", { x: 930, y: 620 }, {});
  const heatLoad = makeNode("single-port-heat-load", "mg-heat-load", "工业蒸汽与采暖热荷", { x: 1140, y: 620 }, {
    rotation: 180
  });

  return {
    version: 1,
    name: "风光储氢热综合能源微网",
    modelType: "厂站",
    canvasWidth: 1480,
    canvasHeight: 860,
    allowAutoExpandCanvas: true,
    powerUnit: "MW",
    voltageUnit: "kV",
    currentUnit: "A",
    powerBaseValue: 100,
    subcontrolarea: "零碳示范园区",
    substation: "综合能源总站",
    deviceIndexCounters: {},
    layers: [{ id: "layer-default", name: "多能流耦合主层", visible: true }],
    activeLayerId: "layer-default",
    electricFlowVisible: true,
    electricFlowSettings: {
      durationSeconds: 1.5,
      arrowFill: "#38bdf8",
      arrowStroke: "#ffffff",
      arrowStrokeWidth: 1.5,
      arrowSize: 1.1,
      arrowStyleId: "chevron",
      arrowSpacing: 90
    },
    nodes: [
      acBus, wind, pv, fuelCell,
      acdc, dcBus, dcStorage, electrolyzer,
      h2Bus, h2Comp, h2Load,
      acHeater, heatBus, heatPump, heatLoad
    ],
    edges: [
      makeEdge("mge-1", "mg-wind", "t1", "mg-ac-bus", ""),
      makeEdge("mge-2", "mg-pv", "t1", "mg-ac-bus", ""),
      makeEdge("mge-3", "mg-fc", "t1", "mg-ac-bus", ""),
      makeEdge("mge-4", "mg-fc", "t2", "mg-h2-bus", ""),
      makeEdge("mge-5", "mg-ac-bus", "", "mg-acdc", "t1"),
      makeEdge("mge-6", "mg-acdc", "t2", "mg-dc-bus", ""),
      makeEdge("mge-7", "mg-dc-ess", "t1", "mg-dc-bus", ""),
      makeEdge("mge-8", "mg-dc-bus", "", "mg-elz", "t1"),
      makeEdge("mge-9", "mg-elz", "t2", "mg-h2-bus", ""),
      makeEdge("mge-10", "mg-h2-bus", "", "mg-h2-comp", "t1"),
      makeEdge("mge-11", "mg-h2-comp", "t2", "mg-h2-load", "t1"),
      makeEdge("mge-12", "mg-ac-bus", "", "mg-heater", "t1"),
      makeEdge("mge-13", "mg-heater", "t2", "mg-heat-bus", ""),
      makeEdge("mge-14", "mg-heat-bus", "", "mg-heat-pump", "t1"),
      makeEdge("mge-15", "mg-heat-pump", "t2", "mg-heat-load", "t1")
    ],
    groups: [],
    measurements: { version: 1, groups: [] }
  };
}

async function seedBackendData(backendBaseUrl) {
  const jsonHeaders = { "content-type": "application/json" };

  // 1. 若需要初始化默认空间则先初始化
  const spacesRes = await fetch(`${backendBaseUrl}${apiPath("/spaces")}`);
  const spacesJson = await spacesRes.json();
  if (spacesJson?.setupRequired) {
    await fetch(`${backendBaseUrl}${apiPath("/spaces/initialize")}`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ name: "默认生产空间" })
    });
  }

  // 2. 创建第二个演示工作空间（供多空间管理截图展示）
  await fetch(`${backendBaseUrl}${apiPath("/spaces")}`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ name: "迎峰度夏规划空间" })
  });

  // 3. 在 default 空间创建多级方案与 3 个完整示例模型
  const defaultHeaders = { ...jsonHeaders, "X-Space": "default" };
  await fetch(`${backendBaseUrl}${apiPath("/schemes")}`, {
    method: "POST",
    headers: defaultHeaders,
    body: JSON.stringify({ schemePath: ["区域电网规划方案"] })
  });
  await fetch(`${backendBaseUrl}${apiPath("/schemes")}`, {
    method: "POST",
    headers: defaultHeaders,
    body: JSON.stringify({ schemePath: ["区域电网规划方案", "2026迎峰度夏校核"] })
  });
  await fetch(`${backendBaseUrl}${apiPath("/schemes")}`, {
    method: "POST",
    headers: defaultHeaders,
    body: JSON.stringify({ schemePath: ["综合能源微网方案"] })
  });

  const saveModel = async (schemePath, rawProject) => {
    const project = finalizeProject(rawProject);
    const res = await fetch(`${backendBaseUrl}${apiPath("/schemes/project")}`, {
      method: "PUT",
      headers: defaultHeaders,
      body: JSON.stringify({
        schemePath,
        record: {
          name: project.name,
          updatedAt: new Date().toISOString(),
          project
        }
      })
    });
    if (!res.ok) {
      throw new Error(`保存示例模型 ${project.name} 失败: HTTP ${res.status}`);
    }
    return res.json();
  };

  await saveModel(["区域电网规划方案"], buildSubstationEastProject());
  await saveModel(["区域电网规划方案"], buildSubstationWestProject());
  await saveModel(["综合能源微网方案"], buildMultiEnergyMicrogridProject());

  // 4. 为五大实战示例教学预置渐进式真实中间态模型（确保每一步都有对应阶段的真实画布与操作界面截图）
  await fetch(`${backendBaseUrl}${apiPath("/schemes")}`, {
    method: "POST",
    headers: defaultHeaders,
    body: JSON.stringify({ schemePath: ["变电站实战教学方案"] })
  });

  // 教学一 Step 2：刚新建的空白厂站模型
  await saveModel(["变电站实战教学方案"], {
    version: 1,
    name: "教学1_空白厂站起点",
    modelType: "厂站",
    canvasWidth: 1440,
    canvasHeight: 860,
    allowAutoExpandCanvas: true,
    powerUnit: "MW",
    voltageUnit: "kV",
    currentUnit: "A",
    powerBaseValue: 100,
    subcontrolarea: "教学示范区",
    substation: "110kV示范变",
    deviceIndexCounters: {},
    layers: [{ id: "layer-default", name: "默认图层", visible: true }],
    activeLayerId: "layer-default",
    nodes: [],
    edges: [],
    groups: [],
    measurements: { version: 1, groups: [] }
  });

  // 教学一 Step 3：仅放置并拉伸好 110kV 与 10kV 高低压母线
  const fullEast = buildSubstationEastProject();
  await saveModel(["变电站实战教学方案"], {
    ...fullEast,
    name: "教学1_母线布置阶段",
    nodes: fullEast.nodes
      .filter((n) => ["bus-110", "bus-10a", "bus-10b"].includes(n.id))
      .map((n) => ({ ...n, terminals: n.terminals.map((t) => ({ ...t, vbase: "" })), params: { ...n.params, vbase: "" } })),
    edges: [],
    groups: [],
    measurements: { version: 1, groups: [] }
  });

  // 教学一 Step 4：放入电源、双绕组主变、断路器与负荷但尚未连线
  await saveModel(["变电站实战教学方案"], {
    ...fullEast,
    name: "教学1_设备摆放未连线",
    nodes: fullEast.nodes.map((n) => ({
      ...n,
      terminals: n.terminals.map((t) => ({ ...t, vbase: "" })),
      params: { ...n.params, vbase: "" }
    })),
    edges: [],
    groups: [],
    measurements: { version: 1, groups: [] }
  });

  // 教学一 Step 5：完成全部端子正交连线与对齐（尚未赋电压基值分色）
  await saveModel(["变电站实战教学方案"], {
    ...fullEast,
    name: "教学1_正交连线完成",
    nodes: fullEast.nodes.map((n) => ({
      ...n,
      terminals: n.terminals.map((t) => ({ ...t, vbase: "" })),
      params: { ...n.params, vbase: "" }
    })),
    measurements: { version: 1, groups: [] }
  });

  // 教学二渐进态：Step 1 仅交直流骨干；Step 2 加入电氢耦合
  const fullMg = buildMultiEnergyMicrogridProject();
  const acDcIds = new Set(["mg-ac-bus", "mg-wind", "mg-pv", "mg-acdc", "mg-dc-bus", "mg-dc-ess"]);
  await saveModel(["综合能源微网方案"], {
    ...fullMg,
    name: "教学2_交直流骨干阶段",
    electricFlowVisible: false,
    nodes: fullMg.nodes.filter((n) => acDcIds.has(n.id)),
    edges: fullMg.edges.filter((e) => acDcIds.has(e.sourceId) && acDcIds.has(e.targetId))
  });

  const acDcH2Ids = new Set([...acDcIds, "mg-fc", "mg-elz", "mg-h2-bus", "mg-h2-comp", "mg-h2-load"]);
  await saveModel(["综合能源微网方案"], {
    ...fullMg,
    name: "教学2_电氢耦合阶段",
    electricFlowVisible: false,
    nodes: fullMg.nodes.filter((n) => acDcH2Ids.has(n.id)),
    edges: fullMg.edges.filter((e) => acDcH2Ids.has(e.sourceId) && acDcH2Ids.has(e.targetId))
  });

  // 教学四 Step 3：已消缺修复完毕的 110kV 城西变电站
  const fixedWest = buildSubstationWestProject();
  await saveModel(["区域电网规划方案"], {
    ...fixedWest,
    name: "110kV城西变电站_已消缺",
    nodes: fixedWest.nodes.filter((n) => n.id !== "w-brk-open")
  });
}

/** 在页面上注入醒目的红色圆角高亮标注框（带序号徽标），截图后移除 */
async function withCallouts(page, callouts, fn) {
  await page.evaluate((items) => {
    document.querySelectorAll(".gmp-manual-callout-layer").forEach((el) => el.remove());
    const layer = document.createElement("div");
    layer.className = "gmp-manual-callout-layer";
    layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:999999;";
    for (const item of items) {
      let rect = item.rect;
      if (item.selector) {
        const target = document.querySelector(item.selector);
        if (target) {
          const r = target.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            const pad = item.pad ?? 4;
            rect = {
              x: Math.max(2, r.left - pad),
              y: Math.max(2, r.top - pad),
              w: r.width + pad * 2,
              h: r.height + pad * 2
            };
          }
        }
      }
      if (!rect) continue;
      const box = document.createElement("div");
      box.style.cssText = `
        position:fixed;
        left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px;
        border:2.5px solid #ef4444;
        border-radius:8px;
        box-shadow:0 0 0 3px rgba(239,68,68,0.18);
        box-sizing:border-box;
      `;
      if (item.badge) {
        const badge = document.createElement("span");
        badge.textContent = item.badge;
        const pos = item.badgePos || "top-left";
        let posStyle = "left:-6px;top:-24px;";
        if (pos === "left") {
          posStyle = "right:calc(100% + 8px);top:50%;transform:translateY(-50%);";
        } else if (pos === "bottom-left") {
          posStyle = "left:-4px;top:calc(100% + 6px);";
        } else if (pos === "top-right") {
          posStyle = rect.y < 26 ? "right:4px;top:calc(100% + 6px);" : "right:-6px;top:-24px;";
        } else if (rect.y < 26) {
          posStyle = "left:6px;top:calc(100% + 4px);";
        }
        badge.style.cssText = `
          position:absolute;
          ${posStyle}
          display:inline-flex;align-items:center;gap:4px;
          padding:2px 8px;height:22px;
          background:#dc2626;color:#ffffff;
          font:700 12px/1 "Inter","Microsoft YaHei",sans-serif;
          border-radius:999px;
          box-shadow:0 2px 6px rgba(15,23,42,0.32);
          white-space:nowrap;
        `;
        box.appendChild(badge);
      }
      layer.appendChild(box);
    }
    document.body.appendChild(layer);
  }, callouts);

  try {
    await fn();
  } finally {
    await page.evaluate(() => {
      document.querySelectorAll(".gmp-manual-callout-layer").forEach((el) => el.remove());
    });
  }
}

async function dismissTourIfPresent(page) {
  await page.evaluate(() => {
    localStorage.setItem("power-system-app-tour-completed", "1");
    localStorage.setItem("gmp_tour_seen", "true");
  });
  const skipBtn = page.locator('button:has-text("跳过"), button[aria-label="跳过"], .react-joyride__tooltip button:has-text("跳过")');
  if (await skipBtn.count() > 0) {
    await skipBtn.first().click({ force: true }).catch(() => {});
    await page.waitForTimeout(250);
  }
}

async function closeAnyModalOrBackdrop(page) {
  await page.keyboard.press("Escape").catch(() => {});
  const dismissSelectors = [
    '.node-double-click-dialog [aria-label*="关闭"]',
    '.send-model-dialog [aria-label*="关闭"]',
    '.voltage-base-set-dialog button:has-text("退出")',
    '.connection-redraw-dialog button:has-text("取消")',
    '.group-device-dialog button:has-text("取消")',
    '.template-dialog button:has-text("取消")',
    '.layer-assignment-dialog button:has-text("取消")',
    '.custom-library-create-backdrop button:has-text("取消")',
    '.custom-library-create-backdrop [aria-label*="关闭"]',
    '.unsaved-change-backdrop button:has-text("取消")',
    '.image-picker-backdrop button:has-text("取消")',
    '.image-picker-backdrop button:has-text("退出")',
    '.image-picker-backdrop button:has-text("关闭")',
    '.image-picker-backdrop [aria-label*="关闭"]',
    '.ant-modal-wrap button:has-text("取消")',
    '.ant-modal-wrap button:has-text("关闭")',
    '.ant-modal-close'
  ];
  for (const sel of dismissSelectors) {
    const loc = page.locator(sel).first();
    if (await loc.count() > 0 && await loc.isVisible().catch(() => false)) {
      await loc.click({ force: true }).catch(() => {});
      await page.waitForTimeout(150);
    }
  }
}

const ONLY_FILTER = (() => {
  const idx = process.argv.indexOf("--only");
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : "";
})();

async function snap(page, filename, callouts = []) {
  if (ONLY_FILTER && !filename.includes(ONLY_FILTER)) {
    return;
  }
  const outPath = join(SCREENSHOT_DIR, filename);
  if (callouts.length > 0) {
    await withCallouts(page, callouts, async () => {
      await page.screenshot({ path: outPath, fullPage: false });
    });
  } else {
    await page.screenshot({ path: outPath, fullPage: false });
  }
  console.log(`[screenshot] 已生成 ${filename}`);
}

async function main() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tempDataDir = mkdtempSync(join(tmpdir(), "gmp-manual-capture-"));
  console.log(`[init] 使用隔离临时数据目录: ${tempDataDir}`);

  const env = {
    IMAGE_SERVER_HOST: CAPTURE_HOST,
    IMAGE_SERVER_PORT: CAPTURE_BACKEND_PORT,
    VITE_IMAGE_SERVER_PORT: CAPTURE_BACKEND_PORT,
    GRAPH_MODEL_DATA_DIR: tempDataDir
  };

  const backend = spawnChild(process.execPath, ["server/server.mjs"], env);
  await waitForPort(CAPTURE_HOST, Number(CAPTURE_BACKEND_PORT));

  const viteCmd = process.platform === "win32" ? "D:\\DevSoft\\nodejs\\npx.cmd" : "npx";
  const frontend = spawnChild(
    existsSync(viteCmd) ? viteCmd : "npx",
    ["vite", "--port", CAPTURE_VITE_PORT, "--strictPort", "--host", CAPTURE_HOST],
    env
  );
  await waitForPort(CAPTURE_HOST, Number(CAPTURE_VITE_PORT));

  const backendUrl = `http://${CAPTURE_HOST}:${CAPTURE_BACKEND_PORT}`;
  const frontendUrl = `http://${CAPTURE_HOST}:${CAPTURE_VITE_PORT}`;

  let browser;
  try {
    await seedBackendData(backendUrl);

    const executablePath = resolveBrowserExecutable();
    console.log(`[browser] 启动浏览器: ${executablePath || "playwright default"}`);
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {})
    });

    const context = await browser.newContext({
      viewport: { width: 1840, height: 960 },
      deviceScaleFactor: 1.5
    });
    const page = await context.newPage();

    // 预标记跳过自动首次引导，并将右侧检视器设为舒适阅读宽度 268px（确保字段名与「白色/黑色/自定义」完整不截断）
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("power-system-app-tour-seen-v1", "true");
        window.localStorage.setItem("power-system-right-panel-width", "268");
      } catch {}
    });

    // 打开模型 1：110kV城东变电站（Vite HMR 与 RT-WS 保持长连接，使用 domcontentloaded + 等待画布渲染）
    await page.goto(`${frontendUrl}/#space=default&model=1&scheme=1`, { waitUntil: "domcontentloaded" });
    await page.locator(".diagram-canvas").first().waitFor({ state: "visible", timeout: 25000 });
    await page.waitForTimeout(1400);
    await dismissTourIfPresent(page);

    if (process.argv.includes("--extended-only")) {
      await captureExtendedBatch({
        page,
        frontendUrl,
        backendUrl,
        snap,
        closeAnyModalOrBackdrop,
        dismissTourIfPresent,
        makeNode
      });
      return;
    }

    // 切换至电压等级着色 + 显示设备量测，使主接线色彩层次更丰富
    const colorModeBtn = page.locator("#topbar-color-mode");
    if (await colorModeBtn.isVisible()) {
      const cls = (await colorModeBtn.getAttribute("class")) || "";
      if (!cls.includes("active")) {
        await colorModeBtn.click();
        await page.waitForTimeout(300);
      }
    }
    const measBtn = page.locator("#topbar-device-measurements");
    if (await measBtn.isVisible()) {
      const cls = (await measBtn.getAttribute("class")) || "";
      if (!cls.includes("active")) {
        await measBtn.click();
        await page.waitForTimeout(300);
      }
    }

    // 1. 平台全景五区总览（先打开右侧「基础」页签展示完整模型信息）
    const initBaseTab = page.locator('aside.inspector-panel button[data-ui-content="module.rightPanel.baseTab"]').first();
    if (await initBaseTab.count() > 0 && await initBaseTab.isVisible()) {
      await initBaseTab.click();
      await page.waitForTimeout(250);
    }
    await snap(page, "01-workspace-overview.png", [
      { selector: "header.topbar", badge: "① 顶部全局工具栏", pad: 2, badgePos: "top-right" },
      { selector: "aside.library-panel", badge: "② 左侧三合一资源库", pad: 2 },
      { selector: ".viewport-controls", badge: "③ 画布快捷与视口控制栏", pad: 4 },
      { selector: "aside.inspector-panel", badge: "④ 右侧多维属性检视器", pad: 2 },
      { selector: "footer.bottom-statusbar", badge: "⑤ 底部实时诊断状态栏", pad: 1 }
    ]);

    // 2. 顶栏软件说明书下拉菜单与新手引导入口
    await page.locator("#topbar-user-manual").hover();
    await page.waitForTimeout(350);
    await snap(page, "02-topbar-manual-and-tour.png", [
      { selector: "#topbar-user-manual-group", badge: "① 软件说明书入口", pad: 4, badgePos: "left" },
      { selector: ".user-manual-dropdown-menu", badge: "② 在线阅读 / HTML & PDF 下载", pad: 4, badgePos: "bottom-left" },
      { selector: "#topbar-tour", badge: "③ 新手引导重放", pad: 4, badgePos: "bottom-left" }
    ]);
    await page.mouse.move(720, 450);
    await page.waitForTimeout(200);

    // 3. 新手引导交互演示
    if (await page.locator("#topbar-tour").isVisible()) {
      await page.locator("#topbar-tour").click();
      await page.waitForTimeout(600);
      await snap(page, "03-app-tour-step.png");
      await dismissTourIfPresent(page);
      await page.keyboard.press("Escape").catch(() => {});
      await page.waitForTimeout(300);
    }

    // 4. 多工作空间切换与导入导出菜单
    await snap(page, "04-space-management.png", [
      { selector: "#topbar-space-switcher", badge: "多工作空间隔离切换与一键导出/导入/重命名/删除", pad: 6, badgePos: "bottom-left" }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(200);

    // 5. 左侧模型库多级方案树与右键菜单
    await page.locator('[role="tab"]:has-text("模型库")').first().click();
    await page.waitForTimeout(300);
    const firstSchemeRow = page.locator('.project-tree-antd .ant-tree-node-content-wrapper:has-text("区域电网规划方案")').first();
    if (await firstSchemeRow.count() > 0) {
      await firstSchemeRow.click({ button: "right" });
      await page.waitForTimeout(350);
    }
    await snap(page, "05-model-library-tree.png", [
      { selector: "aside.library-panel", badge: "① 多级方案/模型树与把手拖拽排序", pad: 2 },
      { selector: ".context-menu", badge: "② 方案/模型快捷右键菜单", pad: 4, badgePos: "bottom-left" },
      { selector: ".left-panel-footer", badge: "③ 方案ID与模型ID一键复制", pad: 3 }
    ]);

    // 6. 新建模型对话框（右键菜单项名称为「模型新建」）
    if (!(await page.locator('.context-menu button:has-text("模型新建")').first().isVisible().catch(() => false))) {
      const schemeAgain = page.locator('.project-tree-antd .ant-tree-node-content-wrapper:has-text("区域电网规划方案")').first();
      if (await schemeAgain.count() > 0) {
        await schemeAgain.click({ button: "right" });
        await page.waitForTimeout(250);
      }
    }
    const newModelBtn = page.locator('.context-menu button:has-text("模型新建")').first();
    if (await newModelBtn.count() > 0 && await newModelBtn.isVisible()) {
      await newModelBtn.click();
      await page.waitForTimeout(350);
      await snap(page, "06-create-model-dialog.png", [
        { selector: '[aria-label="新建模型"], [role="dialog"], .image-picker-dialog', badge: "选择模型名称与四类工程模型类型", pad: 6 }
      ]);
      await closeAnyModalOrBackdrop(page);
      await page.waitForTimeout(250);
    } else {
      await page.mouse.click(840, 450);
      await page.waitForTimeout(200);
    }

    // 7. 左侧图元库分类检索与底部定义入口
    await closeAnyModalOrBackdrop(page);
    await page.locator('[role="tab"]:has-text("图元库")').first().click();
    await page.waitForTimeout(400);
    await snap(page, "07-device-library-panel.png", [
      { selector: "aside.library-panel", badge: "① 交流/直流/氢能/热力/静态图元分类库", pad: 2 }
    ]);

    // 8. 元件定义编辑器弹窗 + 9. 参数定义页签
    const devDefBtn = page.locator('button:has-text("元件定义")').first();
    if (await devDefBtn.count() > 0 && await devDefBtn.isVisible()) {
      await devDefBtn.click();
      await page.waitForTimeout(500);
      const expandAllBtn = page.locator('.device-definition-dialog button:has-text("全部展开")').first();
      if (await expandAllBtn.count() > 0 && await expandAllBtn.isVisible()) {
        await expandAllBtn.click();
        await page.waitForTimeout(250);
      }
      const firstDevItem = page.locator(".device-definition-item").first();
      if (await firstDevItem.count() > 0 && await firstDevItem.isVisible()) {
        await firstDevItem.click();
        await page.waitForTimeout(300);
      }
      await snap(page, "08-device-definition-dialog.png", [
        { selector: ".device-definition-dialog, .custom-device-dialog", badge: "内置与自定义元件图标、端子锚点及属性表维护", pad: 4 }
      ]);
      const paramTab = page.locator('.device-definition-tabs button:has-text("参数定义")').first();
      if (await paramTab.count() > 0 && await paramTab.isVisible()) {
        await paramTab.click();
        await page.waitForTimeout(350);
      }
      await snap(page, "09-custom-device-params.png", [
        { selector: ".device-definition-dialog, .custom-device-dialog", badge: "元件参数字段、默认值、枚举选项与导出映射配置", pad: 4 }
      ]);
      await closeAnyModalOrBackdrop(page);
      await page.waitForTimeout(250);
    }

    // 10. 量测定义管理弹窗
    const measDefBtn = page.locator('button:has-text("量测定义")').first();
    if (await measDefBtn.count() > 0 && await measDefBtn.isVisible()) {
      await measDefBtn.click();
      await page.waitForTimeout(450);
      await snap(page, "10-measurement-config-dialog.png", [
        { selector: ".measurement-config-dialog, [role='dialog']", badge: "平台量测类型字典、单位精度与设备默认量测模板", pad: 4 }
      ]);
      await closeAnyModalOrBackdrop(page);
      await page.waitForTimeout(250);
    }

    // 11. 模板库面板
    await page.locator('[role="tab"]:has-text("模板库")').first().click();
    await page.waitForTimeout(350);
    await snap(page, "11-template-library-panel.png", [
      { selector: "aside.library-panel", badge: "典型间隔组合模板沉淀、复用与导入导出", pad: 2 }
    ]);
    await page.locator('[role="tab"]:has-text("图元库")').first().click();
    await page.waitForTimeout(250);

    // 12. 选中画布主变间隔展示底部对齐/旋转悬浮工具栏与右侧「图元」属性检视
    const trNode = page.locator('[data-node-id="tr-1"], g:has-text("#1主变")').first();
    if (await trNode.count() > 0) {
      await trNode.click({ force: true }).catch(() => {});
      await page.waitForTimeout(350);
    }
    const alignBtn = page.locator("#topbar-align").first();
    if (await alignBtn.count() > 0 && await alignBtn.isVisible()) {
      await alignBtn.hover({ force: true }).catch(() => {});
      await page.waitForTimeout(300);
    }
    await snap(page, "12-canvas-selection-and-align.png", [
      { selector: ".viewport-controls", badge: "① 组合 / 层级 / 八向对齐分布 / 自动对齐散开 / 旋转镜像", pad: 5 },
      { selector: "aside.inspector-panel", badge: "② 选中设备图形、电气模型参数与量测检视", pad: 2 }
    ]);
    await page.mouse.move(720, 450);

    // 13. 右侧「图元树」层级检索定位
    const treeTab = page.locator('aside.inspector-panel button[data-ui-content="module.rightPanel.elementTreeTab"]').first();
    if (await treeTab.count() > 0 && await treeTab.isVisible()) {
      await treeTab.click();
      await page.waitForTimeout(350);
      await snap(page, "13-inspector-element-tree.png", [
        { selector: "aside.inspector-panel", badge: "按设备类别分组检索画布图元并一键聚焦定位", pad: 2 }
      ]);
    }

    // 14. 右侧「基础」面板：单行一体化「自定义」背景色 + 透明色 + 全平台屏幕吸管取色弹窗
    const baseTab = page.locator('aside.inspector-panel button[data-ui-content="module.rightPanel.baseTab"]').first();
    if (await baseTab.count() > 0 && await baseTab.isVisible()) {
      await baseTab.click();
      await page.waitForTimeout(300);
      const customThemeSegItem = page.locator(".canvas-theme-segmented .ant-segmented-item").nth(2);
      if (await customThemeSegItem.count() > 0 && await customThemeSegItem.isVisible()) {
        await customThemeSegItem.click();
        await page.waitForTimeout(200);
        const customOptInner = page.locator(".canvas-theme-custom-option").first();
        if (!(await page.locator(".deferred-color-picker-panel").isVisible().catch(() => false))) {
          await customOptInner.click({ force: true }).catch(() => {});
          await page.waitForTimeout(350);
        }
        await snap(page, "14-custom-theme-eyedropper-picker.png", [
          { selector: ".canvas-theme-segmented", badge: "① 单行三态画布主题（内嵌实时色块）", pad: 4 },
          { selector: ".deferred-color-picker-panel", badge: "② Alpha透明度滑条 + 一键透明 + 屏幕吸管取色", pad: 6, badgePos: "bottom-left" }
        ]);
        // 切回白色浅色模式以便后续截图清晰统一
        await page.keyboard.press("Escape").catch(() => {});
        await page.waitForTimeout(200);
        const lightSeg = page.locator(".canvas-theme-segmented .ant-segmented-item").first();
        if (await lightSeg.count() > 0 && await lightSeg.isVisible()) {
          await lightSeg.click();
          await page.waitForTimeout(300);
        }
      }
    }
    if (ONLY_FILTER === "14-custom-theme") {
      console.log("[done] 定向重拍完成！");
      return;
    }

    // 15. 多图层管理下拉面板
    const layerTrigger = page.locator("#topbar-layer-management");
    if (await layerTrigger.isVisible()) {
      await layerTrigger.hover();
      await page.waitForTimeout(350);
      await snap(page, "15-layer-management.png", [
        { selector: ".layer-management-dropdown-menu", badge: "多图层新建、激活切换、显隐控制与上下移动", pad: 6 }
      ]);
      await page.mouse.move(720, 450);
      await page.waitForTimeout(200);
    }

    // 16. 配色设置对话框（能源类型 & 电压等级颜色表）
    await closeAnyModalOrBackdrop(page);
    await page.locator("#topbar-color-palette").click();
    await page.waitForTimeout(400);
    await snap(page, "16-color-palette-dialog.png", [
      { selector: "[role='dialog'], .color-palette-dialog, .image-picker-dialog", badge: "四类能源色与全序列交直流电压等级色配置", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(250);

    // 17. 电压等级设置对话框
    await page.locator("#topbar-voltage-level").click();
    await page.waitForTimeout(400);
    await snap(page, "17-voltage-level-dialog.png", [
      { selector: "[role='dialog'], .image-picker-dialog", badge: "自定义电压等级档位与标准标称电压管理", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(250);

    // 18. E 文件接口定义弹窗 + 19. E 文件在线查看/编辑器
    await page.locator("#topbar-e-interface-definition").click();
    await page.waitForTimeout(450);
    await snap(page, "18-e-interface-definition.png", [
      { selector: ".e-device-interface-dialog", badge: "设备类导出开关、字段排序、导出列名映射与预定义模板切换", pad: 4 }
    ]);
    const openEEditorBtn = page.locator('.e-device-interface-dialog button:has-text("查看/编辑E文件")').first();
    if (await openEEditorBtn.count() > 0 && await openEEditorBtn.isVisible()) {
      await openEEditorBtn.click();
      await page.waitForTimeout(550);
      await snap(page, "19-e-file-online-editor.png", [
        { selector: ".e-file-editor-dialog", badge: "分节浏览、语法高亮、实时编辑并直接保存电力系统 E 格式文件", pad: 4 }
      ]);
      const closeEEditor = page.locator('.e-file-editor-dialog [aria-label*="关闭"], .e-file-editor-dialog button:has-text("关闭"), .e-file-editor-dialog button:has-text("退出")').first();
      if (await closeEEditor.count() > 0 && await closeEEditor.isVisible()) {
        await closeEEditor.click().catch(() => {});
        await page.waitForTimeout(250);
      }
    }
    const closeEInterface = page.locator('.e-device-interface-dialog button:has-text("退出"), .e-device-interface-dialog [aria-label*="关闭"]').first();
    if (await closeEInterface.count() > 0 && await closeEInterface.isVisible()) {
      await closeEInterface.click().catch(() => {});
      await page.waitForTimeout(250);
    }

    // 20. 全网拓扑多模型合并导出窗口 + 顶栏编码导出子菜单
    await page.locator("#topbar-all-network-topology").click();
    await page.waitForTimeout(450);
    await page.locator("#topbar-export").hover();
    await page.waitForTimeout(300);
    await snap(page, "20-export-and-all-network-topology.png", [
      { selector: ".export-dropdown .topbar-dropdown-menu", badge: "① 单模型多格式导出（UTF-8 / GBK）", pad: 4 },
      { selector: ".all-network-topology-dialog", badge: "② 跨厂站全网拓扑校验与合并 E 文件导出", pad: 4 }
    ]);
    await page.mouse.move(100, 100);
    await page.locator("#topbar-all-network-topology").click();
    await page.waitForTimeout(250);

    // 21. 全局线路列表窗口
    await page.locator("#topbar-global-lines").click();
    await page.waitForTimeout(400);
    await snap(page, "21-global-lines-window.png", [
      { selector: "[role='dialog'], .global-line-list-dialog", badge: "跨模型共享联络线路注册表与双端一致性校验", pad: 4 }
    ]);
    await page.locator("#topbar-global-lines").click();
    await page.waitForTimeout(250);

    // 22. 用户自定义修改管理 & 界面定制设置
    await closeAnyModalOrBackdrop(page);
    await page.locator("#topbar-user-customization").click();
    await page.waitForTimeout(450);
    await snap(page, "22-user-customization-manager.png", [
      { selector: ".user-customization-dialog", badge: "自定义元件、配色、量测与E接口定制差异审计及快照备份恢复", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(250);

    await page.locator("#topbar-interface-customization").click();
    await page.waitForTimeout(400);
    await snap(page, "23-interface-customization-dialog.png", [
      { selector: ".interface-customization-dialog, .ant-modal-content, [role='dialog']", badge: "按角色场景裁剪顶栏按钮、侧栏模块及图元库分类排序", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(250);

    // 切换模型前先保存当前模型，防止触发未保存切换确认框
    if (await page.locator("#topbar-save").isEnabled().catch(() => false)) {
      await page.locator("#topbar-save").click().catch(() => {});
      await page.waitForTimeout(300);
    }

    // 23. 切换到模型 2（110kV城西变电站）运行拓扑计算，展示真实的拓扑告警诊断定位面板！
    await page.goto(`${frontendUrl}/#space=default&model=2&scheme=1`, { waitUntil: "domcontentloaded" });
    await page.locator(".diagram-canvas").first().waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(1100);
    await page.locator("#topbar-topology").click();
    await page.waitForTimeout(600);
    const warnBtn = page.locator("#topbar-topology-warning");
    if (await warnBtn.isEnabled()) {
      const cls = (await warnBtn.getAttribute("class")) || "";
      if (!cls.includes("active")) {
        await warnBtn.click();
        await page.waitForTimeout(350);
      }
    }
    await snap(page, "24-topology-warning-panel.png", [
      { selector: "#topbar-topology", badge: "① 一键执行图上拓扑计算", pad: 4 },
      { selector: ".topology-warning-panel", badge: "② 拓扑错误/告警分类筛选与点击自动定位高亮图元", pad: 4 }
    ]);

    // 24. 切换到模型 3（风光储氢热综合能源微网），展示四网能源着色 + 电流流水线动态方向设置！
    await page.goto(`${frontendUrl}/#space=default&model=3&scheme=3`, { waitUntil: "domcontentloaded" });
    await page.locator(".diagram-canvas").first().waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(1200);
    const colorModeBtn3 = page.locator("#topbar-color-mode");
    if (await colorModeBtn3.isVisible()) {
      const cls = (await colorModeBtn3.getAttribute("class")) || "";
      if (cls.includes("active")) {
        // active 表示电压等级，点一下切回「能源类型」四色显示（交流蓝/直流青/氢能紫/热力红）
        await colorModeBtn3.click();
        await page.waitForTimeout(350);
      }
    }
    await page.locator("#topbar-electric-flow").hover();
    await page.waitForTimeout(250);
    const flowSettingsBtn = page.locator("#topbar-electric-flow-settings");
    if (await flowSettingsBtn.count() > 0 && await flowSettingsBtn.isVisible()) {
      await flowSettingsBtn.click();
      await page.waitForTimeout(450);
    }
    await snap(page, "25-multi-energy-and-flow-settings.png", [
      { selector: ".ant-modal-content", badge: "电流/能流动态箭头形状、尺寸、间距与流速实时调节", pad: 4 }
    ]);

    // 25. 访问后端 /swigger 截取真实的在线开放 API 文档与在线调试台
    await page.goto(`${backendUrl}/swigger`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(700);
    await snap(page, "26-swigger-open-api.png");

    // =========================================================================
    // 第二部分：为五大实战示例教学逐一截取「每一步专属真实操作截图」（共 26 步 26 图）
    // 先查询后台方案树拿到每个演示模型的精确 idx 与 schemeId
    // =========================================================================
    const schemesTreeRes = await fetch(`${backendUrl}${apiPath("/schemes")}`, {
      headers: { "X-Space": "default" }
    });
    const schemesTreeJson = await schemesTreeRes.json();
    const modelIndexByName = new Map();
    const walkSchemes = (list) => {
      for (const sc of list || []) {
        for (const pr of sc.projects || []) {
          modelIndexByName.set(pr.name, { modelIdx: pr.project?.idx, schemeId: sc.schemeId });
        }
        walkSchemes(sc.children);
      }
    };
    walkSchemes(schemesTreeJson.schemes);

    const openModelByName = async (name) => {
      await closeAnyModalOrBackdrop(page);
      const ref = modelIndexByName.get(name);
      if (!ref) throw new Error(`未找到预置教学模型: ${name}`);
      await page.evaluate(() => {
        try {
          sessionStorage.clear();
        } catch {}
      });
      await page.goto(`${frontendUrl}/#space=default&model=${ref.modelIdx}&scheme=${ref.schemeId}`, {
        waitUntil: "domcontentloaded"
      });
      await page.locator(".diagram-canvas").first().waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(950);
      await dismissTourIfPresent(page);
      await closeAnyModalOrBackdrop(page);
    };

    // -------------------- 示例教学一（7 步 7 图）：110kV/10kV 变电站从零建模 --------------------
    await openModelByName("教学1_空白厂站起点");
    await page.locator('[role="tab"]:has-text("模型库")').first().click();
    await page.waitForTimeout(250);
    const tutSchemeHeader = page.locator('.project-tree-antd .ant-tree-node-content-wrapper:has-text("变电站实战教学方案")').first();
    if (await tutSchemeHeader.count() > 0) {
      await tutSchemeHeader.click({ button: "right" });
      await page.waitForTimeout(250);
    }
    await snap(page, "tut1-step1-create-scheme.png", [
      { selector: "aside.library-panel", badge: "步骤 1：在「模型库」右键新建工程方案", pad: 2 },
      { selector: ".context-menu", badge: "点击「新建方案 / 新建子方案」", pad: 4, badgePos: "bottom-left" }
    ]);

    const createModelItem = page.locator('.context-menu button:has-text("模型新建")').first();
    if (await createModelItem.count() > 0 && await createModelItem.isVisible()) {
      await createModelItem.click();
      await page.waitForTimeout(300);
    }
    await snap(page, "tut1-step2-create-model.png", [
      { selector: "[aria-label='新建模型'], [role='dialog'], .image-picker-dialog", badge: "步骤 2：填写厂站名称并选择模型类型为「厂站」", pad: 6 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(200);

    await openModelByName("教学1_母线布置阶段");
    await page.locator('[role="tab"]:has-text("图元库")').first().click();
    await page.waitForTimeout(300);
    await snap(page, "tut1-step3-place-buses.png", [
      { selector: "aside.library-panel", badge: "① 从图元库选择「交流母线」", pad: 2 },
      { rect: { x: 380, y: 175, w: 680, h: 460 }, badge: "步骤 3：在画布放置并横向拉伸 110kV 与 10kV 分段母线" }
    ]);

    await openModelByName("教学1_设备摆放未连线");
    await page.locator('[role="tab"]:has-text("图元库")').first().click();
    await page.waitForTimeout(300);
    await snap(page, "tut1-step4-place-devices.png", [
      { rect: { x: 350, y: 80, w: 720, h: 660 }, badge: "步骤 4：依次摆入进线电源、#1/#2双绕组主变、两侧断路器与10kV负荷/光伏/储能" }
    ]);

    await openModelByName("教学1_正交连线完成");
    const colorModeTut1 = page.locator("#topbar-color-mode");
    if (await colorModeTut1.isVisible()) {
      const cls = (await colorModeTut1.getAttribute("class")) || "";
      if (cls.includes("active")) {
        await colorModeTut1.click();
        await page.waitForTimeout(250);
      }
    }
    await snap(page, "tut1-step5-orthogonal-wiring.png", [
      { rect: { x: 350, y: 80, w: 720, h: 660 }, badge: "步骤 5：拖拽端子完成正交吸附连线，并用底部工具栏对齐各主变间隔" },
      { selector: ".viewport-controls", badge: "对齐与自动排布工具", pad: 4 }
    ]);

    await openModelByName("110kV城东变电站");
    if (await colorModeTut1.isVisible()) {
      const cls = (await colorModeTut1.getAttribute("class")) || "";
      if (!cls.includes("active")) {
        await colorModeTut1.click();
        await page.waitForTimeout(300);
      }
    }
    await snap(page, "tut1-step6-voltage-coloring.png", [
      { selector: "#topbar-color-mode", badge: "① 切换至电压等级着色", pad: 5 },
      { rect: { x: 350, y: 80, w: 720, h: 660 }, badge: "步骤 6：设置 110kV（粉红）与 10kV（橙色）电压基值，高/低压分区一目了然" }
    ]);

    await page.locator("#topbar-topology").click();
    await page.waitForTimeout(550);
    await snap(page, "tut1-step7-topology-and-save.png", [
      { selector: "#topbar-topology", badge: "① 点击执行图上拓扑计算", pad: 5, badgePos: "bottom-left" },
      { selector: "#topbar-save", badge: "② 点击保存落盘（标题无 * 星号）", pad: 5, badgePos: "bottom-left" },
      { selector: "footer.bottom-statusbar", badge: "步骤 7：底部状态栏确认「拓扑 已拓扑」且「告警 无」", pad: 2 }
    ]);

    // -------------------- 示例教学二（5 步 5 图）：风光储氢热多能流耦合微网 --------------------
    await openModelByName("教学2_交直流骨干阶段");
    const cmBtn = page.locator("#topbar-color-mode");
    if (await cmBtn.isVisible() && ((await cmBtn.getAttribute("class")) || "").includes("active")) {
      await cmBtn.click();
      await page.waitForTimeout(250);
    }
    await snap(page, "tut2-step1-ac-dc-backbone.png", [
      { rect: { x: 260, y: 150, w: 680, h: 520 }, badge: "步骤 1：搭建 35kV 交流母线（蓝）与 750V 直流母线（青），经双向 AC/DC 变流器互联" }
    ]);

    await openModelByName("教学2_电氢耦合阶段");
    if (await cmBtn.isVisible() && ((await cmBtn.getAttribute("class")) || "").includes("active")) {
      await cmBtn.click();
      await page.waitForTimeout(250);
    }
    await snap(page, "tut2-step2-hydrogen-loop.png", [
      { rect: { x: 640, y: 180, w: 620, h: 420 }, badge: "步骤 2：接入 PEM 直流电制氢槽、储输氢母管（紫）、增压机与氢燃料电池热电联产" }
    ]);

    await openModelByName("风光储氢热综合能源微网");
    if (await cmBtn.isVisible() && ((await cmBtn.getAttribute("class")) || "").includes("active")) {
      await cmBtn.click();
      await page.waitForTimeout(250);
    }
    await snap(page, "tut2-step3-thermal-four-networks.png", [
      { rect: { x: 520, y: 460, w: 660, h: 270 }, badge: "步骤 3：接入电极锅炉、95℃供热母管（红橙）与循环水泵，完成电-直-氢-热四网耦合" }
    ]);

    await page.locator('[role="tab"]:has-text("模板库")').first().click();
    await page.waitForTimeout(300);
    await snap(page, "tut2-step4-template-reuse.png", [
      { selector: "aside.library-panel", badge: "步骤 4：将典型多能转换支路组合保存至「模板库」，支持跨方案一键拖拽复用", pad: 2 },
      { selector: "#topbar-group", badge: "组合操作入口", pad: 5 }
    ]);

    await page.locator("#topbar-theme-toggle").click();
    await page.waitForTimeout(400);
    await snap(page, "tut2-step5-dark-flow-monitor.png", [
      { selector: "#topbar-electric-flow", badge: "① 开启电流/能流动态箭头", pad: 5 },
      { selector: "#topbar-theme-toggle", badge: "② 一键切换深色/自定义监控画布", pad: 5 }
    ]);
    // 恢复浅色模式
    await page.locator("#topbar-theme-toggle").click();
    await page.waitForTimeout(200);
    await page.locator("#topbar-theme-toggle").click();
    await page.waitForTimeout(250);

    // -------------------- 示例教学三（5 步 5 图）：设备量测绑定与 E / CIM 标准导出 --------------------
    await openModelByName("110kV城东变电站");
    const tr1Locator = page.locator('[data-node-id="tr-1"], g:has-text("#1主变")').first();
    if (await tr1Locator.count() > 0) {
      await tr1Locator.click({ force: true }).catch(() => {});
      await page.waitForTimeout(350);
    }
    const graphMeasSubTab = page.locator('aside.inspector-panel button:has-text("量测")').first();
    if (await graphMeasSubTab.count() > 0 && await graphMeasSubTab.isVisible()) {
      await graphMeasSubTab.click();
      await page.waitForTimeout(300);
    }
    await snap(page, "tut3-step1-node-measurement-panel.png", [
      { selector: "aside.inspector-panel", badge: "步骤 1：选中主变并在右侧「图元 → 量测」面板配置 P/Q/I 测点与单位", pad: 2 }
    ]);

    const measToggle = page.locator("#topbar-device-measurements");
    if (await measToggle.isVisible() && !((await measToggle.getAttribute("class")) || "").includes("active")) {
      await measToggle.click();
      await page.waitForTimeout(300);
    }
    await snap(page, "tut3-step2-canvas-measurement-boxes.png", [
      { selector: "#topbar-device-measurements", badge: "① 开启设备量测显示 (M)", pad: 5 },
      { rect: { x: 480, y: 290, w: 560, h: 220 }, badge: "步骤 2：画布主变旁实时展示 P / Q / I 遥测数据框，支持自由拖拽摆位" }
    ]);

    await page.locator("#topbar-e-interface-definition").click();
    await page.waitForTimeout(450);
    await snap(page, "tut3-step3-e-template-select.png", [
      { selector: ".e-device-interface-dialog", badge: "步骤 3：在「E文件接口定义」加载国网/DMS/EMS预定义模板并定制字段顺序", pad: 4 }
    ]);

    const viewEBtn = page.locator('.e-device-interface-dialog button:has-text("查看/编辑E文件")').first();
    if (await viewEBtn.count() > 0 && await viewEBtn.isVisible()) {
      await viewEBtn.click();
      await page.waitForTimeout(550);
    }
    await snap(page, "tut3-step4-online-e-verify.png", [
      { selector: ".e-file-editor-dialog", badge: "步骤 4：在线分节核对生成的 E 格式标准表记录，支持直接编辑与编码切换", pad: 4 }
    ]);
    await page.locator('.e-file-editor-dialog [aria-label*="关闭"], .e-file-editor-dialog button:has-text("关闭"), .e-file-editor-dialog button:has-text("退出")').first().click().catch(() => {});
    await page.waitForTimeout(200);
    await page.locator('.e-device-interface-dialog button:has-text("退出"), .e-device-interface-dialog [aria-label*="关闭"]').first().click().catch(() => {});
    await page.waitForTimeout(250);

    await page.locator("#topbar-export").hover();
    await page.waitForTimeout(300);
    const eExportTrigger = page.locator("#topbar-export-e");
    if (await eExportTrigger.count() > 0 && await eExportTrigger.isVisible()) {
      await eExportTrigger.hover();
      await page.waitForTimeout(250);
    }
    await snap(page, "tut3-step5-export-encodings.png", [
      { selector: ".export-dropdown .topbar-dropdown-menu", badge: "步骤 5：选择导出组合包、E文件（GBK/UTF-8）、SVG、JSON 或 CIM/XML", pad: 6 }
    ]);
    await page.mouse.move(100, 100);
    await page.waitForTimeout(200);

    // -------------------- 示例教学四（5 步 5 图）：拓扑消缺定位与跨厂站全网合并导出 --------------------
    await openModelByName("110kV城西变电站");
    await snap(page, "tut4-step1-before-topology-check.png", [
      { selector: "#topbar-topology", badge: "① 点击「图上拓扑」开始电气连接校核", pad: 5 },
      { rect: { x: 760, y: 540, w: 260, h: 210 }, badge: "步骤 1：画布右下角存在一处未接线的悬空备用开关隐患" }
    ]);

    await page.locator("#topbar-topology").click();
    await page.waitForTimeout(600);
    const firstWarnRow = page.locator(".topology-warning-panel tbody tr, .topology-warning-item").first();
    if (await firstWarnRow.count() > 0 && await firstWarnRow.isVisible()) {
      await firstWarnRow.click().catch(() => {});
      await page.waitForTimeout(300);
    }
    await snap(page, "tut4-step2-click-warning-locate.png", [
      { selector: ".topology-warning-panel", badge: "步骤 2：点击「拓扑告警」列表项，画布自动居中并高亮定位故障设备", pad: 4 }
    ]);

    await openModelByName("110kV城西变电站_已消缺");
    await page.locator("#topbar-topology").click();
    await page.waitForTimeout(550);
    await snap(page, "tut4-step3-reverify-clean.png", [
      { selector: "footer.bottom-statusbar", badge: "步骤 3：清理或补全悬空支路后重跑拓扑，确认状态变为「拓扑 已拓扑 / 告警 无」", pad: 2 }
    ]);

    await page.locator("#topbar-global-lines").click();
    await page.waitForTimeout(400);
    await snap(page, "tut4-step4-global-line-consistency.png", [
      { selector: "[role='dialog'], .global-line-list-dialog", badge: "步骤 4：打开「全局线路」执行跨厂站联络线双端一致性检查", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(200);

    await page.locator("#topbar-all-network-topology").click();
    await page.waitForTimeout(450);
    await snap(page, "tut4-step5-all-network-merge.png", [
      { selector: ".all-network-topology-dialog", badge: "步骤 5：在「全网拓扑」勾选多座变电站模型，一键合并导出全网 E 文件", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(200);

    // -------------------- 示例教学五（4 步 4 图）：自定义专属图元与工作空间打包迁移 --------------------
    await page.locator('[role="tab"]:has-text("图元库")').first().click();
    await page.waitForTimeout(300);
    await page.locator('button:has-text("元件定义")').first().click();
    await page.waitForTimeout(450);
    const expandTut5Btn = page.locator('.device-definition-dialog button:has-text("全部展开")').first();
    if (await expandTut5Btn.count() > 0 && await expandTut5Btn.isVisible()) {
      await expandTut5Btn.click();
      await page.waitForTimeout(250);
    }
    const tut5Item = page.locator(".device-definition-item").first();
    if (await tut5Item.count() > 0 && await tut5Item.isVisible()) {
      await tut5Item.click();
      await page.waitForTimeout(250);
    }
    await snap(page, "tut5-step1-create-custom-class.png", [
      { selector: ".device-definition-dialog, .custom-device-dialog", badge: "步骤 1：在「元件定义」新建/选择自定义元件类，设定端子数量与能源类型", pad: 4 }
    ]);

    const measSubTab = page.locator('.device-definition-tabs button:has-text("量测定义")').first();
    if (await measSubTab.count() > 0 && await measSubTab.isVisible()) {
      await measSubTab.click();
      await page.waitForTimeout(300);
    }
    await snap(page, "tut5-step2-bind-default-measurements.png", [
      { selector: ".device-definition-dialog, .custom-device-dialog", badge: "步骤 2：为自定义元件绑定默认参数枚举与标准量测配置模板并保存", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(250);

    await page.locator("#topbar-user-customization").click({ force: true });
    await page.waitForTimeout(450);
    await snap(page, "tut5-step3-export-customization-pkg.png", [
      { selector: ".user-customization-dialog", badge: "步骤 3：打开「用户自定义修改管理」审阅差异并导出定制配置快照包", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(250);

    await snap(page, "tut5-step4-export-space-archive.png", [
      { selector: "#topbar-space-switcher", badge: "步骤 4：通过顶栏空间工具条一键「导出空间」ZIP 归档，完成整库备份与跨机迁移", pad: 6, badgePos: "bottom-left" }
    ]);

    await captureExtendedBatch({
      page,
      frontendUrl,
      backendUrl,
      snap,
      closeAnyModalOrBackdrop,
      dismissTourIfPresent,
      makeNode
    });

    console.log("[done] 全部 76 张真实高清操作与分步教学截图采集完成！");
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    await frontend.kill();
    await backend.kill();
    try {
      rmSync(tempDataDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((error) => {
  console.error("[capture-manual-screenshots] 失败:", error);
  process.exit(1);
});
