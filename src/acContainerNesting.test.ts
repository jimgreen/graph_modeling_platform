// 容器多层嵌套的数据层单测：拖动整组递归、后序 refit、归属入口/防环、删除的两种口径。
// 这些都是「改归属之后容器该长成什么样、删容器时该连带删什么」的唯一出处，
// 判错是静默的（父容器包不住子容器、子容器被落在外层、环进存储），所以逐条钉住。
import { describe, expect, test } from "vitest";
import { CONTAINER_MIN_SIZE, CONTAINER_PADDING } from "./acContainer";
import {
  applyDragContainerMembership,
  applyAddToContainer,
  containerDecisionNodeUpdates,
  containerDeletionPlan,
  containerMoveSet,
  containerSelectOptions,
  containerTopologyCheckUpdates,
  containerMembershipCommit,
  enforceContainerMembership,
  isContainerNode,
  isContainerTopologyCheckEnabled,
  judgeContainerMembership,
} from "./acContainer";
import { CONTAINER_CLEARANCE } from "./acContainer";

// 与 acContainer.test.ts 同一套最小节点：位置=中心，隐标签让视觉盒 == 本体矩形
const node = (id: string, kind: string, x: number, y: number, w = 40, h = 30) => ({
  id,
  kind,
  name: id,
  position: { x, y },
  size: { width: w, height: h },
  rotation: 0,
  scale: 1,
  params: { _labelVisible: "0" },
  terminals: [],
} as any);

const rectOf = (n: any) => ({
  x1: n.position.x - n.size.width / 2,
  y1: n.position.y - n.size.height / 2,
  x2: n.position.x + n.size.width / 2,
  y2: n.position.y + n.size.height / 2,
});
const containsRect = (outer: ReturnType<typeof rectOf>, inner: ReturnType<typeof rectOf>) =>
  outer.x1 <= inner.x1 && outer.y1 <= inner.y1 && outer.x2 >= inner.x2 && outer.y2 >= inner.y2;

describe("containerMoveSet：拖动容器带走整棵子树", () => {
  const nodes = [
    node("outer", "ac-vpp-box", 0, 0, 400, 300),
    node("mid", "ac-switch-box", 0, 0, 200, 150),
    node("inner", "ac-endpoint-container", 0, 0, 100, 80),
    node("d1", "ac-load", 10, 10),
    node("d3", "ac-load", 20, 20),
    node("loose", "ac-load", 900, 900),
  ].map((n) => (
    n.id === "mid" ? { ...n, containerId: "outer" }
      : n.id === "inner" ? { ...n, containerId: "mid" }
        : n.id === "d1" ? { ...n, containerId: "outer" }
          : n.id === "d3" ? { ...n, containerId: "inner" }
            : n
  ));

  test("拖外层 → 自身 + 全部后代（容器与设备），按 nodes 顺序；不相干的节点不动", () => {
    expect(containerMoveSet(nodes, ["outer"])).toEqual(["outer", "mid", "inner", "d1", "d3"]);
  });

  test("拖中间层 → 不含祖先", () => {
    expect(containerMoveSet(nodes, ["mid"])).toEqual(["mid", "inner", "d3"]);
  });

  test("不带容器时原样返回同一引用（调用方无需判空）", () => {
    const ids = ["d1", "loose"];
    expect(containerMoveSet(nodes, ids)).toBe(ids);
  });
});

describe("enforceContainerMembership：后序 refit（子容器先长，父容器再包住它）", () => {
  test("成员把子容器撑大后，父容器必须包住子容器的**最终**矩形", () => {
    const nodes = [
      node("c1", "ac-vpp-box", 0, 0, 400, 300),
      node("c2", "ac-switch-box", 0, 0, 200, 150),
      node("d", "ac-load", 60, 0),
    ].map((n) => (
      n.id === "c2" ? { ...n, containerId: "c1" }
        : n.id === "d" ? { ...n, containerId: "c2" }
          : n
    ));
    const decision = enforceContainerMembership(nodes);
    const fitted = new Map(decision.containerUpdates.map((n) => [n.id, n]));
    const c2 = fitted.get("c2")!;
    const c1 = fitted.get("c1")!;
    // 子容器被扩到包住成员
    expect(containsRect(rectOf(c2), rectOf(nodes[2]))).toBe(true);
    // 父容器包住**扩后的**子容器，且留出 padding
    const c2Rect = rectOf(c2);
    const c1Rect = rectOf(c1);
    expect(containsRect(c1Rect, c2Rect)).toBe(true);
    expect(c1Rect.x1).toBeLessThanOrEqual(c2Rect.x1 - CONTAINER_PADDING);
  });

  test("成员走光的子容器收缩到最小尺寸，父容器仍包住它（不是包住旧尺寸）", () => {
    const nodes = [
      node("c1", "ac-vpp-box", 0, 0, 600, 400),
      node("c2", "ac-switch-box", 100, 0, 300, 200,),
    ].map((n) => (n.id === "c2" ? { ...n, containerId: "c1" } : n));
    const fitted = new Map(enforceContainerMembership(nodes).containerUpdates.map((n) => [n.id, n]));
    const c2 = fitted.get("c2")!;
    expect({ width: c2.size.width, height: c2.size.height }).toEqual({ ...CONTAINER_MIN_SIZE });
    expect(containsRect(rectOf(fitted.get("c1")!), rectOf(c2))).toBe(true);
  });
});

describe("归属入口：容器可作成员，但不能装进自己的子树（防环）", () => {
  const nodes = [
    node("c1", "ac-vpp-box", 0, 0, 400, 300),
    node("c2", "ac-switch-box", 0, 0, 200, 150),
    node("c3", "ac-endpoint-container", 0, 0, 100, 80),
    node("d", "ac-load", 0, 0),
  ].map((n) => (
    n.id === "c2" ? { ...n, containerId: "c1" }
      : n.id === "c3" ? { ...n, containerId: "c2" }
        : n.id === "d" ? { ...n, containerId: "c3" }
          : n
  ));

  test("containerSelectOptions 剔除自身与全部后代（含深层），保留祖先与兄弟", () => {
    const values = containerSelectOptions(nodes, "c2").map((o) => o.value);
    expect(values).toContain("c1");
    expect(values).not.toContain("c2");
    expect(values).not.toContain("c3");
    // 不传 forNodeId 时保持旧行为（全部容器）
    expect(containerSelectOptions(nodes).map((o) => o.value)).toEqual(["", "c1", "c2", "c3"]);
  });

  test("containerMembershipCommit：容器装进自己的后代 → 拒绝", () => {
    expect(containerMembershipCommit(nodes, "c2", "c3")).toEqual({ changed: false, updates: [] });
    expect(containerMembershipCommit(nodes, "c2", "c2")).toEqual({ changed: false, updates: [] });
  });

  test("containerMembershipCommit：容器装进祖先（或多层里的更外层）→ 接受", () => {
    const { changed, updates } = containerMembershipCommit(nodes, "c3", "c1");
    expect(changed).toBe(true);
    expect(updates.find((n: any) => n.id === "c3")!.containerId).toBe("c1");
  });

  test("applyAddToContainer：把祖先放进后代 → 该成员被忽略（成环）", () => {
    const next = applyAddToContainer(nodes, nodes[2] as any, ["c2"]);
    expect(next.find((n) => n.id === "c2")!.containerId).toBe("c1");
  });

  test("judgeContainerMembership：Alt 拖子容器进父容器 → 改归属；反方向 → 不变", () => {
    const moved = { ...nodes[2], position: { x: 0, y: 0 } }; // c3 中心落在 c2 矩形内
    const inward = judgeContainerMembership({
      nodes: nodes.map((n) => (n.id === "c3" ? moved : n)),
      movedIds: ["c3"],
      altKey: true,
    });
    // c3 已是 c2 成员 → Alt 即移出（与设备同规则）
    expect(inward.exitContainerId).toBe("c2");

    // c2 自身还是 c1 的成员：Alt 落在 c3（它的后代）上 → 目标是后代、被剔除，
    // 只剩「移出 c1」这一条，绝不会被改成 c3 的成员（否则成环）
    const outward = judgeContainerMembership({ nodes, movedIds: ["c2"], altKey: true });
    expect(outward.membershipChanges).toEqual([{ nodeId: "c2", containerId: undefined }]);

    // 未归属的容器往自己的后代里 Alt 拖 → 唯一命中的容器是后代、被剔除，无目标，不变
    // （把祖先 c1 挪开，确保命中的只有后代 c3）
    const free = nodes.map((n) => (n.id === "c2" ? { ...n, containerId: undefined }
      : n.id === "c1" ? { ...n, position: { x: 5000, y: 5000 } }
        : n));
    expect(judgeContainerMembership({ nodes: free, movedIds: ["c2"], altKey: true }).membershipChanges).toEqual([]);
  });

  test("judgeContainerMembership：容器落进别的容器不自动入组（非 Alt），也不被排斥", () => {
    const decision = judgeContainerMembership({ nodes, movedIds: ["c2"], altKey: false });
    expect(decision.membershipChanges).toEqual([]);
    expect(decision.repelPatches).toEqual([]);
  });
});

describe("containerDeletionPlan：级联删除 / 提升到外层", () => {
  const nodes = [
    node("c1", "ac-vpp-box", 0, 0, 600, 400),
    node("c2", "ac-switch-box", 0, 0, 300, 200),
    node("c3", "ac-endpoint-container", 0, 0, 120, 90),
    node("d1", "ac-load", 10, 10),
    node("d2", "ac-load", 20, 20),
    node("d3", "ac-load", 30, 30),
  ].map((n) => (
    n.id === "c2" ? { ...n, containerId: "c1" }
      : n.id === "c3" ? { ...n, containerId: "c2" }
        : n.id === "d1" ? { ...n, containerId: "c1" }
          : n.id === "d2" ? { ...n, containerId: "c2" }
            : n.id === "d3" ? { ...n, containerId: "c3" }
              : n
  ));

  test("cascade：删根 + 全部后代（含子容器与深层设备）", () => {
    const plan = containerDeletionPlan(nodes, ["c2"], "cascade");
    expect(plan.deletedIds).toEqual(["c2", "c3", "d2", "d3"]);
    expect(plan.nodeUpdates).toEqual([]); // 全删，没有幸存成员要改归属
  });

  test("promote：只删根，直接子节点改指祖父容器（深层链不变）", () => {
    const plan = containerDeletionPlan(nodes, ["c2"], "promote");
    expect(plan.deletedIds).toEqual(["c2"]);
    const updates = new Map(plan.nodeUpdates.map((n) => [n.id, n]));
    expect(updates.get("c3")!.containerId).toBe("c1");
    expect(updates.get("d2")!.containerId).toBe("c1");
    // d3 不变：它的父 c3 仍存活
    expect(updates.has("d3")).toBe(false);
  });

  test("promote：删最外层容器 → 直接子节点清空归属（不悬空）", () => {
    const plan = containerDeletionPlan(nodes, ["c1"], "promote");
    expect(plan.deletedIds).toEqual(["c1"]);
    const updates = new Map(plan.nodeUpdates.map((n) => [n.id, n]));
    expect("containerId" in updates.get("c2")!).toBe(false);
    expect("containerId" in updates.get("d1")!).toBe(false);
  });

  test("不在图里的 id 被丢弃；无命中时两数组皆空", () => {
    expect(containerDeletionPlan(nodes, ["ghost"], "cascade")).toEqual({ deletedIds: [], nodeUpdates: [] });
    const plan = containerDeletionPlan(nodes, ["c3", "ghost"], "cascade");
    expect(plan.deletedIds).toEqual(["c3", "d3"]);
  });

  test("删除的是普通设备时无副作用（不是容器、无后代）", () => {
    const plan = containerDeletionPlan(nodes, ["d1"], "cascade");
    expect(plan.deletedIds).toEqual(["d1"]);
    expect(plan.nodeUpdates).toEqual([]);
  });

  // 两个出口都不得留下「containerId 指向已删节点」的孤儿成员(否则下次读盘归一才清,画布上一跳就是空指针)
  test("两个出口都不留孤儿:幸存节点的 containerId 不得指向 deletedIds", () => {
    for (const mode of ["cascade", "promote"] as const) {
      const plan = containerDeletionPlan(nodes, ["c2"], mode);
      const deleted = new Set(plan.deletedIds);
      const updates = new Map(plan.nodeUpdates.map((n) => [n.id, n]));
      for (const node of nodes) {
        if (deleted.has(node.id)) continue;
        const after = updates.get(node.id) ?? node;
        expect(deleted.has(after.containerId ?? ""), `${mode}: ${node.id} 仍指向已删容器`).toBe(false);
      }
    }
  });
});

describe("跨族容器嵌套一律拒绝（族见 model.containerKindFamily：E 容器表按能流分四张，父指针是裸 idx）", () => {
  const ac = node("ac", "ac-vpp-box", 0, 0, 400, 300);
  const dc = node("dc", "dc-vpp-box", 0, 0, 200, 150); // 中心落在 ac 矩形内

  test("judge：Alt 拖直流容器进交流容器 → 不入组，计入 crossFamilyBlocked", () => {
    const d = judgeContainerMembership({ nodes: [ac, dc], movedIds: ["dc"], altKey: true });
    expect(d.membershipChanges).toEqual([]);
    expect(d.crossFamilyBlocked).toEqual(["dc"]);
  });

  test("enforce：存量跨族 containerId → 断链，且 containerDecisionNodeUpdates 真的落地", () => {
    const nodes = [ac, { ...dc, containerId: "ac" }];
    const decision = enforceContainerMembership(nodes as any);
    expect(decision.membershipChanges).toEqual([{ nodeId: "dc", containerId: undefined }]);
    const dcAfter = containerDecisionNodeUpdates(nodes as any, decision).find((n) => n.id === "dc");
    expect(dcAfter?.containerId).toBeUndefined();
  });

  test("面板下拉只给同族候选；跨族提交 changed=false；添加到容器忽略跨族成员", () => {
    const ac2 = node("ac2", "ac-switch-box", 0, 0, 120, 90);
    expect(containerSelectOptions([ac, dc], "dc").map((o) => o.value)).toEqual([""]);
    // 自身与后代照旧剔除（forNodeId=ac2 时"ac"是同族候选），跨族的 dc 不入候选
    expect(containerSelectOptions([ac, ac2, dc], "ac2").map((o) => o.value)).toEqual(["", "ac"]);
    expect(containerMembershipCommit([ac, dc] as any, "dc", "ac")).toEqual({ changed: false, updates: [] });
    const added = applyAddToContainer([ac, dc] as any, ac as any, ["dc"]).find((n) => n.id === "dc");
    expect(added?.containerId).toBeUndefined();
  });
});

describe("isContainerNode 仍是容器判定的唯一入口（回归哨兵）", () => {
  test("六种容器 kind + 旧 kind 都算容器，普通设备不算", () => {
    expect(isContainerNode(node("x", "ac-endpoint-container", 0, 0))).toBe(true);
    expect(isContainerNode(node("x", "ac-switch-box", 0, 0))).toBe(true);
    expect(isContainerNode(node("x", "ac-vpp-box", 0, 0))).toBe(true);
    expect(isContainerNode(node("x", "ac-load", 0, 0))).toBe(false);
  });
});

describe("容器压进另一个容器：既有设备必须被挤开（容器与非成员设备互斥）", () => {
  // 用户实况：把容器拖进另一个容器，落点处原有设备被盖住却没让位。
  // 规则：容器与「不属于它的设备」互斥 —— 归属别的容器不构成豁免，只有本容器子树内才豁免。
  const gapTo = (n: any, rect: ReturnType<typeof rectOf>) => {
    const b = {
      left: n.position.x - n.size.width / 2,
      right: n.position.x + n.size.width / 2,
      top: n.position.y - n.size.height / 2,
      bottom: n.position.y + n.size.height / 2,
    };
    return Math.max(rect.x1 - b.right, b.left - rect.x2, rect.y1 - b.bottom, b.top - rect.y2);
  };

  test("拖动容器 A 压住容器 B 的成员 → 该成员被推到 A 矩形之外，间隙 = 排斥带", () => {
    const b = node("b", "ac-vpp-box", 0, 0, 400, 300);
    const victim = { ...node("v", "ac-load", 0, 0, 60, 40), containerId: "b" };
    const a = node("a", "ac-distribution-box", 0, 0, 160, 120);
    const decision = enforceContainerMembership([a, b, victim] as any);
    const after = containerDecisionNodeUpdates([a, b, victim] as any, decision);
    const aAfter = after.find((n) => n.id === "a")!;
    const victimAfter = after.find((n) => n.id === "v")!;
    expect(gapTo(victimAfter as any, rectOf(aAfter))).toBeGreaterThanOrEqual(CONTAINER_CLEARANCE);
    // 让位后必须仍完整落在自己容器 B 内 —— 否则画布按 B 的矩形裁剪，设备直接消失
    const bAfter = after.find((n) => n.id === "b")!;
    expect(containsRect(rectOf(bAfter), rectOf(victimAfter))).toBe(true);
  });

  test("反例：属于 A 自己子树（子容器内）的设备不因 A 出家门口被自己推走", () => {
    const a = node("a", "ac-vpp-box", 0, 0, 400, 300);
    const child = { ...node("c", "ac-switch-box", 0, 0, 120, 90), containerId: "a" };
    const inner = { ...node("i", "ac-load", 0, 0, 60, 40), containerId: "c" };
    const decision = enforceContainerMembership([a, child, inner] as any);
    expect(decision.patch.map((p) => p.nodeId)).not.toContain("i");
  });
});

// 「内部是否拓扑检查」继承口径：父容器改值时连全部子孙容器一起写；入组/改归属时按父值再同步。
describe("容器开关「内部是否拓扑检查」的继承", () => {
  test("改父容器的值会把子孙容器一起写成同一个值", () => {
    const outer = node("outer", "ac-switch-box", 0, 0, 500, 400);
    const inner = node("inner", "ac-switch-box", 0, 0, 200, 150);
    const deep = node("deep", "ac-endpoint-container", 0, 0, 120, 90);
    const device = node("device", "ac-load", 20, 20);
    inner.containerId = outer.id;
    deep.containerId = inner.id;
    device.containerId = deep.id;
    const updates = containerTopologyCheckUpdates([outer, inner, deep, device], outer.id, true);
    expect(updates.map((u) => u.id)).toEqual([outer.id, inner.id, deep.id]);
    expect(updates.every((u) => u.params?.container_topology_check === "1")).toBe(true);

    // 关回去同样连子孙一起写
    const opened = [outer, inner, deep, device].map((n) => updates.find((u) => u.id === n.id) ?? n);
    const closed = containerTopologyCheckUpdates(opened, outer.id, false);
    expect(closed.map((u) => u.id)).toEqual([outer.id, inner.id, deep.id]);
    expect(closed.every((u) => u.params?.container_topology_check === "0")).toBe(true);
  });

  test("已经是同一个值时不出无谓的更新", () => {
    const outer = node("outer", "ac-switch-box", 0, 0, 500, 400);
    outer.params = { container_topology_check: "1" };
    expect(containerTopologyCheckUpdates([outer], outer.id, true)).toEqual([]);
  });

  test("子容器入组后继承父容器的值", () => {
    const outer = node("outer", "ac-switch-box", 0, 0, 500, 400);
    outer.params = { container_topology_check: "1" };
    const inner = node("inner", "ac-switch-box", 0, 0, 200, 150);
    inner.containerId = outer.id;
    // 子容器此前是关闭状态，父容器开着
    inner.params = { container_topology_check: "0" };
    const decision = enforceContainerMembership([outer, inner, node("device", "ac-load", 20, 20)]);
    const updatedInner = decision.containerUpdates.find((n) => n.id === inner.id);
    const updatedOuter = decision.containerUpdates.find((n) => n.id === outer.id);
    expect(updatedOuter?.params?.container_topology_check).toBe("1");
    expect(updatedInner?.params?.container_topology_check).toBe("1");
  });

  test("判定单源：缺省即关闭", () => {
    expect(isContainerTopologyCheckEnabled(node("c", "ac-switch-box", 0, 0))).toBe(false);
    expect(isContainerTopologyCheckEnabled({ params: { container_topology_check: "1" } })).toBe(true);
    expect(isContainerTopologyCheckEnabled({ params: { container_topology_check: "0" } })).toBe(false);
  });
});

describe("容器内拖母线：挤开同容器成员设备", () => {
  const gapOf = (n: any, rect: ReturnType<typeof rectOf>) => {
    const b = { left: n.position.x - n.size.width / 2, right: n.position.x + n.size.width / 2, top: n.position.y - n.size.height / 2, bottom: n.position.y + n.size.height / 2 };
    return Math.max(rect.x1 - b.right, b.left - rect.x2, rect.y1 - b.bottom, b.top - rect.y2);
  };

  test("拖母线压到同容器成员 → 成员被推到母线矩形之外，间隙 = 排斥带", () => {
    const c = node("c", "ac-switch-box", 0, 0, 500, 400);
    const bus = { ...node("bus", "ac-bus", 0, 0, 200, 12), containerId: "c" };
    const load = { ...node("load", "ac-load", 0, 0, 60, 40), containerId: "c" };
    const r = applyDragContainerMembership({ nodes: [c, bus, load] as any, movedIds: ["bus"], altKey: false, repelNonMembers: true });
    const after = r.updates;
    const loadAfter = after.find((n) => n.id === "load")!;
    expect(loadAfter.position).not.toEqual(load.position);
    expect(gapOf(loadAfter, rectOf(bus))).toBeGreaterThanOrEqual(CONTAINER_CLEARANCE);
    // 容器 fit 后仍包住全部成员(容器几何没变时不会出现在变更集里,取原节点兜底)
    expect(containsRect(rectOf(after.find((n) => n.id === "c") ?? c), rectOf(loadAfter))).toBe(true);
  });

  test("反例：同批被拖的节点不被推（用户手动落点优先）", () => {
    const c = node("c", "ac-switch-box", 0, 0, 500, 400);
    const bus = { ...node("bus", "ac-bus", 0, 0, 200, 12), containerId: "c" };
    const sibling = { ...node("sibling", "ac-load", 0, 0, 60, 40), containerId: "c" };
    const r = applyDragContainerMembership({ nodes: [c, bus, sibling] as any, movedIds: ["bus", "sibling"], altKey: false, repelNonMembers: true });
    const siblingAfter = r.updates.find((n) => n.id === "sibling");
    expect(siblingAfter?.position ?? sibling.position).toEqual(sibling.position);
  });

  test("嵌套：母线所在容器的子容器成员也让位（不只看直接同容器）", () => {
    const outer = node("outer", "ac-switch-box", 0, 0, 600, 500);
    const bus = { ...node("bus", "ac-bus", 0, 0, 200, 12), containerId: "outer" };
    const inner = { ...node("inner", "ac-switch-box", 0, 120, 200, 160), containerId: "outer" };
    const deep = { ...node("deep", "ac-load", 0, 0, 60, 40), containerId: "inner" };
    const r = applyDragContainerMembership({
      nodes: [outer, bus, inner, deep] as any,
      movedIds: ["bus"],
      altKey: false,
      repelNonMembers: true
    });
    const deepAfter = r.updates.find((n) => n.id === "deep") ?? deep;
    expect(gapOf(deepAfter, rectOf(bus))).toBeGreaterThanOrEqual(CONTAINER_CLEARANCE);
  });
});

describe("容器删除：提升目标必须是存活容器", () => {
  test("祖父指向设备(脏数据)时清空归属,不写到设备上", () => {
    const device = node("device", "ac-load", 0, 0, 60, 40);
    // 容器 mid 的父被写成设备(脏值);leaf 是 mid 的子容器
    const mid = { ...node("mid", "ac-switch-box", 0, 0, 200, 160), containerId: "device" };
    const leaf = { ...node("leaf", "ac-switch-box", 0, 0, 120, 100), containerId: "mid" };
    const plan = containerDeletionPlan([device, mid, leaf] as any, ["mid"], "promote");
    expect(plan.deletedIds).toEqual(["mid"]);
    expect(plan.nodeUpdates.map((n) => n.id)).toEqual(["leaf"]);
    expect(plan.nodeUpdates[0]?.containerId).toBeUndefined();
  });
});

describe("挤出与容器重算合并：同一节点以容器重算为准", () => {
  test("被挤出的节点本身是容器时,输出用重算后的几何(不写回挤出前位置)", () => {
    const big = node("big", "ac-switch-box", 0, 0, 600, 400);
    // 子容器初始在 big 框外,拖进 big → 被挤出并重算
    const childContainer = { ...node("child", "ac-switch-box", 0, 0, 200, 160), containerId: big.id };
    const member = { ...node("member", "ac-load", 0, 0, 60, 40), containerId: childContainer.id };
    const outside = { ...node("outside", "ac-load", 900, 900, 60, 40) };
    const decision = enforceContainerMembership([big, childContainer, member, outside] as any);
    const updates = containerDecisionNodeUpdates([big, childContainer, member, outside] as any, decision);
    const childUpdate = updates.find((n) => n.id === childContainer.id);
    if (childUpdate) {
      // 若该子容器同时出现在挤出 patch 与容器重算里,位置必须是重算后的(框内)
      expect(containsRect(rectOf(big), rectOf(childUpdate))).toBe(true);
    }
  });
});
