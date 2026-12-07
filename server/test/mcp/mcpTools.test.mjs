// server/mcp/tools.mjs + server/mcp/mcpServer.mjs 的单测。
//
// 这里断言的是**工具层与 MCP 装配层**的契约：
//   · 31 个工具齐备、命名统一 gmp_ 前缀、各有描述与 annotations；
//   · 声明了 outputSchema 的工具**每次都回 structuredContent**（SDK 服务端与客户端都强制）；
//   · v1 的错误码被翻成可执行建议，且以 isError 回报（而不是抛异常）；
//   · 写操作缺前端在线会话时，错误码是 no-online-client 且文案给出下一步。
//
// 走**官方 Client + InMemoryTransport**：直接测「注册 → tools/list → tools/call」这条真实链路，
// 顺带覆盖 SDK 的输入校验与输出校验（客户端侧也会校验 structuredContent）。
//
// ⚠ 本文件必须是纯 JavaScript —— 写成 TS 语法会 RollupError，表现为「no tests」，
//   绝不能当成通过（见 根 AGENTS.md「分域规则 · server」 的测试约定）。
import { expect, test, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installDomShim } from "../../domShim.mjs";

installDomShim();

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createMcpServer } from "../../mcp/mcpServer.mjs";
import { createMcpToolRegistry } from "../../mcp/tools.mjs";
import { spacePathsFor } from "../../spaceStore.mjs";
import { NoOnlineClientError } from "../../runtimeRegistry.mjs";
import { configureRuntimeLogger } from "../../runtimeLog.mjs";

const EXPECTED_TOOL_COUNT = 63;
const EXPECTED_RESOURCE_COUNT = 8;

let dataDir;
let paths;
let client;
let server;

/**
 * 假 runtimeWs：若干在线会话（回固定数据）+ 一个能拒绝的 sendCommandToClient。
 *
 * 空间必须焊在 workspaceId 上 —— v1 的 runtimeRegistry 靠它筛空间，
 * 这里模拟「本空间的在线前端」。
 *
 * @param {object} [options]
 * @param {boolean} [options.online] false 时任何 fetch/command 都抛 NoOnlineClientError
 * @param {string[]} [options.clientIds] 在线的页面 token（= WS clientId），默认一个
 */
function createFakeRuntimeWs({ online = true, clientIds = ["client-1"] } = {}) {
  const clients = online
    ? clientIds.map((clientId, index) => ({
        clientId,
        workspaceId: "zhangsan",
        role: "editor",
        registeredAt: 1700000000000,
        lastActiveAt: 1700000001000 + index
      }))
    : [];
  return {
    fetchFromClient: async (clientId, resource, params) => {
      if (!online) {
        throw new NoOnlineClientError();
      }
      if (resource === "runtime.model") {
        return { name: "模型1", modelType: "微网", nodeCount: 2 };
      }
      if (resource === "runtime.devices") {
        return [{ id: "n1", kind: "ACLoad" }];
      }
      if (resource === "runtime.selection") {
        return [];
      }
      if (resource === "runtime.snapshot") {
        return { model: {}, tree: {}, graph: {} };
      }
      if (resource === "runtime.tab") {
        return { tab: "model" };
      }
      // 页面 DOM：按 format 分派，与前端 serializeDom 同语义
      if (resource === "runtime.dom") {
        return params?.format === "html"
          ? { format: "html", title: "t", url: "u", html: "<html></html>", nodeCount: 1, totalChars: 13, truncated: false }
          : { format: "outline", title: "t", url: "u", root: { tag: "html", children: [{ tag: "body" }] }, nodeCount: 2, truncated: false };
      }
      return {};
    },
    sendCommandToClient: async (clientId, name, params) => {
      if (!online) {
        throw new NoOnlineClientError();
      }
      // 把 params 摊进回执：切空间/切模型用例要能断言「下发的是哪个 spaceId / modelId」
      return { ...(params ?? {}), id: "dev-1", command: name, clientId };
    },
    listClients: () => clients
  };
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "mcp-tools-"));
  // 预置一个方案 + 一个模型：读类工具要真的读到东西，才算测到「桥 → v1」的通路
  const schemeDir = join(dataDir, "workspaces", "zhangsan", "schemes", "files", "方案A");
  mkdirSync(schemeDir, { recursive: true });
  const defaultSchemeDir = join(dataDir, "workspaces", "zhangsan", "schemes", "files", "默认方案");
  mkdirSync(defaultSchemeDir, { recursive: true });
  writeFileSync(join(schemeDir, "scheme.json"), JSON.stringify({ schemeId: 41 }), "utf-8");
  writeFileSync(join(defaultSchemeDir, "scheme.json"), JSON.stringify({ schemeId: 42 }), "utf-8");
  writeFileSync(
    join(schemeDir, "模型1.json"),
    JSON.stringify({ name: "模型1", idx: 1, nodes: [], edges: [] }),
    "utf-8"
  );
  writeFileSync(
    join(dataDir, "workspaces", "zhangsan", "schemes", "files", "默认方案", "模型1.json"),
    JSON.stringify({ name: "模型1", idx: 1, nodes: [], edges: [] }),
    "utf-8"
  );
  paths = spacePathsFor(dataDir, "zhangsan");

  server = createMcpServer({
    spaceId: "zhangsan",
    paths,
    runtimeWs: createFakeRuntimeWs()
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
});

afterAll(async () => {
  if (client) await client.close();
  if (server) await server.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test("gmp 工具清单齐备：31 个工具，命名唯一，各有标题、描述与 annotations", async () => {
  const { tools } = await client.listTools();
  expect(tools).toHaveLength(EXPECTED_TOOL_COUNT);
  const names = tools.map((tool) => tool.name);
  expect(new Set(names).size).toBe(names.length);
  for (const name of names) {
    expect(name.startsWith("gmp_")).toBe(true);
  }
  for (const tool of tools) {
    expect(typeof tool.description).toBe("string");
    expect(tool.description.length).toBeGreaterThan(0);
    expect(tool.annotations).toBeTruthy();
    expect(typeof tool.annotations.readOnlyHint).toBe("boolean");
  }
});

test("读工具的 outputSchema 是 { ok, data?, error? } 形状", async () => {
  const { tools } = await client.listTools();
  const listSchemes = tools.find((tool) => tool.name === "gmp_list_schemes");
  expect(listSchemes.outputSchema).toBeTruthy();
  expect(listSchemes.outputSchema.type).toBe("object");
  expect(listSchemes.outputSchema.required).toEqual(["ok"]);
  expect(Object.keys(listSchemes.outputSchema.properties).sort()).toEqual(["data", "error", "ok"]);
  // 二进制工具不声明 outputSchema（字节不是 JSON，声明了就必须每次回 structuredContent）
  const archive = tools.find((tool) => tool.name === "gmp_export_scheme_archive");
  expect(archive.outputSchema).toBeFalsy();
});

test("gmp_list_schemes 读当前空间的方案并回 structuredContent.ok=true", async () => {
  const result = await client.callTool({ name: "gmp_list_schemes", arguments: {} });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  expect(result.structuredContent.ok).toBe(true);
  expect(result.structuredContent.data).toBeTruthy();
  expect(result.content[0].type).toBe("text");
});

test("gmp_list_scheme_models 按方案路径列出模型（数组入参 → v1 的 schemePath）", async () => {
  const result = await client.callTool({
    name: "gmp_list_scheme_models",
    arguments: { schemePath: ["方案A"] }
  });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  expect(result.structuredContent.ok).toBe(true);
  const models = result.structuredContent.data.models;
  expect(Array.isArray(models)).toBe(true);
  expect(models.some((model) => model.name === "模型1")).toBe(true);
});

test("方案模型工具可用 schemeId 定位，并拒绝冲突的路径与编号", async () => {
  const byNumber = await client.callTool({
    name: "gmp_list_scheme_models",
    arguments: { schemeId: 41 }
  });
  expect(byNumber.isError, JSON.stringify(byNumber.structuredContent)).toBeFalsy();
  expect(byNumber.structuredContent.data.schemeId).toBe(41);
  expect(byNumber.structuredContent.data.models.map((model) => model.name)).toEqual(["模型1"]);

  const conflict = await client.callTool({
    name: "gmp_list_scheme_models",
    arguments: { schemePath: ["默认方案"], schemeId: 41 }
  });
  expect(conflict.isError).toBe(true);
  expect(conflict.structuredContent.error.code).toBe("bad-request");
});

test("模型 JSON 与方案归档工具可用 schemeId 定位", async () => {
  const model = await client.callTool({
    name: "gmp_get_model_json",
    arguments: { schemeId: 41, name: "模型1" }
  });
  expect(model.isError, JSON.stringify(model.structuredContent)).toBeFalsy();
  expect(model.structuredContent.data.project.name).toBe("模型1");

  const exported = await client.callTool({
    name: "gmp_export_model",
    arguments: { schemeId: 41, name: "模型1", format: "svg" }
  });
  expect(exported.isError, JSON.stringify(exported.structuredContent)).toBeFalsy();
  expect(exported.structuredContent.data.text).toContain("<svg");

  const archive = await client.callTool({
    name: "gmp_export_scheme_archive",
    arguments: { schemeId: 41 }
  });
  expect(archive.isError, JSON.stringify(archive.structuredContent)).toBeFalsy();
  expect(archive.content.some((item) => item.type === "resource")).toBe(true);

  const receiver = createHttpServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("received");
    });
  });
  await new Promise((resolve) => receiver.listen(0, "127.0.0.1", resolve));
  try {
    const address = receiver.address();
    const sent = await client.callTool({
      name: "gmp_send_model",
      arguments: {
        schemeId: 41,
        name: "模型1",
        url: `http://127.0.0.1:${address.port}/receive`,
        files: [{ kind: "json" }]
      }
    });
    expect(sent.isError, JSON.stringify(sent.structuredContent)).toBeFalsy();
    expect(sent.structuredContent.data.files.map((file) => file.kind)).toEqual(["json"]);
  } finally {
    await new Promise((resolve) => receiver.close(resolve));
  }
});

test("保存模型拓扑检查与切换工具可用 schemeId 定位", async () => {
  const topology = await client.callTool({
    name: "gmp_check_topology",
    arguments: { target: "saved", schemeId: 41, name: "模型1" }
  });
  expect(topology.isError, JSON.stringify(topology.structuredContent)).toBeFalsy();

  const switched = await client.callTool({
    name: "gmp_switch_model",
    arguments: { schemeId: 41, name: "模型1" }
  });
  expect(switched.isError, JSON.stringify(switched.structuredContent)).toBeFalsy();
  expect(switched.structuredContent.data.schemeId).toBe(41);
});

test("方案不存在时回 bad-request 语义的错误信封，且带「下一步」建议", async () => {
  const result = await client.callTool({
    name: "gmp_list_scheme_models",
    arguments: { schemePath: ["不存在的方案"] }
  });
  expect(result.isError).toBe(true);
  expect(result.structuredContent.ok).toBe(false);
  expect(result.structuredContent.error.code).toBe("not-found");
  expect(result.content[0].text).toContain("建议：");
});

test("入参不合法被 SDK 拦下（不进入 handler）", async () => {
  const result = await client.callTool({
    name: "gmp_select_devices",
    arguments: { ids: "不是数组" }
  });
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain("Invalid arguments");
});

test("gmp_export_model 在 format 不接受该参数时报错（不静默丢弃）", async () => {
  const result = await client.callTool({
    name: "gmp_export_model",
    arguments: { schemePath: ["方案A"], name: "模型1", format: "svg", templateName: "国网E格式" }
  });
  expect(result.isError).toBe(true);
  expect(result.structuredContent.error.code).toBe("bad-request");
  expect(result.structuredContent.error.message).toContain("templateName");
});

test("运行时态读工具能拿到前端会话的数据", async () => {
  const result = await client.callTool({ name: "gmp_get_runtime_model", arguments: {} });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  expect(result.structuredContent.ok).toBe(true);
  expect(result.structuredContent.data.name).toBe("模型1");
});

test("gmp_list_runtime_clients 列出在线页面（token / workspaceId / ISO 时间）", async () => {
  const result = await client.callTool({ name: "gmp_list_runtime_clients", arguments: {} });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  const clients = result.structuredContent.data.clients;
  expect(clients).toHaveLength(1);
  // 出参也叫 token（与入参同词汇），v1 的 clientId 不外泄到 MCP 面
  expect(clients[0].token).toBe("client-1");
  expect(clients[0].clientId).toBeUndefined();
  expect(clients[0].workspaceId).toBe("zhangsan");
  expect(clients[0].role).toBe("editor");
  expect(typeof clients[0].registeredAt).toBe("string");
  // 文本块与结构化数据必须同源（改名后重算，否则两处不一致）
  expect(result.content[0].text).toContain("\"token\"");
  expect(result.content[0].text).not.toContain("\"clientId\"");
});

test("写操作下发到前端并回执", async () => {
  const result = await client.callTool({
    name: "gmp_add_device",
    arguments: { kind: "ACLoad", x: 10, y: 20 }
  });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  expect(result.structuredContent.ok).toBe(true);
  expect(result.structuredContent.data.command).toBe("control.device.add");
});

test("gmp_check_topology 检查已保存模型并返回修正预览", async () => {
  const { tools } = await client.listTools();
  const check = tools.find((tool) => tool.name === "gmp_check_topology");
  expect(check.annotations.readOnlyHint).toBe(false);
  expect(check.annotations.destructiveHint).toBe(false);
  const result = await client.callTool({
    name: "gmp_check_topology",
    arguments: { target: "saved", schemePath: ["默认方案"], name: "模型1" }
  });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  expect(result.structuredContent.ok).toBe(true);
  expect(result.structuredContent.data).toMatchObject({ target: "saved", modified: false, saved: false });
  expect(result.structuredContent.data.errors).toBeInstanceOf(Array);
  expect(result.structuredContent.data.corrections).toBeInstanceOf(Array);
});

test("gmp_repair_topology 标为 destructive 并写入修复后的已保存模型", async () => {
  const { tools } = await client.listTools();
  const repair = tools.find((tool) => tool.name === "gmp_repair_topology");
  expect(repair.annotations.readOnlyHint).toBe(false);
  expect(repair.annotations.destructiveHint).toBe(true);
  const result = await client.callTool({
    name: "gmp_repair_topology",
    arguments: { target: "saved", schemePath: ["默认方案"], name: "模型1" }
  });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  expect(result.structuredContent.ok).toBe(true);
  expect(result.structuredContent.data.target).toBe("saved");
  expect(typeof result.structuredContent.data.saved).toBe("boolean");
});

test("拓扑 current 多页面未传 token 时拒绝，不猜目标页", async () => {
  const multi = createMcpServer({
    spaceId: "zhangsan",
    paths,
    runtimeWs: createFakeRuntimeWs({ clientIds: ["client-1", "client-2"] })
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const multiClient = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([multiClient.connect(clientTransport), multi.connect(serverTransport)]);
  try {
    const result = await multiClient.callTool({
      name: "gmp_check_topology",
      arguments: { target: "current" }
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error.code).toBe("token-required");
    expect(result.structuredContent.error.message).toContain("client-1");
    expect(result.structuredContent.error.message).toContain("client-2");
  } finally {
    await multiClient.close();
    await multi.close();
  }
});

test("拓扑 current 工具把 token 解析并传给 WS 目标页", async () => {
  const result = await client.callTool({
    name: "gmp_check_topology",
    arguments: { target: "current", token: "client-1" }
  });
  expect(result.isError).toBeFalsy();
  expect(result.structuredContent.ok).toBe(true);
  expect(result.structuredContent.data.target).toBe("current");
  expect(result.structuredContent.data.command).toBeUndefined();
  expect(result.structuredContent.data).not.toHaveProperty("nodes");
  expect(result.structuredContent.data).not.toHaveProperty("topology");
});

test("拓扑工具在 MCP schema 层拒绝互斥目标混传", async () => {
  const currentWithSavedTarget = await client.callTool({
    name: "gmp_check_topology",
    arguments: { target: "current", schemePath: ["方案A"], name: "模型1" }
  });
  expect(currentWithSavedTarget.isError).toBe(true);

  const savedWithPageToken = await client.callTool({
    name: "gmp_repair_topology",
    arguments: { target: "saved", schemePath: ["方案A"], name: "模型1", token: "client-1" }
  });
  expect(savedWithPageToken.isError).toBe(true);
});

test("gmp_check_topology saved 目标要求非空 schemePath", async () => {
  const result = await client.callTool({
    name: "gmp_check_topology",
    arguments: { target: "saved", schemePath: [], name: "模型1" }
  });
  expect(result.isError).toBe(true);
  expect(result.structuredContent.error.code).toBe("bad-request");
  expect(result.content[0].text).toContain("schemePath");
});

test("gmp_repair_topology 拒绝缺少目标的请求", async () => {
  const result = await client.callTool({ name: "gmp_repair_topology", arguments: {} });
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain("Invalid arguments");
});

test("gmp_delete_devices 的 MCP annotation 明确 destructive", async () => {
  const { tools } = await client.listTools();
  const del = tools.find((tool) => tool.name === "gmp_delete_devices");
  expect(del.annotations.readOnlyHint).toBe(false);
  expect(del.annotations.destructiveHint).toBe(true);
  const add = tools.find((tool) => tool.name === "gmp_add_device");
  expect(add.annotations.destructiveHint).toBe(false);
});

test("没有前端在线会话时，写操作回 no-online-client 且给出可执行建议", async () => {
  const offline = createMcpServer({
    spaceId: "zhangsan",
    paths,
    runtimeWs: createFakeRuntimeWs({ online: false })
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const offlineClient = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([offlineClient.connect(clientTransport), offline.connect(serverTransport)]);
  try {
    const result = await offlineClient.callTool({
      name: "gmp_add_device",
      arguments: { kind: "ACLoad" }
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error.code).toBe("no-online-client");
    expect(result.content[0].text).toContain("无在线客户端");
    expect(result.content[0].text).toContain("建议：");

    // 读页面 DOM 同样需要前端在线：不能因为没有会话就回一个空结构冒充「页面是空的」
    const dom = await offlineClient.callTool({ name: "gmp_get_page_dom", arguments: {} });
    expect(dom.isError).toBe(true);
    expect(dom.structuredContent.error.code).toBe("no-online-client");
  } finally {
    await offlineClient.close();
    await offline.close();
  }
});

test("缺空间上下文时工具直接拒（不静默退回默认空间）", async () => {
  const noSpace = createMcpServer({ spaceId: "", paths: null, runtimeWs: createFakeRuntimeWs() });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const noSpaceClient = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([noSpaceClient.connect(clientTransport), noSpace.connect(serverTransport)]);
  try {
    const result = await noSpaceClient.callTool({ name: "gmp_list_schemes", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error.message).toContain("缺少空间上下文");
  } finally {
    await noSpaceClient.close();
    await noSpace.close();
  }
});

test("gmp_get_page_dom 默认回 outline 元素树，format=html 回整页标记", async () => {
  const outline = await client.callTool({ name: "gmp_get_page_dom", arguments: {} });
  expect(outline.isError).toBeFalsy();
  expect(outline.structuredContent.ok).toBe(true);
  expect(outline.structuredContent.data.format).toBe("outline");
  expect(outline.structuredContent.data.root.tag).toBe("html");

  const html = await client.callTool({
    name: "gmp_get_page_dom",
    arguments: { format: "html", maxChars: 20000 }
  });
  expect(html.isError).toBeFalsy();
  expect(html.structuredContent.data.format).toBe("html");
  expect(typeof html.structuredContent.data.html).toBe("string");
});

test("gmp_switch_space 把 spaceId 经 control.space.switch 下发", async () => {
  const result = await client.callTool({
    name: "gmp_switch_space",
    arguments: { spaceId: "zhangsan" }
  });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  expect(result.structuredContent.ok).toBe(true);
  expect(result.structuredContent.data.command).toBe("control.space.switch");
  // 回执里能看到目标空间：调用方据此确认「排的是哪个空间」
  expect(result.structuredContent.data.spaceId).toBe("zhangsan");
});

test("gmp_switch_model 按 modelId 经 control.model.switch 下发", async () => {
  const result = await client.callTool({
    name: "gmp_switch_model",
    arguments: { modelId: 1 }
  });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  expect(result.structuredContent.data.command).toBe("control.model.switch");
  expect(result.structuredContent.data.modelId).toBe(1);
});

test("gmp_switch_model 不给任何定位参数时回 bad-request（不猜模型）", async () => {
  const result = await client.callTool({ name: "gmp_switch_model", arguments: {} });
  expect(result.isError).toBe(true);
  expect(result.structuredContent.error.code).toBe("bad-request");
  expect(result.structuredContent.error.message).toContain("modelId");
});

test("gmp_switch_model 的 modelId 必须是正整数（0 与负数被拒）", async () => {
  const result = await client.callTool({
    name: "gmp_switch_model",
    arguments: { modelId: 0 }
  });
  // 0 被 zod 的 positive() 拦在 SDK 层，不会进入 handler
  expect(result.isError).toBe(true);
});

// ───────────────── 多页面 token 语义 ─────────────────

/** 起一个带指定在线页面的 server/client 对，用完即关。 */
async function withClient(onlineIds, run) {
  const server = createMcpServer({
    spaceId: "zhangsan",
    paths,
    runtimeWs: createFakeRuntimeWs({ clientIds: onlineIds })
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const scoped = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([scoped.connect(clientTransport), server.connect(serverTransport)]);
  try {
    return await run(scoped);
  } finally {
    await scoped.close();
    await server.close();
  }
}

test("会话类工具的入参是 token，不再是 clientId（对外契约改名）", async () => {
  const { tools } = await client.listTools();
  const sessionTools = tools.filter((tool) => tool.inputSchema?.properties?.token);
  expect(sessionTools.length).toBeGreaterThan(0);
  for (const tool of sessionTools) {
    expect(tool.inputSchema.properties.clientId, tool.name).toBeUndefined();
    expect(tool.inputSchema.properties.token).toBeTruthy();
  }
  // 方案/图元库这类不针对某个页面的工具不该多出 token
  const schemes = tools.find((tool) => tool.name === "gmp_list_schemes");
  expect(schemes.inputSchema.properties?.token).toBeUndefined();
});

test("本空间只有一个在线页面：不传 token 也能用（自动选那一个）", async () => {
  const result = await client.callTool({ name: "gmp_get_runtime_model", arguments: {} });
  expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
  expect(result.structuredContent.ok).toBe(true);
  expect(result.structuredContent.data.name).toBe("模型1");
});

test("本空间多个在线页面 + 不传 token → token-required，并列出可选 token", async () => {
  await withClient(["page-aaa", "page-bbb"], async (multi) => {
    const result = await multi.callTool({ name: "gmp_get_runtime_model", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error.code).toBe("token-required");
    expect(result.content[0].text).toContain("page-aaa");
    expect(result.content[0].text).toContain("page-bbb");
    expect(result.content[0].text).toContain("建议：");
  });
});

test("本空间多个在线页面 + 传对 token → 打到指定页面", async () => {
  await withClient(["page-aaa", "page-bbb"], async (multi) => {
    const result = await multi.callTool({
      name: "gmp_get_runtime_model",
      arguments: { token: "page-bbb" }
    });
    expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
    expect(result.structuredContent.ok).toBe(true);
  });
});

test("传了不存在的 token → not-found（不退回最近活跃）", async () => {
  await withClient(["page-aaa", "page-bbb"], async (multi) => {
    const result = await multi.callTool({
      name: "gmp_get_runtime_model",
      arguments: { token: "page-nope" }
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error.code).toBe("not-found");
    expect(result.content[0].text).toContain("page-aaa");
  });
});

test("写操作同样按 token 选目标：多页面不传 token 被拒，传了才下发", async () => {
  await withClient(["page-aaa", "page-bbb"], async (multi) => {
    const rejected = await multi.callTool({
      name: "gmp_add_device",
      arguments: { kind: "ACLoad" }
    });
    expect(rejected.isError).toBe(true);
    expect(rejected.structuredContent.error.code).toBe("token-required");

    const accepted = await multi.callTool({
      name: "gmp_add_device",
      arguments: { kind: "ACLoad", token: "page-aaa" }
    });
    expect(accepted.isError).toBeFalsy();
    expect(accepted.structuredContent.data.command).toBe("control.device.add");
    expect(accepted.structuredContent.data.clientId).toBe("page-aaa");
  });
});

test("工具注册表本身返回 63 个定义，均带安全分级标签且每个都有 handler", () => {
  const registry = createMcpToolRegistry({
    spaceId: "zhangsan",
    paths,
    runtimeWs: createFakeRuntimeWs()
  });
  expect(registry).toHaveLength(EXPECTED_TOOL_COUNT);
  const tagPattern = /^\[(只读|写操作|控机\/在线画布|高危\/破坏性|高危\/控机)\]/u;
  for (const tool of registry) {
    expect(typeof tool.handler).toBe("function");
    expect(tool.title).toMatch(tagPattern);
    expect(tool.description).toMatch(tagPattern);
  }
});

test("MCP Resources 支持 resources/list 与 resources/read（8 个标准只读资源）", async () => {
  const { resources } = await client.listResources();
  expect(resources).toHaveLength(EXPECTED_RESOURCE_COUNT);
  const uris = resources.map((r) => r.uri);
  expect(uris).toEqual(expect.arrayContaining([
    "gmp://spaces",
    "gmp://schemes",
    "gmp://library",
    "gmp://global-lines",
    "gmp://config/color",
    "gmp://config/measurement",
    "gmp://config/interface",
    "gmp://runtime/clients"
  ]));
  const schemesRes = await client.readResource({ uri: "gmp://schemes" });
  expect(schemesRes.contents[0].mimeType).toBe("application/json");
  expect(schemesRes.contents[0].text).toContain("方案A");

  const clientsRes = await client.readResource({ uri: "gmp://runtime/clients" });
  expect(clientsRes.contents[0].text).toContain("client-1");
});

test("后端存量扩展工具：批量导出、离线 CRUD、全局线路、配置读写、图元 Symbol SVG 与联调接收", async () => {
  // 批量导出
  const batch = await client.callTool({
    name: "gmp_batch_export_models",
    arguments: { scope: "scheme", schemeId: 41, formats: ["json", "svg"] }
  });
  expect(batch.isError, JSON.stringify(batch.structuredContent)).toBeFalsy();
  expect(batch.structuredContent.data.modelCount).toBe(1);

  // 空间派生导出 ZIP
  const artifacts = await client.callTool({
    name: "gmp_space_export_artifacts",
    arguments: { eMode: "per-model" }
  });
  expect(artifacts.isError, JSON.stringify(artifacts.structuredContent)).toBeFalsy();
  expect(artifacts.content.some((item) => item.type === "resource")).toBe(true);

  // 离线方案与模型 CRUD（无需前端在线）
  const upsertedScheme = await client.callTool({
    name: "gmp_offline_upsert_scheme",
    arguments: { schemePath: ["离线方案"] }
  });
  expect(upsertedScheme.isError, JSON.stringify(upsertedScheme.structuredContent)).toBeFalsy();
  expect(upsertedScheme.structuredContent.data.schemeId).toBeGreaterThan(0);

  const savedModel = await client.callTool({
    name: "gmp_offline_save_model",
    arguments: {
      schemePath: ["离线方案"],
      name: "离线模型1",
      project: { name: "离线模型1", modelType: "厂站", nodes: [], edges: [] }
    }
  });
  expect(savedModel.isError, JSON.stringify(savedModel.structuredContent)).toBeFalsy();
  expect(savedModel.structuredContent.data.name).toBe("离线模型1");

  const deletedModel = await client.callTool({
    name: "gmp_offline_delete_model",
    arguments: { schemePath: ["离线方案"], name: "离线模型1" }
  });
  expect(deletedModel.isError, JSON.stringify(deletedModel.structuredContent)).toBeFalsy();
  expect(deletedModel.structuredContent.data.deleted).toBe(true);

  const deletedScheme = await client.callTool({
    name: "gmp_offline_delete_scheme",
    arguments: { schemePath: ["离线方案"] }
  });
  expect(deletedScheme.isError, JSON.stringify(deletedScheme.structuredContent)).toBeFalsy();

  // 全局线路与配置读写
  const globalLines = await client.callTool({ name: "gmp_global_line_list", arguments: {} });
  expect(globalLines.isError).toBeFalsy();
  expect(Array.isArray(globalLines.structuredContent.data.records)).toBe(true);

  const colorGet = await client.callTool({ name: "gmp_config_get_color", arguments: {} });
  expect(colorGet.isError).toBeFalsy();
  const colorUpdate = await client.callTool({
    name: "gmp_config_update_color",
    arguments: { config: colorGet.structuredContent.data }
  });
  expect(colorUpdate.isError).toBeFalsy();

  const measGet = await client.callTool({ name: "gmp_config_get_measurement", arguments: {} });
  expect(measGet.isError).toBeFalsy();

  // 图元 Symbol SVG 导出
  const sym = await client.callTool({
    name: "gmp_symbol_export_svg",
    arguments: { kinds: ["ac-bus"] }
  });
  expect(sym.isError, JSON.stringify(sym.structuredContent)).toBeFalsy();
  expect(sym.structuredContent.data.svg).toContain("<svg");

  // 联调接收记录查看与清空
  const recvGet = await client.callTool({ name: "gmp_receive_get_records", arguments: {} });
  expect(recvGet.isError).toBeFalsy();
  const recvClear = await client.callTool({ name: "gmp_receive_clear_records", arguments: {} });
  expect(recvClear.isError).toBeFalsy();
});

test("前端画布新增控机工具（连线/删线/解组/撤销/重做/整理）均走 WS control 指令通道", async () => {
  const connect = await client.callTool({
    name: "gmp_canvas_connect_devices",
    arguments: { sourceId: "n1", targetId: "n2", sourceTerminalId: "t1", targetTerminalId: "t1" }
  });
  expect(connect.isError, JSON.stringify(connect.structuredContent)).toBeFalsy();
  expect(connect.structuredContent.data.command).toBe("control.edge.connect");

  const disconnect = await client.callTool({
    name: "gmp_canvas_disconnect_edges",
    arguments: { ids: ["e1"] }
  });
  expect(disconnect.isError).toBeFalsy();
  expect(disconnect.structuredContent.data.command).toBe("control.edge.disconnect");

  const ungroup = await client.callTool({ name: "gmp_canvas_ungroup_devices", arguments: {} });
  expect(ungroup.isError).toBeFalsy();
  expect(ungroup.structuredContent.data.command).toBe("control.devices.ungroup");

  const undo = await client.callTool({ name: "gmp_canvas_undo", arguments: {} });
  expect(undo.isError).toBeFalsy();
  expect(undo.structuredContent.data.command).toBe("control.history.undo");

  const redo = await client.callTool({ name: "gmp_canvas_redo", arguments: {} });
  expect(redo.isError).toBeFalsy();
  expect(redo.structuredContent.data.command).toBe("control.history.redo");

  const arrange = await client.callTool({
    name: "gmp_canvas_arrange",
    arguments: { action: "redrawRoutes", scope: "all" }
  });
  expect(arrange.isError).toBeFalsy();
  expect(arrange.structuredContent.data.command).toBe("control.canvas.arrange");
});

test("按天运行日志文件 4 个 MCP 工具：列表/查询/保留策略读取/设置并清理过期日志", async () => {
  const logDir = join(dataDir, "runtime-log-mcp-test");
  const rlog = configureRuntimeLogger(logDir, { module: "graph", envPrefix: "GRAPH" });
  rlog.log("INFO", "server", "boot", "图模服务启动完成");
  rlog.log("WARNING", "ws", "slow_client", "前端心跳延迟偏高");
  rlog.log("ERROR", "topology", "repair_failed", "拓扑自动修复异常");

  const pad = (n) => String(n).padStart(2, "0");
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const todayCompact = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const todayFile = `graph-runtime-${todayCompact}.log`;

  const oldDate = new Date(Date.now() - 45 * 86400 * 1000);
  const oldCompact = `${oldDate.getFullYear()}${pad(oldDate.getMonth() + 1)}${pad(oldDate.getDate())}`;
  const oldFile = join(logDir, `graph-runtime-${oldCompact}.log`);
  writeFileSync(oldFile, "2025-01-01 00:00:00.000 [ERROR] [topology] [old] expired\n", "utf-8");

  // 1. 列出日志文件（含 date 与 filename 过滤）
  const listed = await client.callTool({
    name: "gmp_runtime_log_list_files",
    arguments: { date: todayIso, filename: "runtime" }
  });
  expect(listed.isError, JSON.stringify(listed.structuredContent)).toBeFalsy();
  expect(listed.structuredContent.data.files).toHaveLength(1);
  expect(listed.structuredContent.data.files[0].name).toBe(todayFile);

  // 2. 查询日志内容（按 date / filename / level / keyword / limit 过滤）
  const queried = await client.callTool({
    name: "gmp_runtime_log_query_content",
    arguments: {
      date: todayIso,
      filename: todayFile,
      level: "ERROR",
      keyword: "拓扑",
      limit: 10
    }
  });
  expect(queried.isError, JSON.stringify(queried.structuredContent)).toBeFalsy();
  expect(queried.structuredContent.data.matched_lines).toBe(1);
  expect(queried.structuredContent.data.items[0].level).toBe("ERROR");
  expect(queried.structuredContent.data.items[0].message).toContain("拓扑自动修复异常");

  // 3. 获取保留策略
  const retention = await client.callTool({
    name: "gmp_runtime_log_get_retention",
    arguments: {}
  });
  expect(retention.isError).toBeFalsy();
  expect(retention.structuredContent.data.retention_days).toBe(90);

  // 4. 超界保留天数被 SDK schema 拦下
  const badRetention = await client.callTool({
    name: "gmp_runtime_log_set_retention",
    arguments: { retention_days: 0 }
  });
  expect(badRetention.isError).toBe(true);

  // 5. 设置保留天数为 30 天并立即清理 45 天前的过期日志
  const updated = await client.callTool({
    name: "gmp_runtime_log_set_retention",
    arguments: { retention_days: 30 }
  });
  expect(updated.isError, JSON.stringify(updated.structuredContent)).toBeFalsy();
  expect(updated.structuredContent.data.retention_days).toBe(30);
  expect(updated.structuredContent.data.removed_files).toBe(1);
});
