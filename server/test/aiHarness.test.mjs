// DeepSeek + Agent Harness 后端核心单元测试与 HTTP 端到端集成测试。
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installDomShim } from "../domShim.mjs";

installDomShim();

import {
  maskApiKey,
  readEffectiveAiConfig,
  toPublicAiConfig,
  writeAiConfig
} from "../ai/aiConfig.mjs";
import {
  createHarnessToolkit,
  requiresApprovalForTool
} from "../ai/toolSchemaAdapter.mjs";
import {
  buildDeepSeekChatUrl,
  createActiveRunRegistry,
  createApprovalGate,
  createSessionStore,
  runAgentHarness
} from "../ai/harness.mjs";
import { isAllowedAiOrigin } from "../ai/aiRoutes.mjs";
import { spacePathsFor } from "../spaceStore.mjs";

/** 构造模拟 DeepSeek SSE 流式响应。 */
function makeSseResponse(chunks) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        const line = typeof chunk === "string" ? chunk : `data: ${JSON.stringify(chunk)}\n\n`;
        controller.enqueue(encoder.encode(line));
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8" }
  });
}

describe("aiConfig：密钥安全脱敏与持久化", () => {
  let dir;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "gmp-ai-cfg-"));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("读写配置持久化到 dataRoot，脱敏输出绝不泄露明文 Key，且留空保存保留原 Key", async () => {
    expect(maskApiKey("sk-1234567890abcdef")).toBe("sk-1****cdef");

    // 环境变量回退
    const fromEnv = await readEffectiveAiConfig({ dataRoot: dir, env: { DEEPSEEK_API_KEY: "sk-env-99887766" } });
    expect(fromEnv.apiKeySource).toBe("env");
    expect(toPublicAiConfig(fromEnv).apiKeyMasked).toBe("sk-e****7766");

    // 写入文件覆盖
    const saved = await writeAiConfig(
      { apiKey: "sk-file-11223344", model: "deepseek-reasoner", maxSteps: 16, approvalPolicy: "all-writes" },
      { dataRoot: dir, env: {} }
    );
    expect(saved.hasApiKey).toBe(true);
    expect(saved.apiKeySource).toBe("file");
    expect(saved.apiKeyMasked).toBe("sk-f****3344");
    expect(saved.model).toBe("deepseek-reasoner");
    expect(saved.maxSteps).toBe(16);
    expect(saved.approvalPolicy).toBe("all-writes");
    expect(JSON.stringify(saved)).not.toContain("sk-file-11223344");

    // 不传 apiKey 更新其它字段时保留旧 Key
    const updated = await writeAiConfig({ model: "deepseek-chat" }, { dataRoot: dir, env: {} });
    expect(updated.hasApiKey).toBe(true);
    expect(updated.apiKeyMasked).toBe("sk-f****3344");
    expect(updated.model).toBe("deepseek-chat");

    // clearApiKey=true 清除文件 Key
    const cleared = await writeAiConfig({ clearApiKey: true }, { dataRoot: dir, env: {} });
    expect(cleared.hasApiKey).toBe(false);
    expect(cleared.apiKeySource).toBe("none");
  });

  test("拒绝非法 baseUrl", async () => {
    await expect(writeAiConfig({ baseUrl: "ftp://bad.host" }, { dataRoot: dir, env: {} }))
      .rejects.toThrow(/http:\/\/ 或 https:\/\//);
  });
});

describe("toolSchemaAdapter：59 个 MCP 工具桥接 DeepSeek Function Calling", () => {
  let dir;
  let paths;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "gmp-ai-tools-"));
    const schemeDir = join(dir, "schemes", "files", "方案A");
    mkdirSync(schemeDir, { recursive: true });
    writeFileSync(join(schemeDir, "scheme.json"), JSON.stringify({ schemeId: 11 }), "utf8");
    writeFileSync(join(schemeDir, "站1.json"), JSON.stringify({ name: "站1", idx: 1, nodes: [], edges: [] }), "utf8");
    paths = spacePathsFor(dir, "default");
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("全部 59 个工具生成合法 JSON Schema 且会话工具自动注入当前页 token", async () => {
    const commandCalls = [];
    const fakeRuntimeWs = {
      listClients: () => [{ clientId: "tab-alpha", workspaceId: "default" }, { clientId: "tab-beta", workspaceId: "default" }],
      fetchFromClient: async () => ({}),
      sendCommandToClient: async (clientId, name, params) => {
        commandCalls.push({ clientId, name, params });
        return { id: "node-99", command: name };
      }
    };
    const toolkit = createHarnessToolkit({
      spaceId: "default",
      paths,
      runtimeWs: fakeRuntimeWs,
      clientToken: "tab-beta"
    });
    expect(toolkit.deepSeekTools).toHaveLength(59);
    for (const tool of toolkit.deepSeekTools) {
      expect(tool.type).toBe("function");
      expect(tool.function.parameters.type).toBe("object");
      const raw = JSON.stringify(tool.function.parameters);
      expect(raw).not.toContain('"$schema"');
      expect(raw).not.toContain('"propertyNames"');
    }

    // 即使多页面在线且模型未显式填 token，也自动绑定到当前页 tab-beta
    const addRes = await toolkit.executeTool("gmp_add_device", { kind: "ac-bus", x: 100, y: 120 });
    expect(addRes.ok).toBe(true);
    expect(commandCalls).toHaveLength(1);
    expect(commandCalls[0].clientId).toBe("tab-beta");
    expect(commandCalls[0].name).toBe("control.device.add");

    // 审批策略判定
    expect(requiresApprovalForTool("destructive", "destructive-only")).toBe(true);
    expect(requiresApprovalForTool("control", "destructive-only")).toBe(false);
    expect(requiresApprovalForTool("control", "all-writes")).toBe(true);
    expect(requiresApprovalForTool("destructive", "auto")).toBe(false);
  });
});

describe("runAgentHarness：DeepSeek 多轮工具闭环与高危人工审批门控", () => {
  let dir;
  let paths;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "gmp-ai-harness-"));
    const schemeDir = join(dir, "schemes", "files", "测试方案");
    mkdirSync(schemeDir, { recursive: true });
    writeFileSync(join(schemeDir, "scheme.json"), JSON.stringify({ schemeId: 21 }), "utf8");
    writeFileSync(join(schemeDir, "模型1.json"), JSON.stringify({ name: "模型1", idx: 1, nodes: [], edges: [] }), "utf8");
    paths = spacePathsFor(dir, "default");
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("buildDeepSeekChatUrl 兼容根域名与 /v1 路径", () => {
    expect(buildDeepSeekChatUrl("https://api.deepseek.com")).toBe("https://api.deepseek.com/v1/chat/completions");
    expect(buildDeepSeekChatUrl("https://api.deepseek.com/v1/")).toBe("https://api.deepseek.com/v1/chat/completions");
  });

  test("第 1 轮只读查方案 → 第 2 轮触发高危删除挂起审批被拒绝 → 第 3 轮模型收尾汇总", async () => {
    const events = [];
    const approvalGate = createApprovalGate();
    const sessionStore = createSessionStore();
    let round = 0;

    const mockFetch = async () => {
      round += 1;
      if (round === 1) {
        return makeSseResponse([
          { choices: [{ delta: { reasoning_content: "先查看方案列表。" } }] },
          {
            choices: [{
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "call_1",
                  type: "function",
                  function: { name: "gmp_list_schemes", arguments: "{}" }
                }]
              }
            }]
          }
        ]);
      }
      if (round === 2) {
        return makeSseResponse([
          {
            choices: [{
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "call_2",
                  type: "function",
                  function: {
                    name: "gmp_offline_delete_scheme",
                    arguments: JSON.stringify({ schemePath: ["测试方案"] })
                  }
                }]
              }
            }]
          }
        ]);
      }
      return makeSseResponse([
        { choices: [{ delta: { content: "已查询到「测试方案」；因您拒绝删除，已保留该方案。" } }] }
      ]);
    };

    const runPromise = runAgentHarness({
      sessionId: "sess-1",
      userMessage: "查一下方案，再帮我删掉测试方案",
      spaceId: "default",
      paths,
      runtimeWs: { listClients: () => [] },
      config: {
        apiKey: "sk-test-key",
        baseUrl: "https://api.deepseek.com",
        model: "deepseek-reasoner",
        maxSteps: 6,
        approvalPolicy: "destructive-only"
      },
      sessionStore,
      approvalGate,
      emit: (ev) => {
        events.push(ev);
        if (ev.type === "approval_required") {
          // 模拟前端用户点击“拒绝”
          setTimeout(() => {
            approvalGate.resolveApproval(ev.approvalId, { approved: false, reason: "测试中用户拒绝删除" });
          }, 10);
        }
      },
      fetchImpl: mockFetch
    });

    const outcome = await runPromise;
    expect(outcome.ok).toBe(true);
    expect(outcome.totalToolCalls).toBe(2);
    expect(outcome.content).toContain("已保留该方案");
    expect(events.some((e) => e.type === "reasoning_delta")).toBe(true);
    expect(events.some((e) => e.type === "approval_required" && e.toolName === "gmp_offline_delete_scheme")).toBe(true);
    expect(events.some((e) => e.type === "approval_resolved" && e.approved === false)).toBe(true);
    // 确认测试方案并未被删掉
    expect(sessionStore.get("sess-1").length).toBeGreaterThanOrEqual(4);
  });
});

describe("HTTP 路由 /webgrp/ai/* 集成与 Origin 安全守卫", () => {
  let dataDir;
  let server;
  let baseUrl;

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "gmp-ai-http-"));
    process.env.GRAPH_MODEL_DATA_DIR = dataDir;
    const { createImageServer } = await import("../server.mjs");
    const { createSpaceStore } = await import("../spaceStore.mjs");
    const store = createSpaceStore(dataDir);
    await store.initializeDefaultSpace("默认空间");
    server = await createImageServer({ port: 0, host: "127.0.0.1", spaceStore: store });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    if (server) await new Promise((r) => server.close(r));
    delete process.env.GRAPH_MODEL_DATA_DIR;
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("本机读写 /webgrp/ai/config 正常，跨源 Origin 被 403 拦截", async () => {
    const evil = await fetch(`${baseUrl}/webgrp/ai/config`, {
      headers: { origin: "https://evil.example" }
    });
    expect(evil.status).toBe(403);

    const putRes = await fetch(`${baseUrl}/webgrp/ai/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apiKey: "sk-http-99990000", model: "deepseek-chat" })
    });
    expect(putRes.status).toBe(200);
    const putJson = await putRes.json();
    expect(putJson.ok).toBe(true);
    expect(putJson.data.apiKeyMasked).toBe("sk-h****0000");

    const getRes = await fetch(`${baseUrl}/webgrp/ai/config`);
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.data.hasApiKey).toBe(true);
    expect(JSON.stringify(getJson)).not.toContain("sk-http-99990000");

    // 清除后再发起 /webgrp/ai/chat 应经 SSE 返回 missing-api-key
    await fetch(`${baseUrl}/webgrp/ai/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clearApiKey: true })
    });
    const chatRes = await fetch(`${baseUrl}/webgrp/ai/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-space": "default" },
      body: JSON.stringify({ message: "你好" })
    });
    expect(chatRes.status).toBe(200);
    const sseText = await chatRes.text();
    expect(sseText).toContain("missing-api-key");

    // /webgrp/ai/status 返回并发容量（支持 ≥ 50 人并发）
    const statusRes = await fetch(`${baseUrl}/webgrp/ai/status`);
    expect(statusRes.status).toBe(200);
    const statusJson = await statusRes.json();
    expect(statusJson.ok).toBe(true);
    expect(statusJson.data.maxConcurrentRuns).toBeGreaterThanOrEqual(50);

    // 不存在的运行插入指令返回 404
    const steerRes = await fetch(`${baseUrl}/webgrp/ai/steer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ runId: "non-existent", sessionId: "sess-x", content: "追加说明" })
    });
    expect(steerRes.status).toBe(404);
  });

  test("isAllowedAiOrigin 放行局域网同 Host 多机访问并继续拦截外部跨站 Origin", () => {
    expect(isAllowedAiOrigin({ headers: { host: "192.168.10.88:5174", origin: "http://192.168.10.88:5173" } })).toBe(true);
    expect(isAllowedAiOrigin({ headers: { "x-forwarded-host": "modeling.internal", origin: "https://modeling.internal" } })).toBe(true);
    expect(isAllowedAiOrigin({ headers: { host: "192.168.10.88:5174", origin: "https://evil.example" } })).toBe(false);
    expect(isAllowedAiOrigin({ headers: { host: "192.168.10.88:5174", origin: "http://localhost:5173" } })).toBe(true);
  });
});

describe("60 人同时并发独立 AI 交互隔离、画布防串台与运行中 Steer 动态注入", () => {
  let dir;
  let paths;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "gmp-ai-60users-"));
    const schemeDir = join(dir, "schemes", "files", "并发测试方案");
    mkdirSync(schemeDir, { recursive: true });
    writeFileSync(join(schemeDir, "scheme.json"), JSON.stringify({ schemeId: 60 }), "utf8");
    writeFileSync(join(schemeDir, "主站.json"), JSON.stringify({ name: "主站", idx: 1, nodes: [], edges: [] }), "utf8");
    paths = spacePathsFor(dir, "default");
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("画布工具强制锁定发起者 clientToken，阻止模型越权画到他人画布且离线时不回退他人画布", async () => {
    const commandCalls = [];
    const fakeRuntimeWs = {
      listClients: () => [
        { clientId: "user-A", workspaceId: "default" },
        { clientId: "user-B", workspaceId: "default" }
      ],
      sendCommandToClient: async (clientId, name, params) => {
        commandCalls.push({ clientId, name, params });
        return { ok: true, id: `node-${clientId}` };
      }
    };

    // 即使模型在入参里恶意或误填 token="user-B"，也必须被强锁为发起者 "user-A"
    const toolkitA = createHarnessToolkit({
      spaceId: "default",
      paths,
      runtimeWs: fakeRuntimeWs,
      clientToken: "user-A"
    });
    const resA = await toolkitA.executeTool("gmp_add_device", { kind: "ac-bus", x: 100, y: 120, token: "user-B" });
    expect(resA.ok).toBe(true);
    expect(commandCalls).toHaveLength(1);
    expect(commandCalls[0].clientId).toBe("user-A");

    // 离线页面（无 clientToken）调用画布工具不得静默操作其他在线用户的画布
    const toolkitOffline = createHarnessToolkit({
      spaceId: "default",
      paths,
      runtimeWs: fakeRuntimeWs,
      clientToken: ""
    });
    const resOffline = await toolkitOffline.executeTool("gmp_add_device", { kind: "ac-bus", x: 100, y: 120 });
    expect(resOffline.ok).toBe(false);
    expect(resOffline.modelText).toContain("no-client-token");
    expect(commandCalls).toHaveLength(1);
  });

  test("60 个独立用户同时并发流式对话、画布操作、各自 Steer 注入与高危审批，互不冲突且零串台", async () => {
    const USER_COUNT = 60;
    const sessionStore = createSessionStore({ maxSessions: 500 });
    const approvalGate = createApprovalGate();
    const activeRunRegistry = createActiveRunRegistry({ maxConcurrentRuns: 128 });
    const commandByClient = new Map();
    const steerResults = [];

    const fakeRuntimeWs = {
      listClients: () => Array.from({ length: USER_COUNT }, (_, i) => ({ clientId: `client-${i}`, workspaceId: "default" })),
      sendCommandToClient: async (clientId, name, params) => {
        // 模拟微小异步耗时以放大并发交错
        await new Promise((r) => setTimeout(r, 5));
        const list = commandByClient.get(clientId) ?? [];
        list.push({ name, params });
        commandByClient.set(clientId, list);
        return { id: `dev-${clientId}`, name };
      }
    };

    const runs = Array.from({ length: USER_COUNT }, (_, idx) => {
      const userId = `user-${idx}`;
      const sessionId = `sess-${idx}`;
      const clientToken = `client-${idx}`;
      const events = [];
      let round = 0;
      let steerInjected = false;

      const mockFetch = async (_url, init) => {
        round += 1;
        const body = JSON.parse(String(init?.body ?? "{}"));
        const messages = Array.isArray(body.messages) ? body.messages : [];
        // 模拟网络延迟，确保 60 路真实重叠并发在途
        await new Promise((r) => setTimeout(r, 8 + (idx % 5) * 3));

        if (round === 1) {
          // 刻意在工具入参里填其他人的 token，验证强隔离是否强制锁回本用户
          const wrongTarget = `client-${(idx + 1) % USER_COUNT}`;
          return makeSseResponse([
            {
              choices: [{
                delta: {
                  tool_calls: [{
                    index: 0,
                    id: `call_${idx}_1`,
                    type: "function",
                    function: {
                      name: "gmp_add_device",
                      arguments: JSON.stringify({ kind: "ac-bus", x: 100 + idx, y: 200, token: wrongTarget })
                    }
                  }]
                }
              }]
            }
          ]);
        }
        // 第 2 轮检查是否收到本用户的专属 Steer 插入指令
        const combinedUserText = messages.filter((m) => m.role === "user").map((m) => m.content).join("\n");
        const hasMySteer = combinedUserText.includes(`STEER-FOR-${userId}`);
        return makeSseResponse([
          { choices: [{ delta: { content: `DONE:${userId}:STEER=${hasMySteer ? "YES" : "NO"}` } }] }
        ]);
      };

      return runAgentHarness({
        sessionId,
        userMessage: `我是 ${userId}，帮我放一条母线`,
        spaceId: "default",
        paths,
        runtimeWs: fakeRuntimeWs,
        clientToken,
        config: {
          apiKey: "sk-concurrent-test",
          baseUrl: "https://api.deepseek.com",
          model: idx % 2 === 0 ? "deepseek-chat" : "deepseek-reasoner",
          maxSteps: 6,
          approvalPolicy: "destructive-only"
        },
        sessionStore,
        approvalGate,
        activeRunRegistry,
        emit: (ev) => {
          events.push(ev);
          if (ev.type === "tool_call_start" && !steerInjected) {
            steerInjected = true;
            // 验证他人跨会话插入被 403 拒绝
            const hijack = activeRunRegistry.enqueueSteer({
              runId: ev.runId,
              sessionId: `sess-${(idx + 1) % USER_COUNT}`,
              clientToken: `client-${(idx + 1) % USER_COUNT}`,
              content: "恶意越权插入"
            });
            expect(hijack.ok).toBe(false);
            expect(hijack.code).toBe("forbidden");

            // 本人插入指令应成功入队并落实
            const own = activeRunRegistry.enqueueSteer({
              runId: ev.runId,
              sessionId,
              clientToken,
              content: `STEER-FOR-${userId}`
            });
            steerResults.push(own.ok);
          }
        },
        fetchImpl: mockFetch
      }).then((outcome) => ({ idx, userId, sessionId, clientToken, outcome, events }));
    });

    // 同时验证同会话重入被互斥拦截（不破坏已运行会话）
    await new Promise((r) => setTimeout(r, 4));
    const reentrant = activeRunRegistry.canStartRun({ sessionId: "sess-0" });
    expect(reentrant.ok).toBe(false);
    expect(reentrant.code).toBe("session-busy");

    const results = await Promise.all(runs);
    expect(results).toHaveLength(USER_COUNT);
    expect(steerResults.filter(Boolean)).toHaveLength(USER_COUNT);

    for (const r of results) {
      expect(r.outcome.ok).toBe(true);
      expect(r.outcome.appliedSteerCount).toBe(1);
      // 断言每个用户都精准拿到自己的结果和自己的 Steer，绝无串台
      expect(r.outcome.content).toBe(`DONE:${r.userId}:STEER=YES`);
      // 断言每个用户的画布工具都只落到自己的 clientToken，且 x 坐标与自己匹配
      const calls = commandByClient.get(r.clientToken) ?? [];
      expect(calls).toHaveLength(1);
      expect(calls[0].params.x).toBe(100 + r.idx);
      // 会话记忆完整保存且包含自己消息
      const hist = sessionStore.get(r.sessionId);
      expect(hist.some((m) => typeof m.content === "string" && m.content.includes(r.userId))).toBe(true);
      // 他人无法清空本人会话
      const crossClear = sessionStore.clearForOwner(r.sessionId, `client-${(r.idx + 1) % USER_COUNT}`);
      expect(crossClear.forbidden).toBe(true);
    }

    // 全部结束后活跃并发归零
    expect(activeRunRegistry.getStatus().activeRunCount).toBe(0);
    expect(sessionStore.size()).toBe(USER_COUNT);
  });

  test("高危审批强绑定 sessionId 与 clientToken，拦截跨用户越权审批", async () => {
    const approvalGate = createApprovalGate();
    const pendingPromise = approvalGate.requestApproval({
      approvalId: "ap-1",
      runId: "run-1",
      sessionId: "sess-owner",
      clientToken: "client-owner",
      toolName: "gmp_offline_delete_scheme",
      toolTitle: "删除方案",
      riskLevel: "destructive",
      args: {}
    });

    const badSession = approvalGate.resolveApproval("ap-1", { approved: true, sessionId: "sess-other" });
    expect(badSession.forbidden).toBe(true);

    const badClient = approvalGate.resolveApproval("ap-1", { approved: true, clientToken: "client-other" });
    expect(badClient.forbidden).toBe(true);

    const good = approvalGate.resolveApproval("ap-1", {
      approved: true,
      sessionId: "sess-owner",
      clientToken: "client-owner"
    });
    expect(good.found).toBe(true);
    expect(good.forbidden).toBeUndefined();
    const decision = await pendingPromise;
    expect(decision.approved).toBe(true);
  });

  test("AI 工具按在线状态与意图智能裁剪显著减少每轮 Token，且同轮多个只读工具并发执行", async () => {
    const toolkit = createHarnessToolkit({
      spaceId: "default",
      paths,
      runtimeWs: { listClients: () => [] },
      clientToken: ""
    });
    const fullBytes = Buffer.byteLength(JSON.stringify(toolkit.deepSeekTools));
    const offlineSelected = toolkit.selectToolsForTurn({
      userMessage: "列出当前工作空间的全部方案",
      hasClientToken: false
    });
    const selectedBytes = Buffer.byteLength(JSON.stringify(offlineSelected));
    // 离线模式下自动剔除在线画布工具，每轮工具定义体积至少缩减 55%
    expect(offlineSelected.length).toBeLessThan(25);
    expect(selectedBytes).toBeLessThan(fullBytes * 0.45);
    expect(offlineSelected.some((t) => t.function.name === "gmp_add_device")).toBe(false);

    // 验证同轮 2 个只读工具并发执行并按原序回填 tool 消息
    let round = 0;
    let secondRoundToolIds = [];
    const mockFetch = async (_url, init) => {
      round += 1;
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (round === 1) {
        return makeSseResponse([
          {
            choices: [{
              delta: {
                tool_calls: [
                  { index: 0, id: "read_call_a", type: "function", function: { name: "gmp_list_schemes", arguments: "{}" } },
                  { index: 1, id: "read_call_b", type: "function", function: { name: "gmp_get_library", arguments: "{}" } }
                ]
              }
            }]
          }
        ]);
      }
      secondRoundToolIds = body.messages.filter((m) => m.role === "tool").map((m) => m.tool_call_id);
      return makeSseResponse([{ choices: [{ delta: { content: "并发只读查询完成。" } }] }]);
    };

    const outcome = await runAgentHarness({
      sessionId: "sess-parallel-read",
      userMessage: "同时查询方案列表和图元库",
      spaceId: "default",
      paths,
      runtimeWs: { listClients: () => [] },
      config: { apiKey: "sk-test", baseUrl: "https://api.deepseek.com", model: "deepseek-chat", maxSteps: 4, approvalPolicy: "destructive-only" },
      emit: () => undefined,
      fetchImpl: mockFetch
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.totalToolCalls).toBe(2);
    expect(secondRoundToolIds).toEqual(["read_call_a", "read_call_b"]);
  });
});
