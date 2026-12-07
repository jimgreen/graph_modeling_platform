// MCP server 装配：把工具注册表挂到一个 McpServer 上。
//
// ## 为什么每个请求都新建一个 McpServer
//
// 传输用**无状态**模式（`sessionIdGenerator: undefined`）：SDK 在无状态下
// 复用同一个 transport 会抛 "Stateless transport cannot be reused across
// requests. Create a new transport per request."（服务端 webStandardStreamableHttp.js:176）。
// 既然 transport 每请求新建，挂在它上面的 McpServer 也必须每请求新建 ——
// 否则第二个请求的 transport 连接到**上一个** McpServer 的 protocol 上，
// 请求会打到已经关闭的连接上。
//
// 代价是每请求重建 31 个工具（实测注册耗时约 5ms），相对于一次模型往返可忽略。
//
// ## 空间上下文从哪来
//
// 空间**不由 MCP 层解析**。派发层（server/server.mjs）照常按
// `X-Space` 头 > `?space=` > Cookie > 首个空间 解析后把 `paths` / `spaceId`
// 注入路由 handler —— MCP 与 v1 走的是同一套空间隔离，一个空间都不会漏。
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { createMcpToolRegistry } from "./tools.mjs";
import { registerMcpResources } from "./resources.mjs";

const SERVER_INFO = {
  name: "graph-modeling-platform",
  version: "0.2.0"
};

const SERVER_INSTRUCTIONS = [
  "电力能源系统图上建模平台的统一 MCP 服务（支持 Streamable HTTP：POST /mcp、/api/mcp、/webgrp/mcp；支持 Tools 与只读 Resources）。",
  "",
  "能力分区与安全标识：",
  "- [只读]：工作空间/方案/模型/图元库/全局线路/配色与量测与界面配置查询，单模型与批量全网导出（JSON/SVG/CIM/E/ZIP），前端在线态与 DOM 抓取。",
  "- [写操作]：离线新建或保存方案/模型（无需前端在线）、新建/重命名工作空间、更新配置与全局线路参数。",
  "- [控机/在线画布]：操控在线浏览器画布（新增图元、连线、改属性、选中、组合/解组、撤销/重做、自动对齐/散开/重绘连线、保存、切空间/模型）。",
  "- [高危/破坏性] / [高危/控机]：永久删除空间/方案/模型/图元/连线、修复拓扑写盘或清空联调记录，调用前请确认目标。",
  "",
  "四条关键约束：",
  "1. gmp_space_* / gmp_batch_* / gmp_offline_* / gmp_global_line_* / gmp_config_* / gmp_symbol_* / gmp_receive_* / gmp_runtime_log_* 均直接操作后端，**无需前端页面在线**。",
  "2. gmp_canvas_* 与运行时态工具（gmp_get_runtime_*、gmp_add_device 等）**需要前端页面在线**；多页面在线时须传地址栏 ?token= 作为 token 参数（先调 gmp_list_runtime_clients 查看）。",
  "3. 在线画布写操作默认只改前端内存，改完须另调 gmp_save_model 落盘；若只需离线改磁盘模型，可直接使用 gmp_offline_save_model。",
  "4. gmp_switch_space 是异步重载生效，且 gmp_switch_space / gmp_switch_model 均要求当前画布无未保存修改。",
  "",
  "方案路径 schemePath 为字符串数组（如 [\"方案A\",\"子方案\"]），禁止手工 URL 编码。常用只读视图也可直接经 resources/read 读取（如 gmp://spaces、gmp://schemes、gmp://library）。"
].join("\n");

/**
 * 构造一个已注册全部（或按需子集）工具与资源的 McpServer。
 *
 * @param {object} options
 * @param {string} options.spaceId 当前空间 ID（派发层注入）
 * @param {object} options.paths 当前空间的路径集合（派发层注入）
 * @param {object} options.runtimeWs 运行时态 WS 桥（fetchFromClient / sendCommandToClient / listClients）
 * @param {object} [options.services] 后端管理面服务原语（工作空间、界面定制、模型变更通知等）
 * @param {string} [options.onlyToolName] 仅注册指定单个工具（tools/call 热路径跳过其余 62 个工具与资源注册）
 * @param {boolean} [options.onlyResources=false] 仅注册只读资源（resources/read 热路径跳过 63 个工具注册）
 * @returns {McpServer}
 */
export function createMcpServer({
  spaceId,
  paths,
  runtimeWs,
  services,
  onlyToolName = "",
  onlyResources = false
} = {}) {
  const server = new McpServer(SERVER_INFO, {
    instructions: SERVER_INSTRUCTIONS
  });

  if (!onlyResources) {
    const tools = createMcpToolRegistry({ spaceId, paths, runtimeWs, services });
    const targetName = typeof onlyToolName === "string" ? onlyToolName.trim() : "";
    const selectedTools = targetName
      ? tools.filter((tool) => tool.name === targetName)
      : tools;

    for (const tool of selectedTools) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          // 二进制工具不声明 outputSchema（字节不是 JSON）；声明了就必须每次回 structuredContent。
          ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
          annotations: tool.annotations
        },
        async (args) => tool.handler(args ?? {})
      );
    }
  }

  if (!onlyToolName) {
    registerMcpResources(server, { spaceId, paths, runtimeWs, services });
  }

  return server;
}
