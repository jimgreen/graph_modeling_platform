import { useCallback, createElement, lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MemoizedCanvasArea } from "./appCanvasArea";
import { predefinedEDeviceTemplateByFile } from "../predefinedEDeviceTemplates";
import { AppLeftPanel } from "./appLeftPanel";
import { AppRightPanel } from "./appRightPanel";
import { AppStatusbar } from "./appStatusbar";
import { AppTopbar, RecentGlyphsToolbar } from "./appTopbar";
import { AppResourceDialogs } from "./appResourceDialogs";
import { MemoizedViewSection } from "./appViewRenderBoundary";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { PluginFloatingToolbar } from "../plugins/PluginFloatingToolbar";
import { PluginPanelModal } from "../plugins/PluginPanelModal";
import { CommandPaletteHost } from "../components/CommandPaletteHost";
import { confirmAction } from "../globalDialogs";
import { IMAGE_FIT_MODE_OPTIONS, normalizeImageFitMode } from "../imageFit";
import {
  ICON_LIBRARY_PAGE_SIZE,
  iconLibraryCategoriesForSelection,
  visibleIconLibraryIcons
} from "../iconLibraryCatalog";
import { buildExportDeviceIdMap } from "../svgExportUtils";
import { E_SECTION_COLUMNS, inferESection, baseDeviceKind, isContainerKind, resolveEffectiveTemplateParameterDefinitionGroups, templateDerivedComponentLibraryInfo, parseEDeviceDefinitionFile, buildEDeviceRecords, buildEDeviceHeaderParameterRecords, orderEDeviceRecordsForExport, applyEReferenceIdValues, finalizeEDevicePreviewRecords, eOutputSectionName, eFileInterfaceDefinitionIndex, enumSelectOptionsWithCurrentValue, invalidEnumOptionLabel, modelAssociationDevicesModelTypeFailureMessage, DEVICE_LIBRARY, type DeviceParameterDefinition, type DeviceParameterEnumOption, type DeviceParameterValueType, type DeviceTemplate, type DeviceTemplateDefinitionOverride, type EDeviceExport } from "../model";
import { buildEDeviceInterfaceDefinitionRows, orderEDeviceInterfaceFields, applyPredefinedEDeviceTemplateToLibraryState, buildEFileExportOptionsFromLibrary } from "./appDeviceDefinitionFactories";
import { resolveEditableComponentLibraryDefinition } from "../componentLibraryDefinitions";
import { TOPOLOGY_WARNING_PAGE_SIZE } from "./appCoreCanvasUtilities";
import type { CustomComponentLibraryDefinition, CustomDeviceDraft, CustomParamDraft, ImageAsset, ImageFolder } from "./appCoreCanvasUtilities";
import type { MeasurementGroup } from "../measurements";
import { decodeAuto } from "../encoding/gbk";
import {
  getExportProgressState,
  isUserExportInFlight,
  openExportedFile,
  runGuardedUserExportAction,
  subscribeExportProgress,
  type SavedExportFile
} from "../fileIO";
import { interfaceCustomizationCss, isInterfaceCustomizationVisible } from "../interfaceCustomization";
import { E_DEVICE_TEMPLATE_ALLOWED_MODEL_TYPES as TEMPLATE_ALLOWED_MODEL_TYPES, eDeviceTemplateNetworkTypeMismatchMessage, eDeviceTemplateSingleTypeMismatchMessage } from "../eDeviceTemplateTypePolicy";
import { isSkipBeforeUnload } from "../spaceSwitch";
import { AppTour } from "../appTour";
// 点开才用的重型大弹窗统一按需懒加载，从首屏主包剥离；scope 上键名保持不变，消费方无感知。
const LazyEFileEditor = lazy(() => import("../EFileEditor")
  .then((module) => ({ default: module.EFileEditor })));
const LazyAllNetworkTopologyDialog = lazy(() => import("../AllNetworkTopologyDialog")
  .then((module) => ({ default: module.AllNetworkTopologyDialog })));
const LazyUserCustomizationManagerDialog = lazy(() => import("../UserCustomizationManagerDialog")
  .then((module) => ({ default: module.UserCustomizationManagerDialog })));
const LazyVoltageLevelDialog = lazy(() => import("../VoltageLevelDialog")
  .then((module) => ({ default: module.VoltageLevelDialog })));
import { buildUserCustomizationInventory, restoreUserCustomizationItems, type UserCustomizationDomain } from "../userCustomizations";
import { moveSelectedTableRows, nextTableRowSelection, uniqueCopiedFieldName } from "../definitionTableSelection";
import { WindowCloseButton } from "../WindowCloseButton";

function ExportProgressBanner() {
  const progress = useSyncExternalStore(subscribeExportProgress, getExportProgressState, getExportProgressState);
  if (!progress.active) {
    return null;
  }
  return (
    <div className="export-progress-banner" role="status" aria-live="polite">
      <span className="export-progress-spinner" aria-hidden="true" />
      <span>{progress.label || "正在导出文件…"}</span>
    </div>
  );
}
import {
  resolveComponentLibraryClassFamilyMetadata,
  resolveComponentLibraryClassMetadata
} from "../componentLibraryMetadata";

const LazyAppContextMenus = lazy(() => import("./appContextMenus")
  .then((module) => ({ default: module.AppContextMenus })));
const LazyAppProjectDialogs = lazy(() => import("./appProjectDialogs")
  .then((module) => ({ default: module.AppProjectDialogs })));
const LazyAppCanvasDialogs = lazy(() => import("./appCanvasDialogs")
  .then((module) => ({ default: module.AppCanvasDialogs })));
const LazyAppDeviceDefinitionDialogs = lazy(() => import("./appDeviceDefinitionDialogs")
  .then((module) => ({ default: module.AppDeviceDefinitionDialogs })));

export type ImagePickerLibraryTab = "image" | "icon";

export function imagePickerAssetIsBuiltinIcon(asset: any) {
  return (
    asset?.createdAt === "builtin" ||
    String(asset?.folderId ?? "") === "builtin-shared-icons" ||
    String(asset?.id ?? "").startsWith("builtin-shared-icon-")
  );
}

export function imagePickerAssetsForLibraryTab(assets: any[] = [], tab: ImagePickerLibraryTab) {
  return (assets ?? []).filter((asset) =>
    tab === "icon" ? imagePickerAssetIsBuiltinIcon(asset) : !imagePickerAssetIsBuiltinIcon(asset)
  );
}

export function imagePickerUsesLibraryTabs(imageTarget: any) {
  return Boolean(imageTarget && imageTarget.kind !== "canvasIcon" && imageTarget.kind !== "stateIconDrawing");
}

export function resolveInspectorTopologyEntry(topology: any, inspectorTopology: any, nodeId: string) {
  return inspectorTopology?.nodes?.[nodeId] ?? topology?.nodes?.[nodeId];
}

export function inspectorTabShowsDevicePanel(inspectorTab: string, hasSelectedNode: boolean) {
  return inspectorTab === "device" && hasSelectedNode;
}

export function voltageBaseSetScopeDeviceCount(
  result: { targetNodeIds?: readonly string[] } | null | undefined
) {
  return result?.targetNodeIds?.length ?? 0;
}

export function resolveDeviceModelPanelParameterKeys(
  eKeys: readonly string[] = [],
  customDefinitions: readonly Record<string, unknown>[] = [],
  fallbackKeys: readonly string[] = [],
  definitionGroups: {
    baseDefinitions?: readonly Record<string, unknown>[];
    derivedDefinitions?: readonly Record<string, unknown>[];
  } = {}
): string[] {
  const baseDefinitions = definitionGroups.baseDefinitions ?? [];
  const derivedDefinitions = definitionGroups.derivedDefinitions ?? [];
  const usesDefinitionGroups = baseDefinitions.length > 0 || derivedDefinitions.length > 0;
  const activeDefinitions = usesDefinitionGroups
    ? [...baseDefinitions, ...derivedDefinitions]
    : customDefinitions;
  const definitionKeys = activeDefinitions
    .map((definition) => String(definition.enName ?? "").trim())
    .filter(Boolean);
  const exportKeyToCustomKey = new Map<string, string>();
  activeDefinitions.forEach((definition) => {
    const customKey = String(definition.enName ?? "").trim();
    const exportKey = String(definition.exportName ?? "").trim();
    if (customKey && exportKey && exportKey !== customKey) {
      exportKeyToCustomKey.set(exportKey, customKey);
    }
  });
  const mergedKeys: string[] = [];
  const appendKey = (key: string) => {
    const normalizedKey = String(key ?? "").trim();
    if (normalizedKey && !mergedKeys.includes(normalizedKey)) {
      mergedKeys.push(normalizedKey);
    }
  };
  if (usesDefinitionGroups) {
    baseDefinitions.forEach((definition) => appendKey(String(definition.enName ?? "")));
    derivedDefinitions.forEach((definition) => appendKey(String(definition.enName ?? "")));
    return mergedKeys;
  }
  eKeys.forEach((key) => appendKey(exportKeyToCustomKey.get(key) ?? key));
  definitionKeys.forEach(appendKey);
  if (eKeys.length > 0) {
    const deviceTypeKey = exportKeyToCustomKey.get("dev_type") ?? "dev_type";
    const existingDeviceTypeIndex = mergedKeys.indexOf(deviceTypeKey);
    if (existingDeviceTypeIndex >= 0) {
      mergedKeys.splice(existingDeviceTypeIndex, 1);
    }
    const nameKey = exportKeyToCustomKey.get("name") ?? "name";
    const nameIndex = mergedKeys.indexOf(nameKey);
    mergedKeys.splice(nameIndex >= 0 ? nameIndex + 1 : 0, 0, deviceTypeKey);
  }
  if (mergedKeys.length > 0) {
    return mergedKeys;
  }
  fallbackKeys.forEach(appendKey);
  return mergedKeys;
}

export function resolveDeviceModelPanelDefinitionGroups(
  selectedTemplate: DeviceTemplate | undefined,
  libraryTemplates: readonly DeviceTemplate[] = DEVICE_LIBRARY,
  customComponentLibraries: readonly CustomComponentLibraryDefinition[] = [],
  deviceDefinitionOverrides: Readonly<Record<string, DeviceTemplateDefinitionOverride>> = {}
) {
  if (!selectedTemplate) {
    return undefined;
  }
  const derivedInfo = templateDerivedComponentLibraryInfo(selectedTemplate);
  const className = String(selectedTemplate.componentClass ?? "").trim() ||
    derivedInfo?.derivedComponentLibrary ||
    inferESection(selectedTemplate.kind, selectedTemplate.params ?? {}) ||
    String(selectedTemplate.kind ?? "").trim();
  const editableClassDefinition = resolveEditableComponentLibraryDefinition({
    className,
    categoryLibraryName: selectedTemplate.categoryLibrary,
    customComponentLibraries,
    templates: libraryTemplates,
    overrides: deviceDefinitionOverrides
  });
  if (editableClassDefinition) {
    return {
      baseDefinitions: editableClassDefinition.effectiveParameterDefinitions,
      derivedDefinitions: []
    };
  }
  return resolveEffectiveTemplateParameterDefinitionGroups(selectedTemplate, libraryTemplates);
}

export function resolveDeviceModelPanelDevType(kind: string, params: Record<string, unknown> = {}): string {
  // 容器例外:容器无 E 设备类,面板「设备类型」行显示容器元件英文名(与容器段导出同值),不显示段名 ACContainer
  // 判据与 inferESection 同源(先 baseDeviceKind 再判):将来若出 -vertical 容器变体也照样命中
  const kindName = baseDeviceKind(kind);
  if (isContainerKind(kindName)) {
    return kindName;
  }
  const derivedInfo = templateDerivedComponentLibraryInfo({ kind, params: params as Record<string, string> });
  return [
    derivedInfo?.derivedComponentLibrary,
    params.derived_component_type,
    inferESection(kind, params as Record<string, string>),
    params.component_type,
    kind
  ].map((value) => String(value ?? "").trim()).find(Boolean) ?? "";
}

export function resolveContainerParameterViewComponentLibrary(
  node: { kind: string; params?: Record<string, string> },
  view?: { kind?: string; componentLibrary?: string } | null
): string {
  const explicitComponentLibrary = String(view?.componentLibrary ?? "").trim();
  if (explicitComponentLibrary) {
    return explicitComponentLibrary;
  }
  return view?.kind === "container" ? inferESection(node.kind, node.params ?? {}) : "";
}

export function buildEDeviceInterfaceDefinitionTree(rows: readonly any[] = [], libraryTemplates: readonly any[] = []) {
  const categories = new Map<string, { key: string; label: string; rows: any[] }>();
  for (const row of rows ?? []) {
    const label = String(row?.categoryLibrary ?? "").trim() || "未分类";
    const key = label.toLowerCase();
    const category = categories.get(key) ?? { key: `category:${key}`, label, rows: [] };
    category.rows.push(row);
    categories.set(key, category);
  }

  // 无模板时回退到原逻辑：用派生类作为子项
  if (!libraryTemplates || libraryTemplates.length === 0) {
    return Array.from(categories.values()).map((category) => {
      const rowByLibrary = new Map(
        category.rows.map((row) => [String(row?.componentLibrary ?? "").trim().toLowerCase(), row])
      );
      const nestedLibraries = new Set<string>();
      const childrenByBaseLibrary = new Map<string, any[]>();
      for (const row of category.rows) {
        const componentLibrary = String(row?.componentLibrary ?? "").trim().toLowerCase();
        const baseComponentLibrary = String(row?.derivedFromComponentLibrary ?? "").trim().toLowerCase();
        if (
          !row?.isDerivedComponentLibrary ||
          !componentLibrary ||
          !baseComponentLibrary ||
          componentLibrary === baseComponentLibrary ||
          !rowByLibrary.has(baseComponentLibrary)
        ) {
          continue;
        }
        nestedLibraries.add(componentLibrary);
        const children = childrenByBaseLibrary.get(baseComponentLibrary) ?? [];
        children.push(row);
        childrenByBaseLibrary.set(baseComponentLibrary, children);
      }
      return {
        key: category.key,
        label: category.label,
        classCount: category.rows.length,
        items: category.rows
          .filter((row) => !nestedLibraries.has(String(row?.componentLibrary ?? "").trim().toLowerCase()))
          .map((row) => ({
            row,
            children: childrenByBaseLibrary.get(String(row?.componentLibrary ?? "").trim().toLowerCase()) ?? []
          }))
      };
    });
  }

  // 有模板时：用模板作为子项（与元件定义树一致）
  const rowByLibrary = new Map<string, any>();
  for (const row of rows ?? []) {
    rowByLibrary.set(String(row?.componentLibrary ?? "").trim().toLowerCase(), row);
  }

  const templatesByComponentLibrary = new Map<string, any[]>();
  for (const template of libraryTemplates ?? []) {
    const derivedInfo = templateDerivedComponentLibraryInfo(template);
    const componentLibrary = derivedInfo?.componentLibrary ?? inferESection(template.kind, template.params ?? {});
    if (!componentLibrary) {
      continue;
    }
    const key = componentLibrary.toLowerCase();
    const list = templatesByComponentLibrary.get(key) ?? [];
    list.push(template);
    templatesByComponentLibrary.set(key, list);
  }

  return Array.from(categories.values()).map((category) => {
    const categoryRows = category.rows.filter((row) => {
      const cl = String(row?.componentLibrary ?? "").trim().toLowerCase();
      return !row?.isDerivedComponentLibrary || !row?.derivedFromComponentLibrary || !rowByLibrary.has(row.derivedFromComponentLibrary.toLowerCase());
    });

    return {
      key: category.key,
      label: category.label,
      classCount: category.rows.length,
      items: categoryRows.map((row) => {
        const cl = String(row?.componentLibrary ?? "").trim().toLowerCase();
        const templates = templatesByComponentLibrary.get(cl) ?? [];
        const children = templates.map((template) => {
          const derivedInfo = templateDerivedComponentLibraryInfo(template);
          const childComponentLibrary = derivedInfo?.derivedComponentLibrary ?? row.componentLibrary;
          const childRow = rowByLibrary.get(String(childComponentLibrary).trim().toLowerCase()) ?? row;
          return {
            row: childRow,
            templateLabel: template.label || template.kind
          };
        }).filter((child, index, arr) => {
          const cl2 = String(child.row?.componentLibrary ?? "").trim().toLowerCase();
          return arr.findIndex((c) => String(c.row?.componentLibrary ?? "").trim().toLowerCase() === cl2) === index;
        });
        // 只有一个子项时提升为二级叶子，不展开
        if (children.length === 1) {
          return { row: children[0].row, children: [] };
        }
        return { row, children };
      })
    };
  });
}

export function resolveEDeviceInterfaceFieldsForDisplay(
  componentLibrary: string,
  fields: readonly any[] = [],
  configuredOrder: readonly string[] = [],
  isDerivedComponentLibrary = false
) {
  return orderEDeviceInterfaceFields(componentLibrary, fields, configuredOrder, isDerivedComponentLibrary);
}

export function moveEDeviceInterfaceFieldOrder(fields: readonly any[] = [], sourceName: string, direction: -1 | 1) {
  const order = (fields ?? []).map((field) => String(field?.sourceName ?? "").trim()).filter(Boolean);
  const currentIndex = order.indexOf(String(sourceName ?? "").trim());
  const targetIndex = currentIndex + direction;
  if (currentIndex < 0 || targetIndex < 0 || targetIndex >= order.length) {
    return order;
  }
  [order[currentIndex], order[targetIndex]] = [order[targetIndex], order[currentIndex]];
  return order;
}

export function eDeviceInterfaceDefinitionSignature(rows: readonly any[] = []) {
  const normalizedRows = (rows ?? []).map((row) => ({
    componentLibrary: String(row?.componentLibrary ?? "").trim(),
    exportEnabled: Boolean(row?.exportEnabled),
    exportName: String(row?.exportName ?? row?.componentLibrary ?? "").trim(),
    fields: (row?.fields ?? [])
      .map((field: any) => ({
        sourceName: String(field?.sourceName ?? "").trim(),
        exportEnabled: Boolean(field?.exportEnabled),
        exportName: String(field?.exportName ?? field?.sourceName ?? "").trim()
      }))
  }));
  normalizedRows.sort((left, right) => left.componentLibrary.localeCompare(right.componentLibrary));
  return JSON.stringify(normalizedRows);
}

export function eDeviceInterfaceClassDefinitionSignature(row: any) {
  if (!row) {
    return "";
  }
  return JSON.stringify({
    componentLibrary: String(row.componentLibrary ?? "").trim(),
    exportEnabled: Boolean(row.exportEnabled),
    exportName: String(row.exportName ?? row.componentLibrary ?? "").trim(),
    fields: (row.fields ?? [])
      .map((field: any) => ({
        sourceName: String(field?.sourceName ?? "").trim(),
        exportEnabled: Boolean(field?.exportEnabled),
        exportName: String(field?.exportName ?? field?.sourceName ?? "").trim()
      }))
  });
}

export function eDeviceInterfaceFieldDefinitionMatches(left: any, right: any) {
  if (!left || !right) {
    return false;
  }
  return (
    String(left.sourceName ?? "").trim() === String(right.sourceName ?? "").trim() &&
    Boolean(left.exportEnabled) === Boolean(right.exportEnabled) &&
    String(left.exportName ?? left.sourceName ?? "").trim() ===
      String(right.exportName ?? right.sourceName ?? "").trim()
  );
}

export function customDeviceDefinitionUsesIconOnly(selection: any, draft: any) {
  return selection?.kind === "component" || Boolean(String(draft?.componentKind ?? "").trim());
}

export function resolveDeviceDefinitionParameterRowsForDisplay<T extends { enName?: unknown }>(
  rows: readonly T[] = [],
  allowedRows?: readonly { enName?: unknown }[] | null,
  options: {
    baseComponentLibrary?: string;
    isDerivedComponentBaseParamName?: (fieldName: unknown, baseComponentLibrary?: string) => boolean;
  } = {}
): T[] {
  if (typeof options.isDerivedComponentBaseParamName === "function") {
    return rows.filter((row) => {
      const enName = String(row.enName ?? "").trim();
      if (!enName) {
        return true;
      }
      return !options.isDerivedComponentBaseParamName?.(enName, options.baseComponentLibrary);
    });
  }
  if (!allowedRows || allowedRows.length === 0) {
    return [...rows];
  }
  const allowedNames = new Set(
    allowedRows.map((row) => String(row.enName ?? "").trim()).filter(Boolean)
  );
  if (allowedNames.size === 0) {
    return [...rows];
  }
  return rows.filter((row) => {
    const enName = String(row.enName ?? "").trim();
    return !enName || allowedNames.has(enName);
  });
}

export function resolveCustomDeviceParameterRowsForDisplay<T extends { enName?: unknown }>(
  defaultRows: readonly T[] = [],
  customRows: readonly T[] = [],
  options: {
    isDerivedComponentLibrary?: boolean;
    baseComponentLibrary?: string;
    isDerivedComponentBaseParamName?: (fieldName: unknown, baseComponentLibrary?: string) => boolean;
  } = {}
): { defaultRows: T[]; customRows: T[] } {
  const isHiddenDerivedBaseRow = (row: T) => {
    const enName = String(row.enName ?? "").trim();
    return Boolean(
      enName &&
        options.isDerivedComponentLibrary &&
        typeof options.isDerivedComponentBaseParamName === "function" &&
        options.isDerivedComponentBaseParamName(enName, options.baseComponentLibrary)
    );
  };
  return {
    defaultRows: defaultRows.filter((row) => !isHiddenDerivedBaseRow(row)),
    customRows: customRows.filter((row) => !isHiddenDerivedBaseRow(row))
  };
}

export function resolveInspectorGraphId(nodes: any[], node: any) {
  return buildExportDeviceIdMap(nodes, new Set<string>()).get(node.id) ?? node.id;
}

// 运行时态 WS 指示灯：open=绿、connecting=黄、closed=灰；收发消息时闪烁一次。
// runtimeWsBlinkSeq 递增 → key 变化 → 重放 blink 动画。
// 悬浮提示「页面 token（= 地址栏 ?token=）」，点击复制到剪贴板 ——
// 多页面在线时 MCP 用它指定要操作哪一个页面。

// 拓扑告警面板内容组件：左侧分类 + 顶部状态Tab + 滚动懒加载列表
const TOPOLOGY_CATEGORIES = [
  { key: "all", label: "全部" },
  { key: "voltage", label: "电压" },
  { key: "capacity", label: "容量" },
  { key: "topology", label: "拓扑" },
  { key: "other", label: "其他" }
] as const;
const TOPOLOGY_LAZY_BATCH = 50;

function TopologyWarningPanelContent(props: {
  allErrors: any[];
  filteredErrors: any[];
  category: string;
  setCategory: (v: any) => void;
  status: string;
  setStatus: (v: any) => void;
  categorize: (type: string) => string;
  isBlocking: (error: any) => boolean;
  displayMessage: (msg: string) => string;
  locateError: (error: any) => void;
}) {
  const { allErrors, filteredErrors, category, setCategory, status, setStatus, categorize, isBlocking, displayMessage, locateError } = props;
  const [renderedCount, setRenderedCount] = useState(TOPOLOGY_LAZY_BATCH);
  const listRef = useRef<HTMLDivElement>(null);

  // 保存每个分类+状态组合的滚动位置
  const scrollPositionsRef = useRef<Map<string, number>>(new Map());
  // 用户是否手动选择了状态Tab（防止自动切换覆盖）
  const explicitStatusRef = useRef(false);

  // 切换分类/状态时重置懒加载计数并恢复滚动位置
  useEffect(() => {
    setRenderedCount(TOPOLOGY_LAZY_BATCH);
    const key = `${category}:${status}`;
    if (listRef.current) {
      listRef.current.scrollTop = scrollPositionsRef.current.get(key) ?? 0;
    }
  }, [category, status]);

  // 合并：分类计数（全量）+ 状态计数（当前分类下），单次遍历
  const { categoryCounts, statusCounts } = useMemo(() => {
    const catCounts: Record<string, number> = { all: allErrors.length, voltage: 0, capacity: 0, topology: 0, other: 0 };
    let curErrors = 0, curWarnings = 0, curTotal = 0;
    for (const error of allErrors) {
      const cat = categorize(error.type);
      catCounts[cat] = (catCounts[cat] || 0) + 1;
      if (category === "all" || cat === category) {
        curTotal++;
        if (isBlocking(error)) curErrors++; else curWarnings++;
      }
    }
    return { categoryCounts: catCounts, statusCounts: { all: curTotal, error: curErrors, warning: curWarnings } };
  }, [allErrors, category, categorize, isBlocking]);

  // 自动切换状态Tab：用户未手动选择时生效
  useEffect(() => {
    if (explicitStatusRef.current) return;
    const target = statusCounts.error > 0 || statusCounts.warning === 0 ? "error" : "warning";
    if (status !== target) setStatus(target);
  }, [statusCounts.error, statusCounts.warning, status, setStatus]);

  // 合并：滚动位置保存 + 懒加载，单个 scroll listener
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const onScroll = () => {
      scrollPositionsRef.current.set(`${category}:${status}`, list.scrollTop);
      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 100) {
        setRenderedCount((c) => c + TOPOLOGY_LAZY_BATCH);
      }
    };
    list.addEventListener("scroll", onScroll, { passive: true });
    return () => list.removeEventListener("scroll", onScroll);
  }, [category, status]);

  const renderedItems = filteredErrors.slice(0, renderedCount);
  const hasMore = renderedCount < filteredErrors.length;

  const handleCategoryChange = (newCategory: string) => {
    explicitStatusRef.current = false;
    setCategory(newCategory);
  };

  const handleStatusChange = (newStatus: string) => {
    explicitStatusRef.current = true;
    setStatus(newStatus);
  };

  return (<>
    <div className="topology-warning-floating-body">
      <nav className="topology-warning-sidebar">
        {TOPOLOGY_CATEGORIES.map((cat) => (
          <button key={cat.key} type="button" className={`topology-warning-category-item${category === cat.key ? " active" : ""}`} onClick={() => handleCategoryChange(cat.key)}>
            <span className="topology-warning-category-label">{cat.label}</span>
            <span className="topology-warning-category-count">{categoryCounts[cat.key] || 0}</span>
          </button>
        ))}
      </nav>
      <div className="topology-warning-content">
        <div className="topology-warning-status-tabs">
          {([["error", "错误"], ["warning", "告警"]] as const).map(([key, label]) => (
            <button key={key} type="button" className={`topology-warning-status-tab${status === key ? " active" : ""}`} onClick={() => handleStatusChange(key)}>
              {label} <span className="topology-warning-tab-count">{statusCounts[key] || 0}</span>
            </button>
          ))}
        </div>
        <div ref={listRef} className="topology-warning-list">
          {renderedItems.length === 0 && <p className="topology-warning-empty">暂无告警</p>}
          {renderedItems.map((error: any, index: number) => {
            const blocking = isBlocking(error);
            return (
              <div key={error.id} className={`topology-warning-item${blocking ? " error" : " warning"}`} onClick={() => locateError(error)}>
                <span className="topology-warning-item-index">{index + 1}</span>
                <button type="button" onClick={(event) => { event.stopPropagation(); locateError(error); }} onDoubleClick={(event) => { event.stopPropagation(); locateError(error); }}>
                  {displayMessage(error.message)}
                </button>
              </div>
            );
          })}
          {hasMore && <div className="topology-warning-sentinel">加载中…</div>}
        </div>
      </div>
    </div>
  </>);
}

/**
 * 导出完成弹框里的【查看】按钮：用系统默认绑定的工具打开刚导出的文件。
 *
 * 单独成组件是为了自己持有「正在打开 / 打开失败」两份态 —— renderAppView 是 App 渲染
 * 期被调用的普通函数（不是组件），在里面加 hook 会把 hook 挂到 App 身上、顺序一改就炸。
 *
 * 失败不关弹框：用户多半是文件被挪走了/被别的程序占用，留在原地才好换个程序重试或改看路径。
 */
export function ExportCompletionViewButton({ file }: { file: SavedExportFile }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const view = async () => {
    if (opening) {
      return;
    }
    setOpening(true);
    setError("");
    try {
      await openExportedFile(file);
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : String(openError));
    } finally {
      setOpening(false);
    }
  };
  return (<>
    <button
      type="button"
      onClick={view}
      disabled={opening}
      title={file.path ? `用系统默认程序打开：${file.path}` : "用系统默认程序打开导出文件"}
    >
      {opening ? "正在打开…" : "查看"}
    </button>
    {error && <p className="export-completion-view-error" role="alert">{error}</p>}
  </>);
}

function PluginExtensionSlot({ point, scope }: { point: import("../plugins/extensionRegistry").UiExtensionPoint; scope: Record<string, any> }) {
  const registry = scope.pluginRegistry;
  if (!registry) return null;
  return <>{registry.getUi(point).map((extension: import("../plugins/extensionRegistry").UiExtension) => {
    try {
      if (extension.visible && !extension.visible(scope)) return null;
      return <span key={`${extension.pluginId}:${extension.id}`} data-plugin-extension={`${extension.pluginId}:${extension.id}`}>{createElement(extension.render as any, { scope })}</span>;
    } catch (error) {
      console.error(`[plugin:${extension.pluginId}] UI extension failed`, error);
      return null;
    }
  })}</>;
}

export function renderAppView(__appScope: Record<string, any>) {
  const Network = __appScope.Network;
  const { confirmLibraryPackageDialog, closeLibraryPackageDialog, libraryPackageDialogMode, libraryPackageDialogOpen, libraryPackageDialogScope, libraryPackageDialogScopeOptions, openLibraryPackageDialog, requestCloseCustomDeviceDialog, setExpandedDefinitionGroups, setCollapsedDefinitionComponentLibraries, setLibraryPackageDialogMode, setLibraryPackageDialogScope } = __appScope;
  const { subcontrolarea, setSubcontrolarea, modelType, setModelType, substation, setSubstation, feeder, setFeeder, taiqu, setTaiqu } = __appScope;
  const { voltageLevelSettings, setVoltageLevelSettings, voltageLevelDialogOpen, setVoltageLevelDialogOpen } = __appScope;
  // 【添加到容器】受控对话框状态:画布对话框层门控 + 余下 Object.assign 复发布都要读它(同 voltageLevelDialogOpen 惯例)
  const { addToContainerDialog } = __appScope;
  const { measurementConfigDialogOpen, closeMeasurementConfigDialog, userCustomizationManagerOpen, setUserCustomizationManagerOpen } = __appScope;
  const { pluginLoaded = [], activePluginId = null, setActivePluginId = () => {}, pluginManagerOpen, setPluginManagerOpen } = __appScope;

  const { eFileEditorDialogOpen, setEFileEditorDialogOpen } = __appScope;
  const { symbolExportDialogOpen } = __appScope;
  const {
    copiedCustomComponentTemplate,
    copyCustomComponentTemplate,
    pasteCustomComponentTemplate,
    exportCustomComponentTemplateSvg,
    openCustomComponentSvgImport,
    customComponentSvgImportInputRef,
    importCustomComponentSvg
  } = __appScope;
  const {
    customDeviceDraftHasUnsavedChanges,
    customDeviceUnsavedPrompt,
    requestCustomDeviceDialogView,
    requestCustomDeviceDraftAction,
    resolveCustomDeviceUnsavedPrompt
  } = __appScope;
  const [voltageTab, setVoltageTab] = useState<"ac" | "dc">("ac");
  const { ALLOW_RESIZE_TRANSFORM_PARAM, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, ArrowDown, ArrowUp, Bell, Bold, BoxSelect, BufferedTextInput, BufferedTextarea, CANVAS_MINIMAP_HEIGHT, CANVAS_MINIMAP_WIDTH, CONNECTION_REDRAW_SCOPE_LABELS, CONTAINER_TERMINAL_ASSOCIATION_OPTIONS, CURRENT_UNIT_OPTIONS, CUSTOM_DEVICE_TERMINAL_ANCHOR_GUIDE_LABELS, CUSTOM_DEVICE_TERMINAL_ANCHOR_GUIDE_VALUES, CUSTOM_DEVICE_TERMINAL_ANCHOR_PRECISION, Cable, ChevronDown, ChevronRight, ChevronsDown, ChevronsUp, CircleDot, Copy, CustomComponentManagerTree, DEFAULT_CANVAS_BACKGROUND, DEFAULT_COLOR_PALETTE, DEFAULT_DEVICE_LABEL_FONT_SIZE, DEFAULT_MODEL_LAYER_ID, DEFAULT_POWER_BASE_VALUE, DeferredColorInput, Download, ELECTRIC_COLOR_TYPES, ELECTRIC_COLOR_TYPE_LABELS, ENABLE_REACT_FLOW_PREVIEW, ENERGY_COLOR_ROWS, Eye, EyeOff, FileInput, FileJson, FlipHorizontal, FlipVertical, FolderOpen, Fragment, GROUP_SCALE_HANDLE_CONFIGS, Grid2X2, Group, Italic, Layers, Layers2, LocateFixed, MAX_CANVAS_HEIGHT, MAX_CANVAS_WIDTH, MAX_CUSTOM_DEVICE_TERMINALS, MIN_CANVAS_HEIGHT, MIN_CANVAS_WIDTH, MapIcon, Maximize2, MemoDeviceGlyph, Minus, PARAM_LABELS, PARAM_VALUE_TYPE_OPTIONS, POWER_UNIT_OPTIONS, Paintbrush, Palette, Pencil, Plus, READONLY_E_PARAM_KEYS, ReactFlowPreview, RotateCcw, RotateCw, Route, SCALE_HANDLE_CONFIGS, STATIC_ROUTE_AVOIDANCE_PARAM, Save, ScanSearch, Scissors, Settings2, Search, Suspense, SvgMarkupChunk, TERMINAL_TYPE_LIBRARY_LABELS, TERMINAL_TYPE_OPTIONS, TOPOLOGY_WARNING_PAGE_SIZE, TRANSFORM_ROTATE_HANDLE_GAP, TRANSFORM_ROTATE_STEM_END, TRANSFORM_ROTATE_STEM_START, TextStyleToggleButton, Trash2, Type, Underline, Undo2, Ungroup, VOLTAGE_BASE_CLEAR_SCOPES, VOLTAGE_BASE_CLEAR_SCOPE_LABELS, VOLTAGE_BASE_SET_SCOPES, VOLTAGE_BASE_SET_SCOPE_LABELS, VOLTAGE_UNIT_OPTIONS, X, Zap, ZapOff, activateInspectorFromCanvas, activeDropHintPoint, activeDropHintStyle, activeDropReady, activeImageFolderId, activeLayer, activeLayerEdgeIdSet, activeLayerId, activeLayerNodeIdSet, activeLayerNodes, activeModelPathName, activeProjectKey, activeSchemeKey, activeSelectedEdgeSet, activeSelectedNodeIds, activeVoltageBaseTerminalKey, activeVoltageBaseTerminalRow, addCustomDeviceStateDraftRow, addDefaultMeasurementsToNode, addDefinitionDraftRow, addManualBendFromContextMenu, addRoutableLineBendFromContextMenu, addStateIconDrawingElement, addVoltageColorRow, adjustSelectedDisplayLayer, alignSelected, allowAutoExpandCanvas, appShellStyle, appendConnectPreviewManualPoint, appendRoutableLinePreviewManualPoint, appendStaticDrawingPoint, applyConnectPreviewState, applyExistingImage, applyLayerAssignmentDialog, applyRoutableLinePreviewState, applyStateIconDrawingDialog, aside, assignSelectedNodesToModelLayer, categoryLibraryComponentLibraryKey, categoryLibraryOptionClass, autoAlignCanvasGraphics, autoSpreadCanvasGraphics, backgroundLayerIds, backgroundLayerOptions, backgroundProjectId, backgroundProjectOptions, backgroundProjectRecord, batchEditors, bindCanvasNodeElement, busEndpointColor, button, canAddTemplateFromSelection, canAdjustSelectedDisplayLayer, canConnectTerminals, canExportCurrentModel, canGroupSelectedGraphics, canUngroupSelectedGraphics, cancelLibraryPlacement, cancelModifierSelectionPress, cancelTemplateDialog, canvasBackgroundColor, canvasBackgroundImage, canvasBackgroundImageUrl, canvasClipboard, canvasDisplayHeight, canvasDisplayOffsetX, canvasDisplayOffsetY, canvasDisplayWidth, canvasFrameRef, canvasHorizontalScrollbarsActive, canvasInteractionRef, canvasRenderBounds, canvasResizeDrag, canvasResizeHandles, canvasResizeHotzoneStyle, canvasResizeHotzonesRef, canvasResizePreviewRect, canvasScrollSurfaceHeight, canvasScrollSurfaceWidth, canvasSelectionShortcutActiveRef, canvasSizeDraft, canvasVerticalScrollbarsActive, centerSelectedInView, centerSelectedViewportTitle, chooseCustomDeviceBackground, chooseDefinitionTemplateIcon, chooseImage, chooseStateIconDrawingImport, chooseStateVisualImage, circle, clampPointToCanvas, clearLibraryPlacementPreview, clearRecordSelection, clearSelectedImage, clearSelectedImageForNode, clearStaticButtonFeedback, clipPath, closeCustomDeviceDialog, closeDeviceDefinitionDialog, code, collapsedCustomComponentTreeLibraries, collapsedCustomComponentTreeTypes, collapsedDefinitionComponentLibraries, colorDisplayMode, colorPalette, themeMode, colorPaletteDialogOpen, colorPaletteDraft, colorPaletteTab, commitCanvasSizeDraft, commitLibraryPlacementAtPoint, componentLibraryDisplayParts, componentLibraryOptionClass, componentLibraryOptionsByCategoryLibrary, confirmAddGraphTemplate, confirmConnectionRedrawDialog, confirmCreateDeviceFromGroup, confirmFilterSelectionDialog, confirmReplaceDeviceIconFromGroup, confirmVoltageBaseClearDialog, confirmVoltageBaseSetDialog, connectDropHintElementRef, connectPreviewColor, connectPreviewDom, connectPreviewHandleElementRef, connectPreviewPathElementRef, connectPreviewPointRef, connectSource, connectSourceNode, connectTargetPoint, connectTargetSnapPoint, connectTerminalCompatibilityActive, connectionLineStyle, connectionRedrawDialogOpen, connectionRedrawScope, connectionRedrawTargetsForScope, consumeGraphicContextMenuHandled, contextMarqueeSelection, contextMarqueeSelectionRef, contextMeasurementGroup, contextMeasurementNode, contextMenu, contextMenuClassName, contextMenuForEdge, contextMenuForNode, contextMenuForRoutableLine, contextMenuForSelection, contextMenuFromElementTree, contextMenuRef, contextMenuStyle, contextMenuTarget, contextSelectionCount, copyProjectRecord, copySchemeRecord, copySelection, createBlankProject, createGraphTemplateType, createImageFolder, createSchemeRecord, currentCategoryLibraryComponentLibraryOptions, currentModelRecord, currentModelVoltageColorKeys, currentUnit, currentZoomPercent, customComponentTreeSearchQuery, customComponentTreeSelection, customDefaultStateSelected, customDeviceDefinitionMode, customDeviceDialogOpen, customDeviceDialogRef, customDeviceDialogView, customDeviceDraft, customDeviceImageInputRef, customDeviceMeasurementTarget, customDevicePreviewHeight, customDevicePreviewImage, customDevicePreviewSourceTemplate, customDevicePreviewWidth, customDeviceSaveMessage, customDeviceSaveToast, customDeviceStatePageId, customDeviceTerminalAnchorDragIndex, customDeviceTerminalAnchorValue, customDeviceTerminalAnchors, customDeviceTerminalConnectorSegment, customDraftDefaultParams, customParamId, customStatePreviewText, customStatePreviewVisual, cutSelection, datalist, defaultBackgroundLayerIdsForProject, defaultComponentLibraryForCategoryLibrary, defaultContainerAssociationForTerminalType, definitionCategoryLibraryComponentLibraryOptions, definitionDraftError, definitionDraftRows, definitionDraftSection, definitionDraftSectionEditing, definitionTemplateIconInputRef, defs, deleteCustomDeviceStateDraftRow, deleteDefinitionDraftRow, deleteImageFolder, deleteManualBendPoint, deleteProjectRecord, deleteRoutableLineBendPoint, deleteSchemeRecord, deleteSelectedStateIconDrawingElements, deleteSelection, deleteStateIconDrawingElement, deleteVoltageColorRow, detailedSelectedEdgeIdSet, detailedViewportNodes, deviceDefinitionDialogOpen, deviceDefinitionDialogRef, deviceDefinitionKeyForTemplate, deviceDefinitionSearchNeedle, deviceDefinitionSearchQuery, deviceDefinitionView, deviceLabelsVisible, deviceMeasurementsVisible, deviceLibraryDialogDrag, deviceLibraryDialogLayouts, deviceLibraryDialogResize, deviceLibraryDialogStyle, displayedCustomComponentTreeLibraries, displayedDeviceDefinitionLibraries, distributeSelected, div, dragAffectedEdgeIdSet, dragGhostEdgeIdSet, dragGhostEdgeRoutes, dragGhostRoutableLineNodeIdSet, dragOverlayEdgeIdSet, dragPreviewEdgeIdSet, dragPreviewEdgeRoutes, dragStateIconDrawingSelection, draggingDelta, draggingNodeIdSet, draggingRef, edgeById, edgeFloatingToolbar, edges, effectiveLeftPanelTab, editingCustomDeviceKind, em, expandedDefinitionGroups, exportEFile, exportProjectRecordFile, exportSchemeRecord, exportSvg, exportSvgFile, exportJsonFile, filterSelectionDialogOpen, filterSelectionTreeLabel, filterSelectionTypeKeys, filterSelectionTypeOptions, filterSelectionTypePartial, filterSelectionTypeSelected, filteredCustomComponentTreeByComponentLibrary, filteredDeviceDefinitionByComponentLibrary, findConnectTargetAtPoint, findConnectionRouteHitAtPoint, findRewireTargetAtPoint, findRoutableLineEndpointTargetAtPoint, findSavedSchemeById, finishCanvasPanning, finishConnectToTarget, finishInteractiveStaticDrawing, finishManualPathDrag, finishMarqueeSelection, finishMarqueeSelectionFromPoints, finishMeasurementDrag, finishModifierSelectionPress, finishNodeDrag, finishNodeLabelDrag, finishNodeLabelRotateDrag, finishRewiring, finishRoutableLineEndpointDrag, finishRoutableLineToTarget, finishTerminalPress, finishTransformDrag, fitSelectedViewportTitle, fitViewToSelection, fitWholeCanvasFromBlankDoubleClick, fitWholeCanvasToFrame, floatingToolbarIconSize, floatingToolbarWrapperStyle, flushConnectPreviewDom, focusCanvasKeyboardShortcutHost, footer, formatCustomDeviceTerminalAnchorValue, formatDeviceModelParamDisplayValue, formatInspectorScaleValue, formatSvgNumber, g, generateCustomDeviceImage, getContainerTerminalAssociationSourceIndex, getEParamValue, getEParameterKeys, getEdgeEndpointPoint, getMovableRouteSegmentIndexes, getNodeScaleX, getNodeScaleY, getTerminalDisplayColor, graphTemplateTypes, groupDeviceDefinitionDialog, groupDeviceReplacementTemplates, groupSelectedGraphics, groupTransformPreviewEdgeIdSet, groupTransformPreviewGroupId, groupTransformPreviewNodeIdSet, groupTransformPreviewRoutableLineNodeIdSet, h1, h2, h3, handleCanvasPointerDownCapture, handleDrop, handleEdgePathPointerDown, handleLodNodeContextMenu, handleLodNodeDoubleClick, handleLodNodePointerDown, handleMinimapNavigate, handleNodePointerDown, handlePointerMove, handleRoutableLineNodePathPointerDown, handleSidePanelPointerLeave, handleStaticButtonClick, handleTerminalPointerDown, handleTreeCollapseChange, handleWheel, hasBatchCommonPropertyRows, hasCanvasSelectionModifier, header, hiddenTopologyErrorCount, hideAutoPanelsFromWorkspace, image, imageAssetList, imageAssets, imageFolders, imageInputRef, imageTarget, img, imperativeMultiNodeDragOverlayRef, imperativeNodeDragDropHintRef, imperativeSingleNodeDragEdgePreviewRef, imperativeSingleNodeDragNodeOverlayRef, importModelFile, importSchemeFile, initialCanvasDetailedEdgeIdSet, insertManualBendFromEdgePath, insertManualBendFromPointer, inspectorSelectedEdge, inspectorSelectedNode, inspectorTab, inspectorTopologyErrors, isBlockingTopologyValidationError, isBuiltInCategoryLibrary, isBuiltInComponentLibrary, isBusNode, isCanvasGraphicContextMenuTarget, isContainerTerminalAssociationDependent, isDoubleContainerTerminalAssociation, isEditMode, isGroupTransformDrag, isRepeatedEdgePointerClick, isRoutableLineDeviceKind, isStaticBoxLikeNode, isStaticButtonEnabledForNode, isStaticNode, lastCanvasClientPointerRef, lastCanvasPointerRef, lastEdgePointerClickRef, lastRawCanvasPointerRef, layerAssignmentDialogOpen, layerAssignmentTargetId, layerAssignmentUnchanged, layerManagementDropdownRef, layers, leftPanelContent, leftPanelMode, leftPanelRef, leftPanelTab, leftPanelVisible, libraryPlacement, line, loadDefinitionTemplateDraft, locateTopologyError, lodCanvasNodeChunks, lodCanvasRouteChunks, lodSelectedNodeMarkup, main, manualPathDrag, manualPathPreviewRoute, mapPointToMinimap, marquee, minimapContentHeight, minimapContentWidth, minimapNodes, minimapOffsetX, minimapOffsetY, minimapRoutes, minimapScale, minimapViewportBottom, minimapViewportLeft, minimapViewportRight, minimapViewportTop, minimapVisible, mirrorSelectedNodes, mode, modelImportInputRef, modifierSelectionPressRef, mousePositionTextRef, multiNodeDragging, nodeById, nodeDoubleClickDialogDrag, nodeDoubleClickDialogResize, nodeFloatingToolbar, nodeForegroundImage, nodeGeometryTransform, nodeImage, nodeImageContentTransform, nodeKindAllowsResizeTransform, nodeLabelDisplayMode, nodeLabelDrag, nodeLabelFontSize, nodeLabelOffset, nodeLabelRotateDrag, nodeLabelShouldRender, nodeLabelText, nodeLabelTextAnchor, nodeLabelTextStyle, nodeLabelTransform, nodeLabelVertical, nodeLabelVerticalSegments, nodeLabelVerticalTokenStyle, nodeLabelVerticalTokenY, nodeRotateHandleControlPoints, nodeScaleHandleControlPoint, nodeUprightRotateHandleControlPoints, nodeUprightSelectionOutlineRect, nodeUsesUprightStaticSelectionOutline, nodes, normalizeCategoryLibraryName, normalizeComponentLibraryName, normalizeContainerTerminalAssociations, normalizeDefinitionRowEnumFields, normalizeNodeLabelRotation, normalizeScale, normalizeStaticBoxDimension, normalizedTopologyWarningPage, openAddTemplateDialog, openColorPaletteDialog, openConnectionRedrawDialog, openUserCustomizationManager, openEdgeContextMenu, openFilterSelectionDialog, openGraphicContextMenu, openGroupDeviceDefinitionDialog, openLayerAssignmentDialog, openMeasurementEditorForNode, openModelImportFilePicker, openNodeDoubleClickEditor, openSchemeImportFilePicker, openStateIconDrawingDialog, openTopologyWarningPanel, openVoltageBaseClearDialog, openVoltageBaseSetDialog, operationLogRef, operationLogStatusRef, overlappedTerminalKeys, p, panning, panningRef, paramOptionsForSection, parameterValueTypeLabelForDefinitionRow, parseCustomDefinitions, pasteProjectClipboardRecord, pasteSchemeClipboardRecord, pasteSelection, path, pattern, pendingModelImportConflict, pendingRecordPasteConflict, pendingSchemeImportConflict, pendingUnsavedAction, pointsToOrthogonalPath, polyline, powerBaseValue, powerUnit, projectById, projectListPointerInsideRef, projectMenu, projectName, pushUndoSnapshot, reactFlowPreviewOpen, recordClipboard, rect, removeMeasurementsFromNode, renameImageFolder, renameProjectRecord, renameSchemeRecord, renderBoundaryBusInternalConnector, renderDeviceDefinitionMeasurementPanel, renderDeviceDefinitionVisualPanel, renderElementTreePanel, renderEnumValuesEditor, renderGraphTemplatePreview, renderGroupTransformPhotoPreview, renderInteractiveStaticDrawingPreview, renderLayerManager, renderLibraryPlacementPreview, renderMeasurementConfigDialog, renderMeasurementEditorDialog, renderMeasurementGroup, renderMultiNodeDragOverlay, renderNodeDoubleClickDialog, renderNodePreviewImageContent, renderReadonlyBackgroundPage, renderSelectedNodeMeasurementTable, renderSidePanelEdgeTrigger, renderSidePanelModeControls, renderSingleTransformRotateOriginGhost, renderStateVisualPager, renderTransformRotationTrajectory, renderTypicalValueEditor, renderViewportRoutedEdges, resetConnectPreviewState, resetDeviceDefinitionDraft, revertCustomDeviceDraftCurrentTab, revertCustomDeviceDraftAll, resetEnergyColors, resetRoutableLinePreviewState, resetViewportZoom, resetVoltageColors, resizeSizeHint, resolveConnectPreviewPoint, resolveDuplicateModelImport, resolveDuplicateSchemeImport, resolveNodeStateVisual, resolveRecordPasteConflict, resolveRoutableLinePreviewPoint, resolveTemplateComponentLibrary, requestUnsavedChangeAction, resolveUnsavedChangeAction, rewiring, rewiringPreviewRoute, rightPanelMode, rightPanelRef, rightPanelVisible, rotateSelectedLayoutUnits, routableLineActiveTerminalType, routableLineDeviceCanvasPoints, routableLineDeviceRenderLocalPoints, routableLineEndpointDrag, routableLineEndpointDragColor, routableLineEndpointDragPreviewRoute, routableLineEndpointHandles, routableLinePlacement, routableLinePlacementColor, routableLinePreview, routableLineTerminalCompatibilityActive, runContextMenuAction, runTopologyCalculation, sameOptionalPoint, saveColorPalette, saveCurrentProject, saveCustomDeviceDefinitionDialog, saveDeviceDefinitionDraft, saveRequired, scaleHandleCursorClass, scheduleRoutableLinePreviewPoint, schemeImportInputRef, schemes, screenToSvgPoint, select, selectCanvasGraphics, selectCustomCategoryLibrary, selectCustomComponentTemplate, selectCustomComponentLibrary, selectableCategoryLibraries, selectedContainerParameterView, selectedContainerParameterViews, selectedCount, selectedDefinitionBaseTemplate, selectedDefinitionTemplate, selectedDefinitionTerminalAssociations, selectedDeviceInfoView, selectedEdge, selectedLayoutUnitCount, selectedNodeCount, selectedNodeId, selectedNodeIdSet, selectedNodeTransformStatus, selectedRoutableLineManualPathRoute, selectedRoutedEdge, selectedSchemeRecord, selectedTransformGroupUnit, selectedViewportActionDisabled, selectionRectCenter, setActiveImageFolderId, setActiveVoltageBaseTerminalKey, setAllowAutoExpandCanvas, setBackgroundLayerIds, setBackgroundProjectId, setCanvasBackgroundColor, setCanvasBackgroundImage, setCanvasBackgroundImageAssetId, setCanvasSelectionScope, setColorPaletteDialogOpen, setColorPaletteTab, setConnectSource, setConnectionRedrawDialogOpen, setConnectionRedrawScope, setContainerParamViewId, setContextMarqueeSelection, setContextMenu, setCurrentUnit, setCustomComponentTreeSearchQuery, setCustomComponentTreeSelection, setCustomDeviceDialogView, setCustomDeviceDraft, setCustomDeviceStatePageId, setCustomDeviceTerminalAnchorDragIndex, setDefinitionDraftError, setDefinitionDraftSection, setDefinitionDraftSectionEditing, setDeviceDefinitionSearchQuery, setDeviceDefinitionView, setDeviceLabelsVisible, setDeviceMeasurementsVisible, setFilterSelectionDialogOpen, setFilterSelectionTypeKeys, setGroupDeviceDefinitionDialog, setImageTarget, setInspectorTab, setLayerAssignmentDialogOpen, setLayerAssignmentTargetId, setLeftPanelTab, setMarquee, setMinimapVisible, setMode, setPowerBaseValue, setPowerUnit, setReactFlowPreviewOpen, setRewiring, setRoutableLineEndpointDrag, setRoutableLinePlacement, setSelectedDeviceInfoView, setSelectedEdgeId, setSelectedEdgeIds, setSelectedNodeIds, setSelectedNodeLabelDisplayMode, setSelectedProjectId, setSelectedProjectIds, setSelectedSchemeId, setSelectedSchemeIds, setSmartAlignmentEnabled, setStateIconDrawingDialog, setStateIconDrawingImportMode, setStateImageUploadTarget, setStaticButtonFeedback, setTemplateDraftName, setTemplateDraftType, setTerminalPress, setTopologyWarningPage, setTopologyWarningPanelClosed, setVoltageBaseClearDialogOpen, setVoltageBaseClearScope, setVoltageBaseSetDialogOpen, setVoltageBaseSetScope, setVoltageBaseSetValue, setVoltageBaseTerminalValue, setVoltageColorVisibility, setVoltageUnit, sidePanelResize, singleNodeDragging, singleSelectedDeviceForInspector, small, smartAlignmentEnabled, smartAlignmentGuides, sourceSelectClassName, span, startCanvasPanning, startCanvasResize, startCanvasResizeFromBottomOverlay, startCanvasResizeFromLeftOverlay, startCanvasResizeFromRightOverlay, startCanvasResizeFromTopOverlay, startContextMarqueeSelection, startDeviceLibraryDialogDrag, startDeviceLibraryDialogResize, startGroupMoveDrag, startGroupTransformDrag, startManualPointDrag, startManualSegmentDrag, startModifierSelectionPress, startNodeLabelDrag, startNodeLabelRotateDrag, startRoutableLineEndpointDrag, startRoutableLineFromTerminal, startRoutableLinePointDrag, startRoutableLineSegmentDrag, startSidePanelResize, startSingleTransformDrag, startStateIconDrawingDrag, startStatusbarResize, startTopologyWarningPanelDrag, startTopologyWarningPanelResize, stateIconDrawingDialog, stateIconDrawingImportInputRef, stateIconDrawingKeyDown, stateIconDrawingSelection, stateIconDrawingSvgRef, stateIconDrawingToImage, stateVisualImageInputRef, stateVisualShapeLabel, staticButtonPointerRef, staticButtonVisual, staticDrawing, staticNodeParticipatesInRoutingAvoidance, statusbarResize, stopDeviceLibraryDialogEvent, stopSidePanelEventPropagation, stopStateIconDrawingDrag, strong, svgRef, svgStrokeDashArray, switchInspectorTabForCanvasSelection, table, tbody, td, templateDialog, templateDraftName, templateDraftType, templateResizeTransformValue, terminalColor, terminalPressPreviewEdgeIdSet, terminalPressPreviewEdgeRoutes, terminalRenderLocalPoint, terminalStubSegment, terminalStubStrokeWidth, terminalVbaseFallback, terminalVoltageBaseNumber, text, th, thead, tidyRoutableLineRoute, tidySelectedEdgeRoute, title, toggleBackgroundLayer, toggleColorDisplayMode, toggleDefinitionComponentLibrary, toggleDefinitionGroup, toggleFilterSelectionItem, toggleFilterSelectionType, toggleSelectedNodeLabelDisplay, topology, topologyErrors, topologyStatus, topologyWarningDisplayMessage, topologyWarningPageCount, topologyWarningPanelClosed, topologyWarningCategory, setTopologyWarningCategory, topologyWarningStatus, setTopologyWarningStatus, categorizeTopologyErrorType, topologyFilteredErrors, topologyWarningPanelRef, topologyWarningPanelResize, topologyWarningPanelStyle, topologyWarningPanelVisible, tr, transformDrag, undoLastOperation, undoStack, ungroupSelectedGraphics, updateAutoPanelVisibility, updateCustomDeviceStateDraftRow, updateCustomDeviceTerminalAnchor, updateCustomDeviceTerminalAnchorFromPreview, updateCustomDraftTerminalCount, updateDefinitionDraftRow, updateEnergyColor, updateLibraryPlacementPreview, updateMouseStatus, updateParam, updateSelectedDefinitionResizePermission, updateSelectedNode, updateStateIconDrawingElement, updateTerminalVbase, updateVoltageColorRow, useSimplifiedCanvasNodes, useSimplifiedCanvasRoutes, useSimplifiedSelectedCanvasNodes, viewportOverlayStyle, visibleEdges, visibleMeasurementGroups, visibleNodes, visibleSelectedGroupLayoutUnits, visibleStateIconColor, visibleTopologyErrors, visibleVoltageColorRows, voltageBaseClearDialogOpen, voltageBaseClearResultForScope, voltageBaseClearScope, voltageBaseSetDialogOpen, voltageBaseSetHasUniformTargets, voltageBaseSetMode, voltageBaseSetModeLabel, voltageBaseSetOptions, voltageBaseSetReady, voltageBaseSetResultForScope, voltageBaseSetScope, voltageBaseSetTerminalRows, voltageBaseSetValue, voltageBaseTerminalRowKey, voltageColorVisibility, voltageUnit, warningStatusText, warningStatusTitle, zoomViewportAtCenter } = __appScope;
  const {
    confirmCustomLibraryCreateDialog,
    createCustomCategoryLibrary,
    createCustomComponentLibrary,
    clearLibraryFlyoutCloseTimer,
    customComponentLibraries,
    customGraphTemplates,
    customLibraryCreateDialog,
    deleteGraphTemplate,
    deleteGraphTemplateType,
    deleteSelectedCustomDeviceTreeItem,
    scheduleGraphTemplateFlyoutClose,
    setCustomLibraryCreateDialog,
    setHoveredGraphTemplateType,
    startCustomComponentCreate,
    templateMenu
  } = __appScope;
  const { dragging } = __appScope;
  const {
    customDeviceTemplates,
    deviceDefinitionOverrides,
    eDeviceDefinitionLabels,
    setEDeviceDefinitionLabels,
    eDeviceDefinitionClassExportEnabled,
    setEDeviceDefinitionClassExportEnabled,
    eDeviceDefinitionFieldOrder,
    setEDeviceDefinitionFieldOrder,
    eDeviceDefinitionTableIds,
    setEDeviceDefinitionTableIds,
    eDeviceDefinitionTemplateFields,
    setEDeviceDefinitionTemplateFields,
    eDeviceDefinitionInterfaceDialogOpen,
    setEDeviceDefinitionInterfaceDialogOpen,
    libraryTemplates,
    persistDeviceLibraryChange,
    setCustomDeviceTemplates,
    setDeviceDefinitionOverrides,
    updateDefinitionComponentLibraryCommonParamExport,
    writeOperationLog
  } = __appScope;
  const { globalMessage, setGlobalMessage } = __appScope;
  const { createModelDialog, setCreateModelDialog } = __appScope;
  const { globalLinePlacementDialog, globalLinePlacementCandidates, globalLinePlacementConflictMessageForId, globalLineTransitionDialog, setGlobalLinePlacementDialog, confirmGlobalLinePlacement, cancelGlobalLinePlacement, confirmGlobalLineTransition, cancelGlobalLineTransition } = __appScope;
  const globalLineRepairCandidate = globalLinePlacementDialog?.mode === "existing"
    ? globalLinePlacementCandidates?.find((record: { id: string }) => record.id === globalLinePlacementDialog.selectedGlobalLineId)
    : undefined;
  const { exportCompletionDialog, setExportCompletionDialog } = __appScope;
  const { unsavedChangesDialogOpen, setUnsavedChangesDialogOpen, savedUndoStackLengthRef, currentMutationRevisionRef, savedMutationRevisionRef, setHasUnsavedChanges } = __appScope;
  useEffect(() => {
    // 撤销或重做至保存基线时自动清除"未保存"标记，无需依赖对话框打开；
    // 优先使用单调递增的 mutationRevision 比对，避免 50 步截断或内存裁剪导致栈长度失准。
    if (currentMutationRevisionRef && savedMutationRevisionRef) {
      if (currentMutationRevisionRef.current === savedMutationRevisionRef.current && saveRequired) {
        setHasUnsavedChanges(false);
      }
      return;
    }
    const baseline = savedUndoStackLengthRef?.current ?? 0;
    if (undoStack.length <= baseline && saveRequired) {
      setHasUnsavedChanges(false);
    }
  }, [undoStack, __appScope.redoStack, saveRequired, savedUndoStackLengthRef, currentMutationRevisionRef, savedMutationRevisionRef, setHasUnsavedChanges]);
  const deleteAllDefinitionParameters = async () => {
    const template = __appScope.selectedDefinitionTemplate;
    if (!template || template.custom || __appScope.definitionDraftRows.length === 0) return;
    if (!(await confirmAction(`确认删除“${template.label}”的全部参数定义？`))) return;
    __appScope.definitionDeleteAllParametersRequestedRef.current = true;
    __appScope.setDefinitionDraftRows([]);
    __appScope.setDefinitionDraftError("已标记删除全部参数，点击保存后生效。");
  };
  const eDeviceInterfaceDefinitionRows = useMemo(
    () =>
      eDeviceDefinitionInterfaceDialogOpen
        ? buildEDeviceInterfaceDefinitionRows({
            libraryTemplates,
            labels: PARAM_LABELS,
            eDeviceDefinitionLabels,
            eDeviceDefinitionClassExportEnabled,
            eDeviceDefinitionFieldOrder,
            eDeviceDefinitionTemplateFields,
            resolveDefinitionComponentLibrary: resolveTemplateComponentLibrary
          })
        : [],
    [
      eDeviceDefinitionInterfaceDialogOpen,
      libraryTemplates,
      PARAM_LABELS,
      eDeviceDefinitionLabels,
      eDeviceDefinitionClassExportEnabled,
      eDeviceDefinitionFieldOrder,
      eDeviceDefinitionTemplateFields,
      resolveTemplateComponentLibrary
    ]
  );
  const [selectedEDeviceInterfaceComponentLibrary, setSelectedEDeviceInterfaceComponentLibrary] = useState("");
  const [collapsedEDeviceInterfaceTreeNodes, setCollapsedEDeviceInterfaceTreeNodes] = useState<Record<string, boolean>>({});
  const [eDeviceInterfaceSelectedGroupKey, setEDeviceInterfaceSelectedGroupKey] = useState<string | null>(null);
  const [eDeviceInterfaceDefinitionBaseline, setEDeviceInterfaceDefinitionBaseline] = useState<any>(null);
  const [eDeviceInterfaceSelectedClassBaseline, setEDeviceInterfaceSelectedClassBaseline] = useState<any>(null);
  Object.assign(__appScope, { setEDeviceInterfaceDefinitionBaseline, setEDeviceInterfaceSelectedClassBaseline });
  const [eDeviceInterfaceClassSwitchTarget, setEDeviceInterfaceClassSwitchTarget] = useState("");
  const [eDeviceInterfaceExitPromptOpen, setEDeviceInterfaceExitPromptOpen] = useState(false);
  const [eDeviceInterfaceSaveMessage, setEDeviceInterfaceSaveMessage] = useState("");
  const [eDeviceTemplateDropdownOpen, setEDeviceTemplateDropdownOpen] = useState(false);
  const [templateImportResult, setTemplateImportResult] = useState<{
    matched: Array<{ section: string; device: string; fields: Array<{ template: string; device: string }> }>;
    skipped: Array<{ section: string; reason: string; fields?: string[] }>;
    runtimeGenerated: Array<{ section: string; fields?: string[] }>;
  } | null>(() => {
    try {
      const stored = localStorage.getItem("eDeviceTemplateImportResult");
      return stored ? JSON.parse(stored) : null;
    } catch { return null; }
  });
  const [showImportResultDialog, setShowImportResultDialog] = useState(false);
  const [importResultActiveTab, setImportResultActiveTab] = useState<"matched" | "skipped" | "runtimeGenerated">("matched");
  // 导入结果表格按模板表名折叠，记录已展开的表（key = tab:section）
  const [expandedImportResultSections, setExpandedImportResultSections] = useState<Set<string>>(new Set());
  const toggleImportResultSection = (sectionKey: string) => {
    setExpandedImportResultSections((current) => {
      const next = new Set(current);
      if (next.has(sectionKey)) {
        next.delete(sectionKey);
      } else {
        next.add(sectionKey);
      }
      return next;
    });
  };
  const [eDeviceInterfaceLoadedTemplateName, setEDeviceInterfaceLoadedTemplateName] = useState<string | null>(() => {
    try { return localStorage.getItem("eDeviceInterfaceLoadedTemplateName"); } catch { return null; }
  });
  const [eDeviceInterfaceReadonlyMode, setEDeviceInterfaceReadonlyMode] = useState(() => {
    try { return localStorage.getItem("eDeviceInterfaceReadonlyMode") === "true"; } catch { return false; }
  });
  Object.assign(__appScope, { setEDeviceInterfaceLoadedTemplateName, setEDeviceInterfaceReadonlyMode });
  // 单模型/全网类型校验统一由纯函数实现（见 ../eDeviceTemplateTypePolicy），保持模板类型策略单一来源。
  const modelTypeMismatchMessage = (): string | null =>
    eDeviceTemplateSingleTypeMismatchMessage(eDeviceInterfaceLoadedTemplateName ?? "", modelType);
  const eDeviceTemplateNetworkMismatchMessage = (modelTypes: readonly (string | null | undefined)[]) =>
    eDeviceTemplateNetworkTypeMismatchMessage(eDeviceInterfaceLoadedTemplateName, modelTypes);
  const PREDEFINED_E_DEVICE_TEMPLATE_NAMES = new Set(Object.keys(TEMPLATE_ALLOWED_MODEL_TYPES));
  // 把只读模板态（预定义/文件加载）转为可编辑自定义态，标签保留来源：自定义-<预定义名>/自定义-文件模板。
  const convertEDeviceInterfaceTemplateToCustom = () => {
    const currentName = eDeviceInterfaceLoadedTemplateName ?? "";
    const baseLabel = PREDEFINED_E_DEVICE_TEMPLATE_NAMES.has(currentName) ? currentName : "文件模板";
    const nextName = `自定义-${baseLabel}`;
    setEDeviceInterfaceLoadedTemplateName(nextName);
    setEDeviceInterfaceReadonlyMode(false);
    setTemplateImportResult(null);
    setShowImportResultDialog(false);
    setImportResultActiveTab("matched");
    try {
      localStorage.setItem("eDeviceInterfaceReadonlyMode", "false");
      localStorage.setItem("eDeviceInterfaceLoadedTemplateName", nextName);
      localStorage.removeItem("eDeviceTemplateImportResult");
    } catch { /* ignore */ }
  };
  // 顶部【当前模板】标签文本：按 E 文件接口定义当前来源与只读态派生（原始定义/自定义/自定义-模板/文件模板）。
  const eDeviceInterfaceTemplateLabel = (() => {
    if (eDeviceInterfaceReadonlyMode) {
      return PREDEFINED_E_DEVICE_TEMPLATE_NAMES.has(eDeviceInterfaceLoadedTemplateName ?? "")
        ? String(eDeviceInterfaceLoadedTemplateName)
        : "文件模板";
    }
    const currentName = eDeviceInterfaceLoadedTemplateName ?? "";
    if (currentName.startsWith("自定义")) {
      return currentName;
    }
    const hasManualCustomization = Boolean(
      Object.keys(eDeviceDefinitionLabels ?? {}).length > 0 ||
      Object.keys(eDeviceDefinitionClassExportEnabled ?? {}).length > 0 ||
      Object.keys(eDeviceDefinitionFieldOrder ?? {}).length > 0 ||
      Object.keys(eDeviceDefinitionTemplateFields ?? {}).length > 0 ||
      Object.keys(eDeviceDefinitionTableIds ?? {}).length > 0
    );
    return hasManualCustomization ? "自定义" : "原始定义";
  })();
  const requestExportWithSave = (doExport: () => void | Promise<void>) => {
    if (isUserExportInFlight()) {
      showGlobalMessage("正在导出文件中，请稍候，切勿重复点击。");
      return;
    }
    const guardedExport = () => runGuardedUserExportAction("导出文件", () => doExport());
    requestUnsavedChangeAction({
      kind: "export",
      label: "导出",
      onResolved: () => {
        const doExport = guardedExport;
        void doExport();
      }
    });
  };
  const requestEncodedExport = (
    doExport: (encoding: "utf-8" | "gbk") => void | Promise<void>,
    encoding: "utf-8" | "gbk",
    validatesEInterface = false
  ) => {
    if (validatesEInterface) {
      const mismatch = modelTypeMismatchMessage();
      if (mismatch) {
        showGlobalMessage(mismatch);
        return;
      }
    }
    requestExportWithSave(() => doExport(encoding));
  };
  Object.assign(__appScope, { requestEncodedExport });
  Object.assign(__appScope, { setTemplateImportResult, setShowImportResultDialog, setImportResultActiveTab, convertEDeviceInterfaceTemplateToCustom, eDeviceInterfaceTemplateLabel, eDeviceTemplateNetworkMismatchMessage });
  // 加载预定义模板前，将用户自定义中的 参数定义/量测定义/E文件接口定义 恢复到默认状态
  // （用户自定义管理对话框左侧的 3 个菜单项），使模板从干净基线应用。
  // 返回恢复后的快照（无自定义项时返回 null），供模板应用直接使用恢复后的值，
  // 避免模板应用仍基于本次渲染闭包中的旧值（否则恢复会被模板结果覆盖）。
  const restoreTemplateBaselineCustomizationDomains = async () => {
    const { captureUserCustomizationSnapshot, persistUserCustomizationSnapshot, applyUserCustomizationSnapshotToState, reconcileOpenModelAfterCustomizationChange, referencedUserAssetIds } = __appScope;
    if (typeof captureUserCustomizationSnapshot !== "function" || typeof persistUserCustomizationSnapshot !== "function") {
      return null;
    }
    try {
      const current = await captureUserCustomizationSnapshot(true);
      const baselineDomains = new Set<UserCustomizationDomain>([
        "parameter-definitions",
        "measurement-definitions",
        "e-interface-definitions"
      ]);
      const inventory = buildUserCustomizationInventory(current, DEVICE_LIBRARY, referencedUserAssetIds ?? new Set());
      const itemKeys = inventory.items
        .filter((item) => baselineDomains.has(item.domain))
        .map((item) => item.key);
      if (itemKeys.length === 0) {
        return null;
      }
      const target = restoreUserCustomizationItems(current, itemKeys);
      // restoreUserCustomizationItems 未清理 eDeviceDefinitionTemplateFields（模板导入生成的字段定义），
      // 这里一并清空，使 E 文件接口定义完整恢复到默认状态
      if (target.deviceLibrary.eDeviceDefinitionTemplateFields) {
        target.deviceLibrary = {
          ...target.deviceLibrary,
          eDeviceDefinitionTemplateFields: {}
        };
      }
      await persistUserCustomizationSnapshot(target, {
        replaceAssets: true,
        protectedAssetIds: referencedUserAssetIds ?? new Set()
      });
      if (typeof applyUserCustomizationSnapshotToState === "function") {
        applyUserCustomizationSnapshotToState(target);
      }
      if (typeof reconcileOpenModelAfterCustomizationChange === "function") {
        reconcileOpenModelAfterCustomizationChange(current, target);
      }
      return target;
    } catch (error) {
      // 恢复基线失败不阻断模板加载，提示用户即可
      showGlobalMessage("恢复参数/量测/E文件接口定义默认状态失败，继续加载模板。");
      return null;
    }
  };
  const loadPredefinedEDeviceTemplate = async (templateFile: string) => {
    try {
      // 切换模板先清空「查看导入结果」旧数据，避免新模板加载期间显示上一模板结果
      setTemplateImportResult(null);
      setShowImportResultDialog(false);
      setImportResultActiveTab("matched");
      try {
        localStorage.removeItem("eDeviceTemplateImportResult");
      } catch { /* ignore */ }
      // 禁用缓存，确保加载到最新模板（含表号属性，用于导出 id 计算）
      const response = await fetch(`/e-templates/${templateFile}`, { cache: "no-store" });
      if (!response.ok) {
        showGlobalMessage(`加载预定义模板失败：${response.statusText}`);
        return;
      }
      // 模板可能为 UTF-8（本平台生成）或 GBK（内网模板），按字节读取并兼容解码
      const buffer = await response.arrayBuffer();
      const text = decodeAuto(new Uint8Array(buffer));
      const sections = parseEDeviceDefinitionFile(text);
      if (sections.length === 0) {
        showGlobalMessage("未在模板中解析到元件定义。");
        return;
      }
      // 加载预定义模板前，先将 参数定义/量测定义/E文件接口定义 恢复到默认状态，
      // 模板应用基于恢复后的基线值（避免本次渲染闭包中的旧自定义覆盖恢复结果）
      const baseline = await restoreTemplateBaselineCustomizationDomains();
      const baselineLibrary = baseline?.deviceLibrary;
      // 先取消所有设备类的导出状态，再导入模板定义（与后端 ?template= 共用同一实现）
      const result = applyPredefinedEDeviceTemplateToLibraryState({
        sections,
        customDeviceTemplates: baselineLibrary?.customDeviceTemplates ?? customDeviceTemplates,
        libraryTemplates,
        deviceDefinitionOverrides: baselineLibrary?.deviceDefinitionOverrides ?? deviceDefinitionOverrides,
        labels: __appScope.PARAM_LABELS,
        deviceDefinitionOverrideForTemplate: __appScope.deviceDefinitionOverrideForTemplate,
        resolveDefinitionComponentLibrary: __appScope.resolveTemplateComponentLibrary ?? ((template: any) => inferESection(template.kind, template.params ?? {}))
      });
      setCustomDeviceTemplates(result.customDeviceTemplates);
      setDeviceDefinitionOverrides(result.deviceDefinitionOverrides);
      setEDeviceDefinitionLabels(result.eDeviceDefinitionLabels);
      setEDeviceDefinitionClassExportEnabled(result.eDeviceDefinitionClassExportEnabled);
      setEDeviceDefinitionTemplateFields(result.eDeviceDefinitionTemplateFields ?? {});
      setEDeviceDefinitionFieldOrder(result.eDeviceDefinitionFieldOrder ?? {});
      setEDeviceDefinitionTableIds(result.eDeviceDefinitionTableIds ?? {});
      persistDeviceLibraryChange({
        customDeviceTemplates: result.customDeviceTemplates,
        deviceDefinitionOverrides: result.deviceDefinitionOverrides,
        eDeviceDefinitionLabels: result.eDeviceDefinitionLabels,
        eDeviceDefinitionClassExportEnabled: result.eDeviceDefinitionClassExportEnabled,
        eDeviceDefinitionTemplateFields: result.eDeviceDefinitionTemplateFields ?? {},
        eDeviceDefinitionFieldOrder: result.eDeviceDefinitionFieldOrder ?? {},
        eDeviceDefinitionTableIds: result.eDeviceDefinitionTableIds ?? {}
      }, {
        success: `预定义模板导入成功：匹配 ${result.matched.length} 个，跳过 ${result.skipped.length} 个，无需匹配 ${(result.runtimeGenerated ?? []).length} 个。`,
        failure: `预定义模板已更新本地，后台保存失败：匹配 ${result.matched.length} 个。`
      });
      __appScope.setEDeviceInterfaceDefinitionBaseline?.(null);
      __appScope.setEDeviceInterfaceSelectedClassBaseline?.(null);
      writeOperationLog(`导入预定义模板：${templateFile}`);
      showGlobalMessage(`预定义模板导入成功：匹配 ${result.matched.length} 个，跳过 ${result.skipped.length} 个${(result.runtimeGenerated ?? []).length > 0 ? `，自动生成 ${result.runtimeGenerated.length} 个` : ""}。`);
      setTemplateImportResult({ matched: result.matched, skipped: result.skipped, runtimeGenerated: result.runtimeGenerated ?? [] });
      try {
        localStorage.setItem("eDeviceTemplateImportResult", JSON.stringify({ matched: result.matched, skipped: result.skipped, runtimeGenerated: result.runtimeGenerated ?? [] }));
      } catch { /* ignore */ }
      // 设置模板名称和只读模式
      // 模板名与文件名对应关系见 predefinedEDeviceTemplates（单源），不在本地再列一份
      const templateName = predefinedEDeviceTemplateByFile(templateFile)?.name ?? templateFile;
      __appScope.setEDeviceInterfaceLoadedTemplateName?.(templateName);
      __appScope.setEDeviceInterfaceReadonlyMode?.(true);
      try {
        localStorage.setItem("eDeviceInterfaceLoadedTemplateName", templateName);
        localStorage.setItem("eDeviceInterfaceReadonlyMode", "true");
      } catch { /* ignore */ }

      // 量测字段映射：模板字段 -> 量测类型ID
      const MEASUREMENT_FIELD_MAP: Record<string, string> = {
        p: "activePower",
        q: "reactivePower",
        v: "voltage",
        i: "current"
      };
      // 检查已匹配 section 中的量测字段，为缺少量测配置的设备类型添加量测定义，并为画布上的节点添加量测组
      const currentConfig = __appScope.measurementConfig;
      if (currentConfig) {
        const existingProfiles = new Set((currentConfig.deviceProfiles ?? []).map((p: { deviceKind: string }) => p.deviceKind));
        const newProfiles: any[] = [];
        const deviceKindsNeedingMeasurements: string[] = [];
        for (const item of result.matched) {
          const measurementFields = item.fields
            .filter((f) => MEASUREMENT_FIELD_MAP[f.template])
            .map((f) => MEASUREMENT_FIELD_MAP[f.template]);
          if (measurementFields.length === 0) {
            continue;
          }
          // 查找该类对应的设备 kind
          const template = (libraryTemplates ?? []).find((t: DeviceTemplate) => {
            const derivedInfo = templateDerivedComponentLibraryInfo(t);
            const cl = derivedInfo?.componentLibrary ?? (resolveTemplateComponentLibrary ? resolveTemplateComponentLibrary(t) : inferESection(t.kind, t.params ?? {}));
            return cl === item.device;
          });
          const deviceKind = template?.kind ?? item.device;
          deviceKindsNeedingMeasurements.push(deviceKind);
          // 检查是否已有量测配置
          if (existingProfiles.has(deviceKind) || existingProfiles.has(item.device)) {
            continue;
          }
          // 创建量测配置
          newProfiles.push({
            deviceKind,
            items: measurementFields.map((id) => ({ measurementTypeId: id }))
          });
          existingProfiles.add(deviceKind);
        }
        if (newProfiles.length > 0) {
          const nextConfig = {
            ...currentConfig,
            deviceProfiles: [...(currentConfig.deviceProfiles ?? []), ...newProfiles]
          };
          __appScope.setMeasurementConfig?.(nextConfig);
        }
        // 为画布上的节点添加量测组
        const canvasNodes = __appScope.nodes as any[];
        const createDefaultMeasurementGroupsForNode = __appScope.createDefaultMeasurementGroupsForNode;
        const upsertMeasurementGroups = __appScope.upsertMeasurementGroups;
        const updateProjectMeasurementsWithUndo = __appScope.updateProjectMeasurementsWithUndo;
        if (canvasNodes && createDefaultMeasurementGroupsForNode && upsertMeasurementGroups && updateProjectMeasurementsWithUndo) {
          const nodesNeedingMeasurements = canvasNodes.filter((node) => {
            const componentLibrary = inferESection(node.kind, node.params);
            return deviceKindsNeedingMeasurements.some((dk) => dk === node.kind || dk === componentLibrary);
          });
          if (nodesNeedingMeasurements.length > 0) {
            const configForGroups = newProfiles.length > 0
              ? { ...currentConfig, deviceProfiles: [...(currentConfig.deviceProfiles ?? []), ...newProfiles] }
              : currentConfig;
            const allNewGroups = nodesNeedingMeasurements.flatMap((node) =>
              createDefaultMeasurementGroupsForNode(node, configForGroups)
            );
            if (allNewGroups.length > 0) {
              updateProjectMeasurementsWithUndo(
                (current: MeasurementGroup[]) => upsertMeasurementGroups(current, allNewGroups),
                `模板导入：为 ${nodesNeedingMeasurements.length} 个元件添加量测`
              );
            }
          }
        }
      }
      // 模板导入可能为画布节点添加量测组，自动保存模型避免"未保存"提示
      window.setTimeout(() => {
        if (__appScope.hasUnsavedChanges && typeof __appScope.saveCurrentProject === "function") {
          void __appScope.saveCurrentProject();
        }
      }, 0);
    } catch (error) {
      showGlobalMessage(error instanceof Error ? error.message : "加载预定义模板失败。");
    }
  };
  // 撤销 E文件接口定义所有修改：将 E 文件接口定义恢复到原始（默认）状态，
  // 清除类/字段的导出名称、导出启用、字段顺序及模板导入字段等全部自定义，
  // 与「加载预定义模板」前的恢复基线逻辑一致（仅作用于 E 接口定义域）。
  const restoreEDeviceInterfaceOriginalDefinition = async () => {
    const { captureUserCustomizationSnapshot, persistUserCustomizationSnapshot, applyUserCustomizationSnapshotToState, reconcileOpenModelAfterCustomizationChange, referencedUserAssetIds } = __appScope;
    if (typeof captureUserCustomizationSnapshot !== "function" || typeof persistUserCustomizationSnapshot !== "function") {
      showGlobalMessage("恢复E文件接口定义原始状态失败：用户自定义快照能力不可用。");
      return;
    }
    // 先提交当前输入框内容，避免恢复前最后一个字段的修改丢失
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && activeElement.closest(".e-device-interface-dialog")) {
      activeElement.blur();
    }
    try {
      const current = await captureUserCustomizationSnapshot(true);
      const inventory = buildUserCustomizationInventory(current, DEVICE_LIBRARY, referencedUserAssetIds ?? new Set());
      const itemKeys = inventory.items
        .filter((item) => item.domain === "e-interface-definitions")
        .map((item) => item.key);
      const target = restoreUserCustomizationItems(current, itemKeys);
      await persistUserCustomizationSnapshot(target, {
        replaceAssets: true,
        protectedAssetIds: referencedUserAssetIds ?? new Set()
      });
      if (typeof applyUserCustomizationSnapshotToState === "function") {
        applyUserCustomizationSnapshotToState(target);
      }
      if (typeof reconcileOpenModelAfterCustomizationChange === "function") {
        reconcileOpenModelAfterCustomizationChange(current, target);
      }
      // 模板导入生成的字段定义/表号映射不属于自定义快照，需显式清空
      setEDeviceDefinitionTemplateFields({});
      setEDeviceDefinitionTableIds({});
      // 重置对话框基线，避免关闭时的「放弃」或未保存提示恢复到旧的自定义状态
      __appScope.setEDeviceInterfaceDefinitionBaseline?.(null);
      __appScope.setEDeviceInterfaceSelectedClassBaseline?.(null);
      // 退出模板只读模式并清理导入结果展示
      setEDeviceInterfaceLoadedTemplateName("原始定义");
      setEDeviceInterfaceReadonlyMode(false);
      setTemplateImportResult(null);
      setShowImportResultDialog(false);
      try {
        localStorage.setItem("eDeviceInterfaceReadonlyMode", "false");
        localStorage.setItem("eDeviceInterfaceLoadedTemplateName", "原始定义");
        localStorage.removeItem("eDeviceTemplateImportResult");
      } catch { /* ignore */ }
      writeOperationLog?.("已恢复E文件接口定义为原始定义");
      showGlobalMessage("已恢复E文件接口定义原始状态。");
    } catch (error) {
      showGlobalMessage(error instanceof Error ? error.message : "恢复E文件接口定义原始状态失败。");
    }
  };
  const eDeviceInterfaceSaveMessageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eDeviceInterfaceSaveRef = useRef<(options?: { closeAfterSave?: boolean }) => void>(() => undefined);
  const eDeviceInterfaceExportFileRef = useRef<() => void>(() => undefined);
  const eDeviceInterfaceSaveAndSwitchRef = useRef<() => void>(() => undefined);
  const eDeviceInterfaceClassSelectRef = useRef<(componentLibrary: string) => void>(() => undefined);
  const selectedEDeviceInterfaceRow = useMemo(
    () =>
      eDeviceDefinitionInterfaceDialogOpen
        ? eDeviceInterfaceDefinitionRows.find((row) => row.componentLibrary === selectedEDeviceInterfaceComponentLibrary) ??
          eDeviceInterfaceDefinitionRows[0] ??
          null
        : null,
    [eDeviceDefinitionInterfaceDialogOpen, eDeviceInterfaceDefinitionRows, selectedEDeviceInterfaceComponentLibrary]
  );
  const selectedEDeviceInterfaceFields = useMemo(
    () =>
      selectedEDeviceInterfaceRow
        ? resolveEDeviceInterfaceFieldsForDisplay(
            selectedEDeviceInterfaceRow.componentLibrary,
            selectedEDeviceInterfaceRow.fields,
            eDeviceDefinitionFieldOrder[selectedEDeviceInterfaceRow.componentLibrary] ?? [],
            selectedEDeviceInterfaceRow.isDerivedComponentLibrary
          )
        : [],
    [selectedEDeviceInterfaceRow, eDeviceDefinitionFieldOrder]
  );
  const eDeviceInterfaceClassSwitchTargetRow = useMemo(
    () =>
      eDeviceDefinitionInterfaceDialogOpen && eDeviceInterfaceClassSwitchTarget
        ? eDeviceInterfaceDefinitionRows.find((row) => row.componentLibrary === eDeviceInterfaceClassSwitchTarget) ?? null
        : null,
    [eDeviceDefinitionInterfaceDialogOpen, eDeviceInterfaceDefinitionRows, eDeviceInterfaceClassSwitchTarget]
  );
  const eDeviceInterfaceDefinitionTree = useMemo(
    () =>
      eDeviceDefinitionInterfaceDialogOpen
        ? buildEDeviceInterfaceDefinitionTree(eDeviceInterfaceDefinitionRows, libraryTemplates)
        : [],
    [eDeviceDefinitionInterfaceDialogOpen, eDeviceInterfaceDefinitionRows, libraryTemplates]
  );
  const eDeviceInterfaceGroupInfo = (() => {
    if (!eDeviceDefinitionInterfaceDialogOpen || !eDeviceInterfaceSelectedGroupKey) {
      return null;
    }
    const groupKey = eDeviceInterfaceSelectedGroupKey;
    // 检查是否是 category 节点
    const category = eDeviceInterfaceDefinitionTree.find((c) => c.key === groupKey);
    if (category) {
      return {
        key: groupKey,
        label: category.label,
        rows: category.items.map((item) => item.row)
      };
    }
    // 检查是否是 class 分支节点（有子项的设备类）
    if (groupKey.startsWith("class:")) {
      const componentLibrary = groupKey.slice(6);
      for (const cat of eDeviceInterfaceDefinitionTree) {
        for (const item of cat.items) {
          if (item.row.componentLibrary === componentLibrary) {
            if (item.children.length > 0) {
              return {
                key: groupKey,
                label: item.row.label || item.row.componentLibrary,
                rows: item.children.map((child) => child.row ?? child)
              };
            }
            break;
          }
        }
      }
    }
    return null;
  })();
  const eDeviceInterfaceCurrentSignature = useMemo(
    () => (eDeviceDefinitionInterfaceDialogOpen ? eDeviceInterfaceDefinitionSignature(eDeviceInterfaceDefinitionRows) : ""),
    [eDeviceDefinitionInterfaceDialogOpen, eDeviceInterfaceDefinitionRows]
  );
  const eDeviceInterfaceHasUnsavedChanges = Boolean(
    eDeviceDefinitionInterfaceDialogOpen &&
    eDeviceInterfaceDefinitionBaseline &&
    eDeviceInterfaceDefinitionBaseline.signature !== eDeviceInterfaceCurrentSignature
  );
  const eDeviceInterfaceSelectedClassSignature = useMemo(
    () => (eDeviceDefinitionInterfaceDialogOpen ? eDeviceInterfaceClassDefinitionSignature(selectedEDeviceInterfaceRow) : ""),
    [eDeviceDefinitionInterfaceDialogOpen, selectedEDeviceInterfaceRow]
  );
  const eDeviceInterfaceSelectedClassHasUnsavedChanges = Boolean(
    selectedEDeviceInterfaceRow &&
    eDeviceInterfaceSelectedClassBaseline?.componentLibrary === selectedEDeviceInterfaceRow.componentLibrary &&
    eDeviceInterfaceSelectedClassBaseline.signature !== eDeviceInterfaceSelectedClassSignature
  );
  const captureEDeviceInterfaceClassBaseline = (row: any) => {
    if (!row) {
      return null;
    }
    const componentLibrary = String(row.componentLibrary ?? "").trim();
    const hasLabelOverride = Object.prototype.hasOwnProperty.call(eDeviceDefinitionLabels, componentLibrary);
    const hasClassExportOverride = Object.prototype.hasOwnProperty.call(eDeviceDefinitionClassExportEnabled, componentLibrary);
    const hasFieldOrderOverride = Object.prototype.hasOwnProperty.call(eDeviceDefinitionFieldOrder, componentLibrary);
    const rowSnapshot = {
      componentLibrary,
      exportEnabled: Boolean(row.exportEnabled),
      exportName: String(row.exportName ?? componentLibrary).trim(),
      fields: (row.fields ?? []).map((field: any) => ({
        sourceName: String(field?.sourceName ?? "").trim(),
        exportEnabled: Boolean(field?.exportEnabled),
        exportName: String(field?.exportName ?? field?.sourceName ?? "").trim()
      }))
    };
    return {
      componentLibrary,
      signature: eDeviceInterfaceClassDefinitionSignature(rowSnapshot),
      row: rowSnapshot,
      labelOverride: hasLabelOverride ? eDeviceDefinitionLabels[componentLibrary] : undefined,
      classExportOverride: hasClassExportOverride ? eDeviceDefinitionClassExportEnabled[componentLibrary] : undefined,
      fieldOrderOverride: hasFieldOrderOverride ? [...eDeviceDefinitionFieldOrder[componentLibrary]] : undefined
    };
  };
  const captureEDeviceInterfaceDefinitionSnapshot = () => ({
    signature: eDeviceInterfaceCurrentSignature,
    customDeviceTemplates,
    deviceDefinitionOverrides,
    eDeviceDefinitionLabels,
    eDeviceDefinitionClassExportEnabled,
    eDeviceDefinitionFieldOrder
  });
  const runAfterEDeviceInterfaceInputCommit = (callback: () => void) => {
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && activeElement.closest(".e-device-interface-dialog")) {
      activeElement.blur();
    }
    window.setTimeout(callback, 0);
  };
  const closeEDeviceInterfaceDefinition = () => {
    setEDeviceInterfaceClassSwitchTarget("");
    setEDeviceInterfaceExitPromptOpen(false);
    setEDeviceDefinitionInterfaceDialogOpen(false);
  };
  const saveEDeviceInterfaceDefinition = (options: { closeAfterSave?: boolean } = {}) => {
    const snapshot = captureEDeviceInterfaceDefinitionSnapshot();
    persistDeviceLibraryChange?.({
      customDeviceTemplates: snapshot.customDeviceTemplates,
      deviceDefinitionOverrides: snapshot.deviceDefinitionOverrides,
      eDeviceDefinitionLabels: snapshot.eDeviceDefinitionLabels,
      eDeviceDefinitionClassExportEnabled: snapshot.eDeviceDefinitionClassExportEnabled,
      eDeviceDefinitionFieldOrder: snapshot.eDeviceDefinitionFieldOrder
    }, {
      failure: "E文件接口定义保存到后台失败"
    });
    setEDeviceInterfaceDefinitionBaseline(snapshot);
    setEDeviceInterfaceSaveMessage("E文件接口定义已保存");
    if (eDeviceInterfaceSaveMessageTimerRef.current) {
      clearTimeout(eDeviceInterfaceSaveMessageTimerRef.current);
    }
    eDeviceInterfaceSaveMessageTimerRef.current = setTimeout(() => {
      setEDeviceInterfaceSaveMessage("");
    }, 3000);
    setEDeviceInterfaceSelectedClassBaseline(captureEDeviceInterfaceClassBaseline(selectedEDeviceInterfaceRow));
    setEDeviceInterfaceExitPromptOpen(false);
    writeOperationLog?.("E文件接口定义已保存");
    if (options.closeAfterSave) {
      setEDeviceDefinitionInterfaceDialogOpen(false);
    }
  };
  eDeviceInterfaceSaveRef.current = saveEDeviceInterfaceDefinition;
  eDeviceInterfaceExportFileRef.current = __appScope.exportEDeviceDefinitionFile ?? (() => undefined);
  const requestSaveEDeviceInterfaceDefinition = (options: { closeAfterSave?: boolean } = {}) => {
    runAfterEDeviceInterfaceInputCommit(() => eDeviceInterfaceSaveRef.current(options));
  };
  const requestExportEDeviceInterfaceDefinitionFile = () => {
    runAfterEDeviceInterfaceInputCommit(() => eDeviceInterfaceExportFileRef.current());
  };
  const selectEDeviceInterfaceComponentLibrary = (componentLibrary: string) => {
    const targetRow = eDeviceInterfaceDefinitionRows.find((row) => row.componentLibrary === componentLibrary);
    if (!targetRow) {
      setEDeviceInterfaceClassSwitchTarget("");
      return;
    }
    setSelectedEDeviceInterfaceComponentLibrary(componentLibrary);
    setEDeviceInterfaceSelectedClassBaseline(captureEDeviceInterfaceClassBaseline(targetRow));
    setEDeviceInterfaceClassSwitchTarget("");
  };
  const restoreEDeviceInterfaceSelectedClass = () => {
    const baseline = eDeviceInterfaceSelectedClassBaseline;
    if (!baseline?.row?.componentLibrary) {
      return;
    }
    const componentLibrary = baseline.row.componentLibrary;
    const currentRow = eDeviceInterfaceDefinitionRows.find((row) => row.componentLibrary === componentLibrary);
    setEDeviceDefinitionLabels((current: Record<string, string>) => {
      const next = { ...current };
      if (baseline.labelOverride === undefined) {
        delete next[componentLibrary];
      } else {
        next[componentLibrary] = baseline.labelOverride;
      }
      return next;
    });
    setEDeviceDefinitionClassExportEnabled((current: Record<string, boolean>) => {
      const next = { ...current };
      if (baseline.classExportOverride === undefined) {
        delete next[componentLibrary];
      } else {
        next[componentLibrary] = baseline.classExportOverride;
      }
      return next;
    });
    setEDeviceDefinitionFieldOrder((current: Record<string, string[]>) => {
      const next = { ...current };
      if (baseline.fieldOrderOverride === undefined) {
        delete next[componentLibrary];
      } else {
        next[componentLibrary] = [...baseline.fieldOrderOverride];
      }
      return next;
    });
    for (const field of baseline.row.fields ?? []) {
      const currentField = currentRow?.fields?.find((item: any) => item.sourceName === field.sourceName);
      if (!field.sourceName || eDeviceInterfaceFieldDefinitionMatches(currentField, field)) {
        continue;
      }
      updateDefinitionComponentLibraryCommonParamExport(componentLibrary, field.sourceName, {
        exportEnabled: field.exportEnabled,
        exportName: field.exportName
      });
    }
  };
  const discardEDeviceInterfaceClassAndSwitch = () => {
    const target = eDeviceInterfaceClassSwitchTarget;
    restoreEDeviceInterfaceSelectedClass();
    if (target) {
      selectEDeviceInterfaceComponentLibrary(target);
    }
    writeOperationLog?.("已放弃当前设备类的E文件接口定义修改");
  };
  const saveEDeviceInterfaceClassAndSwitch = () => {
    const target = eDeviceInterfaceClassSwitchTarget;
    saveEDeviceInterfaceDefinition();
    if (target) {
      selectEDeviceInterfaceComponentLibrary(target);
    }
  };
  eDeviceInterfaceSaveAndSwitchRef.current = saveEDeviceInterfaceClassAndSwitch;
  eDeviceInterfaceClassSelectRef.current = (componentLibrary: string) => {
    if (!componentLibrary || componentLibrary === selectedEDeviceInterfaceRow?.componentLibrary) {
      setEDeviceInterfaceClassSwitchTarget("");
      return;
    }
    if (eDeviceInterfaceSelectedClassHasUnsavedChanges) {
      setEDeviceInterfaceClassSwitchTarget(componentLibrary);
      return;
    }
    selectEDeviceInterfaceComponentLibrary(componentLibrary);
  };
  const requestSelectEDeviceInterfaceComponentLibrary = (componentLibrary: string) => {
    runAfterEDeviceInterfaceInputCommit(() => eDeviceInterfaceClassSelectRef.current(componentLibrary));
  };
  const moveSelectedEDeviceInterfaceField = (sourceName: string, direction: -1 | 1) => {
    if (!selectedEDeviceInterfaceRow) {
      return;
    }
    const currentOrder = selectedEDeviceInterfaceFields
      .map((field) => String(field?.sourceName ?? "").trim())
      .filter(Boolean);
    const nextOrder = moveEDeviceInterfaceFieldOrder(selectedEDeviceInterfaceFields, sourceName, direction);
    if (nextOrder.every((fieldName, index) => fieldName === currentOrder[index])) {
      return;
    }
    setEDeviceDefinitionFieldOrder((current: Record<string, string[]>) => ({
      ...current,
      [selectedEDeviceInterfaceRow.componentLibrary]: nextOrder
    }));
  };
  const discardEDeviceInterfaceDefinitionChanges = () => {
    const baseline = eDeviceInterfaceDefinitionBaseline;
    if (baseline) {
      setCustomDeviceTemplates(baseline.customDeviceTemplates);
      setDeviceDefinitionOverrides(baseline.deviceDefinitionOverrides);
      setEDeviceDefinitionLabels(baseline.eDeviceDefinitionLabels);
      setEDeviceDefinitionClassExportEnabled(baseline.eDeviceDefinitionClassExportEnabled);
      setEDeviceDefinitionFieldOrder(baseline.eDeviceDefinitionFieldOrder);
      persistDeviceLibraryChange?.({
        customDeviceTemplates: baseline.customDeviceTemplates,
        deviceDefinitionOverrides: baseline.deviceDefinitionOverrides,
        eDeviceDefinitionLabels: baseline.eDeviceDefinitionLabels,
        eDeviceDefinitionClassExportEnabled: baseline.eDeviceDefinitionClassExportEnabled,
        eDeviceDefinitionFieldOrder: baseline.eDeviceDefinitionFieldOrder
      }, {
        failure: "放弃E文件接口定义修改时恢复后台数据失败"
      });
    }
    writeOperationLog?.("已放弃E文件接口定义的未保存修改");
    closeEDeviceInterfaceDefinition();
  };
  const requestCloseEDeviceInterfaceDefinition = () => {
    if (eDeviceInterfaceHasUnsavedChanges) {
      setEDeviceInterfaceExitPromptOpen(true);
      return;
    }
    closeEDeviceInterfaceDefinition();
  };
  useEffect(() => {
    if (eDeviceDefinitionInterfaceDialogOpen) {
      setEDeviceInterfaceDefinitionBaseline((current: any) => current ?? captureEDeviceInterfaceDefinitionSnapshot());
      setEDeviceInterfaceSelectedClassBaseline((current: any) =>
        current?.componentLibrary === selectedEDeviceInterfaceRow?.componentLibrary
          ? current
          : captureEDeviceInterfaceClassBaseline(selectedEDeviceInterfaceRow)
      );
      return;
    }
    setEDeviceInterfaceDefinitionBaseline(null);
    setEDeviceInterfaceSelectedClassBaseline(null);
    setEDeviceInterfaceClassSwitchTarget("");
    setEDeviceInterfaceExitPromptOpen(false);
  }, [eDeviceDefinitionInterfaceDialogOpen]);
  useEffect(() => {
    if (!eDeviceDefinitionInterfaceDialogOpen) {
      return undefined;
    }
    const handleEDeviceInterfaceShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        runAfterEDeviceInterfaceInputCommit(() => {
          if (eDeviceInterfaceClassSwitchTarget) {
            eDeviceInterfaceSaveAndSwitchRef.current();
            return;
          }
          eDeviceInterfaceSaveRef.current({ closeAfterSave: eDeviceInterfaceExitPromptOpen });
        });
      }
    };
    window.addEventListener("keydown", handleEDeviceInterfaceShortcut);
    return () => window.removeEventListener("keydown", handleEDeviceInterfaceShortcut);
  }, [
    eDeviceDefinitionInterfaceDialogOpen,
    eDeviceInterfaceClassSwitchTarget,
    eDeviceInterfaceExitPromptOpen,
    eDeviceInterfaceHasUnsavedChanges,
    eDeviceInterfaceCurrentSignature,
    customDeviceTemplates,
    deviceDefinitionOverrides,
    eDeviceDefinitionLabels,
    eDeviceDefinitionClassExportEnabled,
    eDeviceDefinitionFieldOrder
  ]);
  const toggleEDeviceInterfaceTreeNode = (key: string) => {
    setCollapsedEDeviceInterfaceTreeNodes((current) => ({
      ...current,
      [key]: !current[key]
    }));
  };
  const {
    applyIconLibraryCatalogIcon,
    deleteImageAssetFromContextMenu,
    iconLibraryPicker,
    imageAssetContextMenu,
    imagePickerCategoryFilter,
    imagePickerSearchQuery,
    imagePickerSourceFilter,
    setIconLibraryPicker,
    setImageAssetContextMenu,
    setImagePickerCategoryFilter,
    setImagePickerSearchQuery,
    setImagePickerSourceFilter
  } = __appScope;
  const { customDevicePreviewNode } = __appScope;
  const selectedDefinitionDerivedInfo = useMemo(
    () => (deviceDefinitionDialogOpen && selectedDefinitionTemplate ? templateDerivedComponentLibraryInfo(selectedDefinitionTemplate) : null),
    [deviceDefinitionDialogOpen, selectedDefinitionTemplate]
  );
  // 派生类主类模板：用于摘要区展示"派生主类"并支持点击跳转
  const selectedDefinitionDerivedBaseTemplate = useMemo(
    () =>
      deviceDefinitionDialogOpen && selectedDefinitionDerivedInfo
        ? (Object.values(filteredDeviceDefinitionByComponentLibrary as Record<string, Array<{ templates?: DeviceTemplate[] }>>) as Array<Array<{ templates?: DeviceTemplate[] }>>)
          .flatMap((groups) => groups)
          .flatMap((typeGroup) => typeGroup.templates ?? [])
          .find((template) => resolveTemplateComponentLibrary(template) === selectedDefinitionDerivedInfo.baseComponentLibrary)
        : null,
    [deviceDefinitionDialogOpen, selectedDefinitionDerivedInfo, filteredDeviceDefinitionByComponentLibrary, resolveTemplateComponentLibrary]
  );
  const definitionDraftRowsForDisplay: CustomParamDraft[] = useMemo(
    () =>
      deviceDefinitionDialogOpen && selectedDefinitionTemplate && selectedDefinitionDerivedInfo && typeof __appScope.createDefinitionDraftRows === "function"
        ? resolveDeviceDefinitionParameterRowsForDisplay<CustomParamDraft>(definitionDraftRows, __appScope.createDefinitionDraftRows(selectedDefinitionTemplate), {
            baseComponentLibrary: selectedDefinitionDerivedInfo.baseComponentLibrary,
            isDerivedComponentBaseParamName: __appScope.isDerivedComponentBaseParamName
          })
        : definitionDraftRows,
    [deviceDefinitionDialogOpen, selectedDefinitionTemplate, selectedDefinitionDerivedInfo, definitionDraftRows]
  );
  const selectedDefinitionParameterRowIds: string[] = __appScope.selectedDefinitionParameterRowIds ?? [];
  const selectedDefinitionParameterRowIdSet = new Set<string>(selectedDefinitionParameterRowIds);
  const definitionParameterRowIds = definitionDraftRowsForDisplay.map((row) => row.id);
  const selectDefinitionParameterRow = (rowId: string, event: any) => {
    const result = nextTableRowSelection(
      selectedDefinitionParameterRowIds,
      rowId,
      definitionParameterRowIds,
      __appScope.definitionParameterSelectionAnchorRef.current,
      event
    );
    __appScope.definitionParameterSelectionAnchorRef.current = result.anchorKey;
    __appScope.setSelectedDefinitionParameterRowIds(result.selectedKeys);
  };
  const copySelectedDefinitionParameterRows = () => {
    const selectedRows = definitionDraftRowsForDisplay.filter((row: CustomParamDraft) => selectedDefinitionParameterRowIdSet.has(row.id));
    if (selectedRows.length === 0) return;
    const existingNames = new Set<string>(definitionDraftRows.map((row: CustomParamDraft) => String(row.enName ?? "").trim().toLowerCase()).filter(Boolean));
    const copies = selectedRows.map((row: CustomParamDraft) => {
      const enName = uniqueCopiedFieldName(row.enName, existingNames);
      return {
        ...row,
        id: __appScope.deviceDefinitionRowId(),
        enName,
        readonly: false,
        exportName: enName,
        enumOptions: row.enumOptions?.map((option: DeviceParameterEnumOption) => ({ ...option })),
        enumValues: row.enumValues ? [...row.enumValues] : undefined
      };
    });
    const selectedSourceIds = new Set(selectedRows.map((row: CustomParamDraft) => row.id));
    const lastSourceIndex = definitionDraftRows.reduce(
      (lastIndex: number, row: CustomParamDraft, index: number) => selectedSourceIds.has(row.id) ? index : lastIndex,
      -1
    );
    const insertIndex = lastSourceIndex >= 0 ? lastSourceIndex + 1 : definitionDraftRows.length;
    __appScope.setDefinitionDraftRows([
      ...definitionDraftRows.slice(0, insertIndex),
      ...copies,
      ...definitionDraftRows.slice(insertIndex)
    ]);
    const copiedIds = copies.map((row: CustomParamDraft) => row.id);
    __appScope.setSelectedDefinitionParameterRowIds(copiedIds);
    __appScope.definitionParameterSelectionAnchorRef.current = copiedIds[0] ?? null;
    __appScope.setDefinitionDraftError("");
  };
  const moveSelectedDefinitionParameterRows = (direction: -1 | 1) => {
    const movedVisibleRows = moveSelectedTableRows(
      definitionDraftRowsForDisplay,
      selectedDefinitionParameterRowIdSet,
      (row: CustomParamDraft) => row.id,
      direction,
      (row: CustomParamDraft) => !row.readonly
    );
    const visibleIds = new Set(definitionDraftRowsForDisplay.map((row: CustomParamDraft) => row.id));
    const movedQueue = [...movedVisibleRows];
    __appScope.setDefinitionDraftRows(definitionDraftRows.map((row: CustomParamDraft) => visibleIds.has(row.id) ? movedQueue.shift()! : row));
    __appScope.setDefinitionDraftError("");
  };
  const deleteSelectedDefinitionParameterRows = () => {
    if (__appScope.definitionDeleteAllParametersRequestedRef) {
      __appScope.definitionDeleteAllParametersRequestedRef.current = false;
    }
    const editableSelectedIds = new Set(
      definitionDraftRowsForDisplay
        .filter((row) => !row.readonly && selectedDefinitionParameterRowIdSet.has(row.id))
        .map((row) => row.id)
    );
    if (editableSelectedIds.size === 0) return;
    __appScope.setDefinitionDraftRows(definitionDraftRows.filter((row: CustomParamDraft) => !editableSelectedIds.has(row.id)));
    const remainingSelection = selectedDefinitionParameterRowIds.filter((id) => !editableSelectedIds.has(id));
    __appScope.setSelectedDefinitionParameterRowIds(remainingSelection);
    if (!remainingSelection.includes(__appScope.definitionParameterSelectionAnchorRef.current)) {
      __appScope.definitionParameterSelectionAnchorRef.current = remainingSelection[0] ?? null;
    }
    __appScope.setDefinitionDraftError("");
  };
  const deleteAllDefinitionParameterRows = async () => {
    if (!selectedDefinitionTemplate || selectedDefinitionTemplate.custom || definitionDraftRows.length === 0) return;
    if (!(await confirmAction(`确认删除“${selectedDefinitionTemplate.label}”的全部参数定义？`))) return;
    __appScope.definitionDeleteAllParametersRequestedRef.current = true;
    __appScope.setDefinitionDraftRows([]);
    __appScope.setSelectedDefinitionParameterRowIds([]);
    __appScope.definitionParameterSelectionAnchorRef.current = null;
    __appScope.setDefinitionDraftError("已标记删除全部参数，点击保存后生效。");
  };
  const selectedDefinitionEditableParameterCount = definitionDraftRowsForDisplay.filter(
    (row: CustomParamDraft) => !row.readonly && selectedDefinitionParameterRowIdSet.has(row.id)
  ).length;
  const customDefaultParamKeySet = new Set<string>(customDraftDefaultParams.map((item: CustomParamDraft) => item.enName.trim().toLowerCase()));
  const customDefaultParamOverrideMap = new Map<string, DeviceParameterDefinition>(customDeviceDraft.params
    .filter((item: DeviceParameterDefinition) => customDefaultParamKeySet.has(item.enName.trim().toLowerCase()))
    .map((item: DeviceParameterDefinition): [string, DeviceParameterDefinition] => [item.enName.trim().toLowerCase(), item]));
  const mergedCustomDefaultParams = customDraftDefaultParams.map((item: CustomParamDraft) => {
    const override = customDefaultParamOverrideMap.get(item.enName.trim().toLowerCase());
    return override
      ? normalizeDefinitionRowEnumFields({
          ...item,
          valueType: override.valueType,
          typicalValue: override.typicalValue,
          enumOptions: override.enumOptions,
          enumValues: override.enumValues,
          readonly: item.readonly,
          ...(typeof override.exportEnabled === "boolean" ? { exportEnabled: override.exportEnabled } : {}),
          ...(typeof override.exportName === "string" ? { exportName: override.exportName } : {})
        })
      : item;
  });
  const visibleCustomParams = customDeviceDraft.params.filter(
    (item: CustomParamDraft) => !customDefaultParamKeySet.has(item.enName.trim().toLowerCase())
  );
  const displayedCustomParameterRows = resolveCustomDeviceParameterRowsForDisplay<CustomParamDraft>(mergedCustomDefaultParams, visibleCustomParams, {
    isDerivedComponentLibrary:
      customComponentTreeSelection?.kind !== "componentLibrary" && customDeviceDraft.isDerivedComponentLibrary,
    baseComponentLibrary: customDeviceDraft.derivedFromComponentLibrary || customDeviceDraft.componentLibrary,
    isDerivedComponentBaseParamName: __appScope.isDerivedComponentBaseParamName
  });
  const displayedMergedCustomDefaultParams = displayedCustomParameterRows.defaultRows;
  const displayedVisibleCustomParams = displayedCustomParameterRows.customRows;
  const displayedCustomParameterRowIds = [
    ...displayedMergedCustomDefaultParams.map((row) => `default-${row.enName}`),
    ...displayedVisibleCustomParams.map((row: CustomParamDraft) => row.id)
  ];
  const selectedCustomParameterRowIds: string[] = (__appScope.selectedCustomParameterRowIds ?? [])
    .filter((id: string) => displayedCustomParameterRowIds.includes(id));
  const selectedCustomParameterRowIdSet = new Set<string>(selectedCustomParameterRowIds);
  const selectCustomParameterRow = (rowId: string, event: any) => {
    const result = nextTableRowSelection(
      selectedCustomParameterRowIds,
      rowId,
      displayedCustomParameterRowIds,
      __appScope.customParameterSelectionAnchorRef.current,
      event
    );
    __appScope.customParameterSelectionAnchorRef.current = result.anchorKey;
    __appScope.setSelectedCustomParameterRowIds(result.selectedKeys);
  };
  const updateCustomDefaultParamRow = (rowId: string, patch: Partial<CustomParamDraft>) => {
    const enName = rowId.replace(/^default-/, "");
    const sourceRow = mergedCustomDefaultParams.find((item: CustomParamDraft) => item.enName === enName)
      ?? customDraftDefaultParams.find((item: CustomParamDraft) => item.enName === enName);
    const exportOnlyPatch = Object.keys(patch).every((key) => key === "exportEnabled" || key === "exportName");
    if (!sourceRow || (sourceRow.readonly && !exportOnlyPatch)) return;
    setCustomDeviceDraft((current: CustomDeviceDraft) => {
      const key = sourceRow.enName.trim().toLowerCase();
      const existing = current.params.find((item: DeviceParameterDefinition) => item.enName.trim().toLowerCase() === key);
      const nextRow = normalizeDefinitionRowEnumFields({
        ...sourceRow,
        ...(existing ?? {}),
        ...patch,
        id: existing?.id ?? customParamId(),
        cnName: sourceRow.cnName,
        enName: sourceRow.enName,
        readonly: sourceRow.readonly
      });
      return {
        ...current,
        params: existing
          ? current.params.map((item: CustomParamDraft) => item.id === existing.id ? nextRow : item)
          : [...current.params, nextRow],
        error: ""
      };
    });
  };
  const addCustomParameterRow = () => {
    const row = {
      id: customParamId(),
      cnName: "",
      enName: "",
      valueType: "string" as DeviceParameterValueType,
      typicalValue: "",
      exportEnabled: false,
      exportName: ""
    };
    setCustomDeviceDraft((current: CustomDeviceDraft) => ({ ...current, params: [...current.params, row], error: "" }));
    __appScope.setSelectedCustomParameterRowIds([row.id]);
    __appScope.customParameterSelectionAnchorRef.current = row.id;
  };
  const copySelectedCustomParameterRows = () => {
    const defaultRows = displayedMergedCustomDefaultParams
      .filter((row) => selectedCustomParameterRowIdSet.has(`default-${row.enName}`));
    const customRows = displayedVisibleCustomParams.filter((row: CustomParamDraft) => selectedCustomParameterRowIdSet.has(row.id));
    const sourceRows = [...defaultRows, ...customRows];
    if (sourceRows.length === 0) return;
    const existingNames = new Set([
      ...customDraftDefaultParams.map((row: CustomParamDraft) => row.enName),
      ...customDeviceDraft.params.map((row: DeviceParameterDefinition) => row.enName)
    ].map((name) => String(name ?? "").trim().toLowerCase()).filter(Boolean));
    const copies = sourceRows.map((row) => {
      const enName = uniqueCopiedFieldName(row.enName, existingNames);
      return {
        ...row,
        id: customParamId(),
        enName,
        readonly: false,
        exportName: enName,
        enumOptions: row.enumOptions?.map((option: DeviceParameterEnumOption) => ({ ...option })),
        enumValues: row.enumValues ? [...row.enumValues] : undefined
      };
    });
    const selectedCustomIds = new Set(customRows.map((row) => row.id));
    const lastSourceIndex = customDeviceDraft.params.reduce(
      (lastIndex: number, row: CustomParamDraft, index: number) => selectedCustomIds.has(row.id) ? index : lastIndex,
      -1
    );
    const insertIndex = lastSourceIndex >= 0 ? lastSourceIndex + 1 : customDeviceDraft.params.length;
    setCustomDeviceDraft((current: CustomDeviceDraft) => ({
      ...current,
      params: [...current.params.slice(0, insertIndex), ...copies, ...current.params.slice(insertIndex)],
      error: ""
    }));
    const copiedIds = copies.map((row: CustomParamDraft) => row.id);
    __appScope.setSelectedCustomParameterRowIds(copiedIds);
    __appScope.customParameterSelectionAnchorRef.current = copiedIds[0] ?? null;
  };
  const moveSelectedCustomParameterRows = (direction: -1 | 1) => {
    const movedVisibleRows = moveSelectedTableRows(
      displayedVisibleCustomParams,
      selectedCustomParameterRowIdSet,
      (row: CustomParamDraft) => row.id,
      direction
    );
    const visibleIds = new Set(displayedVisibleCustomParams.map((row) => row.id));
    const movedQueue = [...movedVisibleRows];
    setCustomDeviceDraft((current: CustomDeviceDraft) => ({
      ...current,
      params: current.params.map((row) => visibleIds.has(row.id) ? movedQueue.shift()! : row),
      error: ""
    }));
  };
  const deleteSelectedCustomParameterRows = () => {
    const selectedEditableIds = new Set(displayedVisibleCustomParams
      .filter((row) => selectedCustomParameterRowIdSet.has(row.id))
      .map((row) => row.id));
    if (selectedEditableIds.size === 0) return;
    setCustomDeviceDraft((current: CustomDeviceDraft) => ({
      ...current,
      params: current.params.filter((row) => !selectedEditableIds.has(row.id)),
      error: ""
    }));
    const remainingSelection = selectedCustomParameterRowIds.filter((id) => !selectedEditableIds.has(id));
    __appScope.setSelectedCustomParameterRowIds(remainingSelection);
    if (!remainingSelection.includes(__appScope.customParameterSelectionAnchorRef.current)) {
      __appScope.customParameterSelectionAnchorRef.current = remainingSelection[0] ?? null;
    }
  };
  const selectedCustomEditableParameterCount = displayedVisibleCustomParams.filter(
    (row: CustomParamDraft) => selectedCustomParameterRowIdSet.has(row.id)
  ).length;
  const customDeviceDialogMetaActive = Boolean(customDeviceDialogOpen || customLibraryCreateDialog);
  // 当前分类下所有派生元件库名称集合（小写），用于从主类选项中排除已派生的库
  const currentCategoryDerivedComponentLibraryNameSet = useMemo(() => {
    const result = new Set<string>();
    if (!customDeviceDialogMetaActive) {
      return result;
    }
    const targetCategory = normalizeCategoryLibraryName(customDeviceDraft.categoryLibraryName || "").toLowerCase();
    for (const item of customComponentLibraries ?? []) {
      if (!item.isDerivedComponentLibrary) continue;
      const categoryLibraryName = normalizeCategoryLibraryName(item.categoryLibraryName ?? "").toLowerCase();
      if (categoryLibraryName !== targetCategory) continue;
      const name = normalizeComponentLibraryName(item.name ?? "").toLowerCase();
      if (name) result.add(name);
    }
    for (const template of libraryTemplates ?? []) {
      const info = templateDerivedComponentLibraryInfo(template);
      if (!info) continue;
      const categoryLibraryName = normalizeCategoryLibraryName(info.categoryLibrary || template.categoryLibrary || "").toLowerCase();
      if (categoryLibraryName !== targetCategory) continue;
      result.add(normalizeComponentLibraryName(info.derivedComponentLibrary).toLowerCase());
    }
    return result;
  }, [customDeviceDialogMetaActive, customDeviceDraft.categoryLibraryName, customComponentLibraries, libraryTemplates, normalizeCategoryLibraryName, normalizeComponentLibraryName]);
  const customDeviceBaseComponentLibraryOptions = useMemo(
    () =>
      customDeviceDialogMetaActive && customDeviceDraft.isDerivedComponentLibrary
        ? currentCategoryLibraryComponentLibraryOptions.filter((section: string) => !currentCategoryDerivedComponentLibraryNameSet.has(normalizeComponentLibraryName(section).toLowerCase()))
        : currentCategoryLibraryComponentLibraryOptions,
    [customDeviceDialogMetaActive, customDeviceDraft.isDerivedComponentLibrary, currentCategoryLibraryComponentLibraryOptions, currentCategoryDerivedComponentLibraryNameSet, normalizeComponentLibraryName]
  );
  const customLibraryCreateDialogCategoryLibraryName = normalizeCategoryLibraryName(
    customLibraryCreateDialog?.categoryLibraryName || customDeviceDraft.categoryLibraryName || ""
  );
  const selectedComponentLibraryFamilyClassName = normalizeComponentLibraryName(
    customComponentTreeSelection?.kind === "componentLibrary" || customComponentTreeSelection?.kind === "component"
      ? customComponentTreeSelection.section
      : customLibraryCreateDialog?.componentClassName ||
        customDeviceDraft.derivedComponentLibrary ||
        customDeviceDraft.componentLibrary ||
        ""
  );
  const customLibraryCreateDialogFamilyMetadata = useMemo(
    () =>
      customDeviceDialogMetaActive
        ? resolveComponentLibraryClassFamilyMetadata(
            selectedComponentLibraryFamilyClassName,
            customLibraryCreateDialogCategoryLibraryName,
            customComponentLibraries,
            libraryTemplates
          )
        : [],
    [customDeviceDialogMetaActive, selectedComponentLibraryFamilyClassName, customLibraryCreateDialogCategoryLibraryName, customComponentLibraries, libraryTemplates]
  );
  const customLibraryCreateDialogBaseComponentLibraryOptions = useMemo(
    () => customLibraryCreateDialogFamilyMetadata.map((metadata) => metadata.className),
    [customLibraryCreateDialogFamilyMetadata]
  );
  const customLibraryCreateDialogClassOptions = useMemo<Array<{
    className: string;
    label: string;
    baseComponentLibrary: string;
    isDerivedComponentLibrary: boolean;
  }>>(
    () =>
      customLibraryCreateDialogFamilyMetadata.map((metadata) => ({
        className: metadata.className,
        label: componentLibraryDisplayParts(metadata.className, customComponentLibraries).title,
        baseComponentLibrary: metadata.baseComponentLibrary,
        isDerivedComponentLibrary: metadata.isDerivedComponentLibrary
      })),
    [customLibraryCreateDialogFamilyMetadata, customComponentLibraries, componentLibraryDisplayParts]
  );
  const customLibraryCreateDialogSelectedClassName = normalizeComponentLibraryName(
    customLibraryCreateDialog?.componentClassName ||
    customLibraryCreateDialog?.derivedComponentLibrary ||
    customLibraryCreateDialog?.componentLibrary ||
    ""
  );
  const customDeviceClassName = normalizeComponentLibraryName(
    customDeviceDraft.isDerivedComponentLibrary
      ? customDeviceDraft.derivedComponentLibrary
      : customDeviceDraft.componentLibrary
  );
  const customDeviceClassDisplay = componentLibraryDisplayParts(customDeviceClassName, customComponentLibraries);
  const renderCustomDevicePreviewContent = (clipId = "custom-device-preview-clip") => {
    const fallbackPreviewNode = {
      id: "custom-device-preview-fallback",
      kind: "custom-device-preview",
      name: customDeviceDraft.componentName.trim() || customDeviceDraft.componentLibrary || "Unit",
      layerId: DEFAULT_MODEL_LAYER_ID,
      nodeNumber: "",
      acTopologyNode: 0,
      dcTopologyNode: 0,
      position: { x: 0, y: 0 },
      size: { width: customDevicePreviewWidth, height: customDevicePreviewHeight },
      rotation: 0,
      scale: 1,
      scaleX: 1,
      scaleY: 1,
      terminals: [],
      params: {
        fillColor: "transparent",
        strokeColor: "transparent",
        lineWidth: "0",
        backgroundImage: "",
        backgroundImageAssetId: "",
        foregroundImage: "",
        foregroundImageAssetId: ""
      }
    };
    const previewNode = customDevicePreviewNode ?? fallbackPreviewNode;
    const previewFrameNode = {
      ...previewNode,
      size: { width: customDevicePreviewWidth, height: customDevicePreviewHeight }
    };
    const previewStateVisual = customStatePreviewVisual ?? resolveNodeStateVisual(previewFrameNode);
    const previewImageHref = customDevicePreviewImage;
    const previewForegroundHref = customDevicePreviewNode ? nodeForegroundImage(previewFrameNode) : "";
    const previewUsesStateImage = Boolean(
      customStatePreviewVisual?.image ||
      customStatePreviewVisual?.imageAssetId ||
      customStatePreviewVisual?.backgroundImage ||
      customStatePreviewVisual?.backgroundImageAssetId
    );
    const previewImageFit = normalizeImageFitMode(
      previewUsesStateImage
        ? customStatePreviewVisual?.imageFit ?? customStatePreviewVisual?.backgroundImageFit ?? "fixed"
        : customDeviceDraft.backgroundImageFit
    );
    return (
      <>
        <g className="node-geometry" transform={nodeGeometryTransform(previewFrameNode)}>
          <MemoDeviceGlyph node={previewFrameNode} mode="geometry" colorDisplayMode={colorDisplayMode} colorPalette={colorPalette} themeMode={themeMode} stateVisual={previewStateVisual}/>
          <MemoDeviceGlyph node={previewFrameNode} mode="text" colorDisplayMode={colorDisplayMode} colorPalette={colorPalette} themeMode={themeMode} stateVisual={previewStateVisual}/>
        </g>
        {renderNodePreviewImageContent(previewFrameNode, clipId, {
          imageHref: previewImageHref,
          foregroundImageHref: previewForegroundHref,
          imageFit: previewImageFit
        })}
      </>
    );
  };
  const keepTemplateContextMenuFlyoutOpen = (typeName?: string) => {
    if (!typeName) {
      return;
    }
    clearLibraryFlyoutCloseTimer();
    setHoveredGraphTemplateType(typeName);
  };
  const requestSelectCustomCategoryLibrary = (categoryLibraryName: string, options: { expand?: boolean } = {}) =>
    requestCustomDeviceDraftAction(
      () => selectCustomCategoryLibrary(categoryLibraryName, options),
      {
        kind: "switch-selection",
        actionLabel: `切换到类别库“${categoryLibraryName}”`,
        targetLabel: categoryLibraryName
      }
    );
  const requestSelectCustomComponentLibrary = (
    categoryLibraryName: string,
    sectionName: string,
    options: { expand?: boolean } = {}
  ) => requestCustomDeviceDraftAction(
    () => selectCustomComponentLibrary(categoryLibraryName, sectionName, options),
    {
      kind: "switch-selection",
      actionLabel: `切换到类“${sectionName}”`,
      targetLabel: sectionName
    }
  );
  const requestSelectCustomComponentTemplate = (template: DeviceTemplate, sectionName?: string) =>
    requestCustomDeviceDraftAction(
      () => selectCustomComponentTemplate(template, sectionName),
      {
        kind: "switch-selection",
        actionLabel: `切换到元件“${template.label || template.englishName || template.kind}”`,
        targetLabel: template.label || template.englishName || template.kind
      }
    );
  const customDeviceDefinitionIconOnly = customDeviceDefinitionUsesIconOnly(customComponentTreeSelection, customDeviceDraft);
  const visibleCustomDeviceDialogView = customDeviceDefinitionIconOnly ? "icon" : customDeviceDialogView;
  const customDeviceIconDirty = Boolean(customDeviceDialogOpen && customDeviceDraftHasUnsavedChanges("icon"));
  const customDeviceParametersDirty = Boolean(customDeviceDialogOpen && customDeviceDraftHasUnsavedChanges("parameters"));
  const customDeviceMeasurementsDirty = Boolean(customDeviceDialogOpen && customDeviceDraftHasUnsavedChanges("measurements"));
  const customDeviceHasUnsavedChanges = customDeviceIconDirty || customDeviceParametersDirty || customDeviceMeasurementsDirty;
  const showComponentLibraryTerminalTypes =
    !customDeviceDefinitionIconOnly &&
    customComponentTreeSelection?.kind === "componentLibrary" &&
    !customDeviceDraft.isDerivedComponentLibrary &&
    customDeviceDraft.terminalCount > 0;
  const showCustomDeviceInheritanceNote =
    !customDeviceDefinitionIconOnly &&
    customComponentTreeSelection?.kind === "componentLibrary" &&
    customDeviceDraft.isDerivedComponentLibrary;
  useEffect(() => {
    if (customDeviceDefinitionIconOnly && customDeviceDialogView !== "icon") {
      setCustomDeviceDialogView("icon");
    }
  }, [customDeviceDefinitionIconOnly, customDeviceDialogView, setCustomDeviceDialogView]);
  const imagePickerUsesCatalogSource = imageTarget?.kind === "stateIconDrawing" && imageTarget.sourceMode === "catalogOnly";
  const imagePickerUsesSeparateLibraryTabs = imagePickerUsesLibraryTabs(imageTarget);
  const imagePickerActiveLibraryTab: ImagePickerLibraryTab = imagePickerUsesSeparateLibraryTabs && imagePickerSourceFilter === "icon-library" ? "icon" : "image";
  const imagePickerUsesCatalogTab = imagePickerUsesSeparateLibraryTabs && imagePickerActiveLibraryTab === "icon";
  const imagePickerUsesIconSources = imageTarget?.kind === "canvasIcon" || (imageTarget?.kind === "stateIconDrawing" && !imagePickerUsesCatalogSource);
  const imagePickerLockedSourceMode = imageTarget?.kind === "stateIconDrawing" ? imageTarget.sourceMode ?? "" : "";
  const imagePickerSourceLocked = imagePickerLockedSourceMode === "builtinOnly" || imagePickerLockedSourceMode === "externalOnly" || imagePickerLockedSourceMode === "catalogOnly";
  const imagePickerActiveSourceFilter = imagePickerUsesIconSources
    ? imagePickerLockedSourceMode === "externalOnly"
      ? "external"
      : imagePickerLockedSourceMode === "builtinOnly"
        ? "builtin"
        : imagePickerLockedSourceMode === "catalogOnly"
          ? "catalog"
          : imagePickerSourceFilter === "external" ? "external" : imagePickerSourceFilter === "catalog" ? "catalog" : "builtin"
    : "builtin";
  const imagePickerUsesIconSourcesCatalog = imagePickerUsesIconSources && imagePickerActiveSourceFilter === "catalog";
  Object.assign(__appScope, { imagePickerUsesIconSourcesCatalog });
  const imagePickerRendersCatalogSource = imagePickerUsesCatalogSource || imagePickerUsesCatalogTab || imagePickerUsesIconSourcesCatalog;
  const imagePickerShowsLibraryActions = !imagePickerRendersCatalogSource && (!imagePickerSourceLocked || imagePickerLockedSourceMode === "externalOnly");
  const imagePickerTitle =
    imageTarget?.kind === "canvas"
      ? "选择模型背景图片"
      : imageTarget?.kind === "stateIconFrameBackground"
        ? "选择图案背景图片"
      : imageTarget?.kind === "nodeForeground"
        ? "选择设备前景图片"
        : imageTarget?.kind === "canvasIcon"
          ? "分类图标库"
        : imagePickerUsesCatalogSource
          ? "分类图标"
          : imageTarget?.kind === "stateIconDrawing"
            ? "选择元件图标素材"
            : "选择设备图片";
  const imagePickerHint =
    imageTarget?.kind === "canvasIcon"
      ? "内置 SVG 通过下方列表选择；外部 SVG/PNG 可直接导入，文档图片/图标导入会抽取图片并将可识别矢量图形转成 SVG 素材。"
      : imagePickerUsesSeparateLibraryTabs
        ? "图片(含SVG)从后台图片库读取；图标从分类图标库读取。切换分页后再选择要应用的资源。"
      : imageTarget?.kind === "stateIconDrawing" && imageTarget.sourceMode === "builtinOnly"
        ? "从内置 SVG 分类中选择图标，选择后插入当前元件图标编辑区。"
      : imageTarget?.kind === "stateIconDrawing" && imageTarget.sourceMode === "externalOnly"
          ? "从已导入的外部 SVG/PNG 分类中选择图标，选择后插入当前元件图标编辑区。"
        : imagePickerUsesCatalogSource
          ? "从 icon-library 按图库和分类检索 SVG 图标；清单按需加载并缓存，选择后插入当前元件图标编辑区。"
          : imageTarget?.kind === "stateIconDrawing"
            ? "内置 SVG 通过下方列表选择；外部 SVG/PNG 可直接导入，文档图片/图标导入会抽取图片并将可识别矢量图形转成 SVG 素材。"
        : "本地图片会先上传到后台图片库；请再从后台可用图片列表中选择应用。";
  const imagePickerCanClear = imageTarget && imageTarget.kind !== "canvasIcon" && imageTarget.kind !== "stateIconDrawing";
  // 从当前模型生成 E 文件记录（用于查看/编辑）
  const [eFileEditorRecords, setEFileEditorRecords] = useState<EDeviceExport[]>([]);
  // 与导出共用同一套接口定义选项：当 E 文件接口定义来自文件或预定义模板时，
  // 查看/编辑展示的即为模板规格的 E 文件（表名、字段列、取值与导出完全一致）
  const eFileEditorExportOptions = useMemo(
    () => buildEFileExportOptionsFromLibrary({
      libraryTemplates,
      labels: PARAM_LABELS,
      eDeviceDefinitionLabels,
      eDeviceDefinitionClassExportEnabled,
      eDeviceDefinitionFieldOrder,
      eDeviceDefinitionTableIds,
      eDeviceDefinitionTemplateFields,
      resolveDefinitionComponentLibrary: resolveTemplateComponentLibrary
    }),
    // 依赖数组有意不与 exhaustive-deps 的机械结论对齐，两处偏离都无害：
    // ① labels / resolveTemplateComponentLibrary 是模块级稳定引用（PARAM_LABELS 常量与
    //    customDeviceUtils 的纯函数），入列只会多一次比较，不会改变派生结果；
    // ② eDeviceInterfaceLoadedTemplateName 回调里并不读取，保留它仅为模板来源切换时
    //    兜底重算一次（多算不改变结果），删掉反而会少一次派生。
    [libraryTemplates, eDeviceDefinitionLabels, eDeviceDefinitionClassExportEnabled, eDeviceDefinitionFieldOrder, eDeviceDefinitionTableIds, eDeviceDefinitionTemplateFields, eDeviceInterfaceLoadedTemplateName]
  );
  // 段 -> 接口定义索引：E 文件编辑器算段标签用（与导出侧同一个索引构造 + 同一个 eOutputSectionName 判定）
  const eFileEditorDefinitionIndex = useMemo(
    () => eFileInterfaceDefinitionIndex(eFileEditorExportOptions),
    [eFileEditorExportOptions]
  );
  // E 文件编辑器表头 tooltip 的字段中文名：读取模板文件中的中文注释（cnName）。
  // 来源优先 eDeviceDefinitionTemplateFields（含 aclineend/dclineend 等独立运行时表），
  // 其次 interfaceDefinitions（设备库行字段的 cnName 已被模板注释覆盖）。
  const eFileEditorFieldCnNames = useMemo(() => {
    const cnBySection: Record<string, Record<string, string>> = {};
    const setField = (section: string, exportName: string, cnName: string) => {
      const key = String(section ?? "").trim();
      const col = String(exportName ?? "").trim();
      const label = String(cnName ?? "").trim();
      if (!key || !col || !label || label === col) {
        return;
      }
      (cnBySection[key] ??= {})[col] = label;
    };
    for (const [section, fields] of Object.entries(eFileEditorExportOptions.eDeviceDefinitionTemplateFields ?? {})) {
      for (const field of fields ?? []) {
        setField(section, String(field.exportName ?? "").trim(), String(field.cnName ?? "").trim());
      }
    }
    for (const definition of eFileEditorExportOptions.interfaceDefinitions ?? []) {
      const section = String(definition.componentLibrary ?? "").trim();
      if (!section) continue;
      for (const field of definition.fields ?? []) {
        setField(section, String(field.exportName ?? "").trim(), String(field.cnName ?? "").trim());
      }
    }
    return cnBySection;
  }, [eFileEditorExportOptions]);
  useEffect(() => {
    if (!eFileEditorDialogOpen) return;
    try {
      // 使用完整项目（含 powerBaseValue/subcontrolarea/substation/名称/单位等），保证头表取值与导出一致
      const project = (typeof __appScope.currentProject === "function"
        ? __appScope.currentProject()
        : { nodes: __appScope.nodes ?? [], edges: __appScope.edges ?? [] });
      const schemePath = typeof __appScope.schemePathForScheme === "function"
        ? __appScope.schemePathForScheme(__appScope.activeSchemeKey)
        : ["默认方案"];
      const records = buildEDeviceRecords(project, eFileEditorExportOptions);
      // 跨表引用定稿（bound_device_idx / container_id / container_idx）：与导出文件同值 ——
      // 预览此前停在构建期初值（成员关系表 device_id 整列 0、container_idx 停在局部 idx），与文件不一致
      finalizeEDevicePreviewRecords(project, eFileEditorExportOptions, records);
      // 头表（basevalue/basevoltage/subcontrolarea/substation 或 Model）为系统表，随项目设置生成，只读展示
      const headerRecords = buildEDeviceHeaderParameterRecords(project, records, eFileEditorExportOptions, schemePath);
      const headerSectionSet = new Set(headerRecords.map((record) => record.section));
      // 按导出顺序排列（头表在前，设备表按 E_SECTION_OUTPUT_ORDER），Tab 顺序与导出的 E 文件一致
      const orderedRecords = [...headerRecords, ...orderEDeviceRecordsForExport(records)];
      // 引用字段（st_id/bv_id 等指向其他表 id）同步为目标表计算 id，与导出文件一致，
      // 使 E 文件编辑器中这些字段悬浮出现「跳转」按钮（按大 id 还原行号跳转）
      applyEReferenceIdValues(project, orderedRecords, eFileEditorExportOptions);
      setEFileEditorRecords(orderedRecords.map((record) => {
        // 段标签（模板输出表名，如 ACGenerator → unit / 成员关系段模板态 → container_dev）与导出**同一单源**：
        // 直接调导出侧 eOutputSectionName，前端不复刻判据（复刻必漂移）
        const sectionLabel = eOutputSectionName(record.section, eFileEditorDefinitionIndex, eFileEditorExportOptions);
        const next: EDeviceExport & { sectionLabel?: string; readonly?: boolean } = { ...record };
        if (sectionLabel && sectionLabel !== record.section) {
          // section 保持类内部名（供跳转/保存反向映射），sectionLabel 为模板输出表名（供展示）
          next.sectionLabel = sectionLabel;
        }
        if (headerSectionSet.has(record.section)) {
          next.readonly = true;
        }
        return next;
      }));
    } catch (error) {
      console.error("[EFileEditor] Error generating records:", error);
      setEFileEditorRecords([]);
    }
  }, [eFileEditorDialogOpen, eFileEditorExportOptions, eFileEditorDefinitionIndex]);
  // ESC 键关闭 E 文件编辑器
  useEffect(() => {
    if (!eFileEditorDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEFileEditorDialogOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [eFileEditorDialogOpen]);
  // ESC 键关闭图片选择器弹窗（document 级别监听）
  useEffect(() => {
    if (!imageTarget) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setImageAssetContextMenu(null);
        setImagePickerSourceFilter("");
        setImagePickerCategoryFilter("");
        setImagePickerSearchQuery("");
        setImageTarget(null);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [imageTarget]);
  // ESC 键关闭弹窗（document 级别监听）
  useEffect(() => {
    if (!libraryPackageDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeLibraryPackageDialog();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [libraryPackageDialogOpen]);
  useEffect(() => {
    if (!voltageBaseClearDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setVoltageBaseClearDialogOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [voltageBaseClearDialogOpen]);
  useEffect(() => {
    if (!voltageBaseSetDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setVoltageBaseSetDialogOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [voltageBaseSetDialogOpen]);
  useEffect(() => {
    if (!connectionRedrawDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConnectionRedrawDialogOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [connectionRedrawDialogOpen]);
  useEffect(() => {
    if (!filterSelectionDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFilterSelectionDialogOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [filterSelectionDialogOpen]);
  useEffect(() => {
    if (!customDeviceDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") requestCloseCustomDeviceDialog();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [customDeviceDialogOpen]);
  useEffect(() => {
    if (!customDeviceDialogOpen) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      // 切空间的卸载路径：switchToSpace 已置跳过标志。此刻拦下 reload 会把页面留在旧空间，
      // 而 Cookie 已写成新空间、浏览器缓存也已清空 —— 之后的落盘会把旧空间数据写进新空间。
      if (isSkipBeforeUnload()) return;
      if (!customDeviceDraftHasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [customDeviceDialogOpen, customDeviceDraft, customDeviceTerminalAnchors]);
  useEffect(() => {
    if (!eDeviceDefinitionInterfaceDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") requestCloseEDeviceInterfaceDefinition();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [eDeviceDefinitionInterfaceDialogOpen]);
  useEffect(() => {
    if (!deviceDefinitionDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDeviceDefinitionDialog();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [deviceDefinitionDialogOpen]);
  useEffect(() => {
    if (!layerAssignmentDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLayerAssignmentDialogOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [layerAssignmentDialogOpen]);
  useEffect(() => {
    if (!measurementConfigDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMeasurementConfigDialog();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [measurementConfigDialogOpen]);
  useEffect(() => {
    if (!colorPaletteDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setColorPaletteDialogOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [colorPaletteDialogOpen]);
  useEffect(() => {
    if (!unsavedChangesDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setUnsavedChangesDialogOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [unsavedChangesDialogOpen]);
  useEffect(() => {
    if (!pendingRecordPasteConflict) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") resolveRecordPasteConflict("cancel");
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [pendingRecordPasteConflict]);
  const sourceFilteredImageAssetList = imagePickerUsesIconSources
    ? imagePickerActiveSourceFilter === "catalog"
      ? []
      : (imageAssetList ?? []).filter((asset: ImageAsset) => imagePickerActiveSourceFilter === "builtin" ? imagePickerAssetIsBuiltinIcon(asset) : !imagePickerAssetIsBuiltinIcon(asset))
    : imagePickerUsesSeparateLibraryTabs
      ? imagePickerAssetsForLibraryTab(imageAssetList ?? [], imagePickerActiveLibraryTab)
      : (imageAssetList ?? []);
  const imagePickerAssetNoun = imagePickerUsesSeparateLibraryTabs && imagePickerActiveLibraryTab === "image" ? "图片" : "图标";
  const imagePickerFolderNameById = new Map((imageFolders ?? []).map((folder: ImageFolder) => [folder.id, folder.name]));
  const imagePickerAssetCategory = (asset: any) => {
    const assetName = String(asset?.name ?? "").trim();
    const separatedParts = assetName.split(/\s+\/\s+/u).map((part) => part.trim()).filter(Boolean);
    if (separatedParts.length > 1) {
      return separatedParts.slice(0, -1).join(" / ");
    }
    const folderName = imagePickerFolderNameById.get(asset?.folderId);
    if (folderName && asset?.folderId !== "root") {
      return folderName;
    }
    return String(asset?.mimeType ?? "").includes("svg") || String(asset?.filename ?? "").toLowerCase().endsWith(".svg")
      ? "SVG图标"
      : "图片素材";
  };
  const imagePickerCategoryOptions = Array.from(new Set<string>(sourceFilteredImageAssetList.map((asset: ImageAsset) => imagePickerAssetCategory(asset)))).sort((left, right) =>
    left.localeCompare(right, "zh-Hans-CN")
  );
  const imagePickerActiveCategoryFilter = imagePickerCategoryOptions.includes(imagePickerCategoryFilter) ? imagePickerCategoryFilter : "";
  const normalizedImagePickerSearchQuery = String(imagePickerSearchQuery ?? "").trim().toLowerCase();
  const filteredImageAssetList = sourceFilteredImageAssetList.filter((asset: ImageAsset) => {
    const category = imagePickerAssetCategory(asset);
    if (imagePickerActiveCategoryFilter && category !== imagePickerActiveCategoryFilter) {
      return false;
    }
    if (!normalizedImagePickerSearchQuery) {
      return true;
    }
    const folderName = imagePickerFolderNameById.get(asset?.folderId) ?? "";
    const haystack = [
      asset?.name,
      asset?.filename,
      asset?.id,
      asset?.folderId,
      asset?.mimeType,
      category,
      folderName
    ]
      .map((value) => String(value ?? "").toLowerCase())
      .join(" ");
    return haystack.includes(normalizedImagePickerSearchQuery);
  });
  const imagePickerDialogClassName = [
    "image-picker-dialog",
    imagePickerUsesIconSources ? "icon-library" : "",
    imagePickerUsesSeparateLibraryTabs ? "image-library-tabs" : "",
    imagePickerRendersCatalogSource ? "icon-library catalog-icon-library" : "",
    imagePickerUsesIconSources && imagePickerActiveSourceFilter === "external" ? "external-icon-library" : "",
    imagePickerSourceLocked ? "source-locked-icon-library" : ""
  ].filter(Boolean).join(" ");
  const iconLibraryCatalog = iconLibraryPicker?.catalog ?? null;
  const iconLibraryLibraries = iconLibraryCatalog?.libraries ?? [];
  const iconLibrarySelectedLibraryId = iconLibraryPicker?.selectedLibraryId ?? "";
  const iconLibraryCategoryOptions = iconLibraryCategoriesForSelection(iconLibraryCatalog, iconLibrarySelectedLibraryId);
  const iconLibraryVisibleResult = visibleIconLibraryIcons(
    iconLibraryPicker?.entries ?? [],
    {
      libraryId: iconLibrarySelectedLibraryId,
      categoryKey: iconLibraryPicker?.selectedCategoryKey ?? "",
      query: iconLibraryPicker?.searchQuery ?? ""
    },
    iconLibraryPicker?.visibleCount ?? ICON_LIBRARY_PAGE_SIZE
  );
  const iconLibraryRequestedTotal =
    iconLibrarySelectedLibraryId
      ? iconLibraryLibraries.find((library: { id: string; totalIcons?: number }) => library.id === iconLibrarySelectedLibraryId)?.totalIcons
      : iconLibraryCatalog?.totalIcons;
  const iconLibraryLoadedText = `${iconLibraryVisibleResult.total} / ${iconLibraryPicker?.entries?.length ?? 0}${typeof iconLibraryRequestedTotal === "number" ? ` / ${iconLibraryRequestedTotal}` : ""}`;
  const inspectorTopologyEntry = inspectorSelectedNode
    ? resolveInspectorTopologyEntry(topology, __appScope.inspectorTopology, inspectorSelectedNode.id)
    : undefined;
  const inspectorGraphId = inspectorSelectedNode
    ? resolveInspectorGraphId(nodes, inspectorSelectedNode)
    : "";
  Object.assign(__appScope, {
    ALLOW_RESIZE_TRANSFORM_PARAM,
    CURRENT_UNIT_OPTIONS,
    DEFAULT_CANVAS_BACKGROUND,
    DEFAULT_DEVICE_LABEL_FONT_SIZE,
    DEFAULT_MODEL_LAYER_ID,
    DEFAULT_POWER_BASE_VALUE,
    IMAGE_FIT_MODE_OPTIONS,
    MAX_CANVAS_HEIGHT,
    MAX_CANVAS_WIDTH,
    MIN_CANVAS_HEIGHT,
    MIN_CANVAS_WIDTH,
    PARAM_LABELS,
    POWER_UNIT_OPTIONS,
    READONLY_E_PARAM_KEYS,
    STATIC_ROUTE_AVOIDANCE_PARAM,
    VOLTAGE_UNIT_OPTIONS,
    activeSelectedNodeIds,
    allowAutoExpandCanvas,
    backgroundLayerIds,
    backgroundLayerOptions,
    backgroundProjectId,
    backgroundProjectOptions,
    backgroundProjectRecord,
    batchEditors,
    canvasBackgroundColor,
    canvasBackgroundImage,
    canvasSizeDraft,
    clearSelectedImageForNode,
    colorPalette,
    commitCanvasSizeDraft,
    currentModelRecord,
    currentUnit,
    customComponentLibraries,
    defaultBackgroundLayerIdsForProject,
    deviceDefinitionOverrides,
    enumSelectOptionsWithCurrentValue,
    feeder,
    formatDeviceModelParamDisplayValue,
    formatInspectorScaleValue,
    getEParamValue,
    getEParameterKeys,
    getNodeScaleX,
    getNodeScaleY,
    handleSidePanelPointerLeave,
    hasBatchCommonPropertyRows,
    inspectorGraphId,
    inspectorSelectedEdge,
    inspectorSelectedNode,
    inspectorTab,
    inspectorTabShowsDevicePanel,
    inspectorTopologyEntry,
    invalidEnumOptionLabel,
    isBusNode,
    isStaticBoxLikeNode,
    layers,
    libraryTemplates,
    modelAssociationDevicesModelTypeFailureMessage,
    modelType,
    nodeById,
    nodeKindAllowsResizeTransform,
    nodeLabelDisplayMode,
    nodeLabelOffset,
    nodeLabelTextAnchor,
    nodes,
    normalizeImageFitMode,
    normalizeNodeLabelRotation,
    normalizeScale,
    normalizeStaticBoxDimension,
    paramOptionsForSection,
    parseCustomDefinitions,
    powerBaseValue,
    powerUnit,
    projectById,
    projectName,
    pushUndoSnapshot,
    renderElementTreePanel,
    renderSelectedNodeMeasurementTable,
    renderSidePanelModeControls,
    resolveContainerParameterViewComponentLibrary,
    resolveDeviceModelPanelDefinitionGroups,
    resolveDeviceModelPanelDevType,
    resolveDeviceModelPanelParameterKeys,
    rightPanelRef,
    rightPanelVisible,
    selectedContainerParameterView,
    selectedContainerParameterViews,
    selectedDeviceInfoView,
    selectedSchemeRecord,
    setAllowAutoExpandCanvas,
    setBackgroundLayerIds,
    setBackgroundProjectId,
    setCanvasBackgroundColor,
    setCanvasBackgroundImage,
    setCanvasBackgroundImageAssetId,
    setContainerParamViewId,
    setCurrentUnit,
    setFeeder,
    setImageTarget,
    setInspectorTab,
    setModelType,
    setPowerBaseValue,
    setPowerUnit,
    setSelectedDeviceInfoView,
    setSubcontrolarea,
    setSubstation,
    setTaiqu,
    setVoltageUnit,
    singleSelectedDeviceForInspector,
    startSidePanelResize,
    staticNodeParticipatesInRoutingAvoidance,
    stopSidePanelEventPropagation,
    subcontrolarea,
    substation,
    taiqu,
    terminalColor,
    terminalVbaseFallback,
    terminalVoltageBaseNumber,
    toggleBackgroundLayer,
    updateAutoPanelVisibility,
    updateParam,
    updateSelectedNode,
    updateTerminalVbase,
    voltageUnit
  });
  const contextMenuLayerActive = Boolean(contextMenu || projectMenu || templateMenu);
  const projectDialogLayerActive = Boolean(
    libraryPackageDialogOpen ||
    globalLinePlacementDialog ||
    globalLineTransitionDialog ||
    __appScope.userCustomizationManagerOpen ||
    measurementConfigDialogOpen ||
    __appScope.measurementEditorDialog ||
    pendingRecordPasteConflict ||
    pendingModelImportConflict ||
    pendingSchemeImportConflict ||
    pendingUnsavedAction ||
    unsavedChangesDialogOpen
  );
  const canvasDialogLayerActive = Boolean(
    __appScope.autoAlignProgress ||
    voltageBaseSetDialogOpen ||
    voltageBaseClearDialogOpen ||
    connectionRedrawDialogOpen ||
    groupDeviceDefinitionDialog ||
    templateDialog ||
    layerAssignmentDialogOpen ||
    filterSelectionDialogOpen ||
    reactFlowPreviewOpen ||
    colorPaletteDialogOpen ||
    voltageLevelDialogOpen ||
    addToContainerDialog
  );
  const deviceDialogLayerActive = Boolean(
    deviceDefinitionDialogOpen ||
    createModelDialog ||
    customLibraryCreateDialog ||
    customDeviceDialogOpen ||
    customDeviceUnsavedPrompt ||
    eDeviceDefinitionInterfaceDialogOpen ||
    eFileEditorDialogOpen ||
    eDeviceInterfaceExitPromptOpen ||
    eDeviceInterfaceClassSwitchTarget ||
    showImportResultDialog ||
    symbolExportDialogOpen
  );
  const resourceDialogLayerActive = Boolean(
    __appScope.nodeDoubleClickDialog ||
    imageTarget ||
    __appScope.globalLineListOpen ||
    __appScope.allNetworkTopologyDialogOpen
  );
  const overlayLayerActive = contextMenuLayerActive || projectDialogLayerActive ||
    canvasDialogLayerActive || deviceDialogLayerActive || resourceDialogLayerActive;
  const overlayLayerRevisionRef = useRef(0);
  if (overlayLayerActive) {
    overlayLayerRevisionRef.current += 1;
  }
  const overlayInputsFor = (active: boolean) => [
    active,
    active ? overlayLayerRevisionRef.current : 0
  ] as const;
  const resourceDialogLayerInputs = overlayInputsFor(resourceDialogLayerActive);
  Object.assign(__appScope, {
    AlignCenterHorizontal, AllNetworkTopologyDialog: LazyAllNetworkTopologyDialog, ArrowDown, ArrowUp, BoxSelect, BufferedTextInput, CONNECTION_REDRAW_SCOPE_LABELS, CONTAINER_TERMINAL_ASSOCIATION_OPTIONS,
    ChevronDown, ChevronRight, ChevronsDown, ChevronsUp, CircleDot, Copy, CustomComponentManagerTree, DEFAULT_COLOR_PALETTE,
    DeferredColorInput, Download, EFileEditor: LazyEFileEditor, ENABLE_REACT_FLOW_PREVIEW, ENERGY_COLOR_ROWS, Eye, FileInput, FolderOpen,
    Fragment, Grid2X2, Group, ICON_LIBRARY_PAGE_SIZE, Layers, Layers2, MAX_CUSTOM_DEVICE_TERMINALS, PARAM_VALUE_TYPE_OPTIONS,
    Pencil, Plus, ReactFlowPreview, RotateCcw, Route, Save, ScanSearch, Scissors,
    Search, Suspense, TERMINAL_TYPE_LIBRARY_LABELS, TERMINAL_TYPE_OPTIONS, Trash2, Type, Undo2, Ungroup,
    UserCustomizationManagerDialog: LazyUserCustomizationManagerDialog, VOLTAGE_BASE_CLEAR_SCOPES, VOLTAGE_BASE_CLEAR_SCOPE_LABELS, VOLTAGE_BASE_SET_SCOPES, VOLTAGE_BASE_SET_SCOPE_LABELS, VoltageLevelDialog: LazyVoltageLevelDialog, WindowCloseButton, X,
    Zap, ZapOff, activeImageFolderId, activeLayerNodes, activeSelectedNodeIds, activeVoltageBaseTerminalKey, activeVoltageBaseTerminalRow, addCustomDeviceStateDraftRow,
    addCustomParameterRow, addDefaultMeasurementsToNode, addDefinitionDraftRow, addManualBendFromContextMenu, addRoutableLineBendFromContextMenu, adjustSelectedDisplayLayer, applyExistingImage, applyIconLibraryCatalogIcon,
    applyLayerAssignmentDialog, autoAlignCanvasGraphics, autoSpreadCanvasGraphics, canAddTemplateFromSelection, canGroupSelectedGraphics, canUngroupSelectedGraphics, cancelGlobalLinePlacement, cancelGlobalLineTransition,
    addToContainerDialog, cancelTemplateDialog, canvasClipboard, categoryLibraryComponentLibraryKey, clearSelectedImage, closeDeviceDefinitionDialog, closeLibraryPackageDialog, collapsedCustomComponentTreeLibraries, collapsedCustomComponentTreeTypes,
    collapsedDefinitionComponentLibraries, collapsedEDeviceInterfaceTreeNodes, colorPaletteDialogOpen, colorPaletteDraft, colorPaletteTab, componentLibraryDisplayParts, componentLibraryOptionsByCategoryLibrary, confirmAddGraphTemplate,
    confirmConnectionRedrawDialog, confirmCreateDeviceFromGroup, confirmCustomLibraryCreateDialog, confirmFilterSelectionDialog, confirmGlobalLinePlacement, confirmGlobalLineTransition, confirmLibraryPackageDialog, confirmReplaceDeviceIconFromGroup,
    confirmVoltageBaseClearDialog, confirmVoltageBaseSetDialog, connectionRedrawDialogOpen, connectionRedrawScope, connectionRedrawTargetsForScope, contextMeasurementGroup, contextMeasurementNode, contextMenu,
    contextMenuClassName, contextMenuForEdge, contextMenuForNode, contextMenuForRoutableLine, contextMenuForSelection, contextMenuFromElementTree, contextMenuRef, contextMenuStyle,
    contextMenuTarget, contextSelectionCount, copiedCustomComponentTemplate, copyCustomComponentTemplate, copyProjectRecord, copySchemeRecord, copySelectedCustomParameterRows, copySelectedDefinitionParameterRows,
    copySelection, createBlankProject, createCustomCategoryLibrary, createCustomComponentLibrary, createGraphTemplateType, createImageFolder, createModelDialog,
    createSchemeRecord, currentModelVoltageColorKeys, customComponentLibraries, customComponentTreeSearchQuery, customComponentTreeSelection, customDeviceClassDisplay, customDeviceDefinitionIconOnly, customDeviceDefinitionMode,
    customDeviceDialogOpen, customDeviceDialogRef, customDeviceDraft, customDeviceHasUnsavedChanges, customDeviceIconDirty, customDeviceMeasurementTarget, customDeviceMeasurementsDirty, customDeviceParametersDirty,
    customDevicePreviewSourceTemplate, customDeviceSaveMessage, customDeviceSaveToast, customDeviceStatePageId, customDeviceTerminalAnchors, customDeviceUnsavedPrompt, customGraphTemplates, customLibraryCreateDialog,
    customLibraryCreateDialogBaseComponentLibraryOptions, customLibraryCreateDialogCategoryLibraryName, customLibraryCreateDialogClassOptions, customLibraryCreateDialogSelectedClassName, cutSelection, defaultComponentLibraryForCategoryLibrary, defaultContainerAssociationForTerminalType, definitionDraftError,
    definitionDraftRows, definitionDraftRowsForDisplay, definitionDraftSection, deleteAllDefinitionParameterRows, deleteCustomDeviceStateDraftRow, deleteGraphTemplate, deleteGraphTemplateType, deleteImageAssetFromContextMenu,
    deleteImageFolder, deleteProjectRecord, deleteSchemeRecord, deleteSelectedCustomDeviceTreeItem, deleteSelectedCustomParameterRows, deleteSelectedDefinitionParameterRows, deleteSelection, deleteVoltageColorRow,
    deviceDefinitionDialogOpen, deviceDefinitionDialogRef, deviceDefinitionKeyForTemplate, deviceDefinitionSearchNeedle, deviceDefinitionSearchQuery, deviceDefinitionView, deviceLibraryDialogLayouts, deviceLibraryDialogStyle,
    discardEDeviceInterfaceClassAndSwitch, discardEDeviceInterfaceDefinitionChanges, displayedCustomComponentTreeLibraries, displayedDeviceDefinitionLibraries, displayedMergedCustomDefaultParams, displayedVisibleCustomParams, eDeviceDefinitionClassExportEnabled, eDeviceDefinitionInterfaceDialogOpen,
    eDeviceDefinitionLabels, eDeviceDefinitionTableIds, eDeviceDefinitionTemplateFields, eDeviceInterfaceClassSwitchTarget, eDeviceInterfaceClassSwitchTargetRow, eDeviceInterfaceDefinitionRows, eDeviceInterfaceDefinitionTree, eDeviceInterfaceExitPromptOpen,
    eDeviceInterfaceGroupInfo, eDeviceInterfaceHasUnsavedChanges, eDeviceInterfaceLoadedTemplateName, eDeviceInterfaceReadonlyMode, eDeviceInterfaceSaveAndSwitchRef, eDeviceInterfaceSaveMessage, eDeviceInterfaceSelectedGroupKey, eDeviceTemplateDropdownOpen,
    eFileEditorDialogOpen, eFileEditorExportOptions, eFileEditorFieldCnNames, eFileEditorRecords, editingCustomDeviceKind, expandedDefinitionGroups, expandedImportResultSections, exportCustomComponentTemplateSvg,
    exportProjectRecordFile, exportSchemeRecord, filterSelectionDialogOpen, filterSelectionTreeLabel, filterSelectionTypeKeys, filterSelectionTypeOptions, filterSelectionTypePartial, filterSelectionTypeSelected,
    filteredCustomComponentTreeByComponentLibrary, filteredDeviceDefinitionByComponentLibrary, filteredImageAssetList, findSavedSchemeById, formatCustomDeviceTerminalAnchorValue, getContainerTerminalAssociationSourceIndex, globalLinePlacementCandidates, globalLinePlacementConflictMessageForId,
    globalLinePlacementDialog, globalLineRepairCandidate, globalLineTransitionDialog, graphTemplateTypes, groupDeviceDefinitionDialog, groupDeviceReplacementTemplates, groupSelectedGraphics, handleTreeCollapseChange,
    iconLibraryCatalog, iconLibraryCategoryOptions, iconLibraryLibraries, iconLibraryLoadedText, iconLibraryPicker, iconLibrarySelectedLibraryId, iconLibraryVisibleResult, imageAssetContextMenu,
    imageAssetList, imageAssets, imageFolders, imageInputRef, imagePickerActiveCategoryFilter, imagePickerActiveLibraryTab, imagePickerActiveSourceFilter, imagePickerAssetIsBuiltinIcon,
    imagePickerAssetNoun, imagePickerCanClear, imagePickerCategoryOptions, imagePickerDialogClassName, imagePickerHint, imagePickerRendersCatalogSource, imagePickerSearchQuery, imagePickerShowsLibraryActions,
    imagePickerSourceLocked, imagePickerTitle, imagePickerUsesIconSources, imagePickerUsesSeparateLibraryTabs, imageTarget, importResultActiveTab, isContainerTerminalAssociationDependent,
    isEditMode, keepTemplateContextMenuFlyoutOpen, layerAssignmentDialogOpen, layerAssignmentTargetId, layerAssignmentUnchanged, layers, libraryPackageDialogMode, libraryPackageDialogOpen,
    libraryPackageDialogScope, libraryPackageDialogScopeOptions, libraryTemplates, loadDefinitionTemplateDraft, loadPredefinedEDeviceTemplate, moveSelectedCustomParameterRows, moveSelectedDefinitionParameterRows, moveSelectedEDeviceInterfaceField,
    nodes, normalizeCategoryLibraryName, normalizeComponentLibraryName, normalizeContainerTerminalAssociations, normalizeDefinitionRowEnumFields, openAddTemplateDialog, openConnectionRedrawDialog, openCustomComponentSvgImport,
    openFilterSelectionDialog, openGroupDeviceDefinitionDialog, openLayerAssignmentDialog, openMeasurementEditorForNode, openModelImportFilePicker, openSchemeImportFilePicker, openVoltageBaseClearDialog, openVoltageBaseSetDialog,
    parameterValueTypeLabelForDefinitionRow, pasteCustomComponentTemplate, pasteProjectClipboardRecord, pasteSchemeClipboardRecord, pasteSelection, pendingModelImportConflict, pendingRecordPasteConflict, pendingSchemeImportConflict,
    pendingUnsavedAction, projectById, projectMenu, projectName, reactFlowPreviewOpen, recordClipboard, removeMeasurementsFromNode, renameImageFolder,
    renameProjectRecord, renameSchemeRecord, renderDeviceDefinitionMeasurementPanel, renderDeviceDefinitionVisualPanel, renderEnumValuesEditor, renderGraphTemplatePreview, renderMeasurementConfigDialog, renderMeasurementEditorDialog,
    renderNodeDoubleClickDialog, renderStateVisualPager, renderTypicalValueEditor, requestCloseCustomDeviceDialog, requestCloseEDeviceInterfaceDefinition, requestCustomDeviceDialogView, requestExportEDeviceInterfaceDefinitionFile, requestSaveEDeviceInterfaceDefinition,
    requestSelectCustomCategoryLibrary, requestSelectCustomComponentLibrary, requestSelectCustomComponentTemplate, requestSelectEDeviceInterfaceComponentLibrary, resetDeviceDefinitionDraft, resetEnergyColors, resetVoltageColors, resolveComponentLibraryClassMetadata,
    resolveCustomDeviceUnsavedPrompt, resolveDuplicateModelImport, resolveDuplicateSchemeImport, resolveRecordPasteConflict, resolveTemplateComponentLibrary, resolveUnsavedChangeAction, restoreEDeviceInterfaceOriginalDefinition, revertCustomDeviceDraftAll,
    revertCustomDeviceDraftCurrentTab, runAfterEDeviceInterfaceInputCommit, runContextMenuAction, saveColorPalette, saveCurrentProject, saveCustomDeviceDefinitionDialog, saveDeviceDefinitionDraft, saveRequired,
    savedUndoStackLengthRef, scheduleGraphTemplateFlyoutClose, schemes, selectCustomParameterRow, selectDefinitionParameterRow, selectableCategoryLibraries, selectedCustomEditableParameterCount, selectedCustomParameterRowIdSet,
    selectedCustomParameterRowIds, selectedDefinitionBaseTemplate, selectedDefinitionDerivedBaseTemplate, selectedDefinitionDerivedInfo, selectedDefinitionEditableParameterCount, selectedDefinitionParameterRowIdSet, selectedDefinitionParameterRowIds, selectedDefinitionTemplate,
    selectedDefinitionTerminalAssociations, selectedEDeviceInterfaceFields, selectedEDeviceInterfaceRow, selectedEdge, setActiveImageFolderId, setActiveVoltageBaseTerminalKey, setCollapsedDefinitionComponentLibraries, setColorPaletteDialogOpen,
    setColorPaletteTab, setConnectionRedrawDialogOpen, setConnectionRedrawScope, setCreateModelDialog, setCustomComponentTreeSearchQuery, setCustomComponentTreeSelection, setCustomDeviceDraft, setCustomDeviceStatePageId,
    setCustomLibraryCreateDialog, setDeviceDefinitionSearchQuery, setDeviceDefinitionView, setEDeviceDefinitionClassExportEnabled, setEDeviceDefinitionInterfaceDialogOpen, setEDeviceDefinitionLabels, setEDeviceInterfaceClassSwitchTarget, setEDeviceInterfaceExitPromptOpen,
    setEDeviceInterfaceLoadedTemplateName, setEDeviceInterfaceReadonlyMode, setEDeviceInterfaceSelectedGroupKey, setEDeviceTemplateDropdownOpen, setEFileEditorDialogOpen, setExpandedDefinitionGroups, setFilterSelectionDialogOpen, setFilterSelectionTypeKeys,
    setGlobalLinePlacementDialog, setGroupDeviceDefinitionDialog, setHasUnsavedChanges, setIconLibraryPicker, setImageAssetContextMenu, setImagePickerCategoryFilter, setImagePickerSearchQuery, setImagePickerSourceFilter,
    setImageTarget, setImportResultActiveTab, setLayerAssignmentDialogOpen, setLayerAssignmentTargetId, setLibraryPackageDialogMode, setLibraryPackageDialogScope, setReactFlowPreviewOpen, setSelectedNodeLabelDisplayMode,
    setShowImportResultDialog, setTemplateDraftName, setTemplateDraftType, setTemplateImportResult, setUnsavedChangesDialogOpen, setVoltageBaseClearDialogOpen, setVoltageBaseClearScope, setVoltageBaseSetDialogOpen,
    setVoltageBaseSetScope, setVoltageBaseSetValue, setVoltageBaseTerminalValue, setVoltageColorVisibility, setVoltageLevelDialogOpen, setVoltageLevelSettings, setVoltageTab, showComponentLibraryTerminalTypes,
    showCustomDeviceInheritanceNote, showImportResultDialog, sourceFilteredImageAssetList, startContextMarqueeSelection, startCustomComponentCreate, startDeviceLibraryDialogDrag, startDeviceLibraryDialogResize, stopDeviceLibraryDialogEvent,
    templateDialog, templateDraftName, templateDraftType, templateImportResult, templateMenu, templateResizeTransformValue, tidyRoutableLineRoute, tidySelectedEdgeRoute,
    toggleColorDisplayMode, toggleDefinitionComponentLibrary, toggleDefinitionGroup, toggleEDeviceInterfaceTreeNode, toggleFilterSelectionItem, toggleFilterSelectionType, toggleImportResultSection, undoLastOperation,
    undoStack, ungroupSelectedGraphics, unsavedChangesDialogOpen, updateCustomDefaultParamRow, updateCustomDeviceStateDraftRow, updateCustomDeviceTerminalAnchor, updateDefinitionComponentLibraryCommonParamExport, updateDefinitionDraftRow,
    updateEnergyColor, updateVoltageColorRow, visibleCustomDeviceDialogView, visibleEdges, visibleNodes, visibleVoltageColorRows, voltageBaseClearDialogOpen, voltageBaseClearResultForScope,
    voltageBaseClearScope, voltageBaseSetDialogOpen, voltageBaseSetHasUniformTargets, voltageBaseSetMode, voltageBaseSetModeLabel, voltageBaseSetOptions, voltageBaseSetReady, voltageBaseSetResultForScope,
    voltageBaseSetScope, voltageBaseSetScopeDeviceCount, voltageBaseSetTerminalRows, voltageBaseSetValue, voltageBaseTerminalRowKey, voltageColorVisibility, voltageLevelDialogOpen, voltageLevelSettings,
    voltageTab
  });

  // 滚轮缩放高频变化时命令式直写状态栏缩放比文本，避免状态栏随滚轮逐帧走 React 重渲染
  useEffect(() => {
    const zoomBtn = __appScope.zoomPercentButtonRef?.current as HTMLButtonElement | null | undefined;
    if (!zoomBtn) return;
    const text = `缩放 ${currentZoomPercent}%`;
    if (zoomBtn.textContent !== text) {
      zoomBtn.textContent = text;
    }
  }, [currentZoomPercent]);

  const rightPanelInputs = [
    rightPanelVisible,
    rightPanelMode,
    inspectorSelectedNode,
    inspectorSelectedEdge,
    __appScope.hasActiveModel,
    currentModelRecord,
    inspectorTab,
    selectedSchemeRecord,
    canvasSizeDraft,
    allowAutoExpandCanvas,
    canvasBackgroundColor,
    canvasBackgroundImage,
    __appScope.canvasThemeColors,
    __appScope.canvasBackgroundImageFit,
    backgroundProjectId,
    backgroundProjectRecord,
    backgroundProjectOptions,
    backgroundLayerIds,
    backgroundLayerOptions,
    powerUnit,
    voltageUnit,
    currentUnit,
    powerBaseValue,
    subcontrolarea,
    modelType,
    substation,
    feeder,
    taiqu,
    projectName,
    nodes,
    __appScope.elementTree,
    __appScope.filteredElementTree,
    __appScope.collapsedElementTreeGroups,
    __appScope.collapsedElementTreeDeviceGroups,
    __appScope.elementTreeItemLimits,
    selectedNodeIdSet,
    activeSelectedEdgeSet,
    selectedDeviceInfoView,
    selectedContainerParameterViews,
    selectedContainerParameterView,
    libraryTemplates,
    customComponentLibraries,
    deviceDefinitionOverrides,
    topology,
    inspectorTopologyEntry,
    inspectorGraphId,
    nodeById,
    singleSelectedDeviceForInspector,
    colorPalette,
    __appScope.selectedMeasurementGroups,
    __appScope.tourBlockedSidePanelMode
  ];

  return (<>
    <style data-ui-customization>{interfaceCustomizationCss(__appScope.interfaceCustomization)}</style>
    {globalMessage && <div className={`global-message global-message-${globalMessage.type}`} onClick={() => setGlobalMessage(null)} role="alert" title="点击关闭" style={{ cursor: "pointer" }}><span className="global-message-icon">{globalMessage.type === "success" ? "✓" : globalMessage.type === "error" ? "✕" : "ℹ"}</span>{globalMessage.text}<span style={{ marginLeft: 10, fontWeight: 700, opacity: 0.7 }} aria-hidden="true">×</span></div>}
    {exportCompletionDialog && (<div className="image-picker-backdrop export-completion-backdrop" onPointerDown={() => setExportCompletionDialog(null)}>
      <section
        className="unsaved-change-dialog export-completion-dialog window-close-host"
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setExportCompletionDialog(null);
          }
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-completion-title"
      >
        <WindowCloseButton label="关闭导出结果" onClick={() => setExportCompletionDialog(null)} />
        <div className="image-picker-title">
          <div>
            <h2 id="export-completion-title">{exportCompletionDialog.title}</h2>
            <p className="export-completion-message">{exportCompletionDialog.message}</p>
          </div>
        </div>
        {Array.isArray(exportCompletionDialog.details) && exportCompletionDialog.details.length > 0 && (
          <div className="export-completion-details">
            {exportCompletionDialog.details.map((detail: string, index: number) => <p key={`${index}-${detail}`}>{detail}</p>)}
          </div>
        )}
        <div className="image-picker-actions export-completion-actions">
          {exportCompletionDialog.file && (
            <ExportCompletionViewButton file={exportCompletionDialog.file} />
          )}
          <button type="button" autoFocus onClick={() => setExportCompletionDialog(null)}>
            确定
          </button>
        </div>
      </section>
    </div>)}
    <ExportProgressBanner />
    <div className={`app-shell left-panel-${leftPanelMode} right-panel-${rightPanelMode} ${sidePanelResize ? "side-panel-resizing" : ""} ${statusbarResize ? "statusbar-resizing" : ""} ${topologyWarningPanelResize ? "topology-warning-panel-resizing" : ""} ${nodeDoubleClickDialogDrag || nodeDoubleClickDialogResize ? "node-double-click-dialog-moving" : ""} ${deviceLibraryDialogDrag || deviceLibraryDialogResize ? "device-library-dialog-moving" : ""} ${canvasResizeDrag ? "canvas-resizing" : ""}`} style={appShellStyle}>
      {isInterfaceCustomizationVisible(__appScope.interfaceCustomization, "module.leftPanel") && renderSidePanelEdgeTrigger("left")}
      {isInterfaceCustomizationVisible(__appScope.interfaceCustomization, "module.rightPanel") && renderSidePanelEdgeTrigger("right")}
      {isInterfaceCustomizationVisible(__appScope.interfaceCustomization, "module.leftPanel") && <AppLeftPanel
        scope={__appScope}
        inputs={[
          leftPanelVisible,
          leftPanelMode,
          effectiveLeftPanelTab,
          leftPanelTab,
          leftPanelContent,
          isEditMode,
          activeSchemeKey,
          __appScope.schemes,
          activeProjectKey,
          __appScope.loadingModel,
          // 引导锁定会切换模式按钮的禁用态；MemorizedViewSection 只在 inputs 变化时重渲染，
          // 漏了它会导致引导期间按钮「看着可点、点了没反应」。
          // 必须走 __appScope 前缀：该名字未在本函数顶层解构，裸标识符会抛 ReferenceError。
          __appScope.tourBlockedSidePanelMode,
          __appScope.interfaceCustomization
        ]}
      />}

      <main className="workspace" onPointerEnter={hideAutoPanelsFromWorkspace}>
        <AppTopbar
          scope={__appScope}
          inputs={[
            activeModelPathName,
            leftPanelMode,
            leftPanelVisible,
            // 保存动作闭包依赖当前模型身份；即使模型显示路径未变，也必须重建顶栏。
            activeProjectKey,
            __appScope.hasActiveModel,
            activeSchemeKey,
            activeLayer,
            layers,
            isEditMode,
            smartAlignmentEnabled,
            topologyErrors,
            topologyWarningPanelClosed,
            __appScope.globalLineListOpen,
            __appScope.allNetworkTopologyDialogOpen,
            eDeviceDefinitionInterfaceDialogOpen,
            colorDisplayMode,
            deviceLabelsVisible,
            deviceMeasurementsVisible,
            saveRequired,
            undoStack.length,
            (__appScope.redoStack?.length ?? 0),
            canGroupSelectedGraphics,
            canUngroupSelectedGraphics,
            canAdjustSelectedDisplayLayer,
            selectedLayoutUnitCount,
            __appScope.activeSelectedNodeIds,
            __appScope.activeSelectedEdgeIds,
            __appScope.canvasClipboard,
            __appScope.canAddTemplateFromSelection,
            __appScope.canAutoShrinkContainer,
            __appScope.selectedAssociationJumpNode,
            __appScope.selectedViewportActionDisabled,
            __appScope.minimapVisible,
            // 空间选择器属「当前上下文」控件：不加进 inputs，空间列表加载完成后
            // MemoizedViewSection 会跳过重渲染，选择器永远停在空列表。
            // RT-WS 指示灯已改为独立订阅 runtimeWsIndicatorStore，不再依赖顶栏整体重渲染。
            __appScope.currentSpaceId,
            __appScope.spaces,
            // 电流流水线开关 + 外观设置：弹窗确定后对象引用变化必须让顶栏重渲染
            __appScope.electricFlowVisible,
            __appScope.electricFlowSettings,
            __appScope.interfaceCustomization,
            // 主题切换按钮的图标与 aria 随主题变；不进 inputs 则顶栏被 memo 跳过、图标不交替。
            __appScope.themeMode,
            eDeviceInterfaceTemplateLabel,
            // 顶栏「图元库 / 模板库」画廊依赖：增删改导库数据或切主题配色时同步刷新
            __appScope.libraryTemplates,
            __appScope.displayedCategoryLibraries,
            __appScope.groupedCategoryLibraryByComponentLibrary,
            __appScope.displayedGraphTemplateTypes,
            __appScope.groupedGraphTemplates,
            __appScope.customGraphTemplates,
            __appScope.colorPalette,
            __appScope.modelType
          ]}
        />
        {isInterfaceCustomizationVisible(__appScope.interfaceCustomization, "module.recentGlyphs") && <MemoizedViewSection
          section="recent-glyphs"
          inputs={[
            __appScope.recentGlyphKinds,
            __appScope.hasActiveModel,
            __appScope.libraryTemplates,
            __appScope.colorDisplayMode,
            __appScope.colorPalette,
            __appScope.themeMode
          ]}
          render={() => <RecentGlyphsToolbar scope={__appScope} />}
        />}

        {isInterfaceCustomizationVisible(__appScope.interfaceCustomization, "module.canvas") && (
          <ErrorBoundary
            areaName="建模画布"
            resetKey={String(__appScope.activeProjectKey ?? "")}
            recoveryFileName={`${String(__appScope.projectName || "model")}-recovery.json`}
            getRecoverySnapshotJson={() => {
              const latestScope = (__appScope.__appScopeRef?.current as Record<string, any> | undefined) ?? __appScope;
              const project = typeof latestScope.currentProject === "function" ? latestScope.currentProject() : null;
              return project ? JSON.stringify(project, null, 2) : null;
            }}
          >
            <MemoizedCanvasArea scope={__appScope} />
          </ErrorBoundary>
        )}
        {isInterfaceCustomizationVisible(__appScope.interfaceCustomization, "module.topologyWarning") && <MemoizedViewSection
          section="topology-warning"
          inputs={[
            topologyWarningPanelVisible,
            topologyWarningPanelStyle,
            inspectorTopologyErrors,
            visibleTopologyErrors,
            topologyFilteredErrors,
            topologyWarningCategory,
            topologyWarningStatus,
            normalizedTopologyWarningPage,
            topologyWarningPageCount,
            hiddenTopologyErrorCount,
            __appScope.interfaceCustomization
          ]}
          render={() => topologyWarningPanelVisible ? (<section ref={topologyWarningPanelRef} className="topology-warning-floating-panel" style={topologyWarningPanelStyle} aria-label="拓扑警告信息" onPointerDown={(event) => { if (!(event.target instanceof Node) || event.currentTarget.contains(event.target)) event.stopPropagation(); }} onClick={(event) => { if (!(event.target instanceof Node) || event.currentTarget.contains(event.target)) event.stopPropagation(); }}>
            <header className="topology-warning-floating-title" onPointerDown={startTopologyWarningPanelDrag}>
              <div>
                <h2>拓扑警告信息</h2>
                <span>{topologyFilteredErrors.length}条</span>
              </div>
              <button type="button" title="关闭拓扑警告信息" aria-label="关闭拓扑警告信息" onPointerDown={(event) => event.stopPropagation()} onClick={() => setTopologyWarningPanelClosed(true)}>
                <X size={14}/>
              </button>
            </header>
            <TopologyWarningPanelContent
              allErrors={inspectorTopologyErrors}
              filteredErrors={topologyFilteredErrors}
              category={topologyWarningCategory}
              setCategory={setTopologyWarningCategory}
              status={topologyWarningStatus}
              setStatus={setTopologyWarningStatus}
              categorize={categorizeTopologyErrorType}
              isBlocking={isBlockingTopologyValidationError}
              displayMessage={topologyWarningDisplayMessage}
              locateError={locateTopologyError}
            />
            <div className="topology-warning-floating-resize" role="separator" aria-orientation="horizontal" title="拖拽调整拓扑警告信息窗口大小" onPointerDown={startTopologyWarningPanelResize}/>
          </section>) : null}
        />}
        {isInterfaceCustomizationVisible(__appScope.interfaceCustomization, "module.statusbar") && <AppStatusbar
          scope={__appScope}
          inputs={[
            topologyStatus,
            topologyErrors,
            warningStatusText,
            warningStatusTitle,
            operationLogRef.current,
            nodes.length,
            edges.length,
            selectedCount,
            selectedNodeTransformStatus,
            saveRequired,
            mode,
            connectSource,
            staticDrawing,
            // 状态栏的空间 ID 与顶栏选择器同源：不进 inputs，列表/current 加载完成后
            // MemoizedViewSection 会跳过重渲染，这一格永远停在空值。
            __appScope.currentSpaceId,
            __appScope.spaces,
            __appScope.interfaceCustomization
          ]}
        />}
      </main>

      {isInterfaceCustomizationVisible(__appScope.interfaceCustomization, "module.rightPanel") && <AppRightPanel
        scope={__appScope}
        inputs={rightPanelInputs}
      />}
      {contextMenuLayerActive && (<Suspense fallback={null}>
        <LazyAppContextMenus
          scope={__appScope}
          section="context-menus"
          inputs={overlayInputsFor(contextMenuLayerActive)}
        />
      </Suspense>)}
      {projectDialogLayerActive && (<Suspense fallback={null}>
        <LazyAppProjectDialogs
          scope={__appScope}
          section="project-dialogs"
          inputs={overlayInputsFor(projectDialogLayerActive)}
        />
      </Suspense>)}
      {canvasDialogLayerActive && (<Suspense fallback={null}>
        <LazyAppCanvasDialogs
          scope={__appScope}
          section="canvas-dialogs"
          inputs={overlayInputsFor(canvasDialogLayerActive)}
        />
      </Suspense>)}
      {deviceDialogLayerActive && (<Suspense fallback={null}>
        <LazyAppDeviceDefinitionDialogs
          scope={__appScope}
          section="device-definition-dialogs"
          inputs={overlayInputsFor(deviceDialogLayerActive)}
        />
      </Suspense>)}
      <AppResourceDialogs
        scope={__appScope}
        section="resource-dialogs"
        inputs={resourceDialogLayerInputs}
      />
      <AppTour scope={__appScope} />
      <CommandPaletteHost scope={__appScope} />
      <PluginFloatingToolbar plugins={pluginLoaded} activePluginId={activePluginId} onOpen={setActivePluginId} />
      <PluginPanelModal plugin={pluginLoaded.find((item: { manifest: { id: string } }) => item.manifest.id === activePluginId)} open={Boolean(activePluginId)} scope={__appScope} onClose={() => setActivePluginId(null)} />
    </div></>);
}
