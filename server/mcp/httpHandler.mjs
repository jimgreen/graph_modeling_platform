// /webgrp/mcp 的 HTTP 入口。
//
// ## 传输形态
//
// **streamable HTTP 无状态模式**：每个 POST 请求新建一个
// `StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`
// 与一个 `McpServer`，处理完即结束。
//
// 为什么不建 SSE 长连接：SDK 的 GET 分支会挂一条 text/event-stream 流，
// 而无状态模式下没有会话可关 —— 客户端断开前连接一直占着，进程也退不出来。
// 故 GET / DELETE 直接回 405（带 `Allow: POST`），POST 走一次性 JSON 响应。
//
// ## 安全：Origin 校验
//
// MCP 暴露写操作，而浏览器里的任意网页都能对本机端口发 POST ——
// **发送**不受 CORS 约束（只有读取响应才受）。不校验 Origin 等于让任意网页
// 驱动本平台的建模操作。故复用 `isAllowedNativeExportOrigin`（server/nativeExportSave.mjs）：
// 无 Origin 头放行（命令行客户端、Agent 客户端都没有这个头），
// 有 Origin 必须是本机（127.0.0.1 / localhost / ::1）。
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";

import { createMcpServer } from "./mcpServer.mjs";
import { isAllowedNativeExportOrigin } from "../nativeExportSave.mjs";

const JSON_RPC_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};
const MAX_MCP_BODY_BYTES = 10 * 1024 * 1024;

// 静态元信息缓存：tools/list 与 resources/list 跨空间/跨请求恒定不变，
// 首次通过官方 SDK 生成完整 result（保留完整 inputSchema / outputSchema / annotations），
// 后续直接毫秒级返回，避免每次请求重建 59 个 Zod 工具并重新编译 118 个 JSON Schema。
let cachedToolsListPromise = null;
let cachedResourcesListPromise = null;

function hasValidStreamableAcceptHeader(request) {
  const accept = String(request?.headers?.accept ?? "").toLowerCase();
  return accept.includes("application/json") && accept.includes("text/event-stream");
}

function hasJsonContentType(request) {
  const ct = String(request?.headers?.["content-type"] ?? "").toLowerCase();
  return ct.includes("application/json");
}

async function readMcpJsonBody(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_MCP_BODY_BYTES) {
      const err = new Error("MCP 请求体超过上限。");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return undefined;
  return JSON.parse(raw);
}

async function computeStaticMetadataViaSdk(method, ctx) {
  const server = createMcpServer(ctx);
  const client = new Client({ name: "mcp-metadata-cache", version: "1.0.0" }, { capabilities: {} });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    if (method === "tools/list") {
      return await client.listTools();
    }
    if (method === "resources/list") {
      return await client.listResources();
    }
    return null;
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
}

async function getCachedStaticResult(method, ctx) {
  if (method === "tools/list") {
    if (!cachedToolsListPromise) {
      cachedToolsListPromise = computeStaticMetadataViaSdk("tools/list", ctx).catch((err) => {
        cachedToolsListPromise = null;
        throw err;
      });
    }
    return cachedToolsListPromise;
  }
  if (method === "resources/list") {
    if (!cachedResourcesListPromise) {
      cachedResourcesListPromise = computeStaticMetadataViaSdk("resources/list", ctx).catch((err) => {
        cachedResourcesListPromise = null;
        throw err;
      });
    }
    return cachedResourcesListPromise;
  }
  return null;
}

/** 启动后后台异步预热静态 tools/list 与 resources/list 缓存，消除首次 MCP 发现延迟。 */
export async function warmupMcpCache(ctx = {}) {
  await Promise.allSettled([
    getCachedStaticResult("tools/list", ctx),
    getCachedStaticResult("resources/list", ctx)
  ]);
}

/** JSON-RPC 错误响应（形状与 SDK 自己的 createJsonErrorResponse 一致）。 */
function sendJsonRpcError(response, status, code, message) {
  response.writeHead(status, JSON_RPC_HEADERS);
  response.end(JSON.stringify({
    jsonrpc: "2.0",
    error: { code, message },
    id: null
  }));
}

/**
 * 处理 /mcp 的 GET / DELETE：回 405（带 Allow: POST）。
 *
 * @param {object} params
 * @param {object} params.response Node ServerResponse
 */
export function handleMcpMethodNotAllowed({ response }) {
  response.writeHead(405, {
    ...JSON_RPC_HEADERS,
    allow: "POST"
  });
  response.end(JSON.stringify({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed. 本端点只接受 POST（streamable HTTP 无状态模式）。" },
    id: null
  }));
}

/**
 * 处理 /mcp 的 POST：跑一次 JSON-RPC 往返（带静态元信息缓存与 tools/call 单工具按需注册优化）。
 *
 * @param {object} params
 * @param {object} params.request Node IncomingMessage
 * @param {object} params.response Node ServerResponse
 * @param {string} params.spaceId 当前空间（派发层注入）
 * @param {object} params.paths 当前空间的路径集合（派发层注入）
 * @param {object} params.runtimeWs 运行时态 WS 桥（派发层注入）
 * @param {object} [params.services] 后端管理面服务原语（空间管理、界面定制、模型变更通知等）
 */
export async function handleMcpPost({ request, response, spaceId, paths, runtimeWs, services }) {
  // Origin 校验：放行无 Origin 的客户端（CLI / Agent），拦下网页发起的跨源请求。
  if (!isAllowedNativeExportOrigin(request)) {
    sendJsonRpcError(response, 403, -32000, "Forbidden: 不接受非本机来源的 MCP 请求。");
    return;
  }

  // 空间缺失是接线 bug：派发层对 /mcp 恒注入 spaceId（/mcp 不在 isSpaceAgnostic 白名单里）。
  // 缺空间时若继续跑，工具会读到默认空间的数据、写操作会打到别人的前端会话。
  if (!spaceId) {
    sendJsonRpcError(response, 503, -32000, "缺少空间上下文：MCP 端点必须由派发层注入空间。");
    return;
  }

  let parsedBody;
  if (hasJsonContentType(request)) {
    try {
      parsedBody = await readMcpJsonBody(request);
    } catch (error) {
      if (error?.statusCode === 413) {
        sendJsonRpcError(response, 413, -32000, error.message);
        return;
      }
      sendJsonRpcError(response, 400, -32700, "Parse error: Invalid JSON");
      return;
    }
  }

  const isSingleRequest = parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody);
  const method = isSingleRequest ? parsedBody.method : "";
  const hasId = isSingleRequest && Object.prototype.hasOwnProperty.call(parsedBody, "id") && parsedBody.id !== undefined;

  // 快路径 1：静态元信息请求（tools/list、resources/list）在 Accept 合法时直接命中进程内缓存（< 1ms）
  if (
    isSingleRequest
    && hasId
    && hasValidStreamableAcceptHeader(request)
    && (method === "tools/list" || method === "resources/list")
    && (!parsedBody.params || Object.keys(parsedBody.params).length === 0)
  ) {
    try {
      const result = await getCachedStaticResult(method, { spaceId, paths, runtimeWs, services });
      response.writeHead(200, JSON_RPC_HEADERS);
      response.end(JSON.stringify({
        jsonrpc: "2.0",
        id: parsedBody.id,
        result
      }));
      return;
    } catch (error) {
      if (!response.headersSent) {
        sendJsonRpcError(response, 500, -32000, error instanceof Error ? error.message : "MCP 元信息读取失败。");
        return;
      }
    }
  }

  // 快路径 2：tools/call 按需只注册目标单个工具，resources/read 只注册资源，避免每请求重建全量 59 工具 + 8 资源
  const onlyToolName = isSingleRequest && method === "tools/call" && typeof parsedBody?.params?.name === "string"
    ? parsedBody.params.name
    : "";
  const onlyResources = isSingleRequest && method === "resources/read";

  const transport = new StreamableHTTPServerTransport({
    // undefined = 无状态模式（不生成也不校验 session id）
    sessionIdGenerator: undefined,
    // 直接回 JSON，不走 SSE 流
    enableJsonResponse: true
  });
  const server = createMcpServer({ spaceId, paths, runtimeWs, services, onlyToolName, onlyResources });

  try {
    await server.connect(transport);
    await transport.handleRequest(request, response, parsedBody);
  } catch (error) {
    // transport 已把能写的响应写完了（headersSent 为真）时不能再写错误头。
    if (!response.headersSent) {
      sendJsonRpcError(response, 500, -32000, error instanceof Error ? error.message : "MCP 处理失败。");
      return;
    }
    console.error("[mcp] 处理失败:", error);
  } finally {
    // 无状态模式：请求结束即收摊。不 close 的话 McpServer 仍持有 transport 引用。
    await server.close().catch(() => undefined);
  }
}
