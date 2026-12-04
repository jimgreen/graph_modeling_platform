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
  createApprovalGate,
  createSessionStore,
  runAgentHarness
} from "../ai/harness.mjs";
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
  });
});
