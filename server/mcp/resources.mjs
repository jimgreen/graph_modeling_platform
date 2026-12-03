// MCP Resources（标准只读资源：支持 resources/list 与 resources/read）。
//
// 复用既有后端读取原语与 v1 handler，暴露平台核心只读视图：
//   - gmp://spaces             工作空间清单与当前空间
//   - gmp://schemes            当前空间方案树
//   - gmp://library            当前空间图元库摘要
//   - gmp://global-lines       当前空间跨模型全局线路注册表
//   - gmp://config/color       当前空间配色配置
//   - gmp://config/measurement 当前空间动态量测配置
//   - gmp://config/interface   平台界面定制与图元库显示范围配置
//   - gmp://runtime/clients    当前空间在线前端会话清单（含 token）
import { handleV1Schemes } from "../apiV1Schemes.mjs";
import { handleV1LibraryUnified } from "../apiV1Library.mjs";
import { handleV1RuntimeClients } from "../apiV1Runtime.mjs";
import {
  readColorConfig,
  readGlobalLineRecords,
  readMeasurementConfig
} from "../server.mjs";
import { readInterfaceCustomizationConfig } from "../interfaceCustomization.mjs";
import { invokeV1Handler, parseV1Envelope } from "./v1Bridge.mjs";

function jsonResourceResult(uri, payload) {
  return {
    contents: [
      {
        uri,
        mimeType: "application/json",
        text: JSON.stringify(payload, null, 2)
      }
    ]
  };
}

/**
 * 向 McpServer 注册标准只读资源（resources/list、resources/read）。
 *
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {object} context
 * @param {string} context.spaceId
 * @param {object} context.paths
 * @param {object} context.runtimeWs
 * @param {object} [context.services]
 */
export function registerMcpResources(server, { spaceId, paths, runtimeWs, services } = {}) {
  const sessionCtx = {
    listClients: () => runtimeWs?.listClients?.() ?? []
  };

  server.registerResource(
    "gmp-spaces",
    "gmp://spaces",
    {
      title: "工作空间列表",
      description: "[只读] 平台全部工作空间清单及当前活跃空间 ID。",
      mimeType: "application/json"
    },
    async () => {
      if (typeof services?.listSpaces === "function") {
        const result = await services.listSpaces(spaceId);
        return jsonResourceResult("gmp://spaces", result);
      }
      return jsonResourceResult("gmp://spaces", {
        current: spaceId ?? "",
        spaces: spaceId ? [{ id: spaceId, name: spaceId }] : []
      });
    }
  );

  server.registerResource(
    "gmp-schemes",
    "gmp://schemes",
    {
      title: "当前空间方案树",
      description: "[只读] 当前工作空间的完整方案层级树与模型计数。",
      mimeType: "application/json"
    },
    async () => {
      const res = await invokeV1Handler(handleV1Schemes, {
        method: "GET",
        path: "/v1/schemes",
        paths,
        spaceId
      });
      const env = parseV1Envelope(res);
      return jsonResourceResult("gmp://schemes", env.ok ? env.data : { error: env.error });
    }
  );

  server.registerResource(
    "gmp-library",
    "gmp://library",
    {
      title: "当前空间图元库摘要",
      description: "[只读] 当前工作空间的图元分类库、元件库、内置与自定义模板概览。",
      mimeType: "application/json"
    },
    async () => {
      const res = await invokeV1Handler(handleV1LibraryUnified, {
        method: "GET",
        path: "/v1/library",
        query: { view: "summary" },
        paths,
        spaceId
      });
      const env = parseV1Envelope(res);
      return jsonResourceResult("gmp://library", env.ok ? env.data : { error: env.error });
    }
  );

  server.registerResource(
    "gmp-global-lines",
    "gmp://global-lines",
    {
      title: "跨模型全局线路登记表",
      description: "[只读] 当前工作空间的全部跨模型全局线路记录及关联模型端点。",
      mimeType: "application/json"
    },
    async () => {
      const records = await readGlobalLineRecords({ paths });
      return jsonResourceResult("gmp://global-lines", { spaceId, count: records.length, records });
    }
  );

  server.registerResource(
    "gmp-config-color",
    "gmp://config/color",
    {
      title: "当前空间配色配置",
      description: "[只读] 当前工作空间的能量/电压配色方案与显示模式配置。",
      mimeType: "application/json"
    },
    async () => {
      const config = await readColorConfig({ paths });
      return jsonResourceResult("gmp://config/color", config);
    }
  );

  server.registerResource(
    "gmp-config-measurement",
    "gmp://config/measurement",
    {
      title: "当前空间动态量测配置",
      description: "[只读] 当前工作空间的动态量测类型定义、默认组样式与设备测点配置。",
      mimeType: "application/json"
    },
    async () => {
      const config = await readMeasurementConfig({ paths });
      return jsonResourceResult("gmp://config/measurement", config);
    }
  );

  server.registerResource(
    "gmp-config-interface",
    "gmp://config/interface",
    {
      title: "平台界面定制配置",
      description: "[只读] 顶栏按钮、侧边栏模块与图元库显示范围定制配置。",
      mimeType: "application/json"
    },
    async () => {
      const config = typeof services?.readInterfaceCustomization === "function"
        ? await services.readInterfaceCustomization()
        : await readInterfaceCustomizationConfig();
      return jsonResourceResult("gmp://config/interface", config);
    }
  );

  server.registerResource(
    "gmp-runtime-clients",
    "gmp://runtime/clients",
    {
      title: "当前空间在线前端会话",
      description: "[只读] 当前空间已连接 WebSocket 的浏览器页面会话清单（含 token）。",
      mimeType: "application/json"
    },
    async () => {
      const res = await invokeV1Handler(handleV1RuntimeClients, {
        method: "GET",
        path: "/v1/runtime/clients",
        paths,
        spaceId,
        ctx: sessionCtx
      });
      const env = parseV1Envelope(res);
      if (!env.ok) {
        return jsonResourceResult("gmp://runtime/clients", { error: env.error });
      }
      const clients = Array.isArray(env.data?.clients)
        ? env.data.clients.map(({ clientId, ...rest }) => ({ token: clientId, ...rest }))
        : [];
      return jsonResourceResult("gmp://runtime/clients", { ...env.data, clients });
    }
  );
}
