/**
 * 补齐全书操作小节与新版 AI 建模助手分步实拍高清截图（第 42～63 张，共 22 张）。
 *
 * 运行方式：
 *   node scripts/manual/captureMissingOpsBatch.mjs
 *
 * 特点：
 * - 在完全隔离的 tmpdir 数据目录上启动独立前后端（5193/5194），绝不污染当前工作区 data/；
 * - 播种完整的 110kV 示范变电站（含正交线、自适应路由线路与交流容器）与电-直-氢-热四网耦合综合能源微网；
 * - 真实驱动 Chromium 交互采集每一项操作截图，包括 AI 助手的深色主题跟随、配置抽屉、历史检索/二次确认删除、
 *   独立结果页、运行中等候序列排队 + Steer 插入指令、MCP 工具时间线展开与高危操作审批卡片。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import net from "node:net";
import { chromium } from "@playwright/test";
import "../../server/domShim.mjs";
import { apiPath, repositoryRoot } from "../../server/config.mjs";
import { createDefaultNode, lockProjectEdgeTerminals } from "../../src/model.ts";

const CAPTURE_HOST = "127.0.0.1";
const CAPTURE_BACKEND_PORT = "5194";
const CAPTURE_VITE_PORT = "5193";
const SCREENSHOT_DIR = resolve(repositoryRoot, "public", "user-manual", "screenshots");

function resolveBrowserExecutable() {
  if (process.env.E2E_BROWSER_EXECUTABLE && existsSync(process.env.E2E_BROWSER_EXECUTABLE)) {
    return process.env.E2E_BROWSER_EXECUTABLE;
  }
  for (const p of [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ]) {
    if (existsSync(p)) return p;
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

async function waitForPort(host, port, timeoutMs = 40000) {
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
    shell: false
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

function makeEdge(id, fromNode, fromTerm, toNode, toTerm, extra = {}) {
  return {
    id,
    from: { nodeId: fromNode, terminalId: fromTerm },
    to: { nodeId: toNode, terminalId: toTerm },
    layerId: "layer-default",
    ...extra
  };
}

/** 构造示范 110kV/10kV 变电站（含母线、主变、正交连线、自适应路由线路与交流虚拟电厂容器）。 */
function buildSubstationProject() {
  const nodes = [
    makeNode("ac-source", "src-1", "110kV系统进线", { x: 260, y: 110 }, { vbase: "110" }),
    makeNode("ac-breaker-vertical", "cb-in-1", "101进线开关", { x: 260, y: 195 }, { vbase: "110" }),
    makeNode("ac-bus", "bus-110", "110kV I段母线", { x: 520, y: 270 }, { vbase: "110", size: { width: 640, height: 14 } }),
    makeNode("ac-breaker-vertical", "cb-t1-h", "111主变高开关", { x: 380, y: 350 }, { vbase: "110" }),
    makeNode("ac-transformer-vertical", "t1", "#1主变 50MVA", { x: 380, y: 455 }, {
      terminalVbase: { t1: "110", t2: "10" },
      params: { rated_capacity: "50", vbase_h: "110", vbase_l: "10" }
    }),
    makeNode("ac-breaker-vertical", "cb-t1-l", "501主变低开关", { x: 380, y: 560 }, { vbase: "10" }),
    makeNode("ac-bus", "bus-10", "10kV I段母线", { x: 520, y: 640 }, { vbase: "10", size: { width: 640, height: 14 } }),
    makeNode("ac-breaker-vertical", "cb-f1", "511出线开关", { x: 320, y: 720 }, { vbase: "10" }),
    makeNode("ac-load", "ld-1", "高新区一号线负荷", { x: 320, y: 805 }, { vbase: "10", params: { active_power: "18.5" } }),
    makeNode("ac-capacitor", "cap-1", "10kV无功补偿", { x: 520, y: 760 }, { vbase: "10" }),
    // 自适应路由交流线路（右侧长距离联络出线）
    makeNode("ac-routable-line", "rline-1", "110kV城东-城西联络线", { x: 740, y: 385 }, {
      vbase: "110",
      params: { length: "12.4", r_per_km: "0.08", x_per_km: "0.38" }
    }),
    makeNode("ac-load", "ld-tie", "城西站受端", { x: 740, y: 520 }, { vbase: "110" }),
    // 交流虚拟电厂 / 端点容器（用于 12.2 交流容器特写）
    makeNode("ac-endpoint-container", "vpp-1", "工业园区虚拟电厂容器", { x: 720, y: 745 }, {
      vbase: "10",
      size: { width: 170, height: 84 }
    })
  ];
  const rawEdges = [
    makeEdge("e-1", "src-1", "t1", "cb-in-1", "t1"),
    makeEdge("e-2", "cb-in-1", "t2", "bus-110", "t1"),
    makeEdge("e-3", "bus-110", "t1", "cb-t1-h", "t1"),
    makeEdge("e-4", "cb-t1-h", "t2", "t1", "t1"),
    makeEdge("e-5", "t1", "t2", "cb-t1-l", "t1"),
    makeEdge("e-6", "cb-t1-l", "t2", "bus-10", "t1"),
    makeEdge("e-7", "bus-10", "t1", "cb-f1", "t1"),
    makeEdge("e-8", "cb-f1", "t2", "ld-1", "t1"),
    makeEdge("e-9", "bus-10", "t1", "cap-1", "t1"),
    makeEdge("e-10", "bus-110", "t1", "rline-1", "t1"),
    makeEdge("e-11", "rline-1", "t2", "ld-tie", "t1"),
    makeEdge("e-12", "bus-10", "t1", "vpp-1", "t1")
  ];
  const project = {
    version: 1,
    name: "110kV城东示范变电站",
    modelType: "厂站",
    canvasWidth: 1400,
    canvasHeight: 920,
    allowAutoExpandCanvas: true,
    powerUnit: "MW",
    voltageUnit: "kV",
    currentUnit: "A",
    powerBaseValue: 100,
    subcontrolarea: "示范调度区",
    deviceIndexCounters: {},
    layers: [
      { id: "layer-default", name: "一次主接线层", visible: true },
      { id: "layer-aux", name: "辅助标注层", visible: true }
    ],
    activeLayerId: "layer-default",
    nodes,
    edges: rawEdges,
    groups: [],
    measurements: {
      version: 1,
      groups: [
        {
          id: "mg-t1",
          ownerKind: "node",
          ownerId: "t1",
          offset: { x: 110, y: -18 },
          items: [
            { id: "mi-1", typeKey: "P", label: "有功P", value: "36.8 MW", visible: true },
            { id: "mi-2", typeKey: "Q", label: "无功Q", value: "8.4 Mvar", visible: true }
          ]
        }
      ]
    }
  };
  return lockProjectEdgeTerminals(project);
}

/** 构造电-直-氢-热四网耦合综合能源示范微网。 */
function buildMultiEnergyProject() {
  const nodes = [
    makeNode("ac-wind-source", "me-wind", "10MW风电", { x: 200, y: 150 }, { vbase: "10" }),
    makeNode("ac-pv-source", "me-pv", "8MW光伏", { x: 380, y: 150 }, { vbase: "10" }),
    makeNode("ac-bus", "me-ac-bus", "10kV交流综合母线", { x: 520, y: 260 }, { vbase: "10", size: { width: 760, height: 14 } }),
    // 直流支路
    makeNode("acdc-converter", "me-acdc", "双向变流器PCS", { x: 240, y: 380 }, { vbase: "10" }),
    makeNode("dc-bus", "me-dc-bus", "750V直流母线", { x: 240, y: 490 }, { vbase: "0.75", size: { width: 240, height: 12 } }),
    makeNode("dc-storage", "me-bess", "磷酸铁锂储能", { x: 170, y: 600 }, { vbase: "0.75" }),
    makeNode("dc-load", "me-dcload", "直流快充负荷", { x: 310, y: 600 }, { vbase: "0.75" }),
    // 氢能支路
    makeNode("ac-electrolyzer", "me-el", "PEM电解制氢", { x: 520, y: 380 }, { vbase: "10" }),
    makeNode("hydrogen-bus", "me-h2-bus", "绿氢汇流母管", { x: 520, y: 490 }, { size: { width: 220, height: 12 } }),
    makeNode("hydrogen-tank", "me-h2-tank", "高压储氢罐", { x: 455, y: 600 }),
    makeNode("hydrogen-load", "me-h2-load", "化工用氢负荷", { x: 585, y: 600 }),
    // 热能支路
    makeNode("ac-heater", "me-eb", "电制热锅炉", { x: 800, y: 380 }, { vbase: "10" }),
    makeNode("heat-bus", "me-heat-bus", "园区供热母管", { x: 800, y: 490 }, { size: { width: 220, height: 12 } }),
    makeNode("thermal-storage-tank", "me-tes", "相变储热罐", { x: 735, y: 600 }),
    makeNode("single-port-heat-load", "me-heat-load", "采暖热负荷", { x: 865, y: 600 })
  ];
  const edges = [
    makeEdge("me-e1", "me-wind", "t1", "me-ac-bus", "t1"),
    makeEdge("me-e2", "me-pv", "t1", "me-ac-bus", "t1"),
    makeEdge("me-e3", "me-ac-bus", "t1", "me-acdc", "t1"),
    makeEdge("me-e4", "me-acdc", "t2", "me-dc-bus", "t1"),
    makeEdge("me-e5", "me-dc-bus", "t1", "me-bess", "t1"),
    makeEdge("me-e6", "me-dc-bus", "t1", "me-dcload", "t1"),
    makeEdge("me-e7", "me-ac-bus", "t1", "me-el", "t1"),
    makeEdge("me-e8", "me-el", "t2", "me-h2-bus", "t1"),
    makeEdge("me-e9", "me-h2-bus", "t1", "me-h2-tank", "t1"),
    makeEdge("me-e10", "me-h2-bus", "t1", "me-h2-load", "t1"),
    makeEdge("me-e11", "me-ac-bus", "t1", "me-eb", "t1"),
    makeEdge("me-e12", "me-eb", "t2", "me-heat-bus", "t1"),
    makeEdge("me-e13", "me-heat-bus", "t1", "me-tes", "t1"),
    makeEdge("me-e14", "me-heat-bus", "t1", "me-heat-load", "t1")
  ];
  return lockProjectEdgeTerminals({
    version: 1,
    name: "电-直-氢-热综合能源微网",
    modelType: "微网",
    canvasWidth: 1200,
    canvasHeight: 760,
    allowAutoExpandCanvas: true,
    powerUnit: "MW",
    voltageUnit: "kV",
    currentUnit: "A",
    powerBaseValue: 100,
    subcontrolarea: "零碳示范区",
    deviceIndexCounters: {},
    layers: [{ id: "layer-default", name: "四网耦合主层", visible: true }],
    activeLayerId: "layer-default",
    nodes,
    edges,
    groups: [],
    measurements: { version: 1, groups: [] }
  });
}

async function seedDemoData(backendUrl) {
  await fetch(`${backendUrl}${apiPath("/spaces/initialize")}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "默认空间" })
  });
  // 创建第二个演示空间，让空间下拉与隔离展示更真实
  await fetch(`${backendUrl}${apiPath("/spaces")}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "华东规划比选空间" })
  });

  const headers = { "content-type": "application/json", "X-Space": "default" };
  const putProject = async (schemePath, project) => {
    const res = await fetch(`${backendUrl}${apiPath("/schemes/project")}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        schemePath,
        record: { name: project.name, updatedAt: new Date().toISOString(), project }
      })
    });
    if (!res.ok) throw new Error(`播种模型 ${project.name} 失败: ${res.status}`);
  };

  await putProject(["区域电网规划方案"], buildSubstationProject());
  await putProject(["综合能源示范工程"], buildMultiEnergyProject());
  await putProject(["区域电网规划方案", "配套工程"], {
    ...buildSubstationProject(),
    name: "110kV城西配套站"
  });

  // 预置隔离临时目录的演示 Key，避免 AI 浮窗首次打开自动展开配置抽屉（拍 43 配置图时再显式点击齿轮展开）
  await fetch(`${backendUrl}${apiPath("/ai/config")}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ apiKey: "sk-demo-manual-00001234", model: "deepseek-reasoner", approvalPolicy: "destructive-only" })
  });
}

async function main() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), "gmp-manual-ops-"));
  const backendUrl = `http://${CAPTURE_HOST}:${CAPTURE_BACKEND_PORT}`;
  const frontendUrl = `http://${CAPTURE_HOST}:${CAPTURE_VITE_PORT}`;

  console.log(`[ops-capture] 启动隔离后端 (${backendUrl}) 与前端 (${frontendUrl})...`);
  const sharedEnv = {
    GRAPH_MODEL_DATA_DIR: dataDir,
    IMAGE_SERVER_HOST: CAPTURE_HOST,
    IMAGE_SERVER_PORT: CAPTURE_BACKEND_PORT,
    VITE_IMAGE_SERVER_PORT: CAPTURE_BACKEND_PORT,
    VITE_IMAGE_SERVER_ORIGIN: backendUrl
  };
  const backend = spawnChild(process.execPath, ["server/server.mjs"], sharedEnv);
  const frontend = spawnChild(
    process.execPath,
    ["./node_modules/vite/bin/vite.js", "--host", CAPTURE_HOST, "--port", CAPTURE_VITE_PORT, "--strictPort"],
    sharedEnv
  );

  let browser;
  try {
    await waitForPort(CAPTURE_HOST, Number(CAPTURE_BACKEND_PORT));
    await waitForPort(CAPTURE_HOST, Number(CAPTURE_VITE_PORT));
    await seedDemoData(backendUrl);

    const executablePath = resolveBrowserExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {})
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();

    const snap = async (filename, clip) => {
      const target = join(SCREENSHOT_DIR, filename);
      await page.waitForTimeout(250);
      await page.screenshot({ path: target, ...(clip ? { clip } : {}) });
      console.log(`  [✓] ${filename}`);
    };

    const dismissTourIfPresent = async () => {
      const skipBtn = page.locator("button:has-text('跳过'), button:has-text('不再提示'), .onboarding-skip-btn").first();
      if (await skipBtn.isVisible().catch(() => false)) {
        await skipBtn.click().catch(() => undefined);
        await page.waitForTimeout(200);
      }
    };

    await page.goto(`${frontendUrl}/?token=manual-capture-1`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.locator(".topbar").waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(1400);
    await dismissTourIfPresent();

    // 加载 110kV城东示范变电站
    const loadModelByName = async (modelName) => {
      const item = page.locator(`.scheme-tree-item, .model-list-item, button, span`).filter({ hasText: modelName }).first();
      if (await item.isVisible().catch(() => false)) {
        await item.click();
        await page.waitForTimeout(700);
      }
    };

    // 确保左侧打开模型库并加载 110kV城东示范变电站
    await loadModelByName("110kV城东示范变电站");
    // 点击自适应缩放让全图居中清晰展示
    const fitBtn = page.locator("button[title*='适应'], button[aria-label*='适应']").first();
    if (await fitBtn.isVisible().catch(() => false)) {
      await fitBtn.click().catch(() => undefined);
      await page.waitForTimeout(300);
    }

    // ── 1. 第 1～15 章补齐缺图（12 张） ──

    // 63: 1.1 图上接线与右侧参数/量测联动实景（选中 #1主变）
    const t1Node = page.locator("[data-node-id='t1']").first();
    if (await t1Node.isVisible().catch(() => false)) {
      await t1Node.click({ force: true });
      await page.waitForTimeout(300);
    }
    await snap("63-ch1-painpoint-topology-binding.png");

    // 53: 2.1 工作台五大分区与侧边栏模式控制实景
    await snap("53-ch2-five-zones-sidepanel.png");

    // 54: 2.2 顶栏 22 个按钮高清特写
    await snap("54-ch2-topbar-22-buttons.png", { x: 0, y: 0, width: 1440, height: 145 });

    // 55: 3.2 工作空间管理下拉菜单实景（点击顶栏空间下拉框展开）
    const spaceSelect = page.locator(".topbar .ant-select").filter({ hasText: "默认空间" }).first();
    if (await spaceSelect.isVisible().catch(() => false)) {
      await spaceSelect.click();
      await page.waitForTimeout(350);
    }
    await snap("55-ch3-space-manage-menu.png", { x: 460, y: 0, width: 980, height: 340 });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // 56: 3.3 整空间 ZIP 导出与导入入口特写（悬停导出空间按钮或展开空间工具菜单）
    const spaceMenuTrigger = page.locator("#topbar-space-menu, button[title*='空间'], button[aria-label*='空间']").first();
    if (await spaceMenuTrigger.isVisible().catch(() => false)) {
      await spaceMenuTrigger.click().catch(() => undefined);
      await page.waitForTimeout(300);
    }
    await snap("56-ch3-space-zip-export-import.png", { x: 520, y: 0, width: 920, height: 360 });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // 57: 4.3 方案目录树拖拽排序与右键导入 SVG/DOT 菜单实景
    const schemeFolder = page.locator(".scheme-tree-folder, .scheme-folder-row, .library-panel").filter({ hasText: "区域电网规划方案" }).first();
    if (await schemeFolder.isVisible().catch(() => false)) {
      await schemeFolder.click({ button: "right" }).catch(() => undefined);
      await page.waitForTimeout(300);
    }
    await snap("57-ch4-scheme-drag-import.png", { x: 0, y: 40, width: 660, height: 620 });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // 58: 7.1 分段母线选中拉伸手柄与摆位实景（选中 110kV I段母线）
    const busNode = page.locator("[data-node-id='bus-110']").first();
    if (await busNode.isVisible().catch(() => false)) {
      await busNode.click({ force: true });
      await page.waitForTimeout(300);
    }
    await snap("58-ch7-align-guide-bus-stretch.png");

    // 59: 7.2 普通正交连线 vs 自适应路由线路（选中自适应路由线路 rline-1）
    const rlineNode = page.locator("[data-node-id='rline-1']").first();
    if (await rlineNode.isVisible().catch(() => false)) {
      await rlineNode.click({ force: true });
      await page.waitForTimeout(300);
    }
    await snap("59-ch7-orthogonal-vs-routable-line.png");

    // 60: 10.1 右侧「基础」全局参数表实景（点击空白取消选中，点右侧「基础」页签）
    await page.mouse.click(720, 110);
    await page.waitForTimeout(200);
    const basicTab = page.locator(".inspector-panel button, .inspector-panel [role='tab']").filter({ hasText: "基础" }).first();
    if (await basicTab.isVisible().catch(() => false)) {
      await basicTab.click().catch(() => undefined);
      await page.waitForTimeout(300);
    }
    await snap("60-ch10-basic-params-panel.png");

    // 61: 12.2 交流容器（ac-endpoint-container）选中及右侧参数实景
    const vppNode = page.locator("[data-node-id='vpp-1']").first();
    if (await vppNode.isVisible().catch(() => false)) {
      await vppNode.click({ force: true });
      await page.waitForTimeout(300);
    }
    await snap("61-ch12-ac-container-usage.png");

    // 62: 15.3 命令面板 Ctrl+K 与快捷键实景
    await page.keyboard.press("Control+k");
    await page.waitForTimeout(350);
    await snap("62-ch15-command-palette-shortcuts.png");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // 52: 1.3 电-直-氢-热四网耦合综合能源微网全景实景（先展开「综合能源示范工程」目录再打开模型）
    const meFolder = page.locator(".library-panel").getByText("综合能源示范工程", { exact: false }).first();
    if (await meFolder.isVisible().catch(() => false)) {
      await meFolder.click().catch(() => undefined);
      await page.waitForTimeout(300);
    }
    await loadModelByName("电-直-氢-热综合能源微网");
    await page.waitForTimeout(600);
    if (await fitBtn.isVisible().catch(() => false)) {
      await fitBtn.click().catch(() => undefined);
      await page.waitForTimeout(350);
    }
    await snap("52-ch1-multi-energy-overview.png");

    // 切回 110kV城东示范变电站继续拍第 16 章
    await loadModelByName("110kV城东示范变电站");
    await page.waitForTimeout(500);

    // ── 2. 第 16.2～16.6 节：开放 API / RT-WS / MCP 实拍（4 张） ──

    // 49: 16.3 顶栏 RT-WS 绿灯在线指示灯与页面 token 提示特写
    const rtWsBtn = page.locator("#topbar-rt-ws, .rt-ws-indicator, button:has-text('RT-WS')").first();
    if (await rtWsBtn.isVisible().catch(() => false)) {
      await rtWsBtn.hover().catch(() => undefined);
      await page.waitForTimeout(350);
    }
    await snap("49-rt-ws-token-status.png", { x: 760, y: 0, width: 680, height: 220 });

    // 51: 16.6 MCP 端到端建图连线与拓扑校核实景（跑一次图上拓扑并展现绿底已拓扑）
    const topoBtn = page.locator("#topbar-topology, button[title*='图上拓扑']").first();
    if (await topoBtn.isVisible().catch(() => false)) {
      await topoBtn.click().catch(() => undefined);
      await page.waitForTimeout(500);
    }
    await snap("51-mcp-ai-end2end-modeling.png");

    // 48 & 50: 在新标签页打开 /swigger 并真实调用 v1 接口 + 展示 MCP 59 项工具返回
    const apiPage = await context.newPage();
    await apiPage.goto(`${backendUrl}/swigger`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await apiPage.waitForTimeout(900);
    // 尝试点击 /swigger 中第一个「发送请求」/「试一试」按钮拿到实时响应
    const tryBtn = apiPage.locator("button:has-text('发送'), button:has-text('执行'), button:has-text('测试'), button:has-text('Try')").first();
    if (await tryBtn.isVisible().catch(() => false)) {
      await tryBtn.click().catch(() => undefined);
      await apiPage.waitForTimeout(600);
    }
    await apiPage.screenshot({ path: join(SCREENSHOT_DIR, "48-v1-rest-swigger-response.png") });
    console.log("  [✓] 48-v1-rest-swigger-response.png");

    // 真实调用 POST /mcp (tools/list) 并在清爽工程视图页面展示 59 项工具及安全注解实景
    const mcpListRes = await fetch(`${backendUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-space": "default" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
    });
    const mcpRaw = await mcpListRes.text();
    let toolsList = [];
    try {
      const jsonLine = mcpRaw.split(/\r?\n/u).find((l) => l.startsWith("data:"))?.slice(5).trim() || mcpRaw;
      const parsed = JSON.parse(jsonLine);
      toolsList = parsed?.result?.tools || [];
    } catch {
      toolsList = [];
    }
    const mcpStatusJson = await (await fetch(`${backendUrl}${apiPath("/ai/status")}`)).json();
    await apiPage.setContent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      body{margin:0;padding:18px 22px;font-family:Inter,"Microsoft YaHei",sans-serif;background:#f8fafc;color:#0f172a;font-size:12.5px}
      .bar{display:flex;align-items:center;justify-content:space-between;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:10px 14px;margin-bottom:12px}
      .title{font-size:15px;font-weight:700;color:#0f172a}.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;margin-left:6px}
      .p-ok{background:#dcfce7;color:#15803d}.p-blue{background:#dbeafe;color:#1d4ed8}
      table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden}
      th,td{border-bottom:1px solid #e2e8f0;padding:5px 8px;text-align:left;vertical-align:middle}
      th{background:#f1f5f9;font-weight:600;color:#334155}
      code{font-family:Consolas,monospace;font-size:11.5px;color:#1e40af}
      .tag{padding:1px 6px;border-radius:4px;font-size:10.5px;font-weight:600}
      .t-r{background:#f1f5f9;color:#475569}.t-w{background:#ffedd5;color:#c2410c}.t-d{background:#fee2e2;color:#b91c1c}
    </style></head><body>
      <div class="bar">
        <div><span class="title">Streamable HTTP MCP · POST /mcp (tools/list 实时返回)</span>
          <span class="pill p-ok">HTTP 200 · 共 ${toolsList.length} 项 gmp_* 工具</span>
          <span class="pill p-blue">AI 并发容量: ${mcpStatusJson?.data?.maxConcurrentRuns ?? 128} 路</span>
        </div>
        <div style="color:#64748b;font-family:Consolas,monospace">POST http://127.0.0.1:5174/mcp</div>
      </div>
      <table><thead><tr><th>#</th><th>工具名称 (MCP Tool)</th><th>标题与安全级别标注</th><th>只读 / 破坏性注解</th></tr></thead><tbody>
        ${toolsList.slice(0, 22).map((t, i) => {
          const ro = t?.annotations?.readOnlyHint === true;
          const dest = t?.annotations?.destructiveHint === true;
          const badge = dest ? `<span class="tag t-d">高危/破坏性</span>` : ro ? `<span class="tag t-r">只读</span>` : `<span class="tag t-w">写/控机</span>`;
          return `<tr><td>${i + 1}</td><td><code>${t.name}</code></td><td>${t.title || t.description?.slice(0, 48) || ""}</td><td>${badge}</td></tr>`;
        }).join("")}
      </tbody></table>
      <div style="margin-top:8px;color:#64748b;font-size:11.5px">注：上表截取实时 <code>tools/list</code> 返回前 22 项，全量 59 项工具及 8 项 <code>gmp://*</code> 只读资源均在线可用。</div>
    </body></html>`);
    await apiPage.waitForTimeout(200);
    await apiPage.screenshot({ path: join(SCREENSHOT_DIR, "50-mcp-tools-list-response.png") });
    console.log("  [✓] 50-mcp-tools-list-response.png");
    await apiPage.close();

    // ── 3. 第 16.7 节：新版 AI 建模助手控制台全套 6 张真实操作实拍 ──

    // 预先写入 3 条真实结构化的示范历史记录到 localStorage，便于展示检索高亮、独立结果页与深色分屏
    const now = Date.now();
    const demoHistory = [
      {
        id: "rec-demo-1",
        runId: "run-demo-1",
        sessionId: "sess-demo",
        spaceId: "default",
        prompt: "诊断当前 110kV城东示范变电站的拓扑与电压等级配置，并给出核对表",
        model: "deepseek-reasoner",
        status: "done",
        createdAt: now - 12 * 60 * 1000,
        updatedAt: now - 11 * 60 * 1000,
        finishedAt: now - 11 * 60 * 1000,
        reasoning: "1. 先调用 gmp_get_runtime_devices 读取当前画布 13 个图元与 12 条连线；\n2. 调用 gmp_check_topology 执行完整连通岛与电压一致性检查；\n3. 汇总主变高低压绕组与母线电压等级，形成 Markdown 核对表。",
        content: [
          "### 110kV城东示范变电站拓扑诊断报告",
          "",
          "已完成全站 **13 个一次设备** 与 **12 条连接线** 拓扑校核：**阻断错误 0 项，告警 0 项**。",
          "",
          "| 设备名称 | 图元类型 | 电压基值 | 连接状态 |",
          "| --- | --- | --- | --- |",
          "| 110kV I段母线 | `ac-bus` | 110 kV | 正常（3 支路） |",
          "| #1主变 50MVA | `ac-transformer-vertical` | 110 / 10 kV | 正常（双侧闭合） |",
          "| 10kV I段母线 | `ac-bus` | 10 kV | 正常（4 支路） |",
          "| 工业园区虚拟电厂容器 | `ac-endpoint-container` | 10 kV | 正常接入 |"
        ].join("\n"),
        toolSteps: [
          {
            callId: "c-1",
            step: 1,
            toolName: "gmp_get_runtime_devices",
            toolTitle: "读取在线画布设备清单",
            riskLevel: "read",
            args: { token: "manual-capture-1" },
            status: "done",
            durationMs: 38,
            preview: "{\"deviceCount\":13,\"edgeCount\":12}"
          },
          {
            callId: "c-2",
            step: 2,
            toolName: "gmp_check_topology",
            toolTitle: "执行图上拓扑校核",
            riskLevel: "write",
            args: { target: "current", token: "manual-capture-1" },
            status: "done",
            durationMs: 92,
            preview: "{\"ok\":true,\"blockingErrors\":0,\"warnings\":0}"
          }
        ],
        steers: [
          {
            id: "st-demo-1",
            steerId: "steer-001",
            content: "顺便核对一下 10kV 虚拟电厂容器是否挂接正常",
            createdAt: now - 11 * 60 * 1000 - 30000,
            status: "applied"
          }
        ]
      },
      {
        id: "rec-demo-2",
        runId: "run-demo-2",
        sessionId: "sess-demo",
        spaceId: "default",
        prompt: "盘点当前工作空间的方案目录与全部模型清单",
        model: "deepseek-chat",
        status: "done",
        createdAt: now - 45 * 60 * 1000,
        updatedAt: now - 44 * 60 * 1000,
        finishedAt: now - 44 * 60 * 1000,
        reasoning: "",
        content: "当前 `default` 空间包含 **2 个顶层方案**、**3 个工程模型**：\n- `区域电网规划方案`：`110kV城东示范变电站`、`配套工程/110kV城西配套站`\n- `综合能源示范工程`：`电-直-氢-热综合能源微网`",
        toolSteps: [
          {
            callId: "c-3",
            step: 1,
            toolName: "gmp_list_schemes",
            toolTitle: "列出空间方案与模型",
            riskLevel: "read",
            args: {},
            status: "done",
            durationMs: 14,
            preview: "{\"schemes\":2,\"models\":3}"
          }
        ],
        steers: []
      },
      {
        id: "rec-demo-3",
        runId: "run-demo-3",
        sessionId: "sess-demo",
        spaceId: "default",
        prompt: "导出当前模型的国网 E 格式文件摘要并统计表段",
        model: "deepseek-chat",
        status: "done",
        createdAt: now - 2 * 60 * 60 * 1000,
        updatedAt: now - 2 * 60 * 60 * 1000,
        finishedAt: now - 2 * 60 * 60 * 1000,
        reasoning: "",
        content: "已生成国网 E 格式预览，共包含 `<Bus>`（2 条）、`<Breaker>`（4 条）、`<Transformer>`（1 条）、`<ACLineSegment>`（1 条）、`<Load>`（2 条）。",
        toolSteps: [],
        steers: []
      }
    ];

    await page.evaluate((hist) => {
      localStorage.setItem("gmp.aiAssistant.history.v2.default", JSON.stringify(hist));
      localStorage.setItem("gmp.aiAssistant.windowRect.v2", JSON.stringify({ x: 360, y: 74, width: 1020, height: 720 }));
      localStorage.setItem("gmp.aiAssistant.userPrefs.v2", JSON.stringify({
        model: "deepseek-reasoner",
        approvalPolicy: "destructive-only",
        maxSteps: 12,
        viewMode: "split",
        historyOpen: true,
        historyDocked: true,
        historyWidth: 248,
        splitRatio: 0.52,
        maximized: false
      }));
    }, demoHistory);

    // 重新打开页面加载上述历史与窗口尺寸
    await page.goto(`${frontendUrl}/?token=manual-capture-1`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.locator(".topbar").waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(1200);
    await dismissTourIfPresent();
    await loadModelByName("110kV城东示范变电站");

    // 打开 AI 助手浮窗
    await page.locator("#topbar-ai-assistant").click();
    await page.waitForTimeout(450);

    // 顺便刷新 41-ai-assistant-dialog.png 为带真实数据的浅色分屏全景定妆照！
    await snap("41-ai-assistant-dialog.png");

    // 45: 独立「结果」大视野阅读页（切换到「结果」标签）
    await page.locator("#ai-assistant-dialog [role='tab']").filter({ hasText: "结果" }).click();
    await page.waitForTimeout(300);
    // 展开底部工具执行清单
    await page.locator(".ai-result-tools-summary summary").click().catch(() => undefined);
    await page.waitForTimeout(200);
    await snap("45-ai-result-standalone.png");

    // 43: 齿轮配置抽屉（API Key 脱敏、个人审批策略、个人最大步数、测通按钮）
    await page.locator("#ai-assistant-dialog [role='tab']").filter({ hasText: "分屏" }).click();
    await page.waitForTimeout(200);
    await page.locator("button[aria-label='打开 AI 配置']").click();
    await page.waitForTimeout(300);
    await snap("43-ai-settings-drawer.png");
    await page.locator("button[aria-label='打开 AI 配置']").click();
    await page.waitForTimeout(200);

    // 44: 历史侧栏关键词检索高亮 + 二次确认删除模态框
    await page.locator("input[aria-label='搜索历史指令']").fill("拓扑");
    await page.waitForTimeout(250);
    const firstDelBtn = page.locator(".ai-history-item .ai-history-mini-btn.is-danger").first();
    await firstDelBtn.hover();
    await firstDelBtn.click({ force: true });
    await page.waitForTimeout(350);
    await snap("44-ai-history-search-delete.png");
    // 点取消关闭确认框并清空搜索（Antd 两字按钮含空格“取 消”，直接点 footer 首按钮）
    const cancelModalBtn = page.locator(".ant-modal-footer button").first();
    if (await cancelModalBtn.isVisible().catch(() => false)) {
      await cancelModalBtn.click();
    } else {
      await page.keyboard.press("Escape");
    }
    await page.waitForTimeout(250);
    await page.locator("button[aria-label='清空搜索词']").click().catch(() => undefined);
    await page.waitForTimeout(200);

    // 42: 主画面切换深色模式 → AI 窗口实时跟随深色 + 分屏视图
    const themeBtn = page.locator("button[aria-label*='深色'], button[title*='深色'], button[aria-label*='切换主题'], #topbar-theme-toggle").first();
    for (let i = 0; i < 3; i++) {
      const curTheme = await page.locator("#ai-assistant-dialog").getAttribute("data-ai-theme");
      if (curTheme === "dark") break;
      if (await themeBtn.isVisible().catch(() => false)) {
        await themeBtn.click();
        await page.waitForTimeout(350);
      } else {
        // 兜底：点顶栏太阳/月亮图标按钮
        await page.locator(".topbar button").filter({ has: page.locator("svg.lucide-sun, svg.lucide-moon, svg.lucide-palette") }).first().click().catch(() => undefined);
        await page.waitForTimeout(350);
      }
    }
    await snap("42-ai-dark-theme-split.png");

    // 切回浅色模式
    for (let i = 0; i < 3; i++) {
      const curTheme = await page.locator("#ai-assistant-dialog").getAttribute("data-ai-theme");
      if (curTheme === "light") break;
      await page.locator(".topbar button").filter({ has: page.locator("svg.lucide-sun, svg.lucide-moon, svg.lucide-palette") }).first().click().catch(() => undefined);
      await page.waitForTimeout(300);
    }

    // 46 & 47: 真实模拟运行中 SSE 流（展示等候序列排队托盘 + 运行中 Steer 插入指令 + 工具展开 + 高危操作人工审批卡片）
    await page.route("**/webgrp/ai/steer", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          data: {
            ok: true,
            runId: "run-live-demo",
            sessionId: "sess-demo",
            steer: { steerId: "steer-live-1", content: "删除前先只保留 110kV 主变相关设备，别误删电容器", createdAt: Date.now() }
          }
        })
      });
    });

    await page.route("**/webgrp/ai/chat", async (route) => {
      // 返回保持开启状态的分段 SSE（发送工具调用、高危审批等待与 steer_queued）
      const encoder = new TextEncoder();
      const events = [
        { type: "run_start", runId: "run-live-demo", sessionId: "sess-demo", model: "deepseek-reasoner", toolCount: 59 },
        { type: "step_start", runId: "run-live-demo", step: 1, maxSteps: 12 },
        { type: "reasoning_delta", runId: "run-live-demo", step: 1, delta: "先读取画布设备清单，再清理冗余冗余测试图元前挂起等待用户高危确认。" },
        {
          type: "tool_call_start",
          runId: "run-live-demo",
          step: 1,
          callId: "live-c1",
          toolName: "gmp_get_runtime_devices",
          toolTitle: "读取在线画布设备清单",
          riskLevel: "read",
          args: { token: "manual-capture-1" }
        },
        {
          type: "tool_call_result",
          runId: "run-live-demo",
          step: 1,
          callId: "live-c1",
          toolName: "gmp_get_runtime_devices",
          toolTitle: "读取在线画布设备清单",
          riskLevel: "read",
          ok: true,
          durationMs: 42,
          preview: "{\"deviceCount\":13,\"edgeCount\":12}"
        },
        {
          type: "tool_call_start",
          runId: "run-live-demo",
          step: 2,
          callId: "live-c2",
          toolName: "gmp_delete_devices",
          toolTitle: "删除画布图元（高危）",
          riskLevel: "destructive",
          args: { nodeIds: ["ld-tie"], token: "manual-capture-1" }
        },
        {
          type: "approval_required",
          runId: "run-live-demo",
          sessionId: "sess-demo",
          step: 2,
          approvalId: "ap-live-001",
          callId: "live-c2",
          toolName: "gmp_delete_devices",
          toolTitle: "删除画布图元（高危）",
          riskLevel: "destructive",
          args: { nodeIds: ["ld-tie"], token: "manual-capture-1" },
          description: "将从当前画布删除指定图元及其关联连线"
        }
      ];
      // 使用 chunked 挂起响应让前端真实处于 running + waiting-approval 状态
      await page.evaluate(() => undefined);
      const ssePayload = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
      // 通过 Node HTTP server 不直接挂住 route.fulfill；先用一个延迟不结束的模拟流：
      // Playwright route.fulfill 一次性返回会结束流，因此我们让页面先走普通本地测试端点或直接在前端保持 running：
      // 实际上可以用本地临时挂起路由！我们在当前进程起一个微小的 SSE 挂起代理更稳，但用 route.fulfill 配合等待前截图也可以：
      // 最简单优雅：给 backendUrl 加不结束是不改业务代码，我们直接在 script 里起一个 12 行本地 SSE mock server！
      await route.fulfill({ status: 200, contentType: "text/event-stream", body: ssePayload });
    });

    // 取消上述会立即关闭流的 route，改为启动一个真实保持 SSE 开启的本地微服务器（零改业务代码）
    await page.unroute("**/webgrp/ai/chat");
    const http = await import("node:http");
    let liveSseRes = null;
    const sseMockServer = http.createServer((req, res) => {
      if (req.url?.includes("/ai/steer")) {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const parsed = JSON.parse(body || "{}");
          const steer = { steerId: "steer-live-1", content: parsed.content || "", createdAt: Date.now() };
          if (liveSseRes && !liveSseRes.writableEnded) {
            liveSseRes.write(`data: ${JSON.stringify({ type: "steer_queued", runId: "run-live-demo", sessionId: parsed.sessionId, ...steer })}\n\n`);
          }
          res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
          res.end(JSON.stringify({ ok: true, data: { ok: true, runId: "run-live-demo", steer } }));
        });
        return;
      }
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
        "access-control-allow-origin": "*"
      });
      liveSseRes = res;
      const events = [
        { type: "run_start", runId: "run-live-demo", sessionId: "sess-demo", model: "deepseek-reasoner", toolCount: 59 },
        { type: "step_start", runId: "run-live-demo", step: 1, maxSteps: 12 },
        { type: "reasoning_delta", runId: "run-live-demo", step: 1, delta: "先读取在线画布全部图元与连线，发现冗余受端节点 ld-tie；删除图元属于高危操作，发起人工审批确认。" },
        {
          type: "tool_call_start",
          runId: "run-live-demo",
          step: 1,
          callId: "live-c1",
          toolName: "gmp_get_runtime_devices",
          toolTitle: "读取在线画布设备清单",
          riskLevel: "read",
          args: { token: "manual-capture-1" }
        },
        {
          type: "tool_call_result",
          runId: "run-live-demo",
          step: 1,
          callId: "live-c1",
          toolName: "gmp_get_runtime_devices",
          toolTitle: "读取在线画布设备清单",
          riskLevel: "read",
          ok: true,
          durationMs: 42,
          preview: "{\"deviceCount\":13,\"edgeCount\":12,\"activeModel\":\"110kV城东示范变电站\"}"
        },
        {
          type: "tool_call_start",
          runId: "run-live-demo",
          step: 2,
          callId: "live-c2",
          toolName: "gmp_delete_devices",
          toolTitle: "删除画布图元（高危）",
          riskLevel: "destructive",
          args: { nodeIds: ["ld-tie"], token: "manual-capture-1" }
        },
        {
          type: "approval_required",
          runId: "run-live-demo",
          sessionId: "sess-demo",
          step: 2,
          approvalId: "ap-live-001",
          callId: "live-c2",
          toolName: "gmp_delete_devices",
          toolTitle: "删除画布图元（高危）",
          riskLevel: "destructive",
          args: { nodeIds: ["ld-tie"], token: "manual-capture-1" },
          description: "从画布删除指定图元及其相连支路"
        }
      ];
      for (const ev of events) {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      }
      // 保持连接开启，供前端真实演示运行中的排队与插入指令
    });
    await new Promise((r) => sseMockServer.listen(0, "127.0.0.1", r));
    const mockPort = sseMockServer.address().port;

    await page.unroute("**/webgrp/ai/steer");
    await page.route("**/webgrp/ai/chat", async (route) => {
      await route.continue({ url: `http://127.0.0.1:${mockPort}/ai/chat` });
    });
    await page.route("**/webgrp/ai/steer", async (route) => {
      await route.continue({ url: `http://127.0.0.1:${mockPort}/ai/steer` });
    });

    // 切到「日志」视图发送指令，实时触发工具时间线 + 高危审批卡片
    await page.locator("#ai-assistant-dialog [role='tab']").filter({ hasText: "日志" }).click();
    await page.waitForTimeout(200);
    await page.locator("#ai-assistant-input").fill("检查并清理城西受端冗余测试节点 ld-tie");
    await page.locator("#ai-assistant-send-btn").click();
    await page.waitForTimeout(600);

    // 展开第一个已完成的工具卡片看入参与返回预览
    await page.locator(".ai-record-group").last().locator(".ai-tool-row").first().click().catch(() => undefined);
    await page.waitForTimeout(300);

    // 47: MCP 工具调用时间线展开 + 红色「高危操作待确认」审批卡片实景
    await snap("47-ai-tool-timeline-approval.png");

    // 演示运行中「插入当前」指令（Steer）+ 「等候序列」排队两条指令
    await page.locator("#ai-assistant-input").fill("删除前先保留 110kV 电容器，只清理测试受端");
    await page.locator(".ai-steer-btn").click();
    await page.waitForTimeout(350);

    await page.locator("#ai-assistant-input").fill("清理完成后执行一次自动对齐并重绘全部连线");
    await page.locator("#ai-assistant-send-btn").click();
    await page.waitForTimeout(200);

    await page.locator("#ai-assistant-input").fill("最后导出国网 GBK 编码的 E 文件摘要并保存模型");
    await page.locator("#ai-assistant-send-btn").click();
    await page.waitForTimeout(350);

    // 46: 等候序列排队托盘（2 条排队含拖拽/上移下移/插入/撤回/删除）+ 运行中 ↳ 插入指令（Steer）子条实景
    await snap("46-ai-queue-and-steer.png");

    if (liveSseRes && !liveSseRes.writableEnded) liveSseRes.end();
    sseMockServer.close();
    console.log("[ops-capture] 全部 22 张新增高清操作截图与新版 AI 控制台定妆照采集完成！");
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    await Promise.all([frontend.kill(), backend.kill()]);
    rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[ops-capture] 截屏失败:", err);
  process.exit(1);
});
