// MCP 后端存量能力扩展工具（模块 1）：
// 覆盖无需前端浏览器在线即可直接执行的后端能力，统一采用 `gmp_<模块>_<动作>` 命名，
// 并在 title/description 与 annotations 中明确标注 [只读] / [写操作] / [高危/破坏性]。
//
// 严格遵循「单一实现原则」：所有工具均直接复用既有 v1 handler 或 server.mjs 导出原语。
import { z } from "zod";

import { handleV1BatchModelExport } from "../apiV1BatchModelExport.mjs";
import { handleV1SpaceArtifactExport } from "../apiV1Spaces.mjs";
import { handleV1ReceiveGet, handleV1ReceiveDelete } from "../apiV1Receive.mjs";
import {
  readColorConfig,
  writeColorConfig,
  readMeasurementConfig,
  writeMeasurementConfig,
  readGlobalLineRecords,
  getGlobalLineRegistry,
  saveSchemeRecordDirectory,
  deleteSchemeRecordDirectory,
  saveSchemeProjectRecord,
  deleteSchemeProjectRecord,
  readSchemeProjectRecord,
  resolveSchemePathForSelector
} from "../server.mjs";
import {
  readInterfaceCustomizationConfig,
  writeInterfaceCustomizationConfig
} from "../interfaceCustomization.mjs";
import { renderSymbolExportSvg } from "../symbolExport.mjs";
import { GlobalLineRegistryError } from "../globalLineRegistry.mjs";
import { getRuntimeLogger } from "../runtimeLog.mjs";

const SCHEME_PATH = z
  .array(z.string().min(1))
  .describe('方案路径：自上而下的方案名数组，例如 ["方案A","子方案"]。');

const SCHEME_ID = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER)
  .describe("方案 ID（当前空间内唯一的正整数）。可从 gmp_list_schemes 获取。");

const PREDEFINED_TEMPLATE_NAMES = z
  .enum(["国网E格式", "主网实时库", "配网实时库", "台区实时库"])
  .describe("预定义 E 文件模板名。");

function mapThrownError(error, fallbackCode = "internal") {
  if (error instanceof GlobalLineRegistryError) {
    const code = error.statusCode === 404 ? "not-found" : error.statusCode === 409 ? "conflict" : "bad-request";
    return { code, message: error.message };
  }
  const rawCode = typeof error?.code === "string" ? error.code : "";
  if (rawCode === "SPACE_NAME_DUPLICATE" || rawCode === "SPACE_ALREADY_INITIALIZED" || rawCode === "SPACE_NOT_INITIALIZED") {
    return { code: "conflict", message: error.message };
  }
  if (rawCode === "SPACE_NAME_INVALID" || rawCode === "SPACE_PINNED" || rawCode === "SPACE_RENAME_FAILED" || rawCode === "SPACE_DELETE_FAILED") {
    return { code: "bad-request", message: error.message };
  }
  if (["bad-request", "not-found", "conflict", "payload-too-large"].includes(rawCode)) {
    return { code: rawCode, message: error.message };
  }
  const message = error instanceof Error ? error.message : String(error ?? "操作失败。");
  if (message.includes("不存在")) {
    return { code: "not-found", message };
  }
  if (error?.statusCode === 400) {
    return { code: "bad-request", message };
  }
  if (error?.statusCode === 404) {
    return { code: "not-found", message };
  }
  if (error?.statusCode === 409) {
    return { code: "conflict", message };
  }
  return { code: fallbackCode, message };
}

/**
 * 构建后端存量能力扩展工具清单（26 个）。
 *
 * @param {object} ctx
 * @returns {Array<object>}
 */
export function createBackendExtensionTools({
  spaceId,
  paths,
  services,
  requireSpace,
  runV1,
  successResult,
  errorResult,
  badRequest,
  ENVELOPE_OUTPUT_SHAPE,
  READ_ONLY,
  WRITE,
  DESTRUCTIVE
}) {
  const tools = [];

  // ───────────────── 工作空间管理域（space） ─────────────────

  tools.push({
    name: "gmp_space_list",
    title: "[只读] 列出全部工作空间",
    description: "[只读] 列出平台所有工作空间及其 ID、名称、归属与最近访问时间，同时标出当前 MCP 请求生效的工作空间。",
    inputSchema: {},
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async () => {
      try {
        if (typeof services?.listSpaces === "function") {
          const data = await services.listSpaces(spaceId);
          return successResult(data);
        }
        return successResult({
          current: spaceId ?? "",
          spaces: spaceId ? [{ id: spaceId, name: spaceId }] : []
        });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_space_create",
    title: "[写操作] 新建工作空间",
    description: "[写操作] 在平台中创建一个新的独立工作空间（隔离方案树、模型、图元库与配置）。重名或非法名称将报错。",
    inputSchema: {
      name: z.string().min(1).describe("新工作空间名称（不能与已有空间重名）。"),
      owner: z.string().optional().describe("可选的空间归属用户名。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: WRITE,
    handler: async (args) => {
      if (typeof services?.createSpace !== "function") {
        return errorResult("not-implemented", "当前 MCP 运行上下文未注入工作空间管理服务。");
      }
      try {
        const space = await services.createSpace({ name: args.name, owner: args.owner });
        return successResult({ space });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_space_rename",
    title: "[写操作] 重命名工作空间",
    description: "[写操作] 修改指定工作空间的显示名称（不改变其内部空间 ID 与数据目录）。",
    inputSchema: {
      id: z.string().min(1).describe("目标工作空间 ID（如从 gmp_space_list 获取）。"),
      name: z.string().min(1).describe("新的工作空间名称。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: WRITE,
    handler: async (args) => {
      if (typeof services?.renameSpace !== "function") {
        return errorResult("not-implemented", "当前 MCP 运行上下文未注入工作空间管理服务。");
      }
      try {
        await services.renameSpace({ id: args.id, name: args.name });
        return successResult({ id: args.id, name: args.name, renamed: true });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_space_delete",
    title: "[高危/破坏性] 删除工作空间",
    description: "[高危/破坏性] 永久删除指定非默认工作空间及其下全部方案、模型与配置数据（不可撤销；default 空间不可删除）。",
    inputSchema: {
      id: z.string().min(1).describe("要永久删除的工作空间 ID（不能为 default）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: DESTRUCTIVE,
    handler: async (args) => {
      if (typeof services?.deleteSpace !== "function") {
        return errorResult("not-implemented", "当前 MCP 运行上下文未注入工作空间管理服务。");
      }
      try {
        await services.deleteSpace({ id: args.id });
        return successResult({ id: args.id, deleted: true });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_space_export_artifacts",
    title: "[只读] 导出整个空间的 E/SVG 派生压缩包",
    description:
      "[只读] 实时生成当前工作空间全部模型的 E 文件与 SVG 打包为 ZIP（二进制资源）。eMode=per-model 按单模型分别生成 E，eMode=merged 按模型类型合并输出全网 E。",
    inputSchema: {
      eMode: z.enum(["per-model", "merged"]).optional().describe("E 文件组织模式：per-model（默认）或 merged（合并）。"),
      templateName: PREDEFINED_TEMPLATE_NAMES.optional().describe("可选的预定义 E 文件模板名。")
    },
    // 二进制响应不声明 outputSchema
    annotations: READ_ONLY,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      return runV1(
        handleV1SpaceArtifactExport,
        {
          method: "GET",
          path: "/v1/spaces/export-artifacts",
          query: {
            eMode: args.eMode,
            template: args.templateName
          },
          paths,
          spaceId
        },
        { binary: true, asImage: false, mimeType: "application/zip" }
      );
    }
  });

  // ───────────────── 批量模型与全网合并导出域（batch） ─────────────────

  tools.push({
    name: "gmp_batch_export_models",
    title: "[只读] 批量导出模型与全网合并 E 文件",
    description:
      "[只读] 按空间（scope=space）、方案（scope=scheme）或单模型（scope=model）一次性批量导出 JSON/SVG/CIM/E。支持 includeAssociatedModels 自动扩展跨模型关联项，支持 mergeE=true 按模型类型合并全网 E 文件。",
    inputSchema: {
      scope: z.enum(["space", "scheme", "model"]).optional().describe("导出范围：space（默认）、scheme 或 model。"),
      schemeId: SCHEME_ID.optional().describe("方案 ID（scope=scheme 或 scope=model 时可用）。"),
      schemePath: SCHEME_PATH.optional().describe("方案路径数组（scope=scheme 或 scope=model 时可用）。"),
      modelId: z.number().int().positive().optional().describe("模型稳定序号 idx（scope=model 时可用）。"),
      name: z.string().min(1).optional().describe("模型名称（scope=model 且按方案定位时必填）。"),
      includeDescendants: z.boolean().optional().describe("scope=scheme 时是否包含子方案（默认 true）。"),
      includeAssociatedModels: z.boolean().optional().describe("是否自动沿跨模型关联/全局线路扩展关联模型（默认 false）。"),
      formats: z
        .array(z.enum(["json", "svg", "cim", "e"]))
        .min(1)
        .optional()
        .describe("导出格式列表，默认全部 [\"json\",\"svg\",\"cim\",\"e\"]。"),
      encoding: z.enum(["utf-8", "gbk"]).optional().describe("文本编码（默认 utf-8）。"),
      mergeE: z.boolean().optional().describe("是否按模型类型合并全网 E 文件（须包含 e 格式）。"),
      templateName: PREDEFINED_TEMPLATE_NAMES.optional().describe("预定义 E 模板名（仅 formats 含 e 时可用）。"),
      colorMode: z.enum(["energy", "voltage"]).optional().describe("SVG 配色模式（仅 formats 含 svg 时可用）。"),
      strict: z.boolean().optional().describe("CIM 严格校验开关（仅 formats 含 cim 时可用）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      const query = {
        scope: args.scope,
        schemeId: args.schemeId,
        schemePath: args.schemePath ? JSON.stringify(args.schemePath) : undefined,
        modelId: args.modelId,
        name: args.name,
        includeDescendants: args.includeDescendants,
        includeAssociatedModels: args.includeAssociatedModels,
        formats: args.formats ? args.formats.join(",") : undefined,
        encoding: args.encoding,
        mergeE: args.mergeE,
        template: args.templateName,
        colorMode: args.colorMode,
        strict: args.strict
      };
      return runV1(handleV1BatchModelExport, {
        method: "GET",
        path: "/v1/models/export",
        query,
        paths,
        spaceId
      });
    }
  });

  // ───────────────── 离线方案与模型 CRUD 域（offline，无需前端在线） ─────────────────

  tools.push({
    name: "gmp_offline_upsert_scheme",
    title: "[写操作] 离线新建或重命名方案",
    description: "[写操作] 无需前端浏览器在线，直接在服务端磁盘新建或重命名当前空间的方案目录（支持多级子方案路径）。",
    inputSchema: {
      schemePath: SCHEME_PATH.min(1).describe("目标方案路径数组（非空）。"),
      previousSchemePath: SCHEME_PATH.min(1).optional().describe("重命名/移动时的原方案路径数组；新建时省略。"),
      schemeId: SCHEME_ID.optional().describe("可选的已有方案 ID（用于显式重命名指定方案）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: WRITE,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      try {
        const before = await services?.snapshotSavedModels?.(paths);
        const schemeId = await saveSchemeRecordDirectory({
          schemePath: args.schemePath,
          previousSchemePath: args.previousSchemePath,
          schemeId: args.schemeId,
          paths
        });
        await services?.notifySchemesChanged?.(spaceId, paths, before);
        return successResult({
          schemeId,
          schemePath: args.schemePath,
          savedAt: new Date().toISOString()
        });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_offline_delete_scheme",
    title: "[高危/破坏性] 离线删除方案及下属模型",
    description: "[高危/破坏性] 无需前端在线，永久删除当前空间中指定方案目录及其下全部子方案和模型文件（不可撤销）。",
    inputSchema: {
      schemePath: SCHEME_PATH.min(1).optional().describe("要删除的方案路径数组（与 schemeId 二选一或同时提供）。"),
      schemeId: SCHEME_ID.optional().describe("要删除的方案 ID（与 schemePath 二选一或同时提供）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: DESTRUCTIVE,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      if (args.schemeId === undefined && (!Array.isArray(args.schemePath) || args.schemePath.length === 0)) {
        return badRequest("必须提供 schemeId 或 schemePath 之一。");
      }
      try {
        const before = await services?.snapshotSavedModels?.(paths);
        await deleteSchemeRecordDirectory({
          schemePath: args.schemePath,
          schemeId: args.schemeId,
          paths
        });
        await services?.notifySchemesChanged?.(spaceId, paths, before);
        return successResult({
          deleted: true,
          schemeId: args.schemeId ?? null,
          schemePath: args.schemePath ?? null,
          deletedAt: new Date().toISOString()
        });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_offline_save_model",
    title: "[写操作] 离线新建或覆盖保存模型 JSON",
    description:
      "[写操作] 无需前端浏览器在线，直接向指定方案写入或覆写保存一份模型 JSON（自动归一化并分配稳定模型序号 idx）。传 previousName 可实现重命名保存。",
    inputSchema: {
      schemePath: SCHEME_PATH.min(1).optional().describe("目标方案路径数组（与 schemeId 至少提供一个）。"),
      schemeId: SCHEME_ID.optional().describe("目标方案 ID（与 schemePath 至少提供一个）。"),
      name: z.string().min(1).describe("模型名称。"),
      previousName: z.string().min(1).optional().describe("重命名模型时的原名称。"),
      project: z.record(z.string(), z.unknown()).describe("完整的模型 JSON 对象（含 name、modelType、nodes、edges 等字段）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: WRITE,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      if (args.schemeId === undefined && (!Array.isArray(args.schemePath) || args.schemePath.length === 0)) {
        return badRequest("必须提供 schemeId 或 schemePath 之一。");
      }
      try {
        const savedRecord = await saveSchemeProjectRecord({
          schemePath: args.schemePath,
          schemeId: args.schemeId,
          record: {
            name: args.name,
            updatedAt: new Date().toISOString(),
            project: { ...args.project, name: args.name }
          },
          previousName: args.previousName,
          paths
        });
        const resolvedSchemePath = await resolveSchemePathForSelector({
          schemePath: args.schemePath,
          schemeId: args.schemeId,
          paths
        });
        await services?.notifySavedModelChange?.({
          spaceId,
          schemePath: resolvedSchemePath,
          record: savedRecord,
          paths
        });
        return successResult({
          schemePath: resolvedSchemePath,
          name: savedRecord.name,
          modelId: Number(savedRecord?.project?.idx ?? 0) || null,
          updatedAt: savedRecord.updatedAt,
          nodeCount: Array.isArray(savedRecord?.project?.nodes) ? savedRecord.project.nodes.length : 0,
          edgeCount: Array.isArray(savedRecord?.project?.edges) ? savedRecord.project.edges.length : 0
        });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_offline_delete_model",
    title: "[高危/破坏性] 离线删除已保存模型",
    description: "[高危/破坏性] 无需前端在线，永久删除当前空间指定方案下的单个已保存模型文件（不可撤销）。",
    inputSchema: {
      schemePath: SCHEME_PATH.min(1).optional().describe("所属方案路径数组（与 schemeId 至少提供一个）。"),
      schemeId: SCHEME_ID.optional().describe("所属方案 ID（与 schemePath 至少提供一个）。"),
      name: z.string().min(1).describe("要删除的模型名称。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: DESTRUCTIVE,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      if (args.schemeId === undefined && (!Array.isArray(args.schemePath) || args.schemePath.length === 0)) {
        return badRequest("必须提供 schemeId 或 schemePath 之一。");
      }
      try {
        const resolvedSchemePath = await resolveSchemePathForSelector({
          schemePath: args.schemePath,
          schemeId: args.schemeId,
          paths
        });
        const existing = await readSchemeProjectRecord({
          paths,
          schemePath: resolvedSchemePath,
          name: args.name
        });
        if (!existing) {
          return errorResult("not-found", `模型“${args.name}”不存在。`);
        }
        await deleteSchemeProjectRecord({
          schemePath: resolvedSchemePath,
          schemeId: args.schemeId,
          name: args.name,
          paths
        });
        if (existing?.project?.idx) {
          services?.notifyModelRemoved?.(spaceId, existing.project.idx);
        }
        return successResult({
          deleted: true,
          schemePath: resolvedSchemePath,
          name: args.name,
          deletedAt: new Date().toISOString()
        });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  // ───────────────── 全局线路注册表域（global_line） ─────────────────

  tools.push({
    name: "gmp_global_line_list",
    title: "[只读] 列出跨模型全局线路",
    description: "[只读] 查询当前空间全局线路注册表中的全部跨模型线路记录、端点槽位及关联模型。",
    inputSchema: {},
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async () => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      try {
        const records = await readGlobalLineRecords({ paths });
        return successResult({ count: records.length, records });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_global_line_update",
    title: "[写操作] 更新全局线路记录参数",
    description: "[写操作] 更新全局线路注册表中已有跨模型线路的名称、公共电气参数或版本信息（复用 /webgrp/global-lines/record）。",
    inputSchema: {
      payload: z.record(z.string(), z.unknown()).describe("与 PUT /webgrp/global-lines/record 同形的更新载荷（含 globalLineId 等字段）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: WRITE,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      try {
        const record = await getGlobalLineRegistry({ paths }).update(args.payload);
        return successResult({ record });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_global_line_delete_empty",
    title: "[高危/破坏性] 删除无端点的空全局线路记录",
    description: "[高危/破坏性] 从全局线路注册表中永久移除已无任何模型端点的空线路记录（若仍有挂载端点会被拒绝）。",
    inputSchema: {
      globalLineId: z.string().min(1).describe("全局线路 ID（可从 gmp_global_line_list 获取）。"),
      version: z.number().int().nonnegative().optional().describe("可选的乐观锁版本号。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: DESTRUCTIVE,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      try {
        const record = await getGlobalLineRegistry({ paths }).deleteEmpty({
          globalLineId: args.globalLineId,
          ...(args.version !== undefined ? { version: args.version } : {})
        });
        return successResult({ deleted: true, record });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  // ───────────────── 配置与界面定制域（config） ─────────────────

  tools.push({
    name: "gmp_config_get_color",
    title: "[只读] 读取空间配色配置",
    description: "[只读] 读取当前工作空间的能量/电压配色方案与默认配色模式。",
    inputSchema: {},
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async () => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      try {
        return successResult(await readColorConfig({ paths }));
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_config_update_color",
    title: "[写操作] 更新空间配色配置",
    description: "[写操作] 保存当前工作空间的能量/电压配色配置（建议先调 gmp_config_get_color 读取现状后再修改保存）。",
    inputSchema: {
      config: z.record(z.string(), z.unknown()).describe("配色配置对象（与 PUT /webgrp/color-config 同形）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: WRITE,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      try {
        return successResult(await writeColorConfig(args.config, { paths }));
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_config_get_measurement",
    title: "[只读] 读取空间动态量测配置",
    description: "[只读] 读取当前工作空间的动态量测类型定义、默认展示样式与各设备默认测点模板。",
    inputSchema: {},
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async () => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      try {
        return successResult(await readMeasurementConfig({ paths }));
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_config_update_measurement",
    title: "[写操作] 更新空间动态量测配置",
    description: "[写操作] 保存当前工作空间的动态量测配置（建议先调 gmp_config_get_measurement 读取现状后再修改）。",
    inputSchema: {
      config: z.record(z.string(), z.unknown()).describe("量测配置对象（与 PUT /webgrp/measurement-config 同形）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: WRITE,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      try {
        return successResult(await writeMeasurementConfig(args.config, { paths }));
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_config_get_interface",
    title: "[只读] 读取界面定制与图元库显示范围",
    description: "[只读] 读取平台界面定制配置（顶栏按钮显隐、页面模块显隐、以及图元库可见类别/图元范围）。",
    inputSchema: {},
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async () => {
      try {
        const config = typeof services?.readInterfaceCustomization === "function"
          ? await services.readInterfaceCustomization()
          : await readInterfaceCustomizationConfig();
        return successResult(config);
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_config_update_interface",
    title: "[写操作] 更新界面定制与图元库显示范围",
    description: "[写操作] 写入平台界面定制配置（如控制顶栏按钮、侧边栏模块、或开启/隐藏直流/氢能/热能/静态图元库显示范围）。",
    inputSchema: {
      config: z.record(z.string(), z.unknown()).describe("界面定制配置对象（与 PUT /webgrp/interface-customization 同形）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: WRITE,
    handler: async (args) => {
      try {
        const saved = typeof services?.writeInterfaceCustomization === "function"
          ? await services.writeInterfaceCustomization(args.config)
          : await writeInterfaceCustomizationConfig(args.config);
        return successResult(saved);
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  // ───────────────── 图元符号导出与联调接收域（symbol / receive） ─────────────────

  tools.push({
    name: "gmp_symbol_export_svg",
    title: "[只读] 按图元类型批量导出 SVG Symbol 集合",
    description: "[只读] 根据图元 kind 列表，使用当前空间图元库配置导出包含全部所选图元 `<symbol>` 定义的组合 SVG。",
    inputSchema: {
      kinds: z.array(z.string().min(1)).min(1).describe('要导出的图元 kind 列表，例如 ["ACLoad","ACBus"]。')
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async (args) => {
      const spaceError = requireSpace();
      if (spaceError) return spaceError;
      try {
        const result = await renderSymbolExportSvg({ kinds: args.kinds, paths });
        if (result.error) {
          const code = result.error.code === "template-not-found" ? "not-found" : "bad-request";
          return errorResult(code, result.error.message);
        }
        return successResult({
          fileName: result.fileName,
          symbolCount: result.symbolCount,
          exportedKinds: result.exportedKinds,
          skippedKinds: result.skippedKinds,
          missingKinds: result.missingKinds,
          svg: result.svg
        });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_receive_get_records",
    title: "[只读] 查看联调接收端历史摘要",
    description: "[只读] 查看内置 /webgrp/v1/receive 联调接收端最近接收到的模型转发记录（常与 gmp_send_model 配合自测）。",
    inputSchema: {},
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async () =>
      runV1(handleV1ReceiveGet, {
        method: "GET",
        path: "/v1/receive",
        paths,
        spaceId
      })
  });

  tools.push({
    name: "gmp_receive_clear_records",
    title: "[高危/破坏性] 清空联调接收端记录",
    description: "[高危/破坏性] 清空内置 /webgrp/v1/receive 联调接收端内存中的历史接收摘要。",
    inputSchema: {},
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: DESTRUCTIVE,
    handler: async () =>
      runV1(handleV1ReceiveDelete, {
        method: "DELETE",
        path: "/v1/receive",
        paths,
        spaceId
      })
  });

  // ───────────────── 按天运行日志文件治理域（runtime_log） ─────────────────

  tools.push({
    name: "gmp_runtime_log_list_files",
    title: "[只读] 列出按天运行日志文件",
    description: "[只读] 列出按天滚动存储的运行日志文件（.log），支持按日期（YYYY-MM-DD）与文件名关键词过滤。",
    inputSchema: {
      date: z.string().optional().describe("可选日期过滤（格式 YYYY-MM-DD）。"),
      filename: z.string().optional().describe("可选文件名关键词过滤。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async (args) => {
      try {
        const data = getRuntimeLogger().listFiles({
          dateStr: args.date ?? "",
          nameFilter: args.filename ?? ""
        });
        return successResult(data);
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_runtime_log_query_content",
    title: "[只读] 查询按天运行日志内容",
    description:
      "[只读] 查询按天运行日志文件（.log）内容，支持按日期、文件名、关键字、级别（INFO/WARNING/ERROR/DEBUG）、类型与条数上限过滤。",
    inputSchema: {
      date: z.string().optional().describe("可选日期过滤（格式 YYYY-MM-DD）。"),
      filename: z.string().optional().describe("可选日志文件名（精确 .log 文件名或文件名关键词）。"),
      keyword: z.string().optional().describe("可选日志内容关键字过滤。"),
      level: z.enum(["INFO", "WARNING", "ERROR", "DEBUG"]).optional().describe("可选日志级别过滤。"),
      logType: z.string().optional().describe("可选日志分类过滤（如 topology / server / ws）。"),
      limit: z.number().int().min(1).max(5000).optional().describe("返回条数上限（1-5000，默认 200）。"),
      order: z.enum(["desc", "asc"]).optional().describe("排序方向：desc=最新在前（默认），asc=时间正序。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async (args) => {
      try {
        const rawFilename = String(args.filename ?? "").trim();
        const isExactFile = rawFilename.toLowerCase().endsWith(".log");
        const data = getRuntimeLogger().readLogs({
          fileName: isExactFile ? rawFilename : "",
          dateStr: args.date ?? "",
          nameFilter: isExactFile ? "" : rawFilename,
          level: args.level ?? "",
          logType: args.logType ?? "",
          keyword: args.keyword ?? "",
          limit: args.limit ?? 200,
          order: args.order ?? "desc"
        });
        return successResult(data);
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_runtime_log_get_retention",
    title: "[只读] 获取运行日志保留策略",
    description: "[只读] 获取按天运行日志文件的当前保留天数策略与日志目录配置。",
    inputSchema: {},
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: READ_ONLY,
    handler: async () => {
      try {
        return successResult(getRuntimeLogger().getConfig());
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  tools.push({
    name: "gmp_runtime_log_set_retention",
    title: "[写操作] 设置运行日志保留天数并清理",
    description: "[写操作] 设置按天运行日志文件的保留天数（1..3650）并立即清理过期日志文件。",
    inputSchema: {
      retention_days: z.number().int().min(1).max(3650).describe("运行日志保留天数（1 到 3650 之间的整数）。")
    },
    outputSchema: ENVELOPE_OUTPUT_SHAPE,
    annotations: WRITE,
    handler: async (args) => {
      try {
        const rlog = getRuntimeLogger();
        const saved = rlog.setRetentionDays(args.retention_days);
        const cleanup = rlog.cleanupExpired({ force: true });
        return successResult({
          ...saved,
          removed_files: cleanup.removed_files ?? 0,
          freed_bytes: cleanup.freed_bytes ?? 0,
          cleanup
        });
      } catch (error) {
        const mapped = mapThrownError(error);
        return errorResult(mapped.code, mapped.message);
      }
    }
  });

  return tools;
}
