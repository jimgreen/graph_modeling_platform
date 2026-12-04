// /webgrp/ai/* 路由处理器：为内置「DeepSeek + Agent Harness AI 助手弹窗」提供多用户独立并发 HTTP + SSE 服务。
//
// 多人并发与安全边界：
// 1. 放行本机及与请求 Host / X-Forwarded-Host 同主机的多用户局域网/服务器访问，拦截外部跨站 CSRF；
// 2. GET /webgrp/ai/config 永远只返回脱敏后的 API Key 掩码，绝不泄露明文密钥；
// 3. 支持 64 路独立并发执行（远超 10 人并发要求），不同 sessionId 真并行，同 sessionId 互斥防写坏上下文；
// 4. Steer 插入指令与高危审批均强校验 sessionId / clientToken 归属，杜绝多人串台；
// 5. SSE 连接关闭单次超时并每 15 秒发送保活心跳帧，保障多人长思考/等待审批稳定不断线。
import { randomUUID } from "node:crypto";
import { accessControlHeaders } from "../cors.mjs";
import {
  readEffectiveAiConfig,
  toPublicAiConfig,
  writeAiConfig
} from "./aiConfig.mjs";
import {
  createActiveRunRegistry,
  createApprovalGate,
  createSessionStore,
  runAgentHarness,
  testDeepSeekConnection
} from "./harness.mjs";

const MAX_AI_BODY_BYTES = 2 * 1024 * 1024;
const SSE_HEARTBEAT_MS = 15_000;
const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function extractHostname(hostHeader) {
  const raw = String(hostHeader ?? "").split(",")[0]?.trim() ?? "";
  if (!raw) return "";
  try {
    return new URL(`http://${raw}`).hostname.toLowerCase();
  } catch {
    return raw.replace(/:\d+$/u, "").toLowerCase();
  }
}

/**
 * 判断请求来源是否允许访问 AI 助手接口：
 * - 允许无 Origin 头（同源直调 / 服务端测试）
 * - 允许本机回环（localhost / 127.0.0.1 / ::1）
 * - 允许与当前请求 Host / X-Forwarded-Host 主机名一致的多人同站访问（支持局域网/服务器部署多人并发）
 * - 允许环境变量 AI_ALLOWED_ORIGINS（逗号分隔）显式配置的额外来源
 */
export function isAllowedAiOrigin(request, env = process.env) {
  const origin = String(request?.headers?.origin ?? "").trim();
  if (!origin) return true;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  const originHost = parsed.hostname.toLowerCase();
  if (LOCAL_HOSTNAMES.has(originHost)) {
    return true;
  }
  const reqHost = extractHostname(request?.headers?.["x-forwarded-host"] ?? request?.headers?.host);
  if (reqHost && originHost === reqHost) {
    return true;
  }
  const allowListRaw = String(env?.AI_ALLOWED_ORIGINS ?? "").trim();
  if (allowListRaw) {
    const allowed = allowListRaw.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
    if (allowed.includes("*") || allowed.includes(origin.toLowerCase()) || allowed.includes(originHost)) {
      return true;
    }
  }
  return false;
}

function sendAiJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...accessControlHeaders
  });
  response.end(JSON.stringify(payload));
}

function sendAiError(response, status, code, message, extra = {}) {
  sendAiJson(response, status, { ok: false, error: { code, message, ...extra } });
}

function ensureAllowedOrigin(request, response) {
  if (!isAllowedAiOrigin(request)) {
    sendAiError(response, 403, "forbidden", "拒绝跨站访问 AI 助手接口，仅允许本机或同站点页面调用。");
    return false;
  }
  return true;
}

function parsePositiveIntEnv(raw, fallback, min, max) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

/**
 * 创建一组绑定到后端实例的 AI 助手 HTTP 处理器（支持 50+ 人独立并发会话、审批门控与运行中 Steer）。
 */
export function createAiAssistantHandlers({
  getDataRoot,
  readJsonBody,
  getRuntimeWs,
  mcpServices,
  maxConcurrentRuns = parsePositiveIntEnv(process.env.AI_MAX_CONCURRENT_RUNS, 128, 1, 512),
  maxSessions = parsePositiveIntEnv(process.env.AI_MAX_SESSIONS, 500, 50, 5000),
  fetchImpl = fetch
}) {
  const sessionStore = createSessionStore({ maxSessions });
  const approvalGate = createApprovalGate();
  const activeRunRegistry = createActiveRunRegistry({ maxConcurrentRuns });

  async function handleGetAiConfig({ request, response }) {
    if (!ensureAllowedOrigin(request, response)) return;
    const effective = await readEffectiveAiConfig({ dataRoot: getDataRoot() });
    sendAiJson(response, 200, { ok: true, data: toPublicAiConfig(effective) });
  }

  async function handlePutAiConfig({ request, response }) {
    if (!ensureAllowedOrigin(request, response)) return;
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
    if (!ensureAllowedOrigin(request, response)) return;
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

  async function handleAiStatus({ request, response, url }) {
    if (!ensureAllowedOrigin(request, response)) return;
    const sessionId = url?.searchParams?.get("sessionId") ?? "";
    sendAiJson(response, 200, {
      ok: true,
      data: {
        ...activeRunRegistry.getStatus({ sessionId }),
        storedSessionCount: sessionStore.size()
      }
    });
  }

  async function handleAiApproval({ request, response }) {
    if (!ensureAllowedOrigin(request, response)) return;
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
      reason: typeof payload?.reason === "string" ? payload.reason : undefined,
      sessionId: typeof payload?.sessionId === "string" ? payload.sessionId : undefined,
      clientToken: typeof payload?.clientToken === "string" ? payload.clientToken : undefined
    });
    if (!resolved.found) {
      sendAiError(response, 404, "not-found", "审批项不存在或已过期。");
      return;
    }
    if (resolved.forbidden) {
      sendAiError(response, 403, "forbidden", resolved.message || "无权审批其他用户的操作。");
      return;
    }
    sendAiJson(response, 200, { ok: true, data: resolved });
  }

  async function handleAiSteer({ request, response }) {
    if (!ensureAllowedOrigin(request, response)) return;
    let payload;
    try {
      payload = await readJsonBody(request, MAX_AI_BODY_BYTES, "插入指令数据过大。");
    } catch (error) {
      sendAiError(response, 400, "bad-request", error instanceof Error ? error.message : "请求体须为合法 JSON。");
      return;
    }
    const result = activeRunRegistry.enqueueSteer({
      runId: typeof payload?.runId === "string" ? payload.runId : "",
      sessionId: typeof payload?.sessionId === "string" ? payload.sessionId : "",
      clientToken: typeof payload?.clientToken === "string" ? payload.clientToken : "",
      content: typeof payload?.content === "string" ? payload.content : (typeof payload?.message === "string" ? payload.message : "")
    });
    if (!result.ok) {
      const status = result.code === "forbidden" ? 403 : result.code === "not-found" ? 404 : 400;
      sendAiError(response, status, result.code, result.message);
      return;
    }
    sendAiJson(response, 200, { ok: true, data: result });
  }

  async function handleClearAiSession({ request, response }) {
    if (!ensureAllowedOrigin(request, response)) return;
    let payload = {};
    try {
      payload = (await readJsonBody(request, MAX_AI_BODY_BYTES, "请求体过大。")) ?? {};
    } catch {
      payload = {};
    }
    const sessionId = typeof payload?.sessionId === "string" ? payload.sessionId.trim() : "";
    const clientToken = typeof payload?.clientToken === "string" ? payload.clientToken.trim() : "";
    if (!sessionId) {
      sendAiJson(response, 200, { ok: true, data: { cleared: false, sessionId: "" } });
      return;
    }
    const outcome = sessionStore.clearForOwner(sessionId, clientToken);
    if (outcome.forbidden) {
      sendAiError(response, 403, "forbidden", "无权清空其他用户的会话上下文。");
      return;
    }
    sendAiJson(response, 200, { ok: true, data: { cleared: outcome.cleared, sessionId } });
  }

  async function handleAiChat({ request, response, paths, spaceId }) {
    if (!ensureAllowedOrigin(request, response)) return;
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

    const resolvedSessionId = (typeof payload?.sessionId === "string" && payload.sessionId.trim())
      ? payload.sessionId.trim()
      : randomUUID();
    const runId = randomUUID();

    // 在开启 SSE 流前做并发上限与同会话互斥预检，直接返回明确 HTTP 状态码
    const availability = activeRunRegistry.canStartRun({ sessionId: resolvedSessionId });
    if (!availability.ok) {
      const status = availability.code === "session-busy" ? 409 : 429;
      sendAiError(response, status, availability.code, availability.message, {
        ...(availability.activeRunId ? { activeRunId: availability.activeRunId } : {})
      });
      return;
    }

    const effective = await readEffectiveAiConfig({ dataRoot: getDataRoot() });
    const parsedMaxSteps = Number(payload?.maxSteps);
    const parsedTemperature = Number(payload?.temperature);
    // 每位用户可按本次请求独立覆盖模型、审批策略、最大步数与温度，不干扰其他并发用户
    const runConfig = {
      ...effective,
      ...(typeof payload?.model === "string" && payload.model.trim() ? { model: payload.model.trim() } : {}),
      ...(typeof payload?.approvalPolicy === "string" && payload.approvalPolicy.trim()
        ? { approvalPolicy: payload.approvalPolicy.trim() }
        : {}),
      ...(Number.isFinite(parsedMaxSteps) ? { maxSteps: Math.max(1, Math.min(30, Math.round(parsedMaxSteps))) } : {}),
      ...(Number.isFinite(parsedTemperature) ? { temperature: Math.max(0, Math.min(2, parsedTemperature)) } : {})
    };

    // 取消单次长流式请求的超时限制，保障多人长思考与审批等待不断线
    request.setTimeout?.(0);
    response.setTimeout?.(0);
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      ...accessControlHeaders
    });
    response.flushHeaders?.();

    const controller = new AbortController();
    const onClose = () => {
      if (!response.writableEnded) {
        controller.abort();
      }
    };
    request.on("close", onClose);
    response.on("close", onClose);

    const heartbeatTimer = setInterval(() => {
      if (response.writableEnded || response.destroyed) return;
      try {
        response.write(": ping\n\n");
      } catch {
        // 忽略断开时写入异常
      }
    }, SSE_HEARTBEAT_MS);
    heartbeatTimer.unref?.();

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
        runId,
        sessionId: resolvedSessionId,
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
        activeRunRegistry,
        emit,
        signal: controller.signal,
        fetchImpl
      });
    } finally {
      clearInterval(heartbeatTimer);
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
    handleAiStatus,
    handleAiChat,
    handleAiSteer,
    handleAiApproval,
    handleClearAiSession
  };
}
