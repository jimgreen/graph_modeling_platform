// WebSocket 桥接：把 /ws 升级挂到现有 http server，前端客户端连入注册到 runtimeRegistry。
// 收发消息：register / ping / fetch-response。server→前端的 fetch 由 registry.fetchFromClient 触发。

import { WebSocketServer } from "ws";
import { apiPath } from "./config.mjs";
import { parseSpaceCookie } from "./spaceStore.mjs";
import { randomId } from "../shared/randomId.mjs";
import { isAllowedNativeExportOrigin } from "./nativeExportSave.mjs";

const HEARTBEAT_CHECK_INTERVAL_MS = 15_000;
const HEARTBEAT_TIMEOUT_MS = 60_000;

function safeParseMessage(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
  } catch {
    // 非 JSON，忽略
  }
  return null;
}

function generateRequestId() {
  return randomId("req-");
}

// 挂载 WS 到现有 http server。registry 由 runtimeRegistry.createRuntimeRegistry() 创建。
// spaceStore：空间注册表，用于把客户端的空间归位（见 workspaceIdForRequest）。
// 返回 { wss, registry } 供 v1 运行时态 handler 使用。
export function attachRuntimeWebSocket(server, registry, spaceStore = null, { passThroughPaths = [] } = {}) {
  const wss = new WebSocketServer({ noServer: true });
  const getSpaceStore = typeof spaceStore === "function" ? spaceStore : () => spaceStore;
  const passThrough = new Set(passThroughPaths.map(String));

  // 客户端所属空间：只能从 WS 握手的 Cookie 取——浏览器同源 WS 会自动带上 Cookie，
  // 而自定义头在浏览器 WS 握手里不可设置。
  // 缺 Cookie 或 Cookie 指向的空间已不存在时**归位到首个空间**：与派发层「隐式来源未知
  // 则回退 spaces[0]」同一语义。于是「无 Cookie 的前端」与「无空间的调用方」同属首个空间，
  // 严格按空间筛选也能互相选中；反过来别的空间的调用方则选不到它（不会跨空间打靶）。
  function workspaceIdForRequest(request) {
    const activeStore = getSpaceStore();
    const cookie = parseSpaceCookie(request?.headers?.cookie);
    if (!activeStore) {
      // 未注入 store（纯逻辑单测）：只存 Cookie 原值，无归位可言
      return cookie;
    }
    return activeStore.has(cookie) ? cookie : activeStore.firstId();
  }

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
    // WS 在 apiPrefix 下：/webgrp/ws
    if (url.pathname !== apiPath("/ws")) {
      // 交给其他显式登记的 WS 通道；未知升级仍销毁。
      if (passThrough.has(url.pathname)) return;
      socket.destroy();
      return;
    }
    // **Origin 校验**：WebSocket 不受 CORS 约束，浏览器的同源策略对它无效 ——
    // 任意网页里的脚本都能对 ws://127.0.0.1:<port>/webgrp/ws 发起升级。
    // 服务默认只听 127.0.0.1，但「本机可达」不等于「只有本机页面能连」：
    // 诱导用户打开一个恶意网页，其中的脚本就能注册成客户端、读到运行时态
    // （模型 / 图元 / 量测 / 截图 / E 文件），并把伪造的 fetch-response 回给
    // v1 接口的调用方（WS 桥接信任「已注册客户端」的应答）。
    // 故与「快速另存为」端点复用同一份 origin 策略（isAllowedNativeExportOrigin）：
    // 无 Origin 头放行（非浏览器客户端，如 Node 的 ws / 集成脚本），有 Origin 则必须是本机。
    if (!isAllowedNativeExportOrigin(request)) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  wss.on("connection", (ws, request) => {
    const workspaceId = workspaceIdForRequest(request);
    let clientId = null;
    let registeredEntry = null;
    let conflictTimer = null;

    const send = (message) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify(message));
      }
    };

    // ── token 占用仲裁（「复制标签页会自动换 token」）──
    //
    // 浏览器「复制标签页」会把地址栏里的 `?token=` 一起复制，两个页面于是抢同一个
    // clientId；注册表按 id 去重（后注册的顶掉前一个），结果两个页面都活着、
    // 却只有一个能被 MCP 指定地址。这里在**注册时**仲裁：
    //
    //   · token 空闲（或旧连接的 socket 已断）→ 直接注册，沿用原 token；
    //   · token 被一条**仍活着**的连接占着 → 先等一轮再判：
    //     刷新 / 切空间 reload 时，旧 socket 常常还挂在注册表里几百毫秒
    //     （浏览器的 close 帧还没到服务端）。这种情形必须**沿用**原 token ——
    //     换了的话，用户已经抄给 MCP 的 token 会在每次刷新后失效。
    //   · 等满仍然被占 → 那确实是另一个页面（复制标签页），给它一个后缀 token，
    //     并回 `renamed: true` 让前端把新 token 写回自己的地址栏。
    const TOKEN_CONFLICT_POLL_MS = 250;
    const TOKEN_CONFLICT_MAX_WAIT_MS = 1250;

    function finalizeRegister(id, renamed) {
      clientId = id;
      registeredEntry = registry.register(id, send, workspaceId, () => ws.readyState === ws.OPEN);
      // 未改名时不带 renamed 字段：既有客户端/测试按 { type, clientId } 两个键断言
      send(renamed ? { type: "registered", clientId: id, renamed: true } : { type: "registered", clientId: id });
    }

    // 找第一个空闲后缀：`page-x` → `page-x-2`、`page-x-3`……（三四个复制标签页也够用）
    function allocateToken(base) {
      for (let index = 2; index <= 99; index += 1) {
        const candidate = `${base}-${index}`;
        if (!registry.isClientLive(candidate)) {
          return candidate;
        }
      }
      return `${base}-${Date.now().toString(36)}`;
    }

    function claimToken(requested, waitedMs) {
      if (conflictTimer) {
        clearTimeout(conflictTimer);
        conflictTimer = null;
      }
      if (!registry.isClientLive(requested)) {
        finalizeRegister(requested, false);
        return;
      }
      if (waitedMs >= TOKEN_CONFLICT_MAX_WAIT_MS) {
        finalizeRegister(allocateToken(requested), true);
        return;
      }
      // 只在第一轮通知一次：前端据此知道「可能要和另一个页面区分」，仅等待、不改地址栏
      if (waitedMs === 0) {
        send({ type: "token-conflict", clientId: requested });
      }
      conflictTimer = setTimeout(() => {
        conflictTimer = null;
        if (ws.readyState === ws.OPEN) {
          claimToken(requested, waitedMs + TOKEN_CONFLICT_POLL_MS);
        }
      }, TOKEN_CONFLICT_POLL_MS);
    }

    ws.on("message", (raw) => {
      const message = safeParseMessage(String(raw));
      if (!message) {
        return;
      }
      if (message.type === "register") {
        const requested = String(message.clientId ?? "").trim();
        if (!requested) {
          ws.close(4001, "缺少 clientId");
          return;
        }
        claimToken(requested, 0);
        return;
      }
      if (!registeredEntry) {
        // 未注册先发消息，忽略
        return;
      }
      registry.touch(clientId);
      if (message.type === "ping") {
        send({ type: "pong" });
        return;
      }
      if (message.type === "fetch-response") {
        const requestId = String(message.requestId ?? "");
        const ok = Boolean(message.ok);
        registry.resolveFetch(
          clientId,
          requestId,
          ok ? message.data : null,
          ok ? null : { code: message.error?.code ?? "fetch-failed", message: message.error?.message }
        );
        return;
      }
      if (message.type === "command-response") {
        const requestId = String(message.requestId ?? "");
        const ok = Boolean(message.ok);
        registry.resolveCommand(
          clientId,
          requestId,
          ok,
          ok ? message.data : null,
          ok ? null : { code: message.error?.code ?? "control-failed", message: message.error?.message }
        );
        return;
      }
      // 未知消息类型忽略
    });

    // 注销必须带上 registeredEntry 做身份比对：两个页面可能曾经共用同一个
    // clientId（复制标签页），只按 id 注销会误杀另一条仍在线的连接（详见
    // runtimeRegistry.unregister 的注释与实测复现）。
    ws.on("close", () => {
      if (conflictTimer) {
        // 还在等 token 仲裁就断了：停掉轮询，避免给已关闭的连接注册
        clearTimeout(conflictTimer);
        conflictTimer = null;
      }
      if (clientId) {
        registry.unregister(clientId, registeredEntry);
      }
    });

    ws.on("error", async (error) => {
      try {
        const { getRuntimeLogger } = await import("./runtimeLog.mjs");
        getRuntimeLogger().logThrottled(`graph:ws:${clientId || "anon"}`, "WARNING", "runtime_ws", "ws_error", `运行时态 WebSocket 连接异常 clientId=${clientId || "unknown"}`, { cooldownMs: 30000, error });
      } catch {
        // ignore
      }
      if (conflictTimer) {
        clearTimeout(conflictTimer);
        conflictTimer = null;
      }
      if (clientId) {
        registry.unregister(clientId, registeredEntry);
      }
    });
  });

  // 定期清理超时客户端（registry 查询时已按 60s 过滤，此处主动 unregister 释放内存）
  const sweepTimer = setInterval(() => {
    const cutoff = Date.now() - HEARTBEAT_TIMEOUT_MS;
    for (const entry of registry._clients.values()) {
      if (entry.lastActiveAt < cutoff) {
        // 同样带上 entry：条目若已被同 id 的新连接顶替，不能删掉新连接那条
        registry.unregister(entry.clientId, entry);
      }
    }
  }, HEARTBEAT_CHECK_INTERVAL_MS);

  // server.close 时清理
  server.on("close", () => {
    clearInterval(sweepTimer);
    wss.close();
  });

  // 供 v1 handler 调用：向客户端拉取运行时态。
  // workspaceId：调用方所在空间，未指定 clientId 时用它筛出目标客户端。
  async function fetchFromClient(clientId, resource, params = {}, workspaceId) {
    const requestId = generateRequestId();
    return registry.fetchFromClient(clientId, requestId, resource, params, (entry, message) => {
      entry.send(message);
    }, workspaceId);
  }

  function listClients() {
    return registry.listClients();
  }

  // 供 v1 control handler 调用：向客户端下发写指令并等待 command-response。
  // workspaceId：调用方所在空间，未指定 clientId 时用它筛出目标客户端。
  async function sendCommandToClient(clientId, name, params = {}, workspaceId) {
    const requestId = generateRequestId();
    return registry.commandFromClient(clientId, requestId, name, params, (entry, message) => {
      entry.send(message);
    }, workspaceId);
  }

  return { wss, registry, fetchFromClient, sendCommandToClient, listClients };
}
