export * from "../export/svg";
import { buildSvgDocument, nodeGeometryTransform, setSvgImageAssetsReader } from "../export/svg";
// 分类库名归一化单源在 Node 直载的纯模块（原此处另有一份实现）
import { normalizeCategoryLibraryName } from "../export/device-definition-shared";
import { normalizeElectricFlowSettings } from "../export/electric-flow-markup";
import { memo, MouseEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { createIdleTaskScheduler, createSerialLatestAsyncRunner } from "../lib/rafCoalescer";
import { apiPath } from "../config";
import { normalizeCanvasThemeMode, migrateLegacyCanvasBackground, type CanvasThemeMode } from "../canvasTheme";
import { Select, Input, Button, type InputRef } from "antd";
import {
  componentLibraryDefinitionFromMetadata,
  resolveComponentLibraryClassMetadata
} from "../componentLibraryMetadata";
import { normalizeDeviceMeasurementDefinitions } from "../measurementDefinitionTypes";
import { WindowCloseButton } from "../WindowCloseButton";
import { normalizeSymbolExportSchemes, symbolExportFileName, standaloneSymbolsZipFileName, buildStandaloneSymbolExport, buildSymbolExportSvg, STANDALONE_SCHEMA_FILE_NAME, summarizeKindList, type StandaloneSymbolExportResult, type SymbolExportBuildResult, type SymbolExportSchemaEntry, type SymbolExportScheme, type SymbolExportSchemesPayload } from "../symbolExportSvg";
import { strToU8, zipSync } from "fflate";
// 单模板正文的单一实现，与后端 /webgrp/symbol-export 同源（导出已本地生成，不再 POST 后端）。
import { buildDeviceTemplateIconSvg as buildTemplateIconSvg } from "../export/device-template-icon";
// 读取自定义元件库清单的**入参**形状：本体 CustomComponentLibraryDefinition 把
// categoryLibraryName 声明为必填，而 SymbolExportDialog 侧的
// CustomComponentLibraryDefinitionLike 是可选。取两者交集（只留 name 必填），
// 这样两类调用方都能直接传，无需各自转换。
type CustomComponentLibraryRef = {
  name: string;
  label?: string;
  categoryLibraryName?: string;
  derivedFromComponentLibrary?: string;
  isDerivedComponentLibrary?: boolean;
};

import type {
  BackendColorConfigResponse,
  BackendDeviceLibraryResponse,
  BackendMeasurementConfigResponse,
  BackendProjectLoadResponse,
  BackendProjectSaveResponse,
  BackendSchemeArchiveImportResponse,
  BackendSchemesResponse,
  CategoryLibrary,
  CategoryLibraryComponentLibraryGroup,
  CustomComponentLibraryDefinition,
  CustomComponentTreeSelection,
  DeviceLibraryDialogKind,
  DeviceLibraryPersistencePayload,
  FloatingDialogLayout,
  GraphTemplate,
  ImageAsset,
  ImageFolder,
  NodeDoubleClickDialogKind,
  NodeDoubleClickDialogLayout,
  RenderViewportBounds,
  ScaleHandleConfig,
  SmartAlignmentAnchorMap
} from "./appCoreCanvasUtilities";

import {
  Download,
  FileInput,
  Copy,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Save,
  ScanSearch,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { cloneEdgeEditablePoints, calculateNodeVisualBounds,
  templateDerivedComponentLibraryInfo,
  createSavedScheme,
  createNodeFromTemplate,
  ALLOW_RESIZE_TRANSFORM_PARAM,
  DEFAULT_COLOR_PALETTE,
  DEFAULT_CUSTOM_CANVAS_THEME,
  DEVICE_LIBRARY,
  getNodeScaleX,
  getNodeScaleY,
  getTerminalDisplayColor,
  isRoutableLineDeviceKind,
  formatRatioParameterDisplayValue,
  findSavedProjectRecordInSchemes,
  hydrateSavedSchemeRuntimeIds,
  getRouteEndpointNormal,
  getTerminalPoint,
  normalizeProjectLayers,
  normalizeModelGroups,
  defaultAllowsResizeTransformForKind,
  templateDefinitionIsReadonly,
  normalizeSavedProjectRecordNames,
  normalizeRatioParameterInputValue,
  normalizeDeviceStateDefinitions,
  normalizeRunStatParameterDefinition,
  normalizeRunStatValue,
  RUN_STAT_ENUM_OPTIONS,
  RUN_STAT_ENUM_VALUES,
  savedProjectRecordNameKey,
  normalizeColorPalette,
  normalizeCustomCanvasTheme,
  stripSavedSchemeRuntimeIds,
  isBusNode,
  isStaticButtonCapableNode,
  isStaticNode,
  isEndpointContainerKind,
  isLegacyContainerKind,
  switchingDeviceUsesClosedStatus,
  type DeviceKind,
  type DeviceParameterDefinition,
  type DeviceParameterEnumOption,
  type DeviceParameterEnumValueType,
  type DeviceParameterValueType,
  type DeviceTemplate,
  type DeviceTemplateDefinitionOverride,
  type Edge,
  type ModelNode,
  type ModelGroup,
  type Point,
  type ProjectFile,
  type ColorPalette,
  type CustomCanvasThemeConfig,
  type CustomCanvasThemeInput,
  type ColorDisplayMode,
  type Topology,
  type ContainerTerminalAssociationValue,
  type ContainerTerminalRole,
  type TerminalType,
  type TopologyValidationError,
  normalizeLegacyGasQuantityDeviceParams,
  terminalRenderLocalPoint,
  terminalStubSegment,
  terminalStubStrokeWidth,
  type PersistedSavedSchemeRecord,
  type SavedSchemeRecord,
  type SavedProjectRecord,
  getSafeNodeScaleX,
  getSafeNodeScaleY,
  normalizeDeviceEnglishName } from "../model";
// 气量/SOC 字段名归一单源（收敛自本文件与 model-eexport.ts 的两份逐字相同副本）。
// 单源落在 model-eexport.ts：它被 server/eFileExport.mjs 以 Node 原生方式直载，
// 不能反向依赖本 .tsx（会拖入 React/antd）。
import { normalizeGasQuantityFieldName } from "../model-eexport";
import {
  canvasClipboardBounds,
  type CanvasClipboard,
} from "../selectionActions";
import {
  atLeastOneNumber,
  clampNumber,
} from "../canvasViewport";
import {
  normalizeSidePanelMode,
  type SidePanelMode,
} from "../sidePanelVisibility";
import {
  DEFAULT_MEASUREMENT_CONFIG,
  normalizeMeasurementConfig,
  type PlatformMeasurementConfig,
} from "../measurements";
import type { UserCustomizationDomain } from "../userCustomizations";
import {
  degreesToRadians
} from "../formatUtils";
import {
  saveLazyBlobFile,
  type SavedExportFile
} from "../fileIO";
import {
  svgStrokeDashArray,
  escapeXml,
  formatSvgNumber,
  isImageDataUrl,
  imageArrayBufferToDataUrl,
  decodeSvgImageSource,
} from "../svgUtils";
import {
  BufferedTextInput,
} from "../components/InputComponents";
import { MemoDeviceGlyph } from "../DeviceGlyph";
import { resolveTemplateComponentLibrary, isReservedDeviceDefinitionParamName, projectCustomDeviceTerminalAnchorToBoundary, createDefaultCustomDeviceTerminalAnchors, normalizeDeviceDefinitionOwnership, normalizeSharedDeviceDefinitionOverrides, concreteDeviceTemplateForStorage, customDeviceImageWithTerminalConnectors,  } from "../customDeviceUtils";
import { rotatePointAround, terminalColor, DEFAULT_CANVAS_BACKGROUND, NODE_DOUBLE_CLICK_DIALOG_DEFAULT_WIDTH, NODE_DOUBLE_CLICK_DIALOG_DEFAULT_HEIGHT, NODE_DOUBLE_CLICK_DIALOG_MIN_WIDTH, NODE_DOUBLE_CLICK_DIALOG_MIN_HEIGHT, NODE_DOUBLE_CLICK_DIALOG_MARGIN, DEVICE_LIBRARY_DIALOG_CONFIG, DEFAULT_POWER_UNIT, DEFAULT_VOLTAGE_UNIT, DEFAULT_CURRENT_UNIT, DEFAULT_POWER_BASE_VALUE, E_SECTION_OPTIONS, COMPONENT_LIBRARY_LABELS, DEFAULT_CATEGORY_LIBRARIES, PROTECTED_CATEGORY_LIBRARIES, ENERGY_COLOR_ROWS, DEVICE_TYPE_NAME_PATTERN, MAX_CUSTOM_DEVICE_TERMINALS, TERMINAL_TYPE_OPTIONS, PARAM_VALUE_TYPE_OPTIONS, CUSTOM_DEVICE_LIBRARY_STORAGE_KEY, LEGACY_CUSTOM_CATEGORY_LIBRARIES_STORAGE_KEY, CUSTOM_CATEGORY_LIBRARIES_STORAGE_KEY, LEGACY_CUSTOM_COMPONENT_LIBRARIES_STORAGE_KEY, CUSTOM_COMPONENT_LIBRARIES_STORAGE_KEY, DEVICE_DEFINITION_OVERRIDES_STORAGE_KEY, CUSTOM_GRAPH_TEMPLATE_TYPES_STORAGE_KEY, CUSTOM_GRAPH_TEMPLATES_STORAGE_KEY, COLOR_DISPLAY_MODE_STORAGE_KEY, COLOR_PALETTE_STORAGE_KEY, CANVAS_THEME_STORAGE_KEY, CUSTOM_CANVAS_THEME_STORAGE_KEY, MEASUREMENT_CONFIG_STORAGE_KEY, DEFAULT_GRAPH_TEMPLATE_TYPES, mergeRenderViewportBounds, normalizeSavedProjectIndexes, normalizeSavedSchemeIndexes, readImageAssets, backendErrorMessage, fetchBackendJson, backendJsonRequest,  } from "./appCoreCanvasUtilities";

// SVG 图片资产读取器注入：原先夹在 import 语句之间靠 ESM 提升才不炸，移到 import 区之后（readImageAssets 来自上一条 import）
setSvgImageAssetsReader(readImageAssets);

export function normalizeProjectForBackend(project: ProjectFile): ProjectFile {
  const projectBackground =
    project.canvasBackgroundImageAssetId && typeof project.canvasBackgroundImage === "string" && project.canvasBackgroundImage.startsWith("data:")
      ? apiPath(`/images/${project.canvasBackgroundImageAssetId}`)
      : project.canvasBackgroundImage;
  return {
    ...project,
    // 走主题：存量工程里落盘的浅色默认底色（#f1f5f9）迁移为空值，
    // 让画布底色交回主题（浅色纯白 / 深色纯黑），否则深色模式下永远是浅灰。
    canvasBackgroundColor: migrateLegacyCanvasBackground(project.canvasBackgroundColor),
    canvasBackgroundImage: projectBackground,
    // 电流流水线默认关：存量模型 / 手工 JSON 里没有这个键，落盘时补成 false，
    // 服务端 normalizeProjectForStorage 是展开透传（不校验未知顶层键），原样带过去。
    electricFlowVisible: project.electricFlowVisible ?? false,
    // 外观设置：缺省补默认四项；服务端 normalizeProjectForStorage 展开透传原样带过去。
    electricFlowSettings: normalizeElectricFlowSettings(project.electricFlowSettings),
    powerUnit: project.powerUnit ?? DEFAULT_POWER_UNIT,
    voltageUnit: project.voltageUnit ?? DEFAULT_VOLTAGE_UNIT,
    currentUnit: project.currentUnit ?? DEFAULT_CURRENT_UNIT,
    powerBaseValue:
      typeof project.powerBaseValue === "number" && Number.isFinite(project.powerBaseValue)
        ? project.powerBaseValue
        : DEFAULT_POWER_BASE_VALUE,
    subcontrolarea: project.subcontrolarea ?? "默认区域",
    // 类型写的是 ModelType（不含空串），运行期缺省确实是空串：全部 55 处读取都按假值
    // 判断「未设类型」，行为与 undefined 一致。放宽 ModelType 会波及所有读取点，不划算。
    modelType: (project.modelType ?? "") as ProjectFile["modelType"],
    substation: project.substation ?? "",
    feeder: project.feeder ?? "",
    taiqu: project.taiqu ?? "",
    nodes: project.nodes.map((node) => {
      const assetId = node.params.backgroundImageAssetId;
      const backgroundImage = node.params.backgroundImage;
      const params: Record<string, string> =
        assetId && typeof backgroundImage === "string" && backgroundImage.startsWith("data:")
          ? { ...node.params, backgroundImage: apiPath(`/images/${assetId}`) }
          : { ...node.params };
      if (params.foregroundImageAssetId && typeof params.foregroundImage === "string" && params.foregroundImage.startsWith("data:")) {
        params.foregroundImage = apiPath(`/images/${params.foregroundImageAssetId}`);
      }
      return {
        ...node,
        params,
        terminals: node.terminals.map((terminal) => ({ ...terminal, anchor: { ...terminal.anchor } }))
      };
    }),
    edges: project.edges.map((edge) => ({
      ...edge,
      ...cloneEdgeEditablePoints(edge),
      routePoints: edge.routePoints?.map((point) => ({ ...point }))
    })),
    groups: normalizeModelGroups(project.groups, project.nodes, project.edges)
  };
}

export function normalizeSchemesForBackendRuntime(schemes: SavedSchemeRecord[]): SavedSchemeRecord[] {
  return schemes.map((scheme) => ({
    ...scheme,
    projects: normalizeSavedProjectRecordNames(
      scheme.projects.map((project) => ({
        ...project,
        project: normalizeProjectForBackend(project.project)
      }))
    ),
    children: Array.isArray(scheme.children) ? normalizeSchemesForBackendRuntime(scheme.children) : []
  }));
}

export function normalizeSchemesForBackend(schemes: SavedSchemeRecord[]): PersistedSavedSchemeRecord[] {
  return stripSavedSchemeRuntimeIds(normalizeSchemesForBackendRuntime(schemes));
}

export function serializeSchemesForStorage(schemes: SavedSchemeRecord[]) {
  return JSON.stringify(normalizeSchemesForBackend(schemes));
}

export function findProjectRecordInSchemes(
  schemes: SavedSchemeRecord[],
  projectId: string,
  preferredSchemeId = ""
): { scheme: SavedSchemeRecord; project: SavedProjectRecord } | null {
  return findSavedProjectRecordInSchemes(schemes, projectId, preferredSchemeId);
}

export function findProjectRecordByNameInScheme(
  scheme: SavedSchemeRecord | undefined,
  projectName: string
): SavedProjectRecord | null {
  if (!scheme) {
    return null;
  }
  const key = savedProjectRecordNameKey(projectName);
  return scheme.projects.find((project) => savedProjectRecordNameKey(project.name) === key) ?? null;
}

export const clonePoint = (point: Point): Point => ({ x: point.x, y: point.y });

export function cloneNodesForUndo(sourceNodes: ModelNode[]): ModelNode[] {
  return sourceNodes.map((node) => ({
    ...node,
    position: clonePoint(node.position),
    size: { ...node.size },
    terminals: node.terminals.map((terminal) => ({ ...terminal, anchor: clonePoint(terminal.anchor) })),
    params: { ...node.params }
  }));
}

export function cloneEdgesForUndo(sourceEdges: Edge[]): Edge[] {
  return sourceEdges.map((edge) => ({
    ...edge,
    sourcePoint: edge.sourcePoint ? clonePoint(edge.sourcePoint) : undefined,
    targetPoint: edge.targetPoint ? clonePoint(edge.targetPoint) : undefined,
    manualPoints: edge.manualPoints?.map(clonePoint),
    routePoints: edge.routePoints?.map(clonePoint)
  }));
}

export function cloneGroupsForUndo(sourceGroups: ModelGroup[]): ModelGroup[] {
  return sourceGroups.map((group) => ({
    ...group,
    nodeIds: [...group.nodeIds],
    edgeIds: [...group.edgeIds],
    childGroupIds: group.childGroupIds ? [...group.childGroupIds] : undefined
  }));
}

export function cloneTopologyForUndo(sourceTopology: Topology): Topology {
  return {
    nodes: Object.fromEntries(
      Object.entries(sourceTopology.nodes).map(([id, node]) => [
        id,
        {
          ...node,
          neighbors: [...node.neighbors],
          edgeIds: [...node.edgeIds]
        }
      ])
    ),
    connectedComponents: sourceTopology.connectedComponents.map((component) => [...component])
  };
}

export function cloneTopologyErrorsForUndo(errors: TopologyValidationError[]): TopologyValidationError[] {
  return errors.map((error) => ({ ...error, relatedNodeIds: [...error.relatedNodeIds] }));
}

export function clampCanvasDimension(value: number, min: number, max: number, fallback: number) {
  return Math.round(clampNumber(Number.isFinite(value) ? value : fallback, min, max));
}

export async function fetchBackendSchemes(): Promise<SavedSchemeRecord[]> {
  const payload = await fetchBackendJson<BackendSchemesResponse | SavedSchemeRecord[]>(apiPath("/schemes"), "读取后台方案/模型失败。");
  const schemes = Array.isArray(payload) ? payload : payload && Array.isArray(payload.schemes) ? payload.schemes : null;
  if (!schemes) {
    throw new Error("后台方案/模型响应格式无效，已保留当前模型库。");
  }
  return hydrateSavedSchemeRuntimeIds(schemes.map(normalizeSavedSchemeIndexes));
}

export function schemePathQueryParam(name: string, path: string[]) {
  return `${name}=${encodeURIComponent(JSON.stringify(path))}`;
}

export function savedProjectRecordIsSummary(record: SavedProjectRecord | null | undefined) {
  return Boolean((record?.project as ProjectFile & { __summaryOnly?: boolean } | undefined)?.__summaryOnly);
}

export async function fetchBackendProjectRecord(schemePath: string[], name: string, schemeId?: number): Promise<SavedProjectRecord> {
  const selector = schemeId ? `schemeId=${encodeURIComponent(String(schemeId))}` : schemePathQueryParam("schemePath", schemePath);
  const payload = await fetchBackendJson<BackendProjectLoadResponse>(
    `${apiPath("/schemes/project")}?${selector}&name=${encodeURIComponent(name)}`,
    "读取后台模型失败。"
  );
  if (!payload.project) {
    throw new Error(payload.error || "后台未返回模型数据。");
  }
  return normalizeSavedProjectIndexes(payload.project);
}

export async function downloadBackendSchemeArchive(
  schemePath: string[],
  filename: string,
  onSaved?: (file: SavedExportFile) => void,
  schemeId?: number
): Promise<boolean> {
  return saveLazyBlobFile({
    filename,
    mime: "application/zip",
    description: "方案压缩包",
    extensions: [".zip"],
    pickerId: SCHEME_EXPORT_DIRECTORY_PICKER_ID,
    // 本机另存为：后端写盘后回传查看凭据，导出完成弹框据此给【查看】
    preferNativeDialog: true,
    ...(onSaved ? { onSaved } : {}),
    loadBlob: async () => {
      const selector = schemeId ? `schemeId=${encodeURIComponent(String(schemeId))}` : schemePathQueryParam("schemePath", schemePath);
      const response = await fetch(`${apiPath("/schemes/export")}?${selector}`);
      if (!response.ok) {
        throw new Error(await backendErrorMessage(response, "导出方案压缩包失败。"));
      }
      return response.blob();
    }
  });
}

export async function uploadBackendSchemeArchive(
  file: File,
  parentPath: string[],
  options: { mode?: "check" | "overwrite"; targetName?: string } = {}
): Promise<BackendSchemeArchiveImportResponse> {
  const params = new URLSearchParams({
    parentPath: JSON.stringify(parentPath),
    fileName: file.name,
    mode: options.mode ?? "check"
  });
  if (options.targetName) {
    params.set("targetName", options.targetName);
  }
  const response = await fetch(`${apiPath("/schemes/import")}?${params.toString()}`, {
    method: "POST",
    headers: { "content-type": file.type || "application/zip" },
    body: file
  });
  const payload = (await response.json().catch(() => ({}))) as BackendSchemeArchiveImportResponse;
  if (response.status === 409 && payload.conflict) {
    return { ...payload, conflict: true };
  }
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "导入方案压缩包失败。");
  }
  return payload;
}

export async function saveBackendProjectRecord(schemePath: string[], record: SavedProjectRecord, previousName = "", schemeId?: number): Promise<SavedProjectRecord> {
  if (savedProjectRecordIsSummary(record)) {
    throw new Error(`模型"${record.name}"仍是目录摘要，尚未读取完整内容，不能写回后台。`);
  }
  const normalizedRecord = normalizeSchemesForBackend([createSavedScheme("__single_project__", [record])])[0]?.projects?.[0] ?? record;
  const body = {
    schemePath,
    ...(Number.isSafeInteger(schemeId) && (schemeId as number) > 0 ? { schemeId } : {}),
    previousName,
    record: normalizedRecord
  };
  const payload = await fetchBackendJson<BackendProjectSaveResponse>(
    apiPath("/schemes/project"),
    "保存模型到后台失败。",
    backendJsonRequest("PUT", JSON.stringify(body))
  );
  return payload.project ? { ...normalizeSavedProjectIndexes(payload.project), id: record.id } : record;
}

export async function deleteBackendProjectRecord(schemePath: string[], name: string, schemeId?: number): Promise<void> {
  await fetchBackendJson<{ ok?: boolean }>(
    apiPath("/schemes/project"),
    "删除后台模型失败。",
    backendJsonRequest("DELETE", JSON.stringify({ schemePath, ...(schemeId ? { schemeId } : {}), name }))
  );
}

export async function saveBackendSchemeRecord(schemePath: string[], previousSchemePath?: string[], schemeId?: number): Promise<{ schemeId?: number }> {
  return fetchBackendJson<{ schemeId?: number }>(
    apiPath("/schemes/scheme"),
    "保存方案到后台失败。",
    backendJsonRequest("PUT", JSON.stringify({ schemePath, previousSchemePath, ...(schemeId ? { schemeId } : {}) }))
  );
}

export async function deleteBackendSchemeRecord(schemePath: string[], schemeId?: number): Promise<void> {
  await fetchBackendJson<{ ok?: boolean }>(
    apiPath("/schemes/scheme"),
    "删除后台方案失败。",
    backendJsonRequest("DELETE", JSON.stringify({ schemePath, ...(schemeId ? { schemeId } : {}) }))
  );
}

export function normalizeColorDisplayMode(value?: string): ColorDisplayMode {
  return value === "voltage" ? "voltage" : "energy";
}

export function serializeColorConfigForStorage(
  mode: ColorDisplayMode,
  palette: ColorPalette,
  canvasThemeMode: CanvasThemeMode = "light",
  customTheme: CustomCanvasThemeInput = DEFAULT_CUSTOM_CANVAS_THEME
) {
  return JSON.stringify({
    colorDisplayMode: mode,
    colorPalette: normalizeColorPalette(palette),
    canvasThemeMode: normalizeCanvasThemeMode(canvasThemeMode),
    customTheme: normalizeCustomCanvasTheme(customTheme)
  });
}

export async function fetchBackendColorConfig(): Promise<{
  colorDisplayMode: ColorDisplayMode;
  colorPalette: ColorPalette;
  canvasThemeMode: CanvasThemeMode;
  customTheme: CustomCanvasThemeConfig;
  exists: boolean;
}> {
  const payload = await fetchBackendJson<BackendColorConfigResponse>(apiPath("/color-config"), "读取后台配色配置失败。");
  return {
    colorDisplayMode: normalizeColorDisplayMode(payload.colorDisplayMode),
    colorPalette: normalizeColorPalette(payload.colorPalette),
    canvasThemeMode: normalizeCanvasThemeMode(payload.canvasThemeMode),
    customTheme: normalizeCustomCanvasTheme(payload.customTheme),
    exists: Boolean(payload.exists)
  };
}

const colorConfigSaveRunner = createSerialLatestAsyncRunner<string>(async (normalizedColorConfigPayload) => {
  await fetchBackendJson<{ ok?: boolean }>(
    apiPath("/color-config"),
    "保存配色配置到后台失败。",
    backendJsonRequest("PUT", normalizedColorConfigPayload)
  );
});

export async function saveBackendColorConfigPayload(normalizedColorConfigPayload: string): Promise<void> {
  await colorConfigSaveRunner.run(normalizedColorConfigPayload);
}

export function serializeDeviceLibraryForStorage(payload: DeviceLibraryPersistencePayload) {
  return JSON.stringify(projectDeviceLibraryPersistencePayloadForStorage(payload));
}

export async function fetchBackendDeviceLibrary(): Promise<DeviceLibraryPersistencePayload & {
  exists: boolean;
  needsPersistenceMigration: boolean;
}> {
  const payload = await fetchBackendJson<BackendDeviceLibraryResponse>(apiPath("/device-library"), "读取后台图元库失败。");
  const normalized = normalizeDeviceLibraryPersistencePayload(payload);
  const comparablePayload = projectDeviceLibraryPersistencePayloadForStorage(normalized);
  const rawSharedKeys = payload.deviceDefinitionSharedKeys && typeof payload.deviceDefinitionSharedKeys === "object"
    ? payload.deviceDefinitionSharedKeys
    : {};
  return {
    ...normalized,
    exists: Boolean(payload.exists),
    needsPersistenceMigration:
      Number(payload.schemaVersion) !== DEVICE_LIBRARY_SCHEMA_VERSION ||
      JSON.stringify(rawSharedKeys) !== JSON.stringify(normalized.deviceDefinitionSharedKeys) ||
      JSON.stringify(payload.customDeviceTemplates ?? []) !== JSON.stringify(comparablePayload.customDeviceTemplates) ||
      JSON.stringify(payload.customComponentLibraries ?? []) !== JSON.stringify(comparablePayload.customComponentLibraries) ||
      JSON.stringify(payload.deviceDefinitionOverrides ?? {}) !== JSON.stringify(comparablePayload.deviceDefinitionOverrides)
  };
}

const deviceLibrarySaveRunner = createSerialLatestAsyncRunner<string>(async (normalizedDeviceLibraryPayload) => {
  await fetchBackendJson<{ ok?: boolean }>(
    apiPath("/device-library"),
    "保存图元库到后台失败。",
    backendJsonRequest("PUT", normalizedDeviceLibraryPayload)
  );
});

export async function saveBackendDeviceLibraryPayload(normalizedDeviceLibraryPayload: string): Promise<void> {
  await deviceLibrarySaveRunner.run(normalizedDeviceLibraryPayload);
}

// 图元 Symbol 导出方案：独立后端文件（<空间>/settings/symbol-export-schemes.json），
// 不进 device-library 的归一化链路 —— 方案只是勾选快照，不参与图元库的迁移契约。
//
// readError 必须一路带出去：读失败（权限/占用/坏 JSON）与「从没配置过」都回 exists:false，
// 界面若只看 schemes 就都是「暂无已保存方案」。用户在这个假空列表上再保存一次，
// 就会把磁盘上原来的方案整份覆盖掉 —— 「之前存的方案不见了」正是这么发生的。
export async function fetchBackendSymbolExportSchemes(): Promise<{
  schemes: SymbolExportScheme[];
  exists: boolean;
  readError: { code: string; message: string } | null;
}> {
  const payload = await fetchBackendJson<{
    schemes?: unknown;
    symbolExportSchemes?: unknown;
    exists?: boolean;
    readError?: { code?: unknown; message?: unknown };
  }>(
    apiPath("/symbol-export-schemes"),
    "读取后台导出方案失败。"
  );
  const rawError = payload?.readError;
  return {
    ...normalizeSymbolExportSchemes(payload),
    exists: Boolean(payload.exists),
    readError: rawError && typeof rawError === "object"
      ? {
          code: String(rawError.code ?? "unknown"),
          message: String(rawError.message ?? "")
        }
      : null
  };
}

export async function saveBackendSymbolExportSchemes(payload: SymbolExportSchemesPayload): Promise<void> {
  await fetchBackendJson<{ ok?: boolean }>(
    apiPath("/symbol-export-schemes"),
    "保存导出方案到后台失败。",
    backendJsonRequest("PUT", JSON.stringify(normalizeSymbolExportSchemes(payload)))
  );
}

export type SymbolExportDownloadResult = SymbolExportBuildResult & {
  fileName: string;
};

/**
 * 合成导出 SVG（本地生成，取代原 POST /symbol-export）。
 *
 * 合成逻辑就是画布渲染用的那一份 buildSymbolExportSvg + buildTemplateIconSvg，
 * 与后端 server/symbolExport.mjs 调用的是同一批纯函数，故导出件与画布不会分叉。
 */
export function buildSymbolExportDownload(templates: readonly DeviceTemplate[]): SymbolExportDownloadResult {
  const result = buildSymbolExportSvg(templates, buildTemplateIconSvg);
  if (result.symbolCount === 0) {
    throw new Error(
      `所选图元未能生成任何 symbol${result.skippedKinds.length > 0 ? `（${summarizeKindList(result.skippedKinds)}）` : ""}，请检查图元定义后重试。`
    );
  }
  return {
    svg: result.svg,
    symbolCount: result.symbolCount,
    exportedKinds: result.exportedKinds,
    skippedKinds: result.skippedKinds,
    fileName: symbolExportFileName()
  };
}

/**
 * 独立导出结果：每个图元一个自包含 SVG（本地生成，取代原 POST /symbol-export-standalone）。
 *
 * 与合成导出不同，这里是**二进制**产物：多图元时是 zip 包、单图元时直接是 svg。
 */
export type StandaloneSymbolDownloadResult = {
  /** "zip" = 多图元压缩包；"svg" = 单图元直接给 svg（不套 zip，用户拿到即图元定义） */
  kind: "zip" | "svg";
  blob: Blob;
  /** 包内 / 响应内的 SVG 文件数（多状态图元一状态一文件，故可能多于图元数） */
  fileCount: number;
  fileName: string;
} & Pick<StandaloneSymbolExportResult, "exportedKinds" | "skippedKinds">;

/**
 * 独立导出 SVG（本地生成）。
 *
 * 单图元不套 ZIP（与后端同口径）；多图元用 fflate 打 ZIP，包内附 schema.json
 * （E 文件表名 ↔ svg 文件 ↔ 设备类型 ↔ 中文名称，供「根据 E 文件自动成图」按表名取图）。
 * 条目名全部由 buildStandaloneSymbolExport 生成，stem 经 safeSymbolFileStem 过滤，无路径穿越面。
 */
export function buildStandaloneSymbolDownload(templates: readonly DeviceTemplate[]): StandaloneSymbolDownloadResult {
  const result = buildStandaloneSymbolExport(templates, buildTemplateIconSvg);
  if (result.files.length === 0) {
    throw new Error(
      `所选图元未能生成任何独立 SVG${result.skippedKinds.length > 0 ? `（${summarizeKindList(result.skippedKinds)}）` : ""}，请检查图元定义后重试。`
    );
  }
  if (result.files.length === 1) {
    const only = result.files[0];
    return {
      kind: "svg",
      blob: new Blob([only.svg], { type: "image/svg+xml;charset=utf-8" }),
      fileCount: 1,
      exportedKinds: result.exportedKinds,
      skippedKinds: result.skippedKinds,
      fileName: only.fileName
    };
  }
  const entries: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>();
  // 两个 kind 归一后可能同名（safeSymbolFileStem 会把连续 - 折叠），ZIP 里同名条目会静默丢文件。
  const uniqueEntryName = (preferred: string): string => {
    let name = preferred;
    for (let n = 2; usedNames.has(name); n += 1) {
      name = preferred.replace(/\.svg$/u, `-${n}.svg`);
    }
    usedNames.add(name);
    return name;
  };
  // schema 条目按文件名取图，重名改了后缀就必须同步改 schema（schema.symbols 与 files 一一对应）
  const schemaSymbols: SymbolExportSchemaEntry[] = result.files.map((file, index) => {
    const entryName = uniqueEntryName(file.fileName);
    entries[entryName] = strToU8(file.svg);
    return { ...result.schema.symbols[index], svg: entryName };
  });
  // fileCount 只统计 svg 文件 —— schema 是随包元数据，不是图元文件。
  entries[STANDALONE_SCHEMA_FILE_NAME] = strToU8(
    JSON.stringify({ ...result.schema, symbols: schemaSymbols }, null, 2)
  );
  return {
    kind: "zip",
    // level 6：SVG 是文本，压缩率值得多算一点 CPU
    blob: new Blob([zipSync(entries, { level: 6 })], { type: "application/zip" }),
    fileCount: result.files.length,
    exportedKinds: result.exportedKinds,
    skippedKinds: result.skippedKinds,
    fileName: standaloneSymbolsZipFileName()
  };
}

export function serializeMeasurementConfigForStorage(config: PlatformMeasurementConfig) {
  return JSON.stringify(normalizeMeasurementConfig(config));
}

export async function fetchBackendMeasurementConfig(): Promise<PlatformMeasurementConfig & { exists: boolean }> {
  const payload = await fetchBackendJson<BackendMeasurementConfigResponse>(apiPath("/measurement-config"), "读取后台动态量测配置失败。");
  return {
    ...normalizeMeasurementConfig(payload),
    exists: Boolean(payload.exists)
  };
}

const measurementConfigSaveRunner = createSerialLatestAsyncRunner<string>(async (normalizedMeasurementConfigPayload) => {
  await fetchBackendJson<{ ok?: boolean }>(
    apiPath("/measurement-config"),
    "保存动态量测配置到后台失败。",
    backendJsonRequest("PUT", normalizedMeasurementConfigPayload)
  );
});

export async function saveBackendMeasurementConfigPayload(normalizedMeasurementConfigPayload: string): Promise<void> {
  await measurementConfigSaveRunner.run(normalizedMeasurementConfigPayload);
}

export const LIBRARY_PACKAGE_FORMAT = "graph-modeling-platform-library-package";
export const LIBRARY_PACKAGE_VERSION = 3;
export const DEVICE_LIBRARY_SCHEMA_VERSION = 6;
// 3 起新增只读的 componentCatalog（图元库目录树描述）。1/2 仍可导入，导入后统一归一到最新版。
export type SupportedLibraryPackageVersion = 1 | 2 | typeof LIBRARY_PACKAGE_VERSION;
export type LibraryPackageScope = "measurement" | "device-library" | "template-library" | "icon-library" | "component-library" | "all";
export type IconLibraryPackageAsset = ImageAsset & { dataUrl: string };
export type IconLibraryPersistencePayload = {
  folders: ImageFolder[];
  assets: IconLibraryPackageAsset[];
};
export type LibraryPackageManifest = {
  total: number;
  domainCounts: Partial<Record<UserCustomizationDomain, number>>;
  applicationVersion?: string;
};
// 图元库目录树描述：供外部系统理解「类别库 / 类 / 派生类 / 图元」层级与各自能流。
// 纯只读描述 —— 本平台的目录树恒自算，导入时只校验结构、不回写（见 normalizeLibraryPackage）。
export type ComponentCatalogTemplateNode = {
  kind: string;
  label: string;
  builtin: boolean;
  /** 端子能流类型，跨能流设备（如电解槽）是多项 */
  terminalTypes: TerminalType[];
};

export type ComponentCatalogClassNode = {
  className: string;
  label: string;
  builtin: boolean;
  /** 本类（含派生类）全部端子的能流并集；静态类为 null */
  energyFlow: TerminalType[] | null;
  templates: ComponentCatalogTemplateNode[];
  derivedClasses: ComponentCatalogClassNode[];
};

export type ComponentCatalogCategoryLibrary = {
  name: string;
  builtin: boolean;
  energyFlow: TerminalType[] | null;
  classes: ComponentCatalogClassNode[];
};

export type ComponentCatalog = {
  energyFlows: Array<{ id: TerminalType; label: string }>;
  categoryLibraries: ComponentCatalogCategoryLibrary[];
};

export type LibraryPackagePayload = {
  format: typeof LIBRARY_PACKAGE_FORMAT;
  version: typeof LIBRARY_PACKAGE_VERSION;
  scope: LibraryPackageScope;
  exportedAt: string;
  measurementConfig?: PlatformMeasurementConfig;
  deviceLibrary?: DeviceLibraryPersistencePayload;
  iconLibrary?: IconLibraryPersistencePayload;
  componentCatalog?: ComponentCatalog;
  colorConfig?: {
    colorDisplayMode: ColorDisplayMode;
    colorPalette: ColorPalette;
    canvasThemeMode: CanvasThemeMode;
    customTheme: CustomCanvasThemeConfig;
  };
  manifest?: LibraryPackageManifest;
};

const emptyDeviceLibraryPersistencePayload = (): DeviceLibraryPersistencePayload => ({
  schemaVersion: DEVICE_LIBRARY_SCHEMA_VERSION,
  customDeviceTemplates: [],
  customCategoryLibraries: [],
  customComponentLibraries: [],
  deviceDefinitionOverrides: {},
  deviceDefinitionSharedKeys: {},
  eDeviceDefinitionLabels: {},
  eDeviceDefinitionClassExportEnabled: {},
  eDeviceDefinitionFieldOrder: {},
  eDeviceDefinitionTemplateFields: {},
  customGraphTemplateTypes: [],
  customGraphTemplates: []
});

const libraryPackageIncludesScope = (packageScope: LibraryPackageScope, requestedScope: LibraryPackageScope) =>
  packageScope === requestedScope ||
  packageScope === "all" ||
  (
    packageScope === "component-library" &&
    (requestedScope === "measurement" || requestedScope === "device-library" || requestedScope === "icon-library")
  );

const isBuiltInIconLibraryAsset = (asset: Pick<ImageAsset, "id" | "folderId">) =>
  String(asset.folderId ?? "") === "builtin-shared-icons" || String(asset.id ?? "").startsWith("builtin-shared-icon-");

const normalizeIconLibraryFolderId = (value: unknown, fallback = "root") => {
  const id = String(value ?? "").trim();
  return id || fallback;
};

const normalizeIconLibraryFolders = (value: unknown): ImageFolder[] => {
  const source = Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const folders = source.flatMap((item): ImageFolder[] => {
    const raw = item && typeof item === "object" ? item as Partial<ImageFolder> : {};
    const id = normalizeIconLibraryFolderId(raw.id);
    if (!id || id === "builtin-shared-icons" || seen.has(id)) {
      return [];
    }
    seen.add(id);
    return [{
      id,
      name: String(raw.name ?? (id === "root" ? "默认文件夹" : id)).trim() || (id === "root" ? "默认文件夹" : id),
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : undefined,
      imageCount: typeof raw.imageCount === "number" ? raw.imageCount : undefined
    }];
  });
  if (!seen.has("root")) {
    folders.unshift({ id: "root", name: "默认文件夹" });
  }
  return folders;
};

/**
 * 包里的图标库是否真有可导入资源。
 * 导出时 iconLibrary 恒被写成对象（哪怕用户一个自定义图标都没有 → {folders:[root],assets:[]}），
 * 故「对象存在」不等于「有事可做」：空包发给后台只会换回 400「导入文件中没有可恢复的图标资源。」，
 * 把本该成功的「导入类」整条打断。与 appUserCustomizationFactories 的 portableAssets 守卫同一判据。
 */
export const iconLibraryHasImportableAssets = (payload?: Partial<IconLibraryPersistencePayload>) =>
  (payload?.assets ?? []).some((asset) => Boolean(String(asset?.dataUrl ?? "").trim()));

export function normalizeIconLibraryPersistencePayload(value: unknown): IconLibraryPersistencePayload {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Partial<IconLibraryPersistencePayload> : {};
  const folders = normalizeIconLibraryFolders(source.folders);
  const folderIds = new Set(folders.map((folder) => folder.id));
  const seenAssets = new Set<string>();
  const assets = (Array.isArray(source.assets) ? source.assets : []).flatMap((item) => {
    const raw = item && typeof item === "object" ? item as Partial<IconLibraryPackageAsset> : {};
    const id = String(raw.id ?? "").trim();
    const dataUrl = String(raw.dataUrl ?? "").trim();
    if (!id || !dataUrl || seenAssets.has(id) || isBuiltInIconLibraryAsset({ id, folderId: raw.folderId })) {
      return [];
    }
    seenAssets.add(id);
    const folderId = normalizeIconLibraryFolderId(raw.folderId);
    return [{
      id,
      name: String(raw.name ?? raw.filename ?? id).trim() || id,
      filename: typeof raw.filename === "string" ? raw.filename : undefined,
      folderId: folderIds.has(folderId) ? folderId : "root",
      mimeType: typeof raw.mimeType === "string" ? raw.mimeType : undefined,
      size: typeof raw.size === "number" ? raw.size : undefined,
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : undefined,
      url: String(raw.url ?? apiPath(`/images/${encodeURIComponent(id)}`)).trim() || apiPath(`/images/${encodeURIComponent(id)}`),
      dataUrl
    }];
  });
  return { folders, assets };
}

export function packageScopedDeviceLibraryPayload(
  payload: Partial<DeviceLibraryPersistencePayload> | undefined,
  scope: LibraryPackageScope
): DeviceLibraryPersistencePayload {
  const normalized = projectDeviceLibraryPersistencePayloadForStorage(payload);
  if (scope === "template-library") {
    return {
      ...emptyDeviceLibraryPersistencePayload(),
      customGraphTemplateTypes: normalized.customGraphTemplateTypes,
      customGraphTemplates: normalized.customGraphTemplates
    };
  }
  if (scope === "device-library" || scope === "component-library") {
    return {
      ...normalized,
      customGraphTemplateTypes: [],
      customGraphTemplates: []
    };
  }
  return normalized;
}

export function deviceLibraryPayloadForPackageScope(
  current: Partial<DeviceLibraryPersistencePayload> | undefined,
  imported: Partial<DeviceLibraryPersistencePayload> | undefined,
  scope: LibraryPackageScope
): DeviceLibraryPersistencePayload {
  const normalizedCurrent = normalizeDeviceLibraryPersistencePayload(current);
  const normalizedImported = normalizeDeviceLibraryPersistencePayload(imported);
  if (scope === "template-library") {
    return {
      ...normalizedCurrent,
      customGraphTemplateTypes: normalizedImported.customGraphTemplateTypes,
      customGraphTemplates: normalizedImported.customGraphTemplates
    };
  }
  if (scope === "device-library" || scope === "component-library") {
    return {
      ...normalizedCurrent,
      customDeviceTemplates: normalizedImported.customDeviceTemplates,
      customCategoryLibraries: normalizedImported.customCategoryLibraries,
      customComponentLibraries: normalizedImported.customComponentLibraries,
      deviceDefinitionOverrides: normalizedImported.deviceDefinitionOverrides,
      eDeviceDefinitionLabels: normalizedImported.eDeviceDefinitionLabels,
      eDeviceDefinitionClassExportEnabled: normalizedImported.eDeviceDefinitionClassExportEnabled,
      eDeviceDefinitionFieldOrder: normalizedImported.eDeviceDefinitionFieldOrder,
      eDeviceDefinitionTemplateFields: normalizedImported.eDeviceDefinitionTemplateFields,
      eDeviceDefinitionTableIds: normalizedImported.eDeviceDefinitionTableIds
    };
  }
  return normalizedImported;
}

export function createLibraryPackage(options: {
  scope: LibraryPackageScope;
  exportedAt?: string;
  measurementConfig?: PlatformMeasurementConfig;
  deviceLibrary?: Partial<DeviceLibraryPersistencePayload>;
  iconLibrary?: Partial<IconLibraryPersistencePayload>;
  componentCatalog?: ComponentCatalog;
  colorConfig?: {
    colorDisplayMode?: ColorDisplayMode;
    colorPalette?: Partial<ColorPalette>;
    canvasThemeMode?: CanvasThemeMode;
    customTheme?: CustomCanvasThemeInput;
  };
  manifest?: Partial<LibraryPackageManifest>;
}): LibraryPackagePayload {
  const scope = options.scope;
  const payload: LibraryPackagePayload = {
    format: LIBRARY_PACKAGE_FORMAT,
    version: LIBRARY_PACKAGE_VERSION,
    scope,
    exportedAt: options.exportedAt ?? new Date().toISOString()
  };
  if (libraryPackageIncludesScope(scope, "measurement") && options.measurementConfig) {
    payload.measurementConfig = normalizeMeasurementConfig(options.measurementConfig);
  }
  if ((libraryPackageIncludesScope(scope, "device-library") || libraryPackageIncludesScope(scope, "template-library")) && options.deviceLibrary) {
    payload.deviceLibrary = scope === "all"
      ? packageScopedDeviceLibraryPayload(options.deviceLibrary, "all")
      : packageScopedDeviceLibraryPayload(options.deviceLibrary, scope);
  }
  if (libraryPackageIncludesScope(scope, "icon-library") && options.iconLibrary) {
    payload.iconLibrary = normalizeIconLibraryPersistencePayload(options.iconLibrary);
  }
  // 目录树只描述「图元库」这一个域，故只随 元件相关库 / 全部库 两个 scope 写出
  if ((scope === "component-library" || scope === "all") && options.componentCatalog) {
    payload.componentCatalog = options.componentCatalog;
  }
  if (scope === "all" && options.colorConfig) {
    payload.colorConfig = {
      colorDisplayMode: normalizeColorDisplayMode(options.colorConfig.colorDisplayMode),
      colorPalette: normalizeColorPalette(options.colorConfig.colorPalette),
      canvasThemeMode: normalizeCanvasThemeMode(options.colorConfig.canvasThemeMode),
      customTheme: normalizeCustomCanvasTheme(options.colorConfig.customTheme)
    };
  }
  if (scope === "all" && options.manifest) {
    const domainCounts = Object.fromEntries(
      Object.entries(options.manifest.domainCounts ?? {}).flatMap(([domain, count]) => {
        const normalizedCount = Math.max(0, Math.floor(Number(count) || 0));
        return normalizedCount > 0 ? [[domain, normalizedCount]] : [];
      })
    ) as Partial<Record<UserCustomizationDomain, number>>;
    payload.manifest = {
      total: Math.max(0, Math.floor(Number(options.manifest.total) || 0)),
      domainCounts,
      ...(typeof options.manifest.applicationVersion === "string" && options.manifest.applicationVersion.trim()
        ? { applicationVersion: options.manifest.applicationVersion.trim() }
        : {})
    };
  }
  return payload;
}

const normalizeLibraryPackageScope = (value: unknown): LibraryPackageScope | null => {
  if (
    value === "measurement" ||
    value === "device-library" ||
    value === "template-library" ||
    value === "icon-library" ||
    value === "component-library" ||
    value === "all"
  ) {
    return value;
  }
  return null;
};

const COMPONENT_CATALOG_CORRUPT_MESSAGE = "库文件目录树描述已损坏。";

const isNonEmptyText = (value: unknown) => typeof value === "string" && value.trim().length > 0;

function assertComponentCatalogClassNode(value: unknown): void {
  const node = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!node || !isNonEmptyText(node.className)) {
    throw new Error(COMPONENT_CATALOG_CORRUPT_MESSAGE);
  }
  const derivedClasses = node.derivedClasses ?? [];
  if (!Array.isArray(derivedClasses)) {
    throw new Error(COMPONENT_CATALOG_CORRUPT_MESSAGE);
  }
  derivedClasses.forEach(assertComponentCatalogClassNode);
}

/**
 * 校验外部目录树描述。合法即返回，非法即抛 —— 但调用方（normalizeLibraryPackage）**不回写**：
 * 本平台目录树恒由 buildComponentCatalog 现算，保留来源方的旧快照会在「导入后再导出」时写出脱节数据。
 */
export function normalizeComponentCatalog(value: unknown): ComponentCatalog {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const categoryLibraries = source?.categoryLibraries;
  if (!source || !Array.isArray(source.energyFlows) || !Array.isArray(categoryLibraries)) {
    throw new Error(COMPONENT_CATALOG_CORRUPT_MESSAGE);
  }
  for (const entry of categoryLibraries) {
    const library = entry && typeof entry === "object" && !Array.isArray(entry) ? entry as Record<string, unknown> : null;
    if (!library || !isNonEmptyText(library.name) || !Array.isArray(library.classes)) {
      throw new Error(COMPONENT_CATALOG_CORRUPT_MESSAGE);
    }
    library.classes.forEach(assertComponentCatalogClassNode);
  }
  return source as unknown as ComponentCatalog;
}

export function normalizeLibraryPackage(value: unknown): LibraryPackagePayload {
  const source = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  if (source.format !== LIBRARY_PACKAGE_FORMAT) {
    throw new Error("不是有效的库导入文件。");
  }
  if (source.version !== 1 && source.version !== 2 && source.version !== LIBRARY_PACKAGE_VERSION) {
    throw new Error("不支持的库文件版本。");
  }
  const scope = normalizeLibraryPackageScope(source.scope);
  if (!scope) {
    throw new Error("库导入文件缺少有效的库类型。");
  }
  // 校验但不入参：目录树是只读描述，导入不进本平台状态（见 normalizeComponentCatalog 注释）
  if (source.componentCatalog !== undefined) {
    normalizeComponentCatalog(source.componentCatalog);
  }
  return createLibraryPackage({
    scope,
    exportedAt: typeof source.exportedAt === "string" ? source.exportedAt : new Date().toISOString(),
    measurementConfig: source.measurementConfig as PlatformMeasurementConfig | undefined,
    deviceLibrary: source.deviceLibrary as Partial<DeviceLibraryPersistencePayload> | undefined,
    iconLibrary: source.iconLibrary as Partial<IconLibraryPersistencePayload> | undefined,
    colorConfig: source.colorConfig as { colorDisplayMode?: ColorDisplayMode; colorPalette?: Partial<ColorPalette> } | undefined,
    manifest: source.manifest as Partial<LibraryPackageManifest> | undefined
  });
}

export async function importBackendImageLibraryPayload(payload: IconLibraryPersistencePayload): Promise<{ ok?: boolean; importedCount?: number; folders?: ImageFolder[]; assets?: ImageAsset[] }> {
  return fetchBackendJson(
    apiPath("/image-library/import"),
    "导入图标库到后台失败。",
    backendJsonRequest("POST", JSON.stringify(normalizeIconLibraryPersistencePayload(payload)))
  );
}

export function groupDeviceTemplatesByCategoryLibrary(templates: DeviceTemplate[]): Record<string, DeviceTemplate[]> {
  return templates.filter((item) => !isLegacyContainerKind(item.kind)).reduce<Record<string, DeviceTemplate[]>>((groups, item) => {
    const group = normalizeCategoryLibraryName(item.categoryLibrary);
    groups[group] = groups[group] ? [...groups[group], { ...item, categoryLibrary: group }] : [{ ...item, categoryLibrary: group }];
    return groups;
  }, {});
}

export function groupDeviceTemplatesByCategoryLibraryAndComponentLibrary(
  templates: DeviceTemplate[],
  customComponentLibraries: readonly CustomComponentLibraryRef[] = []
): Record<string, CategoryLibraryComponentLibraryGroup[]> {
  const grouped = new Map<string, Map<string, DeviceTemplate[]>>();
  const ensureSection = (categoryLibraryName: string, sectionName: string) => {
    const group = normalizeCategoryLibraryName(categoryLibraryName);
    const section = normalizeComponentLibraryName(sectionName);
    if (!group || !section) {
      return undefined;
    }
    if (!grouped.has(group)) {
      grouped.set(group, new Map());
    }
    const typeMap = grouped.get(group);
    if (!typeMap) {
      return undefined;
    }
    if (!typeMap.has(section)) {
      typeMap.set(section, []);
    }
    return { group, section, typeMap };
  };
  for (const template of templates) {
    if (isLegacyContainerKind(template.kind)) {
      continue;
    }
    const entry = ensureSection(
      template.categoryLibrary,
      resolveTemplateComponentLibrary(template)
    );
    if (!entry) {
      continue;
    }
    entry.typeMap.set(entry.section, [...(entry.typeMap.get(entry.section) ?? []), { ...template, categoryLibrary: entry.group }]);
  }
  for (const componentLibrary of customComponentLibraries) {
    if (!componentLibrary.isDerivedComponentLibrary) {
      // categoryLibraryName 在 SymbolExportDialog 侧的形状里是可选的；缺省按空串处理，
      // 与必填形状下实际持有的值一致（ensureSection 会把空串归到默认分类）。
      ensureSection(componentLibrary.categoryLibraryName ?? "", componentLibrary.name);
    }
  }
  return Object.fromEntries(
    Array.from(grouped.entries()).map(([group, typeMap]) => [
      group,
      Array.from(typeMap.entries()).map(([section, typedTemplates]) => ({ section, templates: typedTemplates }))
    ])
  );
}

export function normalizeLibrarySearchText(value: string) {
  // **刻意不兜底**：22 个调用点、搜索热路径，每次取值多一个分支不划算，形参标注即契约。
  // savedNameKeyAndRouteBounds.test.ts 有守卫钉住这一条（连同理由），改前先看它。
  return value.trim().toLowerCase();
}

export const categoryLibraryComponentLibraryKey = (categoryLibraryName: string, sectionName: string) =>
  `${normalizeCategoryLibraryName(categoryLibraryName)}::${sectionName}`;

function customComponentLibraryLabel(sectionName: string, customComponentLibraries: readonly CustomComponentLibraryRef[] = []) {
  const sectionKey = normalizeComponentLibraryName(sectionName).toLowerCase();
  return customComponentLibraries.find((item) => item.name.toLowerCase() === sectionKey)?.label?.trim() ?? "";
}

export function componentLibraryDisplayParts(
  sectionName: string,
  customComponentLibraries: readonly CustomComponentLibraryRef[] = []
) {
  const english = normalizeComponentLibraryName(sectionName);
  const customChinese = customComponentLibraryLabel(english, customComponentLibraries);
  const chinese = COMPONENT_LIBRARY_LABELS[english] ?? (customChinese || "自定义类");
  return {
    chinese,
    english,
    title: `${chinese} / ${english}`
  };
}

export function componentLibraryDisplayName(
  sectionName: string,
  customComponentLibraries: readonly CustomComponentLibraryRef[] = []
) {
  const display = componentLibraryDisplayParts(sectionName, customComponentLibraries);
  return display.english ? display.title : display.chinese;
}

export function filterSelectionTreeLabel(label: string, typeKey: string) {
  const normalizedLabel = (typeof label === "string" ? label : "").trim();
  const normalizedTypeKey = (typeof typeKey === "string" ? typeKey : "").trim();
  if (!normalizedLabel) {
    return normalizedTypeKey;
  }
  if (!normalizedTypeKey) {
    return normalizedLabel;
  }
  const labelHasTypeKey = normalizedLabel
    .split("/")
    .map((part) => part.trim().toLowerCase())
    .includes(normalizedTypeKey.toLowerCase());
  return labelHasTypeKey || normalizedLabel.toLowerCase() === normalizedTypeKey.toLowerCase()
    ? normalizedLabel
    : `${normalizedLabel} / ${normalizedTypeKey}`;
}

export const filterSelectionTemplateComponentLibraryKey = (template: DeviceTemplate) =>
  resolveTemplateComponentLibrary(template) ||
  String(template.params.component_type || template.params.componentLibrary || (template.params as { componentType?: string }).componentType || template.kind);

export function libraryTemplateMatchesSearch(
  template: DeviceTemplate,
  group: string,
  section: string,
  needle: string,
  customComponentLibraries: readonly CustomComponentLibraryRef[] = []
) {
  if (!needle) {
    return true;
  }
  const derivedInfo = templateDerivedComponentLibraryInfo(template);
  return [
    group,
    section,
    componentLibraryDisplayName(section, customComponentLibraries),
    template.label,
    template.englishName,
    template.kind,
    template.componentClass,
    derivedInfo?.derivedComponentLibrary,
    template.params?.component_type
  ]
    .filter((value): value is string => typeof value === "string")
    .some((value) => normalizeLibrarySearchText(value).includes(needle));
}

export function filterCategoryLibraryComponentLibraryGroups(
  grouped: Record<string, CategoryLibraryComponentLibraryGroup[]>,
  needle: string,
  customComponentLibraries: readonly CustomComponentLibraryRef[] = []
) {
  if (!needle) {
    return grouped;
  }
  const filteredEntries = Object.entries(grouped)
    .map(([group, typeGroups]) => {
      const groupMatches = normalizeLibrarySearchText(group).includes(needle);
      const filteredTypeGroups = typeGroups
        .map((typeGroup) => {
          const sectionMatches = normalizeLibrarySearchText(componentLibraryDisplayName(typeGroup.section, customComponentLibraries)).includes(needle);
          const templates = groupMatches || sectionMatches
            ? typeGroup.templates
            : typeGroup.templates.filter((item) => libraryTemplateMatchesSearch(item, group, typeGroup.section, needle, customComponentLibraries));
          return templates.length || groupMatches || sectionMatches ? { ...typeGroup, templates } : null;
        })
        .filter((typeGroup): typeGroup is CategoryLibraryComponentLibraryGroup => Boolean(typeGroup));
      return filteredTypeGroups.length ? [group, filteredTypeGroups] as const : null;
    })
    .filter((entry): entry is readonly [string, CategoryLibraryComponentLibraryGroup[]] => Boolean(entry));
  return Object.fromEntries(filteredEntries);
}

// 单源定义见文件头 import：此处仅 re-export 保持既有调用方（App / customDeviceUtils 转发链）不变
export { normalizeCategoryLibraryName };

export function normalizeCustomCategoryLibraries(value: unknown, reservedGroups: readonly CategoryLibrary[] = DEFAULT_CATEGORY_LIBRARIES): CategoryLibrary[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const reserved = new Set(reservedGroups.map((group) => normalizeCategoryLibraryName(group).toLowerCase()));
  const seen = new Set<string>();
  return value
    .map((item) => normalizeCategoryLibraryName(String(item ?? "").trim()))
    .filter((group) => {
      if (!group) {
        return false;
      }
      const key = group.toLowerCase();
      if (reserved.has(key) || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

export function selectableCategoryLibraryList(
  categoryLibraries: readonly CategoryLibrary[],
  customCategoryLibraries: readonly CategoryLibrary[] = []
): CategoryLibrary[] {
  const normalized = [
    ...DEFAULT_CATEGORY_LIBRARIES,
    ...customCategoryLibraries,
    ...categoryLibraries
  ]
    .map((group) => normalizeCategoryLibraryName(String(group ?? "").trim()))
    .filter(Boolean);
  return Array.from(new Set(normalized));
}

export function normalizeComponentLibraryName(name: string): string {
  // 元件库来自导入包与后端 payload，而 normalizeDeviceLibraryPersistencePayload **不**收敛
  // section 的类型（探针实测：数字 / null / 对象 / 数组都原样穿过）。此处直接 .trim() 抛错，
  // 表现是「导入一个包，元件库树整个渲染不出来」。
  // 非字符串一律归空串，**不是** String(name)：后者会把 {a:1} 变成 "[object Object]"，
  // 让这串垃圾直接出现在界面标签上。空串则由上层按「未分类」处理
  // （COMPONENT_LIBRARY_LABELS 查不到 → 「自定义类」）。
  return typeof name === "string" ? name.trim() : "";
}

export function defaultCategoryLibraryForComponentLibrary(sectionName: string): CategoryLibrary {
  const section = normalizeComponentLibraryName(sectionName);
  if (section.startsWith("Static")) {
    return "静态图元";
  }
  if (section.startsWith("Hydro")) {
    return "氢能设备";
  }
  if (section.startsWith("Heat")) {
    return "热能设备";
  }
  if (section === "ACDCConverter" || section.startsWith("DC") || section.startsWith("DCDC") || section.startsWith("DCAC")) {
    return "直流设备";
  }
  if (section.startsWith("AC") || section === "GroundDisconnector") {
    return "交流设备";
  }
  return "交流设备";
}

export function isBuiltInCategoryLibrary(categoryLibraryName: string): boolean {
  return PROTECTED_CATEGORY_LIBRARIES.has(normalizeCategoryLibraryName(categoryLibraryName));
}

export function isBuiltInComponentLibrary(sectionName: string): boolean {
  const normalized = normalizeComponentLibraryName(sectionName).toLowerCase();
  return E_SECTION_OPTIONS.some((section) => section.toLowerCase() === normalized);
}

export function categoryLibraryOptionClass(categoryLibraryName: string): string {
  return isBuiltInCategoryLibrary(categoryLibraryName) ? "builtin-option" : "custom-option";
}

export function componentLibraryOptionClass(sectionName: string): string {
  return isBuiltInComponentLibrary(sectionName) ? "builtin-option" : "custom-option";
}

export function sourceSelectClassName(isBuiltIn: boolean): string {
  return `source-select ${isBuiltIn ? "builtin-source" : "custom-source"}`;
}

export function isValidComponentLibraryName(name: string): boolean {
  return DEVICE_TYPE_NAME_PATTERN.test(name);
}

function persistenceFlagIsYes(value: unknown): boolean {
  const normalized = String(value ?? "").trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "是";
}

function normalizeStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return Object.entries(value as Record<string, unknown>).reduce<Record<string, string>>((record, [rawKey, rawValue]) => {
    const key = normalizeComponentLibraryName(String(rawKey ?? ""));
    const text = String(rawValue ?? "").trim();
    if (key && text) {
      record[key] = text;
    }
    return record;
  }, {});
}

function normalizeBooleanRecord(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return Object.entries(value as Record<string, unknown>).reduce<Record<string, boolean>>((record, [rawKey, rawValue]) => {
    const key = normalizeComponentLibraryName(String(rawKey ?? ""));
    if (key && typeof rawValue === "boolean") {
      record[key] = rawValue;
    }
    return record;
  }, {});
}

function normalizeStringArrayRecord(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return Object.entries(value as Record<string, unknown>).reduce<Record<string, string[]>>((record, [rawKey, rawValue]) => {
    const key = normalizeComponentLibraryName(String(rawKey ?? ""));
    if (!key || !Array.isArray(rawValue)) {
      return record;
    }
    const seen = new Set<string>();
    const values = rawValue.flatMap((item) => {
      if (typeof item !== "string") {
        return [];
      }
      const text = normalizeGasQuantityFieldName(item);
      const normalized = text.toLowerCase();
      if (!text || seen.has(normalized)) {
        return [];
      }
      seen.add(normalized);
      return [text];
    });
    if (values.length > 0) {
      record[key] = values;
    }
    return record;
  }, {});
}

function normalizeObjectRecord(value: unknown): Record<string, Array<{ sourceName?: string; exportName: string; cnName: string }>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return Object.entries(value as Record<string, unknown>).reduce<Record<string, Array<{ sourceName?: string; exportName: string; cnName: string }>>>((record, [rawKey, rawValue]) => {
    const key = normalizeComponentLibraryName(String(rawKey ?? ""));
    if (!key || !Array.isArray(rawValue)) {
      return record;
    }
    const fields = rawValue.flatMap((item) => {
      if (!item || typeof item !== "object") {
        return [];
      }
      const src = item as Partial<{ sourceName: string; exportName: string; cnName: string }>;
      const exportName = normalizeGasQuantityFieldName(src.exportName);
      if (!exportName) {
        return [];
      }
      return [{
        sourceName: normalizeGasQuantityFieldName(src.sourceName) || undefined,
        exportName,
        cnName: String(src.cnName ?? "").trim() || exportName
      }];
    });
    // 按 exportName 去重（与后端归一化保持一致，避免脏数据重复列）
    const seen = new Set<string>();
    const uniqueFields = fields.filter((field) => {
      const key = field.exportName.toLowerCase();
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
    if (uniqueFields.length > 0) {
      record[key] = uniqueFields;
    }
    return record;
  }, {});
}

const E_DEVICE_DEFINITION_LABELS_STORAGE_KEY = "power-system-e-device-definition-labels";
const E_DEVICE_DEFINITION_CLASS_EXPORT_STORAGE_KEY = "power-system-e-device-definition-class-export-enabled";
const E_DEVICE_DEFINITION_FIELD_ORDER_STORAGE_KEY = "power-system-e-device-definition-field-order";
const E_DEVICE_DEFINITION_TEMPLATE_FIELDS_STORAGE_KEY = "power-system-e-device-definition-template-fields";
const E_DEVICE_DEFINITION_TABLE_IDS_STORAGE_KEY = "power-system-e-device-definition-table-ids";

export function normalizeCustomComponentLibraries(
  value: unknown,
  reservedTypes: readonly string[] = E_SECTION_OPTIONS,
  templates: readonly DeviceTemplate[] = []
): CustomComponentLibraryDefinition[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const reserved = new Set(reservedTypes.map((type) => type.toLowerCase()));
  const seen = new Set<string>();
  const provisionalDefinitions = value
    .map((item) => {
      const raw = item && typeof item === "object"
        ? item as Partial<CustomComponentLibraryDefinition> & {
          attributeLibraryName?: unknown;
          cnName?: unknown;
          chineseName?: unknown;
          displayName?: unknown;
          derivedFromComponentLibrary?: unknown;
          isDerivedComponentLibrary?: unknown;
          isContainerComponentLibrary?: unknown;
          isContainer?: unknown;
          terminalCount?: unknown;
          terminalTypes?: unknown;
          terminalLabels?: unknown;
          terminalRoles?: unknown;
          terminalAssociations?: unknown;
        }
        : undefined;
      const name = normalizeComponentLibraryName(String(raw?.name ?? item ?? ""));
      const categoryLibraryName = normalizeCategoryLibraryName(String(raw?.categoryLibraryName ?? raw?.attributeLibraryName ?? defaultCategoryLibraryForComponentLibrary(name)));
      const label = String(raw?.label ?? raw?.cnName ?? raw?.chineseName ?? raw?.displayName ?? "").trim();
      const derivedFromComponentLibrary = normalizeComponentLibraryName(String(raw?.derivedFromComponentLibrary ?? ""));
      const isDerivedComponentLibrary = persistenceFlagIsYes(raw?.isDerivedComponentLibrary);
      const isContainerComponentLibrary = persistenceFlagIsYes(raw?.isContainerComponentLibrary ?? raw?.isContainer);
      const provisional: CustomComponentLibraryDefinition = {
        name,
        categoryLibraryName,
        ...(label ? { label } : {}),
        isDerivedComponentLibrary,
        ...(derivedFromComponentLibrary ? { derivedFromComponentLibrary } : {}),
        isContainerComponentLibrary,
        ...(Number.isFinite(Number(raw?.terminalCount)) ? { terminalCount: Number(raw?.terminalCount) } : {}),
        ...(Array.isArray(raw?.terminalTypes) ? { terminalTypes: raw.terminalTypes as TerminalType[] } : {}),
        ...(Array.isArray(raw?.terminalLabels) ? { terminalLabels: raw.terminalLabels.map((item) => String(item ?? "")) } : {}),
        ...(Array.isArray(raw?.terminalRoles) ? { terminalRoles: raw.terminalRoles as ContainerTerminalRole[] } : {}),
        ...(Array.isArray(raw?.terminalAssociations) ? { terminalAssociations: raw.terminalAssociations as ContainerTerminalAssociationValue[] } : {})
      };
      return provisional;
    })
    .filter((componentLibrary) => {
      if (!isValidComponentLibraryName(componentLibrary.name)) {
        return false;
      }
      const key = componentLibrary.name.toLowerCase();
      if (reserved.has(key) || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  return provisionalDefinitions.map((provisional) => {
    const metadata = resolveComponentLibraryClassMetadata(
      provisional.name,
      provisional.categoryLibraryName,
      provisionalDefinitions,
      templates
    );
    return metadata ? componentLibraryDefinitionFromMetadata(metadata) : provisional;
  });
}

function customTemplateClassName(template: DeviceTemplate) {
  const explicitClassName = normalizeComponentLibraryName(template.componentClass ?? "");
  if (explicitClassName) return explicitClassName;
  const derivedInfo = templateDerivedComponentLibraryInfo(template);
  return normalizeComponentLibraryName(
    derivedInfo?.derivedComponentLibrary || resolveTemplateComponentLibrary(template)
  );
}

function inferMissingCustomComponentLibraryDefinitions(
  definitions: readonly CustomComponentLibraryDefinition[],
  templates: readonly DeviceTemplate[]
) {
  const next = [...definitions];
  const seen = new Set(next.map((definition) => definition.name.toLowerCase()));
  for (const template of templates) {
    const className = customTemplateClassName(template);
    if (!className || seen.has(className.toLowerCase())) continue;
    const categoryLibraryName = normalizeCategoryLibraryName(template.categoryLibrary);
    const builtInMetadata = resolveComponentLibraryClassMetadata(
      className,
      categoryLibraryName,
      [],
      DEVICE_LIBRARY
    );
    if (builtInMetadata) continue;
    const metadata = resolveComponentLibraryClassMetadata(
      className,
      categoryLibraryName,
      [],
      [template]
    );
    if (!metadata) continue;
    next.push(componentLibraryDefinitionFromMetadata({
      ...metadata,
      label: metadata.label || template.label
    }));
    seen.add(className.toLowerCase());
  }
  return next;
}

function applyComponentLibraryMetadataToCustomTemplates(
  templates: readonly DeviceTemplate[],
  definitions: readonly CustomComponentLibraryDefinition[]
) {
  const allTemplates = [...DEVICE_LIBRARY, ...templates];
  return templates.map((template) => {
    const className = customTemplateClassName(template);
    const metadata = resolveComponentLibraryClassMetadata(
      className,
      template.categoryLibrary,
      definitions,
      allTemplates
    );
    if (!metadata) return template;
    const terminalAnchors = createDefaultCustomDeviceTerminalAnchors(
      metadata.terminalCount,
      template.terminalAnchors
    );
    const params = {
      ...(template.params ?? {}),
      component_type: metadata.baseComponentLibrary,
      ...(metadata.isDerivedComponentLibrary ? {
        derived_from_component_type: metadata.baseComponentLibrary,
        derived_component_type: metadata.className,
        ...(metadata.label ? { derived_component_library_label: metadata.label } : {}),
        is_derived_component_library: "1"
      } : {})
    };
    if (!metadata.isDerivedComponentLibrary) {
      delete params.derived_from_component_type;
      delete params.derived_component_type;
      delete params.derived_component_library_label;
      delete params.is_derived_component_library;
    }
    return {
      ...template,
      componentClass: metadata.className,
      categoryLibrary: metadata.categoryLibraryName || template.categoryLibrary,
      params,
      terminalType: metadata.terminalTypes[0] ?? template.terminalType,
      terminalCount: metadata.terminalCount,
      terminalTypes: [...metadata.terminalTypes],
      terminalLabels: [...metadata.terminalLabels],
      terminalAnchors,
      terminalRoles: [...metadata.terminalRoles],
      terminalAssociations: metadata.isContainer ? [...metadata.terminalAssociations] : undefined,
      isContainer: metadata.isContainer,
      isDerivedComponentLibrary: metadata.isDerivedComponentLibrary,
      derivedFromComponentLibrary: metadata.isDerivedComponentLibrary ? metadata.baseComponentLibrary : undefined,
      derivedComponentLibrary: metadata.isDerivedComponentLibrary ? metadata.className : undefined,
      derivedComponentLibraryLabel: metadata.isDerivedComponentLibrary ? metadata.label : undefined
    };
  });
}

export const templateResizeTransformValue = (template: Pick<DeviceTemplate, "kind" | "params" | "allowResizeTransform">) => {
  if (template.allowResizeTransform !== undefined) {
    return template.allowResizeTransform ? "1" : "0";
  }
  return template.params[ALLOW_RESIZE_TRANSFORM_PARAM] ??
    (defaultAllowsResizeTransformForKind(template.kind) ? "1" : "0");
};

export const templateAllowsResizeTransform = (template: Pick<DeviceTemplate, "kind" | "params" | "allowResizeTransform">) =>
  templateResizeTransformValue(template) === "1";

export const DEFAULT_PARAMETER_ENUM_VALUES: Record<string, string[]> = {
  status: ["1", "0"],
  run_stat: [...RUN_STAT_ENUM_VALUES]
};

export const DEFAULT_PARAMETER_ENUM_OPTIONS: Record<string, DeviceParameterEnumOption[]> = {
  status: [
    { value: "1", label: "闭合" },
    { value: "0", label: "打开/开断" }
  ],
  run_stat: RUN_STAT_ENUM_OPTIONS.map((option) => ({ ...option }))
};

export const normalizeEnumValueList = (values: unknown, typicalValue = ""): string[] => {
  const sourceValues = Array.isArray(values) ? values : [];
  const seen = new Set<string>();
  const enumValues: string[] = [];
  for (const value of sourceValues) {
    const text = String(value ?? "").trim();
    if (!text || seen.has(text)) {
      continue;
    }
    seen.add(text);
    enumValues.push(text);
  }
  const typical = typicalValue.trim();
  if (typical && !seen.has(typical)) {
    enumValues.push(typical);
  }
  return enumValues;
};

export const definitionRowIsEnum = (row: Pick<DeviceParameterDefinition, "valueType"> | undefined) => {
  if (!row) {
    return false;
  }
  return row.valueType === "stringEnum" || row.valueType === "numberEnum" || row.valueType === "enum";
};

export const defaultEnumValuesForDefinitionRow = (row: Pick<DeviceParameterDefinition, "enName">) =>
  DEFAULT_PARAMETER_ENUM_VALUES[row.enName.trim()] ?? [];

export const defaultEnumOptionsForDefinitionRow = (row: Pick<DeviceParameterDefinition, "enName">) =>
  DEFAULT_PARAMETER_ENUM_OPTIONS[row.enName.trim()] ?? [];

export const normalizeEnumOption = (option: unknown): DeviceParameterEnumOption | null => {
  if (option && typeof option === "object" && !Array.isArray(option)) {
    const enumOption = option as Partial<DeviceParameterEnumOption>;
    const value = String(enumOption.value ?? "").trim();
    if (!value) {
      return null;
    }
    const label = String(enumOption.label ?? "").trim();
    return label ? { value, label } : { value };
  }
  const value = String(option ?? "").trim();
  return value ? { value } : null;
};

export const normalizeEnumValueType = (
  value: unknown,
  enumOptions: readonly DeviceParameterEnumOption[] = []
): DeviceParameterEnumValueType => {
  if (value === "number" || value === "string") {
    return value;
  }
  const optionValues = enumOptions.map((option) => option.value.trim()).filter(Boolean);
  return optionValues.length > 0 && optionValues.every((optionValue) => /^-?\d+(?:\.\d+)?$/.test(optionValue)) ? "number" : "string";
};

export const enumValueTypeForDefinitionRow = (
  row: Pick<DeviceParameterDefinition, "valueType" | "enumValueType">,
  enumOptions: readonly DeviceParameterEnumOption[] = []
): DeviceParameterEnumValueType => {
  if (row.valueType === "numberEnum") {
    return "number";
  }
  if (row.valueType === "stringEnum") {
    return "string";
  }
  return normalizeEnumValueType(row.enumValueType, enumOptions);
};

export const enumDefinitionValueTypeForEnumValueType = (enumValueType: DeviceParameterEnumValueType): DeviceParameterValueType =>
  enumValueType === "number" ? "numberEnum" : "stringEnum";

export const parameterValueTypeLabelForDefinitionRow = (row: DeviceParameterDefinition) => {
  const option = PARAM_VALUE_TYPE_OPTIONS.find((item) => item.value === row.valueType);
  if (option) {
    return option.label;
  }
  if (!definitionRowIsEnum(row)) {
    return row.valueType;
  }
  return enumValueTypeForDefinitionRow(row, normalizeEnumOptionsForRow(row)) === "number" ? "数字枚举" : "字符串枚举";
};

export const rawEnumValuesForRow = (row: Pick<DeviceParameterDefinition, "enName" | "typicalValue" | "enumValues" | "enumOptions">): string[] => {
  if (Array.isArray(row.enumValues) && row.enumValues.length > 0) {
    return row.enumValues.map((value) => String(value ?? ""));
  }
  if (Array.isArray(row.enumOptions) && row.enumOptions.length > 0) {
    return row.enumOptions.map((option) => String(option?.value ?? ""));
  }
  const defaultValues = defaultEnumValuesForDefinitionRow(row);
  if (defaultValues.length > 0) {
    return [...defaultValues];
  }
  const typicalValue = String(row.typicalValue ?? "").trim();
  return typicalValue ? [typicalValue] : [];
};

export const normalizeEnumOptionsForRow = (
  row: Pick<DeviceParameterDefinition, "enName" | "typicalValue" | "enumValues" | "enumOptions">
): DeviceParameterEnumOption[] => {
  const sourceOptions = Array.isArray(row.enumOptions) && row.enumOptions.length > 0
    ? row.enumOptions
    : (defaultEnumOptionsForDefinitionRow(row).length > 0 ? defaultEnumOptionsForDefinitionRow(row) : rawEnumValuesForRow(row));
  const seen = new Set<string>();
  const enumOptions: DeviceParameterEnumOption[] = [];
  const addOption = (option: unknown) => {
    const normalizedOption = normalizeEnumOption(option);
    if (!normalizedOption || seen.has(normalizedOption.value)) {
      return;
    }
    seen.add(normalizedOption.value);
    enumOptions.push(normalizedOption);
  };
  sourceOptions.forEach(addOption);
  if (Array.isArray(row.enumOptions) && row.enumOptions.length > 0) {
    rawEnumValuesForRow({ ...row, enumOptions: undefined }).forEach(addOption);
  }
  const typicalValue = String(row.typicalValue ?? "").trim();
  const typicalExists = enumOptions.some((option) => option.value === typicalValue || option.label === typicalValue);
  if (typicalValue && !typicalExists) {
    addOption(typicalValue);
  }
  return enumOptions;
};

export const enumValueFromOptions = (value: string, enumOptions: readonly DeviceParameterEnumOption[]) => {
  const text = String(value ?? "").trim();
  if (!text) {
    return "";
  }
  return enumOptions.find((option) => option.value === text)?.value ??
    enumOptions.find((option) => option.label === text)?.value ??
    text;
};

export const enumDisplayText = (option: DeviceParameterEnumOption, enumValueType?: DeviceParameterEnumValueType) => {
  const label = String(option.label ?? "").trim();
  if (enumValueType === "string") {
    return option.value;
  }
  if (!label || label === option.value) {
    return option.value;
  }
  return enumValueType === "number" ? `${label} (${option.value})` : `${option.value} / ${label}`;
};

export const enumValuesForRow = (row: Pick<DeviceParameterDefinition, "enName" | "typicalValue" | "enumValues" | "enumOptions">): string[] => {
  const enumValues = normalizeEnumValueList(normalizeEnumOptionsForRow(row).map((option) => option.value), String(row.typicalValue ?? ""));
  return enumValues;
};

export const normalizeDefinitionRowEnumFields = <T extends DeviceParameterDefinition>(row: T): T => {
  const sourceRow = normalizeRunStatParameterDefinition(row);
  if (!definitionRowIsEnum(sourceRow)) {
    const { enumValues: _enumValues, enumValueType: _enumValueType, enumOptions: _enumOptions, ...plainRow } = sourceRow;
    return plainRow as T;
  }
  const enumOptions = normalizeEnumOptionsForRow(sourceRow);
  const enumValueType = enumValueTypeForDefinitionRow(sourceRow, enumOptions);
  const enumValues = normalizeEnumValueList(enumOptions.map((option) => option.value), "");
  const typicalValue = enumValueFromOptions(String(sourceRow.typicalValue ?? ""), enumOptions);
  const { enumValueType: _enumValueType, ...plainRow } = sourceRow;
  return {
    ...plainRow,
    valueType: enumDefinitionValueTypeForEnumValueType(enumValueType),
    typicalValue: typicalValue || enumValues[0] || "",
    ...(enumValueType === "number" ? { enumValueType: "number" as const } : {}),
    enumOptions,
    enumValues
  } as T;
};

export const renderTypicalValueEditor = <T extends DeviceParameterDefinition & { id: string }>(
  row: T,
  updateRow: (rowId: string, patch: Partial<T>) => void,
  disabled = false,
  section?: string
) => {
  if (definitionRowIsEnum(row)) {
    const enumOptions = normalizeEnumOptionsForRow(row);
    const enumValueType = enumValueTypeForDefinitionRow(row, enumOptions);
    const selectedTypicalValue = enumValueFromOptions(String(row.typicalValue ?? ""), enumOptions);
    return (
      <Select
        value={selectedTypicalValue}
        disabled={disabled}
        onChange={(value) => updateRow(row.id, { typicalValue: value } as Partial<T>)}
        options={[
          ...(enumOptions.length === 0 ? [{ value: "", label: "未设置" }] : []),
          ...enumOptions.map((option) => ({
            value: option.value,
            label: enumDisplayText(option, enumValueType)
          }))
        ]}
        style={{ minWidth: 120 }}
      />
    );
  }
  return (
    <BufferedTextInput
      value={formatRatioParameterDisplayValue(row.enName, String(row.typicalValue ?? ""))}
      disabled={disabled}
      onCommit={(value) => {
        const storedValue = normalizeRatioParameterInputValue(row.enName, value, section);
        if (storedValue !== null) {
          updateRow(row.id, { typicalValue: storedValue } as Partial<T>);
        }
      }}
    />
  );
};

export const enumEditorOptionsForRow = (
  row: Pick<DeviceParameterDefinition, "enName" | "typicalValue" | "enumValues" | "enumOptions">
): DeviceParameterEnumOption[] => {
  const rawOptions = normalizeEnumOptionsForRow(row).map((option) => ({
    value: String(option?.value ?? ""),
    label: String(option?.label ?? "")
  }));
  return rawOptions.length > 0 ? rawOptions : [{ value: "", label: "" }];
};

export const enumValuesSummaryText = (
  row: Pick<DeviceParameterDefinition, "enName" | "typicalValue" | "enumValues" | "enumOptions" | "valueType" | "enumValueType">,
  visibleCount = 2
) => {
  const options = normalizeEnumOptionsForRow(row);
  if (options.length === 0) {
    return "未设置";
  }
  const showDisplayNames = enumValueTypeForDefinitionRow(row, options) === "number";
  const parts = options.slice(0, Math.max(1, visibleCount)).map((option) => {
    const value = String(option.value ?? "").trim();
    const label = String(option.label ?? "").trim();
    return showDisplayNames && label && label !== value ? `${value}=${label}` : value;
  });
  return `${options.length} 项：${parts.join("；")}${options.length > parts.length ? "；…" : ""}`;
};

export const enumEditorValidationMessage = (
  options: readonly DeviceParameterEnumOption[],
  enumValueType: DeviceParameterEnumValueType
) => {
  const values = options.map((option) => String(option?.value ?? "").trim());
  if (values.some((value) => !value)) {
    return "枚举值不能为空。";
  }
  if (new Set(values).size !== values.length) {
    return "枚举值不能重复。";
  }
  if (enumValueType === "number" && values.some((value) => !Number.isFinite(Number(value)))) {
    return "数字枚举的值必须是有效数字。";
  }
  return "";
};

function EnumValuesEditor<T extends DeviceParameterDefinition & { id: string }>({
  row,
  updateRow,
  disabled = false
}: {
  row: T;
  updateRow: (rowId: string, patch: Partial<T>) => void;
  disabled?: boolean;
}) {
  const normalizedOptions = normalizeEnumOptionsForRow(row);
  const enumValueType = enumValueTypeForDefinitionRow(row, normalizedOptions);
  const showDisplayNames = enumValueType === "number";
  const parameterName = String(row.cnName ?? "").trim() || String(row.enName ?? "").trim() || "参数";
  const summaryText = enumValuesSummaryText(row);
  const fullSummaryText = normalizedOptions.length > 0
    ? normalizedOptions.map((option) => {
        const value = String(option.value ?? "").trim();
        const label = String(option.label ?? "").trim();
        return showDisplayNames && label && label !== value ? `${value}=${label}` : value;
      }).join("；")
    : "未设置";
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draftOptions, setDraftOptions] = useState<DeviceParameterEnumOption[]>([]);
  const [draftTypicalValue, setDraftTypicalValue] = useState("");
  const [validationMessage, setValidationMessage] = useState("");
  const firstInputRef = useRef<InputRef | null>(null);

  const openDialog = () => {
    const options = enumEditorOptionsForRow(row);
    setDraftOptions(options);
    setDraftTypicalValue(enumValueFromOptions(String(row.typicalValue ?? ""), options) || options[0]?.value || "");
    setValidationMessage("");
    setDialogOpen(true);
  };
  const closeDialog = () => {
    setValidationMessage("");
    setDialogOpen(false);
  };

  useEffect(() => {
    if (!dialogOpen) {
      return undefined;
    }
    const timeoutId = window.setTimeout(() => firstInputRef.current?.focus(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [dialogOpen]);

  const updateDraftOption = (index: number, patch: Partial<DeviceParameterEnumOption>) => {
    const currentOption = draftOptions[index] ?? { value: "", label: "" };
    const nextOptions = draftOptions.map((option, optionIndex) => optionIndex === index ? { ...option, ...patch } : option);
    setDraftOptions(nextOptions);
    setValidationMessage("");
    if (typeof patch.value === "string" && (draftTypicalValue === currentOption.value || draftTypicalValue === currentOption.label)) {
      setDraftTypicalValue(patch.value);
    } else if (typeof patch.label === "string" && draftTypicalValue === currentOption.label) {
      setDraftTypicalValue(currentOption.value);
    }
  };

  const deleteDraftOption = (index: number) => {
    if (draftOptions.length <= 1) {
      return;
    }
    const removed = draftOptions[index];
    const nextOptions = draftOptions.filter((_, optionIndex) => optionIndex !== index);
    setDraftOptions(nextOptions);
    setValidationMessage("");
    if (removed && (draftTypicalValue === removed.value || draftTypicalValue === removed.label)) {
      setDraftTypicalValue(nextOptions[0]?.value ?? "");
    }
  };

  const applyDraftOptions = () => {
    if (disabled) {
      closeDialog();
      return;
    }
    const nextOptions = draftOptions.map((option) => {
      const value = String(option?.value ?? "").trim();
      const label = String(option?.label ?? "").trim();
      return showDisplayNames && label ? { value, label } : { value };
    });
    const error = enumEditorValidationMessage(nextOptions, enumValueType);
    if (error) {
      setValidationMessage(error);
      return;
    }
    const enumValues = normalizeEnumValueList(nextOptions.map((option) => option.value), "");
    updateRow(row.id, {
      enumOptions: nextOptions,
      enumValues,
      typicalValue: enumValueFromOptions(draftTypicalValue, nextOptions) || enumValues[0] || ""
    } as Partial<T>);
    closeDialog();
  };

  const dialog = dialogOpen && typeof document !== "undefined"
    ? createPortal(
        <div className="custom-param-enum-dialog-backdrop" onPointerDown={closeDialog}>
          <section
            className="custom-param-enum-dialog window-close-host"
            role="dialog"
            aria-modal="true"
            aria-label={`${parameterName}枚举项详情`}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeDialog();
              } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                event.preventDefault();
                event.stopPropagation();
                applyDraftOptions();
              }
            }}
          >
            <WindowCloseButton label="关闭枚举项详情" onClick={closeDialog} />
            <header className="custom-param-enum-dialog-header">
              <div>
                <h2>枚举项详情</h2>
                <p><strong>{parameterName}</strong>{row.enName ? <code>{row.enName}</code> : null}</p>
              </div>
            </header>
            <div className="custom-param-enum-dialog-body">
              <div className="custom-param-enum-type-row">
                <span>枚举类型</span>
                <strong>{enumValueType === "number" ? "数字枚举" : "字符串枚举"}</strong>
                <span>枚举数量</span>
                <strong>{draftOptions.length}</strong>
              </div>
              <div className="custom-param-enum-dialog-table-wrap">
                <table className="custom-param-enum-dialog-table">
                  <thead>
                    <tr>
                      <th>枚举值</th>
                      {enumValueType === "number" && <th>显示名称</th>}
                      {!disabled && <th className="custom-param-enum-dialog-operation-heading" aria-label="操作" />}
                    </tr>
                  </thead>
                  <tbody>
                    {draftOptions.map((option, index) => (
                      <tr key={`${row.id}-enum-dialog-${index}`}>
                        <td>
                          <Input
                            ref={index === 0 ? firstInputRef : undefined}
                            value={option.value}
                            disabled={disabled}
                            inputMode={enumValueType === "number" ? "decimal" : undefined}
                            aria-label={`枚举值${index + 1}`}
                            onChange={(event) => updateDraftOption(index, { value: event.target.value })}
                          />
                        </td>
                        {showDisplayNames && (
                          <td>
                            <Input
                              value={option.label ?? ""}
                              disabled={disabled}
                              placeholder="可选"
                              aria-label={`显示名称${index + 1}`}
                              onChange={(event) => updateDraftOption(index, { label: event.target.value })}
                            />
                          </td>
                        )}
                        {!disabled && (
                          <td className="custom-param-enum-dialog-operation">
                            <button
                              type="button"
                              aria-label={`删除枚举项${index + 1}`}
                              title="删除枚举项"
                              disabled={draftOptions.length <= 1}
                              onClick={() => deleteDraftOption(index)}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!disabled && (
                <Button
                  className="custom-param-enum-dialog-add"
                  onClick={() => {
                    setDraftOptions((current) => [...current, { value: "", label: "" }]);
                    setValidationMessage("");
                  }}
                >
                  <Plus size={14} aria-hidden="true" />
                  新增枚举项
                </Button>
              )}
              {validationMessage && <p className="custom-param-enum-dialog-error" role="alert">{validationMessage}</p>}
            </div>
            <footer className="custom-param-enum-dialog-footer">
              {disabled ? (
                <Button type="primary" onClick={closeDialog}>关闭</Button>
              ) : (<>
                  <Button onClick={closeDialog}>取消</Button>
                  <Button type="primary" onClick={applyDraftOptions}>
                    <Save size={14} aria-hidden="true" />
                    保存
                  </Button>
                </>)}
            </footer>
          </section>
        </div>,
        document.body
      )
    : null;

  return (<>
      <div
        className={`custom-param-enum-summary ${enumValueType === "number" ? "number-enum" : "string-enum"} ${disabled ? "readonly" : "editable"}`}
        role="button"
        tabIndex={0}
        aria-label={`${parameterName}枚举项，${disabled ? "双击查看枚举项详情" : "双击编辑枚举项"}`}
        title={`${fullSummaryText}\n${disabled ? "双击查看枚举项详情" : "双击编辑枚举项"}`}
        onDoubleClick={openDialog}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openDialog();
          }
        }}
      >
        <span>{summaryText}</span>
        <button
          type="button"
          className="custom-param-enum-summary-action"
          aria-label={`${disabled ? "查看" : "编辑"}${parameterName}枚举项详情`}
          title={disabled ? "查看枚举项详情" : "编辑枚举项"}
          onClick={(event) => {
            event.stopPropagation();
            openDialog();
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {disabled ? <ScanSearch size={14} aria-hidden="true" /> : <Pencil size={14} aria-hidden="true" />}
        </button>
      </div>
      {dialog}
    </>);
}

export const renderEnumValuesEditor = <T extends DeviceParameterDefinition & { id: string }>(
  row: T,
  updateRow: (rowId: string, patch: Partial<T>) => void,
  disabled = false
) => {
  if (!definitionRowIsEnum(row)) {
    return <span className="custom-param-enum-placeholder">-</span>;
  }
  return <EnumValuesEditor row={row} updateRow={updateRow} disabled={disabled} />;
};

function normalizeSwitchingPersistenceParams(kind: string, params: Record<string, string>) {
  const next = { ...params };
  if (next.closed_status_set === undefined && next.status_set !== undefined) {
    next.closed_status_set = next.status_set;
  }
  delete next.status_set;
  if (switchingDeviceUsesClosedStatus(kind, next) && next.closed_status === undefined && next.status !== undefined) {
    next.closed_status = next.status;
  }
  return next;
}

function normalizeClosedStatusSetDefinitions(definitions: DeviceParameterDefinition[] | undefined) {
  return definitions?.map((definition) => ({
    ...definition,
    enName: definition.enName === "status_set" ? "closed_status_set" : definition.enName,
    ...(definition.exportName === "status_set" ? { exportName: "closed_status_set" } : {})
  }));
}

function normalizeSwitchingPersistenceMeasurements(kind: string, definitions: ReturnType<typeof normalizeDeviceMeasurementDefinitions>) {
  if (!Array.isArray(definitions) || definitions.length === 0 || !switchingDeviceUsesClosedStatus(kind)) {
    return definitions;
  }
  if (definitions.some((definition) => definition.associatedField === "closed_status")) {
    return definitions;
  }
  const next = [...definitions];
  const statusIndex = next.findIndex((definition) => definition.associatedField === "status");
  next.splice(statusIndex >= 0 ? statusIndex + 1 : 0, 0, {
    measurementTypeId: "status",
    associatedField: "closed_status",
    labelOverride: "开合状态量测值"
  });
  return next;
}

export function normalizeCustomDeviceTemplates(value: unknown): DeviceTemplate[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is DeviceTemplate => Boolean(item && typeof item === "object"))
    .map((item) => {
      const template = item as DeviceTemplate & { attributeLibrary?: unknown };
      const templateRest = { ...template };
      delete (templateRest as { attributeLibrary?: unknown }).attributeLibrary;
      const rawParams = template.params ?? {};
      const explicitComponentClass = normalizeComponentLibraryName(String(template.componentClass ?? ""));
      const normalizedComponentLibraryParam = [
        rawParams.component_type,
        (rawParams as { componentLibrary?: unknown }).componentLibrary,
        (rawParams as { componentType?: unknown }).componentType
      ]
        .map((value) => String(value ?? "").trim())
        .find(Boolean);
      const stateDefinitions = normalizeDeviceStateDefinitions(template.stateDefinitions ?? []);
      const terminalCount = clampNumber(Number(
        template.terminalCount ?? template.terminalAnchors?.length ?? template.terminalTypes?.length ?? 0
      ), 0, MAX_CUSTOM_DEVICE_TERMINALS);
      const sourceTerminalTypes = (template.terminalTypes ?? []) as TerminalType[];
      const terminalTypes = Array.from(
        { length: MAX_CUSTOM_DEVICE_TERMINALS },
        (_, index) => sourceTerminalTypes[index] ?? template.terminalType ?? "ac"
      ) as TerminalType[];
      const terminalAnchors = createDefaultCustomDeviceTerminalAnchors(terminalCount, template.terminalAnchors);
      const params = Object.fromEntries(
        Object.entries(rawParams).filter(([key]) =>
          key !== ALLOW_RESIZE_TRANSFORM_PARAM &&
          key !== "componentLibrary" &&
          key !== "componentType" &&
          !(key === "status" && stateDefinitions.length > 0 && !switchingDeviceUsesClosedStatus(String(template.kind ?? ""), rawParams))
        )
      );
      const normalizedParams = normalizeSwitchingPersistenceParams(
        String(template.kind ?? ""),
        normalizeLegacyGasQuantityDeviceParams(params)
      );
      if (normalizedParams.run_stat === undefined && (rawParams as { runStat?: unknown }).runStat !== undefined) {
        normalizedParams.run_stat = String((rawParams as { runStat?: unknown }).runStat ?? "");
        delete normalizedParams.runStat;
      }
      if (normalizedComponentLibraryParam) {
        normalizedParams.component_type = normalizedComponentLibraryParam;
      }
      if (!isStaticNode({ kind: String(template.kind ?? "") as DeviceKind, params })) {
        normalizedParams.run_stat = normalizeRunStatValue(normalizedParams.run_stat, "1");
      }
      const derivedFromComponentLibrary = normalizeComponentLibraryName(String(
        template.derivedFromComponentLibrary ??
        rawParams.derived_from_component_type ??
        (rawParams as { derivedFromComponentLibrary?: unknown }).derivedFromComponentLibrary ??
        ""
      ));
      const derivedComponentLibrary = normalizeComponentLibraryName(String(
        template.derivedComponentLibrary ??
        rawParams.derived_component_type ??
        (rawParams as { derivedComponentLibrary?: unknown }).derivedComponentLibrary ??
        ""
      ));
      const derivedComponentLibraryLabel = String(
        template.derivedComponentLibraryLabel ??
        rawParams.derived_component_library_label ??
        (rawParams as { derivedComponentLibraryLabel?: unknown }).derivedComponentLibraryLabel ??
        ""
      ).trim();
      const legacyDerivedComponentLibrary = normalizedComponentLibraryParam &&
        derivedFromComponentLibrary &&
        normalizedComponentLibraryParam.toLowerCase() !== derivedFromComponentLibrary.toLowerCase()
          ? normalizedComponentLibraryParam
          : "";
      const migratedDerivedComponentLibrary = derivedComponentLibrary || legacyDerivedComponentLibrary;
      const isDerivedComponentLibrary = persistenceFlagIsYes(template.isDerivedComponentLibrary) ||
        persistenceFlagIsYes(rawParams.is_derived_component_library ?? (rawParams as { isDerivedComponentLibrary?: unknown }).isDerivedComponentLibrary) ||
        Boolean(derivedFromComponentLibrary && migratedDerivedComponentLibrary);
      const componentClass = explicitComponentClass || (isDerivedComponentLibrary
        ? migratedDerivedComponentLibrary
        : normalizedComponentLibraryParam ?? "");
      if (isDerivedComponentLibrary && derivedFromComponentLibrary) {
        normalizedParams.component_type = derivedFromComponentLibrary;
        normalizedParams.derived_from_component_type = derivedFromComponentLibrary;
        normalizedParams.is_derived_component_library = "1";
        if (migratedDerivedComponentLibrary) {
          normalizedParams.derived_component_type = migratedDerivedComponentLibrary;
        } else {
          delete normalizedParams.derived_component_type;
        }
        if (derivedComponentLibraryLabel) {
          normalizedParams.derived_component_library_label = derivedComponentLibraryLabel;
        }
      } else {
        delete normalizedParams.derived_component_type;
        delete normalizedParams.derived_from_component_type;
        delete normalizedParams.derived_component_library_label;
        delete normalizedParams.is_derived_component_library;
      }
      const backgroundImage = customDeviceImageWithTerminalConnectors(
        String(normalizedParams.backgroundImage ?? ""),
        terminalTypes.slice(0, terminalCount),
        terminalAnchors
      );
      if (backgroundImage) {
        normalizedParams.backgroundImage = backgroundImage;
        normalizedParams.backgroundImageAssetId = normalizedParams.backgroundImageAssetId && backgroundImage === apiPath(`/images/${normalizedParams.backgroundImageAssetId}`)
          ? normalizedParams.backgroundImageAssetId
          : "";
      }
      return {
        ...templateRest,
        kind: String(template.kind ?? ""),
        label: String(template.label ?? template.kind ?? ""),
        // 存量模板可能存着 PascalCase 英文名，读入时统一成小写连字符（只动显示名）。
        englishName: normalizeDeviceEnglishName(template.englishName) || undefined,
        componentClass,
        categoryLibrary: template.categoryLibrary !== undefined || template.attributeLibrary !== undefined
          ? normalizeCategoryLibraryName(String(template.categoryLibrary ?? template.attributeLibrary ?? ""))
          : "",
        size: template.size ?? { width: 96, height: 62 },
        params: normalizedParams,
        terminalType: (template.terminalType ?? "ac") as TerminalType,
        terminalCount,
        terminalTypes,
        terminalLabels: (template.terminalLabels ?? []).slice(0, MAX_CUSTOM_DEVICE_TERMINALS),
        terminalAnchors,
        terminalRoles: (template.terminalRoles ?? []).slice(0, MAX_CUSTOM_DEVICE_TERMINALS) as ContainerTerminalRole[],
        terminalAssociations: (template.terminalAssociations ?? []).slice(0, MAX_CUSTOM_DEVICE_TERMINALS) as ContainerTerminalAssociationValue[],
        isContainer: Boolean(template.isContainer),
        ...(isDerivedComponentLibrary ? {
          isDerivedComponentLibrary: true,
          derivedFromComponentLibrary,
          derivedComponentLibrary: normalizedParams.derived_component_type ?? "",
          derivedComponentLibraryLabel
        } : {}),
        allowResizeTransform: templateAllowsResizeTransform({ ...template, params: rawParams }),
        custom: true,
        parameterDefinitions: normalizeClosedStatusSetDefinitions(normalizeDefinitionRows(template.parameterDefinitions ?? [])),
        measurementDefinitions: normalizeSwitchingPersistenceMeasurements(
          String(template.kind ?? ""),
          normalizeDeviceMeasurementDefinitions(template.measurementDefinitions)
        ),
        stateDefinitions
      };
    })
    .filter((item) => item.kind.trim() && item.label.trim());
}

export function normalizeGraphTemplateTypeName(name: string): string {
  return (typeof name === "string" ? name : "").trim();
}

export function normalizeGraphTemplateTypes(value: unknown, reservedTypes: readonly string[] = DEFAULT_GRAPH_TEMPLATE_TYPES): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const reserved = new Set(reservedTypes.map((type) => normalizeGraphTemplateTypeName(type).toLowerCase()));
  const seen = new Set<string>();
  return value
    .map((item) => normalizeGraphTemplateTypeName(String(item ?? "")))
    .filter((typeName) => {
      if (!typeName) {
        return false;
      }
      const key = typeName.toLowerCase();
      if (reserved.has(key) || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

export function cloneTemplatePoint(point: Point | undefined): Point | undefined {
  return point ? { x: Number(point.x) || 0, y: Number(point.y) || 0 } : undefined;
}

export function cloneGraphTemplateClipboard(clipboard: CanvasClipboard): CanvasClipboard {
  return {
    nodes: clipboard.nodes.map((node) => ({
      ...node,
      size: { ...node.size },
      position: { ...node.position },
      params: { ...node.params },
      terminals: node.terminals.map((terminal) => ({ ...terminal, anchor: { ...terminal.anchor } }))
    })),
    edges: clipboard.edges.map((item) => ({
      edge: {
        ...item.edge,
        sourcePoint: cloneTemplatePoint(item.edge.sourcePoint),
        targetPoint: cloneTemplatePoint(item.edge.targetPoint),
        manualPoints: item.edge.manualPoints?.map((point) => ({ ...point })),
        routePoints: item.edge.routePoints?.map((point) => ({ ...point }))
      },
      routePoints: item.routePoints.map((point) => ({ ...point }))
    })),
    groups: clipboard.groups.map((group) => ({
      ...group,
      nodeIds: [...group.nodeIds],
      edgeIds: [...group.edgeIds],
      childGroupIds: group.childGroupIds ? [...group.childGroupIds] : undefined
    })),
    ...(Array.isArray(clipboard.measurementGroups) && clipboard.measurementGroups.length > 0
      ? {
          measurementGroups: clipboard.measurementGroups.map((group) => ({
            ...group,
            offset: { x: Number(group.offset?.x) || 0, y: Number(group.offset?.y) || 0 },
            ...(group.groupStyleOverride ? { groupStyleOverride: { ...group.groupStyleOverride } } : {}),
            items: Array.isArray(group.items)
              ? group.items.map((item) => ({
                  ...item,
                  ...(item.styleOverride ? { styleOverride: { ...item.styleOverride } } : {})
                }))
              : []
          }))
        }
      : {})
  };
}

export function normalizeGraphTemplateClipboard(value: unknown): CanvasClipboard {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Partial<CanvasClipboard> : {};
  const nodes = Array.isArray(source.nodes)
    ? source.nodes.filter((node): node is ModelNode => Boolean(node && typeof node === "object"))
    : [];
  const edges = Array.isArray(source.edges)
    ? source.edges
      .filter((item): item is CanvasClipboard["edges"][number] => Boolean(item && typeof item === "object" && (item as CanvasClipboard["edges"][number]).edge))
      .map((item) => {
        const routePoints = Array.isArray(item.routePoints) && item.routePoints.length > 0
          ? item.routePoints
          : item.edge.routePoints && item.edge.routePoints.length > 0
            ? item.edge.routePoints
            : [item.edge.sourcePoint, ...(item.edge.manualPoints ?? []), item.edge.targetPoint].filter((point): point is Point => Boolean(point));
        return { edge: item.edge, routePoints };
      })
    : [];
  const groups = Array.isArray(source.groups)
    ? source.groups.filter((group): group is ModelGroup => Boolean(group && typeof group === "object"))
    : [];
  const measurementGroups = Array.isArray(source.measurementGroups)
    ? source.measurementGroups.filter((group): group is NonNullable<CanvasClipboard["measurementGroups"]>[number] => Boolean(group && typeof group === "object" && typeof (group as { nodeId?: unknown }).nodeId === "string"))
    : [];
  return cloneGraphTemplateClipboard({ nodes, edges, groups, ...(measurementGroups.length > 0 ? { measurementGroups } : {}) });
}

export function normalizeGraphTemplates(value: unknown): GraphTemplate[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  return value
    .filter((item): item is Partial<GraphTemplate> => Boolean(item && typeof item === "object"))
    .map((item, index) => {
      const clipboard = normalizeGraphTemplateClipboard(item.clipboard);
      const bounds = canvasClipboardBounds(clipboard);
      const fallbackWidth = bounds ? Math.max(1, Math.round(bounds.right - bounds.left)) : 1;
      const fallbackHeight = bounds ? Math.max(1, Math.round(bounds.bottom - bounds.top)) : 1;
      const rawSize = item.sourceSize && typeof item.sourceSize === "object" ? item.sourceSize : undefined;
      const sourceSize = {
        width: Math.max(1, Math.round(Number(rawSize?.width) || fallbackWidth)),
        height: Math.max(1, Math.round(Number(rawSize?.height) || fallbackHeight))
      };
      const id = String(item.id ?? `graph-template-${index + 1}`).trim() || `graph-template-${index + 1}`;
      const typeName = normalizeGraphTemplateTypeName(String(item.typeName ?? DEFAULT_GRAPH_TEMPLATE_TYPES[0]));
      const name = String(item.name ?? "").trim();
      return {
        id,
        typeName: typeName || DEFAULT_GRAPH_TEMPLATE_TYPES[0],
        name: name || `模板${index + 1}`,
        sourceSize,
        clipboard,
        createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date(0).toISOString(),
        updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : new Date(0).toISOString()
      };
    })
    .filter((template) => {
      if (!template.id || (template.clipboard.nodes.length === 0 && template.clipboard.edges.length === 0)) {
        return false;
      }
      const key = template.id.toLowerCase();
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

export function graphTemplateTypeList(customTypes: readonly string[], templates: readonly GraphTemplate[]) {
  return Array.from(new Set([
    ...DEFAULT_GRAPH_TEMPLATE_TYPES,
    ...customTypes.map(normalizeGraphTemplateTypeName).filter(Boolean),
    ...templates.map((template) => normalizeGraphTemplateTypeName(template.typeName)).filter(Boolean)
  ]));
}

export function groupGraphTemplatesByType(templates: readonly GraphTemplate[], typeNames: readonly string[]) {
  const grouped = Object.fromEntries(typeNames.map((typeName) => [typeName, [] as GraphTemplate[]]));
  for (const template of templates) {
    const typeName = normalizeGraphTemplateTypeName(template.typeName) || DEFAULT_GRAPH_TEMPLATE_TYPES[0];
    grouped[typeName] = grouped[typeName] ? [...grouped[typeName], template] : [template];
  }
  return grouped;
}

export function graphTemplateMatchesSearch(template: GraphTemplate, typeName: string, needle: string) {
  if (!needle) {
    return true;
  }
  return [typeName, template.typeName, template.name, template.id]
    .some((value) => normalizeLibrarySearchText(value).includes(needle));
}

export function filterGraphTemplatesByType(grouped: Record<string, GraphTemplate[]>, searchQuery: string) {
  const needle = normalizeLibrarySearchText(searchQuery);
  if (!needle) {
    return grouped;
  }
  return Object.fromEntries(
    Object.entries(grouped)
      .map(([typeName, templates]) => {
        const typeMatches = normalizeLibrarySearchText(typeName).includes(needle);
        const filteredTemplates = typeMatches
          ? templates
          : templates.filter((template) => graphTemplateMatchesSearch(template, typeName, needle));
        return [typeName, filteredTemplates] as const;
      })
      .filter(([, templates]) => templates.length > 0)
  );
}

export function uniqueGraphTemplateName(baseName: string, typeName: string, templates: readonly GraphTemplate[]) {
  const normalizedBase = (typeof baseName === "string" ? baseName : "").trim() || "自定义模板";
  const normalizedTypeName = (typeof typeName === "string" ? typeName : "").toLowerCase();
  const existing = new Set(
    templates
      .filter((template) => (typeof template.typeName === "string" ? template.typeName : "").toLowerCase() === normalizedTypeName)
      .map((template) => (typeof template.name === "string" ? template.name : "").toLowerCase())
  );
  if (!existing.has(normalizedBase.toLowerCase())) {
    return normalizedBase;
  }
  for (let index = 2; index < 10000; index += 1) {
    const candidate = `${normalizedBase}-${index}`;
    if (!existing.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${normalizedBase}-${Date.now()}`;
}

export function normalizeDefinitionRows(value: unknown): DeviceParameterDefinition[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is DeviceParameterDefinition => Boolean(item && typeof item === "object"))
    .map((item) => {
      const rawEnName = String((item as DeviceParameterDefinition).enName ?? "").trim();
      const enName = normalizeGasQuantityFieldName(rawEnName);
      const cnName = String((item as DeviceParameterDefinition).cnName ?? enName).trim() || enName;
      const valueType = (["integer", "float", "string", "stringEnum", "numberEnum", "enum"].includes((item as DeviceParameterDefinition).valueType)
        ? (item as DeviceParameterDefinition).valueType
        : "string") as DeviceParameterValueType;
      return normalizeDefinitionRowEnumFields({
        cnName,
        enName,
        valueType,
        typicalValue: enName === "soc"
          ? normalizeRatioParameterInputValue("soc", String((item as DeviceParameterDefinition).typicalValue ?? "")) ?? String((item as DeviceParameterDefinition).typicalValue ?? "")
          : String((item as DeviceParameterDefinition).typicalValue ?? ""),
        enumValues: (item as DeviceParameterDefinition).enumValues,
        enumValueType: (item as DeviceParameterDefinition).enumValueType,
        enumOptions: (item as DeviceParameterDefinition).enumOptions,
        readonly: templateDefinitionIsReadonly(enName, Boolean((item as DeviceParameterDefinition).readonly)),
        ...(typeof (item as DeviceParameterDefinition).exportEnabled === "boolean"
          ? { exportEnabled: (item as DeviceParameterDefinition).exportEnabled }
          : {}),
        ...(typeof (item as DeviceParameterDefinition).exportName === "string"
          ? { exportName: normalizeGasQuantityFieldName((item as DeviceParameterDefinition).exportName) }
          : {})
      });
    })
    .filter((item) => item.enName && !isReservedDeviceDefinitionParamName(item.enName));
}

export function normalizeDefinitionResizePermission(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value === "boolean") {
    return value;
  }
  const text = String(value).trim().toLowerCase();
  return text === "1" || text === "true" || text === "yes" || text === "允许" || text === "是";
}

export function normalizeDefinitionOverrideSize(value: unknown): DeviceTemplate["size"] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const source = value as Partial<DeviceTemplate["size"]>;
  const width = Number(source.width);
  const height = Number(source.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return undefined;
  }
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height))
  };
}

export function normalizeDefinitionOverrideTerminalType(value: unknown): TerminalType | undefined {
  const text = String(value ?? "").trim() as TerminalType;
  return TERMINAL_TYPE_OPTIONS.some((option) => option.value === text) ? text : undefined;
}

export function normalizeDefinitionOverrideTerminalTypes(value: unknown, count: number): TerminalType[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const normalized = value
    .slice(0, clampNumber(count || value.length, 0, MAX_CUSTOM_DEVICE_TERMINALS))
    .map(normalizeDefinitionOverrideTerminalType)
    .filter((type): type is TerminalType => Boolean(type));
  return normalized.length > 0 ? normalized : undefined;
}

export function normalizeDefinitionOverrideTerminalAnchors(value: unknown, count: number): Point[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const anchors = value
    .slice(0, clampNumber(count || value.length, 0, MAX_CUSTOM_DEVICE_TERMINALS))
    .map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return null;
      }
      const point = item as Partial<Point>;
      const x = Number(point.x);
      const y = Number(point.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return null;
      }
      return projectCustomDeviceTerminalAnchorToBoundary({ x, y });
    })
    .filter((anchor): anchor is Point => Boolean(anchor));
  return anchors.length > 0 ? anchors : undefined;
}

const GENERATED_VERTICAL_BUS_TEMPLATE_KINDS = new Set([
  "ac-bus-vertical",
  "dc-bus-vertical",
  "hydrogen-bus-vertical",
  "heat-bus-vertical"
]);

function decodedSvgDataUrl(value: unknown) {
  const image = String(value ?? "").trim();
  if (!image.startsWith("data:image/svg+xml") || !image.includes(",")) {
    return "";
  }
  try {
    return decodeURIComponent(image.slice(image.indexOf(",") + 1));
  } catch {
    return "";
  }
}

function isGeneratedVerticalBusDefaultBackground(kind: string, value: unknown) {
  if (!GENERATED_VERTICAL_BUS_TEMPLATE_KINDS.has(kind)) {
    return false;
  }
  const source = decodedSvgDataUrl(value);
  if (!source) {
    return false;
  }
  if (source.includes('data-platform-generated-default="true"')) {
    return true;
  }
  return (
    source.includes('data-state-icon-drawing="true"') &&
    source.includes('data-state-icon-preserve-view-box="true"') &&
    source.includes('data-state-icon-frame="true"') &&
    source.includes('fill="transparent" stroke="transparent" stroke-width="0"') &&
    source.includes('transform="rotate(90) scale(1 1)"') &&
    source.includes('class="bus-glyph"') &&
    source.includes('x="-50" y="-4" width="100" height="8"') &&
    source.includes('fill="#2563eb" stroke="#2563eb" stroke-width="0"')
  );
}

function removeGeneratedVerticalBusDefaultBackground(
  kind: string,
  params: Record<string, string>
) {
  if (!isGeneratedVerticalBusDefaultBackground(kind, params.backgroundImage)) {
    return params;
  }
  const next = { ...params };
  delete next.backgroundImage;
  delete next.backgroundImageAssetId;
  delete next.backgroundImageFit;
  delete next.backgroundImageCleared;
  return next;
}

export function normalizeDeviceDefinitionOverrides(value: unknown): Record<string, DeviceTemplateDefinitionOverride> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const normalized = Object.entries(value as Record<string, DeviceTemplateDefinitionOverride>).reduce<Record<string, DeviceTemplateDefinitionOverride>>(
    (overrides, [kind, override]) => {
      if (!override || typeof override !== "object") {
        return overrides;
      }
      const normalizedKind = String(override.kind ?? kind).trim();
      if (!normalizedKind) {
        return overrides;
      }
      const rawOverride = override as DeviceTemplateDefinitionOverride & Partial<DeviceTemplate>;
      const terminalCount = clampNumber(Math.round(Number(rawOverride.terminalCount ?? 0) || 0), 0, MAX_CUSTOM_DEVICE_TERMINALS);
      const terminalTypes = normalizeDefinitionOverrideTerminalTypes(rawOverride.terminalTypes, terminalCount);
      const terminalAnchors = normalizeDefinitionOverrideTerminalAnchors(rawOverride.terminalAnchors, terminalCount || terminalTypes?.length || 0);
      const stateDefinitions = Array.isArray(rawOverride.stateDefinitions)
        ? normalizeDeviceStateDefinitions(rawOverride.stateDefinitions)
        : undefined;
      const hasDerivedFlag = typeof rawOverride.isDerivedComponentLibrary === "boolean";
      const hasDerivedFrom = Object.prototype.hasOwnProperty.call(rawOverride, "derivedFromComponentLibrary");
      const hasDerivedComponent = Object.prototype.hasOwnProperty.call(rawOverride, "derivedComponentLibrary");
      const hasDerivedLabel = Object.prototype.hasOwnProperty.call(rawOverride, "derivedComponentLibraryLabel");
      const normalizedParams = normalizeSwitchingPersistenceParams(normalizedKind, removeGeneratedVerticalBusDefaultBackground(
        normalizedKind,
        normalizeLegacyGasQuantityDeviceParams(Object.fromEntries(
          Object.entries(override.params ?? {})
            .filter(([key]) => !isReservedDeviceDefinitionParamName(key))
            .map(([key, val]) => [
              key,
              key === "run_stat" ? normalizeRunStatValue(val, "1") : String(val ?? "")
            ])
        ))
      ));
      const normalizedOverride: DeviceTemplateDefinitionOverride = {
        kind: normalizedKind,
        label: String(rawOverride.label ?? "").trim() || undefined,
        englishName: normalizeDeviceEnglishName(rawOverride.englishName) || undefined,
        params: normalizedParams,
        size: normalizeDefinitionOverrideSize(rawOverride.size),
        terminalType: normalizeDefinitionOverrideTerminalType(rawOverride.terminalType),
        terminalCount: terminalCount > 0 ? terminalCount : undefined,
        terminalTypes,
        terminalLabels: Array.isArray(rawOverride.terminalLabels)
          ? rawOverride.terminalLabels.slice(0, terminalCount || MAX_CUSTOM_DEVICE_TERMINALS).map((label) => String(label ?? ""))
          : undefined,
        terminalAnchors,
        terminalRoles: Array.isArray(rawOverride.terminalRoles)
          ? rawOverride.terminalRoles.slice(0, terminalCount || MAX_CUSTOM_DEVICE_TERMINALS) as ContainerTerminalRole[]
          : undefined,
        terminalAssociations: Array.isArray(rawOverride.terminalAssociations)
          ? rawOverride.terminalAssociations.slice(0, terminalCount || MAX_CUSTOM_DEVICE_TERMINALS) as ContainerTerminalAssociationValue[]
          : undefined,
        isContainer: typeof rawOverride.isContainer === "boolean" ? rawOverride.isContainer : undefined,
        isDerivedComponentLibrary: hasDerivedFlag ? rawOverride.isDerivedComponentLibrary : undefined,
        derivedFromComponentLibrary: hasDerivedFrom ? normalizeComponentLibraryName(String(rawOverride.derivedFromComponentLibrary ?? "")) : undefined,
        derivedComponentLibrary: hasDerivedComponent ? normalizeComponentLibraryName(String(rawOverride.derivedComponentLibrary ?? "")) : undefined,
        derivedComponentLibraryLabel: hasDerivedLabel ? String(rawOverride.derivedComponentLibraryLabel ?? "").trim() : undefined,
        allowResizeTransform: normalizeDefinitionResizePermission(rawOverride.allowResizeTransform),
        parameterDefinitions: Array.isArray(override.parameterDefinitions)
          ? normalizeClosedStatusSetDefinitions(normalizeDefinitionRows(override.parameterDefinitions))
          : undefined,
        parameterDefinitionsIntent: rawOverride.parameterDefinitionsIntent === "delete-all" &&
          Array.isArray(rawOverride.parameterDefinitions) && rawOverride.parameterDefinitions.length === 0
          ? "delete-all"
          : undefined,
        measurementDefinitions: Array.isArray(rawOverride.measurementDefinitions)
          ? normalizeSwitchingPersistenceMeasurements(
              normalizedKind,
              normalizeDeviceMeasurementDefinitions(rawOverride.measurementDefinitions)
            )
          : undefined,
        measurementDefinitionsIntent: rawOverride.measurementDefinitionsIntent === "delete-all" &&
          Array.isArray(rawOverride.measurementDefinitions) && rawOverride.measurementDefinitions.length === 0
          ? "delete-all"
          : undefined,
        stateDefinitions,
        updatedAt: typeof override.updatedAt === "string" ? override.updatedAt : undefined
      };
      overrides[normalizedKind] = Object.fromEntries(
        Object.entries(normalizedOverride).filter(([, val]) => val !== undefined)
      ) as DeviceTemplateDefinitionOverride;
      return overrides;
    },
    {}
  );
  return normalizeSharedDeviceDefinitionOverrides(normalized, DEVICE_LIBRARY);
}

type MigratableDeviceLibraryPayload = Partial<DeviceLibraryPersistencePayload> & {
  schemaVersion?: unknown;
  customAttributeLibraries?: unknown;
  customComponentTypes?: unknown;
};

function migrateDeviceLibraryPayloadV0ToV1(source: MigratableDeviceLibraryPayload): MigratableDeviceLibraryPayload {
  return {
    ...source,
    customCategoryLibraries: source.customCategoryLibraries ?? source.customAttributeLibraries as any,
    customComponentLibraries: source.customComponentLibraries ?? source.customComponentTypes as any,
    schemaVersion: 1
  };
}

function migrateDeviceLibraryPayloadV1ToV2(source: MigratableDeviceLibraryPayload): MigratableDeviceLibraryPayload {
  const rawOverrides = source.deviceDefinitionOverrides && typeof source.deviceDefinitionOverrides === "object" &&
    !Array.isArray(source.deviceDefinitionOverrides)
    ? source.deviceDefinitionOverrides
    : {};
  const deviceDefinitionOverrides = Object.fromEntries(
    Object.entries(rawOverrides).map(([kind, rawOverride]) => {
      if (!rawOverride || typeof rawOverride !== "object" || Array.isArray(rawOverride)) {
        return [kind, rawOverride];
      }
      const override = { ...rawOverride } as DeviceTemplateDefinitionOverride;
      if (Array.isArray(override.parameterDefinitions) && override.parameterDefinitions.length === 0 &&
        override.parameterDefinitionsIntent !== "delete-all") {
        delete override.parameterDefinitions;
        delete override.parameterDefinitionsIntent;
      }
      return [kind, override];
    })
  );
  return { ...source, deviceDefinitionOverrides, schemaVersion: 2 };
}

function migrateDeviceLibraryPayloadV2ToV3(source: MigratableDeviceLibraryPayload): MigratableDeviceLibraryPayload {
  return { ...source, schemaVersion: 3 };
}

function migrateDeviceLibraryPayloadV3ToV4(source: MigratableDeviceLibraryPayload): MigratableDeviceLibraryPayload {
  return { ...source, schemaVersion: 4 };
}

function migrateDeviceLibraryPayloadV4ToV5(source: MigratableDeviceLibraryPayload): MigratableDeviceLibraryPayload {
  return { ...source, schemaVersion: 5 };
}

function migrateDeviceLibraryPayloadV5ToV6(source: MigratableDeviceLibraryPayload): MigratableDeviceLibraryPayload {
  const rawOverrides = source.deviceDefinitionOverrides && typeof source.deviceDefinitionOverrides === "object" &&
    !Array.isArray(source.deviceDefinitionOverrides)
    ? source.deviceDefinitionOverrides
    : {};
  const deviceDefinitionOverrides = Object.fromEntries(
    Object.entries(rawOverrides).map(([kind, rawOverride]) => {
      if (!rawOverride || typeof rawOverride !== "object" || Array.isArray(rawOverride)) {
        return [kind, rawOverride];
      }
      const override = { ...rawOverride } as DeviceTemplateDefinitionOverride;
      const explicitlyDeletesAllMeasurements = Array.isArray(override.measurementDefinitions) &&
        override.measurementDefinitions.length === 0 && override.measurementDefinitionsIntent === "delete-all";
      if (Array.isArray(override.measurementDefinitions) && override.measurementDefinitions.length === 0 &&
        !explicitlyDeletesAllMeasurements) {
        delete override.measurementDefinitions;
      }
      if (!explicitlyDeletesAllMeasurements) {
        delete override.measurementDefinitionsIntent;
      }
      return [kind, override];
    })
  );
  return { ...source, deviceDefinitionOverrides, schemaVersion: 6 };
}

export function migrateDeviceLibraryPersistencePayload(value: unknown): MigratableDeviceLibraryPayload {
  let source = value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as MigratableDeviceLibraryPayload) }
    : {};
  let version = Number.isInteger(Number(source.schemaVersion)) ? Number(source.schemaVersion) : 0;
  if (version < 1) {
    source = migrateDeviceLibraryPayloadV0ToV1(source);
    version = 1;
  }
  if (version < 2) {
    source = migrateDeviceLibraryPayloadV1ToV2(source);
    version = 2;
  }
  if (version < 3) {
    source = migrateDeviceLibraryPayloadV2ToV3(source);
    version = 3;
  }
  if (version < 4) {
    source = migrateDeviceLibraryPayloadV3ToV4(source);
    version = 4;
  }
  if (version < 5) {
    source = migrateDeviceLibraryPayloadV4ToV5(source);
    version = 5;
  }
  if (version < 6) {
    source = migrateDeviceLibraryPayloadV5ToV6(source);
  }
  return { ...source, schemaVersion: DEVICE_LIBRARY_SCHEMA_VERSION };
}

export function normalizeDeviceLibraryPersistencePayload(value: unknown): DeviceLibraryPersistencePayload {
  const source = migrateDeviceLibraryPersistencePayload(value);
  const normalizedCustomDeviceTemplates = normalizeCustomDeviceTemplates(source.customDeviceTemplates);
  const customComponentLibraries = inferMissingCustomComponentLibraryDefinitions(
    normalizeCustomComponentLibraries(
      source.customComponentLibraries ?? source.customComponentTypes,
      E_SECTION_OPTIONS,
      [...DEVICE_LIBRARY, ...normalizedCustomDeviceTemplates]
    ),
    normalizedCustomDeviceTemplates
  );
  const customDeviceTemplates = applyComponentLibraryMetadataToCustomTemplates(
    normalizedCustomDeviceTemplates,
    customComponentLibraries
  );
  const ownership = normalizeDeviceDefinitionOwnership(
    [...DEVICE_LIBRARY, ...customDeviceTemplates],
    normalizeDeviceDefinitionOverrides(source.deviceDefinitionOverrides)
  );
  return {
    schemaVersion: DEVICE_LIBRARY_SCHEMA_VERSION,
    customDeviceTemplates: ownership.customDeviceTemplates,
    customCategoryLibraries: normalizeCustomCategoryLibraries(source.customCategoryLibraries ?? source.customAttributeLibraries),
    customComponentLibraries,
    deviceDefinitionOverrides: ownership.deviceDefinitionOverrides,
    deviceDefinitionSharedKeys: ownership.deviceDefinitionSharedKeys,
    eDeviceDefinitionLabels: normalizeStringRecord((source as any).eDeviceDefinitionLabels),
    eDeviceDefinitionClassExportEnabled: normalizeBooleanRecord((source as any).eDeviceDefinitionClassExportEnabled),
    eDeviceDefinitionFieldOrder: normalizeStringArrayRecord((source as any).eDeviceDefinitionFieldOrder),
    eDeviceDefinitionTemplateFields: normalizeObjectRecord((source as any).eDeviceDefinitionTemplateFields),
    eDeviceDefinitionTableIds: normalizeStringRecord((source as any).eDeviceDefinitionTableIds),
    customGraphTemplateTypes: normalizeGraphTemplateTypes(source.customGraphTemplateTypes),
    customGraphTemplates: normalizeGraphTemplates(source.customGraphTemplates)
  };
}

export function projectDeviceLibraryPersistencePayloadForStorage(value: unknown): DeviceLibraryPersistencePayload {
  const normalized = normalizeDeviceLibraryPersistencePayload(value);
  return {
    ...normalized,
    customDeviceTemplates: normalized.customDeviceTemplates.map(concreteDeviceTemplateForStorage)
  };
}

export function readLocalStorageJson<T>(storageKey: string, emptyJson: string, normalize: (value: unknown) => T, fallback: T): T {
  try {
    return normalize(JSON.parse(window.localStorage.getItem(storageKey) ?? emptyJson));
  } catch {
    return fallback;
  }
}

export function readLocalStorageJsonWithLegacy<T>(
  storageKey: string,
  legacyStorageKey: string,
  emptyJson: string,
  normalize: (value: unknown) => T,
  fallback: T
): T {
  try {
    const raw = window.localStorage.getItem(storageKey) ?? window.localStorage.getItem(legacyStorageKey) ?? emptyJson;
    return normalize(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

export function readCustomDeviceTemplates(): DeviceTemplate[] {
  return readLocalStorageJson(CUSTOM_DEVICE_LIBRARY_STORAGE_KEY, "[]", normalizeCustomDeviceTemplates, []);
}

export function readCustomCategoryLibraries(): CategoryLibrary[] {
  return readLocalStorageJsonWithLegacy(
    CUSTOM_CATEGORY_LIBRARIES_STORAGE_KEY,
    LEGACY_CUSTOM_CATEGORY_LIBRARIES_STORAGE_KEY,
    "[]",
    normalizeCustomCategoryLibraries,
    []
  );
}

export function readCustomComponentLibraries(): CustomComponentLibraryDefinition[] {
  return readLocalStorageJsonWithLegacy(
    CUSTOM_COMPONENT_LIBRARIES_STORAGE_KEY,
    LEGACY_CUSTOM_COMPONENT_LIBRARIES_STORAGE_KEY,
    "[]",
    normalizeCustomComponentLibraries,
    []
  );
}

export function readDeviceDefinitionOverrides(): Record<string, DeviceTemplateDefinitionOverride> {
  return readLocalStorageJson(DEVICE_DEFINITION_OVERRIDES_STORAGE_KEY, "{}", normalizeDeviceDefinitionOverrides, {});
}

export function readEDeviceDefinitionLabels(): Record<string, string> {
  return readLocalStorageJson(E_DEVICE_DEFINITION_LABELS_STORAGE_KEY, "{}", normalizeStringRecord, {});
}

export function readEDeviceDefinitionClassExportEnabled(): Record<string, boolean> {
  return readLocalStorageJson(E_DEVICE_DEFINITION_CLASS_EXPORT_STORAGE_KEY, "{}", normalizeBooleanRecord, {});
}

export function readEDeviceDefinitionFieldOrder(): Record<string, string[]> {
  return readLocalStorageJson(E_DEVICE_DEFINITION_FIELD_ORDER_STORAGE_KEY, "{}", normalizeStringArrayRecord, {});
}

export function readEDeviceDefinitionTemplateFields(): Record<string, Array<{ sourceName?: string; exportName: string; cnName: string }>> {
  return readLocalStorageJson(E_DEVICE_DEFINITION_TEMPLATE_FIELDS_STORAGE_KEY, "{}", normalizeObjectRecord, {});
}

export function readEDeviceDefinitionTableIds(): Record<string, string> {
  return readLocalStorageJson(E_DEVICE_DEFINITION_TABLE_IDS_STORAGE_KEY, "{}", normalizeStringRecord, {});
}

export function readCustomGraphTemplateTypes(): string[] {
  return readLocalStorageJson(CUSTOM_GRAPH_TEMPLATE_TYPES_STORAGE_KEY, "[]", normalizeGraphTemplateTypes, []);
}

export function readCustomGraphTemplates(): GraphTemplate[] {
  return readLocalStorageJson(CUSTOM_GRAPH_TEMPLATES_STORAGE_KEY, "[]", normalizeGraphTemplates, []);
}

export function readLocalDeviceLibraryPersistencePayload(): DeviceLibraryPersistencePayload {
  return normalizeDeviceLibraryPersistencePayload({
    customDeviceTemplates: readCustomDeviceTemplates(),
    customCategoryLibraries: readCustomCategoryLibraries(),
    customComponentLibraries: readCustomComponentLibraries(),
    deviceDefinitionOverrides: readDeviceDefinitionOverrides(),
    eDeviceDefinitionLabels: readEDeviceDefinitionLabels(),
    eDeviceDefinitionClassExportEnabled: readEDeviceDefinitionClassExportEnabled(),
    eDeviceDefinitionFieldOrder: readEDeviceDefinitionFieldOrder(),
    eDeviceDefinitionTemplateFields: readEDeviceDefinitionTemplateFields(),
    eDeviceDefinitionTableIds: readEDeviceDefinitionTableIds(),
    customGraphTemplateTypes: readCustomGraphTemplateTypes(),
    customGraphTemplates: readCustomGraphTemplates()
  });
}

// 缓存 IndexedDB 存储模块的动态导入
const deviceLibraryStoragePromise = import("../lib/deviceLibraryStorage");

const deviceLibraryLocalStorageIdleScheduler = createIdleTaskScheduler(400);
let deviceLibraryFlushRegistered = false;
function ensureDeviceLibraryUnloadFlush(): void {
  if (deviceLibraryFlushRegistered || typeof window === "undefined") return;
  deviceLibraryFlushRegistered = true;
  window.addEventListener("pagehide", () => deviceLibraryLocalStorageIdleScheduler.flush());
}

function isLocalStorageQuotaError(error: unknown): boolean {
  return error instanceof DOMException
    && (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED");
}

/** 审查 T07-P0-2：两级存储全败时必须让用户知晓数据未保存，而非静默丢失 */
function warnLocalStorageWriteFailure(error: unknown): void {
  console.error("[persist] localStorage 写入失败:", error);
  if (isLocalStorageQuotaError(error)) {
    // 经由 globalThis 读取由 main.tsx 注册的全局提示函数，避免 Node 测试加载 globalMessage.ts，同时消除 Vite 动静混引告警
    const notify = typeof globalThis !== "undefined"
      ? (globalThis as { showGlobalMessage?: (message: string) => void }).showGlobalMessage
      : undefined;
    if (typeof notify === "function") {
      notify("浏览器本地存储空间已满，本次图元库修改可能未持久化。请导出备份并清理浏览器缓存后重试。");
    }
  }
}

/**
 * 降级写入 localStorage（当 IndexedDB 失败时调用）
 */
function fallbackToLocalStorage(data: DeviceLibraryPersistencePayload): void {
  try {
    window.localStorage.setItem(CUSTOM_DEVICE_LIBRARY_STORAGE_KEY, JSON.stringify(data.customDeviceTemplates));
    window.localStorage.setItem(CUSTOM_CATEGORY_LIBRARIES_STORAGE_KEY, JSON.stringify(data.customCategoryLibraries));
    window.localStorage.setItem(CUSTOM_COMPONENT_LIBRARIES_STORAGE_KEY, JSON.stringify(data.customComponentLibraries));
    window.localStorage.setItem(DEVICE_DEFINITION_OVERRIDES_STORAGE_KEY, JSON.stringify(data.deviceDefinitionOverrides));
    window.localStorage.setItem(E_DEVICE_DEFINITION_LABELS_STORAGE_KEY, JSON.stringify(data.eDeviceDefinitionLabels ?? {}));
    window.localStorage.setItem(E_DEVICE_DEFINITION_CLASS_EXPORT_STORAGE_KEY, JSON.stringify(data.eDeviceDefinitionClassExportEnabled ?? {}));
    window.localStorage.setItem(E_DEVICE_DEFINITION_FIELD_ORDER_STORAGE_KEY, JSON.stringify(data.eDeviceDefinitionFieldOrder ?? {}));
    window.localStorage.setItem(E_DEVICE_DEFINITION_TEMPLATE_FIELDS_STORAGE_KEY, JSON.stringify(data.eDeviceDefinitionTemplateFields ?? {}));
    window.localStorage.setItem(E_DEVICE_DEFINITION_TABLE_IDS_STORAGE_KEY, JSON.stringify(data.eDeviceDefinitionTableIds ?? {}));
    window.localStorage.setItem(CUSTOM_GRAPH_TEMPLATE_TYPES_STORAGE_KEY, JSON.stringify(data.customGraphTemplateTypes));
    window.localStorage.setItem(CUSTOM_GRAPH_TEMPLATES_STORAGE_KEY, JSON.stringify(data.customGraphTemplates));
  } catch (error) {
    // 审查 T07-P0-2：IndexedDB 已失败 + localStorage 也失败 = 数据真正丢失，必须告警
    warnLocalStorageWriteFailure(error);
  }
}

export function writeLocalDeviceLibraryPersistencePayload(normalizedDeviceLibrary: DeviceLibraryPersistencePayload): void {
  normalizedDeviceLibrary = projectDeviceLibraryPersistencePayloadForStorage(normalizedDeviceLibrary);
  const persistMetadataToLocalStorage = () => {
    try {
      window.localStorage.setItem(CUSTOM_CATEGORY_LIBRARIES_STORAGE_KEY, JSON.stringify(normalizedDeviceLibrary.customCategoryLibraries));
      window.localStorage.setItem(CUSTOM_COMPONENT_LIBRARIES_STORAGE_KEY, JSON.stringify(normalizedDeviceLibrary.customComponentLibraries));
      window.localStorage.setItem(E_DEVICE_DEFINITION_LABELS_STORAGE_KEY, JSON.stringify(normalizedDeviceLibrary.eDeviceDefinitionLabels ?? {}));
      window.localStorage.setItem(E_DEVICE_DEFINITION_CLASS_EXPORT_STORAGE_KEY, JSON.stringify(normalizedDeviceLibrary.eDeviceDefinitionClassExportEnabled ?? {}));
      window.localStorage.setItem(E_DEVICE_DEFINITION_FIELD_ORDER_STORAGE_KEY, JSON.stringify(normalizedDeviceLibrary.eDeviceDefinitionFieldOrder ?? {}));
      window.localStorage.setItem(E_DEVICE_DEFINITION_TEMPLATE_FIELDS_STORAGE_KEY, JSON.stringify(normalizedDeviceLibrary.eDeviceDefinitionTemplateFields ?? {}));
      window.localStorage.setItem(E_DEVICE_DEFINITION_TABLE_IDS_STORAGE_KEY, JSON.stringify(normalizedDeviceLibrary.eDeviceDefinitionTableIds ?? {}));
    } catch (error) {
      // 本地接口定义缓存不可写时，不阻断类保存；但配额满需告警（审查 T07-P0-2）
      if (isLocalStorageQuotaError(error)) {
        warnLocalStorageWriteFailure(error);
      }
    }
  };
  // 真实浏览器中延后至空闲帧批量 JSON.stringify + 写盘（挂载 pagehide 自动 flush 防丢数），测试环境同步落盘
  const isVitestEnv = typeof process !== "undefined" && Boolean((process as { env?: Record<string, string | undefined> }).env?.VITEST);
  if (!isVitestEnv && typeof window !== "undefined" && typeof globalThis.requestIdleCallback === "function") {
    ensureDeviceLibraryUnloadFlush();
    deviceLibraryLocalStorageIdleScheduler.schedule(persistMetadataToLocalStorage);
  } else {
    persistMetadataToLocalStorage();
  }
  // 阶段 5：只写 IndexedDB，失败时降级到 localStorage
  deviceLibraryStoragePromise.then(({ saveDeviceTemplates, saveGraphTemplates, saveOverrides }) => {
    return Promise.all([
      saveDeviceTemplates(normalizedDeviceLibrary.customDeviceTemplates),
      saveGraphTemplates(normalizedDeviceLibrary.customGraphTemplates),
      saveOverrides(normalizedDeviceLibrary.deviceDefinitionOverrides)
    ]);
  }).catch((error) => {
    console.warn("[IndexedDB] 写入失败，降级到 localStorage:", error);
    fallbackToLocalStorage(normalizedDeviceLibrary);
  });
}

export function readMeasurementConfig(): PlatformMeasurementConfig {
  try {
    const raw = window.localStorage.getItem(MEASUREMENT_CONFIG_STORAGE_KEY);
    return normalizeMeasurementConfig(raw ? JSON.parse(raw) as Partial<PlatformMeasurementConfig> : DEFAULT_MEASUREMENT_CONFIG);
  } catch {
    return normalizeMeasurementConfig(DEFAULT_MEASUREMENT_CONFIG);
  }
}

export function writeMeasurementConfig(config: PlatformMeasurementConfig): void {
  try {
    window.localStorage.setItem(MEASUREMENT_CONFIG_STORAGE_KEY, JSON.stringify(normalizeMeasurementConfig(config)));
  } catch {
    // 平台量测配置不可写时，不影响当前模型编辑。
  }
}

export function readColorDisplayMode(): ColorDisplayMode {
  try {
    return window.localStorage.getItem(COLOR_DISPLAY_MODE_STORAGE_KEY) === "voltage" ? "voltage" : "energy";
  } catch {
    return "energy";
  }
}

export function readColorPalette(): ColorPalette {
  try {
    return normalizeColorPalette(JSON.parse(window.localStorage.getItem(COLOR_PALETTE_STORAGE_KEY) ?? "{}"));
  } catch {
    return normalizeColorPalette(DEFAULT_COLOR_PALETTE);
  }
}

export function readThemeMode(): CanvasThemeMode {
  try {
    return normalizeCanvasThemeMode(window.localStorage.getItem(CANVAS_THEME_STORAGE_KEY));
  } catch {
    return "light";
  }
}

export function readCustomCanvasTheme(): CustomCanvasThemeConfig {
  try {
    const raw = window.localStorage.getItem(CUSTOM_CANVAS_THEME_STORAGE_KEY);
    return normalizeCustomCanvasTheme(raw ? JSON.parse(raw) : DEFAULT_CUSTOM_CANVAS_THEME);
  } catch {
    return normalizeCustomCanvasTheme(DEFAULT_CUSTOM_CANVAS_THEME);
  }
}

export function writeCustomCanvasTheme(customTheme: CustomCanvasThemeConfig): void {
  try {
    window.localStorage.setItem(CUSTOM_CANVAS_THEME_STORAGE_KEY, JSON.stringify(normalizeCustomCanvasTheme(customTheme)));
  } catch {
    // localStorage 不可用时退化为本次会话内生效。
  }
}

export function writeThemeMode(themeMode: CanvasThemeMode): void {
  try {
    window.localStorage.setItem(CANVAS_THEME_STORAGE_KEY, normalizeCanvasThemeMode(themeMode));
  } catch {
    // localStorage 不可用时退化为本次会话内生效。
  }
}

export function readSidePanelMode(storageKey: string): SidePanelMode {
  try {
    return normalizeSidePanelMode(window.localStorage.getItem(storageKey));
  } catch {
    return "pinned";
  }
}

export function clampPanelDimension(value: number, min: number, max: number) {
  return clampNumber(Math.round(value), min, max);
}

export function clampFloatingDialogLayout(
  layout: NonNullable<FloatingDialogLayout>,
  config: { defaultWidth: number; defaultHeight: number; minWidth: number; minHeight: number; margin: number }
): NonNullable<FloatingDialogLayout> {
  const viewportWidth = typeof window === "undefined" ? layout.left + layout.width + config.margin : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? layout.top + layout.height + config.margin : window.innerHeight;
  const maxWidth = Math.max(config.minWidth, viewportWidth - config.margin * 2);
  const maxHeight = Math.max(config.minHeight, viewportHeight - config.margin * 2);
  const width = clampPanelDimension(
    Number.isFinite(layout.width) ? layout.width : config.defaultWidth,
    config.minWidth,
    maxWidth
  );
  const height = clampPanelDimension(
    Number.isFinite(layout.height) ? layout.height : config.defaultHeight,
    config.minHeight,
    maxHeight
  );
  const left = clampNumber(
    Number.isFinite(layout.left) ? layout.left : (viewportWidth - width) / 2,
    config.margin,
    Math.max(config.margin, viewportWidth - width - config.margin)
  );
  const top = clampNumber(
    Number.isFinite(layout.top) ? layout.top : (viewportHeight - height) / 2,
    config.margin,
    Math.max(config.margin, viewportHeight - height - config.margin)
  );
  return {
    left: Math.round(left),
    top: Math.round(top),
    width,
    height
  };
}

export function clampNodeDoubleClickDialogLayout(layout: NonNullable<NodeDoubleClickDialogLayout>): NonNullable<NodeDoubleClickDialogLayout> {
  return clampFloatingDialogLayout(layout, {
    defaultWidth: NODE_DOUBLE_CLICK_DIALOG_DEFAULT_WIDTH,
    defaultHeight: NODE_DOUBLE_CLICK_DIALOG_DEFAULT_HEIGHT,
    minWidth: NODE_DOUBLE_CLICK_DIALOG_MIN_WIDTH,
    minHeight: NODE_DOUBLE_CLICK_DIALOG_MIN_HEIGHT,
    margin: NODE_DOUBLE_CLICK_DIALOG_MARGIN
  });
}

export function clampDeviceLibraryDialogLayout(
  kind: DeviceLibraryDialogKind,
  layout: NonNullable<FloatingDialogLayout>
): NonNullable<FloatingDialogLayout> {
  return clampFloatingDialogLayout(layout, DEVICE_LIBRARY_DIALOG_CONFIG[kind]);
}

export function readStoredPanelDimension(storageKey: string, fallback: number, min: number, max: number) {
  try {
    const value = Number(window.localStorage.getItem(storageKey));
    return Number.isFinite(value) ? clampPanelDimension(value, min, max) : fallback;
  } catch {
    return fallback;
  }
}

export const SCHEME_EXPORT_DIRECTORY_PICKER_ID = "scheme-export";

export async function fetchBackendImageDataUrl(asset: ImageAsset) {
  const response = await fetch(asset.url || apiPath(`/images/${encodeURIComponent(asset.id)}`));
  if (!response.ok) {
    throw new Error("读取后台图片失败。");
  }
  const mimeType = response.headers.get("content-type") || asset.mimeType || "image/png";
  return imageArrayBufferToDataUrl(await response.arrayBuffer(), mimeType);
}

export function imageExportPathByIdFromAssets(assets: ImageAsset[], storedAssets: Record<string, string> = readImageAssets()) {
  return assets.reduce<Record<string, string>>((result, asset) => {
    const id = String(asset.id ?? "").trim();
    const dataUrl = storedAssets[id] || asset.url || "";
    if (id && isImageDataUrl(dataUrl)) {
      result[id] = dataUrl;
    }
    return result;
  }, {});
}

export function nodeUprightScaleTransform(node: ModelNode) {
  return `scale(${formatSvgNumber(getSafeNodeScaleX(node))} ${formatSvgNumber(getSafeNodeScaleY(node))})`;
}

export function nodeImageContentTransform(node: ModelNode) {
  return nodeGeometryTransform(node);
}

export function defaultBackgroundLayerIdsForProject(project: ProjectFile) {
  return (normalizeProjectLayers(project).layers ?? [])
    .filter((layer) => layer.visible !== false)
    .map((layer) => layer.id);
}

export function nodeTransformedHalfExtents(node: ModelNode, includeUprightContent = false) {
  const halfWidth = (node.size.width * Math.abs(getNodeScaleX(node))) / 2;
  const halfHeight = (node.size.height * Math.abs(getNodeScaleY(node))) / 2;
  const radians = degreesToRadians(node.rotation);
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const rotatedHalfWidth = halfWidth * cos + halfHeight * sin;
  const rotatedHalfHeight = halfWidth * sin + halfHeight * cos;
  return {
    halfWidth: includeUprightContent ? Math.max(halfWidth, rotatedHalfWidth) : rotatedHalfWidth,
    halfHeight: includeUprightContent ? Math.max(halfHeight, rotatedHalfHeight) : rotatedHalfHeight
  };
}

export function nodeScaledLocalHalfExtents(node: ModelNode) {
  return {
    halfWidth: (node.size.width * Math.abs(getNodeScaleX(node))) / 2,
    halfHeight: (node.size.height * Math.abs(getNodeScaleY(node))) / 2
  };
}

export function nodeRotateHandleControlPoints(
  node: ModelNode,
  rotateStemStart: number,
  rotateStemEnd: number,
  rotateHandleGap: number,
  outlinePadding = 0
) {
  const { halfHeight: nodeHalfHeight } = nodeScaledLocalHalfExtents(node);
  const halfHeight = nodeHalfHeight + Math.max(0, outlinePadding) * Math.abs(getNodeScaleY(node));
  const origin = { x: 0, y: 0 };
  return {
    stemStart: rotatePointAround({ x: 0, y: -halfHeight - rotateStemStart }, origin, node.rotation),
    stemEnd: rotatePointAround({ x: 0, y: -halfHeight - rotateStemEnd }, origin, node.rotation),
    handle: rotatePointAround({ x: 0, y: -halfHeight - rotateHandleGap }, origin, node.rotation)
  };
}

export function nodeUprightRotateHandleControlPoints(
  node: ModelNode,
  rotateStemStart: number,
  rotateStemEnd: number,
  rotateHandleGap: number
) {
  const rect = nodeUprightSelectionOutlineRect(node);
  const halfHeight = rect.height / 2;
  return {
    stemStart: { x: 0, y: -halfHeight - rotateStemStart },
    stemEnd: { x: 0, y: -halfHeight - rotateStemEnd },
    handle: { x: 0, y: -halfHeight - rotateHandleGap }
  };
}

export function scaleHandleControlPoint(
  node: ModelNode,
  handle: ScaleHandleConfig,
  handleGapX: number,
  handleGapY: number,
  outlinePadding = 0
) {
  const { halfWidth, halfHeight } = nodeScaledLocalHalfExtents(node);
  const safeOutlinePadding = Math.max(0, outlinePadding);
  const paddedHalfWidth = halfWidth + safeOutlinePadding * Math.abs(getNodeScaleX(node));
  const paddedHalfHeight = halfHeight + safeOutlinePadding * Math.abs(getNodeScaleY(node));
  const localPoint = {
    x: handle.xDirection === 0 ? 0 : handle.xDirection * (paddedHalfWidth + handleGapX),
    y: handle.yDirection === 0 ? 0 : handle.yDirection * (paddedHalfHeight + handleGapY)
  };
  return rotatePointAround(localPoint, { x: 0, y: 0 }, node.rotation);
}

export function nodeScaleHandleControlPoint(
  node: ModelNode,
  handle: ScaleHandleConfig,
  handleGapX: number,
  handleGapY: number,
  uprightStaticSelectionOutline = false,
  outlinePadding = 0
) {
  if (!uprightStaticSelectionOutline) {
    return scaleHandleControlPoint(node, handle, handleGapX, handleGapY, outlinePadding);
  }
  const rect = nodeUprightSelectionOutlineRect(node);
  return {
    x: handle.xDirection === 0 ? 0 : handle.xDirection * (rect.width / 2 + handleGapX),
    y: handle.yDirection === 0 ? 0 : handle.yDirection * (rect.height / 2 + handleGapY)
  };
}

export function scaleHandleCursorClass(handle: ScaleHandleConfig, rotationDegrees: number) {
  const direction = rotatePointAround(
    { x: handle.xDirection, y: handle.yDirection },
    { x: 0, y: 0 },
    rotationDegrees
  );
  if (Math.abs(direction.x) < 0.0001 && Math.abs(direction.y) < 0.0001) {
    return handle.className;
  }
  const angle = ((Math.atan2(direction.y, direction.x) * 180) / Math.PI + 180) % 180;
  if (angle < 22.5 || angle >= 157.5) {
    return "horizontal";
  }
  if (angle < 67.5) {
    return "diagonal-nwse";
  }
  if (angle < 112.5) {
    return "vertical";
  }
  return "diagonal-nesw";
}

export function nodeUsesUprightStaticSelectionOutline(
  node: ModelNode,
  imageHref = "",
  foregroundImageHref = ""
) {
  return (
    isStaticNode(node) &&
    Boolean(
      node.kind === "static-text" ||
      node.kind === "static-image" ||
      imageHref ||
      foregroundImageHref ||
      node.params.backgroundImage ||
      node.params.backgroundImageAssetId ||
      node.params.foregroundImage ||
      node.params.foregroundImageAssetId
    )
  );
}

export const TEXT_DOUBLE_CLICK_KINDS = new Set<string>([
  "static-text",
  "static-date",
  "static-time",
  "static-datetime",
  "static-edge-label"
]);

export const IMAGE_DOUBLE_CLICK_KINDS = new Set<string>([
  "static-image",
  "static-web"
]);

export const NODE_DOUBLE_CLICK_DIALOG_DEDUPE_MS = 350;

export const NODE_DOUBLE_CLICK_CLOSE_SUPPRESS_MS = 900;

export const cloneNodeForDoubleClickDraft = (node: ModelNode): ModelNode => ({
  ...node,
  position: { ...node.position },
  size: { ...node.size },
  params: { ...node.params },
  terminals: node.terminals.map((terminal) => ({ ...terminal }))
});

export const stringRecordShallowEqual = (first: Record<string, string>, second: Record<string, string>) => {
  const firstKeys = Object.keys(first);
  const secondKeys = Object.keys(second);
  return firstKeys.length === secondKeys.length && firstKeys.every((key) => first[key] === second[key]);
};

export const nodeDoubleClickDraftHasModelChanges = (currentNode: ModelNode, draftNode: ModelNode) =>
  currentNode.name !== draftNode.name || !stringRecordShallowEqual(currentNode.params, draftNode.params);

export const isTextDoubleClickKind = (kind: string) => TEXT_DOUBLE_CLICK_KINDS.has(kind);

export const isImageDoubleClickKind = (kind: string) => IMAGE_DOUBLE_CLICK_KINDS.has(kind);

export const nodeHasInteractionDoubleClickEditor = (node: ModelNode) =>
  isStaticButtonCapableNode(node) &&
  (
    node.kind === "static-button" ||
    node.params.buttonEnabled === "1" ||
    (node.params.buttonActionType ?? "none") !== "none"
  );

export const nodeHasTextDoubleClickEditor = (node: ModelNode) =>
  Object.prototype.hasOwnProperty.call(node.params, "text");

export const nodeHasImageDoubleClickEditor = (node: ModelNode) =>
  Boolean(
    node.params.backgroundImage ||
    node.params.backgroundImageAssetId ||
    node.params.foregroundImage ||
    node.params.foregroundImageAssetId
  );

export const doubleClickDialogKindForNode = (node: ModelNode): NodeDoubleClickDialogKind | "image" | "none" => {
  if (nodeHasInteractionDoubleClickEditor(node)) {
    return "interaction";
  }
  if (isTextDoubleClickKind(node.kind)) {
    return "text";
  }
  if (isImageDoubleClickKind(node.kind)) {
    return "image";
  }
  if (!isStaticNode(node)) {
    return "device";
  }
  if (nodeHasTextDoubleClickEditor(node)) {
    return "text";
  }
  if (nodeHasImageDoubleClickEditor(node)) {
    return "image";
  }
  return "none";
};

export function nodeUprightSelectionOutlineRect(node: ModelNode) {
  const width = Math.max(1, node.size.width * Math.abs(getNodeScaleX(node)));
  const height = Math.max(1, node.size.height * Math.abs(getNodeScaleY(node)));
  return {
    x: -width / 2,
    y: -height / 2,
    width,
    height
  };
}

export function emptySmartAlignmentAnchorMap(): SmartAlignmentAnchorMap {
  return { x: [], y: [] };
}

export function positionedNodeForSmartAlignment(node: ModelNode, position: Point): ModelNode {
  return position.x === node.position.x && position.y === node.position.y ? node : { ...node, position };
}

export function nodeTerminalOutflowSmartAlignmentAnchors(
  node: ModelNode,
  position: Point = node.position
): SmartAlignmentAnchorMap {
  const anchors = emptySmartAlignmentAnchorMap();
  if (isBusNode(node) || isStaticNode(node)) {
    return anchors;
  }
  const positionedNode = positionedNodeForSmartAlignment(node, position);
  for (const terminal of positionedNode.terminals) {
    const terminalPoint = getTerminalPoint(positionedNode, terminal.id);
    const normal = getRouteEndpointNormal(positionedNode, terminalPoint, {
      x: terminalPoint.x + 1,
      y: terminalPoint.y + 1
    }, terminal.id);
    if (normal.x !== 0) {
      anchors.y.push({
        key: `terminal-${terminal.id}`,
        value: terminalPoint.y,
        priority: 0
      });
    }
    if (normal.y !== 0) {
      anchors.x.push({
        key: `terminal-${terminal.id}`,
        value: terminalPoint.x,
        priority: 0
      });
    }
  }
  return anchors;
}

export function nodeSmartAlignmentBounds(
  node: ModelNode,
  position: Point = node.position,
  includeUprightContent = false
): RenderViewportBounds {
  const halfExtents = nodeTransformedHalfExtents(node, includeUprightContent);
  return {
    left: position.x - halfExtents.halfWidth,
    right: position.x + halfExtents.halfWidth,
    top: position.y - halfExtents.halfHeight,
    bottom: position.y + halfExtents.halfHeight
  };
}

export function nodeVisualInteractionBounds(
  node: ModelNode,
  position: Point = node.position,
  padding = 0,
  includeUprightContent = false
): RenderViewportBounds {
  const labelAwareBounds = calculateNodeVisualBounds(node, padding, position);
  if (!includeUprightContent) {
    return labelAwareBounds;
  }
  const halfExtents = nodeTransformedHalfExtents(node, true);
  return mergeRenderViewportBounds(labelAwareBounds, {
    left: position.x - halfExtents.halfWidth - padding,
    right: position.x + halfExtents.halfWidth + padding,
    top: position.y - halfExtents.halfHeight - padding,
    bottom: position.y + halfExtents.halfHeight + padding
  });
}

export type TerminalDotVisualSets = {
  busContacted?: ReadonlySet<string>;
  overlapped?: ReadonlySet<string>;
  connected?: ReadonlySet<string>;
};

export function buildSvgTerminalMarkup(
  node: ModelNode,
  colorDisplayMode: ColorDisplayMode = "energy",
  colorPalette: ColorPalette = DEFAULT_COLOR_PALETTE,
  themeMode: CanvasThemeMode = "light",
  hiddenOrVisual?: ReadonlySet<string> | TerminalDotVisualSets
) {
  if (isBusNode(node) || isStaticNode(node) || isRoutableLineDeviceKind(node.kind)) {
    return "";
  }
  const visualSets: TerminalDotVisualSets | undefined =
    hiddenOrVisual instanceof Set
      ? { busContacted: hiddenOrVisual }
      : (hiddenOrVisual as TerminalDotVisualSets | undefined);
  const nodeScaleX = getNodeScaleX(node);
  const nodeScaleY = getNodeScaleY(node);
  const inverseScaleX = nodeScaleX === 0 ? 1 : 1 / nodeScaleX;
  const inverseScaleY = nodeScaleY === 0 ? 1 : 1 / nodeScaleY;
  const dashArray = isEndpointContainerKind(node.kind) ? "" : svgStrokeDashArray(node.params.strokeStyle);
  const dashAttribute = dashArray ? ` stroke-dasharray="${escapeXml(dashArray)}"` : "";
  const dotBgStroke = themeMode === "dark" ? "#0f172a" : "#ffffff";
  return node.terminals
    .map((terminal) => {
      const renderPoint = terminalRenderLocalPoint(terminal, node.size, nodeScaleX, nodeScaleY, node.kind);
      const stub = terminalStubSegment(terminal, nodeScaleX, nodeScaleY, 24, node.kind, node.size);
      const strokeWidth = terminalStubStrokeWidth(node, terminal);
      const terminalColor = getTerminalDisplayColor(node, terminal, colorDisplayMode, colorPalette, themeMode);
      const label = `${terminal.label} / ${terminal.type.toUpperCase()}`;
      const key = `${node.id}:${terminal.id}`;
      const isBusContacted = Boolean(visualSets?.busContacted?.has(key));
      const isOverlapped = !isBusContacted && Boolean(visualSets?.overlapped?.has(key));
      const hasConnectedInfo = Boolean(visualSets?.connected);
      const isConnected = isBusContacted || isOverlapped || Boolean(visualSets?.connected?.has(key));
      let dotMarkup = "";
      if (!isBusContacted) {
        if (hasConnectedInfo && isConnected) {
          const stateClass = isOverlapped ? "overlapped connected" : "connected";
          dotMarkup = `\n  <circle class="export-terminal-dot ${terminal.type} ${stateClass}" cx="0" cy="0" r="5.8" fill="#10b981" stroke="${dotBgStroke}" stroke-width="2" vector-effect="non-scaling-stroke"><title>${escapeXml(label)}</title></circle>`;
        } else if (hasConnectedInfo && !isConnected) {
          dotMarkup = `\n  <circle class="export-terminal-dot ${terminal.type} unconnected" cx="0" cy="0" r="6" fill="${dotBgStroke}" stroke="#f59e0b" stroke-width="2.4" vector-effect="non-scaling-stroke"><title>${escapeXml(label)}</title></circle>`;
        } else {
          dotMarkup = `\n  <circle class="export-terminal-dot ${terminal.type}" cx="0" cy="0" r="6" fill="${terminalColor}" stroke="#ffffff" stroke-width="2" vector-effect="non-scaling-stroke"><title>${escapeXml(label)}</title></circle>`;
        }
      }
      return `<g class="export-terminal ${terminal.type}" data-terminal-id="${escapeXml(terminal.id)}" node-id="${escapeXml(node.id)}" transform="translate(${formatSvgNumber(renderPoint.x)} ${formatSvgNumber(renderPoint.y)}) scale(${inverseScaleX} ${inverseScaleY})">
  <line class="export-terminal-stub ${terminal.type}" x1="${stub.from.x}" y1="${stub.from.y}" x2="${stub.to.x}" y2="${stub.to.y}" stroke="${terminalColor}" stroke-width="${formatSvgNumber(strokeWidth)}" stroke-linecap="round"${dashAttribute}/>${dotMarkup}
</g>`;
    })
    .join("\n");
}

// buildDeviceTemplateIconSvg 已搬移到 ../export/device-template-icon.ts：
// 该模块是 Node 原生 TS 可直载的「单模板正文」单一实现，后端 /webgrp/symbol-export
// 复用同一份实现合成 symbol；此处 re-export 让既有导入点（右键导出图元为 SVG 等）保持不变。
export { buildDeviceTemplateIconSvg } from "../export/device-template-icon";

export function buildDeviceTemplateCopyVisualSvg(template: DeviceTemplate) {
  const width = Math.ceil(atLeastOneNumber(template.size?.width, 104));
  const height = Math.ceil(atLeastOneNumber(template.size?.height, 64));
  const visualTemplate: DeviceTemplate = {
    ...template,
    params: { ...template.params },
    terminalCount: 0,
    terminalTypes: [],
    terminalLabels: [],
    terminalAnchors: [],
    terminalRoles: [],
    terminalAssociations: []
  };
  const node = createNodeFromTemplate(visualTemplate, { x: width / 2, y: height / 2 });
  node.id = `component-copy-${String(template.kind || "component").replace(/[^A-Za-z0-9_-]+/g, "_")}`;
  node.terminals = [];
  node.params = {
    ...node.params,
    _labelVisible: "0"
  };
  return buildSvgDocument([node], [], {
    width,
    height,
    backgroundColor: "transparent",
    deviceTemplates: [visualTemplate]
  });
}

export function customComponentTreeContextMenuCapabilities(
  selection: CustomComponentTreeSelection,
  hasCopiedComponent: boolean
) {
  const isCategoryLibrary = selection.kind === "categoryLibrary";
  const isComponentLibrary = selection.kind === "componentLibrary";
  const isComponent = selection.kind === "component";
  return {
    createCategoryLibrary: true,
    createComponentLibrary: isCategoryLibrary || isComponentLibrary,
    createComponent: isComponentLibrary,
    deleteSelection: true,
    copyComponent: isComponent,
    pasteComponent: hasCopiedComponent && (isComponentLibrary || isComponent),
    exportComponentSvg: isComponent,
    importComponentSvg: isComponent
  };
}

export function placeContextMenuInViewport({
  clientX,
  clientY,
  menuWidth,
  menuHeight,
  viewportWidth,
  viewportHeight,
  margin = 8
}: {
  clientX: number;
  clientY: number;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  margin?: number;
}) {
  const safeMargin = Math.max(0, Number(margin) || 0);
  const safeMenuWidth = Math.max(0, Number(menuWidth) || 0);
  const safeMenuHeight = Math.max(0, Number(menuHeight) || 0);
  const maxLeft = Math.max(safeMargin, viewportWidth - safeMenuWidth - safeMargin);
  const maxTop = Math.max(safeMargin, viewportHeight - safeMenuHeight - safeMargin);
  const preferredLeft = clientX + safeMenuWidth + safeMargin <= viewportWidth
    ? clientX
    : clientX - safeMenuWidth;
  const preferredTop = clientY + safeMenuHeight + safeMargin <= viewportHeight
    ? clientY
    : clientY - safeMenuHeight;
  return {
    left: Math.max(safeMargin, Math.min(preferredLeft, maxLeft)),
    top: Math.max(safeMargin, Math.min(preferredTop, maxTop))
  };
}

export function treeContextMenuPointerTargetIsInside(
  menu: Pick<HTMLElement, "contains"> | null,
  target: EventTarget | null
) {
  return Boolean(menu && target && menu.contains(target as Node));
}

export type CustomComponentTreeProps = {
  libraries: string[];
  filteredByComponentLibrary: Record<string, { section: string; templates: DeviceTemplate[] }[]>;
  customComponentLibraries?: readonly CustomComponentLibraryDefinition[];
  initialCollapsedLibraries: Set<string>;
  initialCollapsedTypes: Set<string>;
  initialSelection: CustomComponentTreeSelection;
  searchQuery: string;
  onSelectCategoryLibrary: (categoryLibraryName: string) => boolean | void;
  onSelectComponent: (template: DeviceTemplate, section: string) => boolean | void;
  onSelectComponentLibrary: (categoryLibraryName: string, sectionName: string, options?: { expand?: boolean }) => boolean | void;
  onCreateCategoryLibrary: () => void;
  onCreateComponentLibrary: () => void;
  onCreateComponent: () => void;
  copiedCustomComponentTemplate?: DeviceTemplate | null;
  onCopyComponent: (template: DeviceTemplate) => void;
  onPasteComponent: (categoryLibraryName: string, sectionName: string) => void;
  onExportComponentSvg: (template: DeviceTemplate) => void;
  onImportComponentSvg: (template: DeviceTemplate) => void;
  onDeleteSelection: () => void;
  onSearchChange: (query: string) => void;
  onCollapseChange: (libraries: Set<string>, types: Set<string>) => void;
  onSelectionChange: (selection: CustomComponentTreeSelection) => void;
  /** 打开【导出图元 Symbol】弹窗（原【E文件接口定义】入口，E 文件接口定义仍可由顶栏进入）。 */
  onOpenSymbolExport: () => void;
};

function customComponentTreeSelectionsEqual(first: CustomComponentTreeSelection, second: CustomComponentTreeSelection) {
  if (first.kind !== second.kind || first.categoryLibraryName !== second.categoryLibraryName) {
    return false;
  }
  if (first.kind === "categoryLibrary" || second.kind === "categoryLibrary") {
    return true;
  }
  if (first.section !== second.section) {
    return false;
  }
  if (first.kind === "component" && second.kind === "component") {
    return first.templateKind === second.templateKind;
  }
  // 走到这里 kind 必相同（开头已挡掉不等），且都不是 categoryLibrary —— 只剩
  // componentLibrary，而它没有 templateKind，比较结果恒为相等。
  return true;
}

export type CustomComponentClassTreeNode = {
  section: string;
  templates: DeviceTemplate[];
  derivedClasses: CustomComponentClassTreeNode[];
};

export function buildCustomComponentClassTree(
  categoryLibraryName: string,
  typeGroups: readonly CategoryLibraryComponentLibraryGroup[],
  customComponentLibraries: readonly CustomComponentLibraryRef[] = [],
  searchQuery = ""
): CustomComponentClassTreeNode[] {
  const categoryLibrary = normalizeCategoryLibraryName(categoryLibraryName);
  const searchNeedle = normalizeLibrarySearchText(searchQuery);
  const nodesByKey = new Map<string, CustomComponentClassTreeNode>();
  const nodesInOrder: CustomComponentClassTreeNode[] = [];
  const parentByChildKey = new Map<string, string>();

  const sectionKey = (sectionName: string) => normalizeComponentLibraryName(sectionName).toLowerCase();
  const ensureNode = (sectionName: string) => {
    const section = normalizeComponentLibraryName(sectionName);
    if (!section) {
      return undefined;
    }
    const key = sectionKey(section);
    const existing = nodesByKey.get(key);
    if (existing) {
      return existing;
    }
    const node: CustomComponentClassTreeNode = { section, templates: [], derivedClasses: [] };
    nodesByKey.set(key, node);
    nodesInOrder.push(node);
    return node;
  };
  const setParent = (childSection: string, parentSection: string, overwrite = false) => {
    const child = ensureNode(childSection);
    const parent = ensureNode(parentSection);
    if (!child || !parent) {
      return;
    }
    const childKey = sectionKey(child.section);
    const parentKey = sectionKey(parent.section);
    if (childKey === parentKey || (parentByChildKey.has(childKey) && !overwrite)) {
      return;
    }
    const previousParentKey = parentByChildKey.get(childKey);
    parentByChildKey.delete(childKey);
    let cursor: string | undefined = parentKey;
    const visited = new Set<string>();
    while (cursor && !visited.has(cursor)) {
      if (cursor === childKey) {
        if (previousParentKey) {
          parentByChildKey.set(childKey, previousParentKey);
        }
        return;
      }
      visited.add(cursor);
      cursor = parentByChildKey.get(cursor);
    }
    parentByChildKey.set(childKey, parentKey);
  };
  const nodeMatchesSearch = (sectionName: string) => {
    if (!searchNeedle) {
      return true;
    }
    const display = componentLibraryDisplayParts(sectionName, customComponentLibraries);
    return [sectionName, display.chinese, display.english, display.title]
      .some((value) => normalizeLibrarySearchText(value).includes(searchNeedle));
  };
  const categoryMatchesSearch = Boolean(searchNeedle) && normalizeLibrarySearchText(categoryLibrary).includes(searchNeedle);
  const appendTemplate = (node: CustomComponentClassTreeNode | undefined, template: DeviceTemplate, flatSection: string) => {
    if (!node || node.templates.some((item) => item.kind === template.kind)) {
      return;
    }
    if (
      searchNeedle &&
      !categoryMatchesSearch &&
      !nodeMatchesSearch(flatSection) &&
      !nodeMatchesSearch(node.section) &&
      !libraryTemplateMatchesSearch(template, categoryLibrary, flatSection, searchNeedle, customComponentLibraries)
    ) {
      return;
    }
    node.templates.push(template);
  };

  for (const typeGroup of typeGroups) {
    ensureNode(typeGroup.section);
  }
  for (const typeGroup of typeGroups) {
    for (const template of typeGroup.templates) {
      const derivedInfo = templateDerivedComponentLibraryInfo(template);
      if (derivedInfo) {
        const baseSection = derivedInfo.baseComponentLibrary || typeGroup.section;
        const derivedSection = derivedInfo.derivedComponentLibrary;
        setParent(derivedSection, baseSection);
        appendTemplate(ensureNode(derivedSection), template, typeGroup.section);
      } else {
        appendTemplate(ensureNode(typeGroup.section), template, typeGroup.section);
      }
    }
  }
  for (const definition of customComponentLibraries) {
    if (normalizeCategoryLibraryName(definition.categoryLibraryName ?? "") !== categoryLibrary) {
      continue;
    }
    ensureNode(definition.name);
    if (definition.isDerivedComponentLibrary && definition.derivedFromComponentLibrary) {
      setParent(definition.name, definition.derivedFromComponentLibrary, true);
    }
  }

  const attachedKeys = new Set<string>();
  for (const node of nodesInOrder) {
    const childKey = sectionKey(node.section);
    const parentKey = parentByChildKey.get(childKey);
    const parent = parentKey ? nodesByKey.get(parentKey) : undefined;
    if (!parent || parent === node) {
      continue;
    }
    parent.derivedClasses.push(node);
    attachedKeys.add(childKey);
  }

  const pruneNode = (node: CustomComponentClassTreeNode): CustomComponentClassTreeNode | null => {
    const derivedClasses = node.derivedClasses
      .map(pruneNode)
      .filter((item): item is CustomComponentClassTreeNode => Boolean(item));
    if (
      !searchNeedle ||
      categoryMatchesSearch ||
      nodeMatchesSearch(node.section) ||
      node.templates.length > 0 ||
      derivedClasses.length > 0
    ) {
      return { ...node, derivedClasses };
    }
    return null;
  };

  return nodesInOrder
    .filter((node) => !attachedKeys.has(sectionKey(node.section)))
    .map(pruneNode)
    .filter((node): node is CustomComponentClassTreeNode => Boolean(node));
}

const COMPONENT_CATALOG_STATIC_LIBRARY = "静态图元";

// 能流排序固定按 交流/直流/氢/热，跨端输出可比对
const ENERGY_FLOW_TYPE_ORDER: TerminalType[] = ENERGY_COLOR_ROWS.map((row) => row.type);

/** 去重 + 固定顺序。端子表可能是 ["ac","ac","ac"]（多端同流），必须去重 */
const energyFlowUnion = (values: readonly TerminalType[]): TerminalType[] => {
  const unique = new Set(values);
  return ENERGY_FLOW_TYPE_ORDER.filter((type) => unique.has(type));
};

const templateEnergyFlows = (template: DeviceTemplate): TerminalType[] => {
  // 静态图元的 terminalType 只是渲染占位（terminalCount 恒 0），不参与能流
  if (normalizeCategoryLibraryName(template.categoryLibrary) === COMPONENT_CATALOG_STATIC_LIBRARY) {
    return [];
  }
  const declared = template.terminalTypes?.length ? template.terminalTypes : [template.terminalType];
  return energyFlowUnion(declared.filter((type): type is TerminalType => Boolean(type)));
};

/**
 * 生成图元库目录树描述：类别库 / 类 / 派生类 / 图元，各自带中文名与能流。
 * 层级直接复用元件管理树的构建器（buildCustomComponentClassTree），不另造一套。
 */
export function buildComponentCatalog(options: {
  templates: readonly DeviceTemplate[];
  customComponentLibraries?: readonly CustomComponentLibraryDefinition[];
  customCategoryLibraries?: readonly CategoryLibrary[];
}): ComponentCatalog {
  const customComponentLibraries = options.customComponentLibraries ?? [];
  const grouped = groupDeviceTemplatesByCategoryLibraryAndComponentLibrary(
    [...options.templates],
    customComponentLibraries
  );
  const libraryNames = selectableCategoryLibraryList(options.customCategoryLibraries ?? [], Object.keys(grouped));

  const toClassNode = (node: CustomComponentClassTreeNode): ComponentCatalogClassNode => {
    const templates = node.templates.map((template) => ({
      kind: template.kind,
      label: template.label,
      builtin: !template.custom,
      terminalTypes: templateEnergyFlows(template)
    }));
    const derivedClasses = node.derivedClasses.map(toClassNode);
    const energyFlow = energyFlowUnion([
      ...templates.flatMap((item) => item.terminalTypes),
      ...derivedClasses.flatMap((item) => item.energyFlow ?? [])
    ]);
    return {
      className: node.section,
      label: componentLibraryDisplayParts(node.section, customComponentLibraries).chinese,
      builtin: isBuiltInComponentLibrary(node.section),
      energyFlow: energyFlow.length ? energyFlow : null,
      templates,
      derivedClasses
    };
  };

  const categoryLibraries = libraryNames.map((name) => {
    const classes = buildCustomComponentClassTree(name, grouped[name] ?? [], customComponentLibraries).map(toClassNode);
    const energyFlow = energyFlowUnion(classes.flatMap((item) => item.energyFlow ?? []));
    return {
      name,
      builtin: isBuiltInCategoryLibrary(name),
      energyFlow: energyFlow.length ? energyFlow : null,
      classes
    };
  });

  return {
    energyFlows: ENERGY_COLOR_ROWS.map((row) => ({ id: row.type, label: row.label })),
    categoryLibraries
  };
}

export function rootComponentLibraryGroupsForDisplay(
  categoryLibraryName: string,
  typeGroups: readonly CategoryLibraryComponentLibraryGroup[],
  customComponentLibraries: readonly CustomComponentLibraryRef[] = [],
  searchQuery = ""
): CategoryLibraryComponentLibraryGroup[] {
  const roots = buildCustomComponentClassTree(
    categoryLibraryName,
    typeGroups,
    customComponentLibraries
  );
  const searchNeedle = normalizeLibrarySearchText(searchQuery);
  const categoryLibrary = normalizeCategoryLibraryName(categoryLibraryName);
  const categoryMatchesSearch = Boolean(searchNeedle) && normalizeLibrarySearchText(categoryLibrary).includes(searchNeedle);
  const classMatchesSearch = (sectionName: string) => {
    if (!searchNeedle) return true;
    const display = componentLibraryDisplayParts(sectionName, customComponentLibraries);
    return [sectionName, display.chinese, display.english, display.title]
      .some((value) => normalizeLibrarySearchText(value).includes(searchNeedle));
  };
  const collectTemplates = (
    node: CustomComponentClassTreeNode,
    ancestorMatchesSearch = false
  ): { matches: boolean; templates: DeviceTemplate[] } => {
    const classMatches = ancestorMatchesSearch || categoryMatchesSearch || classMatchesSearch(node.section);
    const ownTemplates = classMatches || !searchNeedle
      ? node.templates
      : node.templates.filter((template) => libraryTemplateMatchesSearch(
          template,
          categoryLibrary,
          node.section,
          searchNeedle,
          customComponentLibraries
        ));
    const derived = node.derivedClasses.map((child) => collectTemplates(child, classMatches));
    return {
      matches: classMatches || ownTemplates.length > 0 || derived.some((result) => result.matches),
      templates: [
        ...ownTemplates,
        ...derived.flatMap((result) => result.templates)
      ]
    };
  };
  return roots.flatMap((node) => {
    const result = collectTemplates(node);
    return result.matches
      ? [{ section: node.section, templates: result.templates }]
      : [];
  });
}

function customComponentClassTreeTemplateCount(node: CustomComponentClassTreeNode): number {
  return node.templates.length + node.derivedClasses.reduce(
    (sum, derivedClass) => sum + customComponentClassTreeTemplateCount(derivedClass),
    0
  );
}

// 导出供【导出图元 Symbol】弹窗的「已选图元」清单复用：
// 缩略图必须与图元树同源渲染，否则两处同一图元会长得不一样。
export const CustomComponentTreeTemplateThumbnail = memo(function CustomComponentTreeTemplateThumbnail({
  template
}: {
  template: DeviceTemplate;
}) {
  const previewNode = useMemo(() => {
    const node = createNodeFromTemplate(template, { x: 0, y: 0 });
    // 缩略图使用自己的 viewBox 缩放；不继承画布图元倍率，避免大倍率图元被裁切。
    return { ...node, scale: 1, scaleX: 1, scaleY: 1 };
  }, [template]);
  const width = atLeastOneNumber(previewNode.size.width, 1);
  const height = atLeastOneNumber(previewNode.size.height, 1);
  const previewScale = 18 / Math.max(width, height);
  const backgroundImage = String(template.params?.backgroundImage ?? "").trim();
  return (
    <span className="custom-component-tree-thumbnail" aria-hidden="true">
      <svg viewBox="-11 -11 22 22" focusable="false">
        <g transform={`scale(${previewScale})`}>
          <MemoDeviceGlyph node={previewNode} mode="geometry" colorDisplayMode="energy" colorPalette={DEFAULT_COLOR_PALETTE} themeMode={readThemeMode()} stateVisual={null} />
          {backgroundImage && (
            <image
              href={backgroundImage}
              x={-width / 2}
              y={-height / 2}
              width={width}
              height={height}
              preserveAspectRatio="xMidYMid meet"
            />
          )}
          <MemoDeviceGlyph node={previewNode} mode="text" colorDisplayMode="energy" colorPalette={DEFAULT_COLOR_PALETTE} themeMode={readThemeMode()} stateVisual={null} />
        </g>
      </svg>
    </span>
  );
});

export const CustomComponentManagerTree = memo(function CustomComponentManagerTree({
  libraries,
  filteredByComponentLibrary,
  customComponentLibraries = [],
  initialCollapsedLibraries,
  initialCollapsedTypes,
  initialSelection,
  searchQuery,
  onSelectCategoryLibrary,
  onSelectComponent,
  onSelectComponentLibrary,
  onCreateCategoryLibrary,
  onCreateComponentLibrary,
  onCreateComponent,
  copiedCustomComponentTemplate = null,
  onCopyComponent,
  onPasteComponent,
  onExportComponentSvg,
  onImportComponentSvg,
  onDeleteSelection,
  onSearchChange,
  onCollapseChange,
  onSelectionChange,
  onOpenSymbolExport
}: CustomComponentTreeProps) {
  // 内部管理 collapsed 状态，展开/收缩不触发父组件重渲染
  const [collapsedLibraries, setCollapsedLibraries] = useState<Set<string>>(initialCollapsedLibraries);
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(initialCollapsedTypes);
  // 内部管理 selection 状态，点击立即显示选中效果
  const [selection, setSelection] = useState<CustomComponentTreeSelection>(initialSelection);
  const [treeContextMenu, setTreeContextMenu] = useState<{
    x: number;
    y: number;
    selection: CustomComponentTreeSelection;
  } | null>(null);
  const treeContextMenuRef = useRef<HTMLDivElement | null>(null);
  const [treeContextMenuPosition, setTreeContextMenuPosition] = useState({
    left: 0,
    top: 0,
    measured: false
  });

  // 同步 collapsed 到父组件（用于删除、重命名等操作）
  useEffect(() => {
    onCollapseChange(collapsedLibraries, collapsedTypes);
  }, [collapsedLibraries, collapsedTypes, onCollapseChange]);

  // 同步 selection 到父组件（用于右侧面板更新）
  useEffect(() => {
    onSelectionChange(selection);
  }, [selection, onSelectionChange]);

  useEffect(() => {
    setSelection((current) => customComponentTreeSelectionsEqual(current, initialSelection) ? current : initialSelection);
  }, [initialSelection]);

  useLayoutEffect(() => {
    if (!treeContextMenu || typeof window === "undefined") return;
    const menu = treeContextMenuRef.current;
    if (!menu) return;
    const bounds = menu.getBoundingClientRect();
    const nextPosition = placeContextMenuInViewport({
      clientX: treeContextMenu.x,
      clientY: treeContextMenu.y,
      menuWidth: bounds.width,
      menuHeight: bounds.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight
    });
    setTreeContextMenuPosition({ ...nextPosition, measured: true });
  }, [treeContextMenu]);

  useEffect(() => {
    if (!treeContextMenu) return;
    const close = () => setTreeContextMenu(null);
    const closeOnPointerDown = (event: globalThis.PointerEvent) => {
      if (treeContextMenuPointerTargetIsInside(treeContextMenuRef.current, event.target)) {
        return;
      }
      close();
    };
    const closeOnKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("pointerdown", closeOnPointerDown, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", closeOnKeyDown);
    return () => {
      window.removeEventListener("pointerdown", closeOnPointerDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", closeOnKeyDown);
    };
  }, [treeContextMenu]);

  const handleToggleLibrary = useCallback((name: string) => {
    setCollapsedLibraries((current) => {
      const next = new Set(current);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  }, []);

  const handleSelectCategoryLibrary = useCallback((categoryLibraryName: string) => {
    const selection = { kind: "categoryLibrary" as const, categoryLibraryName };
    if (onSelectCategoryLibrary(categoryLibraryName) === false) {
      return false;
    }
    setSelection(selection);
    return true;
  }, [onSelectCategoryLibrary]);

  const handleToggleType = useCallback((library: string, type: string) => {
    const typeKey = `${library}::${type}`;
    setCollapsedTypes((current) => {
      const next = new Set(current);
      if (next.has(typeKey)) {
        next.delete(typeKey);
      } else {
        next.add(typeKey);
      }
      return next;
    });
  }, []);

  const handleSelectComponentLibrary = useCallback((categoryLibraryName: string, section: string) => {
    const selection = { kind: "componentLibrary" as const, categoryLibraryName, section };
    if (onSelectComponentLibrary(categoryLibraryName, section, { expand: false }) === false) {
      return false;
    }
    setSelection(selection);
    return true;
  }, [onSelectComponentLibrary]);

  const handleSelectComponent = useCallback((template: DeviceTemplate, section: string) => {
    const categoryLibraryName = normalizeCategoryLibraryName(template.categoryLibrary);
    if (onSelectComponent(template, section) === false) {
      return false;
    }
    // 立即更新内部 selection，显示选中效果
    setSelection({ kind: "component", categoryLibraryName, section, templateKind: template.kind });
    return true;
  }, [onSelectComponent]);

  const searchNeedle = normalizeLibrarySearchText(searchQuery);
  const treeLibraries = useMemo(() => {
    if (!searchNeedle) {
      return libraries;
    }
    const next = [...libraries];
    const seen = new Set(next.map((item) => normalizeCategoryLibraryName(item).toLowerCase()));
    for (const definition of customComponentLibraries) {
      const categoryLibraryName = normalizeCategoryLibraryName(definition.categoryLibraryName);
      const display = componentLibraryDisplayParts(definition.name, customComponentLibraries);
      const matches = [categoryLibraryName, definition.name, definition.label, display.chinese, display.english]
        .filter((value): value is string => typeof value === "string")
        .some((value) => normalizeLibrarySearchText(value).includes(searchNeedle));
      const key = categoryLibraryName.toLowerCase();
      if (matches && categoryLibraryName && !seen.has(key)) {
        seen.add(key);
        next.push(categoryLibraryName);
      }
    }
    return next;
  }, [customComponentLibraries, libraries, searchNeedle]);
  const classTreesByLibrary = useMemo(
    () => Object.fromEntries(treeLibraries.map((group) => [
      group,
      buildCustomComponentClassTree(
        group,
        filteredByComponentLibrary[group] ?? [],
        customComponentLibraries,
        searchNeedle
      )
    ])),
    [customComponentLibraries, filteredByComponentLibrary, searchNeedle, treeLibraries]
  );
  const componentTemplateByKind = useMemo(() => {
    const result = new Map<string, DeviceTemplate>();
    for (const groups of Object.values(filteredByComponentLibrary)) {
      for (const group of groups) {
        for (const template of group.templates) {
          result.set(template.kind, template);
        }
      }
    }
    return result;
  }, [filteredByComponentLibrary]);
  const openTreeContextMenu = (
    event: MouseEvent<HTMLElement>,
    targetSelection: CustomComponentTreeSelection,
    activateSelection?: () => boolean | void
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (activateSelection?.() === false) {
      return;
    }
    setTreeContextMenuPosition({ left: event.clientX, top: event.clientY, measured: false });
    setTreeContextMenu({
      x: event.clientX,
      y: event.clientY,
      selection: targetSelection
    });
  };
  const contextSelection = treeContextMenu?.selection ?? selection;
  const contextTemplate = contextSelection.kind === "component"
    ? componentTemplateByKind.get(contextSelection.templateKind)
    : undefined;
  const contextCapabilities = customComponentTreeContextMenuCapabilities(
    contextSelection,
    Boolean(copiedCustomComponentTemplate)
  );
  const contextTargetCategoryLibraryName = contextSelection.categoryLibraryName;
  const contextTargetSection = contextSelection.kind === "categoryLibrary" ? "" : contextSelection.section;
  const runTreeContextMenuAction = (action: () => void) => {
    setTreeContextMenu(null);
    action();
  };
  const renderClassNode = (group: string, node: CustomComponentClassTreeNode, depth = 0): ReactNode => {
    const typeKey = categoryLibraryComponentLibraryKey(group, node.section);
    const hasContent = node.templates.length > 0 || node.derivedClasses.length > 0;
    const typeCollapsed = hasContent && !searchNeedle && collapsedTypes.has(typeKey);
    const typeDisplay = componentLibraryDisplayParts(node.section, customComponentLibraries);
    const typeSelected =
      selection.kind === "componentLibrary" &&
      selection.categoryLibraryName === group &&
      selection.section === node.section;
    return (
      <section
        className={depth > 0 ? "custom-component-tree-derived" : "custom-component-tree-type"}
        key={`${group}-${node.section}`}
        data-tree-depth={depth}
      >
        <div
          className={`custom-component-tree-row type ${depth > 0 ? "derived-type" : ""} ${typeSelected ? "active" : ""}`}
          role="treeitem"
          aria-selected={typeSelected}
          aria-expanded={hasContent ? !typeCollapsed : undefined}
          onContextMenu={(event) => openTreeContextMenu(
            event,
            { kind: "componentLibrary", categoryLibraryName: group, section: node.section },
            () => handleSelectComponentLibrary(group, node.section)
          )}
        >
          {hasContent ? <button
            type="button"
            className="custom-component-tree-chevron"
            aria-label={typeCollapsed ? "展开" : "收缩"}
            onClick={() => handleToggleType(group, node.section)}
          >
            {typeCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button> : <span className="custom-component-tree-chevron-placeholder" aria-hidden="true" />}
          <button
            type="button"
            className={`custom-component-tree-row-label ${typeSelected ? "active" : ""}`}
            onClick={() => handleSelectComponentLibrary(group, node.section)}
          >
            <span className="dialog-tree-bilingual" title={typeDisplay.title}>
              <span>{typeDisplay.chinese}</span>
              <small>{typeDisplay.english}</small>
            </span>
            <strong>{customComponentClassTreeTemplateCount(node)}</strong>
          </button>
        </div>
        {!typeCollapsed && hasContent && <div className="custom-component-tree-class-content">
          {node.templates.length > 0 && <div
            className="custom-component-tree-components"
            role="group"
            aria-label={`${group}/${node.section}直属元件列表`}
          >
            {node.templates.map((template) => {
              const componentSelected =
                selection.kind === "component" &&
                selection.templateKind === template.kind;
              const componentEnglishName = String(template.englishName ?? template.kind).trim();
              return (
                <button
                  type="button"
                  key={template.kind}
                  className={`custom-component-tree-row component ${componentSelected ? "active" : ""}`}
                  role="treeitem"
                  aria-selected={componentSelected}
                  title={`${template.label} / ${componentEnglishName} / ${node.section} / ${template.custom ? "自定义" : "系统内置"}`}
                  onClick={() => handleSelectComponent(template, node.section)}
                  onContextMenu={(event) => openTreeContextMenu(
                    event,
                    {
                      kind: "component",
                      categoryLibraryName: normalizeCategoryLibraryName(template.categoryLibrary),
                      section: node.section,
                      templateKind: template.kind
                    },
                    () => handleSelectComponent(template, node.section)
                  )}
                >
                  <CustomComponentTreeTemplateThumbnail template={template} />
                  <span className="dialog-tree-bilingual dialog-tree-component-label" title={`${template.label} / ${componentEnglishName}`}>
                    <span>{template.label}</span>
                    <small>{componentEnglishName}</small>
                  </span>
                  <small>{template.custom ? "自定义" : "内置"}</small>
                </button>
              );
            })}
          </div>}
          {node.derivedClasses.length > 0 && <div
            className="custom-component-tree-derived-list"
            role="group"
            aria-label={`${group}/${node.section}派生类列表`}
          >
            {node.derivedClasses.map((derivedClass) => renderClassNode(group, derivedClass, depth + 1))}
          </div>}
        </div>}
      </section>
    );
  };
  return (
    <aside className="custom-component-manager-panel" aria-label="类别库类元件管理">
      <div className="custom-component-manager-title">
        <strong>元件结构</strong>
        <span>类别库 / 类 / 元件（右键操作）</span>
      </div>
      <div className="custom-component-manager-efile-and-search">
      <div className="custom-component-manager-efile-actions">
        <button type="button" onClick={onOpenSymbolExport} title="导出图元 Symbol（只含 style 与 defs/symbol）">
          <Download size={12} aria-hidden="true" />
          <span>导出图元Symbol</span>
        </button>
      </div>
      <div className="custom-component-tree-search-row">
        <div className="dialog-tree-search">
          <Search size={14} aria-hidden="true" />
          <input
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="搜索类别库/类/元件"
            aria-label="搜索元件结构"
          />
          {searchQuery && (
            <button type="button" aria-label="清空元件结构搜索" title="清空" onClick={() => onSearchChange("")}>
              <X size={13} />
            </button>
          )}
        </div>
        {(() => {
          // 切换折叠层全部展开/全部收缩
          const total = treeLibraries.length;
          if (total === 0) return null;
          const allExpanded = collapsedLibraries.size === 0;
          return (
            <button
              type="button"
              className="custom-component-tree-toggle-all"
              aria-label={allExpanded ? "全部收缩" : "全部展开"}
              title={allExpanded ? "全部收缩" : "全部展开"}
              onClick={() => {
                if (allExpanded) {
                  setCollapsedLibraries(new Set(treeLibraries));
                  setCollapsedTypes(new Set());
                } else {
                  setCollapsedLibraries(new Set());
                  setCollapsedTypes(new Set());
                }
              }}
            >
              {allExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          );
        })()}
      </div>
      </div>
      <div
        className="custom-component-manager-tree dialog-compact-tree"
        role="tree"
        onContextMenu={(event) => openTreeContextMenu(event, selection)}
      >
        {treeLibraries.length > 0 ? treeLibraries.map((group) => {
          const classTrees = classTreesByLibrary[group] ?? [];
          const librarySelected = selection.kind === "categoryLibrary" && selection.categoryLibraryName === group;
          const libraryCollapsed = searchNeedle ? false : collapsedLibraries.has(group);
          return (
            <section className="custom-component-tree-library" key={group}>
              <div
                className={`custom-component-tree-row library`}
                role="treeitem"
                aria-selected={librarySelected}
                aria-expanded={!libraryCollapsed}
                onContextMenu={(event) => openTreeContextMenu(
                  event,
                  { kind: "categoryLibrary", categoryLibraryName: group },
                  () => handleSelectCategoryLibrary(group)
                )}
              >
                <button
                  type="button"
                  className="custom-component-tree-chevron"
                  aria-label={libraryCollapsed ? "展开" : "收缩"}
                  onClick={() => handleToggleLibrary(group)}
                >
                  {libraryCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
                <button
                  type="button"
                  className={`custom-component-tree-row-label ${librarySelected ? "active" : ""}`}
                  onClick={() => handleSelectCategoryLibrary(group)}
                >
                  <span>{group}</span>
                  <strong>{classTrees.reduce((sum, node) => sum + customComponentClassTreeTemplateCount(node), 0)}</strong>
                </button>
              </div>
              {!libraryCollapsed && <div className="custom-component-tree-type-list" role="group">
                {classTrees.map((node) => renderClassNode(group, node))}
              </div>}
            </section>
          );
        }) : (
          <div className="dialog-tree-empty">未找到匹配元件</div>
        )}
      </div>
      {treeContextMenu && typeof document !== "undefined" && createPortal(
        <div
          ref={treeContextMenuRef}
          className="context-menu custom-component-tree-context-menu"
          role="menu"
          aria-label="元件结构右键菜单"
          style={{
            left: treeContextMenuPosition.left,
            top: treeContextMenuPosition.top,
            visibility: treeContextMenuPosition.measured ? "visible" : "hidden"
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button type="button" role="menuitem" onClick={() => runTreeContextMenuAction(onCreateCategoryLibrary)}>
            <Plus size={14} aria-hidden="true" />
            新建类别
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!contextCapabilities.createComponentLibrary}
            onClick={() => runTreeContextMenuAction(onCreateComponentLibrary)}
          >
            <Plus size={14} aria-hidden="true" />
            {contextSelection.kind === "componentLibrary" ? "新建派生类" : "新建类"}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!contextCapabilities.createComponent}
            onClick={() => runTreeContextMenuAction(onCreateComponent)}
          >
            <Plus size={14} aria-hidden="true" />
            新建元件
          </button>
          <div className="context-menu-separator" />
          <button
            type="button"
            role="menuitem"
            disabled={!contextCapabilities.copyComponent || !contextTemplate}
            onClick={() => contextTemplate && runTreeContextMenuAction(() => onCopyComponent(contextTemplate))}
          >
            <Copy size={14} aria-hidden="true" />
            复制元件
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!contextCapabilities.pasteComponent || !contextTargetSection}
            onClick={() => runTreeContextMenuAction(() => onPasteComponent(
              contextTargetCategoryLibraryName,
              contextTargetSection
            ))}
          >
            <Copy size={14} aria-hidden="true" />
            粘贴为新元件
          </button>
          <div className="context-menu-separator" />
          <button
            type="button"
            role="menuitem"
            disabled={!contextCapabilities.exportComponentSvg || !contextTemplate}
            onClick={() => contextTemplate && runTreeContextMenuAction(() => onExportComponentSvg(contextTemplate))}
          >
            <Download size={14} aria-hidden="true" />
            导出图元为 SVG
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!contextCapabilities.importComponentSvg || !contextTemplate}
            onClick={() => contextTemplate && runTreeContextMenuAction(() => onImportComponentSvg(contextTemplate))}
          >
            <FileInput size={14} aria-hidden="true" />
            导入 SVG 为图元
          </button>
          <div className="context-menu-separator" />
          <button
            type="button"
            role="menuitem"
            className="danger"
            disabled={!contextCapabilities.deleteSelection}
            onClick={() => runTreeContextMenuAction(onDeleteSelection)}
          >
            <Trash2 size={14} aria-hidden="true" />
            删除
          </button>
        </div>,
        document.body
      )}
    </aside>
  );
});

export type StableSvgMarkupChunk = {
  key: string;
  markup: string;
};

export type CachedStableSvgMarkupChunk = StableSvgMarkupChunk & {
  itemKeys: string[];
  tokens: unknown[];
};

export type StableSvgMarkupChunkCache = {
  chunks: CachedStableSvgMarkupChunk[];
};

type MemoizedItemMarkup = {
  tokens: readonly unknown[];
  markup: string;
};

// 视口变化会让分片成员整体错位（chunk 按下标切），导致每个分片都要重建标记。
// 这里按 itemKey 缓存单条图元的标记：重建时只做字符串拼接，不再重新构造
// DeviceGlyph 的 React 元素（11k 图元一次重建约 2 秒）。
const itemMarkupMemos = new WeakMap<StableSvgMarkupChunkCache, Map<string, MemoizedItemMarkup>>();

function itemMarkupMemoFor(cache: StableSvgMarkupChunkCache) {
  let memo = itemMarkupMemos.get(cache);
  if (!memo) {
    memo = new Map<string, MemoizedItemMarkup>();
    itemMarkupMemos.set(cache, memo);
  }
  return memo;
}

export type ConnectionStrokeColorCache = {
  nodeById: ReadonlyMap<string, Pick<ModelNode, "kind" | "terminals" | "params">> | null;
  token: string;
  colors: Map<string, { edge: Edge; color: string }>;
};

export type ElementTreeSource = {
  revision: number;
  layerSignature: string;
  nodes: ModelNode[];
  edges: Edge[];
};

export function tokenArraysEqual(first: readonly unknown[], second: readonly unknown[]) {
  if (first.length !== second.length) {
    return false;
  }
  for (let index = 0; index < first.length; index += 1) {
    if (first[index] !== second[index]) {
      return false;
    }
  }
  return true;
}

export function customSingleTerminalAnchorToken(node: ModelNode, template?: DeviceTemplate): string {
  if (isBusNode(node) || isStaticNode(node) || node.terminals.length !== 1) {
    return "";
  }
  const anchor = node.terminals[0]?.anchor;
  const templateAnchor = template?.terminalAnchors?.[0] ?? { x: 0.5, y: 0 };
  return anchor && (anchor.x !== templateAnchor.x || anchor.y !== templateAnchor.y)
    ? `${formatSvgNumber(anchor.x)},${formatSvgNumber(anchor.y)}`
    : "";
}

export function stableSvgMarkupChunks<T>(
  items: readonly T[],
  cache: StableSvgMarkupChunkCache,
  options: {
    chunkSize: number;
    keyPrefix: string;
    itemKey: (item: T, index: number) => string;
    itemTokens: (item: T, index: number) => readonly unknown[];
    itemMarkup: (item: T, index: number) => string;
    // 按空间分组时每个分组一个分片：视口变化只影响进出视口的分组，
    // 其余分片 key 不变、可整块复用，避免下标分片「删一个图元全量换片」。
    bucketKey?: (item: T, index: number) => string;
  }
): StableSvgMarkupChunk[] {
  if (items.length === 0) {
    cache.chunks = [];
    return [];
  }
  const groups: Array<{ key: string; items: T[]; indexes: number[] }> = [];
  if (options.bucketKey) {
    const bucketKeyFor = options.bucketKey;
    const buckets = new Map<string, { items: T[]; indexes: number[] }>();
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const key = `${options.keyPrefix}-${bucketKeyFor(item, index)}`;
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.items.push(item);
        bucket.indexes.push(index);
      } else {
        buckets.set(key, { items: [item], indexes: [index] });
      }
    }
    for (const key of [...buckets.keys()].sort()) {
      const bucket = buckets.get(key);
      if (bucket) {
        groups.push({ key, items: bucket.items, indexes: bucket.indexes });
      }
    }
  } else {
    for (let start = 0; start < items.length; start += options.chunkSize) {
      const end = Math.min(items.length, start + options.chunkSize);
      const indexes: number[] = [];
      for (let index = start; index < end; index += 1) {
        indexes.push(index);
      }
      groups.push({ key: "", items: items.slice(start, end), indexes });
    }
  }
  const itemMarkupMemo = itemMarkupMemoFor(cache);
  const previousByKey = new Map(cache.chunks.map((chunk) => [chunk.key, chunk] as const));
  const nextChunks: CachedStableSvgMarkupChunk[] = [];
  groups.forEach((group, groupIndex) => {
    const itemKeys: string[] = [];
    const tokens: unknown[] = [];
    const groupTokens: Array<readonly unknown[]> = [];
    for (let offset = 0; offset < group.items.length; offset += 1) {
      const index = group.indexes[offset];
      const item = group.items[offset];
      itemKeys.push(options.itemKey(item, index));
      const nextTokens = options.itemTokens(item, index);
      groupTokens.push(nextTokens);
      tokens.push(...nextTokens);
    }
    const key = options.bucketKey
      ? group.key
      : `${options.keyPrefix}-${groupIndex}-${itemKeys[0] ?? "empty"}-${itemKeys[itemKeys.length - 1] ?? "empty"}`;
    const previous = options.bucketKey ? previousByKey.get(key) : cache.chunks[groupIndex];
    if (
      previous &&
      previous.key === key &&
      tokenArraysEqual(previous.itemKeys, itemKeys) &&
      tokenArraysEqual(previous.tokens, tokens)
    ) {
      nextChunks.push(previous);
      return;
    }
    let markup = "";
    for (let offset = 0; offset < group.items.length; offset += 1) {
      const cachedItem = itemMarkupMemo.get(itemKeys[offset]);
      if (cachedItem && tokenArraysEqual(cachedItem.tokens, groupTokens[offset])) {
        markup += cachedItem.markup;
        continue;
      }
      const nextMarkup = options.itemMarkup(group.items[offset], group.indexes[offset]);
      itemMarkupMemo.set(itemKeys[offset], { tokens: groupTokens[offset], markup: nextMarkup });
      markup += nextMarkup;
    }
    nextChunks.push({ key, itemKeys, tokens, markup });
  });
  if (itemMarkupMemo.size > 200000) {
    itemMarkupMemo.clear();
  }
  cache.chunks = nextChunks;
  return nextChunks.map(({ key, markup }) => ({ key, markup }));
}
