// 多层嵌套容器的**存储边界**归一：保存方案进入应用前（normalizeSavedProjectIndexes）必须
// ① 保留合法的多层 containerId 链；② 滤掉悬空 containerId、父非容器的脏值、自指与环。
// 这条规则与后端 normalizeProjectForStorage 是**同一口径**（两侧各一份实现）：
// 同一个畸形文件在后端能存、在前端就炸，就是这里没对齐。后端侧守卫见
// server/test/containerNestingStorage.test.mjs。
import { describe, expect, test } from "vitest";
import { normalizeSavedProjectIndexes } from "./appExtracted/appCoreCanvasUtilities";

const node = (id: string, kind: string, containerId?: unknown) => ({
  id,
  kind,
  name: id,
  position: { x: 0, y: 0 },
  size: { width: 40, height: 30 },
  rotation: 0,
  scale: 1,
  params: {},
  terminals: [],
  ...(containerId === undefined ? {} : { containerId })
});

const normalize = (nodes: unknown[], edges: unknown[] = []) =>
  normalizeSavedProjectIndexes({
    name: "模型一",
    updatedAt: "2024-01-01T00:00:00.000Z",
    project: { version: 1, name: "模型一", idx: 1, nodes, edges },
  } as never).project!.nodes as Array<{ id: string; containerId?: unknown }>;

describe("normalizeSavedProjectIndexes：容器嵌套链", () => {
  test("三层嵌套原样保留（容器可作成员，深度无上限）", () => {
    const out = normalize([
      node("outer", "ac-vpp-box"),
      node("mid", "ac-switch-box", "outer"),
      node("inner", "ac-endpoint-container", "mid"),
      node("d", "ac-load", "inner"),
    ]);
    expect(out.map((n) => [n.id, n.containerId])).toEqual([
      ["outer", undefined],
      ["mid", "outer"],
      ["inner", "mid"],
      ["d", "inner"],
    ]);
  });

  test("悬空 / 指向普通设备 / 自指 / 非字符串 一律清掉归属", () => {
    const out = normalize([
      node("dev", "ac-load"),
      node("ghost", "ac-load", "not-there"),
      node("child-of-device", "ac-load", "dev"),
      node("self", "ac-vpp-box", "self"),
      node("bad-type", "ac-load", 42),
      node("box", "ac-vpp-box"),
      node("ok", "ac-load", "box"),
    ]);
    const byId = new Map(out.map((n) => [n.id, n]));
    expect(byId.get("ghost")!.containerId).toBeUndefined();
    expect(byId.get("child-of-device")!.containerId).toBeUndefined();
    expect(byId.get("self")!.containerId).toBeUndefined();
    expect(byId.get("bad-type")!.containerId).toBeUndefined();
    expect(byId.get("ok")!.containerId).toBe("box");
  });

  test("环按 nodes 顺序断掉一环（后者保留：父成根），归一幂等", () => {
    const out = normalize([node("a", "ac-vpp-box", "b"), node("b", "ac-switch-box", "a")]);
    expect(out[0].containerId).toBeUndefined();
    expect(out[1].containerId).toBe("a");
    const again = normalize(out);
    expect(again.map((n) => n.containerId)).toEqual([undefined, "a"]);
  });
});

describe("跨族容器嵌套：按悬空父清掉（族判定见 model.containerKindFamily）", () => {
  test("交流容器装直流容器 / 反向 → 归属清掉；同族与设备照旧", () => {
    const out = normalize([
      node("acBox", "ac-vpp-box"),
      node("dcBox", "dc-vpp-box", "acBox"), // 跨族 → 清
      node("acChild", "ac-endpoint-container", "acBox"), // 同族（端点容器归交流族）→ 保留
      node("dcInner", "dc-vpp-box", "acChild"), // 跨族（父是交流族）→ 清
      node("dev", "dc-load", "acBox"), // 设备不受族限制 → 保留
    ]);
    const byId = new Map(out.map((n) => [n.id, n]));
    expect(byId.get("dcBox")!.containerId).toBeUndefined();
    expect(byId.get("acChild")!.containerId).toBe("acBox");
    expect(byId.get("dcInner")!.containerId).toBeUndefined();
    expect(byId.get("dev")!.containerId).toBe("acBox");
  });
});

// 前后端口径 parity：同一个畸形项目过两侧归一化，得到的 (id → containerId) 映射必须一致。
// 两侧各一份实现（src/appExtracted/appCoreCanvasUtilities.tsx 与 server/projectStorageNormalization.mjs），
// 不一致的症状是「后端存得下、前端打开就炸」，且无法从任何一侧单测发现 —— 故这里直接对拍。
describe("前后端归一化 parity（嵌套 / 跨族 / 悬空 / 环）", () => {
  const fixtures: unknown[][] = [
    [
      node("outer", "ac-vpp-box"),
      node("mid", "ac-switch-box", "outer"),
      node("inner", "ac-endpoint-container", "mid"),
      node("d", "ac-load", "inner"),
    ],
    [node("dc", "dc-vpp-box", "ac"), node("ac", "ac-vpp-box")],
    [node("a", "ac-vpp-box", "b"), node("b", "ac-switch-box", "a")],
    [node("self", "ac-vpp-box", "self"), node("ghost", "ac-load", "nope")],
  ];

  test("两侧得到相同的归属映射", async () => {
    // @ts-expect-error -- 后端纯 JS 模块，无类型声明（只在测试里对拍用）
    const { normalizeProjectForStorage } = await import("../server/projectStorageNormalization.mjs");
    const front = (nodes: unknown[]) =>
      Object.fromEntries(normalize(nodes).map((n) => [n.id, n.containerId ?? null]));
    const back = (nodes: unknown[]) =>
      Object.fromEntries(
        normalizeProjectForStorage({
          version: 1, name: "模型一", idx: 1, nodes, edges: [],
        }).nodes.map((n: { id: string; containerId?: unknown }) => [n.id, n.containerId ?? null])
      );
    for (const nodes of fixtures) {
      expect(back(nodes)).toEqual(front(nodes));
    }
  });
});
