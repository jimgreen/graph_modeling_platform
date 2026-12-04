// /webgrp/ai/* 路由处理器：为内置「DeepSeek + Agent Harness AI 助手弹窗」提供 HTTP + SSE 服务。
//
// 安全边界：
// 1. 全部接口复用 isAllowedNativeExportOrigin，拒绝非本机网页发起的跨站访问；
// 2. GET /webgrp/ai/config 永远只返回脱敏后的 API Key 掩码，绝不泄露明文密钥；
// 3. POST /webgrp/ai/chat 接受派发层注入的 spaceId / paths / runtimeWs / services，严格遵循多空间隔离。
import { isAllowedNativeExportOrigin } from "../nativeExportSave.mjs";
import { accessControlHeaders } from "../cors.mjs";
import {
  readEffectiveAiConfig,
  toPublicAiConfig,
  writeAiConfig
} from "./aiConfig.mjs";
import {
  createApprovalGate,
  createSessionStore,
  runAgentHarness,
  testDeepSeekConnection
} from "./harness.mjs";

const MAX_AI_BODY_BYTES = 2 * 1024 * 1024;

function sendAiJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...accessControlHeaders
  });
  response.end(JSON.stringify(payload));
}

function sendAiError(response, status, code, message) {
  sendAiJson(response, status, { ok: false, error: { code, message } });
}

function ensureLocalOrigin(request, response) {
  if (!isAllowedNativeExportOrigin(request)) {
    sendAiError(response, 403, "forbidden", "仅允许本机页面访问 AI 助手接口。");
    return false;
  }
  return true;
}

/**
 * 创建一组绑定到后端实例的 AI 助手 HTTP 处理器（共享内存会话与高危审批门控）。
 */
export function createAiAssistantHandlers({
  getDataRoot,
  readJsonBody,
  getRuntimeWs,
  mcpServices,
  fetchImpl = fetch
}) {
  const sessionStore = createSessionStore();
  const approvalGate = createApprovalGate();

  async function handleGetAiConfig({ request, response }) {
    if (!ensureLocalOrigin(request, response)) return;
    const effective = await readEffectiveAiConfig({ dataRoot: getDataRoot() });
    sendAiJson(response, 200, { ok: true, data: toPublicAiConfig(effective) });
  }

  async function handlePutAiConfig({ request, response }) {
    if (!ensureLocalOrigin(request, response)) return;
    let payload;
    try {
      payload = await readJsonBody(request, MAX_AI_BODY_BYTES, "AI 配置数据过大。");
    } catch (error) {
      sendAiError(response, 400, "bad-request", error instanceof Error ? error.message : "请求体须为合法 JSON。");
      return;
    }
    try {
      const publicConfig = await writeAiConfig(payload ?? {}, { dataRoot: getDataRoot() });
      sendAiJson(response, 200, { ok: true, data: publicConfig });
    } catch (error) {
      const status = error?.code === "bad-request" ? 400 : 500;
      sendAiError(response, status, error?.code ?? "internal", error instanceof Error ? error.message : "保存 AI 配置失败。");
    }
  }

  async function handleTestAiConnection({ request, response }) {
    if (!ensureLocalOrigin(request, response)) return;
    let payload = {};
    try {
      payload = (await readJsonBody(request, MAX_AI_BODY_BYTES, "测试请求过大。")) ?? {};
    } catch {
      payload = {};
    }
    const effective = await readEffectiveAiConfig({ dataRoot: getDataRoot() });
    const apiKey = typeof payload.apiKey === "string" && payload.apiKey.trim()
      ? payload.apiKey.trim()
      : effective.apiKey;
    const baseUrl = typeof payload.baseUrl === "string" && payload.baseUrl.trim()
      ? payload.baseUrl.trim()
      : effective.baseUrl;
    const model = typeof payload.model === "string" && payload.model.trim()
      ? payload.model.trim()
      : effective.model;
    const result = await testDeepSeekConnection({ apiKey, baseUrl, model, fetchImpl });
    sendAiJson(response, 200, { ok: true, data: result });
  }

  async function handleAiApproval({ request, response }) {
    if (!ensureLocalOrigin(request, response)) return;
    let payload;
    try {
      payload = await readJsonBody(request, MAX_AI_BODY_BYTES, "审批请求过大。");
    } catch (error) {
      sendAiError(response, 400, "bad-request", error instanceof Error ? error.message : "请求体须为合法 JSON。");
      return;
    }
    const approvalId = typeof payload?.approvalId === "string" ? payload.approvalId.trim() : "";
    if (!approvalId) {
      sendAiError(response, 400, "bad-request", "approvalId 必填。");
      return;
    }
    const resolved = approvalGate.resolveApproval(approvalId, {
      approved: Boolean(payload?.approved),
      reason: typeof payload?.reason === "string" ? payload.reason : undefined
    });
    if (!resolved.found) {
      sendAiError(response, 404, "not-found", "审批项不存在或已过期。");
      return;
    }
    sendAiJson(response, 200, { ok: true, data: resolved });
  }

  async function handleClearAiSession({ request, response }) {
    if (!ensureLocalOrigin(request, response)) return;
    let payload = {};
    try {
      payload = (await readJsonBody(request, MAX_AI_BODY_BYTES, "请求体过大。")) ?? {};
    } catch {
      payload = {};
    }
    const sessionId = typeof payload?.sessionId === "string" ? payload.sessionId.trim() : "";
    const cleared = sessionId ? sessionStore.clear(sessionId) : false;
    sendAiJson(response, 200, { ok: true, data: { cleared, sessionId } });
  }

  async function handleAiChat({ request, response, paths, spaceId }) {
    if (!ensureLocalOrigin(request, response)) return;
    let payload;
    try {
      payload = await readJsonBody(request, MAX_AI_BODY_BYTES, "对话请求过大。");
    } catch (error) {
      sendAiError(response, 400, "bad-request", error instanceof Error ? error.message : "请求体须为合法 JSON。");
      return;
    }
    const message = typeof payload?.message === "string" ? payload.message.trim() : "";
    if (!message) {
      sendAiError(response, 400, "bad-request", "message 不能为空。");
      return;
    }

    const effective = await readEffectiveAiConfig({ dataRoot: getDataRoot() });
    const runConfig = {
      ...effective,
      ...(typeof payload?.model === "string" && payload.model.trim() ? { model: payload.model.trim() } : {}),
      ...(typeof payload?.approvalPolicy === "string" && payload.approvalPolicy.trim()
        ? { approvalPolicy: payload.approvalPolicy.trim() }
        : {})
    };

    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      ...accessControlHeaders
    });

    const controller = new AbortController();
    const onClose = () => {
      if (!response.writableEnded) {
        controller.abort();
      }
    };
    request.on("close", onClose);
    response.on("close", onClose);

    const emit = (event) => {
      if (response.writableEnded || response.destroyed) return;
      try {
        response.write(`data: ${JSON.stringify(event)}\n\n`);
      } catch {
        // 忽略客户端已断开时的写入异常
      }
    };

    try {
      await runAgentHarness({
        sessionId: typeof payload?.sessionId === "string" ? payload.sessionId.trim() : "",
        userMessage: message,
        spaceId,
        paths,
        runtimeWs: getRuntimeWs?.(),
        services: mcpServices,
        clientToken: typeof payload?.clientToken === "string" ? payload.clientToken.trim() : "",
        activeModelSummary: typeof payload?.activeModelSummary === "string" ? payload.activeModelSummary.trim() : "",
        config: runConfig,
        sessionStore,
        approvalGate,
        emit,
        signal: controller.signal,
        fetchImpl
      });
    } finally {
      request.off("close", onClose);
      response.off("close", onClose);
      if (!response.writableEnded) {
        response.end();
      }
    }
  }

  return {
    handleGetAiConfig,
    handlePutAiConfig,
    handleTestAiConnection,
    handleAiChat,
    handleAiApproval,
    handleClearAiSession
  };
}
