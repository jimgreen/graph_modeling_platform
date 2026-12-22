// 交流容器:布局/判定纯函数。无副作用,不依赖 React。
//
// 成员关系存成员节点的平级字段 `containerId`;容器/端点容器**也可作成员**(多层嵌套,深度无上限):
// 容器的 `containerId` 指向父容器,容器树工具见 model.ts(containerAncestors / containerDescendantIds / ...)。
// 包围盒一律走 `calculateNodeVisualBounds`(含标签),避免容器把成员标签切掉。
//
// 锚定口径(与平台一致):`node.position` 是节点**中心**,容器真实矩形 = position ± size/2。
// (DeviceGlyph 矩形 x:-w/2、命中框、bodyVisualBoxForNode position±half 三处同源)
// 相对 import 带 .ts 扩展名:本模块被 src/export/svg.ts(Node 直载)间接引用,裸 "./model" Node ESM 解析不了
import { type DeviceKind, type ModelNode, CONTAINER_KINDS, CONTAINER_TOPOLOGY_CHECK_PARAM, LEGACY_CONTAINER_KINDS, DEVICE_LIBRARY_BY_KIND, calculateNodeVisualBounds, containerAncestors, containerCanNest, containerContains, containerDescendantIds, containerMemberNodes, createDefaultNode, getNodeScaleX, getNodeScaleY, isContainerKind, isContainerTopologyCheckEnabled, isStaticNode, isWireLikeRouteDeviceKind, liveContainerIds } from "./model.ts";
import { isBusNode } from "./routing/routeGeometryPrimitives.ts";
// 成员判定已上收 model.ts(model-eexport 顶层不得引本模块):此处保留转出,既有 import "../acContainer" 调用点不迁移
export { containerMemberNodes };

/** 容器包围成员时的**内侧**留白:容器矩形 = 成员包围盒 + 该留白(容器贴成员的紧密度) */
export const CONTAINER_PADDING = 24;
/**
 * 容器**外侧**排斥带宽度:未归属设备/节点与容器矩形的间隙 < 该值即让位(挤出 / 拖动排斥 / 落点弹回),
 * 让位后间隙 = 该值。与 CONTAINER_PADDING 语义不同(一个管「容器贴成员多紧」,一个管「容器的势力范围多大」),
 * 仅因历史原因曾共用一值 —— 改一个不得连带改另一个。
 */
export const CONTAINER_CLEARANCE = 50;
/**
 * 容器最小尺寸(无成员或成员过少时收缩到此)。
 * `Object.freeze`:本对象被**导出**且被多处共享,任何调用方就地改写都会污染全图的最小尺寸下限
 * (表现为「某些容器莫名其妙缩不下去」)。调用方只应 `{ ...CONTAINER_MIN_SIZE }` 拷贝
 * —— 见 `fitContainerToMembers` 的无成员分支。类型层由 `Object.freeze` 的返回类型隐式 `Readonly`(源码无 `as const`)。
 */
export const CONTAINER_MIN_SIZE = Object.freeze({ width: 180, height: 112 });

export type Rect = { x: number; y: number; width: number; height: number };
export type NodePositionPatch = { nodeId: string; position: { x: number; y: number } };

export function isContainerNode(node: ModelNode): boolean {
  return isContainerKind(node.kind);
}

// 容器开关参数与判定单源在 model.ts(electricalTopology 在 model 的加载链上,此处引它才不成环)
export { CONTAINER_TOPOLOGY_CHECK_PARAM, isContainerTopologyCheckEnabled };

/** 置某容器的开关值,并同步它**全部子孙容器**(继承口径:子容器不独立持有相反值)。 */
export function containerTopologyCheckUpdates(nodes: ModelNode[], containerId: string, enabled: boolean): ModelNode[] {
  const value = enabled ? "1" : "0";
  const byId = new Map(nodes.map((node) => [node.id, node] as const));
  const targetIds = new Set<string>([containerId]);
  for (const descendantId of containerDescendantIds(nodes, containerId)) {
    const descendant = byId.get(descendantId);
    if (descendant && isContainerNode(descendant)) targetIds.add(descendantId);
  }
  const updates: ModelNode[] = [];
  for (const node of nodes) {
    if (!targetIds.has(node.id)) continue;
    if (String(node.params?.[CONTAINER_TOPOLOGY_CHECK_PARAM] ?? "") === value) continue;
    updates.push({ ...node, params: { ...node.params, [CONTAINER_TOPOLOGY_CHECK_PARAM]: value } });
  }
  return updates;
}

/** 父容器值 → 子容器(入组/改归属后的继承)。只改容器,不碰设备。 */
function inheritContainerTopologyCheck(nodes: ModelNode[], updates: ModelNode[]): ModelNode[] {
  const valueById = new Map(updates.map((node) => [node.id, node] as const));
  const lookup = (nodeId: string) => valueById.get(nodeId) ?? nodes.find((node) => node.id === nodeId);
  const synced: ModelNode[] = [];
  for (const update of updates) {
    if (!isContainerNode(update)) {
      synced.push(update);
      continue;
    }
    const parent = update.containerId ? lookup(update.containerId) : undefined;
    if (!parent || !isContainerNode(parent)) {
      synced.push(update);
      continue;
    }
    const inherited = isContainerTopologyCheckEnabled(parent) ? "1" : "0";
    synced.push(
      String(update.params?.[CONTAINER_TOPOLOGY_CHECK_PARAM] ?? "") === inherited
        ? update
        : { ...update, params: { ...update.params, [CONTAINER_TOPOLOGY_CHECK_PARAM]: inherited } }
    );
  }
  return synced;
}

/** 图中是否有容器 —— 撤销让位判据(有容器时作用域让位走全量对比,见各 pushUndoSnapshot 调用点) */
export function hasContainer(nodes: ModelNode[]): boolean {
  return nodes.some(isContainerNode);
}

/**
 * **自动归属**判定的公共豁免:容器、线路(穿框是常态)、静态图元(装饰图元常是整画布尺寸)。
 * 挤出(ejectOutsiders)与拖动排斥(judgeContainerMembership)共用 —— 两处「谁不被自动挪动」必须同一口径。
 * 容器豁免的是**自动**路径:容器成为成员只走两条显式路径(Alt 拖入 / 【添加到容器】、面板改归属),
 * 因为挤出只产出容器自身的位置补丁、不会带着它的整棵子树一起让位(成员会戳出父框)。
 * 不含「已归属某存活容器」:那是两处**各自**的差异(挤出要豁免、入组要短路),且入组侧静态豁免只挡自动入组、
 * 不挡「已是成员者 Alt 移出」,故不得折进本谓词。
 */
function containerMembershipEligible(node: ModelNode): boolean {
  return !isContainerNode(node) && !isWireLikeRouteDeviceKind(node.kind) && !isStaticNode(node);
}


/**
 * 入图即归一:并入图的节点若是容器,把遗留 scale 折算进 size(见 foldContainerScaleIntoSize);
 * 非容器原样返回。粘贴 / SVG 导入 / 加载 / 控制台改属性等「节点并入图」的路径共用。
 */
export function normalizeInboundContainerNode(node: ModelNode): ModelNode {
  return isContainerNode(node) ? foldContainerScaleIntoSize(node) : node;
}

/**
 * 剥离容器副本的关口绑定:绑定存的是**原图**设备 id,副本 id 全换后必然悬空,
 * 故副本一律「绑定清空 + 关口关」。返回新对象(不改入参);粘贴/模板落点两处克隆共用,重复执行幂等。
 */
function stripContainerGatewayBinding(node: ModelNode): ModelNode {
  return { ...node, params: { ...node.params, bound_device_id: "", is_gateway: "0" } };
}

/** 容器真实矩形(中心锚定口径的唯一出口;排斥带与内侧留白都以**此**矩形为基准):position 是中心,故四边 = position ± size/2 */
function containerRect(c: ModelNode) {
  const x1 = c.position.x - c.size.width / 2, y1 = c.position.y - c.size.height / 2;
  return { x1, y1, x2: x1 + c.size.width, y2: y1 + c.size.height };
}

/** 成员视觉包围盒并集(**不含**内侧留白);无成员返回 null */
function memberBoundsUnion(members: ModelNode[]): Rect | null {
  if (members.length === 0) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const n of members) {
    const b = calculateNodeVisualBounds(n);
    x1 = Math.min(x1, b.left); y1 = Math.min(y1, b.top);
    x2 = Math.max(x2, b.right); y2 = Math.max(y2, b.bottom);
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** 成员视觉包围盒并集 + padding;无成员返回 null */
export function containerBoundsForMembers(members: ModelNode[]): Rect | null {
  const r = memberBoundsUnion(members);
  if (!r) return null;
  return {
    x: r.x - CONTAINER_PADDING, y: r.y - CONTAINER_PADDING,
    width: r.width + CONTAINER_PADDING * 2, height: r.height + CONTAINER_PADDING * 2,
  };
}

/**
 * 容器几何的**唯一归一出口**:把节点上的 scale 折算进 `size`(|scale| 乘到 size,scale/scaleX/scaleY 归 1)。
 * 容器几何恒在 size/position —— 渲染矩形 = size × |scale|,而 eject/入组/refit 只认 size,
 * 一旦容器带上 scale(改造前拖角写的就是它;存量存盘/导入数据亦然)两者立刻分叉。
 * 已归一时原样返回(零分配);矩形不变(位置与渲染尺寸都不跳变),故可直接用在加载/导入等存量数据路径。
 */
export function foldContainerScaleIntoSize(node: ModelNode): ModelNode {
  const scaleX = Math.abs(getNodeScaleX(node));
  const scaleY = Math.abs(getNodeScaleY(node));
  if (scaleX === 1 && scaleY === 1) return node;
  return {
    ...node,
    size: { width: node.size.width * scaleX, height: node.size.height * scaleY },
    scale: 1,
    scaleX: 1,
    scaleY: 1,
  };
}

/**
 * 容器**手动缩放下限**(拖角 resize 用):成员视觉包围盒 + CONTAINER_PADDING,无成员(或成员过小)= CONTAINER_MIN_SIZE。
 * 直接取自 `fitContainerToMembers` 的尺寸 —— 与「成员增删后的自动重算」同一口径:
 * 缩到下限时容器恰好贴住成员,再小成员就会戳出框外。
 */
export function containerResizeMinSize(container: ModelNode, members: ModelNode[]): { width: number; height: number } {
  const { size } = fitContainerToMembers(container, members);
  return { width: size.width, height: size.height };
}

/**
 * 拖角 resize 后的容器中心:矩形整体平移回**完全包住**成员视觉包围盒.
 * 只夹尺寸不够 —— 拖动的边会越过成员(固定侧的对边一缩,成员就从那一侧戳出),而口径是
 * 「最小尺寸 = 完全包裹全部成员」。越界时沿该轴平移,不越界则原样返回。
 * 平移目标用**裸包围盒**(不含 CONTAINER_PADDING):留白只是「最小尺寸」的口径(见 containerResizeMinSize),
 * 不是四边常驻余量 —— 用 padded 目标会把已贴合的边钉死(拖大后再拖对边:边回弹、对边反向缩)。
 */
export function clampContainerCenterToMembers(
  position: { x: number; y: number },
  size: { width: number; height: number },
  members: ModelNode[]
): { x: number; y: number } {
  const bounds = memberBoundsUnion(members);
  if (!bounds) return position;
  const halfWidth = size.width / 2;
  const halfHeight = size.height / 2;
  let x = position.x;
  let y = position.y;
  // 两轴各自:左边越过成员框左沿 → 右移;右边不足 → 左移(尺寸 ≥ 成员框宽,故两条不会同时成立)
  if (x - halfWidth > bounds.x) x = bounds.x + halfWidth;
  if (x + halfWidth < bounds.x + bounds.width) x = bounds.x + bounds.width - halfWidth;
  if (y - halfHeight > bounds.y) y = bounds.y + halfHeight;
  if (y + halfHeight < bounds.y + bounds.height) y = bounds.y + bounds.height - halfHeight;
  return { x, y };
}

/** 容器重算为包围成员;成员为空时收缩回最小尺寸(中心不变) */
export function fitContainerToMembers(container: ModelNode, members: ModelNode[]): ModelNode {
  const r = containerBoundsForMembers(members);
  if (!r) {
    return { ...container, size: { ...CONTAINER_MIN_SIZE } };
  }
  // 矩形左上角 + 尺寸 → 中心锚定(position 是中心);钳制最小值后仍以同一左上角取中心
  const w = Math.max(r.width, CONTAINER_MIN_SIZE.width);
  const h = Math.max(r.height, CONTAINER_MIN_SIZE.height);
  return {
    ...container,
    position: { x: r.x + w / 2, y: r.y + h / 2 },
    size: { width: w, height: h },
  };
}

/**
 * 【自动收缩】把容器缩到恰好包住全部直接成员（内壁留 CONTAINER_PADDING 固定间距，同一口径见 fitContainerToMembers）。
 * 无成员 → 缩到最小尺寸（中心不动）。只返回几何真的变了的容器。
 */
export function autoShrinkContainerUpdates(nodes: ModelNode[], containerIds: Iterable<string>): ModelNode[] {
  const wanted = new Set(containerIds);
  const updates: ModelNode[] = [];
  for (const c of nodes) {
    if (!wanted.has(c.id) || !isContainerNode(c)) continue;
    const members = nodes.filter((n) => n.containerId === c.id);
    const fitted = fitContainerToMembers(c, members);
    if (fitted.position.x === c.position.x && fitted.position.y === c.position.y
      && fitted.size.width === c.size.width && fitted.size.height === c.size.height) continue;
    updates.push(fitted);
  }
  return updates;
}

type Bounds4 = { left: number; right: number; top: number; bottom: number };
type Rect4 = { x1: number; y1: number; x2: number; y2: number };

/**
 * 是否需要让位:**视觉包围盒 ↔ 容器真实矩形的间隙 < CONTAINER_CLEARANCE**(等价于「矩形外扩排斥带后与包围盒相交」)。
 * 四方向枚举即全部「间隙 ≥ 排斥带」的情形 —— 任一轴任一方向已让开排斥带即无需挪动。
 * 缺 rotation/scale 的异常节点算得 NaN,一律视为无需挪动(不写出 NaN 位置)。
 * **判定(排斥/挤出)与推出共用此谓词**,同一「越界」必须同一口径。
 */
function withinClearance(b: Bounds4, r: Rect4): boolean {
  if (![b.left, b.right, b.top, b.bottom].every(Number.isFinite)) return false;
  return !(b.right <= r.x1 - CONTAINER_CLEARANCE || b.left >= r.x2 + CONTAINER_CLEARANCE ||
    b.bottom <= r.y1 - CONTAINER_CLEARANCE || b.top >= r.y2 + CONTAINER_CLEARANCE);
}

/**
 * 推出几何(包围盒口径):包围盒与容器真实矩形间隙 < CONTAINER_CLEARANCE 时,沿最近边推到**间隙 = CONTAINER_CLEARANCE**;
 * 间隙足够 → null(不挪)。候选位移取绝对值最小者,相等时按 左→右→上→下 取首选(与旧中心口径同序)。
 * 按包围盒而非中心:让位后**本体不再压框**且标签一并让开(标签参与包围盒)。
 * 返回**中心**新位置(position 是中心)。**拖动排斥(judgeContainerMembership)与挤出(ejectOutsiders)共用此单源**。
 */
function pushBoundsOutOfRect(b: Bounds4, center: { x: number; y: number }, r: Rect4): { x: number; y: number } | null {
  if (!withinClearance(b, r)) return null;
  const dl = b.right - (r.x1 - CONTAINER_CLEARANCE); // 往左推的位移量(正)
  const dr = r.x2 + CONTAINER_CLEARANCE - b.left;
  const du = b.bottom - (r.y1 - CONTAINER_CLEARANCE);
  const dd = r.y2 + CONTAINER_CLEARANCE - b.top;
  const m = Math.min(dl, dr, du, dd);
  if (m === dl) return { x: center.x - dl, y: center.y };
  if (m === dr) return { x: center.x + dr, y: center.y };
  if (m === du) return { x: center.x, y: center.y - du };
  return { x: center.x, y: center.y + dd };
}

/** 中心是否落入容器矩形(含边界)—— **入组**判定(Alt 拖入 / 落点入组)专用;排斥与挤出走包围盒口径(见 withinClearance) */
function pointInRect(r: { x1: number; y1: number; x2: number; y2: number }, p: { x: number; y: number }): boolean {
  return p.x >= r.x1 && p.x <= r.x2 && p.y >= r.y1 && p.y <= r.y2;
}

/**
 * 与容器真实矩形**间隙 < CONTAINER_CLEARANCE** 的非成员(线路 kind、静态图元、其它容器、
 * 以及**本容器子树内**的节点豁免)沿最近边推到间隙 = CONTAINER_CLEARANCE。口径是**包围盒间距**
 * 而非中心点:设备被覆盖一半才触发、推出后本体仍压框都是旧中心口径的缺陷(见 pushBoundsOutOfRect)。
 *
 * 归属别的容器**不再**豁免:容器与「不属于它的设备」互斥,容器 A 压进容器 B 的地盘时,
 * B 的成员(不属于 A 子树)照常被 A 挤出 —— 否则拖一个容器进来就与既有设备叠在一起。
 * 本容器子树内(直接成员 / 子容器的成员)仍豁免,嵌套才不会被父容器把自己的内层成员推走。
 * ponytail: 最小位移单轮让位,复杂穿叠时观感可能不佳;出现实际问题再升级避碰算法。
 */
export function ejectOutsiders(container: ModelNode, nodes: ModelNode[], ownerIds?: Set<string>): NodePositionPatch[] {
  const c = container;
  const rect = containerRect(c);
  // 多容器循环里 ownerIds 由调用方算一次传入(见 enforceContainerMembership);单次调用时现算
  const owners = ownerIds ?? liveContainerIds(nodes);
  const subtreeCache = new Map<string, boolean>();
  const belongsToThisSubtree = (ownerId: string): boolean => {
    if (ownerId === c.id) return true;
    const cached = subtreeCache.get(ownerId);
    if (cached !== undefined) return cached;
    const inside = containerContains(nodes, c.id, ownerId);
    subtreeCache.set(ownerId, inside);
    return inside;
  };
  const out: NodePositionPatch[] = [];
  for (const n of nodes) {
    if (n.id === c.id) continue;
    if (!containerMembershipEligible(n)) continue; // 其它容器 / 线路 / 静态图元豁免(公共谓词,与拖动排斥同源)
    // 只有「已归属**本容器子树**」才豁免;归属别的存活容器 = 不属于本容器,照常挤出。
    // 悬空值不算归属,也照常挤出。
    if (n.containerId && owners.has(n.containerId) && belongsToThisSubtree(n.containerId)) continue;
    const pushed = pushBoundsOutOfRect(calculateNodeVisualBounds(n), n.position, rect);
    if (pushed) out.push({ nodeId: n.id, position: pushed });
  }
  return out;
}

/**
 * 拖**母线**时挤开同容器成员:母线视觉包围盒压到的同容器成员设备,沿最近边推到间隙 = CONTAINER_CLEARANCE
 * (与容器排斥同一 pushBoundsOutOfRect 口径)。只认被拖的母线(isBusNode)与其**直接同容器**(containerId 相等)
 * 的合格成员;同批被拖的节点不推,别的容器 / 线路 / 静态图元不推。
 * ponytail: 单轮最小位移,不做连锁避碰。
 */
function pushSameContainerMembersAsideForBuses(nodes: ModelNode[], movedIds: Set<string>): Map<string, ModelNode> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, ModelNode>();
  for (const movedId of movedIds) {
    const bus = byId.get(movedId);
    if (!bus || !isBusNode(bus) || !bus.containerId) continue;
    const busContainerId = bus.containerId;
    const b = calculateNodeVisualBounds(bus);
    const rect: Rect4 = { x1: b.left, y1: b.top, x2: b.right, y2: b.bottom };
    // 嵌套:母线所在容器的**子树**成员都要让位(只认同 containerId 时,子容器里的设备仍被母线压住)
    const inSubtreeByOwnerId = new Map<string, boolean>();
    const inBusContainerSubtree = (ownerId: string) => {
      const cached = inSubtreeByOwnerId.get(ownerId);
      if (cached !== undefined) return cached;
      const inside = ownerId === busContainerId || containerContains(nodes, busContainerId, ownerId);
      inSubtreeByOwnerId.set(ownerId, inside);
      return inside;
    };
    for (const n of nodes) {
      if (n.id === bus.id || movedIds.has(n.id)) continue;
      if (!n.containerId || !inBusContainerSubtree(n.containerId)) continue;
      if (!containerMembershipEligible(n)) continue;
      const cur = out.get(n.id) ?? n;
      const pushed = pushBoundsOutOfRect(calculateNodeVisualBounds(cur), cur.position, rect);
      if (pushed) out.set(n.id, { ...cur, position: pushed });
    }
  }
  return out;
}

/** 排序:容器恒前(=先绘制=底层);其余返回 0 保持原序(V8 sort 稳定) */
export function containerFirstComparator(a: ModelNode, b: ModelNode): number {
  const ca = isContainerNode(a) ? 0 : 1;
  const cb = isContainerNode(b) ? 0 : 1;
  return ca - cb;
}

/**
 * 画布绘制序(**纯函数**,便于直接断言输出序列):容器恒在设备/线路前 → 容器之间按**嵌套深度升序**
 * (外层先画、内层盖上去)→ 同深度按模型节点序 `nodeIndexById` 稳序兜底。
 * `containerIdOf` 由调用方按**当前可见节点表**解析父引用:父不在可见集时链到此为止(与画布旧实现同口径)。
 */
export function sortNodesForRenderOrder<T extends ModelNode>(
  nodes: readonly T[],
  containerIdOf: (id: string) => string | null | undefined,
  nodeIndexById: ReadonlyMap<string, number>
): T[] {
  const depthOf = (node: ModelNode): number => {
    const seen = new Set<string>([node.id]);
    let depth = 0;
    let cursor: string | null | undefined = node.containerId;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      depth += 1;
      cursor = containerIdOf(cursor);
    }
    return depth;
  };
  return [...nodes].sort(
    (first, second) =>
      containerFirstComparator(first, second) ||
      depthOf(first) - depthOf(second) ||
      (nodeIndexById.get(first.id) ?? Number.MAX_SAFE_INTEGER) -
        (nodeIndexById.get(second.id) ?? Number.MAX_SAFE_INTEGER)
  );
}

export type MembershipDecision = {
  /** 位置更新(容器重算 + 挤出) */
  patch: NodePositionPatch[];
  /** 容器节点更新(position/size) */
  containerUpdates: ModelNode[];
  membershipChanges: { nodeId: string; containerId: string | undefined }[];
};

/**
 * 归属判定(入组判定点 = 节点中心 n.position;容器矩形按中心锚定):
 * - 成员 Alt 拖动 → 移出;成员非 Alt → 归属不变(容器随后重算跟随,见 enforceContainerMembership)
 * - 非成员 Alt + 中心落进容器矩形 → 移入(Alt = 双向归属变更键:拖入 / 拖出;Alt 移入**不受**排斥口径影响)
 * - 非成员非 Alt + 本体与**已有**容器矩形**间隙 < CONTAINER_CLEARANCE**(与 ejectOutsiders 同一包围盒口径,
 *   不再等中心入框)→ **弹出**(推到间隙 = CONTAINER_CLEARANCE,不写归属):拖动三条路径与
 *   非拖动入口(粘贴 / 模板落点 / 图元库放置 / control addDevice / 批量布局)统一传 `repelNonMembers`。
 *   唯一例外:目标容器是本批**新增**的(`addedContainerIds`;整组粘贴 / SVG 导入整模型重建)
 *   → 回退「落点入组」(排斥的语义是「外来设备 vs 已有容器」,同批重建不算外来)
 * - 静态图元不自动入组、也不被弹出(与 ejectOutsiders 的静态豁免同源):装饰图元常是整画布尺寸,
 *   吞成成员会把容器撑到包住整张画布,弹出则等于搬动装饰;已是成员的静态图元仍可 Alt 移出。
 * - 容器**可作成员**(多层嵌套):已是成员者与设备同规则(Alt 拖出);非成员容器只在 Alt 拖入
 *   或落进本批新增容器(整模型重建)时入组,**不参与自动排斥**(见 containerMembershipEligible)。
 *   目标容器不得是自身或自身后代(否则成环),故目标按**最内层**命中取(嵌套时取祖先链最长者),
 *   并对容器剔除自身子树;多节点同时改归属互相成环时后者丢弃(见 dropCyclicMembershipChanges)。
 * enterContainerId / exitContainerId 取最后一个移入/移出的目标(单节点拖动即唯一),供调用方弹 toast。
 * 归属有效性按 liveContainerIds 判:悬空值(指向已删容器)视为**无归属**,照常参与入组判定。
 */
export function judgeContainerMembership(args: {
  nodes: ModelNode[];
  movedIds: string[];
  altKey: boolean;
  /**
   * 排斥开关:非 Alt + 非成员与**已有**容器矩形间隙 < CONTAINER_CLEARANCE(中心在框内亦然)→ 产出「弹出」patch
   * (容器与容器外设备互相排斥),而不是移入。拖动三条路径(鼠标松手 / 键盘移动)与非拖动入口
   * (commitContainerMembership:粘贴、模板落点、程序化加图元、SVG 导入;批量布局)统一传 true。
   */
  repelNonMembers?: boolean;
  /**
   * 本批**新增**的容器 id(容器与设备同批落地:整组粘贴 / SVG 导入整模型重建):落进它们按「落点入组」,
   * 不排斥 —— 排斥的语义是「外来设备 vs 已有容器」,同批重建不算外来。缺省空 = 全部容器都是已有容器
   * (拖动 / 布局 / 放置的常态)。判定**不能**用 movedIds 代替:多选拖动与布局里容器本身也在移动集内。
   */
  addedContainerIds?: Iterable<string>;
}): {
  membershipChanges: MembershipDecision["membershipChanges"];
  enterContainerId?: string;
  exitContainerId?: string;
  /** 排斥:被弹到「本体与容器矩形间隙 = CONTAINER_CLEARANCE」(沿最近边)的节点;无排斥时为空数组 */
  repelPatches: NodePositionPatch[];
  /** 有落点但**跨族**被拒的容器 id(容器的 containerId 不变);UI 据此提示「不允许跨类型容器嵌套」 */
  crossFamilyBlocked?: string[];
} {
  const { nodes, movedIds, altKey, repelNonMembers = false, addedContainerIds } = args;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const addedContainerIdSet = new Set(addedContainerIds ?? []);
  // 容器矩形在本批判定里恒不变:循环外算一次(id + rect),免得每个被拖动节点各算一遍
  const containerRects = nodes.filter(isContainerNode).map((c) => ({ id: c.id, rect: containerRect(c) }));
  // 目标取**最内层**:嵌套时父容器矩形同样命中中心,取祖先链最长者 —— 否则子容器永远判进外层
  const depthById = new Map<string, number>();
  const containerDepth = (id: string): number => {
    const cached = depthById.get(id);
    if (cached !== undefined) return cached;
    const depth = containerAncestors(nodes, id).length;
    depthById.set(id, depth);
    return depth;
  };
  const owners = liveContainerIds(nodes);
  const membershipChanges: MembershipDecision["membershipChanges"] = [];
  const repelPatches: NodePositionPatch[] = [];
  /** 因跨族被拒入组的容器(UI 据此给可见提示「不允许跨类型容器嵌套」):设备不受族限制,只有容器会被拒 */
  const crossFamilyBlocked: string[] = [];
  let enterContainerId: string | undefined;
  let exitContainerId: string | undefined;
  for (const id of movedIds) {
    const n = byId.get(id);
    if (!n) continue;
    if (n.containerId && owners.has(n.containerId)) {
      if (altKey) {
        membershipChanges.push({ nodeId: id, containerId: undefined });
        exitContainerId = n.containerId;
      }
      continue;
    }
    // 静态图元不自动入组、也不参与排斥(与 ejectOutsiders 的静态豁免同源,单点在此):装饰图元常是整画布尺寸
    // (position = 画布中心),容器矩形必然盖住其中心,一旦被吞成成员容器会被撑到包住整张画布,弹出则等于搬动装饰。
    // 已是成员的静态图元仍可由上面的 Alt 分支移出 —— 豁免只管「自动入组/排斥」,不管用户显式操作。
    if (isStaticNode(n)) continue;
    // 入组判定点 = 中心落进矩形(Alt 拖入与同批新增容器的落点入组共用);容器剔除自身与自身后代(防环)
    const forbiddenTargetIds = isContainerNode(n)
      ? new Set<string>([n.id, ...containerDescendantIds(nodes, n.id)])
      : null;
    let target: { id: string; rect: { x1: number; y1: number; x2: number; y2: number } } | undefined;
    let targetDepth = -1;
    for (const entry of containerRects) {
      if (forbiddenTargetIds?.has(entry.id)) continue;
      if (!pointInRect(entry.rect, n.position)) continue;
      // 跨族容器不得嵌套(parent 是裸 idx,E 容器表按能流分四张,见 model.containerKindFamily)
      if (!containerCanNest(byId.get(entry.id)?.kind ?? "", n.kind)) {
        crossFamilyBlocked.push(id);
        continue;
      }
      const depth = containerDepth(entry.id);
      if (depth > targetDepth) {
        target = entry;
        targetDepth = depth;
      }
    }
    if (altKey) {
      if (!target) continue;
      membershipChanges.push({ nodeId: id, containerId: target.id });
      enterContainerId = target.id;
      continue;
    }
    // 排斥只对「本批操作之外的**已有**容器」生效:目标容器是本批**新增**的(容器与设备同批落地:
    // 整组粘贴 / SVG 导入整模型重建)时,设备落进它是同批重建而非「外来设备误落」,排斥会破坏导入保真
    // (容器恒空、成员被弹飞),此时回退「落点入组」。
    // 判定键是**新增**容器而非 movedIds:多选拖动与批量布局里容器本身也在移动集内,按移动集豁免
    // 会让设备落进这些既有容器时不排斥(spec:非 Alt 落入 = 排斥)。
    if (target && (!repelNonMembers || addedContainerIdSet.has(target.id))) {
      membershipChanges.push({ nodeId: id, containerId: target.id });
      enterContainerId = target.id;
      continue;
    }
    // 容器不参与自动排斥:排斥只产出容器自身的位置补丁,不会带走它的子树(见 containerMembershipEligible)
    if (isContainerNode(n)) continue;
    // 图中无容器 → 无排斥可言:先短路再算包围盒(包围盒比中心点贵,且异常节点算不出)
    if (!repelNonMembers || containerRects.length === 0) continue;
    // 排斥:线路穿容器是常态,与 ejectOutsiders 同一豁免谓词(否则拖动一条线路会被整体弹出框外)。
    // 容器与静态图元已由上方分支排除,此处复用谓词只是「线路」那一条命中。
    if (!containerMembershipEligible(n)) continue;
    // 排斥口径 = 包围盒间距(与 ejectOutsiders 同源):中心在框内,或本体与框的间隙 < CONTAINER_CLEARANCE → 都弹
    const bounds = calculateNodeVisualBounds(n);
    const repelTarget = target ?? containerRects.find((entry) => withinClearance(bounds, entry.rect));
    if (!repelTarget) continue;
    const pushed = pushBoundsOutOfRect(bounds, n.position, repelTarget.rect);
    if (pushed) repelPatches.push({ nodeId: id, position: pushed });
  }
  return {
    membershipChanges: dropCyclicMembershipChanges(nodes, membershipChanges),
    enterContainerId,
    exitContainerId,
    repelPatches,
    crossFamilyBlocked,
  };
}

/**
 * 剔除会成环的归属变更:本批多节点同时换父(如拖选两个容器互换位置)可能让 A→B 与 B→A 同时成立。
 * 按判定顺序依次落定,后者看到前者已写入的临时父链即判环并丢弃 —— 结果稳定可复现,不产生脏 containerId。
 */
function dropCyclicMembershipChanges(
  nodes: ModelNode[],
  changes: MembershipDecision["membershipChanges"]
): MembershipDecision["membershipChanges"] {
  if (changes.length <= 1) return changes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const pendingParentById = new Map<string, string | undefined>();
  const kept: MembershipDecision["membershipChanges"] = [];
  for (const change of changes) {
    const seen = new Set<string>([change.nodeId]);
    let cursor = change.containerId;
    let cyclic = false;
    while (cursor) {
      if (seen.has(cursor)) {
        cyclic = true;
        break;
      }
      seen.add(cursor);
      cursor = pendingParentById.has(cursor) ? pendingParentById.get(cursor) : byId.get(cursor)?.containerId;
    }
    if (cyclic) continue;
    pendingParentById.set(change.nodeId, change.containerId);
    kept.push(change);
  }
  return kept;
}

/**
 * 拖动整组(递归):拖动集合含容器时把该容器**全部后代**(子容器、端点容器、设备)一并纳入,
 * 容器在前、后代按 nodes 顺序,使子树随容器一起平移(相对位置不变),其连线也随拖动进入候选集。
 * 拖动集合里没有容器(或无成员)时**原样返回**(同一引用),调用方无需判空。
 */
export function containerMoveSet(nodes: ModelNode[], draggedIds: string[]): string[] {
  const original = new Set(draggedIds);
  const dragged = new Set(original);
  if (!nodes.some((n) => isContainerNode(n) && dragged.has(n.id))) return draggedIds;
  // 递归展开:反复并入「父已在集合里」的节点(深度无上限;环路因 id 已入集合而终止)
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of nodes) {
      if (dragged.has(n.id) || !n.containerId || !dragged.has(n.containerId)) continue;
      dragged.add(n.id);
      grew = true;
    }
  }
  const added = nodes.filter((n) => dragged.has(n.id) && !original.has(n.id)).map((n) => n.id);
  return added.length === 0 ? draggedIds : [...draggedIds, ...added];
}

/** @deprecated 旧名,委托 containerMoveSet(保留既有调用点) */
export function containerDragGroup(nodes: ModelNode[], draggedIds: string[]): string[] {
  return containerMoveSet(nodes, draggedIds);
}

/** 面板下拉统一标签:`名称 (idx)`;idx 为空时只用名称 */
function containerOptionLabel(n: ModelNode): string {
  const idx = String(n.params?.idx ?? "").trim();
  const name = String(n.name ?? "");
  return idx ? `${name} (${idx})` : name;
}

/**
 * 「所属容器」下拉:首项 = 无容器,其余为容器节点(label 用 `名称 (idx)`)。
 * `forNodeId` 给出时剔除**自身与自身全部后代** —— 选它们会成环(容器装进自己的子容器)。
 */
export function containerSelectOptions(nodes: ModelNode[], forNodeId?: string): { label: string; value: string }[] {
  const forbidden = forNodeId ? new Set([forNodeId, ...containerDescendantIds(nodes, forNodeId)]) : null;
  // 跨族容器不入候选(与 judgeContainerMembership 同一判据,见 model.containerKindFamily)
  const forKind = forNodeId ? nodes.find((n) => n.id === forNodeId)?.kind : undefined;
  return [
    { label: "无(当前模板)", value: "" },
    ...nodes
      .filter((c) => isContainerNode(c) && !forbidden?.has(c.id))
      .filter((c) => !forKind || containerCanNest(c.kind, forKind))
      .map((c) => ({ label: containerOptionLabel(c), value: c.id })),
  ];
}

/** 「绑定到设备」下拉:候选 = 该容器的成员(容器自身不入候选) */
export function containerMemberOptions(nodes: ModelNode[], containerId: string): { label: string; value: string }[] {
  return nodes
    .filter((n) => n.containerId === containerId && !isContainerNode(n))
    .map((n) => ({ label: containerOptionLabel(n), value: n.id }));
}

/**
 * 拖动集合里的容器:它的尺寸/位置是用户拖角给的几何,**只扩不缩** ——
 * 现有尺寸已包住成员(不小于 fit 的尺寸)时原样保留,成员戳出才扩到刚好包住。
 * 为什么需要:拖动提交走全量 enforce,会把每个容器打回「成员包围盒 + padding」,
 * 手动放大的容器因此每次拖动后被缩回,并在 CONTAINER_MIN_SIZE 钳制下连带位移(fb10 实况:
 * 用户拖大的容器在拖动后被改回 180×112)。成员增删引起的重算不受影响(容器不在拖动集里)。
 */
function preserveDraggedContainerGeometry(container: ModelNode, members: ModelNode[]): ModelNode {
  const fitted = fitContainerToMembers(container, members);
  return fitted.size.width <= container.size.width && fitted.size.height <= container.size.height
    ? container
    : fitted;
}

/**
 * 「只扩不缩」的另一种形态(不按 Alt 拖容器内设备时用):容器矩形原地不动,
 * 只有成员视觉包围盒(含内侧留白)超出当前矩形时才把对应的边**向外扩** —— 不像 fitContainerToMembers
 * 那样把中心重排到成员包围盒(容器没被拖,矩形不该重新居中)。
 */
function growDraggedMemberContainerToMembers(container: ModelNode, members: ModelNode[]): ModelNode {
  const bounds = containerBoundsForMembers(members);
  if (!bounds) return container;
  const cur = containerRect(container);
  const x1 = Math.min(cur.x1, bounds.x);
  const y1 = Math.min(cur.y1, bounds.y);
  const x2 = Math.max(cur.x2, bounds.x + bounds.width);
  const y2 = Math.max(cur.y2, bounds.y + bounds.height);
  const width = Math.max(x2 - x1, CONTAINER_MIN_SIZE.width);
  const height = Math.max(y2 - y1, CONTAINER_MIN_SIZE.height);
  if (width === container.size.width && height === container.size.height) return container;
  return { ...container, position: { x: x1 + width / 2, y: y1 + height / 2 }, size: { width, height } };
}

/**
 * 归属变更后的统一出口:按当前 containerId **自底向上**重算每个容器的 position/size
 * (子容器先 fit,父容器再按子容器的最终矩形 fit —— 否则父容器包不住刚长大的子容器),
 * 并把它矩形内尚未归属的节点挤出界外(成员位置不变,故 patch 只含被挤出的节点)。
 * `preserveSizeIds` 中的容器走「只扩不缩」(见 preserveDraggedContainerGeometry);
 * `growOnlyIds` 中的容器走原地只扩不缩(见 growDraggedMemberContainerToMembers)。
 * 被挤出的节点若属于某个容器,该容器(及其祖先)会**再长一轮**把成员包回来 —— 成员让位后
 * 绝不能留在自己容器的框外(画布会按容器矩形裁剪,肉眼就是「设备消失」)。
 * ponytail: 容器互相重叠时各容器独立挤出,同一节点可能被两个容器各推一次(后写覆盖);真出现再说。
 */
export function enforceContainerMembership(
  nodes: ModelNode[],
  options: { preserveSizeIds?: Iterable<string>; growOnlyIds?: Iterable<string> } = {}
): MembershipDecision {
  const preserveIds = new Set(options.preserveSizeIds ?? []);
  const growOnlyIds = new Set(options.growOnlyIds ?? []);
  const containerUpdates: ModelNode[] = [];
  const patch: NodePositionPatch[] = [];
  // 一趟归并成员(逐容器 filter 是 O(容器数 × 节点数))与存活容器 id 集合(挤出共用,不逐容器重算);
  // 成员桶只按 containerId 归并 —— 悬空值指向的容器不在循环里,永远取不到该桶
  const owners = liveContainerIds(nodes);
  const membersByContainerId = new Map<string, ModelNode[]>();
  const kindById = new Map(nodes.map((n) => [n.id, n.kind]));
  // 跨族容器成员:断链而非当成员(E 容器表按能流分四张,父指针裸 idx 会指错行)
  const membershipChanges: MembershipDecision["membershipChanges"] = [];
  for (const n of nodes) {
    if (!n.containerId || n.containerId === n.id) continue; // 自指脏数据不算成员(与旧 filter 的 n.id !== c.id 同口径)
    const parentKind = kindById.get(n.containerId);
    if (parentKind !== undefined && !containerCanNest(parentKind, n.kind)) {
      membershipChanges.push({ nodeId: n.id, containerId: undefined });
      continue;
    }
    const bucket = membersByContainerId.get(n.containerId);
    if (bucket) bucket.push(n);
    else membersByContainerId.set(n.containerId, [n]);
  }
  const containers = nodes.filter(isContainerNode);
  // 后序:祖先链越长越先算(同深度保持 nodes 顺序 —— Array.prototype.sort 稳定)
  const depthById = new Map<string, number>();
  for (const c of containers) depthById.set(c.id, containerAncestors(nodes, c.id).length);
  const fittedById = new Map<string, ModelNode>();
  for (const c of [...containers].sort((a, b) => (depthById.get(b.id) ?? 0) - (depthById.get(a.id) ?? 0))) {
    const current = fittedById.get(c.id) ?? c;
    // 直接成员取**已重算**的子容器几何:父容器要包住子容器的最终矩形,而不是它的旧位置
    const members = (membersByContainerId.get(c.id) ?? []).map((m) => fittedById.get(m.id) ?? m);
    const fitted = growOnlyIds.has(c.id)
      ? growDraggedMemberContainerToMembers(current, members)
      : preserveIds.has(c.id)
        ? preserveDraggedContainerGeometry(current, members)
        : fitContainerToMembers(current, members);
    fittedById.set(c.id, fitted);
  }

  // 挤出按第一轮矩形算(各容器独立,不互相触发连锁)
  for (const c of containers) {
    const fitted = fittedById.get(c.id) ?? c;
    patch.push(...ejectOutsiders(fitted, nodes, owners));
  }
  // 被挤出的设备若**属于某个容器**，它的容器必须同步长大把它包回来 ——
  // 否则成员被推到框外，画布上会被容器裁剪掉（用户实况：容器 A 压进容器 B，
  // B 的成员让位到 A 外面，却仍在 B 框外 → 直接看不见）。
  // 只重算「被推节点的容器 + 它们的祖先」，避免整图重算；口径与第一轮一致（拖动中的容器只扩不缩）。
  if (patch.length > 0) {
    const pushedPositionById = new Map(patch.map((p) => [p.nodeId, p.position] as const));
    const nodesAfterPush = nodes.map((n) => {
      const pushed = pushedPositionById.get(n.id);
      return pushed ? { ...n, position: pushed } : n;
    });
    const refitIds = new Set<string>();
    for (const pushedId of pushedPositionById.keys()) {
      const ownerId = nodes.find((n) => n.id === pushedId)?.containerId;
      if (!ownerId || !fittedById.has(ownerId)) continue;
      refitIds.add(ownerId);
      for (const ancestorId of containerAncestors(nodesAfterPush, ownerId)) {
        if (fittedById.has(ancestorId)) refitIds.add(ancestorId);
      }
    }
    const afterPushById = new Map(nodesAfterPush.map((n) => [n.id, n] as const));
    for (const c of [...refitIds]
      .map((id) => containers.find((node) => node.id === id))
      .filter((node): node is ModelNode => Boolean(node))
      .sort((a, b) => (depthById.get(b.id) ?? 0) - (depthById.get(a.id) ?? 0))) {
      const current = fittedById.get(c.id) ?? c;
      const members = (membersByContainerId.get(c.id) ?? []).map((m) => {
        const pushed = afterPushById.get(m.id);
        return (pushed ? afterPushById.get(m.id) : fittedById.get(m.id)) ?? m;
      });
      const refitted = growOnlyIds.has(c.id)
        ? growDraggedMemberContainerToMembers(current, members)
        : preserveIds.has(c.id)
          ? preserveDraggedContainerGeometry(current, members)
          : fitContainerToMembers(current, members);
      fittedById.set(c.id, refitted);
    }
  }
  // 产出按 nodes 顺序:既有调用方(containerDecisionNodeUpdates / refitContainersOnly)按数组顺序提交
  for (const c of containers) {
    const fitted = fittedById.get(c.id) ?? c;
    containerUpdates.push(fitted);
  }
  return { patch, containerUpdates: inheritContainerTopologyCheck(nodes, containerUpdates), membershipChanges };
}

/**
 * 决策 → 可直接提交的节点更新列表:`patch`(被挤出的非成员)与 `containerUpdates`(容器重算)
 * **必须同时应用** —— 只应用 patch 会漏掉容器矩形,只应用 containerUpdates 会留下戳在框里的节点。
 */
export function containerDecisionNodeUpdates(nodes: ModelNode[], decision: MembershipDecision): ModelNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const updates = new Map<string, ModelNode>();
  for (const c of decision.containerUpdates) {
    updates.set(c.id, c);
  }
  for (const p of decision.patch) {
    // 被挤出的节点本身是容器时,第二轮 fit 已按「挤出后位置」算好它的 position/size;
    // 这里再用挤出前的位置覆盖会留下「新尺寸 + 旧位置」的自相矛盾记录
    if (updates.has(p.nodeId)) continue;
    const base = byId.get(p.nodeId);
    if (base) {
      updates.set(p.nodeId, { ...base, position: p.position });
    }
  }
  // 清除类归属变更(目前唯一来源:enforce 发现跨族容器嵌套 → 断链)必须在此落地 ——
  // 否则调用方只应用 patch/containerUpdates,跨族 containerId 会留在内存里(E 导出父指针指错行)。
  for (const change of decision.membershipChanges) {
    if (change.containerId) continue; // 写入类变更由调用方按自己的出口落地,本函数只管清除
    const base = updates.get(change.nodeId) ?? byId.get(change.nodeId);
    if (!base || !base.containerId) continue;
    const next = { ...base };
    delete next.containerId;
    updates.set(change.nodeId, next);
  }
  return [...updates.values()];
}

/**
 * 拖动结束的归属落地(纯函数,供画布拖动提交调用):
 * 判定 → 写/清 containerId → 离开者解绑原关口容器 → 容器重算 + 挤出非成员。
 * 返回**需提交的节点更新**(变更集),调用方并入本次拖动提交,保持单一撤销单元。
 * - `nodes` 必须是**拖动后**的节点(容器与成员均取新位置):入组判定点 = 节点中心,排斥/挤出看视觉包围盒。
 * - `movedIds` 为本次真正拖动的节点(含跟随容器平移的成员);`grabbedIds` 为**用户抓住**的节点,
 *   判定只看抓取集:**跟随者不参与**(否则「拖容器 + Alt」会被判成整组移出),
 *   而「容器与成员同被选中 + Alt 拖成员」时该成员仍要移出(不能因容器同动而豁免)。
 * - 解绑用**原** nodes 判定(containerId 尚未改写),与移出/改归属同一出口。
 * - `repelNonMembers` 由拖动路径(鼠标 / 键盘)传 true:非 Alt 拖进来的非成员被弹到与容器矩形间隙 = CONTAINER_CLEARANCE。
 */
export function applyDragContainerMembership(args: {
  nodes: ModelNode[];
  movedIds: string[];
  /** 用户真正抓住的节点(拖容器扩组前的集合);缺省 = movedIds。仅用于剔除跟随者 */
  grabbedIds?: string[];
  altKey: boolean;
  /** 见 judgeContainerMembership:拖动路径传 true(非 Alt 落入容器 → 弹出而非移入) */
  repelNonMembers?: boolean;
  /** 见 judgeContainerMembership:本批新增的容器 id(整组粘贴 / SVG 导入整模型重建);拖动 / 布局不传 */
  addedContainerIds?: Iterable<string>;
}): { updates: ModelNode[]; enterContainerId?: string; exitContainerId?: string; crossFamilyBlocked?: string[] } {
  const { nodes, movedIds, grabbedIds, altKey, repelNonMembers, addedContainerIds } = args;
  const movedIdSet = new Set(movedIds);
  const grabbed = grabbedIds ? new Set(grabbedIds) : null;
  const judgeIds = grabbed ? movedIds.filter((id) => grabbed.has(id)) : movedIds;
  const { membershipChanges, enterContainerId, exitContainerId, repelPatches, crossFamilyBlocked } = judgeContainerMembership({
    nodes,
    movedIds: judgeIds,
    altKey,
    repelNonMembers,
    addedContainerIds,
  });
  const changeById = new Map(membershipChanges.map((c) => [c.nodeId, c]));
  const changed = new Map<string, ModelNode>();
  const unboundById = new Map(
    clearGatewayBindingForLeavingMembers(
      nodes,
      membershipChanges.filter((c) => !c.containerId).map((c) => c.nodeId),
      undefined
    ).map((n) => [n.id, n])
  );
  for (const [id, n] of unboundById) changed.set(id, n);
  const tagged = membershipChanges.length === 0 ? nodes : nodes.map((n) => {
    const change = changeById.get(n.id);
    if (!change) return n;
    const next = { ...n };
    if (change.containerId) next.containerId = change.containerId;
    else delete next.containerId;
    changed.set(n.id, next);
    return next;
  });
  // 排斥先落位、再跑 enforce:反过来的话容器重算会把「刚弹到框外」的节点当框内非成员二次挤出(位移不可预期);
  // 且先落位后 enforce 才能保证最终状态满足「容器矩形内无非成员」不变量
  const repelById = new Map(repelPatches.map((p) => [p.nodeId, p]));
  const placed = repelById.size === 0 ? tagged : tagged.map((n) => {
    const p = repelById.get(n.id);
    if (!p) return n;
    const next = { ...n, position: p.position };
    changed.set(n.id, next);
    return next;
  });
  const withUnbind = unboundById.size === 0 ? placed : placed.map((n) => unboundById.get(n.id) ?? n);
  // 拖母线 → 先把同容器被压住的成员设备挤开,再跑 enforce(容器会 fit 到新的成员包围盒)
  const busPushed = pushSameContainerMembersAsideForBuses(withUnbind, movedIdSet);
  const withBusPush = busPushed.size === 0 ? withUnbind : withUnbind.map((n) => busPushed.get(n.id) ?? n);
  for (const n of busPushed.values()) changed.set(n.id, n);
  // 本次被拖动的容器:**只扩不缩** —— 用户手动尺寸(拖角)不被拖动提交打回成员包围盒
  const draggedContainerIds = withBusPush.filter((n) => isContainerNode(n) && movedIdSet.has(n.id)).map((n) => n.id);
  // 不按 Alt 拖容器内的设备(归属不变):它所属的容器同样只扩不缩 —— 拖设备不该把容器打回成员包围盒
  const draggedMemberContainerIds = altKey
    ? []
    : withBusPush.filter((n) => movedIdSet.has(n.id) && !isContainerNode(n) && n.containerId
      && !draggedContainerIds.includes(n.containerId))
      .map((n) => n.containerId as string);
  const preserveSizeIds = draggedContainerIds;
  const decision = enforceContainerMembership(withBusPush, { preserveSizeIds, growOnlyIds: draggedMemberContainerIds });
  for (const upd of containerDecisionNodeUpdates(withBusPush, decision)) {
    changed.set(upd.id, upd);
  }
  return { updates: [...changed.values()], enterContainerId, exitContainerId, crossFamilyBlocked };
}

/**
 * 新增/移动节点并入图后的归属落地出口(粘贴、模板落点、图元库放置、程序化加图元、SVG 导入共用):
 * 判定 → 解绑 → 容器重算 + 挤出。返回**完整**节点数组。
 * 与拖动同口径传 `repelNonMembers`(落进**已有**容器 → 弹回框外,不写归属);
 * 容器与设备同批新增时判定侧自动回退「落点入组」(整组粘贴 / SVG 导入整模型重建,见 judgeContainerMembership)。
 * `movedIds` 为本次新增/移动的节点(入组看节点中心,排斥看视觉包围盒)。
 * 注意:原引用短路只在「图中无容器」时成立 —— 有容器时 enforce 恒产出容器重算更新(即便几何未变),
 * 故本函数不是廉价判空,不要拿返回值引用相等当「无变化」用。
 */
export function commitContainerMembership(nodes: ModelNode[], movedIds: string[]): ModelNode[] {
  if (movedIds.length === 0 || nodes.length === 0) {
    return nodes;
  }
  // 本批新增的容器 = 本批并入节点里的容器:该出口的语义就是「新增/移动节点并入图」,
  // 故 movedIds 中的容器一律是刚落地的(粘贴 / 模板落点 / SVG 导入整模型重建),落进它们算重建而非外来误落。
  // 拖动 / 布局不走本出口,它们的容器是既有容器 → 无豁免、照常排斥。
  const movedIdSet = new Set(movedIds);
  const addedContainerIds = nodes.filter((node) => movedIdSet.has(node.id) && isContainerNode(node)).map((node) => node.id);
  // 入图即归一:并入的容器把遗留 scale 折算进 size —— 粘贴源可能是**存量存盘记录**(未经加载路径归一),
  // 不折叠则会带着 scale 入图,又回到「渲染矩形 ≠ eject/入组所用矩形」。
  // 无并入容器时保持原引用(本出口的「无容器短路」契约:引用相等即无变化)
  const inboundNodes = addedContainerIds.length === 0
    ? nodes
    : nodes.map((node) => (movedIdSet.has(node.id) ? normalizeInboundContainerNode(node) : node));
  const { updates } = applyDragContainerMembership({
    nodes: inboundNodes,
    movedIds,
    altKey: false,
    repelNonMembers: true,
    addedContainerIds
  });
  return withNodeUpdates(inboundNodes, updates);
}

/**
 * 面板改「所属容器」的纯计算:写入/清除 containerId(节点平级字段,不入 params),
 * 并给出需一并提交的节点更新(容器矩形重算 + 被挤出的非成员)。
 * changed=false 时无需提交(目标缺失或归属未变)。
 */
export function containerMembershipCommit(
  nodes: ModelNode[],
  nodeId: string,
  containerId: string | undefined
): { changed: boolean; updates: ModelNode[] } {
  const target = nodes.find((n) => n.id === nodeId);
  if (!target || (target.containerId ?? "") === (containerId ?? "")) {
    return { changed: false, updates: [] };
  }
  // 目标必须是存活容器,且不得是自身/自身后代(容器装进自己的子容器会成环 —— 面板不能绕过这条)
  if (containerId) {
    const owner = nodes.find((n) => n.id === containerId);
    if (!owner || !isContainerNode(owner) || containerId === nodeId || containerContains(nodes, nodeId, containerId)) {
      return { changed: false, updates: [] };
    }
    // 跨族容器嵌套非法(见 model.containerKindFamily):面板下拉已过滤,这里兜程序化调用
    if (!containerCanNest(owner.kind, target.kind)) {
      return { changed: false, updates: [] };
    }
  }
  const moved = { ...target };
  if (containerId) {
    moved.containerId = containerId;
  } else {
    delete moved.containerId;
  }
  // 离开原容器的解绑走同一出口(清空归属 = 移出,改归属 = 换目标):面板路径与右键路径不得分叉
  const unboundById = new Map(
    clearGatewayBindingForLeavingMembers(nodes, [nodeId], containerId).map((n) => [n.id, n])
  );
  const nextNodes = nodes.map((n) => (n.id === nodeId ? moved : (unboundById.get(n.id) ?? n)));
  return { changed: true, updates: [moved, ...containerDecisionNodeUpdates(nextNodes, enforceContainerMembership(nextNodes))] };
}

/** 容器 kind → 中文默认名基(派生自内置库 label,单源;不落库的 kind 兜底为 kind 本身) */
export const CONTAINER_KIND_LABELS: Record<string, string> = Object.fromEntries(
  [...CONTAINER_KINDS, ...LEGACY_CONTAINER_KINDS].map((kind) => [kind, DEVICE_LIBRARY_BY_KIND.get(kind)?.label ?? kind])
);

function sameContainerKindFamily(left: string, right: string): boolean {
  if (left === right) return true;
  return (left === "ac-endpoint-container" && left !== right && LEGACY_CONTAINER_KINDS.includes(right as (typeof LEGACY_CONTAINER_KINDS)[number])) ||
    (right === "ac-endpoint-container" && LEGACY_CONTAINER_KINDS.includes(left as (typeof LEGACY_CONTAINER_KINDS)[number]));
}

/** 新建容器默认名:「中文名 + 同类型计数 + 1」(如画布已有 2 个虚拟电厂 → 虚拟电厂3) */
export function defaultContainerName(kind: DeviceKind, existing: ModelNode[]): string {
  const label = CONTAINER_KIND_LABELS[kind] ?? kind;
  const count = existing.filter((n) => sameContainerKindFamily(n.kind, kind)).length;
  return `${label}${count + 1}`;
}

/** 新建容器弹窗的类型选项(value/label 与图元库 label 单源,不另拷一份中文名) */
export function containerKindOptions(): { value: DeviceKind; label: string }[] {
  return CONTAINER_KINDS.map((kind) => ({ value: kind, label: CONTAINER_KIND_LABELS[kind] ?? kind }));
}

/**
 * 【添加到容器】名称下拉的候选:该类型的**已有容器**(label 用 `名称 (idx)` 与面板其它下拉同源,
 * value = 容器 id;选中即加入该容器,不新建)。输入清单以外的名字 = 新建该类型容器。
 */
export function containerNameOptions(kind: DeviceKind, nodes: ModelNode[]): { label: string; value: string }[] {
  return nodes
    .filter((n) => sameContainerKindFamily(n.kind, kind) && isContainerNode(n))
    .map((c) => ({ label: containerOptionLabel(c), value: c.id }));
}

/** 弹窗草稿:名称下拉的取值决定提交口径 —— `containerId` 非空 = 加入该容器;否则按 `name` 新建 */
export type ContainerDraft = { kind: DeviceKind; name: string; containerId: string };

/**
 * 【添加到容器】弹窗「选类型」的唯一出口(也用作弹窗初值):kind + 名称下拉值**一起**换。
 * 该类型已有容器 → 优先选中第一个(加入它,保留旧弹窗「有容器时默认加到第一个」的行为);
 * 无 → 名称预填该类型默认名(切类型后显示与落库同名,可直接点确定创建)。
 * 名称框是受控的,显示值必须经此出口取得 —— 只改 kind 不改名(或命令式改 DOM)会让
 * 显示停在旧默认名、落库却是新默认名,界面与数据分叉;不清 containerId 则会切类型后仍加入旧类型的容器。
 */
export function containerKindSwitch(kind: DeviceKind, existing: ModelNode[]): ContainerDraft {
  const first = existing.find((n) => sameContainerKindFamily(n.kind, kind) && isContainerNode(n));
  return first
    ? { kind, name: String(first.name ?? ""), containerId: String(first.id) }
    : { kind, name: defaultContainerName(kind, existing), containerId: "" };
}

/**
 * 名称下拉「选中某项」的唯一出口:value 命中已有容器 id → 加入该容器(name 同步为该容器名,
 * 便于提交兜底);否则视为用户新输入的名字 → 新建该类型容器。
 */
export function containerNamePick(value: string, kind: DeviceKind, nodes: ModelNode[]): ContainerDraft {
  const hit = nodes.find((n) => n.id === value && isContainerNode(n));
  return hit
    ? { kind, name: String(hit.name ?? ""), containerId: String(hit.id) }
    : { kind, name: value, containerId: "" };
}

/**
 * 名称下拉「输入」出口:非空输入即视为新名并清空已选容器 —— 直接点确定也按新名新建,
 * 不必先点下拉里的「新建」项(否则输入会静默丢弃、落库回默认名)。选中已有容器则走 containerNamePick 复位。
 */
export function containerNameSearch(value: string, draft: ContainerDraft): ContainerDraft {
  const name = value.trim();
  return name ? { ...draft, name, containerId: "" } : draft;
}

/**
 * 新建容器节点(纯函数):位置/尺寸 = 包围成员 + padding(中心锚定),params.idx 由调用方
 * 以 assignPermanentDeviceIndex 同源分配器给出。复用 fitContainerToMembers 保证
 * 与拖动后的容器重算同一条几何口径;无成员时收缩到最小尺寸。
 */
export function buildNewContainer(kind: DeviceKind, name: string, members: ModelNode[], nextIdx: string): ModelNode {
  const base = createDefaultNode(kind, { x: 0, y: 0 });
  const fitted = fitContainerToMembers({ ...base, name }, members);
  return { ...fitted, params: { ...fitted.params, idx: nextIdx } };
}

// ─── 右键菜单:选中口径(菜单可见性与工厂提交共用同一来源) ─────────────────

/**
 * 选中里可作为成员的 id(容器/端点容器现在也可作成员 —— 多层嵌套);仍是容器的【添加到容器】用之。
 * 不在此剔除「会成环的组合」:那是提交侧(applyAddToContainer / containerMembershipCommit)的判断,
 * 菜单可见性只关心「有没有可加的东西」。
 */
export function containerMemberIdsFromSelection(nodes: ModelNode[], selectedIds: string[]): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return selectedIds.filter((id) => Boolean(byId.get(id)));
}

/** 选中里已归属某容器的成员 id;【移出容器】用之 */
export function containerAssignedIdsFromSelection(nodes: ModelNode[], selectedIds: string[]): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return selectedIds.filter((id) => Boolean(byId.get(id)?.containerId));
}

/** 把节点更新列表并回节点数组(同 id 覆盖),新增节点则忽略,空更新返回原数组(零分配)。归属入口提交后取「新图」喂量测归一化时复用 */
export function withNodeUpdates(nodes: ModelNode[], updates: ModelNode[]): ModelNode[] {
  if (updates.length === 0) return nodes;
  const byId = new Map(updates.map((n) => [n.id, n]));
  return nodes.map((n) => byId.get(n.id) ?? n);
}

/**
 * 本次「成员离开」会解绑的容器(其绑定设备正是离开者,且该设备仍是本容器成员)。
 * 移出(去无容器)、改归属(去别的容器)、删除绑定设备三条路径共用,防「改归属后原容器留下悬空 bound_device_id」。
 * 判定必须用**原** nodes:成员改归属时 containerId 已被改写,拿新数组判会漏。
 * toContainerId === 原容器 id 表示没离开;绑定的是别的设备、或该设备本就不是本容器成员 → 不误伤。
 * **不判 `is_gateway`**:绑定字段残留(关过口又关了、或老数据留下的值)同样要清 ——
 * 留着它 E 导出会把 bound_device_idx 写成指向容器外设备的跨段引用(见 model-eexport 的 ACContainer 段)。
 * 「开着口」只用来决定弹不弹提示(见 containerGatewayUnbindNotice)。
 */
function gatewayContainersUnboundByLeaving(
  nodes: ModelNode[],
  leavingIds: Iterable<string>,
  toContainerId: string | undefined
): ModelNode[] {
  const leaving = new Set(leavingIds);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: ModelNode[] = [];
  for (const c of nodes) {
    if (!isContainerNode(c)) continue;
    const bound = String(c.params?.bound_device_id ?? "");
    if (!leaving.has(bound) || toContainerId === c.id) continue;
    if (byId.get(bound)?.containerId !== c.id) continue;
    out.push(c);
  }
  return out;
}

/**
 * 成员离开原容器的统一落笔:命中 gatewayContainersUnboundByLeaving 的容器清空绑定 + 关关口。
 * 本函数只写 params;容器量测组的删除由调用方(移出/改归属/删除/Alt 拖出各工厂)随归一化出口收敛。
 */
function clearGatewayBindingForLeavingMembers(
  nodes: ModelNode[],
  leavingIds: Iterable<string>,
  toContainerId: string | undefined
): ModelNode[] {
  return gatewayContainersUnboundByLeaving(nodes, leavingIds, toContainerId).map(stripContainerGatewayBinding);
}

/**
 * 「自动解绑 + 关关口」的提示文案(移出容器 / 面板改归属 / 删除绑定设备 / Alt 拖出四条路径共用):
 * 本次离开或消失的成员里若有某**开着**关口的绑定设备,即返回提示;否则 null。
 * 判定与解绑同源(同走 gatewayContainersUnboundByLeaving),**再叠一道 `is_gateway === "1"`** ——
 * 清绑定是数据卫生(见上),但只有真开过口的容器才该弹「关口已关闭」(绑定字段残留的容器弹这句是谎报)。
 * 名称取**解绑前**图里的设备名。
 */
export function containerGatewayUnbindNotice(
  nodes: ModelNode[],
  leavingIds: Iterable<string>,
  toContainerId?: string
): string | null {
  const unbound = gatewayContainersUnboundByLeaving(nodes, leavingIds, toContainerId)
    .filter((c) => c.params?.is_gateway === "1");
  if (unbound.length === 0) return null;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const names = unbound.map((c) => byId.get(String(c.params.bound_device_id ?? ""))?.name ?? "");
  return `已解绑关口设备 ${names.join("、")}，关口已关闭`;
}

/** 全部成员已在目标容器内(且容器已存在)→ 提交无意义,对齐 containerMembershipCommit 的 changed=false 短路 */
export function containerAddIsNoop(nodes: ModelNode[], containerId: string, memberIds: string[]): boolean {
  if (!nodes.some((n) => n.id === containerId)) {
    return false; // 新容器必然有变化
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return memberIds.every((id) => byId.get(id)?.containerId === containerId);
}

/**
 * 添加到容器:成员打 containerId,并整体重算容器几何(容器矩形 + 挤出非成员)。
 * container 不在 nodes 中时插到末尾(新建);返回**完整** nextNodes(含新容器),供 setGraphArrays 提交。
 * 成员已在别的容器 → 视作改归属,用 enforceContainerMembership 一并收缩原容器。
 */
export function applyAddToContainer(nodes: ModelNode[], container: ModelNode, memberIds: string[]): ModelNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n])); // 一次索引:逐成员 find 是 O(m×N)
  const members = new Set(memberIds.filter((id) => {
    const n = byId.get(id);
    // 目标是自己(自指)或自己内部的后代(容器装进自己的子容器)会成环;其余(含其它容器)都可作成员
    if (!n || id === container.id || containerContains(nodes, id, container.id)) return false;
    // 但容器成员须同族(跨族父指针裸 idx 会指错 E 容器表,见 model.containerKindFamily),设备不受限
    return containerCanNest(container.kind, n.kind);
  }));
  // 改归属:离开原容器的成员先按统一规则解绑原关口容器(与移出同一出口)
  const unboundById = new Map(
    clearGatewayBindingForLeavingMembers(nodes, members, container.id).map((n) => [n.id, n])
  );
  const withBindings = nodes.map((n) => unboundById.get(n.id) ?? n);
  const base = byId.has(container.id)
    ? withBindings.map((n) => (n.id === container.id ? container : n))
    : [...withBindings, container];
  const tagged = base.map((n) =>
    members.has(n.id) ? { ...n, containerId: container.id } : n
  );
  return withNodeUpdates(tagged, containerDecisionNodeUpdates(tagged, enforceContainerMembership(tagged)));
}

/**
 * 移出容器:清成员 containerId;若某关口容器的绑定设备正是被移出者,一并解绑 + 关关口
 * (容器量测组同步由调用方随归一化出口收敛)。
 * 返回**变更节点**(成员 + 解绑的容器 + 重算后的容器矩形与被挤出的非成员),供 patchGraphNodes 单次提交。
 */
export function applyRemoveFromContainer(nodes: ModelNode[], memberIds: string[]): ModelNode[] {
  const leaving = new Set(memberIds.filter((id) => nodes.some((n) => n.id === id && n.containerId)));
  const changed = new Map<string, ModelNode>();
  const cleared = nodes.map((n) => {
    if (!leaving.has(n.id)) return n;
    const moved = { ...n };
    delete moved.containerId;
    changed.set(n.id, moved);
    return moved;
  });
  const unboundById = new Map(
    clearGatewayBindingForLeavingMembers(nodes, leaving, undefined).map((n) => [n.id, n])
  );
  const unbound = cleared.map((n) => {
    const next = unboundById.get(n.id);
    if (!next) return n;
    changed.set(n.id, next);
    return next;
  });
  for (const upd of containerDecisionNodeUpdates(unbound, enforceContainerMembership(unbound))) {
    changed.set(upd.id, upd); // 容器重算覆盖(解绑后的 params 已随容器节点带过来)
  }
  return [...changed.values()];
}

/**
 * 半程 enforce:只重算容器几何(成员增删后收缩/扩展),**不挤出**非成员。
 * 删除类路径(删节点/剪切/删图层/control)专用 —— 这些路径上「刚散出的成员」就落在容器矩形附近,
 * 全量 enforce 会把它们顺手推出框外,而口径是「成员散出后保留原位」。
 * 与变换/resize 路径相对(见 refitContainersAfterTransform:那里挤出正是要的效果)。
 */
function refitContainersOnly(nodes: ModelNode[]): ModelNode[] {
  return enforceContainerMembership(nodes).containerUpdates;
}

/**
 * 变换(旋转/缩放/resize)提交后的容器收尾(**完整口径**):重算容器几何 + 挤出非成员。
 * 重算:旋转/缩放会改视觉包围盒,不重算则容器矩形停在旧几何上,直到下一次任意 enforce 才自愈。
 * 挤出:变换改的就是几何,放大后圈进的非成员必须推开 —— 否则「容器矩形内无非成员」不变量被破坏
 * (用户手动拖角放大容器圈入邻居设备即此;fb11 前此处走半程,故无排斥)。
 * 删除类路径不走本出口(那里走半程 refitContainersOnly,散出成员保留原位)。
 * - `transformedIds` 中的容器自身走「只扩不缩」(preserveSizeIds):手动尺寸(拖角 resize)不被
 *   成员包围盒打回,成员戳出才扩到刚好包住(与拖动集合同口径,见 preserveDraggedContainerGeometry)。
 * - 只产出**确有变化**的容器(逐值比较)与被挤出的非成员:交互提交路径不并入空补丁。
 */
export function refitContainersAfterTransform(nodes: ModelNode[], transformedIds: Iterable<string>): ModelNode[] {
  const transformed = new Set(transformedIds);
  const preserveSizeIds = nodes.filter((n) => transformed.has(n.id) && isContainerNode(n)).map((n) => n.id);
  const decision = enforceContainerMembership(nodes, { preserveSizeIds });
  // 「无变化不产出空补丁」契约先行过滤,再交容器决策出口并回节点(见 containerDecisionNodeUpdates)
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return containerDecisionNodeUpdates(nodes, {
    ...decision,
    containerUpdates: decision.containerUpdates.filter((fitted) => {
      const current = byId.get(fitted.id);
      return Boolean(current) && (
        current!.position.x !== fitted.position.x ||
        current!.position.y !== fitted.position.y ||
        current!.size.width !== fitted.size.width ||
        current!.size.height !== fitted.size.height
      );
    }),
  });
}

// ─── 删除容器收尾:成员归属不悬空 ─────────────────────────────────────────────
// 两种删除口径(见 containerDeletionPlan):
//   cascade = 连嵌套内容一起删(容器 + 全部后代);promote = 只删选中的容器,直接把子节点提升到外层
// (子节点的 containerId 改指被删容器的父容器;无父则清空 —— 即 containerDeletionFinalize 的既有口径)。
// 无论哪种,存活的容器都不得留悬空 containerId:不清会随保存持久化,并被 liveContainerIds 之外的旧真值判断静默豁免。

/**
 * 删除确认文案:删除集内**有存活成员**的容器逐个列出;无需确认(无成员 / 成员同批删除 / 未删容器)时返回 null。
 * 成员与容器同批删除 → 成员随容器一起删,不存在「散出」,故不计入。
 * 文案点出两种口径(级联删除 / 提升到外层),具体怎么删由调用方选择后走 containerDeletionPlan。
 */
export function containerDeletionWarning(nodes: ModelNode[], deletedIds: Iterable<string>): string | null {
  const deleting = new Set(deletedIds);
  // 成员数一趟归并(逐容器 filter 是 O(容器数 × 节点数));同批被删的成员与自指脏数据不计
  const scatteredByContainerId = new Map<string, number>();
  for (const n of nodes) {
    if (!n.containerId || n.id === n.containerId || deleting.has(n.id)) continue;
    scatteredByContainerId.set(n.containerId, (scatteredByContainerId.get(n.containerId) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const c of nodes) {
    if (!deleting.has(c.id) || !isContainerNode(c)) continue;
    const scattered = scatteredByContainerId.get(c.id) ?? 0;
    if (scattered === 0) continue;
    parts.push(`容器「${String(c.name ?? "")}」内有 ${scattered} 个成员`);
  }
  if (parts.length === 0) return null;
  return `${parts.join("；")}，删除时可选「级联删除」（连同内部图元一并删除）或「提升到外层」（成员保留）。请选择：`;
}

export type ContainerDeletionMode = "cascade" | "promote";

/**
 * 删除路径共用的「成员归属修补」:**父容器在被删集合里**的存活节点 → 更新后的节点。
 * 两个口径只差提升目标:`nextParentId` 返回 undefined = 清空归属(删除收尾),
 * 返回祖父容器 id = 提升到外层(containerDeletionPlan 的 promote)。
 * 父不是容器(脏数据)的节点不动 —— 它的归属本就无效,留给 sanitizeContainerLinks 清。
 */
function containerMemberLinkUpdates(
  nodes: ModelNode[],
  deleting: ReadonlySet<string>,
  nextParentId: (child: ModelNode, parent: ModelNode) => string | undefined
): ModelNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const out: ModelNode[] = [];
  for (const n of nodes) {
    if (deleting.has(n.id) || !n.containerId || !deleting.has(n.containerId)) continue;
    const parent = byId.get(n.containerId);
    if (!parent || !isContainerNode(parent)) continue;
    const next = { ...n };
    const promoted = nextParentId(n, parent);
    if (promoted) next.containerId = promoted;
    else delete next.containerId;
    out.push(next);
  }
  return out;
}

/**
 * 删除容器的两种口径(纯计算,供删除确认对话框二选一):
 * - `cascade`:删除集 = 选中项 + 其**全部后代**(子容器、端点容器、容器内设备),一个不留;
 *   返回的 deletedIds 直接传给既有的删除提交与 `finalizeContainerAfterNodeDeletion` 即可。
 * - `promote`:删除集 = 仅选中项;被删容器的**直接子节点**改指祖父容器(无祖父则清空归属),
 *   即 nodeUpdates 需随删除一并提交。深层子容器一并保留它们的后代(链不受影响)。
 * 两种口径都只返回"该怎么删",不落盘;未选中的容器一律不动。
 */
export function containerDeletionPlan(
  nodes: ModelNode[],
  rootIds: Iterable<string>,
  mode: ContainerDeletionMode
): { deletedIds: string[]; nodeUpdates: ModelNode[] } {
  const roots = new Set([...rootIds].filter((id) => nodes.some((n) => n.id === id)));
  if (roots.size === 0) return { deletedIds: [], nodeUpdates: [] };
  const deleting = new Set<string>(roots);
  if (mode === "cascade") {
    for (const id of roots) {
      if (!nodes.some((n) => n.id === id && isContainerNode(n))) continue;
      for (const descendantId of containerDescendantIds(nodes, id)) deleting.add(descendantId);
    }
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // 提升目标必须是**存活容器**:父的父既可能也在被删集合里,也可能是脏数据指到设备上
  const nodeUpdates = containerMemberLinkUpdates(nodes, deleting, (_child, parent) => {
    const grandParent = parent.containerId ? byId.get(parent.containerId) : undefined;
    return grandParent && !deleting.has(grandParent.id) && isContainerNode(grandParent) ? grandParent.id : undefined;
  });
  // deletedIds 按 nodes 顺序(稳定、与提交顺序一致),不在 nodes 里的 id 丢弃
  return { deletedIds: nodes.filter((n) => deleting.has(n.id)).map((n) => n.id), nodeUpdates };
}

/**
 * 删除收尾(提升口径):被删容器的**直接**子节点清空 `containerId`(子节点本身与其后代保留)。
 * 嵌套时子容器被提升到最外层 —— 需要「提升到祖父容器」用 containerDeletionPlan 的 nodeUpdates。
 * 返回**需提交的存活节点更新**,供调用方并进本次删除提交(单一撤销单元)。
 * 删除集不含容器、或成员归属的是存活容器时返回空数组。
 * 注意喂进来的是**删除前**的 nodes —— 删除后容器已不在,无从反推谁曾是它的成员。
 */
export function containerDeletionFinalize(nodes: ModelNode[], deletedIds: Iterable<string>): ModelNode[] {
  const deleting = new Set(deletedIds);
  const deletedContainerIds = new Set(
    nodes.filter((n) => deleting.has(n.id) && isContainerNode(n)).map((n) => n.id)
  );
  if (deletedContainerIds.size === 0) return [];
  return containerMemberLinkUpdates(nodes, deleting, () => undefined);
}

/**
 * 删除类路径的**收尾单源**(界面删除 / 剪切 / 删图层 / control 删除共用):
 * ① 被删容器的成员清 `containerId`(成员保留)与「绑定设备被删 → 解绑 + 关关口」(两者都用**删除前**的图判定);
 * ② 成员被删/散出后容器几何重算收缩(半程 enforce,不挤出 —— 刚散出的成员保留原位)。
 * `preDeletionNodes` 必须是**删除前**的节点数组,`survivorNodes` 是删除后的图;返回可直接落盘的**完整**节点数组。
 */
export function finalizeContainerAfterNodeDeletion(
  preDeletionNodes: ModelNode[],
  survivorNodes: ModelNode[],
  deletedIds: Iterable<string>
): ModelNode[] {
  const deleted = [...deletedIds];
  const scattered = containerDeletionFinalize(preDeletionNodes, deleted);
  // 删除绑定设备 = 成员离开:原关口容器一并解绑 + 关关口(与移出/改归属同一出口)
  const unbound = clearGatewayBindingForLeavingMembers(preDeletionNodes, deleted, undefined);
  const surviving = withNodeUpdates(survivorNodes, [...scattered, ...unbound]);
  return withNodeUpdates(surviving, refitContainersOnly(surviving));
}
