import { describe, expect, test, vi } from "vitest";
import { createProgrammaticAddDevice, createProgrammaticCreateScheme, createProgrammaticCreateBlankProject, createProgrammaticSelectDevices, createProgrammaticGroupSelected, createProgrammaticDeleteDevices, createProgrammaticUpdateDeviceProperty, createProgrammaticSave, createProgrammaticSaveSelectionAsTemplate, createProgrammaticSwitchModel, createProgrammaticConnectDevices, createProgrammaticDisconnectEdges, createProgrammaticUngroupSelected, createProgrammaticUndo, createProgrammaticRedo, createProgrammaticArrangeCanvas } from "./appControlFactories";
import { DEVICE_LIBRARY_BY_KIND, createDefaultNode, createSavedScheme, createSavedProject } from "../model";
import { normalizeProjectMeasurements } from "../measurements";

// mock __appScope：捕获 pushUndoSnapshot 调用与 setNodes 追加的节点
function createMockScope() {
  const calls: { undo: boolean; added: any[] } = { undo: false, added: [] };
  return {
    scope: {
      pushUndoSnapshot: () => {
        calls.undo = true;
      },
      setNodes: (updater: any) => {
        // setNodes 接收 updater 函数，用空数组 prev 触发追加
        const prev: any[] = [];
        const next = typeof updater === "function" ? updater(prev) : updater;
        calls.added = next;
      }
    },
    calls
  };
}

describe("programmaticAddDevice", () => {
  test("合法 kind 返回 id 且追加节点 + 压栈", () => {
    const { scope, calls } = createMockScope();
    const addDevice = createProgrammaticAddDevice(scope);
    // 取一个真实存在的 DeviceKind
    const kind = DEVICE_LIBRARY_BY_KIND.keys().next().value as string;
    const result = addDevice(kind, 100, 200);
    expect(result.id).toBeTruthy();
    expect(calls.undo).toBe(true);
    expect(calls.added).toHaveLength(1);
    expect(calls.added[0].id).toBe(result.id);
    expect(calls.added[0].kind).toBe(kind);
    expect(calls.added[0].position).toEqual({ x: 100, y: 200 });
  });

  test("缺省位置默认 {0,0}", () => {
    const { scope, calls } = createMockScope();
    const addDevice = createProgrammaticAddDevice(scope);
    const kind = DEVICE_LIBRARY_BY_KIND.keys().next().value as string;
    addDevice(kind);
    expect(calls.added[0].position).toEqual({ x: 0, y: 0 });
  });

  test("kind 缺省抛 bad-request", () => {
    const { scope } = createMockScope();
    const addDevice = createProgrammaticAddDevice(scope);
    expect(() => addDevice("", 0, 0)).toThrow(/kind 必填/);
    try {
      addDevice("");
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });

  test("未知 kind 抛 bad-request", () => {
    const { scope } = createMockScope();
    const addDevice = createProgrammaticAddDevice(scope);
    expect(() => addDevice("nonexistent-kind", 0, 0)).toThrow(/未知图元类型/);
    try {
      addDevice("nonexistent-kind");
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });

  test("attrs override 合并到节点（顶层字段 + params 深合）", () => {
    const { scope, calls } = createMockScope();
    const addDevice = createProgrammaticAddDevice(scope);
    const kind = DEVICE_LIBRARY_BY_KIND.keys().next().value as string;
    addDevice(kind, 10, 20, { name: "自定义名", rotation: 45, params: { extra: "x" } });
    const node = calls.added[0];
    expect(node.name).toBe("自定义名");
    expect(node.rotation).toBe(45);
    expect(node.params).toHaveProperty("extra", "x");
    // params 原有默认字段保留
    expect(node.params).toBeDefined();
  });

  test("节点含 terminals（createDefaultNode 已构造端子）", () => {
    const { scope, calls } = createMockScope();
    const addDevice = createProgrammaticAddDevice(scope);
    const kind = DEVICE_LIBRARY_BY_KIND.keys().next().value as string;
    addDevice(kind, 0, 0);
    expect(Array.isArray(calls.added[0].terminals)).toBe(true);
  });

  // 落点在**已有**容器矩形内 → 走与拖动同一归属出口 = 排斥弹回(容器与容器外设备互相排斥)
  test("落点在已有容器矩形内 → 排斥:弹回框外、不写归属", () => {
    const container = {
      ...createDefaultNode("ac-vpp-box", { x: 0, y: 0 }),
      id: "c1",
      position: { x: 0, y: 0 },
      size: { width: 200, height: 200 },
      params: { _labelVisible: "0" }
    };
    let added: any[] = [];
    const addDevice = createProgrammaticAddDevice({
      pushUndoSnapshot: () => undefined,
      setNodes: (updater: any) => {
        added = typeof updater === "function" ? updater([container]) : updater;
      }
    } as any);

    addDevice("ac-load", 30, 30);

    const created = added.find((node: any) => node.kind === "ac-load")!;
    expect(created.containerId).toBeUndefined();
    const nextContainer = added.find((node: any) => node.id === "c1")!;
    expect(nextContainer.containerId).toBeUndefined(); // 容器自身不写归属(不允许嵌套)
    // 容器无成员 → 收缩回最小尺寸(不再是入参的 200×200);新设备被弹到最终矩形之外
    expect(nextContainer.size).toEqual({ width: 180, height: 112 });
    const inside =
      Math.abs(created.position.x - nextContainer.position.x) <= nextContainer.size.width / 2 &&
      Math.abs(created.position.y - nextContainer.position.y) <= nextContainer.size.height / 2;
    expect(inside).toBe(false);
  });
});

// mock __appScope for createScheme：捕获 setSchemes updater 产物、selectSingleScheme 调用
function createSchemeMockScope() {
  const calls: { schemesSet: boolean; selectedSchemeId: string | null; insertedRecord: any } = {
    schemesSet: false,
    selectedSchemeId: null,
    insertedRecord: null
  };
  return {
    scope: {
      createSavedScheme,
      hasSameName: (name: string, names: string[]) => names.includes(name),
      insertChildSavedScheme: (current: any[], _parentId: string, record: any) => {
        calls.insertedRecord = record;
        return [...current, record];
      },
      savedChildSchemeNames: (schemes: any[], _parentId: string) => schemes.map((s) => s.name),
      saveBackendSchemeRecord: vi.fn(async () => ({ schemeId: 1 })),
      schemePathForScheme: (schemeId: string) => (schemeId ? ["父方案"] : []),
      schemes: [] as any[],
      selectSingleScheme: (id: string) => {
        calls.selectedSchemeId = id;
      },
      setSchemes: (updater: any) => {
        calls.schemesSet = true;
        const prev: any[] = [];
        updater(prev);
      }
    },
    calls
  };
}

describe("programmaticCreateScheme", () => {
  test("合法创建返回 {id,name,path} 且 setSchemes 被调、selectSingleScheme 被调", async () => {
    const { scope, calls } = createSchemeMockScope();
    const createScheme = createProgrammaticCreateScheme(scope);
    const result = await createScheme("新方案");
    expect(result.id).toBeTruthy();
    expect(result.name).toBe("新方案");
    expect(result.path).toEqual(["新方案"]);
    expect(calls.schemesSet).toBe(true);
    expect(calls.selectedSchemeId).toBe(result.id);
    expect(calls.insertedRecord.id).toBe(result.id);
  });

  test("指定 parentSchemeId 时 path 包含父路径", async () => {
    const { scope, calls } = createSchemeMockScope();
    const createScheme = createProgrammaticCreateScheme(scope);
    const result = await createScheme("子方案", "parent-1");
    expect(result.path).toEqual(["父方案", "子方案"]);
  });

  test("name 空抛 bad-request", async () => {
    const { scope } = createSchemeMockScope();
    const createScheme = createProgrammaticCreateScheme(scope);
    await expect(createScheme("", "p1")).rejects.toThrow(/name 必填/);
    await expect(createScheme("  ")).rejects.toMatchObject({ code: "bad-request" });
  });

  test("重名抛 bad-request", async () => {
    const { scope } = createSchemeMockScope();
    scope.schemes = [{ id: "p1", name: "已存在方案", projects: [], children: [] }];
    scope.savedChildSchemeNames = (_schemes: any[], _parentId: string) => ["已存在方案"];
    const createScheme = createProgrammaticCreateScheme(scope);
    await expect(createScheme("已存在方案", "p1")).rejects.toThrow(/方案名称重复/);
    await expect(createScheme("已存在方案", "p1")).rejects.toMatchObject({ code: "bad-request" });
  });
});

// mock __appScope for createBlankProject：捕获 upsert/select/requestLoad 调用
function createBlankProjectMockScope() {
  const calls: { upserted: boolean; selected: { schemeId: string; projectId: string } | null; loaded: { project: any; schemeId: string } | null } = {
    upserted: false,
    selected: null,
    loaded: null
  };
  const schemes: any[] = [{ id: "s1", name: "方案A", schemeId: 1, projects: [], children: [] }];
  return {
    scope: {
      DEFAULT_CANVAS_WIDTH: 1920,
      DEFAULT_CANVAS_HEIGHT: 1080,
      DEFAULT_CANVAS_BACKGROUND: "#fff",
      DEFAULT_POWER_UNIT: "MW",
      DEFAULT_VOLTAGE_UNIT: "kV",
      DEFAULT_CURRENT_UNIT: "A",
      DEFAULT_POWER_BASE_VALUE: 100,
      MODEL_TYPES: ["微网", "厂站", "馈线", "台区", "其他"],
      createSavedProject,
      findSavedSchemeById: (list: any[], id: string) => list.find((s) => s.id === id) ?? null,
      hasSameName: (name: string, names: string[]) => names.includes(name),
      requestLoadSavedProject: (project: any, schemeId: string) => {
        calls.loaded = { project, schemeId };
      },
      schemePathForScheme: (schemeId: string) => [schemes.find((scheme) => scheme.id === schemeId)?.name ?? "方案A"],
      saveBackendProjectRecord: async (_path: string[], record: any) => ({
        ...record,
        project: { ...record.project, idx: 1 }
      }),
      schemes,
      selectSingleProject: (schemeId: string, projectId: string) => {
        calls.selected = { schemeId, projectId };
      },
      setSchemes: (updater: any) => {
        calls.upserted = true;
        updater(schemes);
      },
      upsertSavedProjectInScheme: (current: any[], _schemeId: string, _record: any) => current
    },
    calls
  };
}

describe("programmaticCreateBlankProject", () => {
  test("合法创建直接落盘并返回类型和全局 idx", async () => {
    const { scope, calls } = createBlankProjectMockScope();
    const createBlankProject = createProgrammaticCreateBlankProject(scope);
    const result = await createBlankProject("新模型", undefined, "厂站");
    expect(result.id).toBeTruthy();
    expect(result.name).toBe("新模型");
    expect(result.schemeId).toBe(1);
    expect(result.modelType).toBe("厂站");
    expect(result.idx).toBe(1);
    expect(calls.upserted).toBe(true);
    expect(calls.selected).toEqual({ schemeId: "s1", projectId: result.id });
    expect(calls.loaded?.schemeId).toBe("s1");
  });

  test("指定 schemeId 时定位目标方案", async () => {
    const { scope } = createBlankProjectMockScope();
    scope.schemes = [
      { id: "s1", name: "方案A", schemeId: 1, projects: [], children: [] },
      { id: "s2", name: "方案B", schemeId: 2, projects: [], children: [] }
    ];
    const createBlankProject = createProgrammaticCreateBlankProject(scope);
    const result = await createBlankProject( "模型X", 2, "馈线");
    expect(result.schemeId).toBe(2);
  });

  test("schemeId 定位子方案并保留 runtime schemeId 语义", async () => {
    const { scope } = createBlankProjectMockScope();
    scope.schemes.push({ id: "s2", name: "方案B", schemeId: 42, projects: [], children: [] });
    const createBlankProject = createProgrammaticCreateBlankProject(scope);
    const result = await createBlankProject("模型按方案号", 42, "厂站");
    expect(result.schemeId).toBe(42);
  });

  test("未知 schemeId 拒绝创建且不落盘", async () => {
    const { scope, calls } = createBlankProjectMockScope();
    const saveSpy = vi.fn(scope.saveBackendProjectRecord);
    (scope as any).saveBackendProjectRecord = saveSpy;
    const createBlankProject = createProgrammaticCreateBlankProject(scope);
    await expect(createBlankProject("模型", 99, "厂站")).rejects.toMatchObject({ code: "not-found" });
    expect(saveSpy).not.toHaveBeenCalled();
    expect(calls.selected).toBeNull();
  });

  test("name 空抛 bad-request", async () => {
    const { scope } = createBlankProjectMockScope();
    const createBlankProject = createProgrammaticCreateBlankProject(scope);
    await expect(createBlankProject("")).rejects.toThrow(/name 必填/);
    await expect(createBlankProject("  ")).rejects.toMatchObject({ code: "bad-request" });
  });

  test("重名抛 bad-request", async () => {
    const { scope } = createBlankProjectMockScope();
    scope.schemes = [{ id: "s1", name: "方案A", projects: [{ name: "已存在模型" }], children: [] }];
    const createBlankProject = createProgrammaticCreateBlankProject(scope);
    await expect(createBlankProject("已存在模型")).rejects.toThrow(/模型名称重复/);
    await expect(createBlankProject("已存在模型")).rejects.toMatchObject({ code: "bad-request" });
  });

  test("schemes 空抛 bad-request", async () => {
    const { scope } = createBlankProjectMockScope();
    scope.schemes = [];
    const createBlankProject = createProgrammaticCreateBlankProject(scope);
    await expect(createBlankProject("模型")).rejects.toThrow(/无可用方案/);
    await expect(createBlankProject("模型")).rejects.toMatchObject({ code: "bad-request" });
  });
});

function createSwitchModelMockScope() {
  const calls: { loaded: { record: any; schemeId?: string } | null } = { loaded: null };
  const schemes: any[] = [{
    id: "s1",
    name: "父方案",
    schemeId: 1,
    projects: [],
    children: [{
      id: "s2",
      name: "子方案",
      schemeId: 42,
      projects: [{ id: "project-1", name: "模型A", project: { idx: 7 } }],
      children: []
    }]
  }];
  return {
    calls,
    scope: {
      activeProjectKey: "project-other",
      loadSavedProjectRecord: async (record: any, schemeId?: string) => {
        calls.loaded = { record, schemeId };
        return true;
      },
      manualModelSelectionRef: { current: false },
      saveRequired: false,
      schemes
    }
  };
}

describe("programmaticSwitchModel / schemeId", () => {
  test("schemeId + name 在嵌套树中定位模型", async () => {
    const { scope, calls } = createSwitchModelMockScope();
    const switchModel = createProgrammaticSwitchModel(scope);
    const result = await switchModel({ schemeId: 42, name: "模型A" });
    expect(calls.loaded?.record.name).toBe("模型A");
    expect(calls.loaded?.schemeId).toBe("s2");
    expect(result.schemePath).toEqual(["父方案", "子方案"]);
  });

  test("未知编号或与 schemePath 冲突时拒绝切换", async () => {
    for (const params of [
      { schemeId: 99, name: "模型A" },
      { schemeId: 42, schemePath: ["父方案"], name: "模型A" }
    ]) {
      const { scope, calls } = createSwitchModelMockScope();
      const switchModel = createProgrammaticSwitchModel(scope);
      await expect(switchModel(params)).rejects.toMatchObject({ code: params.schemeId === 99 ? "not-found" : "bad-request" });
      expect(calls.loaded).toBeNull();
    }
  });

  test("modelId 定位时回执同样包含数字 schemeId 与完整路径", async () => {
    const { scope } = createSwitchModelMockScope();
    const switchModel = createProgrammaticSwitchModel(scope);
    const result = await switchModel({ modelId: 7 });
    expect(result.schemeId).toBe(42);
    expect(result.schemePath).toEqual(["父方案", "子方案"]);
  });

  test("alreadyOpen 分支也返回 schemeId 与 schemePath", async () => {
    const { scope } = createSwitchModelMockScope();
    scope.activeProjectKey = "project-1";
    const switchModel = createProgrammaticSwitchModel(scope);
    const result = await switchModel({ modelId: 7 });
    expect(result.alreadyOpen).toBe(true);
    expect(result.schemeId).toBe(42);
    expect(result.schemePath).toEqual(["父方案", "子方案"]);
  });
});

// mock __appScope for selectDevices：捕获 setSelectedNodeIds 调用
function createSelectMockScope(initialSelected: string[] = [], nodeIds: string[] = ["n1", "n2", "n3"]) {
  const calls: { selectedIds: string[] | null } = { selectedIds: null };
  return {
    scope: {
      selectedNodeIds: initialSelected,
      nodes: nodeIds.map((id) => ({ id, kind: "static-text" })),
      setSelectedNodeIds: (ids: string[]) => {
        calls.selectedIds = ids;
      }
    },
    calls
  };
}

describe("programmaticSelectDevices", () => {
  test("set 模式直接替换选中（仅存在的 id）", () => {
    const { scope, calls } = createSelectMockScope(["old1"]);
    const select = createProgrammaticSelectDevices(scope);
    const result = select(["n1", "n2"]);
    expect(result.selectedIds).toEqual(["n1", "n2"]);
    expect(result.validIds).toEqual(["n1", "n2"]);
    expect(result.invalidIds).toEqual([]);
    expect(calls.selectedIds).toEqual(["n1", "n2"]);
  });

  test("add 模式合并去重（仅存在的 id）", () => {
    const { scope, calls } = createSelectMockScope(["n1"]);
    const select = createProgrammaticSelectDevices(scope);
    const result = select(["n2", "n3"], "add");
    expect(result.selectedIds).toEqual(["n1", "n2", "n3"]);
    expect(result.validIds).toEqual(["n2", "n3"]);
    expect(result.invalidIds).toEqual([]);
  });

  test("toggle 模式切换（仅存在的 id）", () => {
    const { scope } = createSelectMockScope(["n1", "n2"]);
    const select = createProgrammaticSelectDevices(scope);
    const result = select(["n2", "n3"], "toggle");
    expect(result.selectedIds).toEqual(["n1", "n3"]);
  });

  test("不存在的 id 记录到 invalidIds", () => {
    const { scope } = createSelectMockScope();
    const select = createProgrammaticSelectDevices(scope);
    const result = select(["n1", "fake1", "n2", "fake2"]);
    expect(result.validIds).toEqual(["n1", "n2"]);
    expect(result.invalidIds).toEqual(["fake1", "fake2"]);
    expect(result.selectedIds).toEqual(["n1", "n2"]);
  });

  test("全部 id 不存在 → selectedIds 为空", () => {
    const { scope } = createSelectMockScope();
    const select = createProgrammaticSelectDevices(scope);
    const result = select(["fake1", "fake2"]);
    expect(result.validIds).toEqual([]);
    expect(result.invalidIds).toEqual(["fake1", "fake2"]);
    expect(result.selectedIds).toEqual([]);
  });

  test("缺省 mode 为 set", () => {
    const { scope } = createSelectMockScope(["old"]);
    const select = createProgrammaticSelectDevices(scope);
    const result = select(["n1"]);
    expect(result.selectedIds).toEqual(["n1"]);
  });

  test("非数组 ids 抛 bad-request", () => {
    const { scope } = createSelectMockScope();
    const select = createProgrammaticSelectDevices(scope);
    expect(() => select("not-array" as any)).toThrow(/ids 须为字符串数组/);
    try {
      select("not-array" as any);
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });

  test("未知 mode 抛 bad-request", () => {
    const { scope } = createSelectMockScope();
    const select = createProgrammaticSelectDevices(scope);
    expect(() => select(["n1"], "unknown" as any)).toThrow(/未知选中模式/);
    try {
      select(["n1"], "unknown" as any);
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });
});

// mock __appScope for groupSelected：模拟 createCanvasGroupFromSelection + setGroups 等
function createGroupMockScope(selectedNodeIds: string[] = [], selectedEdgeIds: string[] = []) {
  const calls: { undo: boolean; groupsSet: any; selectionScope: string | null; selectedNodeIds: string[] | null } = {
    undo: false,
    groupsSet: null,
    selectionScope: null,
    selectedNodeIds: null
  };
  const nodes = selectedNodeIds.map((id) => ({ id, kind: "static-text" }));
  const edges: any[] = [];
  const groups: any[] = [];
  return {
    scope: {
      activeSelectedNodeIds: selectedNodeIds,
      activeSelectedEdgeIds: selectedEdgeIds,
      groups,
      nodes,
      edges,
      createCanvasGroupFromSelection: (_groups: any, nodeIds: string[], edgeIds: string[], createId: () => string) => {
        if (nodeIds.length + edgeIds.length < 2) return { groups: [..._groups], group: null };
        const id = createId();
        const group = { id, name: "组合1", nodeIds, edgeIds };
        return { groups: [..._groups, group], group };
      },
      normalizeModelGroups: (g: any) => g,
      pushUndoSnapshot: () => { calls.undo = true; },
      setGroups: (g: any) => { calls.groupsSet = g; },
      setCanvasSelectionScope: (s: string) => { calls.selectionScope = s; },
      setSelectedNodeIds: (ids: string[]) => { calls.selectedNodeIds = ids; },
      setSelectedEdgeId: () => {},
      setSelectedEdgeIds: () => {},
      expandSelectionByGroups: (_groups: any, nodeIds: string[], edgeIds: string[]) => ({ nodeIds, edgeIds })
    },
    calls
  };
}

describe("programmaticGroupSelected", () => {
  test("选中 >=2 图元 → 组合成功返回 {groupId,name} + 压栈 + setGroups", () => {
    const { scope, calls } = createGroupMockScope(["n1", "n2"]);
    const group = createProgrammaticGroupSelected(scope);
    const result = group();
    expect(result.groupId).toBeTruthy();
    expect(result.name).toBe("组合1");
    expect(calls.undo).toBe(true);
    expect(calls.groupsSet).not.toBeNull();
    expect(calls.selectionScope).toBe("group");
  });

  test("选中 <2 图元抛 control-failed", () => {
    const { scope } = createGroupMockScope(["n1"]);
    const group = createProgrammaticGroupSelected(scope);
    expect(() => group()).toThrow(/至少选中 2 个图元/);
    try {
      group();
    } catch (e: any) {
      expect(e.code).toBe("control-failed");
    }
  });

  test("空选中抛 control-failed", () => {
    const { scope } = createGroupMockScope();
    const group = createProgrammaticGroupSelected(scope);
    expect(() => group()).toThrow(/至少选中 2 个图元/);
    try {
      group();
    } catch (e: any) {
      expect(e.code).toBe("control-failed");
    }
  });

  // 下面两条锁住「组合 id 的随机段可注入、且默认行为不变」。
  // 背景（2026-10 审计）：group-${Date.now()}-${Math.random()...} 这个随机值
  // 既进返回值 groupId（WS control 指令响应），又经 setGroups 进状态 →
  // normalizeProjectForBackend 落盘/导出，runtimeSnapshot.buildTreeNodes 取 g.id
  // 进运行时态树。它不是纯视觉抖动，必须能被确定化。
  test("注入固定随机源 + 冻结时钟 → groupId 逐字可复现，且随机段取自注入源", () => {
    const fixedMs = new Date("2024-01-02T03:04:05.678Z").getTime();
    // 刻意不用 0.5 —— 它是 Math.random 的典型取值，恰是「硬编码随机段」变异最可能挑的值。
    const injected = 0.123456789;
    const expectedSuffix = injected.toString(36).slice(2, 6);
    expect(expectedSuffix).toHaveLength(4);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(fixedMs);
      const run = () => {
        const { scope, calls } = createGroupMockScope(["n1", "n2"]);
        (scope as any).randomSource = () => injected;
        const result = createProgrammaticGroupSelected(scope)();
        return { result, calls };
      };
      const a = run();
      const b = run();
      // 同输入 → 同输出（默认 Math.random 下这两次几乎必然不同）
      expect(a.result.groupId).toBe(`group-${fixedMs}-${expectedSuffix}`);
      expect(b.result.groupId).toBe(a.result.groupId);
      // 断言必须落在随机段真正流向的那份数据上：返回值与进状态的 group id 同值
      expect(a.calls.groupsSet[0].id).toBe(a.result.groupId);
    } finally {
      vi.useRealTimers();
    }
  });

  test("未注入随机源（缺省或非函数）→ 仍走 Math.random，id 形状不变", () => {
    for (const scope of [createGroupMockScope(["n1", "n2"]).scope, { ...createGroupMockScope(["n1", "n2"]).scope, randomSource: "not-a-function" }]) {
      const groupId = createProgrammaticGroupSelected(scope as any)().groupId;
      expect(groupId).toMatch(/^group-\d+-[0-9a-z]{1,4}$/);
      expect(groupId).not.toBe("group-undefined-undefined");
    }
  });
});

// mock __appScope for deleteDevices：模拟 deleteNodesWithConnectedEdges + setters
function createDeleteMockScope(nodeIds: string[] = [], selectedNodeIds: string[] = [], customNodes?: any[]) {
  const calls: { undo: boolean; graphSet: boolean; groupsSet: any; selectedCleared: boolean; nodes: any[] } = {
    undo: false,
    graphSet: false,
    groupsSet: null,
    selectedCleared: false,
    nodes: []
  };
  const nodes = customNodes ?? nodeIds.map((id) => ({ id, kind: "static-text" }));
  const edges: any[] = [];
  return {
    scope: {
      activeSelectedNodeIds: selectedNodeIds,
      nodes,
      edges,
      groups: [],
      deleteNodesWithConnectedEdges: (ns: any[], es: any[], ids: string[]) => ({
        nodes: ns.filter((n) => !ids.includes(n.id)),
        edges: es
      }),
      edgeListForNodeIds: () => [],
      edgeById: new Map(),
      markRouteEdgesDirty: () => {},
      markStoredRouteEdgesDirty: () => {},
      markBusTerminalSyncDirtyForEdges: () => {},
      normalizeModelGroups: (g: any) => g,
      normalizeProjectMeasurements: (m: any) => m,
      removeGraphicsFromGroups: (g: any) => g,
      pushUndoSnapshot: () => { calls.undo = true; },
      setGraphArrays: (n: any[]) => { calls.graphSet = true; calls.nodes = n; },
      setEdges: () => {},
      setGroups: (g: any) => { calls.groupsSet = g; },
      setProjectMeasurements: () => {},
      setCanvasSelectionScope: () => {},
      setSelectedNodeIds: () => { calls.selectedCleared = true; },
      setSelectedEdgeId: () => {},
      setSelectedEdgeIds: () => {}
    },
    calls
  };
}

describe("programmaticDeleteDevices", () => {
  test("指定 ids 删除 → 返回 deletedIds + 压栈 + setGraphArrays", () => {
    const { scope, calls } = createDeleteMockScope(["n1", "n2", "n3"], ["n1", "n2"]);
    const del = createProgrammaticDeleteDevices(scope);
    const result = del(["n1", "n2"]);
    expect(result.deletedIds).toEqual(["n1", "n2"]);
    expect(calls.undo).toBe(true);
    expect(calls.graphSet).toBe(true);
  });

  test("ids 缺省取 activeSelectedNodeIds", () => {
    const { scope } = createDeleteMockScope(["n1", "n2"], ["n1", "n2"]);
    const del = createProgrammaticDeleteDevices(scope);
    const result = del();
    expect(result.deletedIds).toEqual(["n1", "n2"]);
  });

  test("无图元可删抛 control-failed", () => {
    const { scope } = createDeleteMockScope([], []);
    const del = createProgrammaticDeleteDevices(scope);
    expect(() => del()).toThrow(/无可删除图元/);
    try {
      del();
    } catch (e: any) {
      expect(e.code).toBe("control-failed");
    }
  });

  // spec「其它交互边界」:删除容器 → 成员 containerId 全清(成员保留)。控制台端点无人可问,
  // 故无确认框,但收尾必须与界面删除入口同源,否则悬空值随保存持久化。
  test("删除容器 → 成员 containerId 清空(成员保留,无确认框)", () => {
    const nodes = [
      { id: "c1", kind: "ac-vpp-box", name: "虚拟电厂1", params: {} },
      { id: "m1", kind: "ac-load", name: "m1", params: {}, containerId: "c1" },
      { id: "o1", kind: "ac-load", name: "o1", params: {} }
    ];
    const { scope, calls } = createDeleteMockScope([], [], nodes);
    const result = createProgrammaticDeleteDevices(scope)(["c1"]);
    expect(result.deletedIds).toEqual(["c1"]);
    expect(calls.nodes.map((n) => n.id)).toEqual(["m1", "o1"]);
    expect(calls.nodes[0].containerId).toBeUndefined();
  });

  // 删成员后容器必须收缩(半程 enforce:只重算几何、不挤出) —— 与界面删除入口同源
  test("删除成员 → 存留容器几何重算收缩", () => {
    const nodes = [
      { id: "c1", kind: "ac-vpp-box", name: "虚拟电厂1", position: { x: 0, y: 0 }, size: { width: 200, height: 200 }, rotation: 0, scale: 1, params: { _labelVisible: "0" }, terminals: [] },
      { id: "m1", kind: "ac-load", name: "m1", position: { x: 0, y: 0 }, size: { width: 40, height: 30 }, rotation: 0, scale: 1, params: { _labelVisible: "0" }, terminals: [], containerId: "c1" }
    ];
    const { scope, calls } = createDeleteMockScope([], [], nodes);
    createProgrammaticDeleteDevices(scope)(["m1"]);
    expect(calls.nodes.map((n) => n.id)).toEqual(["c1"]);
    expect(calls.nodes[0].size).toEqual({ width: 180, height: 112 });
  });
});

// mock __appScope for updateDeviceProperty
function createUpdateMockScope(nodeIds: string[] = []) {
  const calls: { undo: boolean; updatedNode: any; measurements: any } = { undo: false, updatedNode: null, measurements: null };
  const nodes = nodeIds.map((id) => ({ id, kind: "static-text", name: "orig", params: { a: 1 } }));
  return {
    scope: {
      nodes,
      // 该端点可写 is_gateway/bound_device_id → 补丁会喂量测归一化;桩里透传/捕获即可
      normalizeProjectMeasurements: (measurements: any) => measurements,
      setProjectMeasurements: (updater: any) => { calls.measurements = updater({ version: 1, groups: [] }); },
      updateGraphNodeById: (id: string, updater: (n: any) => any) => {
        calls.updatedNode = updater(nodes.find((n) => n.id === id));
      },
      pushUndoSnapshot: () => { calls.undo = true; }
    },
    calls
  };
}

describe("程序化写口对容器的 scale 折叠", () => {
  test("addDevice attrs 里的 scale 折算进 size:容器几何恒在 size", () => {
    const { scope, calls } = createMockScope();
    const result = createProgrammaticAddDevice(scope)("ac-vpp-box", 100, 200, { scale: 2, scaleX: 2, scaleY: 2 });
    const node = calls.added.find((item: any) => item.id === result.id);
    expect(node.size).toEqual({ width: 360, height: 224 }); // 默认 180×112 × 2
    expect(node.scaleX).toBe(1);
    expect(node.scaleY).toBe(1);
  });

  test("control.update 写 scale 折算进 size:与 UI 同一出口", () => {
    const container = {
      ...createDefaultNode("ac-vpp-box", { x: 100, y: 100 }),
      size: { width: 500, height: 400 }
    };
    const calls: { updatedNode: any } = { updatedNode: null };
    const update = createProgrammaticUpdateDeviceProperty({
      nodes: [container],
      normalizeProjectMeasurements: (measurements: any) => measurements,
      pushUndoSnapshot: vi.fn(),
      setProjectMeasurements: vi.fn(),
      updateGraphNodeById: (_id: string, updater: (node: any) => any) => {
        calls.updatedNode = updater(container);
      }
    });

    update(container.id, "graphic", { scale: 2, scaleX: 2, scaleY: 2 });

    expect(calls.updatedNode.size).toEqual({ width: 1000, height: 800 });
    expect(calls.updatedNode.scale).toBe(1);
    expect(calls.updatedNode.scaleX).toBe(1);
    expect(calls.updatedNode.scaleY).toBe(1);
  });

  test("普通设备不受影响:control.update 写 scale 照原样落到 scale", () => {
    const device = createDefaultNode("ac-load", { x: 100, y: 100 });
    const calls: { updatedNode: any } = { updatedNode: null };
    const update = createProgrammaticUpdateDeviceProperty({
      nodes: [device],
      normalizeProjectMeasurements: (measurements: any) => measurements,
      pushUndoSnapshot: vi.fn(),
      setProjectMeasurements: vi.fn(),
      updateGraphNodeById: (_id: string, updater: (node: any) => any) => {
        calls.updatedNode = updater(device);
      }
    });

    update(device.id, "graphic", { scale: 2, scaleX: 2, scaleY: 2 });

    expect(calls.updatedNode.size).toEqual(device.size);
    expect(calls.updatedNode.scaleX).toBe(2);
  });
});

describe("programmaticUpdateDeviceProperty", () => {
  test("已有线路连接时拒绝通过控制接口修改 model_id", () => {
    const node = createDefaultNode("dc-district-load", { x: 100, y: 100 });
    node.params.model_id = "33";
    const line = createDefaultNode("dc-routable-line", { x: 240, y: 100 });
    line.params._routableLineSourceNodeId = node.id;
    const updateGraphNodeById = vi.fn();
    const update = createProgrammaticUpdateDeviceProperty({
      nodes: [node, line],
      normalizeProjectMeasurements: (measurements: any) => measurements,
      pushUndoSnapshot: vi.fn(),
      setProjectMeasurements: vi.fn(),
      updateGraphNodeById
    });

    expect(() => update(node.id, "model", { params: { model_id: "34" } })).toThrow(/已有线路连接/);
    expect(updateGraphNodeById).not.toHaveBeenCalled();
  });

  test("graphic 类别合并字段 → 返回 patched 键列表 + 压栈", () => {
    const { scope, calls } = createUpdateMockScope(["n1"]);
    const update = createProgrammaticUpdateDeviceProperty(scope);
    const result = update("n1", "graphic", { rotation: 90, name: "新名称" });
    expect(result.id).toBe("n1");
    expect(result.category).toBe("graphic");
    expect(result.patched).toEqual(["rotation", "name"]);
    expect(calls.undo).toBe(true);
    expect(calls.updatedNode.rotation).toBe(90);
    expect(calls.updatedNode.name).toBe("新名称");
  });

  test("model 类别 params 深合", () => {
    const { scope, calls } = createUpdateMockScope(["n1"]);
    const update = createProgrammaticUpdateDeviceProperty(scope);
    update("n1", "model", { params: { b: 2 } });
    expect(calls.updatedNode.params).toEqual({ a: 1, b: 2 });
  });

  test("开关类 params 写 status/closed_status 单边时对称联动", () => {
    const sw = createDefaultNode("ac-switch", { x: 100, y: 100 });
    sw.params.closed_status = "1";
    const line = createDefaultNode("dc-routable-line", { x: 240, y: 100 });
    const calls: { updatedNode: any } = { updatedNode: null };
    const update = createProgrammaticUpdateDeviceProperty({
      nodes: [sw, line],
      normalizeProjectMeasurements: (measurements: any) => measurements,
      pushUndoSnapshot: vi.fn(),
      setProjectMeasurements: vi.fn(),
      updateGraphNodeById: (_id: string, updater: (n: any) => any) => {
        calls.updatedNode = updater(sw);
      }
    });

    // 单边写 status → closed_status 联动
    update(sw.id, "model", { params: { status: "0" } });
    expect(calls.updatedNode.params.status).toBe("0");
    expect(calls.updatedNode.params.closed_status).toBe("0");

    // 单边写 closed_status → status 联动
    update(sw.id, "model", { params: { closed_status: "1" } });
    expect(calls.updatedNode.params.closed_status).toBe("1");
    expect(calls.updatedNode.params.status).toBe("1");
  });

  test("图元不存在抛 not-found", () => {
    const { scope } = createUpdateMockScope(["n1"]);
    const update = createProgrammaticUpdateDeviceProperty(scope);
    expect(() => update("nonexistent", "graphic", { x: 0 })).toThrow(/不存在/);
    try {
      update("nonexistent", "graphic", { x: 0 });
    } catch (e: any) {
      expect(e.code).toBe("not-found");
    }
  });

  test("measurement 类别抛 not-implemented", () => {
    const { scope } = createUpdateMockScope(["n1"]);
    const update = createProgrammaticUpdateDeviceProperty(scope);
    expect(() => update("n1", "measurement", { x: 0 })).toThrow(/暂未实现/);
    try {
      update("n1", "measurement", { x: 0 });
    } catch (e: any) {
      expect(e.code).toBe("not-implemented");
    }
  });

  test("id 缺省抛 bad-request", () => {
    const { scope } = createUpdateMockScope(["n1"]);
    const update = createProgrammaticUpdateDeviceProperty(scope);
    expect(() => update("", "graphic", {})).toThrow(/id 必填/);
    try {
      update("", "graphic", {});
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });

  // /api/v1/control 是文档化第三方写路径:程序化建立/解除绑定后容器量测组必须跟上
  test("写 params.bound_device_id → 容器量测组随归一化建立(第三方绑定路径)", () => {
    const container = createDefaultNode("ac-vpp-box", { x: 0, y: 0 });
    container.params.is_gateway = "1";
    const member = createDefaultNode("ac-load", { x: 0, y: 0 });
    member.containerId = container.id;
    const nodes = [container, member] as any[];
    let captured: any;
    const update = createProgrammaticUpdateDeviceProperty({
      nodes,
      normalizeProjectMeasurements,
      pushUndoSnapshot: vi.fn(),
      setProjectMeasurements: (updater: any) => {
        captured = updater({
          version: 1,
          groups: [{ id: `measurement-${member.id}`, nodeId: member.id, items: [{ id: "p", measurementTypeId: "activePower", sourcePoint: "p", name: "有功" }] }]
        });
      },
      updateGraphNodeById: (id: string, updater: (n: any) => any) => {
        const target = nodes.find((n) => n.id === id);
        if (target) {
          updater(target);
        }
      }
    });

    update(container.id, "model", { params: { bound_device_id: member.id } });

    expect(captured.groups.some((g: any) => g.nodeId === container.id)).toBe(true);
  });

  test("写 params.is_gateway=0 关关口 → 容器旧镜像保留(fb13 口径)", () => {
    const container = createDefaultNode("ac-vpp-box", { x: 0, y: 0 });
    container.params.is_gateway = "1";
    container.params.bound_device_id = "m1";
    const member = createDefaultNode("ac-load", { x: 0, y: 0 });
    member.id = "m1";
    member.containerId = container.id;
    const nodes = [container, member] as any[];
    const item = { id: "p", measurementTypeId: "activePower", sourcePoint: "p", name: "有功" };
    let captured: any;
    const update = createProgrammaticUpdateDeviceProperty({
      nodes,
      normalizeProjectMeasurements,
      pushUndoSnapshot: vi.fn(),
      setProjectMeasurements: (updater: any) => {
        captured = updater({
          version: 1,
          groups: [
            { id: "measurement-m1", nodeId: "m1", items: [item] },
            { id: `measurement-${container.id}`, nodeId: container.id, items: [item] }
          ]
        });
      },
      updateGraphNodeById: (id: string, updater: (n: any) => any) => {
        const target = nodes.find((n) => n.id === id);
        if (target) {
          updater(target);
        }
      }
    });

    update(container.id, "model", { params: { is_gateway: "0" } });

    // fb13 口径:关关口后旧镜像保留(不再随归一化删除)
    expect(captured.groups.some((g: any) => g.nodeId === container.id)).toBe(true);
    expect(captured.groups.some((g: any) => g.nodeId === "m1")).toBe(true);
  });
});

// 容器成员规则不得被控制台 patch 绕过(astra T11-F1):自指 / 后代环 / 跨族 / 悬空 一律 bad-request,
// 且整条 patch **不落图**(原子性:kind 与 containerId 一起判、一起拒)。
function createContainerUpdateScope(nodes: any[]) {
  const applied = new Map<string, any>(nodes.map((node) => [node.id, { ...node }]));
  let updates = 0;
  const scope = {
    nodes,
    normalizeProjectMeasurements: (measurements: any) => measurements,
    pushUndoSnapshot: vi.fn(),
    setProjectMeasurements: vi.fn(),
    updateGraphNodeById: (id: string, updater: (node: any) => any) => {
      updates += 1;
      const base = applied.get(id);
      if (base) applied.set(id, updater(base));
    }
  };
  return { scope, applied, callCount: () => updates };
}

describe("程序化写口的容器成员规则(astra T11-F1)", () => {
  test("自指归属 → bad-request 且不落图", () => {
    const box = createDefaultNode("ac-distribution-box", { x: 100, y: 100 });
    const { scope, applied, callCount } = createContainerUpdateScope([box]);
    const update = createProgrammaticUpdateDeviceProperty(scope);

    expect(() => update(box.id, "graphic", { containerId: box.id })).toThrow(/不能归属于自身/);
    expect(callCount()).toBe(0);
    expect(applied.get(box.id)?.containerId).toBeUndefined();
    try {
      update(box.id, "graphic", { containerId: box.id });
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });

  test("归属自己的后代(环) → bad-request", () => {
    const outer = createDefaultNode("ac-distribution-box", { x: 0, y: 0 });
    const inner = createDefaultNode("ac-switch-box", { x: 20, y: 20 });
    inner.containerId = outer.id;
    const { scope, applied } = createContainerUpdateScope([outer, inner]);
    const update = createProgrammaticUpdateDeviceProperty(scope);

    expect(() => update(outer.id, "graphic", { containerId: inner.id })).toThrow(/后代/);
    expect(applied.get(outer.id)?.containerId).toBeUndefined();
  });

  test("跨族容器嵌套 → bad-request", () => {
    const acBox = createDefaultNode("ac-distribution-box", { x: 0, y: 0 });
    const dcBox = createDefaultNode("dc-vpp-box", { x: 300, y: 0 });
    const { scope, applied } = createContainerUpdateScope([acBox, dcBox]);
    const update = createProgrammaticUpdateDeviceProperty(scope);

    expect(() => update(dcBox.id, "graphic", { containerId: acBox.id })).toThrow(/跨类型容器嵌套/);
    expect(applied.get(dcBox.id)?.containerId).toBeUndefined();
  });

  test("悬空/非容器父 → bad-request", () => {
    const device = createDefaultNode("ac-load", { x: 0, y: 0 });
    const other = createDefaultNode("ac-load", { x: 100, y: 0 });
    const { scope } = createContainerUpdateScope([device, other]);
    const update = createProgrammaticUpdateDeviceProperty(scope);

    expect(() => update(device.id, "graphic", { containerId: "ghost" })).toThrow(/不存在/);
    expect(() => update(device.id, "graphic", { containerId: other.id })).toThrow(/不是容器/);
  });

  test("同族合法归属 → 写入 containerId,父容器几何随之重算", () => {
    const box = createDefaultNode("ac-distribution-box", { x: 0, y: 0 });
    const child = createDefaultNode("ac-switch-box", { x: 800, y: 800 });
    const { scope, applied } = createContainerUpdateScope([box, child]);
    const update = createProgrammaticUpdateDeviceProperty(scope);
    const beforeWidth = box.size.width;

    update(child.id, "graphic", { containerId: box.id });

    expect(applied.get(child.id)?.containerId).toBe(box.id);
    expect(applied.get(box.id)!.size.width).toBeGreaterThan(beforeWidth);
  });

  test("容器改非容器且仍有成员 → bad-request(不静默搬成员)", () => {
    const box = createDefaultNode("ac-distribution-box", { x: 0, y: 0 });
    const member = createDefaultNode("ac-load", { x: 10, y: 10 });
    member.containerId = box.id;
    const { scope, applied } = createContainerUpdateScope([box, member]);
    const update = createProgrammaticUpdateDeviceProperty(scope);

    expect(() => update(box.id, "graphic", { kind: "ac-load" })).toThrow(/成员/);
    expect(applied.get(box.id)?.kind).toBe("ac-distribution-box");
  });

  test("容器改不同族容器且成员将跨族 → bad-request", () => {
    const box = createDefaultNode("ac-distribution-box", { x: 0, y: 0 });
    const inner = createDefaultNode("ac-switch-box", { x: 10, y: 10 });
    inner.containerId = box.id;
    const { scope } = createContainerUpdateScope([box, inner]);
    const update = createProgrammaticUpdateDeviceProperty(scope);

    expect(() => update(box.id, "graphic", { kind: "dc-vpp-box" })).toThrow(/跨类型嵌套/);
  });

  test("kind+containerId 同一 patch:归属非法时整条拒绝,kind 不落图", () => {
    const box = createDefaultNode("ac-distribution-box", { x: 0, y: 0 });
    const dcBox = createDefaultNode("dc-vpp-box", { x: 300, y: 0 });
    const dcInner = createDefaultNode("dc-vpp-box", { x: 320, y: 20 });
    dcInner.containerId = dcBox.id;
    const { scope, applied } = createContainerUpdateScope([box, dcBox, dcInner]);
    const update = createProgrammaticUpdateDeviceProperty(scope);

    // 改成交流族容器会把 dc 成员变成跨族嵌套 → 整条 patch 拒绝,kind 与 containerId 都不落图
    expect(() => update(dcBox.id, "graphic", { kind: "ac-switch-box", containerId: box.id })).toThrow(/跨类型嵌套/);
    expect(applied.get(dcBox.id)?.kind).toBe("dc-vpp-box");
    expect(applied.get(dcBox.id)?.containerId).toBeUndefined();
  });

  test("control.device.add 的 attrs 不得覆盖 kind/containerId(同一拒绝口径)", () => {
    const add = createProgrammaticAddDevice({
      pushUndoSnapshot: vi.fn(),
      setNodes: vi.fn()
    });

    expect(() => add("ac-load", 0, 0, { containerId: "c1" })).toThrow(/不得覆盖 containerId/);
    expect(() => add("ac-load", 0, 0, { kind: "ac-distribution-box" })).toThrow(/不得覆盖 kind/);
  });
});

// mock __appScope for save：捕获 saveCurrentProject / saveSchemeTreeToBackend 调用
function createSaveMockScope() {
  const calls: { currentModel: boolean; schemeTree: boolean } = { currentModel: false, schemeTree: false };
  return {
    scope: {
      saveCurrentProject: () => { calls.currentModel = true; },
      saveSchemeTreeToBackend: () => { calls.schemeTree = true; }
    },
    calls
  };
}

describe("programmaticSave", () => {
  test("scope=currentModel 调 saveCurrentProject → 返回 {saved:true,scope}", () => {
    const { scope, calls } = createSaveMockScope();
    const save = createProgrammaticSave(scope);
    const result = save("currentModel");
    expect(result).toEqual({ saved: true, scope: "currentModel" });
    expect(calls.currentModel).toBe(true);
    expect(calls.schemeTree).toBe(false);
  });

  test("scope=schemeTree 调 saveSchemeTreeToBackend → 返回 {saved:true,scope}", () => {
    const { scope, calls } = createSaveMockScope();
    const save = createProgrammaticSave(scope);
    const result = save("schemeTree");
    expect(result).toEqual({ saved: true, scope: "schemeTree" });
    expect(calls.schemeTree).toBe(true);
    expect(calls.currentModel).toBe(false);
  });

  test("未知 scope 抛 bad-request", () => {
    const { scope } = createSaveMockScope();
    const save = createProgrammaticSave(scope);
    expect(() => save("unknown")).toThrow(/未知保存范围/);
    try {
      save("unknown");
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });
});

// mock __appScope for saveSelectionAsTemplate
function createSaveTemplateMockScope() {
  const calls: { persisted: boolean; templatesSet: any } = { persisted: false, templatesSet: null };
  const nodes = [
    { id: "n1", kind: "busbar", position: { x: 0, y: 0 }, terminals: [{ id: "t1", type: "ac", anchor: { x: 0, y: 0 } }] },
    { id: "n2", kind: "busbar", position: { x: 100, y: 0 }, terminals: [{ id: "t2", type: "ac", anchor: { x: 100, y: 0 } }] }
  ];
  const edges: any[] = [];
  const groups = [{ id: "g1", name: "组合1", nodeIds: ["n1", "n2"], edgeIds: [] }];
  return {
    scope: {
      MAX_CUSTOM_DEVICE_TERMINALS: 16,
      TERMINAL_TYPE_LIBRARY_LABELS: { ac: "交流" },
      activeLayerGroups: groups,
      activeSelectedGroupIds: ["g1"],
      buildCanvasClipboard: () => ({ nodes: nodes.map((n) => ({ ...n })), edges: [] }),
      canAddTemplateFromSelection: true,
      canvasClipboardBounds: () => ({ left: 0, top: 0, right: 100, bottom: 50 }),
      cloneGraphTemplateClipboard: (c: any) => c,
      createGroupDeviceIconSvg: () => "data:image/svg+xml;base64,xxx",
      customDeviceTemplates: [],
      defaultComponentLibraryForCategoryLibrary: () => "default_type",
      edges,
      groupDeviceExternalTerminals: () => [
        { type: "ac", anchor: { x: 0, y: 0 }, association: "ac-source", label: "端子1" },
        { type: "ac", anchor: { x: 100, y: 0 }, association: "ac-load", label: "端子2" }
      ],
      groupExpandedCanvasSelection: { nodeIds: ["n1", "n2"], edgeIds: [] },
      isValidComponentLibraryName: (s: string) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(s),
      nextCustomTemplateKind: (ct: string) => `custom-${ct}-1`,
      normalizeCategoryLibraryName: (s: string) => s || "交流设备",
      normalizeComponentLibraryName: (s: string) => s,
      normalizeContainerTerminalAssociations: (types: string[], assocs: string[]) => assocs,
      persistDeviceLibraryChange: () => { calls.persisted = true; },
      routedEdges: [],
      setCustomDeviceTemplates: (t: any) => { calls.templatesSet = t; },
      visibleEdges: edges,
      visibleNodes: nodes,
      createDefaultCustomDeviceTerminalAnchors: (count: number, anchors: any[]) => anchors || []
    },
    calls
  };
}

describe("programmaticSaveSelectionAsTemplate", () => {
  test("合法参数 → 返回 templateKind + 持久化", () => {
    const { scope, calls } = createSaveTemplateMockScope();
    const save = createProgrammaticSaveSelectionAsTemplate(scope);
    const result = save({ name: "测试模板", componentLibrary: "test_device" });
    expect(result.templateKind).toBe("custom-test_device-1");
    expect(calls.persisted).toBe(true);
    expect(calls.templatesSet).not.toBeNull();
    expect(calls.templatesSet).toHaveLength(1);
    expect(calls.templatesSet[0].label).toBe("测试模板");
  });

  test("缺 name 抛 bad-request", () => {
    const { scope } = createSaveTemplateMockScope();
    const save = createProgrammaticSaveSelectionAsTemplate(scope);
    expect(() => save({ name: "", componentLibrary: "test" })).toThrow(/name 必填/);
    try {
      save({ name: "", componentLibrary: "test" });
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });

  test("缺 componentLibrary 抛 bad-request", () => {
    const { scope } = createSaveTemplateMockScope();
    const save = createProgrammaticSaveSelectionAsTemplate(scope);
    expect(() => save({ name: "模板", componentLibrary: "" })).toThrow(/componentLibrary 必填/);
    try {
      save({ name: "模板", componentLibrary: "" });
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });

  test("非法 componentLibrary 抛 bad-request", () => {
    const { scope } = createSaveTemplateMockScope();
    const save = createProgrammaticSaveSelectionAsTemplate(scope);
    expect(() => save({ name: "模板", componentLibrary: "123invalid" })).toThrow(/合法英文名称/);
    try {
      save({ name: "模板", componentLibrary: "123invalid" });
    } catch (e: any) {
      expect(e.code).toBe("bad-request");
    }
  });

  test("未选中组合抛 control-failed", () => {
    const { scope } = createSaveTemplateMockScope();
    scope.canAddTemplateFromSelection = false;
    const save = createProgrammaticSaveSelectionAsTemplate(scope);
    expect(() => save({ name: "模板", componentLibrary: "test" })).toThrow(/选中一个图元组合/);
    try {
      save({ name: "模板", componentLibrary: "test" });
    } catch (e: any) {
      expect(e.code).toBe("control-failed");
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 覆盖缺口补齐（针对 src/appExtracted/appControlFactories.tsx 的未覆盖分支）
//
// 纪律说明（留给下一个改这块的人，别重走一遍）：
//  · §6.12：本文件 L167/L171 的 `?? []` 用的是「删操作符」变异（形态 1）→ 必然 GREEN。
//    原因是 `new Set(undefined)` 与 `new Set([]) 在全域逐值相等（Set 构造对 undefined
//    与空 iterable 同义），`?? []` 本身是冗余的。所以这两条守卫改用**形态 2（换哨兵值）**：
//    `?? []` → `?? ["__SENTINEL..."]`，右臂被求值后结果立刻不同，断言咬得住。
//    （L200/L201 同理，也是形态 2。）
//  · §6.13：`??` 右臂的输入必须是**键完全不存在**，不是空数组。`createSelectMockScope`
//    永远带 `selectedNodeIds: []`，`[]` 不是 nullish → `??` 短路，右臂从未被求值。
//    故下面自己造了一个**不带该键**的 scope 工厂。
//  · §4：断「未知 modelType」用的是 "储能舱" —— 不是 MODEL_TYPES 里任何一项，
//    也不是任何硬编码变异会挑的典型值。
// ─────────────────────────────────────────────────────────────────────────────

describe("programmaticCreateBlankProject 的 modelType 与方案路径校验", () => {
  // L97：!MODEL_TYPES.includes(modelType) → 抛 bad-request，且**不落盘**。
  // 契约分两层：(1) 拒绝非枚举 modelType；(2) 拒绝发生在落盘之前（无副作用）。
  test("modelType 不在 MODEL_TYPES 内 → 抛 bad-request 且不落盘", async () => {
    const { scope, calls } = createBlankProjectMockScope();
    // 刻意用 "储能舱"：不是 MODEL_TYPES 的任何一项，也不是硬编码变异会猜的值
    const saveSpy = vi.fn(scope.saveBackendProjectRecord);
    (scope as any).saveBackendProjectRecord = saveSpy;
    const createBlankProject = createProgrammaticCreateBlankProject(scope);

    await expect(createBlankProject("新模型", undefined, "储能舱")).rejects.toThrow(/modelType 须为微网、厂站、馈线、台区、其他。/);
    await expect(createBlankProject("新模型", undefined, "储能舱")).rejects.toMatchObject({ code: "bad-request" });
    // 拒绝必须发生在写后端之前：否则一次非法调用就留下孤儿模型
    expect(saveSpy).not.toHaveBeenCalled();
    expect(calls.upserted).toBe(false);
    expect(calls.selected).toBeNull();
    expect(calls.loaded).toBeNull();
  });

  // L121 的 `||` 两个臂各断一次：`!Array.isArray` 与 `schemePath.length === 0`。
  // 只喂 `[]` 只能触达第二个臂（`!Array.isArray([])` 为假）——必须再喂一次非数组。
  test("schemePath 为空数组或非数组 → 抛 bad-request 且不落盘", async () => {
    // 臂一：`!Array.isArray(schemePath)` —— 桩直接返回 undefined
    {
      const { scope, calls } = createBlankProjectMockScope();
      const saveSpy = vi.fn(scope.saveBackendProjectRecord);
      (scope as any).saveBackendProjectRecord = saveSpy;
      (scope as any).schemePathForScheme = () => undefined;
      const createBlankProject = createProgrammaticCreateBlankProject(scope);

      await expect(createBlankProject("模型甲", undefined, "台区")).rejects.toThrow(/无法确定模型所属方案路径。/);
      await expect(createBlankProject("模型甲", undefined, "台区")).rejects.toMatchObject({ code: "bad-request" });
      expect(saveSpy).not.toHaveBeenCalled();
      expect(calls.upserted).toBe(false);
    }
    // 臂二：`schemePath.length === 0` —— 桩返回空数组（是数组但无路径段）
    {
      const { scope, calls } = createBlankProjectMockScope();
      const saveSpy = vi.fn(scope.saveBackendProjectRecord);
      (scope as any).saveBackendProjectRecord = saveSpy;
      (scope as any).schemePathForScheme = () => [];
      const createBlankProject = createProgrammaticCreateBlankProject(scope);

      await expect(createBlankProject("模型乙", undefined, "台区")).rejects.toThrow(/无法确定模型所属方案路径。/);
      expect(saveSpy).not.toHaveBeenCalled();
      expect(calls.upserted).toBe(false);
    }
  });
});

// `??` 右臂专用：刻意**不带** selectedNodeIds 键（§6.13 —— 必须是「键不存在」）
function createSelectScopeWithoutSelectedKey() {
  const calls: { selectedIds: string[] | null } = { selectedIds: null };
  return {
    scope: {
      nodes: ["n1", "n2", "n3"].map((id) => ({ id, kind: "static-text" })),
      setSelectedNodeIds: (ids: string[]) => {
        calls.selectedIds = ids;
      }
    } as any,
    calls
  };
}

describe("programmaticSelectDevices 在无 selectedNodeIds 时的 add / toggle", () => {
  // L167：(selectedNodeIds as string[]) ?? [] 的右臂，add 分支内。
  // 键不存在 → 右臂是唯一来源 → prev 从空集合起，add 后就是 validIds 本身。
  test("add 模式且 selectedNodeIds 键不存在 → 从空集合起并入，返回 validIds 本身", () => {
    const { scope, calls } = createSelectScopeWithoutSelectedKey();
    const select = createProgrammaticSelectDevices(scope);
    const result = select(["n1", "n2"], "add");
    expect(result.validIds).toEqual(["n1", "n2"]);
    // 断言必须落在 prev 真正流向的那份数据上（返回值 + 进 setter 的那份）
    expect(result.selectedIds).toEqual(["n1", "n2"]);
    expect(calls.selectedIds).toEqual(["n1", "n2"]);
  });

  // L171：同一表达式在 toggle 分支内的那一份。
  test("toggle 模式且 selectedNodeIds 键不存在 → 空集合全为 add，返回 validIds 本身", () => {
    const { scope, calls } = createSelectScopeWithoutSelectedKey();
    const select = createProgrammaticSelectDevices(scope);
    const result = select(["n2", "n3"], "toggle");
    expect(result.validIds).toEqual(["n2", "n3"]);
    expect(result.selectedIds).toEqual(["n2", "n3"]);
    expect(calls.selectedIds).toEqual(["n2", "n3"]);
  });
});

describe("programmaticGroupSelected 组合失败出口", () => {
  // L222：!result.group → 抛 control-failed。
  // 与「选中 <2」那条早退（源码 L202 的数量守卫）是**两条不同的失败路径**，
  // 所以夹具必须让数量守卫通过（选中 2 项）、再由注入的工厂返回 group: null ——
  // 否则这条分支永远被前一条守卫遮住。
  test("注入的 createCanvasGroupFromSelection 返回 group:null → 抛 control-failed 且不写任何状态", () => {
    const { scope, calls } = createGroupMockScope(["n1", "n2"]);
    (scope as any).createCanvasGroupFromSelection = () => ({ groups: [], group: null });
    const group = createProgrammaticGroupSelected(scope);

    expect(() => group()).toThrow(/无法组合所选图元/);
    try {
      group();
    } catch (e: any) {
      expect(e.code).toBe("control-failed");
    }
    // 失败路径不得留下半成品：不得压 undo 栈、不得写 groups/选中
    expect(calls.undo).toBe(false);
    expect(calls.groupsSet).toBeNull();
    expect(calls.selectedNodeIds).toBeNull();
    expect(calls.selectionScope).toBeNull();
  });
});

// 捕获注入工厂收到的 nodeIds / edgeIds，用来观察 L200 / L201 那两个 `?? []`
// 究竟喂进去了什么（断言必须落在 prev/currentNodes 真正流向的对象上）。
function createGroupSelectionArgProbe(
  nodes: string[] | undefined,
  edges: string[] | undefined
) {
  const probe = createGroupMockScope(nodes ?? [], edges ?? []);
  // §6.13：键**完全不存在**（不是空数组）—— 空数组不是 nullish，`??` 会短路取左值，
  // 右臂从未被求值，那样断言就是恒绿的。
  if (nodes === undefined) delete (probe.scope as any).activeSelectedNodeIds;
  if (edges === undefined) delete (probe.scope as any).activeSelectedEdgeIds;
  const seen: { nodeIds: string[]; edgeIds: string[] }[] = [];
  (probe.scope as any).createCanvasGroupFromSelection = (
    _groups: any,
    nodeIds: string[],
    edgeIds: string[],
    _createId: () => string
  ) => {
    seen.push({ nodeIds, edgeIds });
    return { groups: [], group: { id: "g-probe", name: "组合1" } };
  };
  return { scope: probe.scope, seen };
}

describe("programmaticGroupSelected 在无 activeSelected* 时的取值兜底", () => {
  // L200：(activeSelectedNodeIds as string[]) ?? [] 的右臂。
  // 键不存在 + 边上已选 2 项 → 数量守卫放行，currentNodes 必须是空数组而非 undefined。
  test("activeSelectedNodeIds 键不存在且靠边选满 2 项 → 传进工厂的 nodeIds 是空数组", () => {
    const { scope, seen } = createGroupSelectionArgProbe(undefined, ["e1", "e2"]);
    const result = createProgrammaticGroupSelected(scope)();
    expect(result.groupId).toBe("g-probe");
    expect(seen).toHaveLength(1);
    expect(seen[0].nodeIds).toEqual([]);
    expect(seen[0].edgeIds).toEqual(["e1", "e2"]);
  });

  // L201：(activeSelectedEdgeIds as string[]) ?? [] 的右臂。
  test("activeSelectedEdgeIds 键不存在且靠点选满 2 项 → 传进工厂的 edgeIds 是空数组", () => {
    const { scope, seen } = createGroupSelectionArgProbe(["n1", "n2"], undefined);
    const result = createProgrammaticGroupSelected(scope)();
    expect(result.groupId).toBe("g-probe");
    expect(seen).toHaveLength(1);
    expect(seen[0].nodeIds).toEqual(["n1", "n2"]);
    expect(seen[0].edgeIds).toEqual([]);
  });
});

describe("新增画布程序化控制工厂（连线/删线/解组/撤销重做/整理）", () => {
  test("createProgrammaticConnectDevices 单端子与母线省略端子ID时自动匹配并提交连线", () => {
    const n1 = createDefaultNode("ac-load", { x: 100, y: 100 });
    const n2 = createDefaultNode("ac-bus", { x: 260, y: 100 });
    const commitNewConnectionEdge = vi.fn(() => true);
    const connect = createProgrammaticConnectDevices({
      nodes: [n1, n2],
      isBusNode: (node: { kind?: string }) => node.kind === "ac-bus",
      canConnectTerminals: () => true,
      commitNewConnectionEdge,
      randomSource: () => 0.123456
    });
    const res = connect({ sourceId: n1.id, targetId: n2.id });
    expect(res.sourceId).toBe(n1.id);
    expect(res.targetId).toBe(n2.id);
    expect(res.targetTerminalId).toBeTruthy();
    expect(res.edgeId).toMatch(/^edge-/);
    expect(commitNewConnectionEdge).toHaveBeenCalledTimes(1);
  });

  test("createProgrammaticDisconnectEdges 删除指定连接线并清理选中与组", () => {
    const setGraphArrays = vi.fn();
    const pushUndoSnapshot = vi.fn();
    const disconnect = createProgrammaticDisconnectEdges({
      nodes: [],
      edges: [{ id: "e1", sourceId: "n1", targetId: "n2" }, { id: "e2", sourceId: "n2", targetId: "n3" }],
      groups: [],
      activeSelectedEdgeIds: [],
      pushUndoSnapshot,
      setGraphArrays,
      markRouteEdgesDirty: vi.fn(),
      markStoredRouteEdgesDirty: vi.fn(),
      markBusTerminalSyncDirtyForEdges: vi.fn(),
      setSelectedEdgeId: vi.fn(),
      setSelectedEdgeIds: vi.fn()
    });
    const res = disconnect(["e1"]);
    expect(res.deletedEdgeIds).toEqual(["e1"]);
    expect(pushUndoSnapshot).toHaveBeenCalledTimes(1);
    expect(setGraphArrays).toHaveBeenCalledWith([], [{ id: "e2", sourceId: "n2", targetId: "n3" }]);
  });

  test("createProgrammaticUngroupSelected 解散当前选中组合", () => {
    const setGroups = vi.fn();
    const ungroup = createProgrammaticUngroupSelected({
      activeSelectedNodeIds: ["n1"],
      activeSelectedEdgeIds: [],
      groups: [{ id: "g1", name: "组合1", nodeIds: ["n1", "n2"], edgeIds: [] }],
      nodes: [],
      edges: [],
      dissolveSelectedCanvasGroups: () => ({ groups: [], removedGroupIds: ["g1"] }),
      normalizeModelGroups: (g: unknown[]) => g,
      pushUndoSnapshot: vi.fn(),
      setGroups
    });
    const res = ungroup();
    expect(res.removedGroupIds).toEqual(["g1"]);
    expect(setGroups).toHaveBeenCalledWith([]);
  });

  test("createProgrammaticUndo 与 createProgrammaticRedo 正确返回栈状态与执行标志", () => {
    const undoStackRef = { current: [{ label: "a" }] };
    const redoStackRef = { current: [] as Array<{ label: string }> };
    const undo = createProgrammaticUndo({
      undoStackRef,
      redoStackRef,
      undoLastOperation: () => {
        const item = undoStackRef.current.pop();
        if (item) redoStackRef.current.push(item);
      }
    });
    const redo = createProgrammaticRedo({
      undoStackRef,
      redoStackRef,
      redoLastOperation: () => {
        const item = redoStackRef.current.pop();
        if (item) undoStackRef.current.push(item);
      }
    });
    expect(undo()).toEqual({ performed: true, remainingUndoCount: 0, remainingRedoCount: 1 });
    expect(undo().performed).toBe(false);
    expect(redo()).toEqual({ performed: true, remainingUndoCount: 1, remainingRedoCount: 0 });
  });

  test("createProgrammaticArrangeCanvas 分别路由 autoAlign / autoSpread / redrawRoutes", async () => {
    const autoAlignCanvasGraphics = vi.fn();
    const autoSpreadCanvasGraphics = vi.fn();
    const redrawConnectionRoutes = vi.fn();
    const arrange = createProgrammaticArrangeCanvas({
      autoAlignCanvasGraphics,
      autoSpreadCanvasGraphics,
      redrawConnectionRoutes
    });
    expect(await arrange({ action: "autoAlign" })).toEqual({ action: "autoAlign", performed: true });
    expect(await arrange({ action: "autoSpread" })).toEqual({ action: "autoSpread", performed: true });
    expect(await arrange({ action: "redrawRoutes", scope: "viewport" })).toEqual({ action: "redrawRoutes", scope: "viewport", performed: true });
    expect(autoAlignCanvasGraphics).toHaveBeenCalledTimes(1);
    expect(autoSpreadCanvasGraphics).toHaveBeenCalledTimes(1);
    expect(redrawConnectionRoutes).toHaveBeenCalledWith("viewport");
  });
});
