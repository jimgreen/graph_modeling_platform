#!/usr/bin/env node
// 电力能源系统图上建模平台 —— 标准 stdio MCP 桥接入口。
//
// 适用场景：Claude Desktop、Cursor、Codex、VS Code 等支持 command + args（stdio）启动的本地 AI 客户端。
// 工作方式：将本机标准输入/输出（JSON-RPC over stdio）无损转发到运行中的 Streamable HTTP MCP 端点
//          （默认 http://127.0.0.1:5174/mcp），同时复用同一后端进程的空间隔离、WebSocket 在线画布通道与全量 59 个工具 + 8 个资源。
//
// 环境变量：
//   - GMP_MCP_URL : 目标 Streamable HTTP MCP 地址（默认 http://127.0.0.1:5174/mcp）
//   - GMP_SPACE   : 目标工作空间 ID（默认 default；会作为 X-Space 请求头发送）
//
// 也可通过 CLI 参数覆盖：
//   node server/mcp/stdio.mjs --url http://127.0.0.1:5174/mcp --space default
import { createInterface } from "node:readline";
import { backendPort, host } from "../config.mjs";

/** 将 Windows 下易触发 IPv6 ::1 回退延迟的 localhost 归一化为 127.0.0.1。 */
function normalizeLoopbackUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() === "localhost") {
      parsed.hostname = "127.0.0.1";
      return parsed.toString();
    }
  } catch {
    // 保留原值，由调用处报错
  }
  return rawUrl;
}

export function parseStdioOptions(argv = process.argv.slice(2), env = process.env) {
  let url = String(env.GMP_MCP_URL ?? "").trim() || `http://${host}:${backendPort}/mcp`;
  let space = String(env.GMP_SPACE ?? "").trim() || "default";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === "--url" || arg === "-u") && argv[i + 1]) {
      url = argv[i + 1].trim();
      i += 1;
    } else if ((arg === "--space" || arg === "-s") && argv[i + 1]) {
      space = argv[i + 1].trim();
      i += 1;
    }
  }
  return { url: normalizeLoopbackUrl(url), space };
}

/**
 * 将单条 JSON-RPC 消息转发到 Streamable HTTP MCP 端点，返回需写回 stdout 的文本（通知无回执时返回 null）。
 *
 * @param {string} rawLine
 * @param {{ url: string, space: string, fetchImpl?: typeof fetch }} options
 * @returns {Promise<string|null>}
 */
export async function forwardJsonRpcLine(rawLine, { url, space, fetchImpl = fetch }) {
  const trimmed = String(rawLine ?? "").trim();
  if (!trimmed) {
    return null;
  }
  let parsed = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error: Invalid JSON on stdio input." }
    });
  }
  const hasId = parsed && typeof parsed === "object" && Object.prototype.hasOwnProperty.call(parsed, "id") && parsed.id !== undefined;
  try {
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream"
    };
    if (space) {
      headers["x-space"] = space;
    }
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: trimmed
    });
    const text = (await response.text()).trim();
    // JSON-RPC 通知（如 notifications/initialized）HTTP 202 无正文，不写回 stdout
    if (!hasId) {
      return null;
    }
    if (!text) {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: parsed.id,
        error: { code: -32000, message: `MCP HTTP 端点返回空响应（HTTP ${response.status}）。` }
      });
    }
    // 兼容后端返回 JSON 或 SSE 包装格式
    if (text.startsWith("{")) {
      return text;
    }
    const dataLine = text
      .split(/\r?\n/u)
      .find((line) => line.startsWith("data:"));
    if (dataLine) {
      return dataLine.slice(5).trim();
    }
    return JSON.stringify({
      jsonrpc: "2.0",
      id: parsed.id,
      error: { code: -32000, message: `无法解析 MCP HTTP 响应（HTTP ${response.status}）：${text.slice(0, 200)}` }
    });
  } catch (error) {
    if (!hasId) {
      return null;
    }
    const detail = error instanceof Error ? error.message : String(error);
    return JSON.stringify({
      jsonrpc: "2.0",
      id: parsed.id,
      error: {
        code: -32000,
        message: `无法连接到平台 MCP 服务（${url}）：${detail}。请先运行 pnpm dev 或 pnpm server 启动后端。`
      }
    });
  }
}

export function startStdioBridge({
  input = process.stdin,
  output = process.stdout,
  url,
  space,
  fetchImpl = fetch
}) {
  const normalizedUrl = normalizeLoopbackUrl(url);
  const rl = createInterface({ input, crlfDelay: Infinity });
  // JSON-RPC 2.0 响应靠 id 精确配对：并发派发各请求，避免单个慢导出阻塞其他并行查询
  const inFlight = new Set();
  rl.on("line", (line) => {
    const task = (async () => {
      const reply = await forwardJsonRpcLine(line, { url: normalizedUrl, space, fetchImpl });
      if (reply) {
        output.write(`${reply}\n`);
      }
    })().finally(() => {
      inFlight.delete(task);
    });
    inFlight.add(task);
  });
  return {
    rl,
    waitIdle: async () => {
      while (inFlight.size > 0) {
        await Promise.allSettled([...inFlight]);
      }
    }
  };
}

import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseStdioOptions();
  startStdioBridge(options);
}
