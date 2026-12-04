// MCP 工具注册表 → DeepSeek OpenAI Function Calling 适配层。
//
// 遵循「单一实现原则」：不重抄任何后端/画布业务逻辑，直接消费 server/mcp/tools.mjs 的
// createMcpToolRegistry（59 个 gmp_* 工具），完成三件事：
//   1. 将每个工具的 Zod inputSchema 自动转换为 DeepSeek 兼容的 JSON Schema；
//   2. 执行前统一做 Zod 校验，并自动为会话类工具注入当前前端页面的 token；
//   3. 统一标注风险等级（read / write / control / destructive）并对超长结果做安全裁剪。
import { z } from "zod";
import { createMcpToolRegistry } from "../mcp/tools.mjs";

const MAX_TOOL_OUTPUT_CHARS = 12_000;
const MAX_PREVIEW_CHARS = 2_400;

/**
 * 静态工具元数据缓存（validator / JSON Schema / riskLevel 等仅与工具定义有关，不含任何用户或空间状态）。
 * 50+ 人同时发起 AI 对话时避免重复执行 59 次 Zod -> JSON Schema 编译，防止阻塞事件循环。
 */
const staticToolSpecCache = new Map();

function getOrCompileToolSpec(tool) {
  const cached = staticToolSpecCache.get(tool.name);
  if (cached) return cached;
  const shape = tool.inputSchema ?? {};
  const validator = z.object(shape);
  const parameters = zodShapeToToolParameters(shape);
  const riskLevel = classifyToolRisk(tool);
  const acceptsToken = Object.hasOwn(shape, "token");
  const spec = {
    name: tool.name,
    title: tool.title ?? tool.name,
    description: tool.description ?? "",
    riskLevel,
    acceptsToken,
    annotations: tool.annotations ?? {},
    validator,
    deepSeekTool: {
      type: "function",
      function: {
        name: tool.name,
        description: tool.description ?? tool.title ?? tool.name,
        parameters
      }
    }
  };
  staticToolSpecCache.set(tool.name, spec);
  return spec;
}

/** 递归清洗 JSON Schema，剔除部分 OpenAI 兼容服务端不接受的元字段。 */
function sanitizeJsonSchema(node) {
  if (!node || typeof node !== "object") {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map(sanitizeJsonSchema);
  }
  const copy = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$schema" || key === "propertyNames") {
      continue;
    }
    copy[key] = sanitizeJsonSchema(value);
  }
  return copy;
}

/** 将 MCP 工具的 raw Zod shape 转为 DeepSeek tools[].function.parameters 对象。 */
export function zodShapeToToolParameters(inputSchema) {
  const shape = inputSchema && typeof inputSchema === "object" ? inputSchema : {};
  const zodObject = z.object(shape);
  const raw = z.toJSONSchema(zodObject, { unrepresentable: "any" });
  const cleaned = sanitizeJsonSchema(raw);
  if (!cleaned || typeof cleaned !== "object" || cleaned.type !== "object") {
    return { type: "object", properties: {}, additionalProperties: false };
  }
  if (!cleaned.properties || typeof cleaned.properties !== "object") {
    cleaned.properties = {};
  }
  return cleaned;
}

/** 判定单个工具的风险等级，供 Harness 审批门控与前端徽标展示使用。 */
export function classifyToolRisk(tool) {
  const isReadOnly = tool?.annotations?.readOnlyHint === true;
  const isDestructive = tool?.annotations?.destructiveHint === true;
  const isSessionTool = Object.hasOwn(tool?.inputSchema ?? {}, "token");
  if (isReadOnly) return "read";
  if (isDestructive) return "destructive";
  if (isSessionTool) return "control";
  return "write";
}

/** 判断在给定审批策略下该工具是否必须等待人工确认。 */
export function requiresApprovalForTool(riskLevel, approvalPolicy) {
  if (approvalPolicy === "auto") return false;
  if (approvalPolicy === "all-writes") return riskLevel !== "read";
  // 默认 destructive-only：高危/破坏性工具挂起确认，其余自动放行
  return riskLevel === "destructive";
}

/** 裁剪给大模型回传的文本，防止大 SVG / 大模型 JSON 撑爆上下文窗口。 */
function formatToolResultForModel(mcpResult) {
  if (!mcpResult || typeof mcpResult !== "object") {
    return {
      ok: false,
      modelText: JSON.stringify({ ok: false, error: { code: "internal", message: "工具未返回有效结果。" } }),
      previewText: "工具未返回有效结果。"
    };
  }
  const ok = !mcpResult.isError;
  const parts = [];
  if (mcpResult.structuredContent !== undefined) {
    parts.push(JSON.stringify(mcpResult.structuredContent));
  } else if (Array.isArray(mcpResult.content)) {
    for (const block of mcpResult.content) {
      if (block?.type === "text" && typeof block.text === "string") {
        parts.push(block.text);
      } else if (block?.type === "image") {
        parts.push(`[已捕获图像 ${block.mimeType ?? "image/png"}，Base64 长度 ${String(block.data ?? "").length}]`);
      } else if (block?.type === "resource") {
        parts.push(`[已生成二进制资源 ${block.resource?.mimeType ?? "application/octet-stream"}]`);
      }
    }
  }
  const fullText = parts.join("\n") || (ok ? "{\"ok\":true}" : "{\"ok\":false}");
  const modelText = fullText.length > MAX_TOOL_OUTPUT_CHARS
    ? `${fullText.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n...[内容过长已截断，总计 ${fullText.length} 字符；如需查看具体局部请缩小查询范围]`
    : fullText;
  const previewText = fullText.length > MAX_PREVIEW_CHARS
    ? `${fullText.slice(0, MAX_PREVIEW_CHARS)}...（共 ${fullText.length} 字符）`
    : fullText;
  return { ok, modelText, previewText };
}

/**
 * 为一次 Agent Harness 运行构造完整的 DeepSeek 工具集与执行器。
 *
 * @param {object} context
 * @param {string} context.spaceId
 * @param {object} context.paths
 * @param {object} context.runtimeWs
 * @param {object} [context.services]
 * @param {string} [context.clientToken] 前端当前页面 token，强锁定会话类工具，防止多人并发串画布
 * @param {boolean} [context.strictClientIsolation=true] 未传 clientToken 时禁止隐式操作其他在线页面画布
 */
export function createHarnessToolkit({
  spaceId,
  paths,
  runtimeWs,
  services,
  clientToken,
  strictClientIsolation = true
} = {}) {
  const boundClientToken = typeof clientToken === "string" ? clientToken.trim() : "";
  const registry = createMcpToolRegistry({ spaceId, paths, runtimeWs, services });
  const toolEntries = new Map();
  const deepSeekTools = [];

  for (const tool of registry) {
    const spec = getOrCompileToolSpec(tool);
    toolEntries.set(tool.name, {
      ...spec,
      // handler 绑定当前请求的 spaceId / paths / runtimeWs，绝不跨用户共享
      handler: tool.handler
    });
    deepSeekTools.push(spec.deepSeekTool);
  }

  /**
   * 执行指定工具：强制绑定当前页面 token（防止多人并发时串操作他人画布）、执行 Zod 校验并返回适合模型与前端消费的结果。
   */
  async function executeTool(name, rawArgs) {
    const entry = toolEntries.get(name);
    if (!entry) {
      return {
        ok: false,
        riskLevel: "read",
        title: name,
        modelText: JSON.stringify({
          ok: false,
          error: { code: "unknown-tool", message: `未知工具：${name}。请仅调用 tools 清单中已声明的工具。` }
        }),
        previewText: `未知工具：${name}`
      };
    }

    const argsObj = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? { ...rawArgs } : {};
    if (entry.acceptsToken) {
      if (boundClientToken) {
        // 多人并发隔离：强制锁定到发起本次 AI 会话的页面 token，阻止模型越权填他人 token 污染其他用户画布
        argsObj.token = boundClientToken;
      } else if (strictClientIsolation) {
        // 当前页面未连上 WS 时，严禁回退控制其他在线用户的画布
        const msg = "当前页面未建立画布实时连接（RT-WS 离线），无法执行画布工具，已阻止跨页面操作。";
        return {
          ok: false,
          riskLevel: entry.riskLevel,
          title: entry.title,
          durationMs: 0,
          modelText: JSON.stringify({ ok: false, error: { code: "no-client-token", message: msg } }),
          previewText: msg
        };
      }
    }

    const parsed = entry.validator.safeParse(argsObj);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
        .join("; ");
      const msg = `参数校验失败（${name}）：${issues}`;
      return {
        ok: false,
        riskLevel: entry.riskLevel,
        title: entry.title,
        modelText: JSON.stringify({ ok: false, error: { code: "bad-request", message: msg } }),
        previewText: msg
      };
    }

    const startedAt = Date.now();
    try {
      const mcpResult = await entry.handler(parsed.data);
      const formatted = formatToolResultForModel(mcpResult);
      return {
        ok: formatted.ok,
        riskLevel: entry.riskLevel,
        title: entry.title,
        durationMs: Date.now() - startedAt,
        modelText: formatted.modelText,
        previewText: formatted.previewText
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? "工具执行异常");
      return {
        ok: false,
        riskLevel: entry.riskLevel,
        title: entry.title,
        durationMs: Date.now() - startedAt,
        modelText: JSON.stringify({ ok: false, error: { code: "internal", message } }),
        previewText: `执行异常：${message}`
      };
    }
  }

  return {
    deepSeekTools,
    toolEntries,
    getToolMeta: (name) => toolEntries.get(name) ?? null,
    executeTool
  };
}
