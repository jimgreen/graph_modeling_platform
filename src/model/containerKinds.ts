// 容器 kind 的**单源**:kind 清单、能流族(→ E 容器表 / 计数器池)、嵌套合法性、归属清洗。
//
// 两个消费侧都从这里取,不再各留一份副本:
// - 前端 `src/model.ts` 直接 re-export,调用方照旧 `import { isContainerKind } from "./model"`;
// - 后端 `server/projectStorageNormalization.mjs` 用 Node 原生 TS 直载本文件(相对 import 必须带 `.ts`)。
//
// 本文件**不得** import 任何有副作用的模块(尤其禁止 `./model.ts`,它拉 React/设备库):
// server 侧在 domShim 安装前顶层加载它,多拉一个模块就会踩加载顺序。
import type { DeviceKind } from "./types.ts";

/** 容器 kinds 单源清单。覆盖全部能流:ac- 前缀=交流(3 图元),dc-/hydrogen-/heat- 前缀各 1 图元。 */
export const CONTAINER_KINDS = [
  "ac-endpoint-container",
  "ac-switch-box",
  "ac-distribution-box",
  "dc-vpp-box",
  "hydrogen-vpp-box",
  "heat-vpp-box",
] as const satisfies readonly DeviceKind[];

/** 旧版“虚拟电厂”容器 kind：只用于加载/导出兼容，不再出现在可见图元库。 */
export const LEGACY_CONTAINER_KINDS = ["ac-vpp-box"] as const satisfies readonly DeviceKind[];

export function isLegacyContainerKind(kind: string): boolean {
  return (LEGACY_CONTAINER_KINDS as readonly string[]).includes(kind);
}

/** kind 是否为容器图元(含兼容旧 kind;新增可见 kind 只需改 CONTAINER_KINDS) */
export function isContainerKind(kind: string): boolean {
  return (CONTAINER_KINDS as readonly string[]).includes(kind) || isLegacyContainerKind(kind);
}

export const AC_CONTAINER_POOL_KEY = "ac_container";

/**
 * 非交流能流的容器池键,按 **kind 前缀**(前缀即能流)分池。
 * 分池理由:各能流容器落各自 E 段(ACContainer / DCContainer / HydroContainer / HeatContainer),
 * idx 在段内独立编号 —— 共用一池会让直流容器吃掉交流容器的 idx 段,同段内重号。
 * 未登记前缀(交流 3 kind)回落 AC_CONTAINER_POOL_KEY,故新增能流时在此加一行即可。
 */
const CONTAINER_COUNTER_KEY_BY_PREFIX: Record<string, string> = {
  "dc-": "dc_container",
  "hydrogen-": "hydrogen_container",
  "heat-": "heat_container"
};

/** 容器 kind → 计数器池键(前缀即能流;调用方须先过 isContainerKind,非容器 kind 不走本函数) */
export function containerCounterKey(kind: string): string {
  for (const [prefix, key] of Object.entries(CONTAINER_COUNTER_KEY_BY_PREFIX)) {
    if (kind.startsWith(prefix)) {
      return key;
    }
  }
  return AC_CONTAINER_POOL_KEY;
}

/**
 * 容器族 = 计数器池键(前缀即能流,与 E 容器表一一对应:ac_container→ACContainer / dc_container→DCContainer / …)。
 * 端点容器与旧 ac-vpp-box 归交流族。非容器 kind → null。
 *
 * 为什么需要「族」这条判据:容器嵌套时 E 导出的 `parent` 写**裸 idx**,而容器表按能流分四张
 * 互不相干的表(idx 段内独立编号)——跨族嵌套时父行号会指到另一张表的同号行(或空行)。
 * 故成员规则禁止跨族嵌套,本族判定是那三处规则与两份归一化的单源。
 */
export function containerKindFamily(kind: string): string | null {
  return isContainerKind(kind) ? containerCounterKey(kind) : null;
}

/**
 * 父容器能否容纳该子节点:子节点**非容器**时恒可(成员表 device 引用带表名前缀,跨族无歧义);
 * 子节点是容器时须同族(见 containerKindFamily 的注释)。
 */
export function containerCanNest(parentKind: string, childKind: string): boolean {
  if (!isContainerKind(childKind)) return true;
  return containerKindFamily(parentKind) === containerKindFamily(childKind);
}

/**
 * 清掉**非法归属**:非字符串/空串 `containerId`、指向不存在节点、父不是容器、自指、成环、跨族嵌套。
 * 返回同一引用(无脏值时不重建数组),前后端两侧归一化共用——它们必须同一口径(见 AGENTS.md「模型存储边界」)。
 * 按 nodes 顺序判定:环上第一个节点被断链、其余保留(断链后其父是根,不再成环),结果稳定可复现。
 */
export function sanitizeContainerLinks<T extends { id?: unknown; kind?: unknown; containerId?: unknown }>(
  nodes: readonly T[]
): T[] {
  const byId = new Map<string, T>();
  for (const n of nodes) {
    const id = typeof n?.id === "string" ? n.id : "";
    if (id && !byId.has(id)) byId.set(id, n);
  }
  const cleared = new Set<string>();
  let changed = false;
  const out = nodes.map((n) => {
    const rawParentId = n?.containerId;
    if (rawParentId === undefined) return n;
    const parentId = typeof rawParentId === "string" ? rawParentId : "";
    const selfId = typeof n?.id === "string" ? n.id : "";
    let invalid = !parentId || parentId === selfId;
    const parent = parentId ? byId.get(parentId) : undefined;
    if (!invalid && (!parent || !isContainerKind(String(parent.kind ?? "")))) invalid = true;
    // 跨族容器嵌套非法(见 containerKindFamily):按「悬空父」清掉 containerId ——
    // 成员规则(acContainer)已在交互侧拦住,这里兜加载/保存/导入读到的存量或手写数据。
    if (!invalid && parent && !containerCanNest(String(parent.kind ?? ""), String(n.kind ?? ""))) invalid = true;
    if (!invalid) {
      const seen = new Set<string>([selfId]);
      let cursor: string | undefined = parentId;
      while (cursor && !seen.has(cursor)) {
        if (cleared.has(cursor)) break;
        seen.add(cursor);
        const owner: T | undefined = byId.get(cursor);
        cursor = owner && typeof owner.containerId === "string" ? owner.containerId : undefined;
      }
      if (cursor && !cleared.has(cursor)) invalid = true;
    }
    if (!invalid) return n;
    if (selfId) cleared.add(selfId);
    changed = true;
    const next = { ...n };
    delete next.containerId;
    return next;
  });
  return changed ? out : (nodes as unknown as T[]);
}
