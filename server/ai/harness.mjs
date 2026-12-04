// DeepSeek + Agent Harness 核心执行引擎。
//
// 职责：
// 1. 构造含实时平台上下文（工作空间、当前打开模型、在线页面 token、常用内置图元 kind 表）的系统提示词；
// 2. 以原生 fetch + SSE 流式对接 DeepSeek Chat Completions API（兼容 deepseek-chat 与 deepseek-reasoner）；
// 3. 驱动多轮 ReAct 工具调用循环（Plan → Tool Call → Approval Gate → Observation → Self-Heal → Answer）；
// 4. 对命中审批策略的高危/写操作挂起等待人工确认（ApprovalGate），保障画布与磁盘数据安全；
// 5. 维护带滑窗裁剪的内存会话记忆（SessionStore），支持多轮连续协作与清空重置。
import { randomUUID } from "node:crypto";
import { createHarnessToolkit, requiresApprovalForTool } from "./toolSchemaAdapter.mjs";

const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_HISTORY_MESSAGES = 24;
const MAX_SESSIONS = 40;

const COMMON_DEVICE_KINDS_GUIDE = [
  "常用内置图元 kind 速查（调用 gmp_add_device 时必须使用以下准确 kind，更多类型可调 gmp_get_library 查询）：",
  "- 交流主设备：ac-bus（交流母线）、ac-bus-vertical（竖向交流母线）、ac-transformer（双绕组主变）、ac-transformer-vertical（竖向主变）、ac-three-winding-transformer（三绕组主变）、ac-breaker（交流断路器）、ac-breaker-vertical（竖向断路器）、ac-switch（交流开关/隔离开关）、ac-load（交流负荷）、ac-source（交流电源）、ac-wind-source（风电）、ac-pv-source（光伏）、ac-storage（交流储能）、ac-line（交流线路）、ac-routable-line（自适应交流线路）、ac-capacitor（并联电容器）、ac-endpoint-container（交流虚拟电厂容器）",
  "- 直流设备：dc-bus（直流母线）、dc-breaker（直流断路器）、dc-switch（直流开关）、dc-load（直流负荷）、dc-source（直流电源）、dc-pv-source（直流光伏）、dc-storage（直流储能）、dc-routable-line（直流自适应线路）、acdc-converter（ACDC变流器）、dcac-converter（DCAC变流器）、dcdc-converter（DCDC变流器）",
  "- 氢能/热能设备：hydrogen-bus（氢母线）、ac-electrolyzer（交流电制氢）、hydrogen-tank（储氢罐）、ac-fuel-cell（燃料电池）、hydrogen-load（氢荷）、heat-bus（热母线）、heat-boiler（供热锅炉）、ac-heater（电制热）、thermal-storage-tank（储热罐）、single-port-heat-load（热荷）",
  "- 静态标注：static-text（文字）、static-rect（方框）、static-button（跳转按钮）"
].join("\n");

/** 构造包含当前实时上下文的 System Prompt。 */
export function buildHarnessSystemPrompt({ spaceId, clientToken, activeModelSummary, approvalPolicy }) {
  const lines = [
    "你是「电力能源系统图上建模平台」的内置工程 AI 助手，基于 DeepSeek 与 Agent Harness 运行，可直接调用平台工具完成查询、建模、连线、拓扑排错、配置修改与多格式导出。",
    "",
    "当前运行上下文：",
    `- 当前工作空间（spaceId）：${spaceId || "default"}`,
    `- 当前前端画布连接状态：${clientToken ? `在线（已自动绑定页面 token=${clientToken}，调用画布工具时无需手动填写 token）` : "未检测到在线页面（仅可调用后端离线/查询类工具）"}`,
    ...(activeModelSummary ? [`- 当前打开模型摘要：${activeModelSummary}`] : []),
    `- 当前安全审批策略：${approvalPolicy}（命中高危操作时系统会自动请求用户确认，你只需正常发起工具调用即可）`,
    "",
    COMMON_DEVICE_KINDS_GUIDE,
    "",
    "工程执行原则（务必遵守）：",
    "1. **先查后改，事实驱动**：不确定当前画布有哪些图元/端子/参数时，先调 gmp_get_runtime_devices / gmp_get_runtime_model / gmp_list_schemes 获取真实 ID，严禁编造节点 ID 或属性。",
    "2. **端到端画图规范**：摆图时合理拉开坐标间距（例如母线放 y=160，断路器放 y=280，主变放 y=420，横向间距 >= 160px），用 gmp_canvas_connect_devices 连线（单端子与母线可省略端子 ID），连线后可按需调用 gmp_canvas_arrange（redrawRoutes/autoAlign）与 gmp_check_topology 校验。",
    "3. **落盘提醒**：在线画布写操作默认只改内存；当用户明确要求保存或完成建图闭环时调用 gmp_save_model（scope=currentModel），或告知用户可按 Ctrl+S 保存。",
    "4. **错误自愈**：若某个工具报错（如缺少端子 ID、未知 kind、未选中图元），阅读返回的错误信息与建议，自动修正参数后重试，不要直接放弃。",
    "5. **表达精炼专业**：使用简体中文，结论先行，必要时用紧凑 Markdown 表格或要点总结操作结果（新增了哪些设备 ID、连了哪些线、拓扑报错是否清零）。"
  ];
  return lines.join("\n");
}

/** 人工审批门控：挂起高危工具等待前端批准或拒绝。 */
export function createApprovalGate({ timeoutMs = APPROVAL_TIMEOUT_MS } = {}) {
  const pending = new Map();

  function requestApproval({ approvalId = randomUUID(), toolName, toolTitle, riskLevel, args, signal }) {
    return new Promise((resolve) => {
      const cleanup = () => {
        const record = pending.get(approvalId);
        if (!record) return;
        clearTimeout(record.timer);
        if (signal && record.onAbort) {
          signal.removeEventListener("abort", record.onAbort);
        }
        pending.delete(approvalId);
      };

      const finish = (decision) => {
        cleanup();
        resolve(decision);
      };

      const timer = setTimeout(() => {
        finish({ approved: false, reason: "等待用户确认超时，已自动取消该高危操作。" });
      }, timeoutMs);

      const onAbort = () => {
        finish({ approved: false, reason: "本次对话已由用户中止。" });
      };
      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          resolve({ approved: false, reason: "本次对话已中止。" });
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }

      pending.set(approvalId, {
        approvalId,
        toolName,
        toolTitle,
        riskLevel,
        args,
        finish,
        timer,
        onAbort
      });
    });
  }

  function resolveApproval(approvalId, { approved, reason } = {}) {
    const record = pending.get(String(approvalId ?? ""));
    if (!record) {
      return { found: false };
    }
    record.finish({
      approved: Boolean(approved),
      reason: typeof reason === "string" && reason.trim()
        ? reason.trim()
        : approved
          ? "用户已批准执行。"
          : "用户拒绝执行该操作。"
    });
    return { found: true, approvalId: record.approvalId, toolName: record.toolName };
  }

  function listPending() {
    return [...pending.values()].map(({ approvalId, toolName, toolTitle, riskLevel, args }) => ({
      approvalId,
      toolName,
      toolTitle,
      riskLevel,
      args
    }));
  }

  return { requestApproval, resolveApproval, listPending };
}

/** 会话历史内存存储（滑窗裁剪，保证不破坏 assistant(tool_calls) → tool 消息配对）。 */
export function createSessionStore() {
  const sessions = new Map();

  function get(sessionId) {
    return sessions.get(sessionId) ?? [];
  }

  function trimMessages(messages) {
    if (messages.length <= MAX_HISTORY_MESSAGES) {
      return messages;
    }
    let start = messages.length - MAX_HISTORY_MESSAGES;
    // 滑窗起点不能落在 role==="tool" 上，必须向前/向后对齐到 user 消息边界
    while (start < messages.length && messages[start]?.role !== "user") {
      start += 1;
    }
    return start < messages.length ? messages.slice(start) : messages.slice(-2);
  }

  function set(sessionId, messages) {
    const trimmed = trimMessages(messages);
    sessions.delete(sessionId);
    sessions.set(sessionId, trimmed);
    while (sessions.size > MAX_SESSIONS) {
      const oldestKey = sessions.keys().next().value;
      sessions.delete(oldestKey);
    }
    return trimmed;
  }

  function clear(sessionId) {
    return sessions.delete(sessionId);
  }

  return { get, set, clear };
}

/** 构造 DeepSeek Chat Completions URL（自动兼容用户填 https://api.deepseek.com 或 .../v1）。 */
export function buildDeepSeekChatUrl(baseUrl) {
  const clean = String(baseUrl ?? "https://api.deepseek.com").trim().replace(/\/+$/u, "");
  if (clean.endsWith("/chat/completions")) {
    return clean;
  }
  if (clean.endsWith("/v1")) {
    return `${clean}/chat/completions`;
  }
  return `${clean}/v1/chat/completions`;
}

/**
 * 解析 DeepSeek Chat Completions SSE 响应流，实时回调增量内容与思考链，并拼装完整 assistant 消息（含 tool_calls）。
 */
export async function streamDeepSeekCompletion({
  apiKey,
  baseUrl,
  model,
  messages,
  tools,
  temperature = 0.2,
  signal,
  fetchImpl = fetch,
  onReasoningDelta,
  onContentDelta
}) {
  const endpoint = buildDeepSeekChatUrl(baseUrl);
  const isReasoner = String(model ?? "").toLowerCase().includes("reasoner");
  const requestBody = {
    model,
    messages,
    stream: true,
    ...(Array.isArray(tools) && tools.length > 0 ? { tools, tool_choice: "auto" } : {}),
    // DeepSeek-R1（deepseek-reasoner）忽略或限制 temperature 参数，仅普通对话模型传入
    ...(!isReasoner && Number.isFinite(temperature) ? { temperature } : {})
  };

  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
      accept: "text/event-stream, application/json"
    },
    body: JSON.stringify(requestBody),
    signal
  });

  if (!response.ok) {
    const rawErr = await response.text().catch(() => "");
    let detail = rawErr.slice(0, 400);
    try {
      const parsedErr = JSON.parse(rawErr);
      detail = parsedErr?.error?.message || parsedErr?.message || detail;
    } catch {
      // 保留原始文本
    }
    const err = new Error(`DeepSeek 接口返回 HTTP ${response.status}：${detail || "请求失败"}`);
    err.statusCode = response.status;
    throw err;
  }

  const contentType = String(response.headers.get("content-type") ?? "").toLowerCase();
  // 兼容非流式 JSON 响应（便于某些中转网关或单元测试）
  if (contentType.includes("application/json")) {
    const json = await response.json();
    const choice = json?.choices?.[0];
    const msg = choice?.message ?? {};
    const reasoning = typeof msg.reasoning_content === "string" ? msg.reasoning_content : "";
    const content = typeof msg.content === "string" ? msg.content : "";
    if (reasoning) onReasoningDelta?.(reasoning);
    if (content) onContentDelta?.(content);
    return {
      content,
      reasoningContent: reasoning,
      toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
      finishReason: choice?.finish_reason ?? "stop",
      usage: json?.usage ?? null
    };
  }

  let content = "";
  let reasoningContent = "";
  let finishReason = null;
  let usage = null;
  const toolCallsByIndex = new Map();

  const reader = response.body?.getReader?.();
  if (!reader) {
    throw new Error("DeepSeek 响应流不可读。");
  }
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const processDataPayload = (payloadText) => {
    const trimmed = payloadText.trim();
    if (!trimmed || trimmed === "[DONE]") {
      return;
    }
    let chunk;
    try {
      chunk = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (chunk?.usage) {
      usage = chunk.usage;
    }
    const choice = chunk?.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) {
      finishReason = choice.finish_reason;
    }
    const delta = choice.delta ?? {};
    if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0) {
      reasoningContent += delta.reasoning_content;
      onReasoningDelta?.(delta.reasoning_content);
    }
    if (typeof delta.content === "string" && delta.content.length > 0) {
      content += delta.content;
      onContentDelta?.(delta.content);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const index = Number.isInteger(tc?.index) ? tc.index : 0;
        const current = toolCallsByIndex.get(index) ?? {
          id: "",
          type: "function",
          function: { name: "", arguments: "" }
        };
        if (typeof tc?.id === "string" && tc.id) {
          current.id = tc.id;
        }
        if (typeof tc?.type === "string" && tc.type) {
          current.type = tc.type;
        }
        if (typeof tc?.function?.name === "string" && tc.function.name) {
          current.function.name += tc.function.name;
        }
        if (typeof tc?.function?.arguments === "string" && tc.function.arguments) {
          current.function.arguments += tc.function.arguments;
        }
        toolCallsByIndex.set(index, current);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).replace(/\r$/u, "");
      buffer = buffer.slice(newlineIndex + 1);
      if (line.startsWith("data:")) {
        processDataPayload(line.slice(5));
      }
    }
  }
  if (buffer.trim().startsWith("data:")) {
    processDataPayload(buffer.trim().slice(5));
  }

  const toolCalls = [...toolCallsByIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => ({
      ...item,
      id: item.id || `call_${randomUUID().slice(0, 8)}`
    }));

  return {
    content,
    reasoningContent,
    toolCalls,
    finishReason: finishReason ?? (toolCalls.length > 0 ? "tool_calls" : "stop"),
    usage
  };
}

/** 连通性测试：发起一次极简 1-token 校验请求。 */
export async function testDeepSeekConnection({ apiKey, baseUrl, model, fetchImpl = fetch }) {
  if (!apiKey) {
    return { ok: false, message: "尚未配置 DeepSeek API Key。" };
  }
  const endpoint = buildDeepSeekChatUrl(baseUrl);
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "hi" }],
        max_tokens: 4,
        stream: false
      }),
      signal: controller.signal
    });
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      let detail = text.slice(0, 240);
      try {
        const parsed = JSON.parse(text);
        detail = parsed?.error?.message || parsed?.message || detail;
      } catch {
        // 忽略解析失败
      }
      return { ok: false, status: response.status, latencyMs, message: `连接失败（HTTP ${response.status}）：${detail}` };
    }
    const data = await response.json().catch(() => ({}));
    return {
      ok: true,
      status: response.status,
      latencyMs,
      model: data?.model ?? model,
      message: `连接成功（${data?.model ?? model}，${latencyMs} ms）。`
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      message: `网络请求失败：${error instanceof Error ? error.message : String(error)}`
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 执行一次完整的 DeepSeek Agent Harness 多轮任务。
 */
export async function runAgentHarness({
  sessionId,
  userMessage,
  spaceId,
  paths,
  runtimeWs,
  services,
  clientToken,
  activeModelSummary,
  config,
  sessionStore,
  approvalGate,
  emit,
  signal,
  fetchImpl = fetch
}) {
  const runId = randomUUID();
  const resolvedSessionId = sessionId || randomUUID();
  const model = config.model;
  const maxSteps = config.maxSteps ?? 12;
  const approvalPolicy = config.approvalPolicy ?? "destructive-only";

  if (!config.apiKey) {
    emit({
      type: "run_error",
      runId,
      code: "missing-api-key",
      message: "尚未配置 DeepSeek API Key。请点击右上角齿轮图标填入 API Key（或在后端环境变量设置 DEEPSEEK_API_KEY）。"
    });
    return { ok: false, runId, sessionId: resolvedSessionId };
  }

  const toolkit = createHarnessToolkit({
    spaceId,
    paths,
    runtimeWs,
    services,
    clientToken
  });

  const systemPrompt = buildHarnessSystemPrompt({
    spaceId,
    clientToken,
    activeModelSummary,
    approvalPolicy
  });

  const priorHistory = sessionStore ? sessionStore.get(resolvedSessionId) : [];
  const workingHistory = [...priorHistory, { role: "user", content: userMessage }];

  emit({
    type: "run_start",
    runId,
    sessionId: resolvedSessionId,
    model,
    spaceId,
    toolCount: toolkit.deepSeekTools.length,
    approvalPolicy
  });

  let finalContent = "";
  let totalToolCalls = 0;

  try {
    for (let step = 1; step <= maxSteps; step += 1) {
      if (signal?.aborted) {
        throw Object.assign(new Error("对话已由用户停止。"), { code: "aborted" });
      }

      emit({ type: "step_start", runId, step, maxSteps });

      const completion = await streamDeepSeekCompletion({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        model,
        messages: [{ role: "system", content: systemPrompt }, ...workingHistory],
        tools: toolkit.deepSeekTools,
        temperature: config.temperature,
        signal,
        fetchImpl,
        onReasoningDelta: (delta) => emit({ type: "reasoning_delta", runId, step, delta }),
        onContentDelta: (delta) => emit({ type: "content_delta", runId, step, delta })
      });

      const assistantMsg = {
        role: "assistant",
        content: completion.content || null
      };
      if (completion.reasoningContent) {
        assistantMsg.reasoning_content = completion.reasoningContent;
      }
      if (completion.toolCalls.length > 0) {
        assistantMsg.tool_calls = completion.toolCalls;
      }
      workingHistory.push(assistantMsg);

      // 无工具调用 → 本次任务完成
      if (completion.toolCalls.length === 0) {
        finalContent = completion.content;
        break;
      }

      // 逐个执行本轮模型发起的工具调用
      for (const toolCall of completion.toolCalls) {
        if (signal?.aborted) {
          throw Object.assign(new Error("对话已由用户停止。"), { code: "aborted" });
        }

        const toolName = toolCall.function?.name || "";
        const rawArgString = toolCall.function?.arguments || "{}";
        let parsedArgs = {};
        let argParseError = null;
        try {
          parsedArgs = rawArgString.trim() ? JSON.parse(rawArgString) : {};
        } catch (err) {
          argParseError = err instanceof Error ? err.message : "参数不是合法 JSON";
        }

        const meta = toolkit.getToolMeta(toolName);
        const riskLevel = meta?.riskLevel ?? "read";
        const toolTitle = meta?.title ?? toolName;
        totalToolCalls += 1;

        emit({
          type: "tool_call_start",
          runId,
          step,
          callId: toolCall.id,
          toolName,
          toolTitle,
          riskLevel,
          args: argParseError ? { _raw: rawArgString } : parsedArgs
        });

        if (argParseError) {
          const errPayload = JSON.stringify({
            ok: false,
            error: { code: "bad-request", message: `工具入参 JSON 解析失败：${argParseError}` }
          });
          emit({
            type: "tool_call_result",
            runId,
            step,
            callId: toolCall.id,
            toolName,
            toolTitle,
            riskLevel,
            ok: false,
            durationMs: 0,
            preview: `参数 JSON 语法错误：${argParseError}`
          });
          workingHistory.push({ role: "tool", tool_call_id: toolCall.id, content: errPayload });
          continue;
        }

        // 高危/写操作审批门控
        if (approvalGate && requiresApprovalForTool(riskLevel, approvalPolicy)) {
          const approvalId = randomUUID();
          emit({
            type: "approval_required",
            runId,
            step,
            approvalId,
            callId: toolCall.id,
            toolName,
            toolTitle,
            riskLevel,
            args: parsedArgs,
            description: meta?.description ?? ""
          });

          const decision = await approvalGate.requestApproval({
            approvalId,
            toolName,
            toolTitle,
            riskLevel,
            args: parsedArgs,
            signal
          });

          emit({
            type: "approval_resolved",
            runId,
            step,
            approvalId,
            callId: toolCall.id,
            toolName,
            approved: decision.approved,
            reason: decision.reason
          });

          if (!decision.approved) {
            const rejectedPayload = JSON.stringify({
              ok: false,
              error: { code: "user-rejected", message: decision.reason || "用户拒绝执行该高危操作。" }
            });
            emit({
              type: "tool_call_result",
              runId,
              step,
              callId: toolCall.id,
              toolName,
              toolTitle,
              riskLevel,
              ok: false,
              rejected: true,
              durationMs: 0,
              preview: decision.reason || "用户拒绝执行该操作。"
            });
            workingHistory.push({ role: "tool", tool_call_id: toolCall.id, content: rejectedPayload });
            continue;
          }
        }

        // 真正执行 MCP 工具
        const result = await toolkit.executeTool(toolName, parsedArgs);
        emit({
          type: "tool_call_result",
          runId,
          step,
          callId: toolCall.id,
          toolName,
          toolTitle: result.title ?? toolTitle,
          riskLevel: result.riskLevel ?? riskLevel,
          ok: result.ok,
          durationMs: result.durationMs ?? 0,
          preview: result.previewText
        });
        workingHistory.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: result.modelText
        });
      }

      if (step === maxSteps) {
        const notice = `\n\n（已达到单轮最大步数上限 ${maxSteps} 步，可继续发送“继续”推进剩余步骤。）`;
        finalContent = `${completion.content || ""}${notice}`;
        emit({ type: "content_delta", runId, step, delta: notice });
      }
    }

    // 清理 reasoning_content 后落入会话记忆（按 DeepSeek 规范，跨轮用户对话无需回传旧轮次思考链）
    const sanitizedForHistory = workingHistory.map((msg) => {
      if (msg.role === "assistant" && Object.hasOwn(msg, "reasoning_content")) {
        const { reasoning_content: _ignored, ...rest } = msg;
        return rest;
      }
      return msg;
    });
    sessionStore?.set(resolvedSessionId, sanitizedForHistory);

    emit({
      type: "run_done",
      runId,
      sessionId: resolvedSessionId,
      totalToolCalls,
      content: finalContent
    });
    return { ok: true, runId, sessionId: resolvedSessionId, content: finalContent, totalToolCalls };
  } catch (error) {
    const aborted = signal?.aborted || error?.name === "AbortError" || error?.code === "aborted";
    const code = aborted ? "aborted" : (typeof error?.code === "string" ? error.code : "harness-error");
    const message = aborted
      ? "已停止本次生成。"
      : (error instanceof Error ? error.message : String(error ?? "AI 助手执行失败。"));
    emit({
      type: "run_error",
      runId,
      sessionId: resolvedSessionId,
      code,
      message
    });
    return { ok: false, runId, sessionId: resolvedSessionId, error: { code, message } };
  }
}
