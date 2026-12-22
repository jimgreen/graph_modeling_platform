// 容器树工具（多层嵌套）的直接单测。这些函数是「谁是容器的后代 / 归属链是否合法」的唯一出处：
// 拖动整组、后序 refit、删除的两种口径、保存归一化都经它们；判错是**静默**的（少删一层、
// 父容器包不住子容器、环进存储），流程不报错，所以逐条钉住。
import { describe, expect, test } from "vitest";
import {
  containerAncestors,
  containerChildNodes,
  containerContains,
  containerDescendantIds,
  containerRootId,
  sanitizeContainerLinks,
} from "./model";
import type { ModelNode } from "./model";

const node = (id: string, kind: string, containerId?: string): ModelNode =>
  ({ id, kind: kind as ModelNode["kind"], ...(containerId === undefined ? {} : { containerId }) }) as ModelNode;

describe("containerAncestors / containerChildNodes / containerDescendantIds", () => {
  // 三层嵌套:outer ⊃ mid ⊃ inner,各层各带一个设备
  const nodes = [
    node("outer", "ac-vpp-box"),
    node("mid", "ac-switch-box", "outer"),
    node("inner", "ac-endpoint-container", "mid"),
    node("d-outer", "ac-load", "outer"),
    node("d-mid", "ac-load", "mid"),
    node("d-inner", "ac-load", "inner"),
    node("loose", "ac-load"),
  ];

  test("containerAncestors 从直接父到根，且遇非容器/缺失即停", () => {
    expect(containerAncestors(nodes, "inner")).toEqual(["mid", "outer"]);
    expect(containerAncestors(nodes, "outer")).toEqual([]);
    expect(containerAncestors(nodes, "d-inner")).toEqual(["inner", "mid", "outer"]);
    // 父是普通设备（脏数据）→ 归属链到此为止（不把设备算成祖先，也不继续往上串）
    expect(containerAncestors([node("a", "ac-load"), node("x", "ac-load", "a")], "x")).toEqual([]);
    expect(containerAncestors(nodes, "missing")).toEqual([]);
  });

  test("containerAncestors 遇环不死循环：自指 / 两节点环都返回有限结果", () => {
    // 自指：链在起点即闭合（自身不入祖先），返回空而不是转圈卡死
    expect(containerAncestors([node("self", "ac-vpp-box", "self")], "self")).toEqual([]);
    // 两节点环 a→b→a：a 的祖先 = [b]（走到已见的 a 即停，自身不入链），b 的祖先 = [a]
    const cyclic = [node("a", "ac-vpp-box", "b"), node("b", "ac-switch-box", "a")];
    expect(containerAncestors(cyclic, "a")).toEqual(["b"]);
    expect(containerAncestors(cyclic, "b")).toEqual(["a"]);
  });

  test("containerChildNodes 只给直接子节点（容器与设备都在内），排除自指", () => {
    expect(containerChildNodes(nodes, "outer").map((n) => n.id)).toEqual(["mid", "d-outer"]);
    expect(containerChildNodes(nodes, "inner").map((n) => n.id)).toEqual(["d-inner"]);
    // 自指脏数据不算自己的子节点
    const self = node("s", "ac-vpp-box", "s");
    expect(containerChildNodes([self], "s")).toEqual([]);
  });

  test("containerDescendantIds 递归全部后代（DFS 前序、不含自身、环路不爆栈）", () => {
    expect(containerDescendantIds(nodes, "outer")).toEqual(["mid", "inner", "d-inner", "d-mid", "d-outer"]);
    expect(containerDescendantIds(nodes, "inner")).toEqual(["d-inner"]);
    expect(containerDescendantIds(nodes, "loose")).toEqual([]);
    // 环 a→b→a:访问过的 id 不再展开
    const cyclic = [node("a", "ac-vpp-box", "b"), node("b", "ac-switch-box", "a")];
    expect(containerDescendantIds(cyclic, "a")).toEqual(["b"]);
  });

  test("containerRootId 返回最上层容器 id；无父时返回自身", () => {
    expect(containerRootId(nodes, "inner")).toBe("outer");
    expect(containerRootId(nodes, "outer")).toBe("outer");
    expect(containerRootId(nodes, "missing")).toBe("missing");
  });

  test("containerContains 是祖先判定，自身不算自己的祖先", () => {
    expect(containerContains(nodes, "outer", "inner")).toBe(true);
    expect(containerContains(nodes, "outer", "d-inner")).toBe(true);
    expect(containerContains(nodes, "inner", "d-outer")).toBe(false);
    expect(containerContains(nodes, "outer", "outer")).toBe(false);
  });
});

describe("sanitizeContainerLinks（存储边界归一，与后端 normalizeProjectForStorage 同口径）", () => {
  test("合法嵌套原样返回同一引用（每次读模型都跑，不做无谓重建）", () => {
    const nodes = [node("outer", "ac-vpp-box"), node("mid", "ac-switch-box", "outer"), node("d", "ac-load", "mid")];
    expect(sanitizeContainerLinks(nodes)).toBe(nodes);
    // 无 containerId 的图同样恒等
    const plain = [node("a", "ac-load")];
    expect(sanitizeContainerLinks(plain)).toBe(plain);
  });

  test("悬空 / 父非容器 / 自指 / 非字符串 一律清 containerId，其余字段保留", () => {
    const nodes = [
      node("ghost", "ac-load", "not-there"),
      node("dev", "ac-load"),
      node("child-of-device", "ac-load", "dev"),
      node("self", "ac-vpp-box", "self"),
      { ...node("bad-type", "ac-load"), containerId: 42 } as unknown as ModelNode,
      node("good", "ac-load"),
      node("box", "ac-vpp-box"),
      { ...node("good-child", "ac-load"), containerId: "box" } as ModelNode,
    ];
    const out = sanitizeContainerLinks(nodes);
    expect(out.find((n) => n.id === "ghost")!.containerId).toBeUndefined();
    expect(out.find((n) => n.id === "child-of-device")!.containerId).toBeUndefined();
    expect(out.find((n) => n.id === "self")!.containerId).toBeUndefined();
    expect(out.find((n) => n.id === "bad-type")!.containerId).toBeUndefined();
    expect(out.find((n) => n.id === "good-child")!.containerId).toBe("box");
    // 非 containerId 字段原样保留
    expect(out.find((n) => n.id === "ghost")!.kind).toBe("ac-load");
  });

  test("环 a→b→a：按 nodes 顺序断掉一环（后者保留、父成根），结果稳定", () => {
    const nodes = [node("a", "ac-vpp-box", "b"), node("b", "ac-switch-box", "a")];
    const out = sanitizeContainerLinks(nodes);
    expect(out[0].containerId).toBeUndefined();
    expect(out[1].containerId).toBe("a");
    // 幂等：再归一一次不再变化
    expect(sanitizeContainerLinks(out).map((n) => n.containerId)).toEqual([undefined, "a"]);
  });

  test("三节点环 a→b→c→a 也只剩两层链", () => {
    const out = sanitizeContainerLinks([
      node("a", "ac-vpp-box", "c"),
      node("b", "ac-switch-box", "a"),
      node("c", "ac-distribution-box", "b"),
    ]);
    expect(out[0].containerId).toBeUndefined();
    expect(out[1].containerId).toBe("a");
    expect(out[2].containerId).toBe("b");
  });
});
