import { useMemo } from "react";
import { Segmented } from "antd";
import { memo } from "react";
import { areViewSectionPropsEqual, MemoizedViewSection } from "./appViewRenderBoundary";
import type { ContainerDeviceParameterView, ContainerDeviceParameterViewRow, DeviceParameterDefinition, DeviceTemplate, ModelLayer, ModelNode, Terminal } from "../model";
import { DeferredColorInput, InlineEditableValue } from "../components/InputComponents";
import {
  CONTAINER_KIND_LABELS,
  containerGatewayUnbindNotice,
  containerKindOptions,
  containerMemberOptions,
  containerMembershipCommit,
  containerSelectOptions,
  containerTopologyCheckUpdates,
  isContainerNode,
  isContainerTopologyCheckEnabled,
  withNodeUpdates,
} from "../acContainer";
import { BUILTIN_VOLTAGE_LEVELS, MODEL_TYPES, formatPowerBaseDisplayValue, isRoutableLineDeviceKind } from "../model";
import { nodeLabelOffsetScale } from "../nodeLabelUtils";
import { firstNonZeroVoltageBase, inferESection, isThreeWindingTransformer } from "../model-eexport";
import { getTerminalPoint, getTerminalVoltageLevel, voltageBaseSettingModeForNode } from "../model-routing";
import {
  singleTerminalAnchorForCanvasSide,
  singleTerminalCanvasSide,
  type SingleTerminalCanvasSide
} from "../transformUtils";
import { VOLTAGE_BASE_PARAM_KEYS, resolveContainerModelPanelParamKeys } from "./appCoreCanvasUtilities";
import { formatNumericAtMostThreeDecimals } from "./appInlineUtilityFunctions";
// 画布底色按主题取纯白/纯黑（不依赖 canvasBackgroundColor，存量项目里它是浅灰 #f1f5f9）

// 参数字段 → 单位后缀映射
const PARAM_UNIT_SUFFIX: Record<string, string> = {
  rated_voltage: "kV",
  i_vbase: "kV",
  j_vbase: "kV",
  k_vbase: "kV",
  vbase: "kV",
  rated_capacity: "MW",
  i_rated_capacity: "MW",
  k_rated_capacity: "MW",
  j_rated_capacity: "MW",
  high_rated_capacity: "MW",
  medium_rated_capacity: "MW",
  low_rated_capacity: "MW",
  activePower: "MW",
  reactivePower: "Mvar",
  ratedPower: "MW",
  i_max: "A",
  i_i_max: "A",
  k_i_max: "A",
  j_i_max: "A",
  high_i_max: "A",
  medium_i_max: "A",
  low_i_max: "A",
  water_volume: "m³",
  pressure_max: "MPa",
  pressure_min: "MPa",
  pressure_set: "MPa",
  flow_max: "Nm³/h",
  flow_min: "Nm³/h",
  flow_set: "Nm³/h",
  cut_in_wind_speed: "m/s",
  rated_wind_speed: "m/s",
  cut_out_wind_speed: "m/s"
};

function getParamUnitSuffix(key: string): string | null {
  return PARAM_UNIT_SUFFIX[key] ?? null;
}

const NUMERIC_SUFFIX_VALUE_PATTERN = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))([%°])$/;

// %/° 后缀是右臂面板独有的展示口径（后缀分支留在这里），纯数值部分与批量编辑器共用。
function formatAtMostThreeDecimals(value: string): string {
  const text = String(value ?? "").trim();
  const suffixMatch = text.match(NUMERIC_SUFFIX_VALUE_PATTERN);
  if (suffixMatch) {
    const numericValue = Number(suffixMatch[1]);
    return Number.isFinite(numericValue)
      ? `${numericValue.toFixed(3).replace(/\.?(0+)$/, "")}${suffixMatch[2]}`
      : text;
  }
  return formatNumericAtMostThreeDecimals(text);
}

function stripParamUnit(value: string, key: string): string {
  const unit = getParamUnitSuffix(key);
  const escapedUnit = unit ? unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
  const suffixPattern = escapedUnit ? `(?:${escapedUnit}|[%°])` : "(?:[%°])";
  return value.replace(new RegExp(`\\s*${suffixPattern}$`), "").trim();
}

function formatInspectorDisplayValue(key: string, value: string | number): string {
  const normalized = formatPowerBaseDisplayValue(key, String(value ?? ""));
  return formatAtMostThreeDecimals(stripParamUnit(normalized, key));
}

// 电压等级下拉选项：内置电压等级 + 当前值（若不在内置列表则追加，避免下拉空白）
function voltageBaseSelectOptions(currentValue: string): string[] {
  return BUILTIN_VOLTAGE_LEVELS.includes(currentValue)
    ? BUILTIN_VOLTAGE_LEVELS
    : [currentValue, ...BUILTIN_VOLTAGE_LEVELS];
}

/**
 * 分压多端设备「端子索引 → 侧电压 E 键」，仅用于按端子电压等级行的表头英文提示
 * （与 model-eexport / model-routing 的侧电压读写口径一致）：
 *   - 变流器（DCDC/DCAC/ACAC）：端子 0 → source_vbase、端子 1 → target_vbase
 *   - 三绕组变压器：端子 0/1/2 → i_vbase / k_vbase / j_vbase
 *   - 其余双端分压设备：端子 0 → i_vbase、端子 1 → j_vbase
 */
export function voltageBaseSideKeyForTerminal(
  node: { kind: string; params: Record<string, string> },
  terminalIndex: number
): string {
  const section = inferESection(node.kind, node.params);
  let keys: readonly string[];
  if (section === "DCDCConverter" || section === "DCACConverter" || section === "ACACConverter") {
    keys = ["source_vbase", "target_vbase"];
  } else if (isThreeWindingTransformer(node)) {
    keys = ["i_vbase", "k_vbase", "j_vbase"];
  } else {
    keys = ["i_vbase", "j_vbase"];
  }
  return keys[terminalIndex] ?? "vbase";
}

/**
 * 容器「设备类型」行:中文下拉选 kind —— 显示中文名(虚拟电厂/开关箱/配变箱),提交写英文 kind。
 * 容器无 E 设备类,dev_type 值恒 = 容器元件英文名(与容器段导出同源),故选中即切 `node.kind`;
 * 三 kind 渲染同分支、同尺寸、同段(ACContainer)、idx 计数共池,切换不改几何、不重分 idx。
 */
export function ContainerKindSelectValue({
  kind,
  disabled,
  modified,
  onCommitKind
}: {
  kind: string;
  disabled?: boolean;
  modified?: boolean;
  onCommitKind: (nextKind: string) => void;
}) {
  return (
    <InlineEditableValue
      value={kind}
      displayValue={CONTAINER_KIND_LABELS[kind] ?? kind}
      options={containerKindOptions()}
      modified={modified}
      disabled={disabled}
      onCommit={(nextKind) => {
        if (nextKind && nextKind !== kind) {
          onCommitKind(nextKind);
        }
      }}
    />
  );
}

type AppRightPanelProps = {
  scope: Record<string, any>;
  inputs: readonly unknown[];
  embedded?: boolean;
};

export const AppRightPanel = memo(
  function AppRightPanel({ scope, inputs, embedded = false }: AppRightPanelProps) {
    return (
      <MemoizedViewSection
        section={embedded ? "embedded-right-panel" : "right-panel"}
        inputs={inputs}
        render={() => <AppRightPanelContent scope={scope} embedded={embedded} />}
      />
    );
  },
  (prev, next) =>
    prev.embedded === next.embedded &&
    areViewSectionPropsEqual(
      { section: prev.embedded ? "embedded-right-panel" : "right-panel", inputs: prev.inputs },
      { section: next.embedded ? "embedded-right-panel" : "right-panel", inputs: next.inputs }
    )
);

function AppRightPanelContent({ scope, embedded = false }: { scope: Record<string, any>; embedded?: boolean }) {
  const __appScope = scope;
  const {
    ALLOW_RESIZE_TRANSFORM_PARAM,
    Bold,
    BufferedTextInput,
    BufferedTextarea,
    Cable,
    CURRENT_UNIT_OPTIONS,
    DEFAULT_CANVAS_BACKGROUND,
    DEFAULT_DEVICE_LABEL_FONT_SIZE,
    DEFAULT_MODEL_LAYER_ID,
    DEFAULT_POWER_BASE_VALUE,
    FileJson,
    Fragment,
    IMAGE_FIT_MODE_OPTIONS,
    MAX_CANVAS_HEIGHT,
    MAX_CANVAS_WIDTH,
    MIN_CANVAS_HEIGHT,
    MIN_CANVAS_WIDTH,
    PARAM_LABELS,
    POWER_UNIT_OPTIONS,
    READONLY_E_PARAM_KEYS,
    Save,
    STATIC_ROUTE_AVOIDANCE_PARAM,
    TextStyleToggleButton,
    Trash2,
    Underline,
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
    // 当前画布主题：右侧面板背景色要跟着三种模式显示
    themeMode,
    setCanvasThemeMode,
    customTheme,
    setCustomTheme,
    normalizeCustomCanvasTheme,
    // 画布配色：随画布主题切换，【基础】→【背景色】显示当前主题的画布底色
    canvasThemeColors,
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
    hasActiveModel,
    hasBatchCommonPropertyRows,
    inspectorGraphId,
    inspectorSelectedEdge,
    inspectorSelectedNode,
    inspectorTab,
    inspectorTabShowsDevicePanel,
    inspectorTopologyEntry,
    invalidEnumOptionLabel,
    Italic,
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
    normalizeProjectMeasurements,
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
    setCompactPanelTab,
    setContainerParamViewId,
    setCurrentUnit,
    setFeeder,
    setImageTarget,
    setInspectorTab,
    setModelType,
    setPowerBaseValue,
    setPowerUnit,
    setProjectMeasurements,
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
    terminalVoltageBaseNumber,
    toggleBackgroundLayer,
    updateAutoPanelVisibility,
    updateParam,
    updateSelectedNode,
    undoScopeForGraphPatch,
    voltageUnit,
    edges,
    setVoltageBaseValuesForScope,
    setVoltageBaseTerminalValuesForScope,
    patchGraphNodes
  } = scope;
  const modelActionsDisabled = !Boolean(hasActiveModel ?? scope.activeProjectKey);
  const EmptyStateIcon = scope.PanelRightOpen ?? (() => null);

  // Compare inspector values with the persisted model record. The live graph
  // changes on every edit, so the dirty-render baseline is intentionally not
  // used here; the saved record remains stable until the next save.
  const savedNodeById = new Map(
    (Array.isArray(currentModelRecord?.project?.nodes) ? currentModelRecord.project.nodes : [])
      .map((node: ModelNode) => [node.id, node])
  );
  const comparableParamValue = (node: any, key: string, definition?: any): string => {
    if (!node) {
      return "";
    }
    if (key === "name") {
      return String(node.name ?? "");
    }
    if (key === "dev_type") {
      return String(resolveDeviceModelPanelDevType(node.kind, node.params) ?? "");
    }
    const params = node.params ?? {};
    const hasOwnValue = Object.prototype.hasOwnProperty.call(params, key);
    const eKeys = getEParameterKeys(node.kind, params);
    const resolved = eKeys.length > 0 ? getEParamValue(key, node) : params[key] ?? "";
    return !hasOwnValue && resolved === "" ? String(definition?.typicalValue ?? "") : String(resolved ?? "");
  };
  const parameterValuesEqual = (left: unknown, right: unknown): boolean => {
    const leftText = String(left ?? "").trim();
    const rightText = String(right ?? "").trim();
    if (leftText === rightText) {
      return true;
    }
    const numericPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
    if (numericPattern.test(leftText) && numericPattern.test(rightText)) {
      const leftNumber = Number(leftText);
      const rightNumber = Number(rightText);
      return Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber === rightNumber;
    }
    return false;
  };
  const isInspectorParamModified = (key: string, currentValue: unknown, definition?: any, node = inspectorSelectedNode): boolean => {
    const savedNode = node ? savedNodeById.get(node.id) : undefined;
    return Boolean(savedNode) && !parameterValuesEqual(currentValue, comparableParamValue(savedNode, key, definition));
  };

  // 电压等级设置行：仅电气设备（含 ac/dc 端子）显示。
  // - 分压多端设备（变流器 DCDC/DCAC/ACAC、变压器等，voltageBaseSettingModeForNode === "terminal"）：
  //   两端电压等级本就允许不同（【设置电压基值】弹框按端子分设），这里按端子各给一行「XX端X电压等级」，
  //   提交只落在该端子所在的电压岛，不再把整设备当成一个电压等级；
  // - 其余（线路/负荷/开关/母线等 uniform）：保持整设备一行「电压等级」。
  // 是否渲染由调用处决定（若设备已有 vbase/i_vbase/k_vbase/j_vbase 参数则不重复添加）
  const renderVoltageBaseTerminalRow = (node: any, terminal: any, index: number) => {
    const currentValue = terminalVoltageBaseNumber(getTerminalVoltageLevel(node, terminal.id)) || "0";
    const options = voltageBaseSelectOptions(currentValue);
    const savedNode = savedNodeById.get(node.id) as ModelNode | undefined;
    const savedValue = savedNode
      ? terminalVoltageBaseNumber(getTerminalVoltageLevel(savedNode, terminal.id)) || "0"
      : "";
    return (
      <tr key={`voltage-${terminal.id}`}>
        {batchEditors.renderParamHeader(
          voltageBaseSideKeyForTerminal(node, index),
          `${terminal.label || `端子${index + 1}`}电压等级`,
          `${terminal.label || `端子${index + 1}`}电压等级`
        )}
        <td>
          <InlineEditableValue
            value={currentValue}
            displayValue={formatAtMostThreeDecimals(currentValue)}
            modified={Boolean(savedNode) && !parameterValuesEqual(currentValue, savedValue)}

            options={options.map((level) => ({ value: level, label: level }))}
            onCommit={(nextValue) => {
                if (nextValue === currentValue) {
                  return;
                }
                // 按端子写入：只沿该端子的电压岛扩散，对端电压等级不受影响
                const result = setVoltageBaseTerminalValuesForScope(
                  nodes,
                  edges,
                  { [node.id]: { [terminal.id]: nextValue } },
                  "island"
                );
                if (result.changedNodeIds.length === 0) {
                  return;
                }
                pushUndoSnapshot(true, false, undoScopeForGraphPatch(result.changedNodeIds, []));
                patchGraphNodes(result.nodeUpdates);
              }}
          />
        </td>
      </tr>
    );
  };
  const renderVoltageBaseRows = () => {
    const node = inspectorSelectedNode;
    const isElectricNode = node
      ? (node.terminals?.some((terminal: Terminal) => terminal.type === "ac" || terminal.type === "dc") || isBusNode(node))
      : false;
    if (!node || !isElectricNode) {
      return null;
    }
    const nodeTerminals = node.terminals ?? [];
    const electricalTerminals = nodeTerminals.filter((terminal: Terminal) => terminal.type === "ac" || terminal.type === "dc");
    if (electricalTerminals.length > 1 && voltageBaseSettingModeForNode(node) === "terminal") {
      return <>{electricalTerminals.map((terminal: Terminal, index: number) => renderVoltageBaseTerminalRow(node, terminal, index))}</>;
    }
    const electricalTerminal = nodeTerminals.find((terminal: Terminal) => terminal.type === "ac" || terminal.type === "dc");
    const electricalTerminalId = electricalTerminal?.id;
    const explicitVbase = terminalVoltageBaseNumber(node.params?.vbase);
    const fallbackVoltage = firstNonZeroVoltageBase([
      node.params?.voltage_level,
      node.params?.rated_voltage,
      node.params?.voltage
    ]);
    const currentValue = explicitVbase && explicitVbase !== "0"
      ? explicitVbase
      : (fallbackVoltage || (electricalTerminalId ? getTerminalVoltageLevel(node, electricalTerminalId) : ""));
    const normalizedCurrent = terminalVoltageBaseNumber(currentValue) || "0";
    const options = voltageBaseSelectOptions(normalizedCurrent);
    return (
      <tr>
        {batchEditors.renderChineseParamHeader("vbase", "电压等级")}
        <td>
          <InlineEditableValue
            value={normalizedCurrent}
            displayValue={formatAtMostThreeDecimals(normalizedCurrent)}
            modified={isInspectorParamModified("vbase", normalizedCurrent)}

            options={options.map((level) => ({ value: level, label: level }))}
            onCommit={(nextValue) => {
                if (nextValue === normalizedCurrent) {
                  return;
                }
                // 电压等级扩散以拓扑岛为范围：整岛统一为新值
                const result = setVoltageBaseValuesForScope(nodes, edges, [node.id], "island", nextValue);
                if (result.changedNodeIds.length === 0) {
                  return;
                }
                pushUndoSnapshot(true, false, undoScopeForGraphPatch(result.changedNodeIds, []));
                patchGraphNodes(result.nodeUpdates);
              }}
          />
        </td>
      </tr>
    );
  };

  // 所属容器提交:containerId 是节点平级字段(不入 params);
  // 容器矩形重算与被挤出节点由 containerMembershipCommit 一并给出,提交时整体 patch。
  const commitNodeContainerId = (nodeId: string, containerId: string | undefined) => {
    // 原关口容器的解绑 + 关关口已由 containerMembershipCommit 内部统一处理(与右键移出/改归属同源)
    const { changed, updates } = containerMembershipCommit(nodes, nodeId, containerId);
    if (!changed) {
      return;
    }
    pushUndoSnapshot(true, false, undoScopeForGraphPatch(updates.map((node) => node.id), []), "修改所属容器");
    patchGraphNodes(updates);
    // 量测同步:解绑/关关口已随 updates 落图 → 容器量测组走同一归一化出口收敛
    setProjectMeasurements((current: any) => normalizeProjectMeasurements(current, withNodeUpdates(nodes, updates)));
    // 改归属/移出若解绑了原关口容器,提示一次(spec:自动解绑要弹提示)
    const unbindNotice = containerGatewayUnbindNotice(nodes, [nodeId], containerId);
    if (unbindNotice) {
      __appScope.showGlobalMessage?.(unbindNotice);
    }
  };

  // 容器下拉选项:nodes / 选中节点变才重建(逐渲染重建 = 每次两趟 O(n) 过滤)。
  // 第二参排除「自己 + 全部后代」——否则把父容器挂到自己的子孙里会成环
  const containerSelectItems = useMemo(
    () => containerSelectOptions(nodes, inspectorSelectedNode?.id),
    [nodes, inspectorSelectedNode?.id]
  );
  const containerMemberSelectItems = useMemo(
    () => (inspectorSelectedNode && isContainerNode(inspectorSelectedNode) ? containerMemberOptions(nodes, inspectorSelectedNode.id) : []),
    [nodes, inspectorSelectedNode?.id]
  );

  // 所属容器行:容器节点也可嵌套(挂到外层容器),因此容器同样显示此行;选项已排除自身与全部后代(防环)。
  // 两张属性表都要挂(is_container 的容器设备走容器参数表,普通设备走通用参数表),漏一处该设备就看不到/解除不了归属。
  // 位置:紧随「所属模型」行(parent 行)之后 —— 两处都在 rows/keys 遍历里插在 parent 行后;
  // 仅当行集里没有 parent 行(如定义被清空)才回落渲染到表顶,保证该行不会整行消失。
  const renderContainerRow = () => {
    const node = inspectorSelectedNode;
    if (!node) {
      return null;
    }
    return (
      <tr>
        {batchEditors.renderChineseParamHeader("containerId", "所属容器")}
        <td>
          <InlineEditableValue
            value={node.containerId ?? ""}

            options={containerSelectItems}
            onCommit={(nextValue) => commitNodeContainerId(node.id, nextValue || undefined)}
          />
        </td>
      </tr>
    );
  };

  // 容器参数行:仅容器节点显示(不走参数定义流;关口/绑定不是图元通用参数)
  const renderContainerGatewayRows = () => {
    const node = inspectorSelectedNode;
    if (!node || !isContainerNode(node)) {
      return null;
    }
    const gateway = node.params?.is_gateway === "1" ? "1" : "0";
    const boundDeviceId = String(node.params?.bound_device_id ?? "");
    const topologyChecked = isContainerTopologyCheckEnabled(node);
    return (<>
      <tr>
        {batchEditors.renderChineseParamHeader("container_topology_check", "内部是否拓扑检查")}
        <td>
          <InlineEditableValue
            value={topologyChecked ? "1" : "0"}

            options={[{ value: "0", label: "否" }, { value: "1", label: "是" }]}
            onCommit={(nextValue) => {
              // 继承口径:改父容器时连全部子孙容器一起写,不留「子容器持有相反值」的脏组合
              const updates = containerTopologyCheckUpdates(nodes, node.id, nextValue === "1");
              if (updates.length === 0) {
                return;
              }
              pushUndoSnapshot(true, false, undoScopeForGraphPatch(updates.map((update) => update.id), []), "内部是否拓扑检查");
              patchGraphNodes(updates);
            }}
          />
        </td>
      </tr>
      <tr>
        {batchEditors.renderChineseParamHeader("is_gateway", "是否作为关口设备")}
        <td>
          <InlineEditableValue
            value={gateway}

            options={[{ value: "0", label: "否" }, { value: "1", label: "是" }]}
            onCommit={(nextValue) => updateParam("is_gateway", nextValue === "1" ? "1" : "0")}
          />
        </td>
      </tr>
      <tr>
        {batchEditors.renderChineseParamHeader("bound_device_id", "绑定到设备")}
        <td className="container-bound-device-cell">
          <InlineEditableValue
            value={boundDeviceId}

            options={[{ value: "", label: "未绑定" }, ...containerMemberSelectItems]}
            onCommit={(nextValue) => {
              // 绑定/解绑的容器量测组同步在 updateParam 内随归一化出口收敛
              updateParam("bound_device_id", nextValue);
            }}
          />
          {gateway === "1" && !boundDeviceId && (
            <span className="container-gateway-warning" role="alert">开启关口设备后需绑定设备</span>
          )}
        </td>
      </tr>
    </>);
  };

  return (
      <div data-ui-module="module.rightPanel" className="ui-customization-module-shell">
      <aside ref={embedded ? undefined : rightPanelRef} className={embedded ? `embedded-inspector-panel embedded-inspector-${scope.compactPanelTab ?? "left"}` : `inspector-panel floating-side-panel ${rightPanelVisible ? "visible" : "hidden"}`} onPointerDown={stopSidePanelEventPropagation} onPointerMoveCapture={stopSidePanelEventPropagation} onPointerMove={stopSidePanelEventPropagation} onPointerEnter={() => updateAutoPanelVisibility("right", "panel-enter")} onPointerLeave={(event) => handleSidePanelPointerLeave("right", event)} onMouseMoveCapture={stopSidePanelEventPropagation} onMouseMove={stopSidePanelEventPropagation} onClick={stopSidePanelEventPropagation} onDoubleClick={stopSidePanelEventPropagation} onContextMenu={stopSidePanelEventPropagation} onKeyDown={stopSidePanelEventPropagation} onKeyUp={stopSidePanelEventPropagation}>
        {!embedded && (
          <div className="side-panel-resize-handle left-edge" role="separator" aria-orientation="vertical" aria-label="调整右侧栏宽度" title="拖拽调整右侧栏宽度" onPointerDown={(event) => startSidePanelResize(event, "right")}/>
        )}
        {!embedded && <div className="inspector-title" data-ui-content="module.rightPanel.modeControls">
          <div className="inspector-title-actions">
            {renderSidePanelModeControls("right")}
          </div>
        </div>}
        {embedded && <div className="embedded-inspector-tabs">
          <button data-ui-content="module.rightPanel.baseTab" className={inspectorTab === "model" ? "active" : ""} onClick={() => { setInspectorTab("model"); setCompactPanelTab?.("right"); }} disabled={modelActionsDisabled}>基础</button>
          <button data-ui-content="module.rightPanel.elementTreeTab" className={inspectorTab === "tree" ? "active" : ""} onClick={() => { setInspectorTab("tree"); setCompactPanelTab?.("right"); }} disabled={modelActionsDisabled}>图元树</button>
          <button data-ui-content="module.rightPanel.graphTab" className={inspectorTab === "graph" || inspectorTab === "device" ? "active" : ""} onClick={() => { setInspectorTab("graph"); setCompactPanelTab?.("right"); }} disabled={modelActionsDisabled}>图元</button>
        </div>}
        {modelActionsDisabled ? (
          <div className="inspector-empty-state" role="status">
            <div className="inspector-empty-state-inner">
              <span className="inspector-empty-state-icon" aria-hidden="true"><EmptyStateIcon size={22} strokeWidth={1.8} /></span>
              <strong className="inspector-empty-state-title">请先打开模型</strong>
              <span className="inspector-empty-state-hint">从左侧模型库选择一个模型，这里会显示属性与图元信息</span>
            </div>
          </div>
        ) : inspectorSelectedNode || currentModelRecord ? (<div className={`form-stack ${inspectorTab === "tree" || inspectorTab === "graph" || inspectorTab === "device" ? "graph-form-stack" : ""}`}>
            <div className="inspector-tabs">
              <button data-ui-content="module.rightPanel.baseTab" className={inspectorTab === "model" ? "active" : ""} onClick={() => { setInspectorTab("model"); if (embedded) setCompactPanelTab?.("right"); }} disabled={!currentModelRecord}>
                基础
              </button>
              <button data-ui-content="module.rightPanel.elementTreeTab" className={inspectorTab === "tree" ? "active" : ""} onClick={() => { setInspectorTab("tree"); if (embedded) setCompactPanelTab?.("right"); }}>
                图元树
              </button>
              <button data-ui-content="module.rightPanel.graphTab" className={inspectorTab === "graph" || inspectorTab === "device" ? "active" : ""} onClick={() => { setInspectorTab("graph"); if (embedded) setCompactPanelTab?.("right"); }}>
                图元
              </button>
            </div>
            {currentModelRecord ? <div data-ui-content="module.rightPanel.baseContent" hidden={inspectorTab !== "model"}><div data-ui-content="module.rightPanel.baseModelInfo"><table className="param-table">
                <tbody>
                  <tr>
                    {batchEditors.renderChineseParamHeader("name", "模型名称")}
                    <td><span className="inline-property-value read-only">{currentModelRecord.name}</span></td>
                  </tr>
                  <tr>
                    {batchEditors.renderChineseParamHeader("schemeName")}
                    <td><span className="inline-property-value read-only">{selectedSchemeRecord?.name ?? "未选择方案"}</span></td>
                  </tr>
                  <tr>
                    {batchEditors.renderChineseParamHeader("updatedAt", "模型更新时间")}
                    <td><span className="inline-property-value read-only">{new Date(currentModelRecord.updatedAt).toLocaleString()}</span></td>
                  </tr>
                  <tr data-ui-content="module.rightPanel.baseCanvasSettings">
                    {batchEditors.renderChineseParamHeader("canvasWidth")}
                    <td>
                      <InlineEditableValue type="number" min={MIN_CANVAS_WIDTH} max={MAX_CANVAS_WIDTH} step="10" value={canvasSizeDraft.width} displayValue={formatAtMostThreeDecimals(String(canvasSizeDraft.width))}  onCommit={(nextValue) => commitCanvasSizeDraft({ ...canvasSizeDraft, width: nextValue })}/>
                    </td>
                  </tr>
                  <tr data-ui-content="module.rightPanel.baseCanvasSettings">
                    {batchEditors.renderChineseParamHeader("canvasHeight")}
                    <td>
                      <InlineEditableValue type="number" min={MIN_CANVAS_HEIGHT} max={MAX_CANVAS_HEIGHT} step="10" value={canvasSizeDraft.height} displayValue={formatAtMostThreeDecimals(String(canvasSizeDraft.height))}  onCommit={(nextValue) => commitCanvasSizeDraft({ ...canvasSizeDraft, height: nextValue })}/>
                    </td>
                  </tr>
                  <tr data-ui-content="module.rightPanel.baseCanvasSettings">
                    {batchEditors.renderChineseParamHeader("allowAutoExpandCanvas")}
                    <td>
                      <InlineEditableValue
                        value={allowAutoExpandCanvas ? "allow" : "deny"}
                        displayValue={allowAutoExpandCanvas ? "允许" : "不允许"}

                        options={[{ value: "allow", label: "允许" }, { value: "deny", label: "不允许" }]}
                        onCommit={(value: string) => {
                pushUndoSnapshot();
                setAllowAutoExpandCanvas(value === "allow");
            }}
                      />
                    </td>
                  </tr>
                  <tr data-ui-content="module.rightPanel.baseCanvasSettings">
                    {batchEditors.renderChineseParamHeader("canvasBackgroundColor")}
                    <td>
                      <Segmented
                        className="canvas-theme-segmented"
                        size="small"
                        block
                        value={themeMode}
                        options={[
                          { label: "白色", value: "light" },
                          { label: "黑色", value: "dark" },
                          {
                            value: "custom",
                            label: (
                              <DeferredColorInput
                                value={customTheme.background}
                                fallback="#192586"
                                allowAlpha
                                enableEyeDropper
                                showTransparentButton={false}
                                showPanelTransparentButton
                                aria-label="自定义画布背景色"
                                onCommit={(nextBackground: string) => {
                                  const nextTheme = normalizeCustomCanvasTheme({ ...customTheme, background: nextBackground });
                                  if (nextTheme.background === customTheme.background && themeMode === "custom") return;
                                  pushUndoSnapshot();
                                  setCustomTheme(nextTheme);
                                  setCanvasThemeMode("custom");
                                  setCanvasBackgroundColor("");
                                }}
                                renderTrigger={({ displayColor, transparent, openPicker }) => (
                                  <span
                                    className="canvas-theme-custom-option"
                                    title="点击选择自定义背景色（支持透明色与屏幕取色）"
                                    onClick={() => {
                                      if (themeMode !== "custom") {
                                        pushUndoSnapshot();
                                        setCanvasThemeMode("custom");
                                        setCanvasBackgroundColor("");
                                      }
                                      openPicker();
                                    }}
                                  >
                                    <span
                                      className={`canvas-theme-custom-swatch ${transparent ? "is-transparent" : ""}`}
                                      aria-hidden="true"
                                    >
                                      {!transparent && (
                                        <span
                                          className="canvas-theme-custom-swatch-fill"
                                          style={{ background: displayColor }}
                                        />
                                      )}
                                    </span>
                                    <span>自定义</span>
                                  </span>
                                )}
                              />
                            )
                          },
                        ]}
                        onChange={(value) => {
                          const next = value === "dark" || value === "custom" ? value : "light";
                          if (next === themeMode) return;
                          pushUndoSnapshot();
                          setCanvasThemeMode(next);
                          // 底色由主题决定，清掉存量项目里落盘的显式底色，避免它继续压着主题色
                          setCanvasBackgroundColor("");
                        }}
                      />
                    </td>
                  </tr>
                  <tr data-ui-content="module.rightPanel.baseBackgroundSettings">
                    {batchEditors.renderChineseParamHeader("canvasBackgroundImage")}
                    <td>
                      <div className="image-field-actions">
                        <span className="inline-property-value read-only">{canvasBackgroundImage ? "已设置" : "未设置"}</span>
                        <button type="button"  onClick={() => setImageTarget({ kind: "canvas" })}>选择</button>
                        <button type="button" onClick={() => {
                pushUndoSnapshot();
                setCanvasBackgroundImage("");
                setCanvasBackgroundImageAssetId("");
                __appScope.setCanvasBackgroundImageFit?.("cover");
            }} disabled={!canvasBackgroundImage}>
                          清除
                        </button>
                      </div>
                    </td>
                  </tr>
                  <tr data-ui-content="module.rightPanel.baseBackgroundSettings">
                    {batchEditors.renderChineseParamHeader("canvasBackgroundImageFit")}
                    <td>
                      <InlineEditableValue
                        value={normalizeImageFitMode(__appScope.canvasBackgroundImageFit)}
                        displayValue={IMAGE_FIT_MODE_OPTIONS.find((option: { value: string; label: string }) => option.value === normalizeImageFitMode(__appScope.canvasBackgroundImageFit))?.label ?? normalizeImageFitMode(__appScope.canvasBackgroundImageFit)}

                        options={IMAGE_FIT_MODE_OPTIONS.map((option: { value: string; label: string }) => ({ value: option.value, label: option.label }))}
                        onCommit={(value: string) => {
                pushUndoSnapshot();
                __appScope.setCanvasBackgroundImageFit?.(value);
            }}
                      />
                    </td>
                  </tr>
                  <tr data-ui-content="module.rightPanel.baseBackgroundSettings">
                    {batchEditors.renderChineseParamHeader("backgroundProjectId")}
                    <td>
                      <div className="background-page-field">
                        <InlineEditableValue
                          value={backgroundProjectId}
                          displayValue={backgroundProjectOptions.find(({ project }: { project: ModelNode; label: string }) => project.id === backgroundProjectId)?.label ?? "不使用背景页面"}

                          options={[
                            { value: "", label: "不使用背景页面" },
                            ...backgroundProjectOptions.map(({ project, label }: { project: ModelNode; label: string }) => ({ value: project.id, label }))
                          ]}
                        onCommit={(nextProjectId) => {
                pushUndoSnapshot();
                setBackgroundProjectId(nextProjectId);
                const backgroundProject = projectById.get(nextProjectId);
                if (backgroundProject) {
                    setBackgroundLayerIds(defaultBackgroundLayerIdsForProject(backgroundProject.project));
                }
                else {
                    setBackgroundLayerIds([]);
                }
            }}
                        />
                        <button type="button" title="清空背景页面" onClick={() => {
                pushUndoSnapshot();
                setBackgroundProjectId("");
                setBackgroundLayerIds([]);
            }} disabled={!backgroundProjectId} className="background-page-clear-btn">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                  <tr data-ui-content="module.rightPanel.baseBackgroundSettings">
                    {batchEditors.renderChineseParamHeader("backgroundLayerIds")}
                    <td>
                      {backgroundProjectRecord ? (<div className="background-layer-checklist">
                          {backgroundLayerOptions.map((layer: ModelLayer) => (<label key={layer.id} className="background-layer-option">
                              <input type="checkbox" checked={backgroundLayerIds.includes(layer.id)}  onChange={() => toggleBackgroundLayer(layer.id)}/>
                              <span>{layer.name}</span>
                            </label>))}
                          {backgroundLayerOptions.length === 0 && <span className="muted-inline-text">背景页面没有可配置图层</span>}
                        </div>) : (<span className="muted-inline-text">未设置背景页面</span>)}
                    </td>
                  </tr>
                  <tr>
                    {batchEditors.renderChineseParamHeader("powerUnit")}
                    <td>
                      <InlineEditableValue
                        value={powerUnit}
                        displayValue={powerUnit}

                        options={POWER_UNIT_OPTIONS.map((unit: string) => ({ value: unit, label: unit }))}
                        onCommit={(value: string) => {
                pushUndoSnapshot();
                setPowerUnit(value);
            }}
                      />
                    </td>
                  </tr>
                  <tr>
                    {batchEditors.renderChineseParamHeader("voltageUnit")}
                    <td>
                      <InlineEditableValue
                        value={voltageUnit}
                        displayValue={voltageUnit}

                        options={VOLTAGE_UNIT_OPTIONS.map((unit: string) => ({ value: unit, label: unit }))}
                        onCommit={(value: string) => {
                pushUndoSnapshot();
                setVoltageUnit(value);
            }}
                      />
                    </td>
                  </tr>
                  <tr>
                    {batchEditors.renderChineseParamHeader("currentUnit")}
                    <td>
                      <InlineEditableValue
                        value={currentUnit}
                        displayValue={currentUnit}

                        options={CURRENT_UNIT_OPTIONS.map((unit: string) => ({ value: unit, label: unit }))}
                        onCommit={(value: string) => {
                pushUndoSnapshot();
                setCurrentUnit(value);
            }}
                      />
                    </td>
                  </tr>
                  <tr>
                    {batchEditors.renderChineseParamHeader("powerBaseValue")}
                    <td>
                        <InlineEditableValue
                          type="number"
                          min="0"
                          step="0.1"
                          value={powerBaseValue}
                          displayValue={formatAtMostThreeDecimals(String(powerBaseValue))}

                          onCommit={(nextValue) => {
                pushUndoSnapshot();
                const numericValue = Number(nextValue);
                setPowerBaseValue(Number.isFinite(numericValue) ? numericValue : DEFAULT_POWER_BASE_VALUE);
            }}
                        />
                    </td>
                  </tr>
                  <tr>
                    {batchEditors.renderChineseParamHeader("subcontrolarea")}
                    <td>
                      <InlineEditableValue type="text" value={subcontrolarea} displayValue={subcontrolarea}  onCommit={(nextValue) => {
                pushUndoSnapshot();
                setSubcontrolarea(nextValue);
            }}/>
                    </td>
                  </tr>
                  <tr>
                    {batchEditors.renderChineseParamHeader("modelType")}
                    <td>
                      <InlineEditableValue
                        value={modelType}
                        displayValue={modelType || "请选择"}

                        options={[
                          // 与「新建模型」弹窗逐项一致的清单(model.ts MODEL_TYPES 单源,不含「请选择」空项 ——
                          // 轮 20 裁决两侧逐项一致):此前此处硬编码三项,少了「微网/其他」,
                          // 弹窗建的微网模型切回本行时下拉里选不到
                          ...MODEL_TYPES.map((type) => ({ value: type, label: type }))
                        ]}
                        onCommit={(nextType) => {
                const modelTypeFailureMessage = modelAssociationDevicesModelTypeFailureMessage(nextType, nodes);
                if (modelTypeFailureMessage) {
                  showGlobalMessage(modelTypeFailureMessage);
                  return;
                }
                pushUndoSnapshot();
                setModelType(nextType);
                if (nextType === "厂站") {
                  setSubstation(projectName);
                } else if (nextType === "馈线") {
                  setSubstation("默认厂站");
                  setFeeder(projectName);
                } else if (nextType === "台区") {
                  setSubstation("默认厂站");
                  setFeeder("默认馈线");
                  setTaiqu(projectName);
                }
            }}
                      />
                    </td>
                  </tr>
                  {(modelType === "厂站" || modelType === "馈线" || modelType === "台区") && (<tr>
                    {batchEditors.renderChineseParamHeader("substation")}
                    <td>
                      <InlineEditableValue type="text" value={substation} displayValue={substation}  onCommit={(nextValue) => {
                pushUndoSnapshot();
                setSubstation(nextValue);
            }}/>
                    </td>
                  </tr>)}
                  {(modelType === "馈线" || modelType === "台区") && (<tr>
                    {batchEditors.renderChineseParamHeader("feeder")}
                    <td>
                      <InlineEditableValue type="text" value={feeder} displayValue={feeder}  onCommit={(nextValue) => {
                pushUndoSnapshot();
                setFeeder(nextValue);
            }}/>
                    </td>
                  </tr>)}
                  {modelType === "台区" && (<tr>
                    {batchEditors.renderChineseParamHeader("taiqu", "台区")}
                    <td>
                      <InlineEditableValue type="text" value={taiqu} displayValue={taiqu}  onCommit={(nextValue) => {
                pushUndoSnapshot();
                setTaiqu(nextValue);
            }}/>
                    </td>
                  </tr>)}
                </tbody>
              </table></div></div> : null}{inspectorTab === "tree" ? (<div data-ui-content="module.rightPanel.elementTreeTab">{renderElementTreePanel()}</div>) : inspectorTab === "graph" ? ((() => {
            const multiNodeGraphSelection = activeSelectedNodeIds.length > 1;
            const selectedNodeAllowsIndependentScale = inspectorSelectedNode
                ? nodeKindAllowsResizeTransform(inspectorSelectedNode.kind)
                : true;
            return (<div className="graph-info-panel" data-ui-content="module.rightPanel.graphTab">
                <div className="graph-info-toolbar" role="tablist" aria-label="图元属性分类">
                  <button type="button" data-ui-content="module.rightPanel.graphGraphics" className={multiNodeGraphSelection ? "" : "active"} onClick={() => setInspectorTab("graph")} role="tab" aria-selected={!multiNodeGraphSelection} disabled={multiNodeGraphSelection || !inspectorSelectedNode}>
                    图形
                  </button>
                  <button type="button" data-ui-content="module.rightPanel.graphModel" className="" onClick={() => {
                    setInspectorTab("device");
                    setSelectedDeviceInfoView("model");
                }} role="tab" aria-selected={false} disabled={multiNodeGraphSelection || !inspectorSelectedNode || __appScope.isStaticGraphicNode(inspectorSelectedNode)}>
                    模型
                  </button>
                  <button type="button" data-ui-content="module.rightPanel.graphMeasurement" className="" onClick={() => {
                    setInspectorTab("device");
                    setSelectedDeviceInfoView("measurement");
                }} role="tab" aria-selected={false} disabled={multiNodeGraphSelection || !inspectorSelectedNode || __appScope.isStaticGraphicNode(inspectorSelectedNode)}>
                    量测
                  </button>
                  {multiNodeGraphSelection && (<button type="button" data-ui-content="module.rightPanel.graphBatch" className="active" role="tab" aria-selected={true}>
                      共同属性
                    </button>)}
                </div>
                {multiNodeGraphSelection ? (<div className="batch-common-scroll-area" data-ui-content="module.rightPanel.graphBatch">
                    {hasBatchCommonPropertyRows ? batchEditors.renderBatchCommonPropertyPanel() : (<div className="empty-state compact">
                        <FileJson size={24}/>
                        <p>当前选中的图元没有可批量修改的共同属性。</p>
                      </div>)}
                  </div>) : inspectorSelectedNode ? (<div className="graph-param-table-wrap" data-ui-content="module.rightPanel.graphGraphics">
                  <table className="param-table">
                  <tbody>
                    <tr>
                      {batchEditors.renderChineseParamHeader("graph_id", "ID")}
                      <td>
                        <span
                          className="id-copy-cell"
                          title="点击复制 ID"
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            navigator.clipboard.writeText(inspectorGraphId).then(() => {
                              const toast = document.createElement("span");
                              toast.className = "id-copy-toast";
                              toast.textContent = "已复制";
                              toast.style.position = "fixed";
                              toast.style.left = (rect.left + rect.width / 2) + "px";
                              toast.style.top = (rect.top + rect.height / 2) + "px";
                              document.body.appendChild(toast);
                              setTimeout(() => toast.remove(), 1000);
                            });
                          }}
                        >{inspectorGraphId}</span>
                      </td>
                    </tr>
                    <tr>
                      {batchEditors.renderChineseParamHeader("graph_x", "X坐标")}
                      <td><InlineEditableValue type="number" value={Math.round(inspectorSelectedNode.position.x)} displayValue={formatAtMostThreeDecimals(String(Math.round(inspectorSelectedNode.position.x)))}  onCommit={(nextValue) => updateSelectedNode({ position: { ...inspectorSelectedNode.position, x: Number(nextValue) } })}/></td>
                    </tr>
                    <tr>
                      {batchEditors.renderChineseParamHeader("graph_y", "Y坐标")}
                      <td><InlineEditableValue type="number" value={Math.round(inspectorSelectedNode.position.y)} displayValue={formatAtMostThreeDecimals(String(Math.round(inspectorSelectedNode.position.y)))}  onCommit={(nextValue) => updateSelectedNode({ position: { ...inspectorSelectedNode.position, y: Number(nextValue) } })}/></td>
                    </tr>
                    {isStaticBoxLikeNode(inspectorSelectedNode) && (<>
                        <tr>
                          {batchEditors.renderChineseParamHeader("staticWidth", "宽度")}
                          <td>
                            <InlineEditableValue type="number" min="4" max={MAX_CANVAS_WIDTH} step="1" value={Math.round(inspectorSelectedNode.size.width * 10) / 10} displayValue={formatAtMostThreeDecimals(String(Math.round(inspectorSelectedNode.size.width * 10) / 10))}  onCommit={(nextValue) => {
                            const width = normalizeStaticBoxDimension(Number(nextValue), inspectorSelectedNode.size.width, MAX_CANVAS_WIDTH);
                            updateSelectedNode({ size: { ...inspectorSelectedNode.size, width: width } });
                        }}/>
                          </td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("staticHeight", "高度")}
                          <td>
                            <InlineEditableValue type="number" min="4" max={MAX_CANVAS_HEIGHT} step="1" value={Math.round(inspectorSelectedNode.size.height * 10) / 10} displayValue={formatAtMostThreeDecimals(String(Math.round(inspectorSelectedNode.size.height * 10) / 10))}  onCommit={(nextValue) => {
                            const height = normalizeStaticBoxDimension(Number(nextValue), inspectorSelectedNode.size.height, MAX_CANVAS_HEIGHT);
                            updateSelectedNode({ size: { ...inspectorSelectedNode.size, height: height } });
                        }}/>
                          </td>
                        </tr>
                      </>)}
                    <tr>
                      {batchEditors.renderChineseParamHeader("rotation")}
                      <td><InlineEditableValue type="number" value={inspectorSelectedNode.rotation} displayValue={formatAtMostThreeDecimals(String(inspectorSelectedNode.rotation))}  onCommit={(nextValue) => updateSelectedNode({ rotation: Number(nextValue) })}/></td>
                    </tr>
                    <tr>
                      {batchEditors.renderChineseParamHeader("scaleX")}
                      <td><InlineEditableValue type="number" step="0.1" value={formatInspectorScaleValue(getNodeScaleX(inspectorSelectedNode))} displayValue={formatAtMostThreeDecimals(formatInspectorScaleValue(getNodeScaleX(inspectorSelectedNode)))}  onCommit={(nextValue) => {
                        const scaleX = normalizeScale(Number(nextValue), getNodeScaleX(inspectorSelectedNode));
                        const nextScaleY = selectedNodeAllowsIndependentScale
                            ? getNodeScaleY(inspectorSelectedNode)
                            : scaleX;
                        updateSelectedNode({ scale: Math.max(Math.abs(scaleX), Math.abs(nextScaleY)), scaleX, scaleY: nextScaleY });
                    }}/></td>
                    </tr>
                    <tr>
                      {batchEditors.renderChineseParamHeader("scaleY")}
                      <td><InlineEditableValue type="number" step="0.1" value={selectedNodeAllowsIndependentScale ? formatInspectorScaleValue(getNodeScaleY(inspectorSelectedNode)) : formatInspectorScaleValue(getNodeScaleX(inspectorSelectedNode))} displayValue={formatAtMostThreeDecimals(selectedNodeAllowsIndependentScale ? formatInspectorScaleValue(getNodeScaleY(inspectorSelectedNode)) : formatInspectorScaleValue(getNodeScaleX(inspectorSelectedNode)))} disabled={!selectedNodeAllowsIndependentScale} title={!selectedNodeAllowsIndependentScale ? "当前图元不允许变形，纵向倍率跟随横向倍率" : undefined} onCommit={(nextValue) => {
                        const scaleY = normalizeScale(Number(nextValue), getNodeScaleY(inspectorSelectedNode));
                        const scaleX = getNodeScaleX(inspectorSelectedNode);
                        updateSelectedNode({ scale: Math.max(Math.abs(scaleX), Math.abs(scaleY)), scaleX, scaleY });
                    }}/></td>
                    </tr>
                    <tr>
                      {batchEditors.renderChineseParamHeader("layerId", "所属图层")}
                      <td>
                        <InlineEditableValue
                          value={inspectorSelectedNode.layerId ?? DEFAULT_MODEL_LAYER_ID}

                          options={layers.map((layer: ModelLayer) => ({ value: layer.id, label: layer.name }))}
                          displayValue={layers.find((layer: ModelLayer) => layer.id === (inspectorSelectedNode.layerId ?? DEFAULT_MODEL_LAYER_ID))?.name ?? inspectorSelectedNode.layerId ?? DEFAULT_MODEL_LAYER_ID}
                          onCommit={(value: string) => updateSelectedNode({ layerId: value })}
                        />
                      </td>
                    </tr>
                    {!__appScope.isStaticGraphicNode(inspectorSelectedNode) && (<>
                        <tr>
                          {batchEditors.renderChineseParamHeader("_labelDisplayMode")}
                          <td>
                            <InlineEditableValue
                              value={nodeLabelDisplayMode(inspectorSelectedNode)}

                              displayValue={{ always: "始终显示", hidden: "始终隐藏", follow: "跟随显示" }[nodeLabelDisplayMode(inspectorSelectedNode) as "always" | "hidden" | "follow"] ?? nodeLabelDisplayMode(inspectorSelectedNode)}
                              options={[
                                { value: "always", label: "始终显示" },
                                { value: "hidden", label: "始终隐藏" },
                                { value: "follow", label: "跟随显示" }
                              ]}
                              onCommit={(value: string) => updateParam("_labelDisplayMode", value)}
                            />
                          </td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("_labelText")}
                          <td>
                            <InlineEditableValue value={inspectorSelectedNode.params._labelText ?? inspectorSelectedNode.name} displayValue={inspectorSelectedNode.params._labelText ?? inspectorSelectedNode.name}  onCommit={(nextValue) => updateParam("_labelText", nextValue)}/>
                          </td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("_labelColor")}
                          <td>{batchEditors.renderColorEditor("_labelColor", inspectorSelectedNode.params._labelColor || "#334155", "#334155")}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("_labelFontFamily")}
                          <td>{batchEditors.renderParamEditor("_labelFontFamily", inspectorSelectedNode.params._labelFontFamily || "Arial", false)}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("_labelFontSize")}
                          <td>
                            <InlineEditableValue type="number" min="6" max="96" value={inspectorSelectedNode.params._labelFontSize || String(DEFAULT_DEVICE_LABEL_FONT_SIZE)} displayValue={formatAtMostThreeDecimals(inspectorSelectedNode.params._labelFontSize || String(DEFAULT_DEVICE_LABEL_FONT_SIZE))}  onCommit={(nextValue) => updateParam("_labelFontSize", nextValue)}/>
                          </td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("_labelRotation")}
                          <td>
                            <InlineEditableValue
                              value={String(normalizeNodeLabelRotation(inspectorSelectedNode.params._labelRotation))}

                              displayValue={`${normalizeNodeLabelRotation(inspectorSelectedNode.params._labelRotation)} ${[0, 180].includes(normalizeNodeLabelRotation(inspectorSelectedNode.params._labelRotation)) ? "横排" : "纵排"}`}
                              options={[
                                { value: "0", label: "0° 横排" },
                                { value: "90", label: "90° 纵排" },
                                { value: "180", label: "180° 横排" },
                                { value: "270", label: "270° 纵排" }
                              ]}
                              onCommit={(value: string) => updateParam("_labelRotation", String(normalizeNodeLabelRotation(value)))}
                            />
                          </td>
                        </tr>
                        <tr>
                          <th>标识样式</th>
                          <td>
                            <div className="device-label-style-actions">
                              <TextStyleToggleButton active={(inspectorSelectedNode.params._labelFontWeight || "500") !== "400"} label="标识加粗" onClick={() => updateParam("_labelFontWeight", (inspectorSelectedNode.params._labelFontWeight || "500") !== "400" ? "400" : "700")}>
                                <Bold aria-hidden="true"/>
                              </TextStyleToggleButton>
                              <TextStyleToggleButton active={(inspectorSelectedNode.params._labelFontStyle || "normal") === "italic"} label="标识斜体" onClick={() => updateParam("_labelFontStyle", (inspectorSelectedNode.params._labelFontStyle || "normal") === "italic" ? "normal" : "italic")}>
                                <Italic aria-hidden="true"/>
                              </TextStyleToggleButton>
                              <TextStyleToggleButton active={(inspectorSelectedNode.params._labelTextDecoration || "none") === "underline"} label="标识下划线" onClick={() => updateParam("_labelTextDecoration", (inspectorSelectedNode.params._labelTextDecoration || "none") === "underline" ? "none" : "underline")}>
                                <Underline aria-hidden="true"/>
                              </TextStyleToggleButton>
                            </div>
                          </td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("_labelTextAnchor")}
                          <td>
                            <InlineEditableValue
                              value={nodeLabelTextAnchor(inspectorSelectedNode)}

                              displayValue={{ start: "左对齐", middle: "居中", end: "右对齐" }[nodeLabelTextAnchor(inspectorSelectedNode) as "start" | "middle" | "end"] ?? nodeLabelTextAnchor(inspectorSelectedNode)}
                              options={[
                                { value: "start", label: "左对齐" },
                                { value: "middle", label: "居中" },
                                { value: "end", label: "右对齐" }
                              ]}
                              onCommit={(value: string) => updateParam("_labelTextAnchor", value)}
                            />
                          </td>
                        </tr>
                        {(() => {
                          const labelOffset = nodeLabelOffset(inspectorSelectedNode);
                          const labelScale = nodeLabelOffsetScale(inspectorSelectedNode);
                          const displayLabelX = Math.round(labelOffset.x * labelScale.x * 10) / 10;
                          const displayLabelY = Math.round(labelOffset.y * labelScale.y * 10) / 10;
                          const commitLabelAxis = (key: "_labelX" | "_labelY", scale: number, nextValue: string) => {
                            const trimmed = nextValue.trim();
                            if (!trimmed) {
                              updateParam(key, "");
                              return;
                            }
                            const parsed = Number(trimmed);
                            if (!Number.isFinite(parsed)) {
                              updateParam(key, nextValue);
                              return;
                            }
                            const localValue = Math.round((parsed / (scale || 1)) * 10) / 10;
                            updateParam(key, String(localValue));
                          };
                          return (
                            <>
                              <tr>
                                {batchEditors.renderChineseParamHeader("_labelX")}
                                <td>
                                  <InlineEditableValue
                                    type="number"
                                    step="0.1"
                                    value={displayLabelX}
                                    displayValue={formatAtMostThreeDecimals(String(displayLabelX))}
                                    onCommit={(nextValue) => commitLabelAxis("_labelX", labelScale.x, nextValue)}
                                  />
                                </td>
                              </tr>
                              <tr>
                                {batchEditors.renderChineseParamHeader("_labelY")}
                                <td>
                                  <InlineEditableValue
                                    type="number"
                                    step="0.1"
                                    value={displayLabelY}
                                    displayValue={formatAtMostThreeDecimals(String(displayLabelY))}
                                    onCommit={(nextValue) => commitLabelAxis("_labelY", labelScale.y, nextValue)}
                                  />
                                </td>
                              </tr>
                            </>
                          );
                        })()}
                        <tr>
                          {batchEditors.renderChineseParamHeader("terminalCount")}
                          <td>
                            <span className="graph-readonly-value" title={isBusNode(inspectorSelectedNode) ? "母线端子数量由已连接联络线端点数自动生成" : "端子数量由元件定义决定"}>
                              {inspectorSelectedNode.terminals.length}
                            </span>
                          </td>
                        </tr>
                        {!isBusNode(inspectorSelectedNode) &&
                          !isRoutableLineDeviceKind(inspectorSelectedNode.kind) &&
                          inspectorSelectedNode.terminals.length === 1 && (() => {
                            const soleTerminal = inspectorSelectedNode.terminals[0];
                            const currentSide = singleTerminalCanvasSide(inspectorSelectedNode, soleTerminal.anchor);
                            return (
                              <tr>
                                <th>端子方位</th>
                                <td>
                                  <Segmented
                                    size="small"
                                    block
                                    value={currentSide}
                                    options={[
                                      { label: "上", value: "top" },
                                      { label: "下", value: "bottom" },
                                      { label: "左", value: "left" },
                                      { label: "右", value: "right" }
                                    ]}
                                    onChange={(nextValue) => {
                                      const side = nextValue as SingleTerminalCanvasSide;
                                      const nextAnchor = singleTerminalAnchorForCanvasSide(inspectorSelectedNode, side);
                                      const curPoint = getTerminalPoint(inspectorSelectedNode, soleTerminal.id);
                                      pushUndoSnapshot();
                                      __appScope.patchSingleTerminalAnchorFromPoint(
                                        inspectorSelectedNode.id,
                                        soleTerminal.id,
                                        curPoint,
                                        curPoint,
                                        { explicitAnchor: nextAnchor }
                                      );
                                    }}
                                  />
                                </td>
                              </tr>
                            );
                          })()}
                      </>)}
                    {__appScope.isStaticGraphicNode(inspectorSelectedNode) && (<>
                        <tr>
                          {batchEditors.renderChineseParamHeader(STATIC_ROUTE_AVOIDANCE_PARAM)}
                          <td>
                            <InlineEditableValue
                              value={staticNodeParticipatesInRoutingAvoidance(inspectorSelectedNode) ? "1" : "0"}

                              displayValue={staticNodeParticipatesInRoutingAvoidance(inspectorSelectedNode) ? "参与" : "不参与"}
                              options={[
                                { value: "1", label: "参与" },
                                { value: "0", label: "不参与" }
                              ]}
                              onCommit={(value: string) => updateParam(STATIC_ROUTE_AVOIDANCE_PARAM, value)}
                            />
                          </td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("text")}
                          <td><InlineEditableValue multiline rows={4} value={inspectorSelectedNode.params.text || ""} displayValue={inspectorSelectedNode.params.text || ""}  onCommit={(nextValue) => updateParam("text", nextValue)}/></td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("fontFamily")}
                          <td>{batchEditors.renderParamEditor("fontFamily", inspectorSelectedNode.params.fontFamily || "Arial", false)}</td>
                        </tr>
                        <tr>
                          <th title="fontSize">字体大小（100%）</th>
                          <td><InlineEditableValue type="number" min="8" max="160" value={inspectorSelectedNode.params.fontSize || "24"} displayValue={formatAtMostThreeDecimals(inspectorSelectedNode.params.fontSize || "24")}  onCommit={(nextValue) => updateParam("fontSize", nextValue)}/></td>
                        </tr>
                        <tr>
                          <th>文字样式</th>
                          <td>
                            <div className="text-style-actions">
                              <TextStyleToggleButton active={(inspectorSelectedNode.params.fontWeight || "400") !== "400"} label="加粗" onClick={() => updateParam("fontWeight", (inspectorSelectedNode.params.fontWeight || "400") !== "400" ? "400" : "700")}>
                                <Bold aria-hidden="true"/>
                              </TextStyleToggleButton>
                              <TextStyleToggleButton active={(inspectorSelectedNode.params.fontStyle || "normal") === "italic"} label="斜体" onClick={() => updateParam("fontStyle", (inspectorSelectedNode.params.fontStyle || "normal") === "italic" ? "normal" : "italic")}>
                                <Italic aria-hidden="true"/>
                              </TextStyleToggleButton>
                              <TextStyleToggleButton active={(inspectorSelectedNode.params.textDecoration || "none") === "underline"} label="下划线" onClick={() => updateParam("textDecoration", (inspectorSelectedNode.params.textDecoration || "none") === "underline" ? "none" : "underline")}>
                                <Underline aria-hidden="true"/>
                              </TextStyleToggleButton>
                            </div>
                          </td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("fillColor")}
                          <td>{batchEditors.renderColorEditor("fillColor", inspectorSelectedNode.params.fillColor || "transparent", "#ffffff")}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("strokeColor")}
                          <td>{batchEditors.renderColorEditor("strokeColor", inspectorSelectedNode.params.strokeColor || "transparent", "#334155")}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("textColor")}
                          <td>{batchEditors.renderColorEditor("textColor", inspectorSelectedNode.params.textColor || "#111827", "#111827")}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("lineWidth")}
                          <td><InlineEditableValue type="number" min="0" max="20" value={inspectorSelectedNode.params.lineWidth || "2"} displayValue={formatAtMostThreeDecimals(inspectorSelectedNode.params.lineWidth || "2")}  onCommit={(nextValue) => updateParam("lineWidth", nextValue)}/></td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("strokeStyle")}
                          <td>{batchEditors.renderParamEditor("strokeStyle", inspectorSelectedNode.params.strokeStyle || "solid", false)}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("cornerRadius")}
                          <td><InlineEditableValue type="number" min="0" max="999" value={inspectorSelectedNode.params.cornerRadius || "8"} displayValue={formatAtMostThreeDecimals(inspectorSelectedNode.params.cornerRadius || "8")}  onCommit={(nextValue) => updateParam("cornerRadius", nextValue)}/></td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("accentColor")}
                          <td>{batchEditors.renderColorEditor("accentColor", inspectorSelectedNode.params.accentColor || "#2563eb", "#2563eb")}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("shadowEnabled")}
                          <td>{batchEditors.renderParamEditor("shadowEnabled", inspectorSelectedNode.params.shadowEnabled || "0", false)}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("padding")}
                          <td><InlineEditableValue type="number" min="0" max="120" value={inspectorSelectedNode.params.padding || "12"} displayValue={formatAtMostThreeDecimals(inspectorSelectedNode.params.padding || "12")}  onCommit={(nextValue) => updateParam("padding", nextValue)}/></td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("textAlign")}
                          <td>{batchEditors.renderParamEditor("textAlign", inspectorSelectedNode.params.textAlign || "center", false)}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("verticalAlign")}
                          <td>{batchEditors.renderParamEditor("verticalAlign", inspectorSelectedNode.params.verticalAlign || "middle", false)}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("markerStart")}
                          <td>{batchEditors.renderParamEditor("markerStart", inspectorSelectedNode.params.markerStart || "none", false)}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("markerEnd")}
                          <td>{batchEditors.renderParamEditor("markerEnd", inspectorSelectedNode.params.markerEnd || "none", false)}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("arrowSize")}
                          <td><InlineEditableValue type="number" min="4" max="80" value={inspectorSelectedNode.params.arrowSize || "10"} displayValue={formatAtMostThreeDecimals(inspectorSelectedNode.params.arrowSize || "10")}  onCommit={(nextValue) => updateParam("arrowSize", nextValue)}/></td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("handleColor")}
                          <td>{batchEditors.renderColorEditor("handleColor", inspectorSelectedNode.params.handleColor || "#2563eb", "#2563eb")}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("handleSize")}
                          <td><InlineEditableValue type="number" min="3" max="40" value={inspectorSelectedNode.params.handleSize || "8"} displayValue={formatAtMostThreeDecimals(inspectorSelectedNode.params.handleSize || "8")}  onCommit={(nextValue) => updateParam("handleSize", nextValue)}/></td>
                        </tr>
                        {batchEditors.renderStaticButtonActionEditor(inspectorSelectedNode)}
                        <tr>
                          {batchEditors.renderChineseParamHeader("backgroundImage")}
                          <td>
                            <div className="image-field-actions">
                            <span className="inline-property-value read-only">{inspectorSelectedNode.params.backgroundImage ? "已设置" : "未设置"}</span>
                              <button type="button" onClick={() => setImageTarget({ kind: "node", nodeId: inspectorSelectedNode.id })}>选择</button>
                              <button type="button" onClick={() => clearSelectedImageForNode(inspectorSelectedNode.id, "background")} disabled={!inspectorSelectedNode.params.backgroundImage}>清除</button>
                            </div>
                          </td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("backgroundImageFit")}
                          <td>
                            <InlineEditableValue
                              value={normalizeImageFitMode(inspectorSelectedNode.params.backgroundImageFit)}

                              displayValue={IMAGE_FIT_MODE_OPTIONS.find((option: { value: string; label: string }) => option.value === normalizeImageFitMode(inspectorSelectedNode.params.backgroundImageFit))?.label ?? normalizeImageFitMode(inspectorSelectedNode.params.backgroundImageFit)}
                              options={IMAGE_FIT_MODE_OPTIONS.map((option: { value: string; label: string }) => ({ value: option.value, label: option.label }))}
                              onCommit={(value: string) => updateParam("backgroundImageFit", value)}
                            />
                          </td>
                        </tr>
                      </>)}
                    {!__appScope.isStaticGraphicNode(inspectorSelectedNode) && (<>
                        <tr>
                          {batchEditors.renderChineseParamHeader("foregroundColor")}
                          <td>{batchEditors.renderColorEditor("foregroundColor", inspectorSelectedNode.params.foregroundColor || "", terminalColor(inspectorSelectedNode.terminals[0]?.type, colorPalette))}</td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("foregroundImage")}
                          <td>
                            <div className="image-field-actions">
                            <span className="inline-property-value read-only">{inspectorSelectedNode.params.foregroundImage ? "已设置" : "未设置"}</span>
                              <button type="button" onClick={() => setImageTarget({ kind: "nodeForeground", nodeId: inspectorSelectedNode.id })}>选择</button>
                              <button type="button" onClick={() => clearSelectedImageForNode(inspectorSelectedNode.id, "foreground")} disabled={!inspectorSelectedNode.params.foregroundImage}>清除</button>
                            </div>
                          </td>
                        </tr>
                        <tr>
                          {batchEditors.renderChineseParamHeader("foregroundImageFit")}
                          <td>
                            <InlineEditableValue
                              value={normalizeImageFitMode(inspectorSelectedNode.params.foregroundImageFit)}

                              displayValue={IMAGE_FIT_MODE_OPTIONS.find((option: { value: string; label: string }) => option.value === normalizeImageFitMode(inspectorSelectedNode.params.foregroundImageFit))?.label ?? normalizeImageFitMode(inspectorSelectedNode.params.foregroundImageFit)}
                              options={IMAGE_FIT_MODE_OPTIONS.map((option: { value: string; label: string }) => ({ value: option.value, label: option.label }))}
                              onCommit={(value: string) => updateParam("foregroundImageFit", value)}
                            />
                          </td>
                        </tr>
                      </>)}
                    </tbody>
                  </table>
                  </div>) : (<div className="empty-state compact">
                    <FileJson size={24}/>
                    <p>当前没有被选中图元。</p>
                  </div>)}
              </div>);
        })()) : inspectorTabShowsDevicePanel(inspectorTab, Boolean(inspectorSelectedNode)) ? (<div className="device-param-stack" data-ui-content="module.rightPanel.deviceModel">
                {!__appScope.isStaticGraphicNode(inspectorSelectedNode) && (<div className="device-info-tabs" role="tablist" aria-label="图元属性分类">
                    <button type="button" data-ui-content="module.rightPanel.graphGraphics" className="" onClick={() => setInspectorTab("graph")} role="tab" aria-selected={false}>
                      图形
                    </button>
                    <button type="button" data-ui-content="module.rightPanel.graphModel" className={selectedDeviceInfoView === "model" ? "active" : ""} onClick={() => setSelectedDeviceInfoView("model")} role="tab" aria-selected={selectedDeviceInfoView === "model"}>
                      模型
                    </button>
                    <button type="button" data-ui-content="module.rightPanel.graphMeasurement" className={selectedDeviceInfoView === "measurement" ? "active" : ""} onClick={() => setSelectedDeviceInfoView("measurement")} role="tab" aria-selected={selectedDeviceInfoView === "measurement"}>
                      量测
                    </button>
                  </div>)}
                <div className="device-param-scroll-area">
                {selectedDeviceInfoView === "measurement" && !__appScope.isStaticGraphicNode(inspectorSelectedNode) ? (<div data-ui-content="module.rightPanel.deviceMeasurement">{renderSelectedNodeMeasurementTable(inspectorSelectedNode)}</div>) : (<>
                    {selectedContainerParameterViews.length > 0 && (<div className="container-param-tabs" role="tablist" aria-label="容器设备参数切换">
                        {selectedContainerParameterViews.map((view: ContainerDeviceParameterView) => (<button key={view.id} type="button" className={selectedContainerParameterView?.id === view.id ? "active" : ""} onClick={() => setContainerParamViewId(view.id)}>
                            {view.label}
                          </button>))}
                      </div>)}
                    {selectedContainerParameterView ? (<table className="param-table">
                        <tbody>
                          {(() => {
                        const paramRows = selectedContainerParameterView.rows;
                        // 「所属容器」行位先定后渲染:有 parent 行(标签经 PARAM_LABELS 显示为「所属模型」)则紧随其后,
                        // 没有(如定义被清空)才回落表顶 —— 一次定位,不在 JSX 里既扫 some 又在循环里判等
                        const containerRowIndex = paramRows.findIndex((row: ContainerDeviceParameterViewRow) => row.key === "parent");
                        return <>
                          {containerRowIndex < 0 ? renderContainerRow() : null}
                          {paramRows.map((row: ContainerDeviceParameterViewRow, rowIndex: number) => {
                        const componentLibrary = resolveContainerParameterViewComponentLibrary(
                          inspectorSelectedNode,
                          selectedContainerParameterView
                        );
                        const rawValue = String(row.value ?? "");
                        const displayValue = formatInspectorDisplayValue(row.key, rawValue);
                        const optionConfig = enumSelectOptionsWithCurrentValue(paramOptionsForSection(row.key, componentLibrary), rawValue);
                        const options = optionConfig.options;
                        const hasVoltageParam = selectedContainerParameterView.rows.some((candidate: ContainerDeviceParameterViewRow) => VOLTAGE_BASE_PARAM_KEYS.has(candidate.key));
                        const rowModified = row.key === "name"
                          ? isInspectorParamModified("name", inspectorSelectedNode.name)
                          : row.paramKey
                            // definition 实参留空：viewRow()（model.ts:7377）构造行时**不**写入
                            // definition 字段，row.definition 恒为 undefined，故与原来的
                            // isInspectorParamModified(row.paramKey, rawValue, row.definition)
                            // 逐字等价。让 viewRow 带上定义会改变「已修改」标记的判定，属行为变更，未做。
                            ? isInspectorParamModified(row.paramKey, rawValue)
                            : false;
                        const rowElement = row.key === "name" && selectedContainerParameterView.kind === "container" ? (<td><InlineEditableValue value={inspectorSelectedNode.name} displayValue={inspectorSelectedNode.name} modified={rowModified}  onCommit={(nextValue) => updateSelectedNode({ name: nextValue })}/></td>) : row.readonly || !row.paramKey ? (<td><span className={`inline-property-value read-only${rowModified ? " modified" : ""}`} data-modified={rowModified ? "true" : undefined}>{displayValue || "\u00a0"}</span></td>) : options ? (<td><InlineEditableValue value={rawValue} displayValue={options.find((option: string) => option === rawValue) ?? displayValue} options={options.map((option: string) => ({ value: option, label: option === optionConfig.invalidValue ? invalidEnumOptionLabel(option) : option, disabled: option === optionConfig.invalidValue }))} modified={rowModified}  onCommit={(value: string) => updateParam(row.paramKey!, value)}/></td>) : (<td><InlineEditableValue value={rawValue} displayValue={displayValue} modified={rowModified}  onCommit={(nextValue) => updateParam(row.paramKey!, nextValue)}/></td>);
                        const rowFragment = (<tr key={row.key}>{batchEditors.renderParamHeader(row.key, row.label, PARAM_LABELS[row.key] ?? row.label)}{rowElement}</tr>);
                        const containerRowAfter = rowIndex === containerRowIndex ? renderContainerRow() : null;
                        if (row.key === "name" && !hasVoltageParam) {
                          return <Fragment key={row.key}>{rowFragment}{renderVoltageBaseRows()}{containerRowAfter}</Fragment>;
                        }
                        return <Fragment key={row.key}>{rowFragment}{containerRowAfter}</Fragment>;
                    })}
                        </>;
                    })()}
                        </tbody>
                      </table>) : (<table className="param-table">
                        <tbody>
                          {renderContainerGatewayRows()}
                          {(() => {
                        const isContainerNodeSelected = isContainerNode(inspectorSelectedNode); // 容器判据取一次,下面两处共用
                        const eKeys = getEParameterKeys(inspectorSelectedNode.kind, inspectorSelectedNode.params);
                        const customDefinitions = parseCustomDefinitions(inspectorSelectedNode.params);
                        const selectedTemplate = libraryTemplates.find((template: DeviceTemplate) => template.kind === inspectorSelectedNode.kind);
                        const definitionGroups = resolveDeviceModelPanelDefinitionGroups(
                          selectedTemplate,
                          libraryTemplates,
                          customComponentLibraries,
                          deviceDefinitionOverrides
                        );
                        const panelDefinitions = definitionGroups
                          ? [...definitionGroups.baseDefinitions, ...definitionGroups.derivedDefinitions]
                          : customDefinitions;
                        // 容器:剔除 is_gateway/bound_device_idx 两行(无人读取或与容器专用行重复,见 CONTAINER_EXCLUDED_E_PARAM_KEYS);
                        // dev_type 行保留 —— 与容器段导出同值(显示元件英文名 ac-vpp-box 等,非段名 ACContainer)
                        const keys = resolveContainerModelPanelParamKeys(resolveDeviceModelPanelParameterKeys(
                            eKeys,
                            customDefinitions,
                            Object.keys(inspectorSelectedNode.params).filter((key) => !key.startsWith("_") && key !== "is_container" && key !== ALLOW_RESIZE_TRANSFORM_PARAM),
                            definitionGroups
                        ), isContainerNodeSelected);
                        // 「所属容器」行位先定后渲染(同上,通用参数表):一次定位,不在 JSX 里既扫 includes 又在循环里判等
                        const containerRowIndex = keys.findIndex((key) => key === "parent");
                        const keyRows = keys.map((key, keyIndex) => {
                            const definition = panelDefinitions.find((item: DeviceParameterDefinition) => item.enName === key);
                            const resolvedValue = key === "name"
                              ? inspectorSelectedNode.name
                              : key === "dev_type"
                                ? resolveDeviceModelPanelDevType(inspectorSelectedNode.kind, inspectorSelectedNode.params)
                                : eKeys.length > 0
                                  ? getEParamValue(key, inspectorSelectedNode)
                                  : inspectorSelectedNode.params[key] ?? "";
                            const value = key !== "name" && key !== "dev_type" &&
                              !Object.prototype.hasOwnProperty.call(inspectorSelectedNode.params, key) &&
                              resolvedValue === ""
                                ? definition?.typicalValue ?? ""
                                : resolvedValue;
                            const rawValue = String(value ?? "");
                            const displayValue = formatInspectorDisplayValue(key, rawValue);
                            const readonly = READONLY_E_PARAM_KEYS.has(key) || batchEditors.definitionMakesValueReadonly(definition);
                            const modified = isInspectorParamModified(key, rawValue, definition);
                            // 容器「设备类型」行:中文下拉选 kind(提交即切 node.kind);普通设备仍走原编辑器
                            const isContainerDevTypeRow = isContainerNodeSelected && key === "dev_type";
                            const inputElement = key === "name" ? (<InlineEditableValue value={inspectorSelectedNode.name} displayValue={inspectorSelectedNode.name} modified={modified}  onCommit={(nextValue) => updateSelectedNode({ name: nextValue })}/>) : isContainerDevTypeRow ? (<ContainerKindSelectValue kind={rawValue} modified={modified}  onCommitKind={(nextKind) => updateSelectedNode({ kind: nextKind })}/>) : readonly ? (<span className={`inline-property-value read-only${modified ? " modified" : ""}`} data-modified={modified ? "true" : undefined}>{displayValue || "\u00a0"}</span>) : batchEditors.renderParamEditor(key, rawValue, false, definition, undefined, modified);
                            const hasVoltageParam = keys.some((candidate) => VOLTAGE_BASE_PARAM_KEYS.has(candidate));
                            const rowFragment = (<tr key={key}>
                                  {batchEditors.renderParamHeader(key, key, definition?.cnName === key ? PARAM_LABELS[key] ?? key : (definition?.cnName ?? PARAM_LABELS[key] ?? key))}
                                  <td>
                                    {inputElement}
                                  </td>
                                </tr>);
                            const containerRowAfter = keyIndex === containerRowIndex ? renderContainerRow() : null;
                            if (key === "name" && !hasVoltageParam) {
                              return <Fragment key={key}>{rowFragment}{renderVoltageBaseRows()}{containerRowAfter}</Fragment>;
                            }
                            return <Fragment key={key}>{rowFragment}{containerRowAfter}</Fragment>;
                        });
                        // keys 里没有 parent 行(如定义被清空)时,「所属容器」行回落渲染到表顶,避免整行消失
                        return (<>
                          {containerRowIndex < 0 ? renderContainerRow() : null}
                          {keyRows}
                        </>);
                    })()}
                        </tbody>
                      </table>)}
                  </>)}
                </div>
              </div>) : inspectorTab === "device" ? (<div className="empty-state">
                <FileJson size={28}/>
                <p>选择画布设备后，可切换查看图形、模型和量测。</p>
              </div>) : null}
            {singleSelectedDeviceForInspector && inspectorSelectedNode && inspectorTab === "graph" && (<div className="topology-card">
                <span>连接度</span>
                <strong>{inspectorTopologyEntry?.degree ?? 0}</strong>
                <small>
                  {(inspectorTopologyEntry?.neighbors ?? [])
                .map((id: string) => nodeById.get(id)?.name)
                .filter(Boolean)
                .join("、") || "暂无相邻元件"}
                </small>
              </div>)}
          </div>) : inspectorSelectedEdge ? (<div className="form-stack">
            <div className="topology-card">
              <span>联络线</span>
              <strong>{inspectorSelectedEdge.id}</strong>
              <small>
                {(nodeById.get(inspectorSelectedEdge.sourceId)?.name ?? "未知设备") +
            " -> " +
            (nodeById.get(inspectorSelectedEdge.targetId)?.name ?? "未知设备")}
              </small>
            </div>
            <div className="empty-state">
              <Cable size={28}/>
              <p>拖拽线两端的圆形控制点到其他同类型端子，可调整联络线首端或末端。</p>
            </div>
          </div>) : (<div className="empty-state">
            <Save size={28}/>
            <p>从左侧拖入元件，或使用联络线模式点击两个元件建立拓扑关系。</p>
          </div>)}
      </aside>
      </div>
  );
}
