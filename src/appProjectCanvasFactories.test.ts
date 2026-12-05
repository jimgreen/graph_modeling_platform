import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import {
  createApplySelectedNodeLayout,
  createCancelProjectLoad,
  createAutoAlignCanvasGraphics,
  createAutoSpreadCanvasGraphics,
  createCommitRoutableLineDevice,
  createCommitLayoutNodePositions,
  createCreateSchemeRecord,
  createFinishConnectToTarget,
  createFinishRoutableLineToTarget,
  createFinishRoutableLineEndpointDrag,
  createHandlePointerMove,
  createLoadSavedProject,
  loadSavedProjectCooperatively,
  createRequestUnsavedChangeAction,
  createResolveUnsavedChangeAction,
  createRunTopologyCalculation,
  createSaveCurrentProject,
  createSchemePathForProject,
  createSchemePathForScheme,
  createStartRoutableLineFromTerminal
} from "./appExtracted/appProjectCanvasFactories";
import { createMergeNodeUpdateLists } from "./appExtracted/appSelectionDragFactories";
import { reconcileNodeWithDefinition as reconcileNodeWithDefinitionReal } from "./definitionInstanceSync";
import { clampCanvasNoScrollOffset } from "./canvasViewport";
import { savedSchemePathForId } from "./appExtracted/appCoreCanvasUtilities";
import { findSavedProjectRecordInSchemes, findSavedSchemeById, replaceSavedSchemeById } from "./model-routing";
import { DEVICE_LIBRARY, DEVICE_LIBRARY_BY_KIND, calculateNodeVisualBounds, canConnectTerminals, createDefaultNode, getNodeScaleX, getNodeScaleY, getTerminalPoint, isBusNode, isCanvasNodeMovable, isLineSegmentBusNode, isRoutableLineDeviceKind, type ModelNode } from "./model";
import {
  createRoutableLineDeviceFromEndpoints,
  routeRoutableLineDevice,
  routableLineDeviceCanvasPoints,
  routableLineDeviceEndpointRefForNode,
  setRoutableLineDeviceCanvasPoints
} from "./model-routing";
import { GLOBAL_LINE_ID_PARAM } from "./global-lines";
import { resizeLineSegmentBusGeometryFromHandleDrag } from "./transformUtils";
import {
  AUTO_ALIGN_DEFAULT_THRESHOLD_PX,
  AUTO_ALIGN_MAX_THRESHOLD_PX,
  AUTO_ALIGN_MIN_THRESHOLD_PX,
  alignNodeLayoutUnits,
  autoAlignNodeLayoutUnits,
  autoSpreadNodeLayoutUnits,
  buildCanvasLayoutUnits
} from "./selectionActions";

// 切空间要落到真模块（清缓存 + 写 cookie + reload），此处只关心它在**何时**被调用，
// 故整模块替换；其余导出原样透传，避免影响本文件其他用例的依赖树。
const switchToSpaceMock = vi.hoisted(() => vi.fn());

// 自动对齐的 Worker 计划:真跑会牵动整条线路重算链,难以稳定构造「各类质量结局」。
// 只包一层可编程 spy(默认行为=真实现),既不改变其余用例的依赖树,又能按需注入质量报告。
const runAutoAlignPlanInWorkerMock = vi.hoisted(() => {
  const real = { fn: null as null | ((...args: unknown[]) => unknown) };
  const spy = vi.fn((...args: unknown[]) => {
    if (!real.fn) {
      throw new Error("autoAlignPlan real implementation not loaded");
    }
    return real.fn(...args);
  });
  return { spy, real };
});

// 为什么这两个替身**不能**用顶层 vi.mock 而必须在 beforeEach 里 doMock + 动态 import：
//
// ESM 的依赖绑定发生在**模块被求值的那一刻**。关掉 isolate 后模块注册表全局共享，于是
// 「谁第一个 import appProjectCanvasFactories」决定了它内部 import 到的 spaceSwitch /
// autoAlignClient 是谁的版本。本文件若不是第一个（实测 src/autoAlignCanvasGraphics.test.ts
// 就经常排在前面），生产模块早已在缓存里，里面绑的是**上一个文件**的依赖：
//   - 那里没 mock spaceSwitch → switchToSpace 是真函数，本文件的 switchToSpaceMock 调用数为 0；
//   - 那里 vi.mock 掉了 autoAlignClient（整模块替身）→ runAutoAlignPlanInWorker 返回
//     undefined，createAutoAlignCanvasGraphics 走进 catch，严重程度恒为 "error"。
// 而顶层 vi.mock 并不能救场：它只改**本文件自己的** mock 注册表（vitest 的 registry 按
// state.filepath 分桶），并且只删 `mock:<id>` 这一条缓存项，不会让已缓存的
// appProjectCanvasFactories 重新求值。两种模式的症状一样，只是共享注册表下先加载的
// 文件赢 —— 于是「红哪几个」每次都不一样。
//
// 可靠修法：需要替身的用例统一走 resetModules（清模块缓存）+ doMock（改注册表）之后
// **动态 import** 生产模块，让它在替身就位之后重新求值。两者缺一不可：只 doMock 缓存
// 仍然命中旧模块；只 resetModules 替身还没注册到注册表。
type CanvasFactories = typeof import("./appExtracted/appProjectCanvasFactories");

let factoriesWithMockedDeps: CanvasFactories | undefined;

// 同一个 worker 内只有本文件会 resetModules / 重新 import 生产模块（顺序是文件粒度的，
// 别的文件不会插进本文件的用例中间），所以第一次加载后就可以复用——否则每条用例都要把
// appProjectCanvasFactories 的整张依赖图重新求值一遍，全量套件要多付好几秒。
const loadFactoriesWithMockedDeps = async (): Promise<CanvasFactories> => {
  if (factoriesWithMockedDeps) return factoriesWithMockedDeps;
  vi.resetModules();
  vi.doMock("./spaceSwitch", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./spaceSwitch")>()),
    switchToSpace: switchToSpaceMock
  }));
  vi.doMock("./autoAlign/autoAlignClient", async (importOriginal) => {
    const actual = await importOriginal<typeof import("./autoAlign/autoAlignClient")>();
    runAutoAlignPlanInWorkerMock.real.fn = actual.runAutoAlignPlanInWorker as (...args: unknown[]) => unknown;
    return { ...actual, runAutoAlignPlanInWorker: runAutoAlignPlanInWorkerMock.spy };
  });
  factoriesWithMockedDeps = await import("./appExtracted/appProjectCanvasFactories");
  return factoriesWithMockedDeps;
};

// 本文件在共享注册表下会把「绑着我们替身」的 appProjectCanvasFactories 留在模块缓存里，
// 后面排到的文件会继承它（switchToSpace 变成一个什么都不做的 vi.fn()）。离开本文件时清一次
// 缓存，下一个文件拿到的是干净求值的模块。
// 注意：这救不了 autoAlignCanvasFactories 系列的**其他**文件本身 —— 它们同样受制于
// 「谁先加载生产模块」，要各自改成 doMock + 动态 import（本文件头即是模板）。
afterAll(() => {
  factoriesWithMockedDeps = undefined;
  vi.resetModules();
  // 本文件有多条用例直接把 vi.fn() 挂到 globalThis.showGlobalMessage 上且不还原（量测/拓扑那几组）。
  // 关掉隔离后 globalThis 也跨文件共享，而 src/test-setup.ts 只在「当前不是函数」时才补桩，
  // 于是后面排到的文件会一直调我们留下的这个 spy。删掉即可 —— test-setup 会给下一个文件重新补上。
  delete (globalThis as any).showGlobalMessage;
});

describe("跨模型告警定位的未保存修改衔接", () => {
  test("当前模型无未保存修改时，加载目标模型后执行定位回调", async () => {
    const onLoaded = vi.fn();
    const loadSavedProjectRecord = vi.fn().mockResolvedValue(true);
    const request = createRequestUnsavedChangeAction({
      loadSavedProjectRecord,
      saveRequired: false,
      setPendingUnsavedAction: vi.fn()
    });
    const project = {
      id: "station-1",
      name: "中心厂站",
      updatedAt: "2026-08-17T00:00:00.000Z",
      project: { version: 1 as const, name: "中心厂站", nodes: [], edges: [] }
    };

    request({
      kind: "load-project",
      project,
      schemeId: "scheme-1",
      label: "切换并定位",
      onLoaded
    });

    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledOnce());
    expect(loadSavedProjectRecord).toHaveBeenCalledWith(project, "scheme-1");
  });

  test("用户保存或放弃当前修改后，加载目标模型并执行定位回调", async () => {
    const onLoaded = vi.fn();
    const loadSavedProjectRecord = vi.fn().mockResolvedValue(true);
    const action = {
      kind: "load-project" as const,
      project: {
        id: "feeder-1",
        name: "一号馈线",
        updatedAt: "2026-08-17T00:00:00.000Z",
        project: { version: 1 as const, name: "一号馈线", nodes: [], edges: [] }
      },
      schemeId: "scheme-1",
      label: "切换并定位",
      onLoaded
    };
    const setPendingUnsavedAction = vi.fn();
    const resolve = createResolveUnsavedChangeAction({
      loadSavedProjectRecord,
      pendingUnsavedAction: action,
      saveCurrentProject: vi.fn().mockResolvedValue(true),
      setPendingUnsavedAction
    });

    await resolve("discard");

    expect(loadSavedProjectRecord).toHaveBeenCalledWith(action.project, "scheme-1");
    expect(onLoaded).toHaveBeenCalledOnce();
    expect(setPendingUnsavedAction).toHaveBeenCalledWith(null);
  });

  test("保存仍在进行或失败时，未保存提示显示明确状态并保留待切换操作", async () => {
    let finishSave: ((saved: boolean) => void) | undefined;
    const savePromise = new Promise<boolean>((resolve) => {
      finishSave = resolve;
    });
    const action = {
      kind: "load-project" as const,
      project: {
        id: "feeder-2",
        name: "二号馈线",
        updatedAt: "2026-08-21T00:00:00.000Z",
        project: { version: 1 as const, name: "二号馈线", nodes: [], edges: [] }
      },
      schemeId: "scheme-1",
      label: "切换到二号馈线"
    };
    const loadSavedProjectRecord = vi.fn();
    const setPendingUnsavedAction = vi.fn();
    const resolve = createResolveUnsavedChangeAction({
      loadSavedProjectRecord,
      pendingUnsavedAction: action,
      saveCurrentProject: vi.fn(() => savePromise),
      setPendingUnsavedAction
    });

    const resolution = resolve("save");

    expect(setPendingUnsavedAction).toHaveBeenCalledWith({
      ...action,
      resolving: true,
      resolutionError: ""
    });
    expect(loadSavedProjectRecord).not.toHaveBeenCalled();

    finishSave?.(false);
    await resolution;

    expect(setPendingUnsavedAction).toHaveBeenLastCalledWith({
      ...action,
      resolving: false,
      resolutionError: "保存未完成，请根据页面顶部提示处理后重试。"
    });
    expect(loadSavedProjectRecord).not.toHaveBeenCalled();
  });

});

describe("切空间的未保存修改衔接", () => {
  const action = { kind: "switch-space" as const, spaceId: "张三", label: "切换到空间“张三”" };

  // 由 beforeEach 从「替身就位后重新求值」的模块实例回填：这两个工厂在 switch-space 分支上会真调
  // switchToSpace，而该绑定的取值在生产模块求值那一刻就固定了（见文件头关于共享注册表的说明）。
  // 故不能直接用文件头静态导入的那两个同名导出 —— 静态导入在共享注册表下可能绑着别人的依赖。
  let createRequestAction: CanvasFactories["createRequestUnsavedChangeAction"];
  let createResolveAction: CanvasFactories["createResolveUnsavedChangeAction"];

  const createRequest = (saveRequired: boolean) => {
    const setPendingUnsavedAction = vi.fn();
    const request = createRequestAction({
      loadSavedProjectRecord: vi.fn(),
      saveRequired,
      setPendingUnsavedAction
    });
    return { request, setPendingUnsavedAction };
  };

  const createResolve = (pendingAction: typeof action, saveCurrentProject = vi.fn()) => {
    const setPendingUnsavedAction = vi.fn();
    const resolve = createResolveAction({
      loadSavedProjectRecord: vi.fn(),
      pendingUnsavedAction: pendingAction,
      saveCurrentProject,
      setPendingUnsavedAction
    });
    return { resolve, setPendingUnsavedAction };
  };

  beforeEach(async () => {
    switchToSpaceMock.mockReset();
    // 这两个工厂内部直接调 spaceSwitch.switchToSpace，静态导入的那份在共享注册表下
    // 可能绑着别的文件的真函数，必须取「替身就位后重新求值」的那一份（见文件头说明）。
    const factories = await loadFactoriesWithMockedDeps();
    createRequestAction = factories.createRequestUnsavedChangeAction;
    createResolveAction = factories.createResolveUnsavedChangeAction;
  });

  test("有未保存修改时只登记待确认操作，不直接切换", () => {
    const { request, setPendingUnsavedAction } = createRequest(true);

    request(action);

    expect(setPendingUnsavedAction).toHaveBeenCalledWith(action);
    expect(switchToSpaceMock).not.toHaveBeenCalled();
  });

  test("无未保存修改时直接切换，不进待确认状态", () => {
    const { request, setPendingUnsavedAction } = createRequest(false);

    request(action);

    expect(switchToSpaceMock).toHaveBeenCalledWith("张三");
    expect(setPendingUnsavedAction).not.toHaveBeenCalled();
  });

  test("确认保存后先落盘、成功后才切换", async () => {
    const order: string[] = [];
    // 保存桩**先让出一次微任务再记录**：否则「没 await 就切」也会得到相同顺序，
    // 这条断言就失去判别力（保存是同步 push 时，不 await 也排在切换之前）。
    const saveCurrentProject = vi.fn(async () => {
      await Promise.resolve();
      order.push("save");
      return true;
    });
    switchToSpaceMock.mockImplementation(() => {
      order.push("switch");
    });
    const { resolve } = createResolve(action, saveCurrentProject);

    await resolve("save");

    expect(order).toEqual(["save", "switch"]);
    expect(switchToSpaceMock).toHaveBeenCalledWith("张三");
  });

  test("保存失败时不切换", async () => {
    const saveCurrentProject = vi.fn().mockResolvedValue(false);
    const { resolve } = createResolve(action, saveCurrentProject);

    await resolve("save");

    expect(switchToSpaceMock).not.toHaveBeenCalled();
  });

  test("放弃修改时直接切换，不触发保存", async () => {
    const saveCurrentProject = vi.fn().mockResolvedValue(true);
    const { resolve } = createResolve(action, saveCurrentProject);

    await resolve("discard");

    expect(switchToSpaceMock).toHaveBeenCalledWith("张三");
    expect(saveCurrentProject).not.toHaveBeenCalled();
  });

  test("取消时只清空待确认操作，不发生任何切换", async () => {
    const { resolve, setPendingUnsavedAction } = createResolve(action);

    await resolve("cancel");

    expect(switchToSpaceMock).not.toHaveBeenCalled();
    expect(setPendingUnsavedAction).toHaveBeenCalledWith(null);
  });
});

describe("保存模型后的全局线路正式身份回填", () => {
  test("后台保存成功后刷新全局线路，再以正式节点建立未修改基线", async () => {
    const draftNode = createDefaultNode("ac-routable-line", { x: 100, y: 100 });
    draftNode.params._globalLineId = `draft-global-line:${draftNode.id}`;
    const savedNode = {
      ...draftNode,
      params: { ...draftNode.params, _globalLineId: "global-line-saved", idx: "12" }
    };
    const project = { version: 1 as const, name: "本地馈线", modelType: "馈线" as const, nodes: [draftNode], edges: [] };
    const savedProject = { ...project, nodes: [savedNode] };
    const record = { id: "project-1", name: "本地馈线", updatedAt: "2026-08-20T00:00:00.000Z", project };
    const savedRecord = { ...record, project: savedProject };
    const scheme = { id: "scheme-1", name: "主方案", updatedAt: record.updatedAt, projects: [record], children: [] };
    const finalizedNodes = [savedNode];
    const finalizeSavedGlobalLineProjectNodes = vi.fn().mockResolvedValue(finalizedNodes);
    const graphDirtyBaselineRef = { current: null as any };
    const save = createSaveCurrentProject({
      activeProjectKey: record.id,
      activeSchemeKey: scheme.id,
      backgroundPageRender: null,
      clearRefreshRecoveryProject: vi.fn(),
      colorPalette: {},
      currentGraphDirtyBaseline: () => ({ nodes: [draftNode] }),
      currentProject: () => project,
      deferredMoveOptimizationCancelRef: { current: null },
      deferredRoutableLineRouteRepairCancelRef: { current: null },
      finalizeSavedGlobalLineProjectNodes,
      findSchemeForProject: () => scheme,
      graphDirtyBaselineRef,
      projectById: new Map([[record.id, record]]),
      projectMeasurements: { version: 1, groups: [] },
      projectName: record.name,
      rememberPersistedSchemesPayload: vi.fn(),
      saveActiveProjectPointer: vi.fn(),
      saveBackendProjectRecord: vi.fn().mockResolvedValue(savedRecord),
      savedSchemePathForId: () => [scheme.name],
      savedUndoStackLengthRef: { current: 0 },
      schemes: [scheme],
      selectedSchemeId: scheme.id,
      serializeSchemesForStorage: (value: unknown) => value,
      setActiveProjectKey: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
      setProjectName: vi.fn(),
      setSchemes: vi.fn(),
      suppressNextGraphDirtyRef: { current: 0 },
      undoStack: [],
      upsertSavedProjectInScheme: (value: unknown) => value,
      writeOperationLog: vi.fn()
    });

    await expect(save()).resolves.toBe(true);
    expect(finalizeSavedGlobalLineProjectNodes).toHaveBeenCalledWith([savedNode]);
    expect(graphDirtyBaselineRef.current?.nodes).toBe(finalizedNodes);
  });
});

describe("线路端点调整的本图/全局维护方式切换", () => {
  function transitionScope(direction: "local-to-global" | "global-to-local") {
    const boundary = createDefaultNode("ac-station-load", { x: 300, y: 0 });
    boundary.params.model_id = "22";
    const ordinaryA = createDefaultNode("ac-source", { x: 0, y: 0 });
    const ordinaryB = createDefaultNode("ac-load", { x: 200, y: 0 });
    const target = direction === "local-to-global" ? boundary : ordinaryB;
    const line = createDefaultNode("ac-routable-line", { x: 100, y: 0 });
    line.params = {
      ...line.params,
      _routableLineSourceNodeId: ordinaryA.id,
      _routableLineTargetNodeId: direction === "global-to-local" ? boundary.id : ordinaryB.id,
      ...(direction === "global-to-local" ? { [GLOBAL_LINE_ID_PARAM]: "global-line-1", idx: "8" } : { idx: "2" })
    };
    const routedLine = {
      ...line,
      params: {
        ...line.params,
        _routableLineTargetNodeId: target.id
      }
    };
    const patchGraphNodes = vi.fn();
    const requestGlobalLineTransition = vi.fn();
    const setRoutableLineEndpointDrag = vi.fn();
    const nodes = [ordinaryA, ordinaryB, boundary, line];
    return {
      line,
      routedLine,
      patchGraphNodes,
      requestGlobalLineTransition,
      setRoutableLineEndpointDrag,
      finish: createFinishRoutableLineEndpointDrag({
        canvasBounds: { width: 1000, height: 800 },
        connectTargetPoint: () => ({ x: 200, y: 0 }),
        modelType: "厂站",
        nodeById: new Map(nodes.map((node) => [node.id, node])),
        nodes,
        patchGraphNodes,
        pushUndoSnapshot: vi.fn(),
        requestGlobalLineTransition,
        routableLineDeviceCanvasPoints: () => [{ x: 0, y: 0 }, { x: 100, y: 0 }],
        routableLineDeviceEndpointRefForNode: (node: any) => ({ nodeId: node.id }),
        routableLineDeviceEndpointRefs: () => ({ source: { nodeId: ordinaryA.id }, target: { nodeId: line.params._routableLineTargetNodeId } }),
        routableLineEndpointDrag: { nodeId: line.id, endpoint: "target", dropTarget: { node: target, terminalId: target.terminals[0]?.id ?? "t1" } },
        setCanvasSelectionScope: vi.fn(),
        setRoutableLineDeviceEndpointsPreservingRoute: () => routedLine,
        setRoutableLineEndpointDrag,
        setSelectedEdgeId: vi.fn(),
        setSelectedEdgeIds: vi.fn(),
        setSelectedNodeIds: vi.fn(),
        writeOperationLog: vi.fn()
      })
    };
  }

  test("本图线路接到边界设备时暂停提交并请求确认切换为全局维护", () => {
    const scope = transitionScope("local-to-global");
    scope.finish();
    expect(scope.requestGlobalLineTransition).toHaveBeenCalledWith(scope.line, scope.routedLine, "local-to-global");
    expect(scope.patchGraphNodes).not.toHaveBeenCalled();
    expect(scope.setRoutableLineEndpointDrag).toHaveBeenCalledWith(null);
  });

  test("全局线路脱离最后一个边界设备时暂停提交并请求确认切换为本图维护", () => {
    const scope = transitionScope("global-to-local");
    scope.finish();
    expect(scope.requestGlobalLineTransition).toHaveBeenCalledWith(scope.line, scope.routedLine, "global-to-local");
    expect(scope.patchGraphNodes).not.toHaveBeenCalled();
    expect(scope.setRoutableLineEndpointDrag).toHaveBeenCalledWith(null);
  });

  test("全局线路首末端都已关联时禁止把当前边界端改接到另一个边界设备并提示先删除另一端", () => {
    const boundaryA = createDefaultNode("ac-station-load", { x: 300, y: 0 });
    boundaryA.params.model_id = "22";
    const boundaryB = createDefaultNode("ac-feeder-load", { x: 400, y: 0 });
    boundaryB.params.model_id = "23";
    const ordinary = createDefaultNode("ac-source", { x: 0, y: 0 });
    const line = createDefaultNode("ac-routable-line", { x: 100, y: 0 });
    line.params = {
      ...line.params,
      _routableLineSourceNodeId: ordinary.id,
      _routableLineTargetNodeId: boundaryA.id,
      [GLOBAL_LINE_ID_PARAM]: "global-line-full",
      idx: "18"
    };
    const routedLine = {
      ...line,
      params: { ...line.params, _routableLineTargetNodeId: boundaryB.id }
    };
    const nodes = [ordinary, boundaryA, boundaryB, line];
    const patchGraphNodes = vi.fn();
    const setRoutableLineEndpointDrag = vi.fn();
    const conflictMessage = "该全局线路首末端都已关联，请先删除另一端关联，再调整本端。";
    const globalLineBoundaryAdjustmentConflictMessage = vi.fn(() => conflictMessage);
    const showGlobalMessage = vi.fn();
    (globalThis as any).showGlobalMessage = showGlobalMessage;

    createFinishRoutableLineEndpointDrag({
      canvasBounds: { width: 1000, height: 800 },
      connectTargetPoint: () => ({ x: 400, y: 0 }),
      globalLineBoundaryAdjustmentConflictMessage,
      modelType: "厂站",
      nodeById: new Map(nodes.map((node) => [node.id, node])),
      nodes,
      patchGraphNodes,
      pushUndoSnapshot: vi.fn(),
      requestGlobalLineTransition: vi.fn(),
      routableLineDeviceCanvasPoints: () => [{ x: 0, y: 0 }, { x: 300, y: 0 }],
      routableLineDeviceEndpointRefForNode: (node: any) => ({ nodeId: node.id }),
      routableLineDeviceEndpointRefs: () => ({ source: { nodeId: ordinary.id }, target: { nodeId: boundaryA.id } }),
      routableLineEndpointDrag: { nodeId: line.id, endpoint: "target", dropTarget: { node: boundaryB, terminalId: boundaryB.terminals[0]?.id ?? "t1" } },
      setCanvasSelectionScope: vi.fn(),
      setRoutableLineDeviceEndpointsPreservingRoute: () => routedLine,
      setRoutableLineEndpointDrag,
      setSelectedEdgeId: vi.fn(),
      setSelectedEdgeIds: vi.fn(),
      setSelectedNodeIds: vi.fn(),
      writeOperationLog: vi.fn()
    })();

    expect(globalLineBoundaryAdjustmentConflictMessage).toHaveBeenCalledWith(line, routedLine);
    expect(showGlobalMessage).toHaveBeenCalledWith(conflictMessage);
    expect(patchGraphNodes).not.toHaveBeenCalled();
    expect(setRoutableLineEndpointDrag).toHaveBeenCalledWith(null);
  });
});

describe("模型关联设备的线路连接前置条件", () => {
  test("model_id 未定义时拒绝作为线路起点并给出未定义提示", () => {
    const node = createDefaultNode("ac-station-source", { x: 100, y: 100 });
    const showGlobalMessage = vi.fn();
    vi.stubGlobal("showGlobalMessage", showGlobalMessage);
    const setRoutableLinePlacement = vi.fn();
    const start = createStartRoutableLineFromTerminal({
      activeLayerNodeIdSet: new Set([node.id]),
      applyRoutableLinePreviewState: vi.fn(),
      connectTargetPoint: vi.fn(),
      connectTargetTerminalType: () => "ac",
      routableLinePlacement: { template: createDefaultNode("ac-routable-line", { x: 0, y: 0 }) },
      routableLineTemplateTerminalType: () => "ac",
      setCanvasSelectionScope: vi.fn(),
      setContextMenu: vi.fn(),
      setMode: vi.fn(),
      setRoutableLinePlacement,
      setSelectedEdgeId: vi.fn(),
      setSelectedEdgeIds: vi.fn(),
      setSelectedNodeIds: vi.fn(),
      writeOperationLog: vi.fn()
    });

    expect(start(node, node.terminals[0].id)).toBe(false);
    expect(setRoutableLinePlacement).not.toHaveBeenCalled();
    expect(showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("未定义关联模型"));

    node.params.model_id = "11";
    expect(start(node, node.terminals[0].id)).toBe(true);
    expect(setRoutableLinePlacement).toHaveBeenCalledOnce();
  });

  test("模型关联负荷即使已定义 model_id 也不能作为线路起点", () => {
    const node = createDefaultNode("ac-feeder-load", { x: 100, y: 100 });
    node.params.model_id = "22";
    const showGlobalMessage = vi.fn();
    vi.stubGlobal("showGlobalMessage", showGlobalMessage);
    const setRoutableLinePlacement = vi.fn();
    const start = createStartRoutableLineFromTerminal({
      activeLayerNodeIdSet: new Set([node.id]),
      applyRoutableLinePreviewState: vi.fn(),
      connectTargetPoint: vi.fn(),
      connectTargetTerminalType: () => "ac",
      routableLinePlacement: { template: createDefaultNode("ac-routable-line", { x: 0, y: 0 }) },
      routableLineTemplateTerminalType: () => "ac",
      setCanvasSelectionScope: vi.fn(),
      setContextMenu: vi.fn(),
      setMode: vi.fn(),
      setRoutableLinePlacement,
      setSelectedEdgeId: vi.fn(),
      setSelectedEdgeIds: vi.fn(),
      setSelectedNodeIds: vi.fn(),
      writeOperationLog: vi.fn()
    });

    expect(start(node, node.terminals[0].id)).toBe(false);
    expect(setRoutableLinePlacement).not.toHaveBeenCalled();
    expect(showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("只能位于线路末端"));
  });

  test("model_id 未定义时拒绝作为线路终点，且最终提交入口仍会防御性拒绝", async () => {
    const sourceNode = createDefaultNode("ac-source", { x: 100, y: 100 });
    const targetNode = createDefaultNode("ac-feeder-load", { x: 400, y: 100 });
    const template = DEVICE_LIBRARY_BY_KIND.get("ac-routable-line")!;
    const commitRoutableLineDevice = vi.fn();
    const requestGlobalLinePlacement = vi.fn();
    const showGlobalMessage = vi.fn();
    vi.stubGlobal("showGlobalMessage", showGlobalMessage);
    const placement = {
      template,
      source: { node: sourceNode, terminalId: sourceNode.terminals[0].id }
    };
    const finish = createFinishRoutableLineToTarget({
      commitRoutableLineDevice,
      connectTargetTerminalType: () => "ac",
      modelType: "馈线",
      requestGlobalLinePlacement,
      routableLinePlacement: placement,
      routableLineTemplateTerminalType: () => "ac",
      writeOperationLog: vi.fn()
    });
    const target = { node: targetNode, terminalId: targetNode.terminals[0].id };

    await expect(finish(target)).resolves.toBe(false);
    expect(commitRoutableLineDevice).not.toHaveBeenCalled();
    expect(showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("未定义关联模型"));

    showGlobalMessage.mockClear();
    const defensiveCommit = createCommitRoutableLineDevice({ nodes: [], writeOperationLog: vi.fn() });
    await expect(defensiveCommit(template, placement.source, target)).resolves.toBe(false);
    expect(showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("未定义关联模型"));

    targetNode.params.model_id = "22";
    commitRoutableLineDevice.mockResolvedValue(true);
    await expect(finish(target)).resolves.toBe(true);
    expect(requestGlobalLinePlacement).toHaveBeenCalledOnce();
  });

  test("模型关联电源不能作为末端，两端也不能同时为模型关联设备，最终提交入口仍会拒绝", async () => {
    const ordinarySource = createDefaultNode("ac-source", { x: 100, y: 100 });
    const stationSource = createDefaultNode("ac-station-source", { x: 400, y: 100 });
    stationSource.params.model_id = "22";
    const feederLoad = createDefaultNode("ac-feeder-load", { x: 600, y: 100 });
    feederLoad.params.model_id = "33";
    const template = DEVICE_LIBRARY_BY_KIND.get("ac-routable-line")!;
    const requestGlobalLinePlacement = vi.fn();
    const showGlobalMessage = vi.fn();
    vi.stubGlobal("showGlobalMessage", showGlobalMessage);

    const finish = createFinishRoutableLineToTarget({
      commitRoutableLineDevice: vi.fn(),
      connectTargetTerminalType: () => "ac",
      modelType: "馈线",
      requestGlobalLinePlacement,
      routableLinePlacement: {
        template,
        source: { node: ordinarySource, terminalId: ordinarySource.terminals[0].id }
      },
      routableLineTemplateTerminalType: () => "ac",
      writeOperationLog: vi.fn()
    });
    await expect(finish({ node: stationSource, terminalId: stationSource.terminals[0].id })).resolves.toBe(false);
    expect(showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("只能位于线路首端"));
    expect(requestGlobalLinePlacement).not.toHaveBeenCalled();

    showGlobalMessage.mockClear();
    const finishBoth = createFinishRoutableLineToTarget({
      commitRoutableLineDevice: vi.fn(),
      connectTargetTerminalType: () => "ac",
      modelType: "馈线",
      requestGlobalLinePlacement,
      routableLinePlacement: {
        template,
        source: { node: stationSource, terminalId: stationSource.terminals[0].id }
      },
      routableLineTemplateTerminalType: () => "ac",
      writeOperationLog: vi.fn()
    });
    await expect(finishBoth({ node: feederLoad, terminalId: feederLoad.terminals[0].id })).resolves.toBe(false);
    expect(showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("两端不能同时"));

    showGlobalMessage.mockClear();
    const defensiveCommit = createCommitRoutableLineDevice({ nodes: [], writeOperationLog: vi.fn() });
    await expect(defensiveCommit(
      template,
      { node: ordinarySource, terminalId: ordinarySource.terminals[0].id },
      { node: stationSource, terminalId: stationSource.terminals[0].id }
    )).resolves.toBe(false);
    expect(showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("只能位于线路首端"));
  });

  test("线路端点重接到 model_id 未定义的模型关联设备时保留原连接", () => {
    const source = createDefaultNode("ac-source", { x: 0, y: 0 });
    const target = createDefaultNode("ac-district-load", { x: 300, y: 0 });
    const line = createDefaultNode("ac-routable-line", { x: 100, y: 0 });
    const nodes = [source, target, line];
    const patchGraphNodes = vi.fn();
    const setRoutableLineEndpointDrag = vi.fn();
    const showGlobalMessage = vi.fn();
    vi.stubGlobal("showGlobalMessage", showGlobalMessage);

    createFinishRoutableLineEndpointDrag({
      nodeById: new Map(nodes.map((node) => [node.id, node])),
      nodes,
      patchGraphNodes,
      routableLineEndpointDrag: {
        nodeId: line.id,
        endpoint: "target",
        dropTarget: { node: target, terminalId: target.terminals[0].id }
      },
      setRoutableLineEndpointDrag,
      writeOperationLog: vi.fn()
    })();

    expect(patchGraphNodes).not.toHaveBeenCalled();
    expect(setRoutableLineEndpointDrag).toHaveBeenCalledWith(null);
    expect(showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("未定义关联模型"));
  });

  function modelAssociationEndpointRewireScope(
    endpoint: "source" | "target",
    currentSource: ReturnType<typeof createDefaultNode>,
    currentTarget: ReturnType<typeof createDefaultNode>,
    dropTarget: ReturnType<typeof createDefaultNode>
  ) {
    const line = createDefaultNode("ac-routable-line", { x: 100, y: 0 });
    line.params = {
      ...line.params,
      _routableLineSourceNodeId: currentSource.id,
      _routableLineTargetNodeId: currentTarget.id
    };
    const routedLine = {
      ...line,
      params: {
        ...line.params,
        ...(endpoint === "source"
          ? { _routableLineSourceNodeId: dropTarget.id }
          : { _routableLineTargetNodeId: dropTarget.id })
      }
    };
    const nodes = [currentSource, currentTarget, dropTarget, line];
    const patchGraphNodes = vi.fn();
    const requestGlobalLineTransition = vi.fn();
    const setRoutableLineEndpointDrag = vi.fn();
    const showGlobalMessage = vi.fn();
    vi.stubGlobal("showGlobalMessage", showGlobalMessage);

    return {
      patchGraphNodes,
      requestGlobalLineTransition,
      setRoutableLineEndpointDrag,
      showGlobalMessage,
      finish: createFinishRoutableLineEndpointDrag({
        canvasBounds: { width: 1000, height: 800 },
        connectTargetPoint: () => ({ x: 500, y: 0 }),
        modelType: "馈线",
        nodeById: new Map(nodes.map((node) => [node.id, node])),
        nodes,
        patchGraphNodes,
        pushUndoSnapshot: vi.fn(),
        requestGlobalLineTransition,
        routableLineDeviceCanvasPoints: () => [{ x: 0, y: 0 }, { x: 300, y: 0 }],
        routableLineDeviceEndpointRefForNode: (node: any) => ({ nodeId: node.id }),
        routableLineDeviceEndpointRefs: () => ({
          source: { nodeId: currentSource.id },
          target: { nodeId: currentTarget.id }
        }),
        routableLineEndpointDrag: {
          nodeId: line.id,
          endpoint,
          dropTarget: { node: dropTarget, terminalId: dropTarget.terminals[0].id }
        },
        setCanvasSelectionScope: vi.fn(),
        setRoutableLineDeviceEndpointsPreservingRoute: () => routedLine,
        setRoutableLineEndpointDrag,
        setSelectedEdgeId: vi.fn(),
        setSelectedEdgeIds: vi.fn(),
        setSelectedNodeIds: vi.fn(),
        writeOperationLog: vi.fn()
      })
    };
  }

  test("线路首端重接到模型关联负荷时保留原连接", () => {
    const ordinarySource = createDefaultNode("ac-source", { x: 0, y: 0 });
    const ordinaryTarget = createDefaultNode("ac-load", { x: 300, y: 0 });
    const associationLoad = createDefaultNode("ac-district-load", { x: 500, y: 0 });
    associationLoad.params.model_id = "31";
    const scope = modelAssociationEndpointRewireScope("source", ordinarySource, ordinaryTarget, associationLoad);

    scope.finish();

    expect(scope.showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("只能位于线路末端"));
    expect(scope.patchGraphNodes).not.toHaveBeenCalled();
    expect(scope.requestGlobalLineTransition).not.toHaveBeenCalled();
    expect(scope.setRoutableLineEndpointDrag).toHaveBeenCalledWith(null);
  });

  test("线路末端重接到模型关联电源时保留原连接", () => {
    const ordinarySource = createDefaultNode("ac-source", { x: 0, y: 0 });
    const ordinaryTarget = createDefaultNode("ac-load", { x: 300, y: 0 });
    const associationSource = createDefaultNode("ac-feeder-source", { x: 500, y: 0 });
    associationSource.params.model_id = "32";
    const scope = modelAssociationEndpointRewireScope("target", ordinarySource, ordinaryTarget, associationSource);

    scope.finish();

    expect(scope.showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("只能位于线路首端"));
    expect(scope.patchGraphNodes).not.toHaveBeenCalled();
    expect(scope.requestGlobalLineTransition).not.toHaveBeenCalled();
    expect(scope.setRoutableLineEndpointDrag).toHaveBeenCalledWith(null);
  });

  test("端点重接后两端均为模型关联设备时保留原连接", () => {
    const associationSource = createDefaultNode("ac-station-source", { x: 0, y: 0 });
    associationSource.params.model_id = "33";
    const ordinaryTarget = createDefaultNode("ac-load", { x: 300, y: 0 });
    const associationLoad = createDefaultNode("ac-district-load", { x: 500, y: 0 });
    associationLoad.params.model_id = "34";
    const scope = modelAssociationEndpointRewireScope("target", associationSource, ordinaryTarget, associationLoad);

    scope.finish();

    expect(scope.showGlobalMessage).toHaveBeenCalledWith(expect.stringContaining("两端不能同时"));
    expect(scope.patchGraphNodes).not.toHaveBeenCalled();
    expect(scope.requestGlobalLineTransition).not.toHaveBeenCalled();
    expect(scope.setRoutableLineEndpointDrag).toHaveBeenCalledWith(null);
  });
});

describe("普通连接线手势和全局线路边界", () => {
  function connectionScope(modelType: "厂站" | "其他", targetKind: "ac-station-source" | "ac-load" = "ac-station-source") {
    const source = createDefaultNode("ac-source", { x: 100, y: 200 });
    const target = createDefaultNode(targetKind, { x: 500, y: 200 });
    const manualPoints = [{ x: 260, y: 140 }, { x: 420, y: 140 }];
    const commitNewConnectionEdge = vi.fn(() => true);
    const requestGlobalLinePlacement = vi.fn(() => true);
    const resetConnectPreviewState = vi.fn();
    const setConnectSource = vi.fn();
    const connectSource = {
      nodeId: source.id,
      terminalId: source.terminals[0].id,
      manualPoints
    };
    const finish = createFinishConnectToTarget({
      busAnchorFromPoint: vi.fn(),
      canConnectTerminals,
      commitNewConnectionEdge,
      connectPreviewPointRef: { current: getTerminalPoint(target, target.terminals[0].id) },
      connectSource,
      getTerminalPoint,
      isBusNode,
      libraryTemplateByKind: DEVICE_LIBRARY_BY_KIND,
      modelType,
      requestGlobalLinePlacement,
      resetConnectPreviewState,
      setConnectSource,
      visibleNodeById: new Map([[source.id, source], [target.id, target]]),
      writeOperationLog: vi.fn()
    });
    return {
      source,
      target,
      manualPoints,
      commitNewConnectionEdge,
      requestGlobalLinePlacement,
      resetConnectPreviewState,
      setConnectSource,
      finish
    };
  }

  test("厂站模型中普通连接线不能连接厂站电源，也不能转换为线路设备", () => {
    const scope = connectionScope("厂站");
    const target = { node: scope.target, terminalId: scope.target.terminals[0].id };

    expect(scope.finish(target)).toBe(false);
    expect(scope.requestGlobalLinePlacement).not.toHaveBeenCalled();
    expect(scope.commitNewConnectionEdge).not.toHaveBeenCalled();
  });

  test("普通设备之间仍保留普通连接线行为", () => {
    const scope = connectionScope("其他", "ac-load");
    const target = { node: scope.target, terminalId: scope.target.terminals[0].id };

    expect(scope.finish(target)).toBe(true);
    expect(scope.requestGlobalLinePlacement).not.toHaveBeenCalled();
    expect(scope.commitNewConnectionEdge).toHaveBeenCalledOnce();
  });
});

function createLoadScope(overrides: Record<string, unknown> = {}) {
  const noop = vi.fn();
  const scope: Record<string, unknown> = {
    CANVAS_INITIAL_LOD_NODE_DETAIL_LIMIT: 500,
    DEFAULT_CANVAS_BACKGROUND: "#ffffff",
    DEFAULT_CANVAS_HEIGHT: 800,
    DEFAULT_CANVAS_WIDTH: 1200,
    DEFAULT_CURRENT_UNIT: "A",
    DEFAULT_MODEL_LAYER_ID: "layer-default",
    DEFAULT_POWER_BASE_VALUE: 100,
    DEFAULT_POWER_UNIT: "MW",
    DEFAULT_VOLTAGE_UNIT: "kV",
    EMPTY_TOPOLOGY: {},
    INITIAL_TOPOLOGY_STATUS: { state: "idle" },
    assignMissingDeviceIndexes: (nodes: unknown[]) => ({ nodes, counters: {} }),
    cachedRoutedEdgesRef: { current: [] },
    canvasFrameRef: { current: null },
    clearNodeDragMoveSchedule: noop,
    clearRefreshRecoveryProject: noop,
    currentModelSelectionRef: { current: { projectKey: "", schemeKey: "", loading: false } },
    deferredMoveOptimizationCancelRef: { current: null },
    deferredRoutableLineRouteRepairCancelRef: { current: null },
    dragUndoCapturedRef: { current: false },
    draggingRef: { current: null },
    findSchemeForProject: () => undefined,
    fitWholeCanvasViewBox: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    hideImperativeMultiNodeDragOverlay: noop,
    lastBusTerminalSyncEndpointRevisionRef: { current: 0 },
    libraryTemplateByKind: new Map(),
    lockProjectEdgeTerminals: (project: unknown) => project,
    measurementConfig: { groupDefaults: {}, measurementTypes: [], deviceProfiles: [] },
    normalizeModelGroups: () => [],
    normalizeNodeTerminalsByTemplate: (node: unknown) => node,
    normalizeNodeTerminalsWithTemplate: (node: unknown) => node,
    normalizeProjectLayers: (project: any) => ({ ...project, layers: project.layers ?? [], activeLayerId: project.activeLayerId ?? "layer-default" }),
    normalizeProjectMeasurements: (measurements: unknown) => measurements,
    pendingBusTerminalSyncNodeIdsRef: { current: new Set() },
    pendingRouteEdgeIdsRef: { current: new Set() },
    pendingStoredRouteEdgeIdsRef: { current: new Set() },
    reconcileNodeWithDefinition: (node: unknown) => node,
    reconcileProjectMeasurementsWithConfig: (measurements: unknown) => measurements,
    rebuildRoutableLineDeviceRouteUpdates: vi.fn(() => []),
    requestCanvasFrameCenter: noop,
    resetConnectPreviewState: noop,
    resolveConfiguredBackgroundLayerIds: () => [],
    selectSingleProject: noop,
    setActiveLayerId: noop,
    setActiveProjectKey: noop,
    setActiveSchemeKey: noop,
    setAllowAutoExpandCanvas: noop,
    setBackgroundLayerIds: noop,
    setBackgroundProjectId: noop,
    setCanvasBackgroundColor: noop,
    setCanvasBackgroundImage: noop,
    setCanvasBackgroundImageAssetId: noop,
    setCanvasHeight: noop,
    setCanvasPanning: noop,
    setCanvasSelectionScope: noop,
    setCanvasVisibleViewBox: noop,
    setCanvasWidth: noop,
    setConnectSource: noop,
    setCurrentUnit: noop,
    setDeviceIndexCounters: noop,
    setDragging: noop,
    setElectricFlowSettings: noop,
    setElectricFlowVisible: noop,
    setGraphArrays: noop,
    setGroups: noop,
    setHasUnsavedChanges: noop,
    setInitialCanvasDetailHydrationLimit: noop,
    setInitialCanvasLodActive: noop,
    setLayers: noop,
    setManualPathDrag: noop,
    setMarquee: noop,
    setModifierSelectionPress: noop,
    setPowerBaseValue: noop,
    setPowerUnit: noop,
    setProjectMeasurements: noop,
    setProjectIdx: noop,
    setProjectName: noop,
    setRewiring: noop,
    setRouteRenderingReady: noop,
    setSelectedEdgeId: noop,
    setSelectedEdgeIds: noop,
    setSelectedNodeIds: noop,
    setFeeder: noop,
    setModelType: noop,
    setSubcontrolarea: noop,
    setSubstation: noop,
    setTaiqu: noop,
    setTerminalPress: noop,
    setTopology: noop,
    setTopologyErrors: noop,
    setTopologyStatus: noop,
    setTransformDrag: noop,
    setUndoStack: noop,
    setViewBox: noop,
    setVoltageUnit: noop,
    suppressNextGraphDirtyRef: { current: 0 },
    isLineSegmentBusNode,
    isRoutableLineDeviceKind,
    writeOperationLog: noop,
    ...overrides
  };
  // 记录加载器优先走注入的协同加载器；夹具里默认退回同步 mock，保持既有断言不变。
  scope.cooperativeLoadSavedProject = overrides.cooperativeLoadSavedProject ?? (async (targetScope: any, project: any, schemeId: string) => {
    targetScope.loadSavedProject?.(project, schemeId);
    return true;
  });
  return scope;
}

describe("模型行加载进度状态", () => {
  const summaryProject = (id: string) => ({
    id,
    name: id,
    project: { name: id, __summaryOnly: true }
  }) as any;

  const createLoadRecord = (scope: Record<string, unknown>) =>
    loadFactoriesWithMockedDeps().then(({ createLoadSavedProjectRecord }) =>
      createLoadSavedProjectRecord(scope as never)
    );
  const progressCalls = (setLoadingModel: ReturnType<typeof vi.fn>) =>
    setLoadingModel.mock.calls.map(([state]) => state === null ? null : [state.projectId, state.progress]);

  test("快速切换时旧请求完成不会清掉新模型的进度状态", async () => {
    const pendingRequests = new Map<string, (project: unknown) => void>();
    const setLoadingModel = vi.fn();
    const scope = createLoadScope({
      projectLoadTokenRef: { current: 0 },
      currentModelSelectionRef: { current: { projectKey: "", schemeKey: "", loading: false } },
      findSchemeForProject: () => undefined,
      savedProjectRecordIsSummary: () => true,
      schemePathForProject: () => ["方案"],
      schemePathForScheme: () => [],
      fetchBackendProjectRecord: (_path: string[], name: string) => new Promise((resolve) => {
        pendingRequests.set(name, resolve);
      }),
      loadSavedProject: vi.fn(),
      setLoadingModel,
      showGlobalMessage: vi.fn()
    });
    const loadSavedProjectRecord = await createLoadRecord(scope);

    const firstLoad = loadSavedProjectRecord(summaryProject("model-a"));
    await Promise.resolve();
    const secondLoad = loadSavedProjectRecord(summaryProject("model-b"));
    await Promise.resolve();
    expect(progressCalls(setLoadingModel)).toEqual([
      ["model-a", 0], ["model-a", 15], ["model-b", 0], ["model-b", 15]
    ]);

    pendingRequests.get("model-a")?.({
      ...summaryProject("model-a"),
      project: { version: 1, name: "model-a", nodes: [], edges: [] }
    });
    await firstLoad;
    expect(progressCalls(setLoadingModel)).toEqual([
      ["model-a", 0], ["model-a", 15], ["model-b", 0], ["model-b", 15]
    ]);

    pendingRequests.get("model-b")?.({
      ...summaryProject("model-b"),
      project: { version: 1, name: "model-b", nodes: [], edges: [] }
    });
    await secondLoad;
    expect(progressCalls(setLoadingModel)).toEqual([
      ["model-a", 0], ["model-a", 15], ["model-b", 0], ["model-b", 15],
      ["model-b", 65], ["model-b", 85], ["model-b", 100], null
    ]);
  });

  test("读取失败后清除对应模型的进度状态", async () => {
    const setLoadingModel = vi.fn();
    const scope = createLoadScope({
      projectLoadTokenRef: { current: 0 },
      currentModelSelectionRef: { current: { projectKey: "", schemeKey: "", loading: false } },
      findSchemeForProject: () => undefined,
      savedProjectRecordIsSummary: () => true,
      schemePathForProject: () => ["方案"],
      schemePathForScheme: () => [],
      fetchBackendProjectRecord: vi.fn().mockRejectedValue(new Error("读取失败")),
      loadSavedProject: vi.fn(),
      setLoadingModel,
      showGlobalMessage: vi.fn()
    });
    const loadSavedProjectRecord = await createLoadRecord(scope);

    await expect(loadSavedProjectRecord(summaryProject("model-failed"))).resolves.toBe(false);

    expect(progressCalls(setLoadingModel)).toEqual([["model-failed", 0], ["model-failed", 15], null]);
  });

  test("切换模型时画布保持原样，只记住上一个模型以便提交失败时重建", async () => {
    const setGraphArrays = vi.fn();
    const setLoadingModel = vi.fn();
    const previousRecord = { id: "model-old", name: "旧模型" };
    const scope = createLoadScope({
      projectLoadTokenRef: { current: 0 },
      currentModelSelectionRef: { current: { projectKey: "model-old", schemeKey: "s1", loading: false } },
      activeProjectKey: "model-old",
      modelLoadPreviousRef: { current: null },
      findSavedProjectRecordInSchemes: () => ({ project: previousRecord, scheme: { id: "s1" } }),
      savedProjectRecordIsSummary: () => true,
      schemePathForProject: () => ["方案"],
      schemePathForScheme: () => [],
      fetchBackendProjectRecord: () => new Promise(() => {}),
      setLoadingModel,
      setGraphArrays,
      showGlobalMessage: vi.fn()
    });
    const loadSavedProjectRecord = await createLoadRecord(scope);

    void loadSavedProjectRecord(summaryProject("model-big"));

    // 新模型没有完全加载完之前，画布上还是原模型：不清空、不写任何图状态。
    expect(setGraphArrays).not.toHaveBeenCalled();
    expect(setLoadingModel).toHaveBeenCalledWith(expect.objectContaining({
      projectId: "model-big",
      name: "model-big",
      progress: 0
    }));
    expect((scope as any).modelLoadPreviousRef.current).toEqual({ project: previousRecord, schemeId: "s1" });
  });

  test("取消加载只是撤掉这次加载：不重载原模型，也不写画布状态", async () => {
    const tokenRef = { current: 0 };
    const selectionRef = { current: { projectKey: "model-old", schemeKey: "s1", loading: false } };
    const previousRecord = { id: "model-old", name: "旧模型" };
    const loadSavedProject = vi.fn();
    const loadSavedProjectRecordMock = vi.fn().mockResolvedValue(true);
    const setGraphArrays = vi.fn();
    const setLoadingModel = vi.fn();
    const selectSingleProject = vi.fn();
    let resolveFetch: (value: unknown) => void = () => {};
    const scope = createLoadScope({
      projectLoadTokenRef: tokenRef,
      currentModelSelectionRef: selectionRef,
      activeProjectKey: "model-old",
      modelLoadPreviousRef: { current: null },
      findSavedProjectRecordInSchemes: () => ({ project: previousRecord, scheme: { id: "s1" } }),
      savedProjectRecordIsSummary: () => true,
      schemePathForProject: () => ["方案"],
      schemePathForScheme: () => [],
      fetchBackendProjectRecord: () => new Promise((resolve) => { resolveFetch = resolve; }),
      loadSavedProject,
      loadSavedProjectRecord: loadSavedProjectRecordMock,
      selectSingleProject,
      setLoadingModel,
      setGraphArrays,
      showGlobalMessage: vi.fn()
    });
    (scope as any).loadingModel = { projectId: "model-new", name: "新模型", progress: 40 };
    const loadSavedProjectRecord = await createLoadRecord(scope);

    const pending = loadSavedProjectRecord(summaryProject("model-new"));
    await Promise.resolve();
    createCancelProjectLoad(scope as never)();

    // 取消 = 令牌自增 + 收起遮罩；画布本来就还是原模型，不需要（也不允许）再加载一次。
    expect(tokenRef.current).toBe(2);
    expect(selectionRef.current.loading).toBe(false);
    expect(setLoadingModel).toHaveBeenCalledWith(null);
    expect(loadSavedProjectRecordMock).not.toHaveBeenCalled();
    expect(setGraphArrays).not.toHaveBeenCalled();
    // 左树的选中态跟着回到原模型，不能高亮着一个没打开的新模型。
    expect(selectSingleProject).toHaveBeenCalledWith("s1", "model-old");

    resolveFetch({ version: 1, name: "model-new", nodes: [], edges: [] });
    await expect(pending).resolves.toBe(false);
    expect(loadSavedProject).not.toHaveBeenCalled();
  });
  test("首次打开就取消时收回左树高亮", async () => {
    const tokenRef = { current: 0 };
    const clearRecordSelection = vi.fn();
    const setLoadingModel = vi.fn();
    let resolveFetch: (value: unknown) => void = () => {};
    const scope = createLoadScope({
      projectLoadTokenRef: tokenRef,
      currentModelSelectionRef: { current: { projectKey: "", schemeKey: "", loading: false } },
      activeProjectKey: "",
      modelLoadPreviousRef: { current: null },
      savedProjectRecordIsSummary: () => true,
      schemePathForProject: () => ["方案"],
      schemePathForScheme: () => [],
      fetchBackendProjectRecord: () => new Promise((resolve) => { resolveFetch = resolve; }),
      clearRecordSelection,
      setLoadingModel,
      showGlobalMessage: vi.fn()
    });
    (scope as any).loadingModel = { projectId: "model-first", name: "首个模型", progress: 20 };
    const loadSavedProjectRecord = await createLoadRecord(scope);

    const pending = loadSavedProjectRecord(summaryProject("model-first"));
    await Promise.resolve();
    createCancelProjectLoad(scope as never)();

    expect(setLoadingModel).toHaveBeenCalledWith(null);
    expect(clearRecordSelection).toHaveBeenCalled();

    resolveFetch({ version: 1, name: "model-first", nodes: [], edges: [] });
    await expect(pending).resolves.toBe(false);
  });

  test("加载失败时保留原模型，只收起遮罩并提示", async () => {
    const setGraphArrays = vi.fn();
    const setLoadingModel = vi.fn();
    const loadSavedProjectRecordMock = vi.fn().mockResolvedValue(true);
    const previousRecord = { id: "model-old", name: "旧模型" };
    const scope = createLoadScope({
      projectLoadTokenRef: { current: 0 },
      currentModelSelectionRef: { current: { projectKey: "model-old", schemeKey: "s1", loading: false } },
      activeProjectKey: "model-old",
      modelLoadPreviousRef: { current: null },
      findSavedProjectRecordInSchemes: () => ({ project: previousRecord, scheme: { id: "s1" } }),
      savedProjectRecordIsSummary: () => true,
      schemePathForProject: () => ["方案"],
      schemePathForScheme: () => [],
      fetchBackendProjectRecord: vi.fn().mockRejectedValue(new Error("读取失败")),
      loadSavedProjectRecord: loadSavedProjectRecordMock,
      setLoadingModel,
      setGraphArrays,
      showGlobalMessage: vi.fn()
    });
    const loadSavedProjectRecord = await createLoadRecord(scope);

    await expect(loadSavedProjectRecord(summaryProject("model-bad"))).resolves.toBe(false);

    // 预计算阶段失败：画布没被动过，原模型还在，直接收起遮罩。
    expect(loadSavedProjectRecordMock).not.toHaveBeenCalled();
    expect(setLoadingModel).toHaveBeenCalledWith(null);
    expect(setGraphArrays).not.toHaveBeenCalled();
  });
  test("恢复加载失败时清空模型身份，避免停留在空画布", async () => {
    const clearActiveProjectDisplay = vi.fn();
    const setLoadingModel = vi.fn();
    const previousRecord = { id: "model-old", name: "旧模型" };
    const scope = createLoadScope({
      projectLoadTokenRef: { current: 0 },
      currentModelSelectionRef: { current: { projectKey: "model-old", schemeKey: "s1", loading: false } },
      activeProjectKey: "model-old",
      modelLoadPreviousRef: { current: { project: previousRecord, schemeId: "s1" } },
      findSavedProjectRecordInSchemes: () => ({ project: previousRecord, scheme: { id: "s1" } }),
      savedProjectRecordIsSummary: () => true,
      schemePathForProject: () => ["方案"],
      schemePathForScheme: () => [],
      fetchBackendProjectRecord: vi.fn().mockRejectedValue(new Error("读取失败")),
      clearActiveProjectDisplay,
      setLoadingModel,
      showGlobalMessage: vi.fn()
    });
    const loadSavedProjectRecord = await createLoadRecord(scope);

    await expect(loadSavedProjectRecord(summaryProject("model-old"), "s1", undefined, { restoring: true })).resolves.toBe(false);

    expect(setLoadingModel).toHaveBeenCalledWith(null);
    expect(clearActiveProjectDisplay).toHaveBeenCalledWith("模型恢复失败：model-old");
    // 恢复加载不再改写回滚目标
    expect((scope as any).modelLoadPreviousRef.current).toEqual({ project: previousRecord, schemeId: "s1" });
  });

  test("完整缓存模型提交前让浏览器绘制进度行", async () => {
    const animationFrames: FrameRequestCallback[] = [];
    let clearCompletedProgress: (() => void) | undefined;
    let clearDelay = 0;
    vi.stubGlobal("window", {
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        animationFrames.push(callback);
        return animationFrames.length;
      },
      setTimeout: (callback: () => void, delay: number) => {
        clearCompletedProgress = callback;
        clearDelay = delay;
        return 1;
      }
    });
    try {
      const setLoadingModel = vi.fn();
      const loadSavedProject = vi.fn();
      const scope = createLoadScope({
        projectLoadTokenRef: { current: 0 },
        savedProjectRecordIsSummary: () => false,
        loadSavedProject,
        setLoadingModel
      });
      const loadSavedProjectRecord = await createLoadRecord(scope);
      const load = loadSavedProjectRecord({
        id: "model-cached",
        name: "缓存模型",
        project: { version: 1, name: "缓存模型", nodes: [], edges: [] }
      } as any);
      const flushAnimationFrame = async () => {
        for (let attempt = 0; animationFrames.length === 0 && attempt < 5; attempt += 1) {
          await Promise.resolve();
        }
        const callback = animationFrames.shift();
        expect(callback).toBeTypeOf("function");
        callback?.(0);
        await Promise.resolve();
        await Promise.resolve();
      };

      expect(progressCalls(setLoadingModel)).toEqual([["model-cached", 0]]);
      expect(animationFrames).toHaveLength(1);
      expect(loadSavedProject).not.toHaveBeenCalled();

      for (let frame = 0; frame < 4; frame += 1) {
        await flushAnimationFrame();
      }
      expect(progressCalls(setLoadingModel)).toEqual([
        ["model-cached", 0], ["model-cached", 35], ["model-cached", 70]
      ]);
      expect(loadSavedProject).not.toHaveBeenCalled();

      await flushAnimationFrame();
      await flushAnimationFrame();
      await expect(load).resolves.toBe(true);
      expect(loadSavedProject).toHaveBeenCalledTimes(1);
      expect(progressCalls(setLoadingModel)).toEqual([
        ["model-cached", 0], ["model-cached", 35], ["model-cached", 70],
        ["model-cached", 100]
      ]);
      expect(clearDelay).toBeGreaterThanOrEqual(160);
      expect(clearCompletedProgress).toBeTypeOf("function");

      clearCompletedProgress?.();
      expect(progressCalls(setLoadingModel).at(-1)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("初始草稿已指向同一模型且初始 schemes 为空时，恢复加载后解除 loading 锁并允许立即保存", async () => {
    const projectKey = "project:%E6%96%B0%E5%BB%BA%E6%96%B9%E6%A1%88/%E6%96%B0%E5%BB%BA%E6%A8%A1%E5%9E%8B";
    const fullProject = {
      version: 1,
      name: "新建模型",
      idx: 1,
      nodes: [createDefaultNode("ac-source", { x: 320, y: 240 })],
      edges: []
    };
    const summaryRecord = {
      id: projectKey,
      name: "新建模型",
      project: { version: 1, name: "新建模型", idx: 1, __summaryOnly: true }
    };
    const backendScheme = {
      id: "1",
      schemeId: 1,
      name: "新建方案",
      projects: [summaryRecord],
      children: []
    };
    const currentModelSelectionRef = {
      current: { projectKey, schemeKey: "1", loading: false }
    };
    const setHasUnsavedChanges = vi.fn();
    const saveBackendProjectRecord = vi.fn(async (_path: string[], record: unknown) => record);

    const { createLoadSavedProject, createLoadSavedProjectRecord } = await loadFactoriesWithMockedDeps();
    const loadScope = createLoadScope({
      activeProjectKey: projectKey,
      activeSchemeKey: "1",
      currentModelSelectionRef,
      loadSavedProject: vi.fn(),
      projectLoadTokenRef: { current: 0 },
      schemes: [],
      findSchemeForProject: () => undefined,
      savedProjectRecordIsSummary: (record: { project?: { __summaryOnly?: boolean } }) => Boolean(record?.project?.__summaryOnly),
      schemePathForScheme: (id: string, records?: Array<{ id: string; name: string }>) =>
        records?.find((item) => item.id === id) ? ["新建方案"] : [],
      schemePathForProject: () => ["新建方案"],
      fetchBackendProjectRecord: vi.fn(async () => ({
        id: projectKey,
        name: "新建模型",
        project: fullProject
      })),
      setSchemes: vi.fn(),
      suppressNextBackendSchemeSyncRef: { current: false },
      upsertSavedProjectInScheme: (records: unknown[]) => records
    });
    (loadScope as Record<string, unknown>).loadSavedProject = createLoadSavedProject(loadScope as never);
    const loadSavedProjectRecord = createLoadSavedProjectRecord(loadScope as never);

    await expect(
      loadSavedProjectRecord(summaryRecord as never, undefined, [backendScheme] as never)
    ).resolves.toBe(true);

    expect(currentModelSelectionRef.current).toEqual({
      projectKey,
      schemeKey: "1",
      loading: false
    });

    const hydratedRecord = { id: projectKey, name: "新建模型", project: fullProject };
    const hydratedScheme = { ...backendScheme, projects: [hydratedRecord] };
    const saveCurrentProject = createSaveCurrentProject({
      activeProjectKey: projectKey,
      activeSchemeKey: "1",
      clearRefreshRecoveryProject: vi.fn(),
      currentGraphDirtyBaseline: () => ({ nodes: fullProject.nodes, edges: [] }),
      currentModelSelectionRef,
      currentProject: () => fullProject,
      deferredMoveOptimizationCancelRef: { current: null },
      deferredRoutableLineRouteRepairCancelRef: { current: null },
      findSchemeForProject: () => hydratedScheme,
      graphDirtyBaselineRef: { current: null },
      projectById: new Map([[projectKey, hydratedRecord]]),
      projectName: "新建模型",
      rememberPersistedSchemesPayload: vi.fn(),
      saveActiveProjectPointer: vi.fn(),
      saveBackendProjectRecord,
      savedSchemePathForId: () => ["新建方案"],
      savedUndoStackLengthRef: { current: 0 },
      schemes: [hydratedScheme],
      selectedSchemeId: "1",
      serializeSchemesForStorage: () => "{}",
      setActiveProjectKey: vi.fn(),
      setHasUnsavedChanges,
      setProjectName: vi.fn(),
      setSchemes: vi.fn(),
      suppressNextGraphDirtyRef: { current: 0 },
      undoStack: [],
      upsertSavedProjectInScheme: () => [hydratedScheme],
      writeOperationLog: vi.fn()
    });

    await expect(saveCurrentProject()).resolves.toBe(true);
    expect(saveBackendProjectRecord).toHaveBeenCalledTimes(1);
    expect(setHasUnsavedChanges).toHaveBeenLastCalledWith(false);
  });

  test("模型真实加载期间点击保存会弹出全局提示并拦截保存", async () => {
    const showGlobalMessage = vi.fn();
    const writeOperationLog = vi.fn();
    const saveBackendProjectRecord = vi.fn();
    const saveCurrentProject = createSaveCurrentProject({
      activeProjectKey: "project-1",
      activeSchemeKey: "1",
      currentModelSelectionRef: {
        current: { projectKey: "project-1", schemeKey: "1", loading: true }
      },
      projectById: new Map(),
      projectName: "新建模型",
      schemes: [],
      showGlobalMessage,
      saveBackendProjectRecord,
      writeOperationLog
    });

    await expect(saveCurrentProject()).resolves.toBe(false);
    expect(showGlobalMessage).toHaveBeenCalledWith("模型正在加载中，请稍候再保存。");
    expect(writeOperationLog).toHaveBeenCalledWith("模型正在切换，加载完成后再保存。");
    expect(saveBackendProjectRecord).not.toHaveBeenCalled();
  });
});

describe("大模型协同加载", () => {
  const buildProject = (nodeCount: number) => ({
    version: 1,
    name: "大模型",
    nodes: Array.from({ length: nodeCount }, (_, index) => ({
      id: `n${index}`,
      kind: "ac-bus",
      name: `母线${index}`,
      nodeNumber: index + 1,
      acTopologyNode: index + 1,
      position: { x: (index % 40) * 200, y: Math.floor(index / 40) * 120 },
      size: { width: 150, height: 36 },
      rotation: 0,
      scale: 1,
      terminals: [],
      params: {}
    })),
    edges: []
  }) as any;

  test("分片预计算在取消后不再提交任何状态", async () => {
    const tokenRef = { current: 0 };
    const setGraphArrays = vi.fn();
    const setProjectName = vi.fn();
    const scope = createLoadScope({ projectLoadTokenRef: tokenRef, setGraphArrays, setProjectName });
    const loading = loadSavedProjectCooperatively(scope as never, { project: buildProject(1200) } as any, "s1", () => tokenRef.current === 0);
    tokenRef.current = 1;
    await expect(loading).resolves.toBe(false);
    expect(setGraphArrays).not.toHaveBeenCalled();
    expect(setProjectName).not.toHaveBeenCalled();
  });

  test("未取消时完成预计算并一次性提交", async () => {
    const tokenRef = { current: 0 };
    const setGraphArrays = vi.fn();
    const scope = createLoadScope({ projectLoadTokenRef: tokenRef, setGraphArrays });
    await expect(
      loadSavedProjectCooperatively(scope as never, { project: buildProject(900) } as any, "s1", () => tokenRef.current === 0)
    ).resolves.toBe(true);
    expect(setGraphArrays).toHaveBeenCalledTimes(1);
  });

  test("提交前把遮罩刷成渲染阶段，避免停在分片阶段的假进度", async () => {
    const setGraphArrays = vi.fn();
    const setLoadingModel = vi.fn();
    const scope = createLoadScope({
      setGraphArrays,
      setLoadingModel,
      loadingModel: { projectId: "model-big", name: "大模型", progress: 90 }
    });
    await expect(
      loadSavedProjectCooperatively(scope as never, { project: buildProject(900) } as any, "s1", () => true)
    ).resolves.toBe(true);
    const commitCall = setLoadingModel.mock.calls.find(([state]) => state?.phase === "commit");
    expect(commitCall?.[0]).toMatchObject({ projectId: "model-big", name: "大模型", progress: 100, phase: "commit" });
    expect(setGraphArrays).toHaveBeenCalledTimes(1);
    // 遮罩必须在提交（一次性 setState）之前刷新，否则浏览器在 17 秒渲染期间拿不到新的文案。
    expect(setLoadingModel.mock.invocationCallOrder.at(-1)).toBeLessThan(setGraphArrays.mock.invocationCallOrder[0]);
  });
});

describe("保存模型不再上传 SVG/E 产物", () => {
  test("保存只发 json：不计算产物，也不给保存请求带第 4 个产物实参", async () => {
    const noop = vi.fn();
    const project = { version: 1, name: "模型一", nodes: [], edges: [] };
    const projectRecord = { id: "project-1", name: "模型一", project };
    const scheme = { id: "scheme-1", name: "方案一", projects: [projectRecord], children: [] };
    const buildSvgDocument = vi.fn(() => "<svg/>");
    const buildEFileExport = vi.fn(() => ({ filename: "模型一.e", text: "", mime: "text/plain" }));
    const saveBackendProjectRecord = vi.fn(async () => projectRecord);
    const saveCurrentProject = createSaveCurrentProject({
      activeProjectKey: "project-1",
      activeSchemeKey: "scheme-1",
      clearRefreshRecoveryProject: noop,
      currentGraphDirtyBaseline: () => "baseline",
      currentProject: () => project,
      deferredMoveOptimizationCancelRef: { current: null },
      deferredRoutableLineRouteRepairCancelRef: { current: null },
      findSchemeForProject: () => scheme,
      graphDirtyBaselineRef: { current: null },
      projectById: new Map([["project-1", projectRecord]]),
      projectName: "模型一",
      rememberPersistedSchemesPayload: noop,
      saveActiveProjectPointer: noop,
      saveBackendProjectRecord,
      savedSchemePathForId: () => ["方案一"],
      savedUndoStackLengthRef: { current: 0 },
      schemes: [scheme],
      selectedSchemeId: "scheme-1",
      serializeSchemesForStorage: () => "{}",
      setActiveProjectKey: noop,
      setHasUnsavedChanges: noop,
      setProjectName: noop,
      setSchemes: noop,
      suppressNextGraphDirtyRef: { current: 0 },
      undoStack: [],
      upsertSavedProjectInScheme: () => [scheme],
      writeOperationLog: noop,
      // 仍提供本地渲染依赖：保存若回潮去计算产物，会被下面两条断言拦下
      buildSvgDocument,
      buildEFileExport
    });

    await expect(saveCurrentProject()).resolves.toBe(true);

    expect(buildSvgDocument).not.toHaveBeenCalled();
    expect(buildEFileExport).not.toHaveBeenCalled();
    expect(saveBackendProjectRecord).toHaveBeenCalledWith(["方案一"], expect.anything(), "模型一");
    // 保存请求不得再携带第 4 个产物参数（svg/eFile）
    expect(saveBackendProjectRecord.mock.calls[0]).toHaveLength(3);
  });

  test("前端模式保存成功后发送 CIM/XML、E 文件和 SVG", async () => {
    const noop = vi.fn();
    const project = { version: 1, name: "模型一", idx: 7, canvasWidth: 800, canvasHeight: 600, nodes: [], edges: [], measurements: { groups: [] } };
    const projectRecord = { id: "project-1", name: "模型一", project };
    const scheme = { id: "scheme-1", name: "方案一", projects: [projectRecord], children: [] };
    const saveBackendProjectRecord = vi.fn(async () => projectRecord);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const saveCurrentProject = createSaveCurrentProject({
        activeProjectKey: "project-1",
        activeSchemeKey: "scheme-1",
        clearRefreshRecoveryProject: noop,
        currentGraphDirtyBaseline: () => ({ nodes: [], edges: [] }),
        currentProject: () => project,
        deferredMoveOptimizationCancelRef: { current: null },
        deferredRoutableLineRouteRepairCancelRef: { current: null },
        findSchemeForProject: () => scheme,
        frontendExportMode: "frontend",
        frontendBackendOrigin: "https://receiver.example",
        graphDirtyBaselineRef: { current: null },
        imageAssetList: [],
        imageAssets: {},
        libraryTemplates: [],
        measurementConfig: { measurementTypes: [] },
        projectById: new Map([["project-1", projectRecord]]),
        projectName: "模型一",
        rememberPersistedSchemesPayload: noop,
        saveActiveProjectPointer: noop,
        saveBackendProjectRecord,
        safeFilePart: (name: string) => name,
        savedSchemePathForId: () => ["方案一"],
        savedUndoStackLengthRef: { current: 0 },
        schemePathForScheme: () => ["方案一"],
        schemes: [scheme],
        selectedSchemeId: "scheme-1",
        serializeSchemesForStorage: () => "{}",
        setActiveProjectKey: noop,
        setHasUnsavedChanges: noop,
        setProjectName: noop,
        setSchemes: noop,
        suppressNextGraphDirtyRef: { current: 0 },
        undoStack: [],
        upsertSavedProjectInScheme: () => [scheme],
        writeOperationLog: noop
      });

      await expect(saveCurrentProject()).resolves.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(new Set((fetchMock.mock.calls as unknown as Array<[string, RequestInit]>).map(([url]) => String(url)))).toEqual(new Set([
        "https://receiver.example/export/cim",
        "https://receiver.example/export/e",
        "https://receiver.example/export/svg"
      ]));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("saved project definition migration", () => {
  test.each(["ac-bus", "dc-bus"])(
    "preserves a saved stretched %s instance while reconciling its template on load",
    (kind) => {
      const storedBus = {
        ...createDefaultNode(kind as "ac-bus" | "dc-bus", { x: 640, y: 320 }),
        size: { width: 740, height: 28 }
      };
      const template = DEVICE_LIBRARY_BY_KIND.get(kind)!;
      const reconciledBus = {
        ...storedBus,
        size: { ...template.size },
        params: { ...storedBus.params, definitionSynced: "1" }
      };
      const setGraphArrays = vi.fn();
      const scope = createLoadScope({
        libraryTemplateByKind: new Map([[kind, template]]),
        reconcileNodeWithDefinition: vi.fn(() => reconciledBus),
        setGraphArrays
      });

      createLoadSavedProject(scope as any)({
        id: `project-${kind}`,
        name: `${kind} 拉伸持久化`,
        project: {
          idx: 17,
          nodes: [storedBus],
          edges: [],
          groups: [],
          layers: [],
          activeLayerId: "layer-default",
          canvasWidth: 1200,
          canvasHeight: 800
        }
      } as any, "scheme-1");

      expect(setGraphArrays).toHaveBeenCalledWith([
        expect.objectContaining({
          id: storedBus.id,
          size: storedBus.size,
          params: expect.objectContaining({ definitionSynced: "1" })
        })
      ], [], 17);
    }
  );

  test("preserves a resized ac container across a save-load round trip", () => {
    // 用户拖角改过尺寸的容器(+ 一个成员)经保存序列化 → 加载路径后,尺寸必须原样保留
    const container = JSON.parse(JSON.stringify({
      ...createDefaultNode("ac-vpp-box", { x: 500, y: 400 }),
      id: "saved-container",
      size: { width: 400, height: 300 }
    }));
    const member = JSON.parse(JSON.stringify({
      ...createDefaultNode("ac-load", { x: 500, y: 400 }),
      id: "saved-member",
      containerId: "saved-container"
    }));
    const setGraphArrays = vi.fn();
    const scope = createLoadScope({
      libraryTemplateByKind: new Map([
        ["ac-vpp-box", DEVICE_LIBRARY_BY_KIND.get("ac-vpp-box")!],
        ["ac-load", DEVICE_LIBRARY_BY_KIND.get("ac-load")!]
      ]),
      reconcileNodeWithDefinition: reconcileNodeWithDefinitionReal,
      setGraphArrays
    });

    createLoadSavedProject(scope as any)({
      id: "project-ac-container",
      name: "含容器的模型",
      project: {
        idx: 3,
        nodes: [container, member],
        edges: [],
        groups: [],
        layers: [],
        activeLayerId: "layer-default",
        canvasWidth: 1200,
        canvasHeight: 800
      }
    } as any, "scheme-1");

    const [loadedNodes] = setGraphArrays.mock.calls[0];
    expect(loadedNodes[0].size).toEqual({ width: 400, height: 300 });
    expect(loadedNodes[1]).toMatchObject({ id: "saved-member", containerId: "saved-container" });
  });

  test("存量容器遗留 scale 折算进 size(渲染矩形不变、scale 归 1)", () => {
    // 改造前拖角写的是 scale:用户自己之前拖大的容器存盘后带 scale=2、size 仍是初始值。
    // 加载即归一,否则用户重测同一模型还会撞上「所见 ≠ eject 所用矩形」的老毛病。
    const container = JSON.parse(JSON.stringify({
      ...createDefaultNode("ac-vpp-box", { x: 500, y: 400 }),
      id: "legacy-scaled-container",
      // 用户拖角调过的尺寸(≠ 模板 180×112):折算后必须留在 1000×800,既不打回模板也不被 scale 再乘一次
      size: { width: 500, height: 400 },
      scale: 2, scaleX: 2, scaleY: 2
    }));
    const setGraphArrays = vi.fn();
    const scope = createLoadScope({
      libraryTemplateByKind: new Map([["ac-vpp-box", DEVICE_LIBRARY_BY_KIND.get("ac-vpp-box")!]]),
      reconcileNodeWithDefinition: reconcileNodeWithDefinitionReal,
      setGraphArrays
    });

    createLoadSavedProject(scope as any)({
      id: "project-legacy-scale-container",
      name: "遗留缩放容器",
      project: {
        idx: 5,
        nodes: [container],
        edges: [],
        groups: [],
        layers: [],
        activeLayerId: "layer-default",
        canvasWidth: 1200,
        canvasHeight: 800
      }
    } as any, "scheme-1");

    const [loadedNodes] = setGraphArrays.mock.calls[0];
    expect(loadedNodes[0].size).toEqual({ width: 1000, height: 800 }); // 渲染矩形不变,不跳变
    expect(loadedNodes[0].size).not.toEqual({ width: 180, height: 112 }); // 也不被打回模板尺寸
    expect(loadedNodes[0].scale).toBe(1);
    expect(loadedNodes[0].scaleX).toBe(1);
    expect(loadedNodes[0].scaleY).toBe(1);
  });

  test("repairs an unsafe stored adaptive-line path while loading a model", () => {
    const blocker = {
      ...createDefaultNode("static-rect", { x: 500, y: 240 }),
      id: "loaded-route-blocker"
    };
    const line = {
      ...createDefaultNode("ac-routable-line", { x: 760, y: 360 }),
      id: "loaded-unsafe-route"
    };
    const repairedLine = {
      ...line,
      params: { ...line.params, _routableLinePoints: "120,240;430,240;430,180;570,180;570,240;880,240" }
    };
    const rebuildRoutableLineDeviceRouteUpdates = vi.fn(() => [repairedLine]);
    const setGraphArrays = vi.fn();
    const scope = createLoadScope({
      rebuildRoutableLineDeviceRouteUpdates,
      setGraphArrays
    });

    createLoadSavedProject(scope as any)({
      id: "project-with-unsafe-route",
      name: "含穿越线路的模型",
      project: {
        nodes: [blocker, line],
        edges: [],
        groups: [],
        layers: [],
        activeLayerId: "layer-default",
        canvasWidth: 1200,
        canvasHeight: 800
      }
    } as any, "scheme-1");

    expect(rebuildRoutableLineDeviceRouteUpdates).toHaveBeenCalledWith(
      [blocker, line],
      [line.id],
      { width: 1200, height: 800 }
    );
    expect(setGraphArrays).toHaveBeenCalledWith([blocker, repairedLine], [], 0);
  });

  test("hydrates a large model without synchronously rebuilding every stored adaptive-line path", () => {
    const blocker = {
      ...createDefaultNode("static-rect", { x: 500, y: 240 }),
      id: "large-model-route-blocker"
    };
    const line = {
      ...createDefaultNode("ac-routable-line", { x: 760, y: 360 }),
      id: "large-model-stored-route"
    };
    const ordinaryNode = {
      ...createDefaultNode("ac-load", { x: 920, y: 360 }),
      id: "large-model-ordinary-node"
    };
    const rebuildRoutableLineDeviceRouteUpdates = vi.fn(() => [{
      ...line,
      params: { ...line.params, _routableLinePoints: "unexpected-rebuild" }
    }]);
    const setGraphArrays = vi.fn();
    const scope = createLoadScope({
      CANVAS_INITIAL_LOD_NODE_DETAIL_LIMIT: 2,
      rebuildRoutableLineDeviceRouteUpdates,
      setGraphArrays
    });

    createLoadSavedProject(scope as any)({
      id: "large-project-with-saved-routes",
      name: "大型已保存模型",
      project: {
        nodes: [blocker, line, ordinaryNode],
        edges: [],
        groups: [],
        layers: [],
        activeLayerId: "layer-default",
        canvasWidth: 1200,
        canvasHeight: 800
      }
    } as any, "scheme-1");

    expect(rebuildRoutableLineDeviceRouteUpdates).not.toHaveBeenCalled();
    expect(setGraphArrays).toHaveBeenCalledWith([blocker, line, ordinaryNode], [], 0);
  });

  test("keeps the loaded project clean after automatic definition and measurement migration", () => {
    const knownNode = {
      id: "known-node",
      kind: "known-device",
      name: "旧设备",
      position: { x: 10, y: 20 },
      size: { width: 40, height: 40 },
      terminals: [],
      params: {}
    };
    const orphanNode = {
      ...knownNode,
      id: "orphan-node",
      kind: "deleted-custom-device",
      name: "已删除定义的旧设备"
    };
    const migratedNode = { ...knownNode, size: { width: 120, height: 80 } };
    const storedMeasurements = { version: 1 as const, groups: [{ id: "old-measurement" }] };
    const migratedMeasurements = { version: 1 as const, groups: [{ id: "new-measurement" }] };
    const template = { kind: "known-device" };
    const reconcileNodeWithDefinition = vi.fn((node) => node.id === knownNode.id ? migratedNode : node);
    const reconcileProjectMeasurementsWithConfig = vi.fn(() => migratedMeasurements);
    const setGraphArrays = vi.fn();
    const setProjectMeasurements = vi.fn();
    const setHasUnsavedChanges = vi.fn();
    const scope = createLoadScope({
      libraryTemplateByKind: new Map([["known-device", template]]),
      reconcileNodeWithDefinition,
      reconcileProjectMeasurementsWithConfig,
      setGraphArrays,
      setHasUnsavedChanges,
      setProjectMeasurements
    });
    const loadSavedProject = createLoadSavedProject(scope as any);

    loadSavedProject({
      id: "project-1",
      name: "旧模型",
      project: {
        nodes: [knownNode, orphanNode],
        edges: [],
        groups: [],
        measurements: storedMeasurements,
        layers: [],
        activeLayerId: "layer-default"
      }
    } as any, "scheme-1");

    expect(reconcileNodeWithDefinition).toHaveBeenCalledTimes(1);
    expect(reconcileNodeWithDefinition).toHaveBeenCalledWith(knownNode, template);
    expect(setGraphArrays).toHaveBeenCalledWith([migratedNode, orphanNode], [], 0);
    expect(reconcileProjectMeasurementsWithConfig).toHaveBeenCalledWith(
      storedMeasurements,
      [migratedNode, orphanNode],
      scope.measurementConfig
    );
    expect(setProjectMeasurements).toHaveBeenCalledWith(migratedMeasurements);
    expect(setHasUnsavedChanges).toHaveBeenLastCalledWith(false);
  });

  test("keeps the loaded project clean when legacy measurement storage is normalized", () => {
    const storedMeasurements = { version: 1 as const, groups: [{ id: "legacy", nodeId: "node-1", items: [] }] };
    const normalizedMeasurements = {
      version: 1 as const,
      groups: [{ id: "legacy", nodeId: "node-1", visible: true, items: [] }]
    };
    const setHasUnsavedChanges = vi.fn();
    const scope = createLoadScope({
      normalizeProjectMeasurements: vi.fn(() => normalizedMeasurements),
      reconcileProjectMeasurementsWithConfig: vi.fn((measurements) => measurements),
      setHasUnsavedChanges
    });

    createLoadSavedProject(scope as any)({
      id: "project-2",
      name: "旧量测模型",
      project: {
        nodes: [],
        edges: [],
        groups: [],
        measurements: storedMeasurements,
        layers: [],
        activeLayerId: "layer-default"
      }
    } as any, "scheme-1");

    expect(setHasUnsavedChanges).toHaveBeenLastCalledWith(false);
  });
});

describe("canvas panning", () => {
  test("converts drag distance beyond a scroll boundary into a visual canvas offset", () => {
    let scrollLeft = 400;
    let scrollTop = 0;
    const frame = {
      clientHeight: 800,
      clientWidth: 1200,
      scrollHeight: 2400,
      scrollWidth: 2800,
      get scrollLeft() {
        return scrollLeft;
      },
      set scrollLeft(value: number) {
        scrollLeft = Math.min(1600, Math.max(0, value));
      },
      get scrollTop() {
        return scrollTop;
      },
      set scrollTop(value: number) {
        scrollTop = Math.min(1600, Math.max(0, value));
      }
    };
    const applyCanvasPanningVisualOffset = vi.fn();
    const canvasFrameUserScrollRef = { current: false };
    const canvasNoScrollOffsetRef = { current: { x: 0, y: 0 } };
    const pendingCanvasNoScrollOffsetRef = { current: null as { x: number; y: number } | null };
    const skipNextCanvasScrollSyncRef = { current: false };
    const scope = {
      applyCanvasPanningVisualOffset,
      canvasFrameRef: { current: frame },
      canvasFrameUserScrollRef,
      canvasNoScrollOffsetRef,
      clampCanvasNoScrollOffsetPoint: (offset: { x: number; y: number }) => ({
        x: clampCanvasNoScrollOffset(offset.x, 2000, frame.clientWidth, 400, true),
        y: clampCanvasNoScrollOffset(offset.y, 1800, frame.clientHeight, 270, true)
      }),
      panning: null,
      panningRef: {
        current: {
          canvasOffset: { x: 0, y: 0 },
          clientX: 500,
          clientY: 200,
          horizontalScrollMode: true,
          scrollLeft: 400,
          scrollTop: 0,
          verticalScrollMode: true,
          viewBox: { x: 0, y: 0, width: 1200, height: 800 }
        }
      },
      pendingCanvasNoScrollOffsetRef,
      skipNextCanvasScrollSyncRef,
      staticButtonPointerRef: { current: null },
      svgRef: { current: {} }
    };

    createHandlePointerMove(scope as any)({ clientX: 500, clientY: 320 } as any);

    expect(frame.scrollTop).toBe(0);
    expect(pendingCanvasNoScrollOffsetRef.current).toEqual({ x: 0, y: 120 });
    expect(canvasNoScrollOffsetRef.current).toEqual({ x: 0, y: 120 });
    expect(applyCanvasPanningVisualOffset).toHaveBeenCalledWith({ x: 0, y: 120 });
    expect(canvasFrameUserScrollRef.current).toBe(true);
    expect(skipNextCanvasScrollSyncRef.current).toBe(true);

    createHandlePointerMove(scope as any)({ clientX: 500, clientY: 200 } as any);

    expect(pendingCanvasNoScrollOffsetRef.current).toEqual({ x: 0, y: 0 });
    expect(skipNextCanvasScrollSyncRef.current).toBe(false);
  });
});

describe("line-segment bus pointer resizing", () => {
  test.each([false, true])(
    "commits bus dimensions and position while leaving transform scale unchanged (shift=%s)",
    (shiftKey) => {
    const node = {
      ...createDefaultNode("ac-bus", { x: 100, y: 100 }),
      size: { width: 120, height: 28 },
      scale: 1.25,
      scaleX: 1,
      scaleY: 1
    };
    const graphStore = {
      nodeMap: new Map([[node.id, node]]),
      nodes: [node]
    };
    const patchGraphNodes = vi.fn();
    const setTransformDrag = vi.fn();
    const transformDrag = {
      kind: "scale-x",
      nodeId: node.id,
      originalNode: {
        position: { ...node.position },
        rotation: node.rotation,
        scale: node.scale,
        scaleX: node.scaleX,
        scaleY: node.scaleY
      },
      originalSize: { ...node.size },
      startPoint: { x: 174, y: 100 },
      handleXDirection: 1,
      handleYDirection: 0,
      historyCaptured: false
    };
    const scope = {
      buildRoutableLineEndpointPreviewNodeUpdates: () => [],
      clampPointToCanvas: (point: unknown) => point,
      connectSource: null,
      contextMarqueeSelectionRef: { current: null },
      draggingRef: { current: null },
      getNodeScaleX,
      getNodeScaleY,
      graphStore,
      isBusNode: () => true,
      isGroupTransformDrag: (drag: object) => "groupId" in drag,
      isLineSegmentBusNode,
      lastCanvasClientPointerRef: { current: null },
      lastCanvasPointerRef: { current: null },
      lastRawCanvasPointerRef: { current: null },
      latestGraphStoreRef: { current: graphStore },
      libraryPlacement: null,
      manualPathDrag: null,
      marquee: null,
      modifierSelectionPressRef: { current: null },
      nodeLabelDrag: null,
      nodeLabelRotateDrag: null,
      panning: null,
      panningRef: { current: null },
      patchGraphNodes,
      pushUndoSnapshot: vi.fn(),
      resizeLineSegmentBusGeometryFromHandleDrag,
      rewiring: null,
      routableLineEndpointDrag: null,
      routableLinePlacement: null,
      screenToSvgPoint: (_svg: unknown, x: number, y: number) => ({ x, y }),
      setTransformDrag,
      signedScaleFromRotatedHandleDelta: vi.fn(),
      signedScaleFromUprightHandleDelta: vi.fn(),
      singleTransformBaseNode: (drag: typeof transformDrag, current: typeof node) => ({
        ...current,
        position: { ...drag.originalNode.position },
        rotation: drag.originalNode.rotation,
        scale: drag.originalNode.scale,
        scaleX: drag.originalNode.scaleX,
        scaleY: drag.originalNode.scaleY
      }),
      staticButtonPointerRef: { current: null },
      staticDrawing: null,
      svgRef: { current: {} },
      terminalPress: null,
      transformDrag,
      transformDragChangedRef: { current: false },
      updateMeasurementDrag: () => false,
      updateMouseStatus: vi.fn()
    };

    createHandlePointerMove(scope as any)({
      clientX: 214,
      clientY: 100,
      ctrlKey: false,
      shiftKey
    } as any);

    expect(scope.pushUndoSnapshot).toHaveBeenCalledTimes(1);
    expect(setTransformDrag).toHaveBeenCalledTimes(2);
    expect(patchGraphNodes).toHaveBeenCalledTimes(1);
    const resized = patchGraphNodes.mock.calls[0][0][0];
    expect(resized.position).toEqual({ x: 120, y: 100 });
    expect(resized.size).toEqual({ width: 160, height: 28 });
    expect(resized.scale).toBe(1.25);
    expect(resized.scaleX).toBe(1);
    expect(resized.scaleY).toBe(1);
    }
  );
});

// 容器拖角 = 改几何(size)而不是 transform(scale):渲染矩形 = size × |scale|,
// 写 scale 会让「看到的容器」与 eject/入组用的 size 矩形分叉(fb10 用户实况:
// 拖大后设备只挤开一半仍压在框里、拖小后成员戳出)。下限 = 成员包围盒 + padding。
describe("container pointer resizing", () => {
  const containerNode = (extra: Record<string, unknown> = {}) => ({
    ...createDefaultNode("ac-vpp-box", { x: 100, y: 100 }),
    size: { width: 180, height: 112 },
    ...extra
  });
  const memberNode = (containerId: string, size: { width: number; height: number }) => ({
    id: "m1", kind: "ac-load", name: "m1", position: { x: 100, y: 100 }, size,
    rotation: 0, scale: 1, params: { _labelVisible: "0" }, terminals: [], containerId
  });
  const runCornerDrag = (
    container: any,
    member: any,
    drag: Record<string, unknown>,
    pointer: { x: number; y: number },
    extraScope: Record<string, unknown> = {}
  ) => {
    const graphStore = { nodeMap: new Map([[container.id, container]]), nodes: [container, member].filter(Boolean) };
    const patchGraphNodes = vi.fn();
    const transformDrag = {
      kind: "scale-both",
      nodeId: container.id,
      originalNode: {
        position: { ...container.position }, rotation: container.rotation,
        scale: container.scale, scaleX: container.scaleX, scaleY: container.scaleY
      },
      originalSize: { ...container.size },
      startPoint: { x: 190, y: 156 },
      handleXDirection: 1,
      handleYDirection: 1,
      historyCaptured: false,
      ...drag
    };
    const scope = {
      buildRoutableLineEndpointPreviewNodeUpdates: () => [],
      clampPointToCanvas: (point: unknown) => point,
      connectSource: null,
      contextMarqueeSelectionRef: { current: null },
      draggingRef: { current: null },
      getNodeScaleX,
      getNodeScaleY,
      graphStore,
      isGroupTransformDrag: (candidate: object) => "groupId" in candidate,
      isLineSegmentBusNode: () => false,
      lastCanvasClientPointerRef: { current: null },
      lastCanvasPointerRef: { current: null },
      lastRawCanvasPointerRef: { current: null },
      latestGraphStoreRef: { current: graphStore },
      libraryPlacement: null,
      manualPathDrag: null,
      marquee: null,
      modifierSelectionPressRef: { current: null },
      nodeLabelDrag: null,
      nodeLabelRotateDrag: null,
      panning: null,
      panningRef: { current: null },
      patchGraphNodes,
      pushUndoSnapshot: vi.fn(),
      resizeLineSegmentBusGeometryFromHandleDrag,
      rewiring: null,
      routableLineEndpointDrag: null,
      routableLinePlacement: null,
      screenToSvgPoint: (_svg: unknown, x: number, y: number) => ({ x, y }),
      setTransformDrag: vi.fn(),
      signedScaleFromRotatedHandleDelta: vi.fn(),
      signedScaleFromUprightHandleDelta: vi.fn(),
      singleTransformBaseNode: (activeDrag: any, current: any) => ({
        ...current,
        position: { ...activeDrag.originalNode.position },
        rotation: activeDrag.originalNode.rotation,
        scale: activeDrag.originalNode.scale,
        scaleX: activeDrag.originalNode.scaleX,
        scaleY: activeDrag.originalNode.scaleY
      }),
      staticButtonPointerRef: { current: null },
      staticDrawing: null,
      svgRef: { current: {} },
      terminalPress: null,
      transformDrag,
      transformDragChangedRef: { current: false },
      updateMeasurementDrag: () => false,
      updateMouseStatus: vi.fn(),
      ...extraScope
    };
    createHandlePointerMove(scope as any)({ clientX: pointer.x, clientY: pointer.y, ctrlKey: false, shiftKey: false } as any);
    return patchGraphNodes.mock.calls[0]?.[0]?.[0];
  };

  test("缩小:size 被夹在成员包围盒 + padding,且仍完全包住成员", () => {
    const container = containerNode();
    const member = memberNode(container.id, { width: 300, height: 200 });
    const resized = runCornerDrag(container, member, {}, { x: 150, y: 130 });

    expect(resized.size).toEqual({ width: 300 + 48, height: 200 + 48 });
    // 尺寸夹到下限后矩形整体平移回完全包住成员裸包围盒(成员 300×200 居中于 (100,100) → 左上角贴成员)
    expect(resized.position).toEqual({ x: 124, y: 124 });
    const r = {
      x1: resized.position.x - resized.size.width / 2, y1: resized.position.y - resized.size.height / 2,
      x2: resized.position.x + resized.size.width / 2, y2: resized.position.y + resized.size.height / 2
    };
    const b = calculateNodeVisualBounds(member as any);
    expect(b.left).toBeGreaterThanOrEqual(r.x1);
    expect(b.right).toBeLessThanOrEqual(r.x2);
    expect(b.top).toBeGreaterThanOrEqual(r.y1);
    expect(b.bottom).toBeLessThanOrEqual(r.y2);
  });

  test("放大:不受下限约束,尺寸跟手(容器几何只写 size,scale 恒 1)", () => {
    const container = containerNode();
    const member = memberNode(container.id, { width: 40, height: 30 }); // 下限 = CONTAINER_MIN_SIZE
    const resized = runCornerDrag(container, member, {}, { x: 230, y: 190 });

    expect(resized.size).toEqual({ width: 220, height: 146 });
    expect(resized.scale).toBe(1);
    expect(resized.scaleX).toBe(1);
    expect(resized.scaleY).toBe(1);
  });

  test("遗留 scale 被吃进 size:起始尺寸按渲染尺寸折算,拖完 scale 归一 1", () => {
    const container = containerNode({ scale: 2, scaleX: 2, scaleY: 2 });
    const member = memberNode(container.id, { width: 40, height: 30 });
    const resized = runCornerDrag(container, member, {}, { x: 230, y: 190 });

    expect(resized.size).toEqual({ width: 360 + 40, height: 224 + 34 });
    expect(resized.scaleX).toBe(1);
    expect(resized.scaleY).toBe(1);
  });

  test("拖大后再拖对边:边跟手(平移钳制不吃内侧留白,不反向缩对边)", () => {
    const container0 = containerNode({ size: { width: 248, height: 168 } }); // 已贴合成员(200×120 + 24)
    const member = memberNode(container0.id, { width: 200, height: 120 });
    // ① 东边拖大 80
    const grown = runCornerDrag(container0, member, {
      kind: "scale-x", startPoint: { x: 224, y: 100 }, handleXDirection: 1, handleYDirection: 0
    }, { x: 304, y: 100 });
    expect(grown.size).toEqual({ width: 328, height: 168 });
    const eastEdge = grown.position.x + grown.size.width / 2;

    // ② 西边向右 20:左边界跟手右移,东边界不动(padding 钳制会让左边界回弹、东边界反向缩 20)
    const shrunk = runCornerDrag(grown, member, {
      kind: "scale-x", startPoint: { x: -24, y: 100 }, handleXDirection: -1, handleYDirection: 0
    }, { x: -4, y: 100 });
    expect(shrunk.size.width).toBe(308);
    expect(shrunk.position.x).toBe(150);
    expect(shrunk.position.x + shrunk.size.width / 2).toBe(eastEdge);
    expect(shrunk.position.x - shrunk.size.width / 2).toBe(-4);

    // ③ 继续往右拖:左边界停在成员左沿(不裁成员),不再回弹
    const squeezed = runCornerDrag(grown, member, {
      kind: "scale-x", startPoint: { x: -24, y: 100 }, handleXDirection: -1, handleYDirection: 0
    }, { x: 300, y: 100 });
    expect(squeezed.size.width).toBe(248);
    expect(squeezed.position.x - squeezed.size.width / 2).toBe(0);
    const b = calculateNodeVisualBounds(member as any);
    expect(b.left).toBeGreaterThanOrEqual(squeezed.position.x - squeezed.size.width / 2);
    expect(b.right).toBeLessThanOrEqual(squeezed.position.x + squeezed.size.width / 2);
  });

  test("普通设备拖角行为不变:仍走 scale,size 不动", () => {
    const device = { ...createDefaultNode("ac-load", { x: 100, y: 100 }), size: { width: 180, height: 112 } };
    const resized = runCornerDrag(device, null as any, {}, { x: 230, y: 190 }, {
      proportionalSignedScaleFromHandleDelta: () => ({ scale: 1.5, scaleX: 1.5, scaleY: 1.5 })
    });

    expect(resized.size).toEqual({ width: 180, height: 112 });
    expect(resized.scaleX).toBe(1.5);
    expect(resized.scaleY).toBe(1.5);
  });
});

describe("automatic canvas layout", () => {
  // 布局把设备摆进已有容器矩形 → 与拖动同一出口 = 排斥弹回(容器与容器外设备互相排斥);
  // 弹出落位与容器重算必须在同一次提交里,否则撤销会漏掉布局集之外的容器几何
  test("布局移入已有容器:弹回框外 + 容器重算并入本次提交,撤销退化全量", () => {
    const container = {
      id: "c1", kind: "ac-vpp-box", name: "c1", position: { x: 0, y: 0 }, size: { width: 200, height: 200 },
      rotation: 0, scale: 1, params: { _labelVisible: "0" }, terminals: []
    };
    const device = {
      id: "m1", kind: "ac-load", name: "m1", position: { x: 600, y: 600 }, size: { width: 40, height: 30 },
      rotation: 0, scale: 1, params: { _labelVisible: "0" }, terminals: []
    };
    const arranged = [container, { ...device, position: { x: 50, y: 50 } }];
    const canvasBounds = { width: 1000, height: 800 };
    const commitFastMovedGraphPatches = vi.fn();
    const pushUndoSnapshot = vi.fn();
    const scope = {
      CANVAS_AUTO_EXPAND_PADDING: 40,
      adjustEdgesAfterNodeMove: vi.fn(),
      applyCanvasBounds: vi.fn(),
      canvasBounds,
      canvasBoundsForAutoExpandedGraphContent: () => canvasBounds,
      commitFastMovedGraphPatches,
      currentStoredRoutePointsForEdge: vi.fn(),
      edgeListForNodeIds: () => [],
      edges: [],
      finalizeMovedNodeEdgesFast: vi.fn(),
      isRoutableLineDeviceKind: () => false,
      mergeNodeUpdateLists: createMergeNodeUpdateLists({}),
      nodeById: new Map([[container.id, container], [device.id, device]]),
      nodes: [container, device],
      orderedNodeFromList: (items: Array<{ id: string }>, id: string) => items.find((item) => item.id === id),
      pushUndoSnapshot,
      readjustMovedBusConnectionRoutes: vi.fn(),
      realignRoutableLineDeviceBusEndpointPoints: vi.fn(),
      redrawRoutableLineDeviceRoutes: vi.fn(),
      rejectAutoCanvasExpansionForContent: () => false,
      routableLineIdsConnectedToNodeIds: () => new Set<string>(),
      snapshotEdgePoints: () => ({}),
      undoScopeForGraphPatch: () => ({ nodeIds: ["m1"], edgeIds: [] })
    };

    const movedCount = createCommitLayoutNodePositions(scope as any)(["m1"], arranged as any, { preserveCanvasBounds: true });

    expect(movedCount).toBe(1);
    const committedUpdates = commitFastMovedGraphPatches.mock.calls[0][0];
    const placedDevice = committedUpdates.find((node: any) => node.id === "m1");
    const nextContainer = committedUpdates.find((node: any) => node.id === "c1");
    expect(placedDevice.containerId).toBeUndefined();
    // 容器无成员 → 收缩回最小尺寸;设备被弹到最终矩形之外
    expect(nextContainer.size).toEqual({ width: 180, height: 112 });
    const inside =
      Math.abs(placedDevice.position.x - nextContainer.position.x) <= nextContainer.size.width / 2 &&
      Math.abs(placedDevice.position.y - nextContainer.position.y) <= nextContainer.size.height / 2;
    expect(inside).toBe(false);
    // 容器几何 / 挤出都在布局集之外:作用域必须让位给全量对比(Task 8 拖动同一口径)
    expect(pushUndoSnapshot).toHaveBeenCalledWith(true, false, undefined);
  });

  test("keeps the current canvas bounds when a layout commit requests preservation", () => {
    const originalNode = {
      id: "node-1",
      kind: "device",
      position: { x: 100, y: 100 }
    };
    const movedNode = {
      ...originalNode,
      position: { x: 960, y: 760 }
    };
    const canvasBounds = { width: 1000, height: 800 };
    const expandedCanvasBounds = { width: 1200, height: 1000 };
    const applyCanvasBounds = vi.fn();
    const canvasBoundsForAutoExpandedGraphContent = vi.fn(() => expandedCanvasBounds);
    const commitFastMovedGraphPatches = vi.fn();
    const scope = {
      CANVAS_AUTO_EXPAND_PADDING: 40,
      adjustEdgesAfterNodeMove: vi.fn(),
      applyCanvasBounds,
      canvasBounds,
      canvasBoundsForAutoExpandedGraphContent,
      commitFastMovedGraphPatches,
      currentStoredRoutePointsForEdge: vi.fn(),
      edgeListForNodeIds: () => [],
      edges: [],
      finalizeMovedNodeEdgesFast: vi.fn(),
      isRoutableLineDeviceKind: () => false,
      mergeNodeUpdateLists: vi.fn(),
      nodeById: new Map([[originalNode.id, originalNode]]),
      nodes: [originalNode],
      orderedNodeFromList: (items: Array<{ id: string }>, id: string) => items.find((item) => item.id === id),
      pushUndoSnapshot: vi.fn(),
      readjustMovedBusConnectionRoutes: vi.fn(),
      realignRoutableLineDeviceBusEndpointPoints: vi.fn(),
      redrawRoutableLineDeviceRoutes: vi.fn(),
      rejectAutoCanvasExpansionForContent: () => false,
      routableLineIdsConnectedToNodeIds: () => new Set<string>(),
      snapshotEdgePoints: () => ({}),
      undoScopeForGraphPatch: vi.fn()
    };

    const movedCount = createCommitLayoutNodePositions(scope as any)(
      [originalNode.id],
      [movedNode] as any,
      { preserveCanvasBounds: true }
    );

    expect(movedCount).toBe(1);
    expect(canvasBoundsForAutoExpandedGraphContent).not.toHaveBeenCalled();
    expect(applyCanvasBounds).not.toHaveBeenCalled();
    expect(commitFastMovedGraphPatches).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      canvasBounds
    );
  });

  test("automatic spread preserves the existing canvas bounds", () => {
    const nodes = [
      { id: "node-1", kind: "device", position: { x: 100, y: 100 } },
      { id: "node-2", kind: "device", position: { x: 100, y: 100 } }
    ];
    const arranged = [
      nodes[0],
      { ...nodes[1], position: { x: 160, y: 100 } }
    ];
    const layoutUnits = nodes.map((node) => ({ nodeIds: [node.id] }));
    const commitLayoutNodePositions = vi.fn(() => 1);
    const scope = {
      activeLayerEdges: [],
      activeLayerGroups: [],
      activeLayerNodes: nodes,
      autoSpreadNodeLayoutUnits: vi.fn(() => arranged),
      buildCanvasLayoutUnits: vi.fn(() => layoutUnits),
      canvasBounds: { width: 1000, height: 800 },
      commitLayoutNodePositions,
      includeMeasurementGroupBounds: vi.fn(),
      isCanvasNodeMovable: () => true,
      nodes,
      routedEdges: [],
      writeOperationLog: vi.fn()
    };

    createAutoSpreadCanvasGraphics(scope as any)();

    expect(commitLayoutNodePositions).toHaveBeenCalledWith(
      ["node-1", "node-2"],
      arranged,
      { preserveCanvasBounds: true }
    );
  });

  test("automatic spread independently moves overlapping measurement boxes before arranging devices", () => {
    const nodes = [
      { id: "node-1", kind: "device", position: { x: 100, y: 100 } },
      { id: "node-2", kind: "device", position: { x: 260, y: 100 } },
      { id: "line-1", kind: "line", position: { x: 420, y: 100 } }
    ];
    const measurementGroup = {
      id: "measurement-1",
      nodeId: "node-1",
      visible: true,
      anchor: "bottom",
      offset: { x: 0, y: 20 },
      layout: "vertical",
      items: []
    };
    const projectMeasurements = { version: 1, groups: [measurementGroup] };
    const baseLayoutUnits = nodes.slice(0, 2).map((node, index) => ({
      id: `node:${node.id}`,
      kind: "node",
      nodeIds: [node.id],
      edgeIds: [],
      bounds: { left: 70 + index * 160, right: 130 + index * 160, top: 70, bottom: 130 },
      layoutBounds: { left: 75 + index * 160, right: 125 + index * 160, top: 75, bottom: 125 },
      collisionRects: [{ left: 70 + index * 160, right: 130 + index * 160, top: 70, bottom: 130 }]
    }));
    const finalLayoutUnits = baseLayoutUnits.map((unit) => ({ ...unit }));
    const nodeVisualRects = [
      { left: 68, right: 142, top: 66, bottom: 154 },
      { left: 226, right: 306, top: 68, bottom: 158 },
      { left: 372, right: 468, top: 52, bottom: 166 }
    ];
    const buildCanvasLayoutUnits = vi.fn()
      .mockReturnValueOnce(baseLayoutUnits)
      .mockReturnValueOnce(finalLayoutUnits);
    const autoSpreadMovableRects = vi.fn()
      .mockReturnValueOnce(new Map([[measurementGroup.id, { x: 0, y: 36 }]]))
      .mockReturnValueOnce(new Map([[measurementGroup.id, { x: 18, y: 0 }]]));
    const autoSpreadNodeLayoutUnits = vi.fn(() => nodes);
    const commitLayoutNodePositions = vi.fn(() => 1);
    const pushUndoSnapshot = vi.fn();
    let measurementState = projectMeasurements;
    const setProjectMeasurements = vi.fn((next) => {
      measurementState = typeof next === "function" ? next(measurementState) : next;
    });
    let scheduledReflow: (() => void) | null = null;
    const scheduleIdleWork = vi.fn((callback: () => void) => {
      scheduledReflow = callback;
      return vi.fn();
    });
    const writeOperationLog = vi.fn();
    const scope = {
      activeLayerEdges: [],
      activeLayerGroups: [],
      activeLayerNodes: nodes,
      autoSpreadMovableRects,
      autoSpreadNodeLayoutUnits,
      buildCanvasLayoutUnits,
      calculateNodeVisualBounds: vi.fn((node: { id: string }) =>
        node.id === "node-1" ? nodeVisualRects[0] : node.id === "node-2" ? nodeVisualRects[1] : nodeVisualRects[2]
      ),
      canvasBounds: { width: 1000, height: 800 },
      cachedRoutedEdgesRef: { current: [] },
      commitLayoutNodePositions,
      isCanvasNodeMovable: (kind: string) => kind !== "line",
      latestGraphStoreRef: { current: { nodes } },
      measurementGroupCanvasPosition: (_node: unknown, group: { offset: { x: number; y: number } }) => ({
        x: 100 + group.offset.x * 2,
        y: 68 + group.offset.y * 3
      }),
      measurementGroupRenderMetrics: () => ({ width: 80, height: 32 }),
      measurementGroupsForNode: (_measurements: unknown, nodeId: string) =>
        nodeId === measurementGroup.nodeId ? [measurementGroup] : [],
      measurementOffsetScaleForNode: () => ({ x: 2, y: 3 }),
      nodes,
      projectMeasurements,
      pushUndoSnapshot,
      routedEdges: [],
      scheduleIdleWork,
      setProjectMeasurements,
      writeOperationLog
    };

    createAutoSpreadCanvasGraphics(scope as any)();

    expect(autoSpreadMovableRects).toHaveBeenCalledWith(
      [{
        id: measurementGroup.id,
        rect: { left: 60, right: 140, top: 112, bottom: 144 }
      }],
      nodeVisualRects,
      { padding: 4, bounds: scope.canvasBounds }
    );
    const finalBuildOptions = buildCanvasLayoutUnits.mock.calls[1][6];
    expect(finalBuildOptions.extraBoundsByNodeId.get("node-1")).toEqual([
      { left: 60, right: 140, top: 148, bottom: 180 }
    ]);
    expect(measurementState).toEqual({
      version: 1,
      groups: [{
        ...measurementGroup,
        anchor: "custom",
        offset: { x: 0, y: 32 }
      }]
    });
    expect(pushUndoSnapshot).not.toHaveBeenCalled();
    expect(autoSpreadNodeLayoutUnits).toHaveBeenCalledWith(
      nodes,
      finalLayoutUnits,
      {
        padding: 4,
        bounds: scope.canvasBounds,
        // 不可移动图元(母线等)是硬障碍;线路走廊只是软障碍 —— 否则设备会为躲开自己那根线被推到画布另一头。
        avoidRects: [nodeVisualRects[2]],
        softAvoidRects: []
      }
    );
    expect(commitLayoutNodePositions).toHaveBeenCalledWith(
      ["node-1", "node-2"],
      nodes,
      { preserveCanvasBounds: true }
    );
    expect(writeOperationLog).toHaveBeenCalledWith("自动散开 1 个图元，调整 1 个量测框");
    expect(scheduleIdleWork).toHaveBeenCalledWith(expect.any(Function), 240, 2000);

    (scheduledReflow as (() => void) | null)?.();

    expect(measurementState).toEqual({
      version: 1,
      groups: [{
        ...measurementGroup,
        anchor: "custom",
        offset: { x: 9, y: 32 }
      }]
    });
    expect(pushUndoSnapshot).not.toHaveBeenCalled();
  });
});

describe("topology calculation operating-limit normalization", () => {
  test("calculates topology before validation and passes page units into limit normalization", () => {
    const calls: string[] = [];
    const sourceNodes = [{ id: "node-1", params: { ac_q_max: "0", ac_q_min: "0" } }];
    const calculatedNodes = [{ id: "node-1", nodeNumber: "1", params: { ac_q_max: "0", ac_q_min: "0" } }];
    const normalizedNodes = [{ id: "node-1", nodeNumber: "1", params: { ac_q_max: "10", ac_q_min: "-10" } }];
    const setNodes = vi.fn();
    const setTopology = vi.fn();
    const setTopologyErrors = vi.fn();
    const setTopologyStatus = vi.fn();
    const showGlobalMessage = vi.fn();
    (globalThis as any).showGlobalMessage = showGlobalMessage;
    const calculateElectricalTopology = vi.fn(() => {
      calls.push("calculate");
      return calculatedNodes;
    });
    const validateTopology = vi.fn(() => {
      calls.push("validate");
      return [];
    });
    const normalizeDeviceOperatingLimitsAfterTopology = vi.fn((
      _nodes: unknown[],
      _options: { skipVoltageNodeIds: Set<string>; sourceNodes: unknown[] }
    ) => {
      calls.push("normalize");
      return { nodes: normalizedNodes, warnings: [], corrections: [] };
    });
    const nextTopology = { connectedComponents: [["node-1"]] };
    const topologyOperation = vi.fn((project, options) => {
      calls.push("calculate", "validate", "normalize");
      expect(options).toMatchObject({ mode: "ui", capacityFixScopeKey: "scheme-1:feeder-7" });
      return {
        status: "success",
        nodes: normalizedNodes,
        errors: [],
        warnings: [],
        corrections: [],
        topology: nextTopology,
        topologyIslandCount: 1
      };
    });

    createRunTopologyCalculation({
      EMPTY_TOPOLOGY: { connectedComponents: [] },
      activeProjectKey: "feeder-7",
      activeSchemeKey: "scheme-1",
      buildTopology: vi.fn(() => nextTopology),
      calculateElectricalTopology,
      currentUnit: "A",
      edges: [],
      isBlockingTopologyValidationError: () => false,
      locateTopologyError: vi.fn(),
      nodes: sourceNodes,
      normalizeDeviceOperatingLimitsAfterTopology,
      powerUnit: "kW",
      pushUndoSnapshot: vi.fn(),
      schemes: [{
        id: "scheme-1",
        name: "主方案",
        updatedAt: "2026-08-21T00:00:00.000Z",
        projects: [{
          id: "feeder-7",
          name: "馈线一",
          updatedAt: "2026-08-21T00:00:00.000Z",
          project: { version: 1, name: "馈线一", idx: 7, modelType: "馈线", nodes: [], edges: [] }
        }],
        children: []
      }],
      setNodes,
      setTopology,
      setTopologyErrors,
      setTopologyStatus,
      setTopologyWarningPanelClosed: vi.fn(),
      skipNextTopologyStaleRef: { current: false },
      topologyCalculationMessage: () => "拓扑成功",
      topologyOperation,
      voltageUnit: "V",
      writeOperationLog: vi.fn()
    })();

    expect(calls).toEqual(["calculate", "validate", "normalize"]);
    expect(topologyOperation).toHaveBeenCalledWith({
      nodes: sourceNodes,
      edges: [],
      modelType: undefined,
      powerUnit: "kW",
      voltageUnit: "V",
      currentUnit: "A"
    }, {
      mode: "ui",
      capacityFixScopeKey: "scheme-1:feeder-7",
      modelAssociationProjectIndexes: {
        "厂站": [],
        "馈线": ["7"],
        "台区": []
      }
    });
    expect(setNodes).toHaveBeenCalledWith(normalizedNodes);
    expect(setTopology).toHaveBeenCalledWith(nextTopology);
    expect(setTopologyErrors).toHaveBeenLastCalledWith([]);
    expect(setTopologyStatus).toHaveBeenCalledWith({ state: "success", message: "成功，1 个拓扑岛" });
    expect(showGlobalMessage).toHaveBeenCalledWith("拓扑成功");
  });

  test("skips voltage-dependent correction on invalid base voltage and persists only explicit limit corrections when topology is blocked", () => {
    const originalNode = {
      id: "node-1",
      nodeNumber: "",
      params: { ac_q_max: "0", ac_q_min: "0", untouched: "original" }
    };
    const blockingError = {
      type: "missing-island-voltage",
      nodeId: "node-1",
      relatedNodeIds: ["node-1"],
      message: "基准电压缺失"
    };
    const setNodes = vi.fn();
    const showGlobalMessage = vi.fn();
    (globalThis as any).showGlobalMessage = showGlobalMessage;

    const topologyOperation = vi.fn(() => ({
      status: "failed",
      nodes: [{ ...originalNode, params: { ...originalNode.params, ac_q_max: "10", ac_q_min: "-10" } }],
      errors: [blockingError],
      warnings: [],
      corrections: [
        { nodeId: "node-1", paramKey: "ac_q_max", value: "10" },
        { nodeId: "node-1", paramKey: "ac_q_min", value: "-10" }
      ]
    }));

    createRunTopologyCalculation({
      EMPTY_TOPOLOGY: { connectedComponents: [] },
      buildTopology: vi.fn(),
      currentUnit: "A",
      edges: [],
      isBlockingTopologyValidationError: (error: { type: string }) => error.type === "missing-island-voltage",
      locateTopologyError: vi.fn(),
      nodes: [originalNode],
      powerUnit: "MW",
      pushUndoSnapshot: vi.fn(),
      setNodes,
      setTopology: vi.fn(),
      setTopologyErrors: vi.fn(),
      setTopologyStatus: vi.fn(),
      setTopologyWarningPanelClosed: vi.fn(),
      skipNextTopologyStaleRef: { current: false },
      topologyCalculationMessage: (count: number) => `拓扑失败 ${count}`,
      topologyOperation,
      voltageUnit: "kV",
      writeOperationLog: vi.fn()
    })();

    expect(topologyOperation).toHaveBeenCalledWith({
      nodes: [originalNode],
      edges: [],
      modelType: undefined,
      powerUnit: "MW",
      voltageUnit: "kV",
      currentUnit: "A"
    }, expect.objectContaining({ mode: "ui" }));
    expect(setNodes).toHaveBeenCalledWith([{
      ...originalNode,
      params: { ...originalNode.params, ac_q_max: "10", ac_q_min: "-10" }
    }]);
    expect(setNodes.mock.calls[0][0][0].nodeNumber).toBe("");
    expect(setNodes.mock.calls[0][0][0].params.untouched).toBe("original");
    expect(showGlobalMessage).toHaveBeenCalledWith("拓扑失败 1");
  });

  test("keeps rated-voltage deviation as a blocking error when another topology error already exists", () => {
    const node = { id: "source-1", params: { rated_voltage: "14" } };
    const missingVoltageError = {
      type: "missing-island-voltage",
      nodeId: "other-1",
      relatedNodeIds: ["other-1"],
      message: "另一拓扑岛缺少电压基值"
    };
    const ratedVoltageError = {
      type: "rated-voltage-deviation",
      nodeId: node.id,
      relatedNodeIds: [node.id],
      message: "额定电压 14 与对应节点电压基值 10 偏差超过 30%"
    };
    const ordinarySetpointWarning = {
      type: "voltage-setpoint-deviation",
      nodeId: node.id,
      relatedNodeIds: [node.id],
      message: "普通电压设定值偏差"
    };
    const emptyTopology = { connectedComponents: [] };
    const setTopologyErrors = vi.fn();
    const setTopology = vi.fn();
    const setTopologyStatus = vi.fn();
    const locateTopologyError = vi.fn();
    const showGlobalMessage = vi.fn();
    (globalThis as any).showGlobalMessage = showGlobalMessage;

    createRunTopologyCalculation({
      EMPTY_TOPOLOGY: emptyTopology,
      buildTopology: vi.fn(),
      calculateElectricalTopology: vi.fn(() => [node]),
      currentUnit: "A",
      edges: [],
      isBlockingTopologyValidationError: (error: { type: string }) => (
        error.type === "missing-island-voltage" || error.type === "rated-voltage-deviation"
      ),
      locateTopologyError,
      nodes: [node],
      normalizeDeviceOperatingLimitsAfterTopology: vi.fn(() => ({
        nodes: [node],
        warnings: [],
        corrections: []
      })),
      powerUnit: "MW",
      pushUndoSnapshot: vi.fn(),
      setNodes: vi.fn(),
      setTopology,
      setTopologyErrors,
      setTopologyStatus,
      setTopologyWarningPanelClosed: vi.fn(),
      skipNextTopologyStaleRef: { current: false },
      topologyCalculationMessage: (count: number) => `拓扑失败 ${count}`,
      topologyOperation: () => ({
        status: "failed",
        nodes: [node],
        errors: [missingVoltageError, ratedVoltageError],
        warnings: [ordinarySetpointWarning],
        corrections: []
      }),
      voltageUnit: "kV",
      writeOperationLog: vi.fn()
    })();

    expect(setTopologyErrors).toHaveBeenCalledWith([missingVoltageError, ratedVoltageError, ordinarySetpointWarning]);
    expect(setTopology).toHaveBeenCalledWith(emptyTopology);
    expect(setTopologyStatus).toHaveBeenCalledWith({ state: "failed", message: "失败，2 条阻断错误" });
    expect(locateTopologyError).toHaveBeenCalledWith(missingVoltageError);
    expect(showGlobalMessage).toHaveBeenCalledWith("拓扑失败 2");
  });

  test("fails topology when post-topology hydrogen storage validation returns a blocking warning", () => {
    const node = { id: "tank-1", params: { water_volume: "0", pressure_max: "45", pressure_min: "2" } };
    const blockingWarning = {
      type: "hydrogen-storage-parameter-invalid",
      nodeId: node.id,
      relatedNodeIds: [node.id],
      message: "水容积必须为正数"
    };
    const emptyTopology = { connectedComponents: [] };
    const setNodes = vi.fn();
    const setTopology = vi.fn();
    const setTopologyErrors = vi.fn();
    const setTopologyStatus = vi.fn();
    const locateTopologyError = vi.fn();
    const showGlobalMessage = vi.fn();
    (globalThis as any).showGlobalMessage = showGlobalMessage;

    createRunTopologyCalculation({
      EMPTY_TOPOLOGY: emptyTopology,
      buildTopology: vi.fn(),
      calculateElectricalTopology: vi.fn(() => [node]),
      currentUnit: "A",
      edges: [],
      isBlockingTopologyValidationError: (error: { type: string }) => error.type === "hydrogen-storage-parameter-invalid",
      locateTopologyError,
      nodes: [node],
      normalizeDeviceOperatingLimitsAfterTopology: vi.fn(() => ({
        nodes: [node],
        warnings: [blockingWarning],
        corrections: []
      })),
      powerUnit: "MW",
      pushUndoSnapshot: vi.fn(),
      setNodes,
      setTopology,
      setTopologyErrors,
      setTopologyStatus,
      setTopologyWarningPanelClosed: vi.fn(),
      skipNextTopologyStaleRef: { current: false },
      topologyCalculationMessage: (count: number) => `拓扑失败 ${count}`,
      topologyOperation: () => ({
        status: "failed",
        nodes: [node],
        errors: [blockingWarning],
        warnings: [],
        corrections: []
      }),
      voltageUnit: "kV",
      writeOperationLog: vi.fn()
    })();

    expect(setTopologyErrors).toHaveBeenCalledWith([blockingWarning]);
    expect(setTopology).toHaveBeenCalledWith(emptyTopology);
    expect(setTopologyStatus).toHaveBeenCalledWith({ state: "failed", message: "失败，1 条阻断错误" });
    expect(locateTopologyError).toHaveBeenCalledWith(blockingWarning);
    expect(showGlobalMessage).toHaveBeenCalledWith("拓扑失败 1");
    expect(setNodes).not.toHaveBeenCalled();
  });
});

test("加载模型时把分叉的分侧电压参数对齐到端子 vbase（存量数据修复）", () => {
  const three = createDefaultNode("ac-three-winding-transformer", { x: 0, y: 0 });
  // 旧缺陷留下的分叉：分侧参数被误写成中压值 220，而 3 号端子（低压）仍是 110
  const drifted = {
    ...three,
    params: { ...three.params, j_vbase: "220" },
    terminals: three.terminals.map((terminal, index) => (index === 2 ? { ...terminal, vbase: "110" } : terminal))
  };
  const setGraphArrays = vi.fn();
  // 空 Map（而非缺省）让模板分支原样放行，专测「加载时做了分侧对齐」这一步
  const scope = createLoadScope({ libraryTemplateByKind: new Map(), setGraphArrays });

  createLoadSavedProject(scope as any)({
    id: "project-drifted",
    name: "分叉模型",
    project: {
      nodes: [drifted],
      edges: [],
      groups: [],
      layers: [],
      activeLayerId: "layer-default",
      canvasWidth: 1200,
      canvasHeight: 800
    }
  } as any, "scheme-1");

  const loadedNodes = setGraphArrays.mock.calls[0][0] as Array<{
    params: Record<string, string>;
    terminals: Array<{ vbase: string }>;
  }>;
  // 端子为准：参数跟着端子收敛，此后右侧面板与【设置电压基值】读数一致
  expect(loadedNodes[0].params.j_vbase).toBe("110");
  expect(loadedNodes[0].terminals[2].vbase).toBe("110");
});

test("加载模型时按容器豁免口径回填设备型线路的存量绕行路径", () => {
  const inner = createDefaultNode("ac-switch", { x: 300, y: 200 });
  const outer = createDefaultNode("ac-load", { x: 950, y: 200 });
  const box: ModelNode = { ...createDefaultNode("ac-vpp-box", { x: 300, y: 200 }), size: { width: 500, height: 300 } };
  const innerInBox: ModelNode = { ...inner, containerId: box.id };
  const template = DEVICE_LIBRARY.find((item) => item.kind === "ac-routable-line")!;
  const start = getTerminalPoint(innerInBox, "t1");
  const end = getTerminalPoint(outer, "t1");
  const line = createRoutableLineDeviceFromEndpoints(template, start, end, "layer-a", {
    source: routableLineDeviceEndpointRefForNode(innerInBox, "t1"),
    target: routableLineDeviceEndpointRefForNode(outer, "t1")
  });
  // 存量绕行路径(容器当障碍物时代的产物)
  const detour = setRoutableLineDeviceCanvasPoints(line, [start, { x: start.x, y: 30 }, { x: end.x, y: 30 }, end]);
  const setGraphArrays = vi.fn();
  const scope = createLoadScope({ libraryTemplateByKind: new Map(), setGraphArrays });

  createLoadSavedProject(scope as any)({
    id: "project-container-line",
    name: "线路回填模型",
    project: {
      nodes: [innerInBox, outer, box, detour],
      edges: [],
      groups: [],
      layers: [],
      activeLayerId: "layer-default",
      canvasWidth: 1200,
      canvasHeight: 800
    }
  } as any, "scheme-1");

  const loadedNodes = setGraphArrays.mock.calls[0][0] as ModelNode[];
  const loadedLine = loadedNodes.find((node) => node.id === detour.id)!;
  const exemptDesign = routableLineDeviceCanvasPoints(routeRoutableLineDevice(detour, [innerInBox, outer, box, detour] as ModelNode[], { width: 1200, height: 800 }));

  expect(routableLineDeviceCanvasPoints(loadedLine)).toEqual(exemptDesign);
  expect(routableLineDeviceCanvasPoints(loadedLine)).not.toEqual(routableLineDeviceCanvasPoints(detour));
  // 端点不连容器内设备的线路设备不属回填对象:原对象原样进图(引用不变)
  const plainLine = setRoutableLineDeviceCanvasPoints(
    createRoutableLineDeviceFromEndpoints(template, start, end, "layer-a", {
      source: routableLineDeviceEndpointRefForNode(inner, "t1"),
      target: routableLineDeviceEndpointRefForNode(outer, "t1")
    }),
    [start, { x: start.x, y: 30 }, { x: end.x, y: 30 }, end]
  );
  const plainScope = createLoadScope({ libraryTemplateByKind: new Map(), setGraphArrays: vi.fn() });
  createLoadSavedProject(plainScope as any)({
    id: "project-plain-line",
    name: "无容器模型",
    project: { nodes: [inner, outer, box, plainLine], edges: [], groups: [], layers: [], activeLayerId: "layer-default", canvasWidth: 1200, canvasHeight: 800 }
  } as any, "scheme-1");
  expect((plainScope.setGraphArrays as any).mock.calls[0][0].find((node: ModelNode) => node.id === plainLine.id)).toBe(plainLine);
});

// ─── 容器整体参与布局(用户裁决) ──────────────────────────────────────────
// 对齐/分布:选中容器 → 容器 + 全部成员按整组参与(相对位置不变);仅选中成员 → 仅成员参与,容器由 enforce 跟随。
// 自动对齐/散开:两阶段 —— 先对容器内成员自布局,再把容器作为整体参与全层布局。
describe("容器整体参与布局", () => {
  const container = (x: number, y: number) => ({
    id: "c1", kind: "ac-vpp-box", name: "c1", position: { x, y }, size: { width: 200, height: 200 },
    rotation: 0, scale: 1, params: { _labelVisible: "0" }, terminals: []
  });
  const device = (id: string, x: number, y: number, containerId?: string) => ({
    id, kind: "ac-load", name: id, position: { x, y }, size: { width: 40, height: 30 },
    rotation: 0, scale: 1, params: { _labelVisible: "0" }, terminals: [],
    ...(containerId ? { containerId } : {})
  });
  const dxOf = (nodes: any[], arranged: any[], id: string) => {
    const byId = new Map<string, any>(arranged.map((node: any) => [node.id, node]));
    return byId.get(id)!.position.x - nodes.find((node) => node.id === id)!.position.x;
  };

  test("对齐选中容器:容器与成员合并成一个整组单元参与(成员不被落下、相对位置不变)", () => {
    const nodes = [container(525, 400), device("m1", 500, 400, "c1"), device("m2", 600, 400, "c1"), device("o1", 1500, 400)];
    const selectedLayoutUnits = buildCanvasLayoutUnits([], nodes as any, ["c1", "o1"], [], [], []);
    const seenUnits: any[][] = [];
    const commits: any[] = [];
    const scope = {
      commitLayoutNodePositions: (ids: string[], arranged: any[]) => {
        commits.push({ ids, arranged });
        return ids.length;
      },
      nodes,
      selectedLayoutUnits
    };

    createApplySelectedNodeLayout(scope as any)(2, (currentNodes: any[], units: any[]) => {
      seenUnits.push(units);
      return alignNodeLayoutUnits(currentNodes, units, "right");
    });

    expect(seenUnits[0].map((unit) => unit.id).sort()).toEqual(["container:c1", "node:o1"]);
    expect([...seenUnits[0].find((unit) => unit.id === "container:c1").nodeIds].sort()).toEqual(["c1", "m1", "m2"]);
    expect([...commits[0].ids].sort()).toEqual(["c1", "m1", "m2", "o1"]);
    // 整组平移:容器与成员位移完全一致
    expect(dxOf(nodes, commits[0].arranged, "m1")).toBe(dxOf(nodes, commits[0].arranged, "c1"));
    expect(dxOf(nodes, commits[0].arranged, "m2")).toBe(dxOf(nodes, commits[0].arranged, "c1"));
    expect(dxOf(nodes, commits[0].arranged, "c1")).not.toBe(0);
  });

  test("仅选中成员:容器不进布局单元(随后由 enforce 跟随),成员各自参与", () => {
    const nodes = [container(525, 400), device("m1", 500, 400, "c1"), device("m2", 600, 400, "c1")];
    const selectedLayoutUnits = buildCanvasLayoutUnits([], nodes as any, ["m1", "m2"], [], [], []);
    const seenUnits: any[][] = [];
    const commits: any[] = [];
    const scope = {
      commitLayoutNodePositions: (ids: string[], arranged: any[]) => {
        commits.push({ ids, arranged });
        return ids.length;
      },
      nodes,
      selectedLayoutUnits
    };

    createApplySelectedNodeLayout(scope as any)(2, (currentNodes: any[], units: any[]) => {
      seenUnits.push(units);
      return alignNodeLayoutUnits(currentNodes, units, "right");
    });

    expect(seenUnits[0].map((unit) => unit.id).sort()).toEqual(["node:m1", "node:m2"]);
    expect([...commits[0].ids].sort()).toEqual(["m1", "m2"]);
  });

  test("自动对齐两阶段:容器内成员先自对齐,容器再作为整体参与(整组平移)", async () => {
    vi.stubGlobal("window", { prompt: () => "50" });
    try {
      // 真跑 runAutoAlignPlanInWorker 才排得出整组平移；共享注册表下静态导入的那份可能
      // 绑着别的文件的 autoAlignClient 替身（返回 undefined → 走不到提交），故取重新求值的那份。
      const { createAutoAlignCanvasGraphics: createAutoAlign } = await loadFactoriesWithMockedDeps();
      const nodes = [container(525, 400), device("m1", 500, 400, "c1"), device("m2", 600, 400, "c1"), device("o1", 1500, 400)];
      const commits: any[] = [];
      const scope = {
        AUTO_ALIGN_DEFAULT_THRESHOLD_PX,
        AUTO_ALIGN_MAX_THRESHOLD_PX,
        AUTO_ALIGN_MIN_THRESHOLD_PX,
        activeLayerEdges: [],
        activeLayerGroups: [],
         activeLayerNodes: nodes,
         autoAlignNodeLayoutUnits,
         buildCanvasLayoutUnits,
         canvasBounds: { width: 2000, height: 1200 },
         edges: [],
         editModeRouteRenderOptions: { preserveManualRouteDisplay: true },
        commitLayoutNodePositions: (ids: string[], arranged: any[]) => {
          commits.push({ ids, arranged });
          return ids.length;
        },
        isCanvasNodeMovable,
        nodes,
        readjustActiveLayerBusEndpointRoutes: () => 0,
        routedEdges: [],
        writeOperationLog: vi.fn()
      };

       await createAutoAlign(scope as any)();

      const planPromise = runAutoAlignPlanInWorkerMock.spy.mock.results.at(-1)?.value as Promise<any> | undefined;
      const planResult = planPromise ? await planPromise : undefined;
      expect(planResult?.layoutUnitCount).toBe(2);
      expect(planResult?.qualityReport.revertedByVerification).toBe(false);
      const plannedById = new Map<string, any>(planResult?.arranged.map((node: any) => [node.id, node]) ?? []);
      expect(plannedById.get("m2")!.position.x - plannedById.get("m1")!.position.x).toBe(100);

      expect([...commits[0].ids].sort()).toEqual(["c1", "m1", "m2", "o1"]);
      const byId = new Map<string, any>(commits[0].arranged.map((node: any) => [node.id, node]));
      // 成员已在网格上(阶段 1 无位移),容器不在网格 → 位移全部来自阶段 2 的整组平移
      expect(dxOf(nodes, commits[0].arranged, "c1")).not.toBe(0);
      expect(dxOf(nodes, commits[0].arranged, "m1")).toBe(dxOf(nodes, commits[0].arranged, "c1"));
      expect(dxOf(nodes, commits[0].arranged, "m2")).toBe(dxOf(nodes, commits[0].arranged, "c1"));
      expect(byId.get("m1")!.position.x - byId.get("c1")!.position.x).toBe(-25);
      expect(byId.get("m2")!.position.x - byId.get("c1")!.position.x).toBe(75);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // 容器与上方设备重叠:该设备 bounds.top 更小、先落位不动,容器整组被推开 → 才能观察到整组平移
  test("自动散开两阶段:容器作为整体参与(成员随容器平移,不在容器外落单)", () => {
    const nodes = [
      container(525, 400),
      device("m1", 500, 400, "c1"),
      device("m2", 600, 400, "c1"),
      device("o1", 540, 290),
      device("o2", 550, 300)
    ];
    const commits: any[] = [];
    const scope = {
      activeLayerEdges: [],
      activeLayerGroups: [],
      activeLayerNodes: nodes,
      autoSpreadNodeLayoutUnits,
      buildCanvasLayoutUnits,
      calculateNodeVisualBounds,
      canvasBounds: { width: 2000, height: 1200 },
      commitLayoutNodePositions: (ids: string[], arranged: any[]) => {
        commits.push({ ids, arranged });
        return ids.length;
      },
      isCanvasNodeMovable,
      nodes,
      routedEdges: [],
      writeOperationLog: vi.fn()
    };

    createAutoSpreadCanvasGraphics(scope as any)();

    const byId = new Map<string, any>(commits[0].arranged.map((node: any) => [node.id, node]));
    expect([...commits[0].ids].sort()).toEqual(["c1", "m1", "m2", "o1", "o2"]);
    expect(dxOf(nodes, commits[0].arranged, "m1")).toBe(dxOf(nodes, commits[0].arranged, "c1"));
    expect(dxOf(nodes, commits[0].arranged, "m2")).toBe(dxOf(nodes, commits[0].arranged, "c1"));
    // 容器整组平移:成员相对容器的位置不变
    expect(byId.get("m1")!.position.x - byId.get("c1")!.position.x).toBe(-25);
    expect(byId.get("m2")!.position.x - byId.get("c1")!.position.x).toBe(75);
  });
});

// 自动对齐/自动散开结束后的浮动提示:状态栏日志与浮窗文案必须**同源**(同一字符串),
// 且提示入口优先取 scope 上的 showGlobalMessage(带类型),不可用时回落 globalThis。
// 历史坑:这两条路径只写状态栏,用户看不到浮动反馈。
describe("自动对齐/自动散开的浮动提示", () => {
  const nodesForToast = () => [
    { id: "node-1", kind: "device", position: { x: 100, y: 100 } },
    { id: "node-2", kind: "device", position: { x: 100, y: 100 } }
  ];

  test("自动散开结束时弹出浮动提示,文案与状态栏日志逐字一致", () => {
    const nodes = nodesForToast();
    const arranged = [nodes[0], { ...nodes[1], position: { x: 160, y: 100 } }];
    const layoutUnits = nodes.map((node) => ({ nodeIds: [node.id] }));
    const writeOperationLog = vi.fn();
    const showGlobalMessage = vi.fn();
    const scope = {
      activeLayerEdges: [],
      activeLayerGroups: [],
      activeLayerNodes: nodes,
      autoSpreadNodeLayoutUnits: vi.fn(() => arranged),
      buildCanvasLayoutUnits: vi.fn(() => layoutUnits),
      canvasBounds: { width: 1000, height: 800 },
      commitLayoutNodePositions: vi.fn(() => 1),
      includeMeasurementGroupBounds: vi.fn(),
      isCanvasNodeMovable: () => true,
      nodes,
      routedEdges: [],
      showGlobalMessage,
      writeOperationLog
    };

    createAutoSpreadCanvasGraphics(scope as any)();

    const logMessage = writeOperationLog.mock.calls[0][0];
    const toastMessage = showGlobalMessage.mock.calls[0][0];
    expect(logMessage).toBe("自动散开 1 个图元");
    // 同源:浮窗文案不允许是状态栏文案的另一份手写副本
    expect(toastMessage).toBe(logMessage);
    expect(showGlobalMessage.mock.calls[0][1]).toBe("info");
  });

  test("自动散开无可调整图元时提示否定结局(error),与成功路径区分", () => {
    const nodes = nodesForToast();
    const writeOperationLog = vi.fn();
    const showGlobalMessage = vi.fn();
    const scope = {
      activeLayerEdges: [],
      activeLayerGroups: [],
      activeLayerNodes: nodes,
      // 布局单元为空且无量测增量 → 走「没有发现可调整的图元」中止分支
      buildCanvasLayoutUnits: vi.fn(() => []),
      canvasBounds: { width: 1000, height: 800 },
      commitLayoutNodePositions: vi.fn(() => 0),
      includeMeasurementGroupBounds: vi.fn(),
      isCanvasNodeMovable: () => true,
      nodes,
      routedEdges: [],
      showGlobalMessage,
      writeOperationLog
    };

    createAutoSpreadCanvasGraphics(scope as any)();

    expect(writeOperationLog).toHaveBeenCalledWith("自动散开没有发现可调整的图元");
    expect(showGlobalMessage).toHaveBeenCalledWith("自动散开没有发现可调整的图元", "error", 4000);
  });

  test("自动对齐结束时弹出浮动提示,与状态栏日志同源", async () => {
    vi.stubGlobal("window", { prompt: () => "50" });
    try {
      // 真跑计划才谈得上「与状态栏日志同源」：静态导入那份在共享注册表下可能绑着别的文件的
      // autoAlignClient 替身（返回 undefined → 恒走 catch），同源断言就只剩一条断言在守。
      const { createAutoAlignCanvasGraphics: createAutoAlign } = await loadFactoriesWithMockedDeps();
      const nodes = [
        { id: "m1", kind: "device", position: { x: 100, y: 100 } },
        { id: "m2", kind: "device", position: { x: 400, y: 200 } }
      ];
      const writeOperationLog = vi.fn();
      const showGlobalMessage = vi.fn();
      const scope = {
        AUTO_ALIGN_DEFAULT_THRESHOLD_PX,
        AUTO_ALIGN_MAX_THRESHOLD_PX,
        AUTO_ALIGN_MIN_THRESHOLD_PX,
        activeLayerEdges: [],
        activeLayerGroups: [],
        activeLayerNodes: nodes,
        canvasBounds: { width: 2000, height: 1200 },
        commitLayoutNodePositions: vi.fn(() => 2),
        edges: [],
        editModeRouteRenderOptions: {},
        isCanvasNodeMovable,
        nodes,
        readjustActiveLayerBusEndpointRoutes: () => 0,
        routedEdges: [],
        showGlobalMessage,
        writeOperationLog
      };

      await createAutoAlign(scope as any)();

      const logMessage = writeOperationLog.mock.calls[0][0];
      expect(logMessage).toContain("自动对齐");
      // 同源:浮窗文案必须与状态栏日志逐字一致(不是另一份手写副本)
      expect(showGlobalMessage).toHaveBeenCalledTimes(1);
      expect(showGlobalMessage.mock.calls[0][0]).toBe(logMessage);
      // 严重程度取自结构化质量报告,只会是这两种值之一
      expect(["info", "error"]).toContain(showGlobalMessage.mock.calls[0][1]);
      // 上一条的取值范围同时含 "info" 和 "error"，catch 分支也落在里面 —— 不钉住「计划真跑了」
      // 的话，本用例在依赖被换掉时会**恒绿**，只剩 logMessage 那条在守。
      expect(runAutoAlignPlanInWorkerMock.spy).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("自动对齐缺少可操作图元时提示 error", async () => {
    const writeOperationLog = vi.fn();
    const showGlobalMessage = vi.fn();
    const scope = {
      AUTO_ALIGN_DEFAULT_THRESHOLD_PX,
      AUTO_ALIGN_MAX_THRESHOLD_PX,
      AUTO_ALIGN_MIN_THRESHOLD_PX,
      activeLayerEdges: [],
      activeLayerGroups: [],
      activeLayerNodes: [{ id: "only", kind: "device", position: { x: 0, y: 0 } }],
      canvasBounds: { width: 2000, height: 1200 },
      edges: [],
      nodes: [{ id: "only", kind: "device", position: { x: 0, y: 0 } }],
      routedEdges: [],
      showGlobalMessage,
      writeOperationLog
    };

    await createAutoAlignCanvasGraphics(scope as any)();

    expect(writeOperationLog).toHaveBeenCalledWith("自动对齐需要至少 2 个可操作图元");
    expect(showGlobalMessage).toHaveBeenCalledWith("自动对齐需要至少 2 个可操作图元", "error", 4000);
  });

  test("提示入口缺失时回落 globalThis,仍只写一条状态栏日志", () => {
    const nodes = nodesForToast();
    const arranged = [nodes[0], { ...nodes[1], position: { x: 160, y: 100 } }];
    const layoutUnits = nodes.map((node) => ({ nodeIds: [node.id] }));
    const writeOperationLog = vi.fn();
    const globalShowGlobalMessage = vi.fn();
    (globalThis as any).showGlobalMessage = globalShowGlobalMessage;
    try {
      const scope = {
        activeLayerEdges: [],
        activeLayerGroups: [],
        activeLayerNodes: nodes,
        autoSpreadNodeLayoutUnits: vi.fn(() => arranged),
        buildCanvasLayoutUnits: vi.fn(() => layoutUnits),
        canvasBounds: { width: 1000, height: 800 },
        commitLayoutNodePositions: vi.fn(() => 1),
        includeMeasurementGroupBounds: vi.fn(),
        isCanvasNodeMovable: () => true,
        nodes,
        routedEdges: [],
        // 刻意不提供 scope.showGlobalMessage → 应回落 globalThis
        writeOperationLog
      };

      createAutoSpreadCanvasGraphics(scope as any)();

      expect(writeOperationLog).toHaveBeenCalledTimes(1);
      expect(globalShowGlobalMessage).toHaveBeenCalledWith("自动散开 1 个图元");
    } finally {
      delete (globalThis as any).showGlobalMessage;
    }
  });

  // 严重程度必须取自**结构化** AutoAlignQualityReport,而不是对渲染文案做子串匹配
  // (文案改字会让子串匹配静默失效)。这里用可编程计划桩逐种结局钉住映射。
  test.each([
    ["正常完成(无任何质量异常)", {}, "info"],
    ["终检回退:整次对齐被否决", { revertedByVerification: true }, "error"],
    ["部分图元被冻结原位", { frozenUnitCount: 2 }, "error"],
    ["线路校验超耗时预算", { degraded: true }, "error"]
  ])("自动对齐浮动提示严重程度:%s → %s", async (_label, qualityOverride, expectedType) => {
    vi.stubGlobal("window", { prompt: () => "50" });
    try {
      // 严重程度直接来自这里注入的质量报告；若生产模块绑着别的文件的 autoAlignClient 替身，
      // 我们的 spy 根本不会被调用、严重程度恒为 "error"（只有 error 那一档会"通过"）。
      const { createAutoAlignCanvasGraphics: createAutoAlign } = await loadFactoriesWithMockedDeps();
      const nodes = [
        { id: "m1", kind: "device", position: { x: 100, y: 100 } },
        { id: "m2", kind: "device", position: { x: 400, y: 200 } }
      ];
      runAutoAlignPlanInWorkerMock.spy.mockResolvedValue({
        arranged: nodes,
        nodeIds: ["m1", "m2"],
        layoutUnitCount: 2,
        storedRouteDrops: [],
        qualityReport: {
          verifiedCandidateCount: 0,
          bendRejectedCount: 0,
          crossingRejectedCount: 0,
          frozenUnitCount: 0,
          degraded: false,
          revertedByVerification: false,
          ...(qualityOverride as Record<string, unknown>)
        }
      });
      const showGlobalMessage = vi.fn();
      const scope = {
        AUTO_ALIGN_DEFAULT_THRESHOLD_PX,
        AUTO_ALIGN_MAX_THRESHOLD_PX,
        AUTO_ALIGN_MIN_THRESHOLD_PX,
        activeLayerEdges: [],
        activeLayerGroups: [],
        activeLayerNodes: nodes,
        canvasBounds: { width: 2000, height: 1200 },
        commitLayoutNodePositions: vi.fn(() => 2),
        edges: [],
        editModeRouteRenderOptions: {},
        isCanvasNodeMovable,
        nodes,
        readjustActiveLayerBusEndpointRoutes: () => 0,
        routedEdges: [],
        showGlobalMessage,
        writeOperationLog: vi.fn()
      };

      await createAutoAlign(scope as any)();

      // 严重程度是从**我们注入的那份质量报告**算出来的，所以「注入的 spy 真被调到了」是这套
      // 映射的前提，必须先钉住它。缺了这一条时，另外三档（都期望 "error"）在依赖被换掉的
      // 情况下会**恒绿**：catch 分支同样只发一条 "error"，断言照样成立 —— 三档都没有判别力。
      expect(runAutoAlignPlanInWorkerMock.spy).toHaveBeenCalled();
      expect(showGlobalMessage).toHaveBeenCalledTimes(1);
      expect(showGlobalMessage.mock.calls[0][1]).toBe(expectedType);
    } finally {
      runAutoAlignPlanInWorkerMock.spy.mockReset();
      vi.unstubAllGlobals();
    }
  });
});

// createSchemePathForScheme / createSchemePathForProject：从根到目标的名字路径。
// 这条路径是侧栏定位、URL 里的 schemePath、以及「所属方案」写入的共同依据（编码规则见
// memory: id-format-and-decoding）。算错的后果是点一个方案跳到另一个、或存进去的所属方案
// 对不上 —— 都不报错。
//
// 8 个用例、11 处变异逐条跑过全部转红。过程中补了一处真缺口：原先「显式 sourceSchemes 优先」那条
// 用的两棵树 **id 相同**，于是「拿 scope.schemes 去查」这个变异照样通过 —— 改成两边 id 不同才看得出来。
describe("方案路径（scope 注入的纯函数）", () => {
  const schemes = [
    {
      id: "s1",
      name: "根方案",
      projects: [],
      children: [
        { id: "s1a", name: "子方案", projects: [{ id: "p1", name: "模型甲", project: { name: "模型甲", idx: 1 } }], children: [] },
        { id: "s1b", name: "另一子", projects: [], children: [{ id: "s1b1", name: "孙方案", projects: [], children: [] }] }
      ]
    },
    { id: "s2", name: "另一个根", projects: [], children: [] }
  ] as unknown as Parameters<typeof findSavedSchemeById>[0];

  const createScope = (over: Record<string, unknown> = {}) => ({
    findSavedSchemeById,
    findSavedProjectRecordInSchemes,
    savedSchemePathForId,
    schemes,
    ...over
  });

  const pathFor = (schemeId: string, source?: unknown) =>
    createSchemePathForScheme(createScope() as never)(schemeId, source as never);
  const projectPathFor = (projectId: string, source?: unknown) =>
    createSchemePathForProject(createScope() as never)(projectId, source as never);

  test("★ 顶层方案 → 单元素路径", () => {
    expect(pathFor("s2")).toEqual(["另一个根"]);
  });

  test("★ 嵌套方案 → 从根到自己的完整名字路径", () => {
    expect(pathFor("s1a")).toEqual(["根方案", "子方案"]);
    expect(pathFor("s1b1")).toEqual(["根方案", "另一子", "孙方案"]);
  });

  test("★ 找不到时给空数组（不是 [undefined]、也不是整条路径）", () => {
    expect(pathFor("nope")).toEqual([]);
    expect(pathFor("")).toEqual([]);
  });

  test("★ 显式传入的 sourceSchemes 优先于 scope 里的 schemes（两边 id 不同才看得出来）", () => {
    const other = [{ id: "s9", name: "别处的根", projects: [], children: [] }] as unknown as typeof schemes;
    // s9 只存在于 other 里：查别的树就找不到 → []
    expect(pathFor("s9", other)).toEqual(["别处的根"]);
    // 不传就用 scope 里的（那里没有 s9）
    expect(pathFor("s9")).toEqual([]);
    expect(pathFor("s1")).toEqual(["根方案"]);
  });

  test("★ 项目 → 所属方案的路径（项目本身不出现在路径里）", () => {
    expect(projectPathFor("p1")).toEqual(["根方案", "子方案"]);
  });

  test("项目找不到 / id 为空时给空数组", () => {
    expect(projectPathFor("nope")).toEqual([]);
    expect(projectPathFor("")).toEqual([]);
  });

  test("★ 拿不到路径（savedSchemePathForId 给 undefined）时回落到方案自身名字", () => {
    const scope = createScope({ savedSchemePathForId: () => undefined });
    expect(createSchemePathForScheme(scope as never)("s1a")).toEqual(["子方案"]);
    expect(createSchemePathForProject(scope as never)("p1")).toEqual(["子方案"]);
  });
});

describe("createCreateSchemeRecord 方案编号回执", () => {
  test("新建方案保存后按运行时 id 把 schemeId 合并进本地树", async () => {
    const prompt = vi.fn(() => "新建方案");
    vi.stubGlobal("window", { prompt });
    let schemes: any[] = [];
    const setSchemes = vi.fn((update: any) => {
      schemes = typeof update === "function" ? update(schemes) : update;
    });
    const create = createCreateSchemeRecord({
      createSavedScheme: (name: string) => ({ id: "runtime-created", name, updatedAt: "", projects: [], children: [] }),
      findSavedSchemeById,
      handleBackendSchemeMutationFailure: vi.fn(),
      hasSameName: () => false,
      insertChildSavedScheme: (current: any[], _parentId: string, record: any) => [...current, record],
      saveBackendSchemeRecord: vi.fn().mockResolvedValue({ schemeId: 73 }),
      replaceSavedSchemeById,
      savedChildSchemeNames: () => [],
      schemePathForScheme: () => [],
      schemes,
      selectSingleScheme: vi.fn(),
      setExpandedSchemeIds: vi.fn(),
      setSchemes,
      writeOperationLog: vi.fn()
    });

    try {
      create();
      await vi.waitFor(() => expect(schemes[0]?.schemeId).toBe(73));
      expect(schemes[0].id).toBe("73");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});



