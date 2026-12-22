// 多层嵌套容器的**存储边界**归一（后端侧）：normalizeProjectForStorage 是「落盘 / 读盘都先过它」
// 的唯一位置。这里钉住三件事：
//   ① 合法的多层 containerId 链（容器/端点容器作成员）原样保留 —— 保存/加载/方案 ZIP 都靠它；
//   ② 悬空 containerId、父不是容器、自指、环 一律清掉（否则渲染层与三条导出链会按脏父链解引用）；
//   ③ 幂等：归一再归一不再变化（读取路径每次都会跑）。
// 同一口径的前端实现见 src/nestedContainerNormalize.test.ts（两侧必须一致）。
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { apiPath } from "../config.mjs";
import { encodeSchemePath } from "../schemePath.mjs";
import { normalizeProjectForStorage } from "../projectStorageNormalization.mjs";

const node = (id, kind, containerId) => ({
  id,
  kind,
  name: id,
  nodeNumber: "",
  acTopologyNode: 0,
  dcTopologyNode: 0,
  position: { x: 0, y: 0 },
  size: { width: 40, height: 30 },
  rotation: 0,
  scale: 1,
  params: {},
  terminals: [],
  ...(containerId === undefined ? {} : { containerId })
});

const project = (nodes, edges = []) => ({
  version: 1,
  name: "嵌套模型",
  idx: 1,
  layers: [{ id: "default", name: "默认图层", visible: true }],
  activeLayerId: "default",
  nodes,
  edges
});

const run = (nodes) => normalizeProjectForStorage(project(nodes));

describe("normalizeProjectForStorage：多层容器嵌套", () => {
  test("三层嵌套（容器 + 端点容器作成员）原样保留", () => {
    const out = run([
      node("outer", "ac-vpp-box"),
      node("mid", "ac-switch-box", "outer"),
      node("inner", "ac-endpoint-container", "mid"),
      node("d", "ac-load", "inner"),
    ]);
    expect(out.nodes.map((n) => [n.id, n.containerId])).toEqual([
      ["outer", undefined],
      ["mid", "outer"],
      ["inner", "mid"],
      ["d", "inner"],
    ]);
  });

  test("悬空 / 指向普通设备 / 自指 / 非字符串 一律清掉归属，其余字段不动", () => {
    const out = run([
      node("dev", "ac-load"),
      node("ghost", "ac-load", "not-there"),
      node("child-of-device", "ac-load", "dev"),
      node("self", "ac-vpp-box", "self"),
      node("bad-type", "ac-load", 42),
      node("box", "ac-vpp-box"),
      node("ok", "ac-load", "box"),
    ]);
    const byId = new Map(out.nodes.map((n) => [n.id, n]));
    expect(byId.get("ghost").containerId).toBeUndefined();
    expect(byId.get("child-of-device").containerId).toBeUndefined();
    expect(byId.get("self").containerId).toBeUndefined();
    expect(byId.get("bad-type").containerId).toBeUndefined();
    expect(byId.get("ok").containerId).toBe("box");
    expect(byId.get("ok").kind).toBe("ac-load");
  });

  test("环 a→b→a 按 nodes 顺序断掉一环，结果稳定", () => {
    const out = run([node("a", "ac-vpp-box", "b"), node("b", "ac-switch-box", "a")]);
    expect(out.nodes[0].containerId).toBeUndefined();
    expect(out.nodes[1].containerId).toBe("a");
  });

  test("幂等：落盘 JSON 往返 + 再归一不改变嵌套结构", () => {
    const first = run([
      node("outer", "ac-vpp-box"),
      node("mid", "ac-switch-box", "outer"),
      node("inner", "ac-endpoint-container", "mid"),
      node("d", "ac-load", "inner"),
    ]);
    const roundTripped = normalizeProjectForStorage(JSON.parse(JSON.stringify(first)));
    expect(roundTripped.nodes.map((n) => n.containerId)).toEqual(first.nodes.map((n) => n.containerId));
  });

  // 跨族嵌套(E 容器表按能流分四张,parent 是裸 idx)按「悬空父」清掉
  test("跨族容器嵌套清掉归属：交流盒里的直流盒 / 反向；同族与设备保留", () => {
    const out = run([
      node("acBox", "ac-vpp-box"),
      node("dcBox", "dc-vpp-box", "acBox"),
      node("acChild", "ac-endpoint-container", "acBox"),
      node("dcInner", "dc-vpp-box", "acChild"),
      node("dev", "dc-load", "acBox"),
    ]);
    const byId = new Map(out.nodes.map((n) => [n.id, n]));
    expect(byId.get("dcBox").containerId).toBeUndefined();
    expect(byId.get("acChild").containerId).toBe("acBox");
    expect(byId.get("dcInner").containerId).toBeUndefined();
    expect(byId.get("dev").containerId).toBe("acBox");
  });

  // kind 数字曾让参数名归一在 kind?.startsWith 上抛 TypeError → 保存 500
  test("数字 kind 归一为字符串（不再抛错），其余字段照常归一", () => {
    const out = run([node("box", "ac-vpp-box"), { ...node("d", "ac-load"), kind: 123 }]);
    expect(out.nodes.map((n) => n.kind)).toEqual(["ac-vpp-box", "123"]);
  });
});

// ─── 真实存盘往返:保存 → 读回 → 方案 ZIP ───────────────────────────────────
// 归一化单测只证明「函数对」；这里走真实 HTTP 链路，证明嵌套链在
// 保存 → 读回 → 方案 ZIP（逐模型实时渲染 E/SVG）三个环节都不被压平。
const SCHEME_NAME = "嵌套容器方案";
const NESTED_NODES = () => [
  { ...node("outer", "ac-vpp-box"), params: { idx: "1" } },
  { ...node("mid", "ac-switch-box", "outer"), params: { idx: "2" } },
  { ...node("inner", "ac-endpoint-container", "mid"), params: { idx: "3" } },
  { ...node("d", "ac-load", "inner"), params: { idx: "4" } },
];

describe("嵌套结构经保存 / 读回 / 方案 ZIP 往返不丢", () => {
  let server;
  let baseUrl;
  let dataDir;

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "container-nesting-"));
    process.env.GRAPH_MODEL_DATA_DIR = dataDir;
    const { createImageServer, defaultPaths } = await import("../server.mjs");
    mkdirSync(join(defaultPaths.schemeFiles, SCHEME_NAME), { recursive: true });
    server = await createImageServer({ port: 0, host: "127.0.0.1" });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    const initialized = await fetch(`${baseUrl}${apiPath("/spaces/initialize")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "默认空间" }),
    });
    if (!initialized.ok) throw new Error(`default space initialization failed: ${initialized.status}`);
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("PUT 保存 → GET 读回：三层 containerId 链逐节点一致", async () => {
    const saved = await fetch(`${baseUrl}${apiPath("/schemes/project")}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        schemePath: [SCHEME_NAME],
        name: "嵌套模型",
        project: project(NESTED_NODES()),
      }),
    });
    expect(saved.status).toBe(200);

    const read = await fetch(
      `${baseUrl}${apiPath(`/schemes/project?schemePath=${encodeSchemePath([SCHEME_NAME])}&name=${encodeURIComponent("嵌套模型")}`)}`
    );
    expect(read.status).toBe(200);
    const payload = await read.json();
    // 读接口回的是整条记录（{ ok, project: { name, project: ProjectFile } }），模型本体在下一层
    const projectFile = payload.project?.project ?? payload.project;
    expect(projectFile.nodes.map((n) => [n.id, n.containerId])).toEqual([
      ["outer", undefined],
      ["mid", "outer"],
      ["inner", "mid"],
      ["d", "inner"],
    ]);
  });

  test("方案 ZIP 能导出（逐模型实时渲染，含嵌套容器的模型不得 5xx）", async () => {
    const zip = await fetch(
      `${baseUrl}${apiPath(`/schemes/export?schemePath=${encodeSchemePath([SCHEME_NAME])}`)}`
    );
    expect(zip.status).toBe(200);
    const buffer = Buffer.from(await zip.arrayBuffer());
    expect(buffer.byteLength).toBeGreaterThan(0);

    // 往返一致性:ZIP 里的模型 JSON 必须保住整条 containerId 链,派生 .e 必须保住 parent 列
    const entries = new AdmZip(buffer).getEntries();
    const jsonEntry = entries.find((entry) => entry.entryName.endsWith(".json"));
    expect(jsonEntry, "ZIP 里应有模型 JSON").toBeTruthy();
    const zipped = JSON.parse(jsonEntry.getData().toString("utf8"));
    const zippedNodes = zipped.project?.nodes ?? zipped.nodes;
    expect(zippedNodes.map((n) => [n.id, n.containerId])).toEqual([
      ["outer", undefined],
      ["mid", "outer"],
      ["inner", "mid"],
      ["d", "inner"],
    ]);

    const eEntry = entries.find((entry) => entry.entryName.endsWith(".e"));
    expect(eEntry, "ZIP 里应有派生 .e").toBeTruthy();
    // .e 默认 GBK,但字段名与 idx 都是 ASCII,按 latin1 读出即可断言
    const eText = eEntry.getData().toString("latin1");
    expect(eText).toContain("parent");
    // 容器行按嵌套层级输出:外/中/内三行,parent 依次为 0 / 1 / 2(容器表 idx 从 1 起)。
    // 只取 ACContainer 段里的行 —— ACContainerDev 的成员行也带同样的 kind 字符串,必须排除(member: 标记)
    const eLines = eText.split(/\r?\n/u);
    const sectionStart = eLines.findIndex((line) => line.trim() === "<ACContainer>");
    const sectionEnd = eLines.findIndex((line) => line.trim() === "</ACContainer>");
    expect(sectionStart).toBeGreaterThanOrEqual(0);
    expect(sectionEnd).toBeGreaterThan(sectionStart);
    const sectionLines = eLines.slice(sectionStart, sectionEnd);
    // 按列名定位 parent —— E 接口定义会把 parent 排到 dev_type 之前,写死「最后一列」会错位
    const headerLine = sectionLines.find((line) => line.startsWith("@"));
    expect(headerLine, "ACContainer 段应有列名行").toBeTruthy();
    const parentColumnIndex = headerLine.trim().split(/\s+/u).indexOf("parent");
    expect(parentColumnIndex, "ACContainer 列里应有 parent").toBeGreaterThan(0);
    const containerRows = sectionLines.filter((line) => line.startsWith("#") && !line.includes("member:"));
    expect(containerRows).toHaveLength(3);
    expect(containerRows.map((line) => line.trim().split(/\s+/u)[parentColumnIndex])).toEqual(["0", "1", "2"]);
  });
});
