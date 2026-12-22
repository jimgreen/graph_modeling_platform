// swigger 控制台写操作程序化方法工厂。
// 与 UI 写方法隔离：参数显式传入，复用底层 setter，绕过 prompt/alert/draft/editMode。
// 经 WS control 指令调用（App.tsx commandHandler 分发）。
import { containerCanNest, containerContains, createDefaultNode, DEVICE_LIBRARY_BY_KIND, deleteNodesWithConnectedEdges, isContainerKind, modelAssociationModelIdLocked, modelAssociationModelIdLockMessage, modelAssociationProjectIndexesForSchemes, syncedSwitchStatusPatch } from "../model";
import { runTopologyOperation } from "../topology-operation";
import { commitContainerMembership, containerDecisionNodeUpdates, enforceContainerMembership, finalizeContainerAfterNodeDeletion, normalizeInboundContainerNode, withNodeUpdates } from "../acContainer";
import { createCanvasGroupFromSelection, removeGraphicsFromGroups } from "../selectionActions";
import { expandGlobalBoundaryDeletionNodeIds } from "../global-lines";
import { switchToSpace } from "../spaceSwitch";
import { findSavedProjectByIndex } from "../workspaceUrl";
import { findSavedProjectRecordInSchemes } from "../model-routing";
import { modelTrace } from "../modelTrace";

function badRequestError(message: string): any {
  const error: any = new Error(message);
  error.code = "bad-request";
  return error;
}

/**
 * 控制台写口的容器归属校验(单源,in-scope 只有 control 路由会走到这里)。
 * 与 `enforceContainerMembership` 的「发现即断链」是两种口径:那里是**存量清洗**(用户看得见结果),
 * 这里是**写请求** —— 非法必须拒绝整条 patch,静默清洗会让调用方以为写入生效了(astra T11-F1)。
 * 判据与 UI 拖动出口同源:自指 / 悬空父 / 非容器父 / 后代环 / 跨族。
 */
function containerLinkRejection(
  nodes: any[],
  nodeId: string,
  containerId: string | undefined,
  nodeKind: string
): string | null {
  if (!containerId) return null;
  if (containerId === nodeId) return `容器不能归属于自身(${nodeId})`;
  const parent = (nodes ?? []).find((node: any) => node?.id === containerId);
  if (!parent) return `归属容器 ${containerId} 不存在`;
  if (!isContainerKind(parent.kind)) return `归属目标 ${containerId} 不是容器`;
  if (containerContains(nodes, nodeId, containerId)) return `容器 ${containerId} 是 ${nodeId} 的后代,不能互为归属`;
  if (!containerCanNest(parent.kind, nodeKind)) return `不允许跨类型容器嵌套(${parent.kind} ← ${nodeKind})`;
  return null;
}

/** patch.containerId 规范化:null/undefined/空串 = 清除归属,其余非字符串拒绝。 */
function normalizeContainerIdPatch(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "string") throw badRequestError("containerId 须为字符串或 null。");
  const trimmed = value.trim();
  return trimmed || undefined;
}

/**
 * kind 变更的成员侧校验:旧容器改成非容器时其成员会挂到非容器父上,改成不同族容器会让成员跨族。
 * 语义定死为**拒绝**(不静默搬成员/断链):控制台无人可问,调用方得知道这次没改成。
 */
function containerKindChangeRejection(nodes: any[], nodeId: string, nextKind: string): string | null {
  const members = (nodes ?? []).filter((node: any) => node?.id !== nodeId && node?.containerId === nodeId);
  if (members.length === 0) return null;
  if (!isContainerKind(nextKind)) {
    return `图元 ${nodeId} 仍有 ${members.length} 个成员,不能改成非容器类型 ${nextKind}`;
  }
  const illegal = members.find((member: any) => !containerCanNest(nextKind, member.kind));
  if (illegal) return `改成 ${nextKind} 后成员 ${illegal.id}(${illegal.kind})将跨类型嵌套`;
  return null;
}

function normalizeSchemeId(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const numeric = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim()
      ? Number(value.trim())
      : NaN;
  if (!Number.isSafeInteger(numeric) || numeric <= 0) {
    const error: any = new Error("schemeId 必须是正安全整数。");
    error.code = "bad-request";
    throw error;
  }
  return numeric;
}

function findSchemeById(schemes: any[], schemeId: number, parentPath: string[] = []): { scheme: any; path: string[] } | null {
  for (const scheme of Array.isArray(schemes) ? schemes : []) {
    const path = [...parentPath, String(scheme?.name ?? "")];
    const candidateId = scheme?.schemeId ?? Number(scheme?.id);
    if (candidateId === schemeId) return { scheme, path };
    const nested = findSchemeById(scheme?.children, schemeId, path);
    if (nested) return nested;
  }
  return null;
}

function findSchemeByPath(schemes: any[], schemePath: string[]): { scheme: any; path: string[] } | null {
  let level = Array.isArray(schemes) ? schemes : [];
  let scheme: any = null;
  for (const segment of schemePath) {
    scheme = level.find((item: any) => item?.name === segment) ?? null;
    if (!scheme) return null;
    level = scheme.children ?? [];
  }
  return scheme ? { scheme, path: [...schemePath] } : null;
}

function findSchemePathByRecord(schemes: any[], target: any, parentPath: string[] = []): string[] {
  for (const scheme of Array.isArray(schemes) ? schemes : []) {
    const path = [...parentPath, String(scheme?.name ?? "")].filter(Boolean);
    const sameScheme = scheme === target || (
      scheme?.schemeId !== undefined && target?.schemeId !== undefined && scheme.schemeId === target.schemeId
    ) || (scheme?.id && target?.id && scheme.id === target.id);
    if (sameScheme) {
      return path;
    }
    const nested = findSchemePathByRecord(scheme?.children, target, path);
    if (nested.length > 0) {
      return nested;
    }
  }
  return [];
}

// 当前页面拓扑操作：check 只回预览；repair 写当前内存并压入 undo，不自动落盘。
export function createProgrammaticTopologyOperation(
  __appScope: Record<string, any>,
  topologyOperation: typeof runTopologyOperation = runTopologyOperation
) {
  return (mode: "check" | "repair") => {
    const {
      activeProjectKey, activeSchemeKey, edges, modelType, nodes,
      powerUnit, voltageUnit, currentUnit, schemes,
      setNodes, setTopology, setTopologyErrors, setTopologyStatus,
      pushUndoSnapshot, EMPTY_TOPOLOGY, skipNextTopologyStaleRef
    } = __appScope;
    const result = topologyOperation({
      nodes,
      edges,
      modelType,
      powerUnit,
      voltageUnit,
      currentUnit
    }, {
      mode,
      capacityFixScopeKey: `${activeSchemeKey ?? ""}:${activeProjectKey ?? ""}`,
      modelAssociationProjectIndexes: modelAssociationProjectIndexesForSchemes(schemes ?? [])
    });
    if (mode === "repair") {
      if (result.topology) {
        pushUndoSnapshot(true, false, undefined, "拓扑计算");
        skipNextTopologyStaleRef.current = true;
        setNodes(result.nodes);
        setTopology(result.topology);
      } else {
        if (result.corrections.length > 0) {
          pushUndoSnapshot(true, false, undefined, "自动修正设备限值");
          skipNextTopologyStaleRef.current = true;
          setNodes(result.nodes);
        }
        setTopology(EMPTY_TOPOLOGY);
      }
      setTopologyErrors([...result.errors, ...result.warnings]);
      setTopologyStatus({
        state: result.errors.length === 0 && result.warnings.length === 0 ? "success" : "failed",
        message: result.errors.length > 0
          ? `失败，${result.errors.length} 条阻断错误`
          : result.warnings.length > 0
            ? `完成，${result.warnings.length} 条告警`
            : `成功，${result.topologyIslandCount ?? 0} 个拓扑岛`
      });
    }
    return result;
  };
}

// 新增图元：kind 限 DeviceKind 枚举，attrs 从 deviceDefinition 取默认（createDefaultNode 内部完成），
// 调用方可 override（position/params 等）。压 undo 栈（C-5），不落盘（D-3）。
export function createProgrammaticAddDevice(__appScope: Record<string, any>) {
  return (kind: string, x?: number, y?: number, attrs?: Record<string, any>) => {
    const { pushUndoSnapshot, setNodes } = __appScope;
    if (!kind || typeof kind !== "string") {
      const e: any = new Error("kind 必填。");
      e.code = "bad-request";
      throw e;
    }
    if (!DEVICE_LIBRARY_BY_KIND.has(kind)) {
      const e: any = new Error(`未知图元类型：${kind}`);
      e.code = "bad-request";
      throw e;
    }
    const position = { x: Number(x) || 0, y: Number(y) || 0 };
    let node = createDefaultNode(kind as any, position);
    // attrs override：浅合并到节点顶层字段（如 name/rotation/scale/layerId/params）
    if (attrs && typeof attrs === "object") {
      for (const key of Object.keys(attrs)) {
        // kind 由参数给定、归属由落点判定(commitContainerMembership)写 —— attrs 覆盖两者会绕过成员规则,
        // 与 control.device.property.update 走同一拒绝口径(astra T11-F1)
        if (key === "kind" || key === "containerId") {
          throw badRequestError(`attrs 不得覆盖 ${key}：kind 由第一个参数给定,归属由落点判定。`);
        }
        const value = (attrs as any)[key];
        if (key === "params" && node.params && typeof value === "object") {
          (node as any).params = { ...node.params, ...value };
        } else {
          (node as any)[key] = value;
        }
      }
    }
    // 交流容器:几何恒在 size —— attrs 里的 scale 在落图前折算进 size(与 UI/拖角同一出口),
    // 否则第三方传 scale 又会让渲染矩形(size × |scale|)与 eject/入组所用 size 矩形分叉
    node = normalizeInboundContainerNode(node);
    pushUndoSnapshot(true, false, undefined, "添加设备", node.name);
    setNodes((prev: any[]) => {
      // 归属落地:落点在容器矩形内 → 并入该容器(与拖入/粘贴同一出口),容器随成员重算 + 挤出非成员
      const tagged = [...(Array.isArray(prev) ? prev : []), node];
      return commitContainerMembership(tagged, [node.id]);
    });
    return { id: node.id };
  };
}

// 新建方案：name 必填，parentSchemeId 指定时校验同级重名。
// 复用 createSavedScheme/insertChildSavedScheme，绕过 prompt/editMode/落盘（落盘由独立 control.save 指令）。
// 经 WS control.scheme.create 指令调用。
export function createProgrammaticCreateScheme(__appScope: Record<string, any>) {
  return async (name: string, rawParentSchemeId?: number | string) => {
    const { createSavedScheme, findSavedSchemeById, hasSameName, insertChildSavedScheme, savedChildSchemeNames, saveBackendSchemeRecord, schemePathForScheme, schemes, selectSingleScheme, setSchemes } = __appScope;
    if (!name || typeof name !== "string" || !name.trim()) {
      const e: any = new Error("name 必填。");
      e.code = "bad-request";
      throw e;
    }
    const numericParentSchemeId = typeof rawParentSchemeId === "number"
      || (typeof rawParentSchemeId === "string" && /^\s*\d+\s*$/u.test(rawParentSchemeId))
      ? normalizeSchemeId(rawParentSchemeId)
      : null;
    const parentMatch = numericParentSchemeId === null
      ? (typeof rawParentSchemeId === "string" && rawParentSchemeId && typeof findSavedSchemeById === "function"
        ? findSavedSchemeById(schemes, rawParentSchemeId)
        : null)
      : findSchemeById(schemes, numericParentSchemeId)?.scheme ?? null;
    const parentRuntimeId = parentMatch?.id
      ?? (numericParentSchemeId === null && typeof rawParentSchemeId === "string" ? rawParentSchemeId : "");
    if (parentRuntimeId && hasSameName(name, savedChildSchemeNames(schemes, parentRuntimeId))) {
      const e: any = new Error("方案名称重复，无法新建方案。");
      e.code = "bad-request";
      throw e;
    }
    const parentPath = parentRuntimeId ? schemePathForScheme(parentRuntimeId) : [];
    const recordName = name.trim();
    const recordPath = [...parentPath, recordName];
    const receipt = await saveBackendSchemeRecord(recordPath);
    const schemeId = Number(receipt?.schemeId);
    if (!Number.isSafeInteger(schemeId) || schemeId <= 0) {
      const e: any = new Error("后台未返回有效的 schemeId。");
      e.code = "internal";
      throw e;
    }
    const record = { ...createSavedScheme(recordName), id: String(schemeId), schemeId };
    setSchemes((current: any) => insertChildSavedScheme(current, parentRuntimeId, record));
    selectSingleScheme(record.id);
    return { id: record.id, schemeId, name: record.name, path: recordPath };
  };
}

// 新建模型：name/modelType 必填，schemeId 缺省取 schemes[0]。确认后直接落盘，
// 由后台分配全局 idx，再将后台返回的完整记录加入前端方案树。
export function createProgrammaticCreateBlankProject(__appScope: Record<string, any>) {
  return async (
    name: string,
    rawSchemeId?: number | string,
    modelType = "其他",
    content?: { nodes?: unknown[]; edges?: unknown[]; canvasWidth?: number; canvasHeight?: number }
  ) => {
    const { DEFAULT_CANVAS_WIDTH, DEFAULT_CANVAS_HEIGHT, DEFAULT_CANVAS_BACKGROUND, DEFAULT_POWER_UNIT, DEFAULT_VOLTAGE_UNIT, DEFAULT_CURRENT_UNIT, DEFAULT_POWER_BASE_VALUE, MODEL_TYPES, createSavedProject, findSavedSchemeById, hasSameName, requestLoadSavedProject, saveBackendProjectRecord, schemePathForScheme, schemes, selectSingleProject, setSchemes, upsertSavedProjectInScheme } = __appScope;
    if (!name || typeof name !== "string" || !name.trim()) {
      const e: any = new Error("name 必填。");
      e.code = "bad-request";
      throw e;
    }
    const schemeId = normalizeSchemeId(rawSchemeId);
    const numberedScheme = schemeId === null ? null : findSchemeById(schemes, schemeId);
    if (schemeId !== null && !numberedScheme) {
      const e: any = new Error(`方案 ID ${schemeId} 不存在。`);
      e.code = "not-found";
      throw e;
    }
    const targetScheme = numberedScheme?.scheme ?? schemes[0] ?? null;
    if (!targetScheme) {
      const e: any = new Error("无可用方案，请先创建方案");
      e.code = "bad-request";
      throw e;
    }
    if (hasSameName(name, targetScheme.projects.map((project: any) => project.name))) {
      const e: any = new Error("模型名称重复，无法新建模型。");
      e.code = "bad-request";
      throw e;
    }
    if (!MODEL_TYPES.includes(modelType)) {
      // 文案与校验同源(轮 19 审查 M3):手写五项会随 MODEL_TYPES 变更过期
      const e: any = new Error(`modelType 须为${MODEL_TYPES.join("、")}。`);
      e.code = "bad-request";
      throw e;
    }
    const record = createSavedProject(name, {
      version: 1,
      name,
      modelType,
      canvasWidth: content?.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
      canvasHeight: content?.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
      allowAutoExpandCanvas: true,
      canvasBackgroundColor: DEFAULT_CANVAS_BACKGROUND,
      powerUnit: DEFAULT_POWER_UNIT,
      voltageUnit: DEFAULT_VOLTAGE_UNIT,
      currentUnit: DEFAULT_CURRENT_UNIT,
      powerBaseValue: DEFAULT_POWER_BASE_VALUE,
      subcontrolarea: "默认区域",
      deviceIndexCounters: {},
      nodes: content?.nodes ?? [],
      edges: content?.edges ?? []
    });
    const schemePath = schemePathForScheme(targetScheme.id);
    if (!Array.isArray(schemePath) || schemePath.length === 0) {
      const e: any = new Error("无法确定模型所属方案路径。");
      e.code = "bad-request";
      throw e;
    }
    const savedRecord = await saveBackendProjectRecord(schemePath, record, "", targetScheme.schemeId);
    setSchemes((current: any) => upsertSavedProjectInScheme(current, targetScheme.id, savedRecord));
    selectSingleProject(targetScheme.id, savedRecord.id);
    requestLoadSavedProject(savedRecord, targetScheme.id);
    return {
      id: savedRecord.id,
      name: savedRecord.name,
      schemeId: targetScheme.schemeId,
      modelType: savedRecord.project.modelType,
      idx: savedRecord.project.idx
    };
  };
}

// 选中图元：ids 必填（字符串数组），mode 可选（"set"|"add"|"toggle"，默认 "set"）。
// 复用 setSelectedNodeIds，经 WS control.devices.select 指令调用。
// 返回 { selectedIds, validIds, invalidIds }：validIds 为实际存在的图元 id，invalidIds 为不存在的。
export function createProgrammaticSelectDevices(__appScope: Record<string, any>) {
  return (ids: string[], mode?: "set" | "add" | "toggle") => {
    const { setSelectedNodeIds, selectedNodeIds, nodes } = __appScope;
    if (!Array.isArray(ids)) {
      const e: any = new Error("ids 须为字符串数组。");
      e.code = "bad-request";
      throw e;
    }
    // 校验图元存在性
    const nodeIds = new Set((nodes as any[]).map((n) => n.id));
    const validIds: string[] = [];
    const invalidIds: string[] = [];
    for (const id of ids) {
      if (nodeIds.has(id)) {
        validIds.push(id);
      } else {
        invalidIds.push(id);
      }
    }
    const resolvedMode = mode ?? "set";
    let result: string[];
    if (resolvedMode === "set") {
      result = [...validIds];
    } else if (resolvedMode === "add") {
      const prev = new Set<string>((selectedNodeIds as string[]) ?? []);
      for (const id of validIds) prev.add(id);
      result = [...prev];
    } else if (resolvedMode === "toggle") {
      const prev = new Set<string>((selectedNodeIds as string[]) ?? []);
      for (const id of validIds) {
        if (prev.has(id)) prev.delete(id);
        else prev.add(id);
      }
      result = [...prev];
    } else {
      const e: any = new Error(`未知选中模式：${resolvedMode}`);
      e.code = "bad-request";
      throw e;
    }
    setSelectedNodeIds(result);
    return { selectedIds: result, validIds, invalidIds };
  };
}

// 组合当前选中图元：无参数，基于 activeSelectedNodeIds/activeSelectedEdgeIds。
// 至少选中 2 项方可组合（否则抛 control-failed）。复用 createCanvasGroupFromSelection，
// 压 undo 栈（C-5），组合后选中扩展到整个组合。经 WS control.devices.group 指令调用。
export function createProgrammaticGroupSelected(__appScope: Record<string, any>) {
  return () => {
    const {
      activeSelectedNodeIds, activeSelectedEdgeIds,
      groups, nodes, edges,
      createCanvasGroupFromSelection, normalizeModelGroups,
      pushUndoSnapshot, setGroups, setCanvasSelectionScope,
      setSelectedNodeIds, setSelectedEdgeId, setSelectedEdgeIds,
      expandSelectionByGroups
    } = __appScope;
    const currentNodes = (activeSelectedNodeIds as string[]) ?? [];
    const currentEdges = (activeSelectedEdgeIds as string[]) ?? [];
    if (currentNodes.length + currentEdges.length < 2) {
      const e: any = new Error("至少选中 2 个图元方可组合。");
      e.code = "control-failed";
      throw e;
    }
    // 组合 id 的随机段取自可注入随机源 __appScope.randomSource（缺省即 Math.random，
    // 逐字保持原行为）。之所以要这条缝：这个 id 不是纯视觉/临时值 ——
    //   ① 直接作为返回值 groupId 回给 WS control 指令调用方（用户可见输出）；
    //   ② 经 setGroups 进图元状态，normalizeProjectForBackend 会把它写进落盘/导出工程；
    //   ③ runtimeSnapshot.buildTreeNodes 取 g.id 作树节点 id，进 /api/v1/runtime 快照。
    // 故必须可确定化，否则同输入产出不同 groupId，测试只能靠 mock 掩盖。
    const randomSource = typeof __appScope.randomSource === "function"
      ? (__appScope.randomSource as () => number)
      : Math.random;
    const result = createCanvasGroupFromSelection(
      groups,
      currentNodes,
      currentEdges,
      () => `group-${Date.now()}-${randomSource().toString(36).slice(2, 6)}`
    );
    if (!result.group) {
      const e: any = new Error("无法组合所选图元。");
      e.code = "control-failed";
      throw e;
    }
    pushUndoSnapshot(true, false, undefined, "组合");
    const nextGroups = normalizeModelGroups(result.groups, nodes, edges);
    setGroups(nextGroups);
    const selection = expandSelectionByGroups(nextGroups, currentNodes, currentEdges);
    setCanvasSelectionScope("group");
    setSelectedNodeIds(selection.nodeIds);
    setSelectedEdgeIds(selection.edgeIds);
    setSelectedEdgeId(selection.edgeIds[0] ?? "");
    return { groupId: result.group.id, name: result.group.name };
  };
}

// 删除图元：ids 缺省取 activeSelectedNodeIds。复用 deleteNodesWithConnectedEdges 删除节点
// 及关联边，清理 groups/measurements/selection，压 undo 栈（C-5）。
// 经 WS control.device.delete 指令调用。
export function createProgrammaticDeleteDevices(__appScope: Record<string, any>) {
  return (ids?: string[]) => {
    const {
      activeSelectedNodeIds, nodes, edges, groups,
      deleteNodesWithConnectedEdges, edgeListForNodeIds, edgeById,
      markRouteEdgesDirty, markStoredRouteEdgesDirty, markBusTerminalSyncDirtyForEdges,
      normalizeModelGroups, normalizeProjectMeasurements, removeGraphicsFromGroups,
      pushUndoSnapshot, setGraphArrays, setEdges, setGroups, setProjectMeasurements,
      setCanvasSelectionScope, setSelectedNodeIds, setSelectedEdgeId, setSelectedEdgeIds,
      syncGlobalLineProjectNodes
    } = __appScope;
    const requestedNodeIds = ids ?? ((activeSelectedNodeIds as string[]) ?? []);
    const targetNodeIds = expandGlobalBoundaryDeletionNodeIds(nodes, requestedNodeIds);
    if (targetNodeIds.length === 0) {
      const e: any = new Error("无可删除图元。");
      e.code = "control-failed";
      throw e;
    }
    const selectedEdgeSet = new Set<string>();
    pushUndoSnapshot(true, false, undefined, "删除设备");
    const deletedEdges = edgeListForNodeIds(targetNodeIds, selectedEdgeSet);
    markRouteEdgesDirty(deletedEdges.map((edge: any) => edge.id));
    markStoredRouteEdgesDirty(deletedEdges.map((edge: any) => edge.id));
    markBusTerminalSyncDirtyForEdges(deletedEdges);
    const result = deleteNodesWithConnectedEdges(nodes, edges, targetNodeIds);
    const nextEdges = result.edges.filter((edge: any) => !selectedEdgeSet.has(edge.id));
    // 删除收尾:被删容器的成员清 containerId(成员保留)+ 绑定设备被删则解绑关关口 + 容器几何重算收缩
    // (半程 enforce:不挤出,否则会搬动刚散出的成员)。与界面删除入口同源。
    // 无确认框 —— 控制台端点无人可问,调用方已知自己要删什么。
    const nextNodes = finalizeContainerAfterNodeDeletion(nodes, result.nodes, targetNodeIds);
    setGraphArrays(nextNodes, nextEdges);
    void syncGlobalLineProjectNodes?.(nextNodes, false);
    setGroups(normalizeModelGroups(removeGraphicsFromGroups(groups, targetNodeIds, selectedEdgeSet), nextNodes, nextEdges));
    setProjectMeasurements((current: any) => normalizeProjectMeasurements(current, nextNodes));
    setCanvasSelectionScope("group");
    setSelectedNodeIds([]);
    setSelectedEdgeId("");
    setSelectedEdgeIds([]);
    return { deletedIds: targetNodeIds };
  };
}

// 修改图元属性：id 必填，category 为 "graphic"|"model"|"measurement"，patch 为要合并的字段。
// graphic/model 类别通过 updateGraphNodeById 合并到节点（params 深合，其他浅合）；
// measurement 类别暂不支持（抛 not-implemented）。压 undo 栈（C-5）。
// 经 WS control.device.property.update 指令调用。
export function createProgrammaticUpdateDeviceProperty(__appScope: Record<string, any>) {
  return (id: string, category: string, patch: Record<string, any>) => {
    const { updateGraphNodeById, pushUndoSnapshot, nodes, normalizeProjectMeasurements, setProjectMeasurements } = __appScope;
    if (!id || typeof id !== "string") {
      const e: any = new Error("id 必填。");
      e.code = "bad-request";
      throw e;
    }
    if (!patch || typeof patch !== "object") {
      const e: any = new Error("patch 须为对象。");
      e.code = "bad-request";
      throw e;
    }
    const currentNode = (nodes as any[]).find((node) => node.id === id);
    if (!currentNode) {
      const e: any = new Error(`图元 ${id} 不存在。`);
      e.code = "not-found";
      throw e;
    }
    if (category === "measurement") {
      const e: any = new Error("量测属性修改暂未实现。");
      e.code = "not-implemented";
      throw e;
    }
    if (category !== "graphic" && category !== "model") {
      const e: any = new Error(`未知属性类别：${category}`);
      e.code = "bad-request";
      throw e;
    }
    const patchParams = patch.params && typeof patch.params === "object" ? patch.params : undefined;
    if (
      patchParams &&
      Object.prototype.hasOwnProperty.call(patchParams, "model_id") &&
      String(patchParams.model_id ?? "") !== String(currentNode.params?.model_id ?? "") &&
      modelAssociationModelIdLocked(currentNode, nodes)
    ) {
      const e: any = new Error(modelAssociationModelIdLockMessage(currentNode));
      e.code = "control-failed";
      throw e;
    }
    // 容器归属/类型:patch 不得绕过成员规则(astra T11-F1)。校验在**落图前**做,非法拒绝整条 patch ——
    // 原子性:kind 改了但归属变非法时不能落一半,所以两者一起判、一起拒。
    const hasContainerIdPatch = Object.prototype.hasOwnProperty.call(patch, "containerId");
    const hasKindPatch = Object.prototype.hasOwnProperty.call(patch, "kind");
    if (hasKindPatch && (typeof patch.kind !== "string" || !patch.kind.trim())) {
      throw badRequestError("kind 须为非空字符串。");
    }
    const nextKind = hasKindPatch ? patch.kind : currentNode.kind;
    const nextContainerId = hasContainerIdPatch ? normalizeContainerIdPatch(patch.containerId) : currentNode.containerId;
    if (nextKind !== currentNode.kind) {
      const kindRejection = containerKindChangeRejection(nodes, id, nextKind);
      if (kindRejection) throw badRequestError(kindRejection);
    }
    const linkRejection = containerLinkRejection(nodes, id, nextContainerId, nextKind);
    if (linkRejection) throw badRequestError(linkRejection);
    const applyPatch = (node: any) => {
      const next = { ...node };
      for (const key of Object.keys(patch)) {
        // 归属走下方显式分支(已过校验),不参与通用浅合并
        if (key === "containerId") continue;
        const value = patch[key];
        if (key === "params" && next.params && typeof value === "object") {
          // 开关类 status↔closed_status 对称同写（渲染只认 closed_status）
          next.params = { ...next.params, ...syncedSwitchStatusPatch(next.kind, next.params, value) };
        } else {
          next[key] = value;
        }
      }
      if (hasContainerIdPatch) {
        if (nextContainerId) next.containerId = nextContainerId;
        else delete next.containerId;
      }
      // 交流容器:几何恒在 size —— 第三方传进来的 scale 在此折算进 size(与 UI 同出口);
      // applyPatch 同时喂给落图与量测归一化,故折叠收在函数内,两条消费口径一致
      return normalizeInboundContainerNode(next);
    };
    pushUndoSnapshot(true, false, undefined, "修改参数", id);
    // 只求值一次:落图与后续几何重算吃同一份结果(重复 applyPatch 会多跑一次归一化,且两份可能分叉)
    const patchedNode = applyPatch(currentNode);
    updateGraphNodeById(id, () => patchedNode);
    // 归属/类型变更后容器几何必须跟着重算(父容器包住新成员)并把框内非成员挤出 ——
    // 与拖动/粘贴同一出口(enforceContainerMembership + containerDecisionNodeUpdates),否则内存里只有
    // containerId 变了而父容器矩形没长大,渲染与 eject 都会错位
    let nextNodes = withNodeUpdates(nodes, [patchedNode]);
    if (hasContainerIdPatch || nextKind !== currentNode.kind) {
      const decisionUpdates = containerDecisionNodeUpdates(nextNodes, enforceContainerMembership(nextNodes));
      nextNodes = withNodeUpdates(nextNodes, decisionUpdates);
      for (const update of decisionUpdates) {
        // 没变的容器不逐条写 store:一次归属变更不该产生 N 次渲染通知 / WS 覆盖
        const current = nodes.find((node: any) => node.id === update.id);
        if (current
          && current.position?.x === update.position?.x && current.position?.y === update.position?.y
          && current.size?.width === update.size?.width && current.size?.height === update.size?.height
          && JSON.stringify(current.params ?? {}) === JSON.stringify(update.params ?? {})) {
          continue;
        }
        updateGraphNodeById(update.id, () => update);
      }
    }
    // 量测同步:本端点可写 params.is_gateway/bound_device_id
    // (第三方程序化绑定/解绑),容器量测组须随同一归一化出口收敛
    setProjectMeasurements((current: any) => normalizeProjectMeasurements(current, nextNodes));
    return { id, category, patched: Object.keys(patch) };
  };
}

// 显式落盘：scope="currentModel" 调 saveCurrentProject，scope="schemeTree" 调 saveSchemeTreeToBackend。
// 不压 undo 栈（C-5）。经 WS control.save 指令调用。
export function createProgrammaticSave(__appScope: Record<string, any>) {
  return (scope: string) => {
    const { saveCurrentProject, saveSchemeTreeToBackend } = __appScope;
    if (scope !== "currentModel" && scope !== "schemeTree") {
      const e: any = new Error(`未知保存范围：${scope}`);
      e.code = "bad-request";
      throw e;
    }
    if (scope === "currentModel") {
      saveCurrentProject();
    } else {
      saveSchemeTreeToBackend();
    }
    return { saved: true, scope };
  };
}

// 从当前选中组合保存为模板：name 必填，componentLibrary 必填，categoryLibraryName 可选。
// 复用现有端子推导+图标生成逻辑（buildCanvasClipboard/groupDeviceExternalTerminals/createGroupDeviceIconSvg），
// 构造 DeviceTemplate 后直接 persistDeviceLibraryChange 落盘。经 WS control.template.saveFromSelection 指令调用。
export function createProgrammaticSaveSelectionAsTemplate(__appScope: Record<string, any>) {
  return (opts: { name: string; componentLibrary?: string; componentType?: string; categoryLibraryName?: string; attributeLibraryName?: string }) => {
    const {
      MAX_CUSTOM_DEVICE_TERMINALS,
      TERMINAL_TYPE_LIBRARY_LABELS,
      activeLayerGroups, activeSelectedGroupIds,
      buildCanvasClipboard, canAddTemplateFromSelection, canvasClipboardBounds,
      cloneGraphTemplateClipboard, createGroupDeviceIconSvg, customDeviceTemplates,
      defaultComponentLibraryForCategoryLibrary, edges, groupDeviceExternalTerminals,
      groupExpandedCanvasSelection, isValidComponentLibraryName,
      nextCustomTemplateKind, normalizeCategoryLibraryName, normalizeComponentLibraryName,
      normalizeContainerTerminalAssociations, persistDeviceLibraryChange,
      routedEdges, setCustomDeviceTemplates, visibleEdges, visibleNodes,
      createDefaultCustomDeviceTerminalAnchors
    } = __appScope;

    // 校验参数
    const { name } = opts;
    const rawComponentLibrary = opts.componentLibrary ?? opts.componentType;
    const rawCategoryLibraryName = opts.categoryLibraryName ?? opts.attributeLibraryName;
    if (!name || typeof name !== "string" || !name.trim()) {
      const e: any = new Error("name 必填。");
      e.code = "bad-request";
      throw e;
    }
    const componentLibrary = normalizeComponentLibraryName(rawComponentLibrary);
    if (!componentLibrary) {
      const e: any = new Error("componentLibrary 必填。");
      e.code = "bad-request";
      throw e;
    }
    if (!isValidComponentLibraryName(componentLibrary)) {
      const e: any = new Error("componentLibrary 须为合法英文名称。");
      e.code = "bad-request";
      throw e;
    }

    // 校验选中状态
    if (!canAddTemplateFromSelection) {
      const e: any = new Error("请先选中一个图元组合。");
      e.code = "control-failed";
      throw e;
    }

    // 构建 clipboard
    const clipboard = buildCanvasClipboard(
      visibleNodes,
      visibleEdges,
      routedEdges,
      groupExpandedCanvasSelection.nodeIds,
      groupExpandedCanvasSelection.edgeIds,
      activeLayerGroups,
      { expandGroups: true }
    );
    const bounds = canvasClipboardBounds(clipboard);
    if (!bounds || (clipboard.nodes.length === 0 && clipboard.edges.length === 0)) {
      const e: any = new Error("当前组合无可定义为元件的图元。");
      e.code = "control-failed";
      throw e;
    }

    // 提取端子
    const terminals = groupDeviceExternalTerminals(clipboard, edges);
    if (terminals.length > MAX_CUSTOM_DEVICE_TERMINALS) {
      const e: any = new Error(`端子数 ${terminals.length} 超过上限 ${MAX_CUSTOM_DEVICE_TERMINALS}。`);
      e.code = "control-failed";
      throw e;
    }

    // 生成图标 + 尺寸
    const iconImage = createGroupDeviceIconSvg(clipboard);
    const size = {
      width: Math.max(1, Math.round(bounds.right - bounds.left)),
      height: Math.max(1, Math.round(bounds.bottom - bounds.top))
    };

    // 构造模板
    const categoryLibraryName = normalizeCategoryLibraryName(rawCategoryLibraryName || "交流设备");
    const terminalTypes = terminals.map((t: any) => t.type);
    const terminalAssociations = normalizeContainerTerminalAssociations(
      terminalTypes,
      terminals.map((t: any) => t.association),
      terminalTypes.length
    );
    const terminalAnchors = createDefaultCustomDeviceTerminalAnchors(
      terminals.length,
      terminals.map((t: any) => t.anchor)
    );
    const terminalLabels = terminals.map(
      (t: any, i: number) => t.label?.trim() || `${TERMINAL_TYPE_LIBRARY_LABELS[terminalTypes[i]] ?? terminalTypes[i]}端${i + 1}`
    );
    const customKind = nextCustomTemplateKind(componentLibrary);
    const template = {
      kind: customKind,
      label: name.trim(),
      categoryLibrary: categoryLibraryName,
      size,
      params: {
        component_type: componentLibrary,
        fillColor: "transparent",
        strokeColor: "transparent",
        lineWidth: "0",
        backgroundImage: iconImage,
        backgroundImageAssetId: "",
        backgroundImageCleared: ""
      },
      terminalType: terminalTypes[0] ?? "ac",
      terminalCount: terminalTypes.length,
      terminalTypes,
      terminalAssociations: terminalTypes.length > 0 ? terminalAssociations : undefined,
      terminalLabels,
      terminalAnchors,
      isContainer: terminalTypes.length > 0,
      allowResizeTransform: true,
      custom: true,
      parameterDefinitions: [],
      stateDefinitions: []
    };
    const nextTemplates = [...customDeviceTemplates, template];
    setCustomDeviceTemplates(nextTemplates);
    persistDeviceLibraryChange({ customDeviceTemplates: nextTemplates }, {
      success: `模板已保存到后台：${name}`,
      failure: `模板保存到本地，后台保存失败：${name}`
    });
    return { templateKind: customKind };
  };
}

// ───────────────────── 切空间 / 切模型（MCP / 控制台） ─────────────────────
//
// 这两条与上面 9 个工厂的差别：它们改的是「当前打开的是哪个空间 / 哪个模型」，
// 而不是当前模型的图元。
//
// ## 为什么有未保存修改时**直接拒**，而不是弹确认框
//
// UI 路径（顶栏空间选择器、方案树点击）走 `requestUnsavedChangeAction`：有未保存
// 修改就 setPendingUnsavedAction 弹「保存 / 放弃 / 取消」。这条路径对**人**是对的，
// 对程序化调用方是死路 —— 模态框没人点，调用方只能等到 ws-timeout，而那既不是
// 「成功」也不是可读的失败。故此处显式回 `bad-request` 并指明「先调 control.save」，
// 让调用方能自我纠正。
//
// ## 为什么切空间要 setTimeout 推迟
//
// `switchToSpace` 的最后一步是 `location.reload()`：页面一卸载，WS 连接就断，
// 回执根本发不出去，调用方拿到的是 ws-timeout 而不是成功。推迟一个宏任务让
// `handleCommand` 先把 `command-response` 写出去，再开始切换 —— 回执里的
// `scheduled: true` 就是「已排期，别等重载结果」的意思。

/**
 * 切换工作空间（等同顶栏空间选择器）。
 *
 * @param __appScope __appScope
 * @param deps.switchToSpace 可注入的切换实现（测试用；缺省用 src/spaceSwitch.ts 的真实现）
 */
export function createProgrammaticSwitchSpace(
  __appScope: Record<string, any>,
  deps: { switchToSpace?: (id: string) => unknown; schedule?: (fn: () => void) => unknown } = {}
) {
  return (spaceId: string) => {
    const { spaces, saveRequired, currentSpaceId } = __appScope;
    const target = typeof spaceId === "string" ? spaceId.trim() : "";
    if (!target) {
      const e: any = new Error("spaceId 必填。");
      e.code = "bad-request";
      throw e;
    }
    const known = Array.isArray(spaces) ? spaces : [];
    const space = known.find((item: any) => item?.id === target);
    // 未知空间就地拒：切过去只会撞派发层的 400 SPACE_UNKNOWN，页面白屏且无从纠正。
    // 顺带把可用空间列出来，调用方据此能自己改对。
    if (known.length > 0 && !space) {
      const available = known.map((item: any) => item?.id).filter(Boolean).join("、");
      const e: any = new Error(`未知空间：${target}。可用空间：${available}`);
      e.code = "bad-request";
      throw e;
    }
    if (target === currentSpaceId) {
      return { scheduled: false, alreadyCurrent: true, spaceId: target, spaceName: space?.name ?? target };
    }
    if (saveRequired) {
      const e: any = new Error("当前模型有未保存修改，切换空间会丢弃这些修改。请先调用 control.save 落盘（gmp_save_model）后再切换。");
      e.code = "bad-request";
      throw e;
    }
    const switchFn = deps.switchToSpace ?? switchToSpace;
    const schedule = deps.schedule ?? ((fn: () => void) => setTimeout(fn, 0));
    schedule(() => {
      // 失败（本地缓存没清干净）由 switchToSpace 内部提示用户并中止，这里无从回执
      void switchFn(target);
    });
    return { scheduled: true, alreadyCurrent: false, spaceId: target, spaceName: space?.name ?? target };
  };
}

/**
 * 切换当前打开的模型（等同方案树点击 / 地址栏 `#model=<idx>`）。
 *
 * 定位优先级：modelId（后端稳定序号 idx）> modelKey（运行期 key）> schemePath + name。
 * 三种都找不到即 bad-request —— 不回退「打开第一个模型」，那会静默打开错的东西。
 *
 * @param __appScope __appScope
 */
export function createProgrammaticSwitchModel(__appScope: Record<string, any>) {
  return async (params: { modelId?: number | string; modelKey?: string; schemePath?: string[]; schemeId?: number | string; name?: string } = {}) => {
    const { activeProjectKey, loadSavedProjectRecord, manualModelSelectionRef, saveRequired, schemePathForScheme, schemes } = __appScope;
    modelTrace("programmatic-switch-model", {
      params,
      activeProjectKey,
      saveRequired,
      pointer: __appScope.latestActiveProjectPointerRef?.current
    });
    if (manualModelSelectionRef) {
      manualModelSelectionRef.current = true;
    }
    const rawModelId = params?.modelId;
    const schemeId = normalizeSchemeId(params?.schemeId);
    const modelKey = typeof params?.modelKey === "string" ? params.modelKey.trim() : "";
    const name = typeof params?.name === "string" ? params.name.trim() : "";
    const schemePath = Array.isArray(params?.schemePath) ? params.schemePath.filter(Boolean) : [];

    if (
      (rawModelId === undefined || rawModelId === null || String(rawModelId).trim() === "")
      && !modelKey
      && !(schemePath.length > 0 && name)
      && !(schemeId !== null && name)
    ) {
      const e: any = new Error("请用 modelId、modelKey、schemePath + name 或 schemeId + name 指定要切换的模型。");
      e.code = "bad-request";
      throw e;
    }

    if (saveRequired) {
      const e: any = new Error("当前模型有未保存修改，切换模型会丢弃这些修改。请先调用 control.save 落盘（gmp_save_model）后再切换。");
      e.code = "bad-request";
      throw e;
    }

    let found: { record: any; scheme: any } | null = null;
    let foundSchemePath = schemePath;

    if (rawModelId !== undefined && rawModelId !== null && String(rawModelId).trim() !== "") {
      const index = Number(rawModelId);
      if (!Number.isSafeInteger(index) || index <= 0) {
        const e: any = new Error(`modelId 必须是正整数（后端分配的稳定序号），收到：${rawModelId}`);
        e.code = "bad-request";
        throw e;
      }
      found = findSavedProjectByIndex(schemes, index);
      if (!found) {
        const e: any = new Error(`未找到 modelId 为 ${index} 的模型。`);
        e.code = "bad-request";
        throw e;
      }
    } else if (modelKey) {
      const hit = findSavedProjectRecordInSchemes(schemes, modelKey);
      if (hit) {
        // findSavedProjectRecordInSchemes 返回 { scheme, project }，这里统一成 { scheme, record }
        found = { record: hit.project, scheme: hit.scheme };
      }
      if (!found) {
        const e: any = new Error(`未找到 modelKey 为 ${modelKey} 的模型。`);
        e.code = "bad-request";
        throw e;
      }
    } else {
      const pathMatch = schemePath.length > 0 ? findSchemeByPath(schemes, schemePath) : null;
      const numberMatch = schemeId === null ? null : findSchemeById(schemes, schemeId);
      if (schemeId !== null && !numberMatch) {
        const e: any = new Error(`未找到 schemeId 为 ${schemeId} 的方案。`);
        e.code = "not-found";
        throw e;
      }
      if (schemePath.length > 0 && schemeId !== null && (!pathMatch || pathMatch.scheme.schemeId !== numberMatch?.scheme.schemeId)) {
        const e: any = new Error("schemePath 与 schemeId 指向不同方案。");
        e.code = "bad-request";
        throw e;
      }
      const selected = numberMatch ?? pathMatch;
      if (!selected) {
        const e: any = new Error(`未找到方案路径：${schemePath.join("/")}`);
        e.code = "bad-request";
        throw e;
      }
      const project = (selected.scheme.projects ?? []).find((item: any) => item?.name === name);
      if (!project) {
        const e: any = new Error(`方案「${selected.path.join("/")}」下未找到模型：${name}`);
        e.code = "bad-request";
        throw e;
      }
      found = { record: project, scheme: selected.scheme };
      foundSchemePath = selected.path;
    }

    if (found && foundSchemePath.length === 0) {
      foundSchemePath = typeof schemePathForScheme === "function"
        ? schemePathForScheme(found.scheme?.id ?? String(found.scheme?.schemeId ?? ""))
        : findSchemePathByRecord(schemes, found.scheme);
    }

    if (found.record?.id && found.record.id === activeProjectKey) {
      return {
        alreadyOpen: true,
        modelId: Number(found.record?.project?.idx ?? found.record?.idx ?? 0),
        name: String(found.record?.name ?? name),
        schemeId: Number(found.scheme?.schemeId ?? 0),
        schemePath: foundSchemePath
      };
    }

    const loaded = await loadSavedProjectRecord(found.record, found.scheme?.id || undefined);
    if (!loaded) {
      const e: any = new Error(`切换模型失败：${found.record?.name ?? name} 读取失败。`);
      e.code = "internal";
      throw e;
    }
    return {
      alreadyOpen: false,
      modelId: Number(found.record?.project?.idx ?? found.record?.idx ?? 0),
      name: String(found.record?.name ?? name),
      schemeId: Number(found.scheme?.schemeId ?? 0),
      schemePath: foundSchemePath
    };
  };
}

// ───────────────────── 画布连线 / 删线 / 解组 / 撤销重做 / 自动整理（MCP / 控制台） ─────────────────────

interface CodedError extends Error {
  code?: string;
}

function createCodedError(code: string, message: string): CodedError {
  const err: CodedError = new Error(message);
  err.code = code;
  return err;
}

interface TerminalLike {
  id: string;
}

interface NodeLike {
  id: string;
  name?: string;
  kind?: string;
  terminals?: TerminalLike[];
}

interface EdgeLike {
  id: string;
  sourceId: string;
  targetId: string;
  sourceTerminalId?: string;
  targetTerminalId?: string;
}

/**
 * 解析节点端子 ID：省略时若节点恰有 1 个端子则自动选中；母线节点支持动态挂接端子（缺省取首个或 "t1"）；
 * 多端子普通设备未指定时明确列出可用端子 ID 供调用方修正。
 */
function resolveProgrammaticTerminalId(
  node: NodeLike,
  requestedTerminalId: string | undefined,
  roleLabel: string,
  isBus = false
): string {
  const terminals = Array.isArray(node.terminals) ? node.terminals : [];
  const trimmed = typeof requestedTerminalId === "string" ? requestedTerminalId.trim() : "";
  if (isBus) {
    if (trimmed) return trimmed;
    return terminals[0]?.id || "t1";
  }
  if (terminals.length === 0) {
    throw createCodedError("bad-request", `${roleLabel}图元 ${node.id} 没有可连接的端子。`);
  }
  if (trimmed) {
    const matched = terminals.find((item) => item?.id === trimmed);
    if (!matched) {
      const available = terminals.map((item) => item?.id).filter(Boolean).join("、");
      throw createCodedError(
        "bad-request",
        `${roleLabel}图元 ${node.id} 不存在端子 ${trimmed}。可用端子：${available}`
      );
    }
    return matched.id;
  }
  if (terminals.length === 1) {
    return terminals[0].id;
  }
  const available = terminals.map((item) => item?.id).filter(Boolean).join("、");
  throw createCodedError(
    "bad-request",
    `${roleLabel}图元 ${node.id} 有多个端子，请显式指定端子 ID（可用：${available}）。`
  );
}

/**
 * 在画布上连接两个图元的指定端子：复用 canConnectTerminals + commitNewConnectionEdge（含电压继承与正交路由校验）。
 */
export function createProgrammaticConnectDevices(__appScope: Record<string, unknown>) {
  return (params: {
    sourceId: string;
    targetId: string;
    sourceTerminalId?: string;
    targetTerminalId?: string;
  }) => {
    const nodes = (Array.isArray(__appScope.nodes) ? __appScope.nodes : []) as NodeLike[];
    const canConnectTerminals = __appScope.canConnectTerminals as
      | ((s: NodeLike, st: string, t: NodeLike, tt: string) => boolean)
      | undefined;
    const commitNewConnectionEdge = __appScope.commitNewConnectionEdge as
      | ((edge: Record<string, unknown>, sourceName: string, targetName: string) => boolean)
      | undefined;
    const isBusNode = __appScope.isBusNode as ((node: NodeLike) => boolean) | undefined;
    const getTerminalPoint = __appScope.getTerminalPoint as
      | ((node: NodeLike, terminalId: string) => { x: number; y: number } | undefined)
      | undefined;
    const busAnchorFromPoint = __appScope.busAnchorFromPoint as
      | ((node: NodeLike, point: { x: number; y: number } | undefined) => { x: number; y: number } | undefined)
      | undefined;

    const sourceId = typeof params?.sourceId === "string" ? params.sourceId.trim() : "";
    const targetId = typeof params?.targetId === "string" ? params.targetId.trim() : "";
    if (!sourceId || !targetId) {
      throw createCodedError("bad-request", "sourceId 与 targetId 均为必填项。");
    }
    if (sourceId === targetId) {
      throw createCodedError("bad-request", "不能将图元连接到自身。");
    }
    const sourceNode = nodes.find((item) => item.id === sourceId);
    if (!sourceNode) {
      throw createCodedError("not-found", `源图元 ${sourceId} 不存在。`);
    }
    const targetNode = nodes.find((item) => item.id === targetId);
    if (!targetNode) {
      throw createCodedError("not-found", `目标图元 ${targetId} 不存在。`);
    }
    const sourceIsBus = typeof isBusNode === "function" && isBusNode(sourceNode);
    const targetIsBus = typeof isBusNode === "function" && isBusNode(targetNode);
    const sourceTerminalId = resolveProgrammaticTerminalId(sourceNode, params.sourceTerminalId, "源", sourceIsBus);
    const targetTerminalId = resolveProgrammaticTerminalId(targetNode, params.targetTerminalId, "目标", targetIsBus);

    if (typeof canConnectTerminals === "function" && !canConnectTerminals(sourceNode, sourceTerminalId, targetNode, targetTerminalId)) {
      throw createCodedError(
        "control-failed",
        `图元 ${sourceId}(${sourceTerminalId}) 与 ${targetId}(${targetTerminalId}) 的端子类型或连接规则不兼容。`
      );
    }
    if (typeof commitNewConnectionEdge !== "function") {
      throw createCodedError("internal", "前端画布连线提交器未初始化。");
    }

    const randomSource = typeof __appScope.randomSource === "function"
      ? (__appScope.randomSource as () => number)
      : Math.random;
    const edgeId = `edge-${Date.now()}-${randomSource().toString(36).slice(2, 6)}`;
    const sourcePoint = typeof isBusNode === "function" && isBusNode(sourceNode)
      ? busAnchorFromPoint?.(sourceNode, getTerminalPoint?.(sourceNode, sourceTerminalId))
      : undefined;
    const targetPoint = typeof isBusNode === "function" && isBusNode(targetNode)
      ? busAnchorFromPoint?.(targetNode, getTerminalPoint?.(targetNode, targetTerminalId))
      : undefined;

    const newEdge = {
      id: edgeId,
      sourceId,
      targetId,
      sourceTerminalId,
      targetTerminalId,
      ...(sourcePoint ? { sourcePoint } : {}),
      ...(targetPoint ? { targetPoint } : {})
    };
    const committed = commitNewConnectionEdge(
      newEdge,
      String(sourceNode.name ?? sourceId),
      String(targetNode.name ?? targetId)
    );
    if (!committed) {
      throw createCodedError("control-failed", "连线提交被画布连接规则或正交路由校验拒绝。");
    }
    return {
      edgeId,
      sourceId,
      sourceTerminalId,
      targetId,
      targetTerminalId
    };
  };
}

/**
 * 删除画布上指定 ID（或当前选中）的连接线：压 undo 栈、清脏路由与组引用。
 */
export function createProgrammaticDisconnectEdges(__appScope: Record<string, unknown>) {
  return (ids?: string[]) => {
    const nodes = (Array.isArray(__appScope.nodes) ? __appScope.nodes : []) as NodeLike[];
    const edges = (Array.isArray(__appScope.edges) ? __appScope.edges : []) as EdgeLike[];
    const groups = (Array.isArray(__appScope.groups) ? __appScope.groups : []) as unknown[];
    const activeSelectedEdgeIds = (Array.isArray(__appScope.activeSelectedEdgeIds)
      ? __appScope.activeSelectedEdgeIds
      : []) as string[];

    if (ids !== undefined && !Array.isArray(ids)) {
      throw createCodedError("bad-request", "ids 须为边 ID 字符串数组。");
    }
    const requestedIds = ids ?? activeSelectedEdgeIds;
    const existingSet = new Set(edges.map((edge) => edge.id));
    const targetIds = [...new Set(requestedIds.filter((id) => existingSet.has(id)))];
    if (targetIds.length === 0) {
      throw createCodedError("control-failed", "未找到可删除的连接线（请传入有效边 ID 或先选中连接线）。");
    }
    const deleteSet = new Set(targetIds);
    const deletedEdges = edges.filter((edge) => deleteSet.has(edge.id));
    const nextEdges = edges.filter((edge) => !deleteSet.has(edge.id));

    const pushUndoSnapshot = __appScope.pushUndoSnapshot as
      | ((a?: boolean, b?: boolean, c?: unknown, label?: string) => void)
      | undefined;
    const markRouteEdgesDirty = __appScope.markRouteEdgesDirty as ((edgeIds: string[]) => void) | undefined;
    const markStoredRouteEdgesDirty = __appScope.markStoredRouteEdgesDirty as ((edgeIds: string[]) => void) | undefined;
    const markBusTerminalSyncDirtyForEdges = __appScope.markBusTerminalSyncDirtyForEdges as
      | ((edgeList: EdgeLike[]) => void)
      | undefined;
    const setEdges = __appScope.setEdges as ((next: EdgeLike[]) => void) | undefined;
    const setGraphArrays = __appScope.setGraphArrays as ((nextNodes: NodeLike[], nextEdgeList: EdgeLike[]) => void) | undefined;
    const setGroups = __appScope.setGroups as ((nextGroups: unknown[]) => void) | undefined;
    const normalizeModelGroups = __appScope.normalizeModelGroups as
      | ((g: unknown[], n: NodeLike[], e: EdgeLike[]) => unknown[])
      | undefined;
    const setSelectedEdgeId = __appScope.setSelectedEdgeId as ((id: string) => void) | undefined;
    const setSelectedEdgeIds = __appScope.setSelectedEdgeIds as ((edgeIds: string[]) => void) | undefined;

    pushUndoSnapshot?.(true, false, undefined, "删除联络线");
    markRouteEdgesDirty?.(targetIds);
    markStoredRouteEdgesDirty?.(targetIds);
    markBusTerminalSyncDirtyForEdges?.(deletedEdges);
    if (typeof setGraphArrays === "function") {
      setGraphArrays(nodes, nextEdges);
    } else {
      setEdges?.(nextEdges);
    }
    if (typeof setGroups === "function" && typeof normalizeModelGroups === "function") {
      setGroups(normalizeModelGroups(removeGraphicsFromGroups(groups as never, [], deleteSet), nodes, nextEdges));
    }
    setSelectedEdgeId?.("");
    setSelectedEdgeIds?.([]);
    return { deletedEdgeIds: targetIds };
  };
}

/**
 * 解散当前选中图元/连线所属的组合（复用 dissolveSelectedCanvasGroups，压 undo 栈）。
 */
export function createProgrammaticUngroupSelected(__appScope: Record<string, unknown>) {
  return () => {
    const activeSelectedNodeIds = (Array.isArray(__appScope.activeSelectedNodeIds)
      ? __appScope.activeSelectedNodeIds
      : []) as string[];
    const activeSelectedEdgeIds = (Array.isArray(__appScope.activeSelectedEdgeIds)
      ? __appScope.activeSelectedEdgeIds
      : []) as string[];
    const groups = (Array.isArray(__appScope.groups) ? __appScope.groups : []) as unknown[];
    const nodes = (Array.isArray(__appScope.nodes) ? __appScope.nodes : []) as NodeLike[];
    const edges = (Array.isArray(__appScope.edges) ? __appScope.edges : []) as EdgeLike[];
    const dissolveSelectedCanvasGroups = __appScope.dissolveSelectedCanvasGroups as
      | ((g: unknown[], nodeIds: string[], edgeIds: string[]) => { groups: unknown[]; removedGroupIds: string[] })
      | undefined;
    const normalizeModelGroups = __appScope.normalizeModelGroups as
      | ((g: unknown[], n: NodeLike[], e: EdgeLike[]) => unknown[])
      | undefined;
    const pushUndoSnapshot = __appScope.pushUndoSnapshot as
      | ((a?: boolean, b?: boolean, c?: unknown, label?: string) => void)
      | undefined;
    const setGroups = __appScope.setGroups as ((nextGroups: unknown[]) => void) | undefined;

    if (typeof dissolveSelectedCanvasGroups !== "function") {
      throw createCodedError("internal", "前端解组处理器未初始化。");
    }
    const result = dissolveSelectedCanvasGroups(groups, activeSelectedNodeIds, activeSelectedEdgeIds);
    if (!Array.isArray(result.removedGroupIds) || result.removedGroupIds.length === 0) {
      throw createCodedError("control-failed", "当前选中对象不属于任何可解散的组合。");
    }
    pushUndoSnapshot?.(true, false, undefined, "取消组合");
    const nextGroups = typeof normalizeModelGroups === "function"
      ? normalizeModelGroups(result.groups, nodes, edges)
      : result.groups;
    setGroups?.(nextGroups);
    return { removedGroupIds: result.removedGroupIds };
  };
}

/**
 * 撤销画布上一步操作（复用 undoLastOperation）。
 */
export function createProgrammaticUndo(__appScope: Record<string, unknown>) {
  return () => {
    const undoStackRef = __appScope.undoStackRef as { current?: unknown[] } | undefined;
    const redoStackRef = __appScope.redoStackRef as { current?: unknown[] } | undefined;
    const undoStack = Array.isArray(undoStackRef?.current)
      ? undoStackRef.current
      : Array.isArray(__appScope.undoStack)
        ? (__appScope.undoStack as unknown[])
        : [];
    const undoLastOperation = __appScope.undoLastOperation as (() => void) | undefined;
    if (undoStack.length === 0 || typeof undoLastOperation !== "function") {
      return {
        performed: false,
        remainingUndoCount: undoStack.length,
        remainingRedoCount: Array.isArray(redoStackRef?.current) ? redoStackRef.current.length : 0
      };
    }
    undoLastOperation();
    return {
      performed: true,
      remainingUndoCount: Array.isArray(undoStackRef?.current)
        ? undoStackRef.current.length
        : Math.max(0, undoStack.length - 1),
      remainingRedoCount: Array.isArray(redoStackRef?.current) ? redoStackRef.current.length : 1
    };
  };
}

/**
 * 重做画布上一步已撤销操作（复用 redoLastOperation）。
 */
export function createProgrammaticRedo(__appScope: Record<string, unknown>) {
  return () => {
    const undoStackRef = __appScope.undoStackRef as { current?: unknown[] } | undefined;
    const redoStackRef = __appScope.redoStackRef as { current?: unknown[] } | undefined;
    const redoStack = Array.isArray(redoStackRef?.current)
      ? redoStackRef.current
      : Array.isArray(__appScope.redoStack)
        ? (__appScope.redoStack as unknown[])
        : [];
    const redoLastOperation = __appScope.redoLastOperation as (() => void) | undefined;
    if (redoStack.length === 0 || typeof redoLastOperation !== "function") {
      return {
        performed: false,
        remainingUndoCount: Array.isArray(undoStackRef?.current) ? undoStackRef.current.length : 0,
        remainingRedoCount: redoStack.length
      };
    }
    redoLastOperation();
    return {
      performed: true,
      remainingUndoCount: Array.isArray(undoStackRef?.current) ? undoStackRef.current.length : 1,
      remainingRedoCount: Array.isArray(redoStackRef?.current)
        ? redoStackRef.current.length
        : Math.max(0, redoStack.length - 1)
    };
  };
}

/**
 * 整理画布图形或连接线：autoAlign（自动对齐）、autoSpread（自动散开）、redrawRoutes（重绘连接线）。
 */
export function createProgrammaticArrangeCanvas(__appScope: Record<string, unknown>) {
  return async (params: { action: string; scope?: string }) => {
    const action = typeof params?.action === "string" ? params.action.trim() : "";
    if (!["autoAlign", "autoSpread", "redrawRoutes"].includes(action)) {
      throw createCodedError("bad-request", "action 须为 autoAlign、autoSpread 或 redrawRoutes。");
    }
    if (action === "autoAlign") {
      const fn = __appScope.autoAlignCanvasGraphics as (() => unknown) | undefined;
      if (typeof fn !== "function") {
        throw createCodedError("internal", "前端自动对齐处理器未初始化。");
      }
      await fn();
      return { action, performed: true };
    }
    if (action === "autoSpread") {
      const fn = __appScope.autoSpreadCanvasGraphics as (() => unknown) | undefined;
      if (typeof fn !== "function") {
        throw createCodedError("internal", "前端自动散开处理器未初始化。");
      }
      await fn();
      return { action, performed: true };
    }
    const scope = typeof params?.scope === "string" && params.scope.trim() ? params.scope.trim() : "all";
    if (!["selected", "viewport", "all"].includes(scope)) {
      throw createCodedError("bad-request", "redrawRoutes 的 scope 须为 selected、viewport 或 all。");
    }
    const fn = __appScope.redrawConnectionRoutes as ((redrawScope: string) => unknown) | undefined;
    if (typeof fn !== "function") {
      throw createCodedError("internal", "前端连接线重绘处理器未初始化。");
    }
    await fn(scope);
    return { action, scope, performed: true };
  };
}
