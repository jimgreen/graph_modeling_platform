import { Suspense, createElement, lazy, memo, useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Input, InputNumber, Modal, Select, Tooltip } from "antd";
import { ELECTRIC_FLOW_ARROW_STYLES, ELECTRIC_FLOW_DEFAULTS, type ElectricFlowSettings } from "../model";
import { normalizeElectricFlowSettings } from "../export/electric-flow-markup";
import { MemoizedViewSection } from "./appViewRenderBoundary";
import { createNodeFromTemplate } from "../model-node-ops";
import { modelAssociationModelTypeForKind } from "../model";
import { MemoDeviceGlyph } from "../DeviceGlyph";
import {
  SPACE_NAME_DUPLICATE,
  createSpace,
  deleteSpace,
  exportSpaceArchive,
  importSpaceArchive,
  renameSpace,
  sanitizeSpaceFileName,
  type Space,
  type SpaceImportMode
} from "../spaceClient";
import { currentQiankunUser, filterSpacesForCurrentUser } from "../qiankunUserSpace";
import { startAppTour } from "../appTour";
import { getExportProgressState, saveLazyBlobFile, subscribeExportProgress, type SavedExportFile } from "../fileIO";
import { BookOpen, ChevronDown, Download, ExternalLink, FileCode2, FileText, Loader2, Menu, Moon, Palette, Pencil, Puzzle, Redo2, Send, Sparkles, Sun, Trash2, Undo2, Upload } from "lucide-react";
import { frontendPath } from "../config";
import { isInterfaceCustomizationVisible } from "../interfaceCustomization";
import { useRuntimeWsIndicatorSnapshot } from "../runtimeWsIndicatorStore";

function TopbarExportTriggerIcon() {
  const progress = useSyncExternalStore(subscribeExportProgress, getExportProgressState, getExportProgressState);
  return progress.active ? <Loader2 className="export-spin-icon" size={16}/> : <Download size={16}/>;
}

const SendModelDialog = lazy(() =>
  import("../SendModelDialog").then((module) => ({ default: module.SendModelDialog }))
);

const AiAssistantDialog = lazy(() =>
  import("../AiAssistantDialog").then((module) => ({ default: module.AiAssistantDialog }))
);

type AppTopbarProps = {
  scope: Record<string, any>;
  inputs: readonly unknown[];
};

// 即时 tooltip 包装：鼠标进入立刻显示，离开立刻消失（顶栏与画布底部「选中操作」组共用）。
// 带下拉菜单的按钮（aria-haspopup="menu"）tooltip 延迟 1s：悬浮第一眼看到的是菜单展开，
// tooltip 抢在菜单前面弹出来会显得「连击」，迟 1s 等菜单稳定后再提示。
const T = (title: string, child: React.ReactNode, extra?: Record<string, any>) => {
  const hasMenu = typeof child === "object" && child !== null && "props" in child && (child.props as Record<string, any>)?.["aria-haspopup"] === "menu";
  return (
    <Tooltip title={title} mouseEnterDelay={hasMenu ? 1 : 0} mouseLeaveDelay={0}>
      {child}
    </Tooltip>
  );
};

/**
 * 电流流水线外观设置弹窗：箭头样式（预设/大小/填充/轮廓色/轮廓宽）、流速、密度。
 *
 * **实时生效**：任何控件 onChange 都把「归一化后的完整设置」立即写入 scope
 * （setElectricFlowSettings 换对象引用 → 画布 memo 重渲染），确定/取消不回滚 ——
 * 用户要的是「弹窗中的修改实时反映到画布」；颜色输入的中间态（合法 CSS color）
 * 由 normalizeElectricFlowSettings 逐项兜底。
 */
function ElectricFlowSettingsDialog({ open, onClose, scope }: { open: boolean; onClose: () => void; scope: Record<string, any> }) {
  const [draft, setDraft] = useState<ElectricFlowSettings>({});
  const [previousOpen, setPreviousOpen] = useState(false);
  // 拖动偏移：标题行 mousedown 起拖，整个 Modal 面板随 transform 平移；关闭即复位。
  const dragOffsetRef = useRef({ x: 0, y: 0 });
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [dragTick, setDragTick] = useState(0);
  // 打开瞬间从 scope 快照一份草稿作为编辑起点（仅初始态；之后每次改动都即时落 scope）。
  if (open && !previousOpen) {
    setPreviousOpen(true);
    setDraft({ ...(scope.electricFlowSettings ?? {}) });
    dragOffsetRef.current = { x: 0, y: 0 };
  } else if (!open && previousOpen) {
    setPreviousOpen(false);
  }

  const current = { ...ELECTRIC_FLOW_DEFAULTS, ...draft };

  // 草稿变更 → 归一化 → 立即落 scope（实时生效）；非法中间值在 normalize 里逐项回落。
  const updateDraft = useCallback(
    (patch: ElectricFlowSettings) => {
      setDraft((d) => {
        const next = { ...d, ...patch };
        scope.setElectricFlowSettings(normalizeElectricFlowSettings(next));
        return next;
      });
    },
    [scope]
  );

  const onTitleMouseDown = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    // 只响应左键；文本选中/双击选词不参与拖动
    if (event.button !== 0) return;
    event.preventDefault();
    const panel = panelRef.current;
    if (!panel) return;
    const start = { x: event.clientX - dragOffsetRef.current.x, y: event.clientY - dragOffsetRef.current.y };
    const onMove = (moveEvent: MouseEvent) => {
      // 全屏 clamp：面板不许被拖出视口（留 0 容差，标题行始终可抓回）
      const rect = panel.getBoundingClientRect();
      const width = rect.width || panel.offsetWidth;
      const height = rect.height || panel.offsetHeight;
      const x = Math.min(Math.max(moveEvent.clientX - start.x, 16 - width), window.innerWidth - 16);
      const y = Math.min(Math.max(moveEvent.clientY - start.y, 0), window.innerHeight - 16);
      dragOffsetRef.current = { x, y };
      panel.style.transform = `translate(${x}px, ${y}px)`;
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDragTick((tick) => tick + 1);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, []);
  // dragTick 仅用于让重渲染读到最新 offset（transform 直接写在 DOM 上，不进 React 状态）
  void dragTick;

  return (
    <Modal
      open={open}
      title={
        <div
          style={{ cursor: "move", userSelect: "none", margin: "-8px -24px", padding: "8px 24px" }}
          onMouseDown={onTitleMouseDown}
          title="拖动此标题行可移动弹窗"
        >
          电流流水线设置
        </div>
      }
      okText="确定"
      cancelText="关闭"
      destroyOnHidden
      onOk={onClose}
      onCancel={onClose}
      modalRender={(node) => (
        <div
          ref={panelRef}
          style={{ transform: `translate(${dragOffsetRef.current.x}px, ${dragOffsetRef.current.y}px)` }}
        >
          {node}
        </div>
      )}
    >
      <div style={{ display: "grid", gridTemplateColumns: "88px 1fr", rowGap: 14, columnGap: 12, alignItems: "center" }}>
        <span style={{ textAlign: "right", color: "#475569" }}>箭头样式</span>
        <Select
          aria-label="电流流水线箭头样式预设"
          style={{ width: "100%" }}
          value={current.arrowStyleId}
          onChange={(value) => updateDraft({ arrowStyleId: value })}
          options={ELECTRIC_FLOW_ARROW_STYLES.map((style) => ({ value: style.id, label: style.label }))}
        />
        <span style={{ textAlign: "right", color: "#475569" }}>箭头大小</span>
        <InputNumber
          aria-label="电流流水线箭头大小（缩放系数）"
          min={0.5}
          max={3}
          step={0.1}
          style={{ width: "100%" }}
          value={current.arrowSize}
          onChange={(value) => updateDraft({ arrowSize: typeof value === "number" ? value : ELECTRIC_FLOW_DEFAULTS.arrowSize })}
        />
        <span style={{ textAlign: "right", color: "#475569" }}>箭头密度</span>
        <Select
          aria-label="电流流水线箭头密度"
          style={{ width: "100%" }}
          value={current.arrowSpacing}
          onChange={(value) => updateDraft({ arrowSpacing: value })}
          options={[
            { value: 150, label: "疏（150px 一只）" },
            { value: 100, label: "中（100px 一只）" },
            { value: 50, label: "密（50px 一只）" }
          ]}
        />
        <span style={{ textAlign: "right", color: "#475569" }}>流动周期（秒）</span>
        <InputNumber
          aria-label="电流流水线流动周期（秒）"
          min={0.1}
          max={60}
          step={0.1}
          style={{ width: "100%" }}
          value={current.durationSeconds}
          onChange={(value) => updateDraft({ durationSeconds: typeof value === "number" ? value : ELECTRIC_FLOW_DEFAULTS.durationSeconds })}
        />
        <span style={{ textAlign: "right", color: "#475569" }}>箭头填充色</span>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="color"
            aria-label="电流流水线箭头填充色"
            style={{ width: 32, height: 32, padding: 0, border: "1px solid #d9d9d9", borderRadius: 6, cursor: "pointer" }}
            value={/^#[0-9a-fA-F]{6}$/.test(current.arrowFill) ? current.arrowFill : ELECTRIC_FLOW_DEFAULTS.arrowFill}
            onChange={(event) => updateDraft({ arrowFill: event.target.value })}
          />
          <Input
            aria-label="电流流水线箭头填充色值"
            value={current.arrowFill}
            onChange={(event) => updateDraft({ arrowFill: event.target.value })}
            style={{ flex: 1 }}
          />
        </div>
        <span style={{ textAlign: "right", color: "#475569" }}>轮廓颜色</span>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="color"
            aria-label="电流流水线轮廓颜色"
            style={{ width: 32, height: 32, padding: 0, border: "1px solid #d9d9d9", borderRadius: 6, cursor: "pointer" }}
            value={/^#[0-9a-fA-F]{6}$/.test(current.arrowStroke) ? current.arrowStroke : ELECTRIC_FLOW_DEFAULTS.arrowStroke}
            onChange={(event) => updateDraft({ arrowStroke: event.target.value })}
          />
          <Input
            aria-label="电流流水线轮廓颜色值"
            value={current.arrowStroke}
            onChange={(event) => updateDraft({ arrowStroke: event.target.value })}
            style={{ flex: 1 }}
          />
        </div>
        <span style={{ textAlign: "right", color: "#475569" }}>轮廓宽度（px）</span>
        <InputNumber
          aria-label="电流流水线轮廓宽度（像素）"
          min={0}
          max={10}
          step={0.5}
          style={{ width: "100%" }}
          value={current.arrowStrokeWidth}
          onChange={(value) => updateDraft({ arrowStrokeWidth: typeof value === "number" ? value : ELECTRIC_FLOW_DEFAULTS.arrowStrokeWidth })}
        />
      </div>
    </Modal>
  );
}

export function AppTopbar({ scope, inputs }: AppTopbarProps) {
  return (
    <MemoizedViewSection
      section="topbar"
      inputs={inputs}
      render={() => <AppTopbarContent scope={scope} />}
    />
  );
}

function RuntimeWsIndicator({ scope }: { scope: Record<string, any> }) {
  const wsSnapshot = useRuntimeWsIndicatorSnapshot();
  // 生产环境通过 useSyncExternalStore 局部订阅指示灯变化，避免触发 App 根组件与整个顶栏重渲染；
  // 若单测显式在 mock scope 上以普通数据属性传入，则优先使用测试注入值以保持兼容。
  const hasExplicitStatus = Boolean(scope && Object.getOwnPropertyDescriptor(scope, "runtimeWsStatus")?.value !== undefined);
  const hasExplicitBlink = Boolean(scope && Object.getOwnPropertyDescriptor(scope, "runtimeWsBlinkSeq")?.value !== undefined);
  const hasExplicitClientId = Boolean(scope && Object.getOwnPropertyDescriptor(scope, "runtimeWsClientId")?.value !== undefined);
  const status = hasExplicitStatus ? scope.runtimeWsStatus : wsSnapshot.status;
  const blinkSeq = hasExplicitBlink ? scope.runtimeWsBlinkSeq : wsSnapshot.blinkSeq;
  const clientId = hasExplicitClientId ? scope.runtimeWsClientId : wsSnapshot.clientId;
  const [copied, setCopied] = useState(false);
  const color = status === "open" ? "#22c55e" : status === "connecting" ? "#f59e0b" : "#9ca3af";
  const label = status === "open" ? "运行时态 WS 已连接" : status === "connecting" ? "运行时态 WS 连接中" : "运行时态 WS 已断开";
  const copyClientId = async () => {
    if (!clientId) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(clientId);
      ok = true;
    } catch {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = clientId;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        ok = document.execCommand("copy");
        document.body.removeChild(textarea);
      } catch {
        // Clipboard access is optional for the runtime status indicator.
      }
    }
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  if (!isInterfaceCustomizationVisible(scope.interfaceCustomization, "topbar.runtimeWs")) return null;

  return (
    <span
      id="topbar-runtime-ws"
      style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: 10, padding: "0 8px", fontSize: 12, color: "#6b7280", cursor: clientId ? "pointer" : "default", userSelect: "none", position: "relative" }}
      title={
        clientId
          // 这个 id 就是「页面 token」：地址栏 ?token= 存的是同一个值，
          // MCP / 第三方用它指定要操作哪一个页面（多页面在线时必填）。
          ? `页面 token（= 地址栏 ?token= 的值，MCP 的 token 参数用它指定本页面）：${clientId}\n点击复制`
          : label
      }
      onClick={copyClientId}
    >
      <span key={blinkSeq} style={{
        display: "inline-block",
        width: 9,
        height: 9,
        borderRadius: "50%",
        backgroundColor: color,
        boxShadow: `0 0 6px ${color}`,
        animation: "runtime-ws-blink 0.6s ease-out"
      }}/>
      <span>RT-WS</span>
      {copied && (
        <span style={{
          position: "absolute",
          top: "100%",
          right: 0,
          marginTop: 6,
          background: "#22c55e",
          color: "#fff",
          padding: "3px 10px",
          borderRadius: 4,
          fontSize: 12,
          whiteSpace: "nowrap",
          boxShadow: "0 2px 8px rgba(0,0,0,0.15)",
          zIndex: 1000,
          pointerEvents: "none"
        }}>已复制</span>
      )}
      <style>{`@keyframes runtime-ws-blink { 0% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.8); opacity: 0.5; } 100% { transform: scale(1); opacity: 1; } }`}</style>
    </span>
  );
}

// 空间选择器里的哨兵值：选中它表示「去新建」，不是一次空间切换
export const NEW_SPACE_OPTION_VALUE = "__new_space__";

// 选项完全由后端返回的列表派生（末位追加新建入口），组件侧不持有任何空间清单
export function buildSpaceSwitcherOptions(spaces: readonly Space[] | undefined) {
  const list = Array.isArray(spaces) ? spaces : [];
  return [
    ...list.map((space) => ({ value: space.id, label: space.name })),
    { value: NEW_SPACE_OPTION_VALUE, label: "＋ 新建空间…" }
  ];
}

// 顺序不可颠倒：切换要传新建接口返回的 id，不能沿用当前空间。
// 归属只在 qiankun 下带上（独立运行不传 → 无主空间，与加这个参数前一致）。
export async function createSpaceThenSwitch(name: string, scope: Record<string, any>): Promise<void> {
  const space = await createSpace(name, currentQiankunUser() || undefined);
  scope?.requestSwitchSpace?.(space.id);
}

// 导出当前空间：文件名取当前空间名，走与方案导出同一个 saveLazyBlobFile
// （本机部署弹系统另存为，否则回退浏览器下载 / File System Access）。
// 文件名要**净化**：后端包内顶层目录名已净化（含 / 的名字在那里被换成 _），文件名不跟着换的话，
// 另存为窗口会拿到非法文件名 → 落到「打开保存窗口失败，已改为浏览器下载。」的误导提示。
// pickerId 不传：共享「上次另存目录」是期望行为
export async function exportCurrentSpace(scope: Record<string, any>): Promise<boolean> {
  const current = (scope?.spaces as Space[] | undefined)?.find((item) => item.id === scope?.currentSpaceId);
  const filename = `${sanitizeSpaceFileName(current?.name || scope?.currentSpaceId || "空间")}.zip`;
  try {
    // 本机另存为才拿得到磁盘路径 → 弹框里才有【查看】（ZIP 用系统默认解压器打开）
    let savedFile: SavedExportFile | null = null;
    const saved = await saveLazyBlobFile({
      filename,
      mime: "application/zip",
      description: "空间压缩包",
      extensions: [".zip"],
      preferNativeDialog: true,
      onSaved: (file) => {
        savedFile = file;
      },
      loadBlob: exportSpaceArchive
    });
    // saveLazyBlobFile 在**用户取消另存为**时返回 false（不抛）—— 那是用户意图，不该提示成功
    if (saved) {
      const message = `已导出空间「${current?.name || scope?.currentSpaceId || "当前空间"}」`;
      if (typeof scope.showStandaloneExportCompletion === "function") {
        scope.showStandaloneExportCompletion("空间导出完成", message, [`文件：${filename}`], savedFile);
      } else {
        showSpaceActionMessage(message);
      }
    }
    return saved;
  } catch (error) {
    showSpaceActionMessage(`导出空间失败：${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

// 询问框借 globalMessage 的两个全局弹窗（挂在 window 上，类型见 src/vite-env.d.ts），
// 故本模块在 node 测试里也能被直接调用
//（同 spaceSwitch.ts 的 notifySwitchFailure：不 import 那个模块，它在顶层写 window，node 下 import 即炸）。
// node 下挂载不存在，故仍要判 typeof；类型非空是「浏览器里已挂载」的承诺，不代表 node 里也在。
function conflictDialogs() {
  const ask = globalThis.showGlobalConfirm;
  const prompt = globalThis.showGlobalPrompt;
  return typeof ask === "function" && typeof prompt === "function" ? { ask, prompt } : null;
}

// 改名建议值：从「原名-2」往上取第一个没被占用的。只是输入框的默认值，最终判重仍在后端（撞了就再问一次）。
export function suggestSpaceName(base: string, spaces: readonly Space[] | undefined): string {
  const taken = new Set((Array.isArray(spaces) ? spaces : []).map((space) => String(space?.name ?? "").trim()));
  let index = 2;
  while (taken.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

/**
 * 空间名撞车询问：确定 = 覆盖，取消 = 改名，改名框再取消 = 放弃导入（返回 null）。
 *
 * 「确定」是**不可逆**的覆盖（原空间目录移入 trash-spaces/，界面上再也看不到），代价必须写进文案。
 */
async function askSpaceImportConflict(
  conflict: { spaceName?: string },
  scope: Record<string, any>
): Promise<{ mode: SpaceImportMode; name?: string } | null> {
  const dialogs = conflictDialogs();
  if (!dialogs) return null;
  const label = conflict.spaceName || "导入空间";
  const overwrite = await dialogs.ask(
    `空间名「${label}」已存在。\n\n确定：覆盖它（原空间移入回收目录，界面上不再显示，无法从界面找回）\n取消：改用其他名字导入`
  );
  if (overwrite) return { mode: "overwrite" };
  const input = await dialogs.prompt("请输入新的空间名称：", suggestSpaceName(label, scope?.spaces));
  const name = String(input ?? "").trim();
  return name ? { mode: "rename", name } : null;
}

// 带询问的导入：撞车就问一次再带 mode 重发；改名后**仍**撞车（比如别人刚建了同名空间）就再问一次。
// 返回 null 表示用户放弃 —— 服务端什么都没建，调用方不该报「导入失败」。
async function importSpaceArchiveWithPrompt(file: File, scope: Record<string, any>): Promise<Space | null> {
  let options: { mode?: SpaceImportMode; name?: string } = {};
  for (;;) {
    try {
      return (await importSpaceArchive(file, options)).space;
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== SPACE_NAME_DUPLICATE) throw error;
      // 问不了就别装问过了：照常冒错，由外层提示「已存在」，不静默吞掉这次导入
      if (!conflictDialogs()) throw error;
      const decision = await askSpaceImportConflict(error as { spaceName?: string }, scope);
      if (!decision) return null;
      options = decision;
    }
  }
}

// 导入空间 ZIP：包内名撞车时后端回 409，这里弹询问框（覆盖 / 换名 / 放弃）再重发，
// 成功后照「新建空间」按钮的收尾切过去。
// try 只圈住「导入」本身：后面两步失败不是导入失败，空间在服务端已经建出来了 ——
// 报成「导入失败」会让用户以为没导入，且就此把已建好的空间晾着不切过去。
export async function importSpaceArchiveFromFile(file: File, scope: Record<string, any>): Promise<void> {
  let space: Space | null;
  try {
    space = await importSpaceArchiveWithPrompt(file, scope);
  } catch (error) {
    showSpaceActionMessage(`导入空间失败：${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (!space) return;
  // 切换是硬重载，用户若在有未保存修改时取消，列表也必须已经含新空间 —— 故刷新在前；
  // 但刷新失败不能挡住切换（切过去后列表会重新拉），也就不能走上面的「导入失败」分支。
  try {
    await scope?.refreshSpaces?.();
  } catch (error) {
    // 列表刷新失败不阻塞切换，但别吞得一点线索不留（与 server 侧同一批纪律）
    console.warn("[空间] 导入后刷新空间列表失败：", error);
  }
  try {
    scope?.requestSwitchSpace?.(space.id);
  } catch (error) {
    // 本函数的调用方是 `void importSpaceArchiveFromFile(...)`：这里同步抛错会变成 unhandled rejection
    //（静默，用户看到的是「导入完了但没切过去」），故兜住并留线索
    console.warn("[空间] 导入后切换空间失败：", error);
  }
}

// 当前空间（选择器与导出/导入/改名/删除四个按钮的共同作用对象）。列表未加载或 current 落在列表外时返回 null：
// 那种状态下按钮该禁用，而不是拿空 id 去打后端（后端只会回「未知空间」）。
export function currentSpaceOf(scope: Record<string, any>): Space | null {
  const list = Array.isArray(scope?.spaces) ? (scope.spaces as Space[]) : [];
  return list.find((space) => space.id === scope?.currentSpaceId) ?? null;
}

// 改名与删除都作用在**当前空间**上 —— 要动别的空间，下拉框切过去即可（切换本就是一次硬重载）。
// 改名只改显示名，故不重载页面：刷新列表就地更新即可（浏览器侧缓存按 id 记账，与名字无关）。
export async function renameCurrentSpace(scope: Record<string, any>): Promise<boolean> {
  const current = currentSpaceOf(scope);
  if (!current) return false;
  const dialogs = conflictDialogs();
  if (!dialogs) return false;
  const input = await dialogs.prompt("请输入新的空间名称：", current.name);
  const name = String(input ?? "").trim();
  // 空 / 没改：直接收工，别拿一次注定 no-op 的 PUT 去撞后端
  if (!name || name === current.name) return false;
  try {
    await renameSpace(current.id, name);
  } catch (error) {
    showSpaceActionMessage(`空间改名失败：${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
  await refreshSpacesQuietly(scope);
  showSpaceActionMessage(`已重命名为「${name}」`);
  return true;
}

// 删除是**不可逆**（界面维度）动作：目录进 trash-spaces/ 后只能人工从磁盘找回，文案必须写明代价。
// 删的是当前空间，故删完必须切走 —— 否则 Cookie 指向一个已删空间，下一个请求就落到回退分支。
export async function deleteCurrentSpace(scope: Record<string, any>): Promise<boolean> {
  const current = currentSpaceOf(scope);
  if (!current || current.pinned) return false;
  const ask = globalThis.showGlobalConfirm;
  if (typeof ask !== "function") return false;
  const confirmed = await ask(
    `确定删除空间「${current.name}」？\n\n它的全部数据（方案 / 图元库 / 图片 / 配色）会移入回收目录 trash-spaces，界面上不再显示，需要人工从磁盘找回。`
  );
  if (!confirmed) return false;
  try {
    await deleteSpace(current.id);
  } catch (error) {
    showSpaceActionMessage(`删除空间失败：${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
  // 切换是硬重载：列表必须先刷（与导入同一顺序与理由），刷失败也不能挡住切换
  await refreshSpacesQuietly(scope);
  const next = currentSpaceOf(scope) ?? (Array.isArray(scope?.spaces) ? scope.spaces[0] : null);
  // 列表刷失败时 next 可能仍是刚被删的那个（或都没有）：default 恒定存在，是安全落点
  const target = next && next.id !== current.id ? next.id : "default";
  try {
    scope?.requestSwitchSpace?.(target);
  } catch (error) {
    console.warn("[空间] 删除后切换空间失败：", error);
  }
  return true;
}

// 列表刷新失败不阻塞后续动作（切换后列表会重新拉），但不吞得一点线索不留
async function refreshSpacesQuietly(scope: Record<string, any>): Promise<void> {
  try {
    await scope?.refreshSpaces?.();
  } catch (error) {
    console.warn("[空间] 刷新空间列表失败：", error);
  }
}

function showSpaceActionMessage(text: string): void {
  const notify = globalThis.showGlobalMessage;
  if (typeof notify === "function") {
    notify(text);
  }
}

// 顶栏空间选择器：当前空间来自后端解析链（scope.currentSpaceId），前端不读 Cookie 自算。
// requestSwitchSpace 由空间切换编排提供，未装配时用可选链跳过，选择器自身仍可用。
function SpaceSwitcher({ scope }: { scope: Record<string, any> }) {
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [creating, setCreating] = useState(false);
  const spaceArchiveInputRef = useRef<HTMLInputElement>(null);
  // qiankun：只列「自己的空间」（按 owner；无主同名空间也认，见 filterSpacesForCurrentUser）。
  // 独立运行时该函数原样返回列表，顶栏行为与加此功能前完全一致。
  const lockedUser = currentQiankunUser();
  const options = buildSpaceSwitcherOptions(filterSpacesForCurrentUser(scope.spaces));
  const currentSpaceId = scope.currentSpaceId ?? "";
  const current = currentSpaceOf(scope);
  // 后端回退或列表未加载时 current 可能不在选项里，此时交给 placeholder，避免 Select 显示裸 id
  const value = options.some((option) => option.value === currentSpaceId) ? currentSpaceId : undefined;
  const visible = (id: string) => isInterfaceCustomizationVisible(scope.interfaceCustomization, id);

  const changeSpace = (next: string) => {
    if (next === NEW_SPACE_OPTION_VALUE) {
      setCreateName("");
      setCreateOpen(true);
      return;
    }
    if (next === currentSpaceId) return;
    scope.requestSwitchSpace?.(next);
  };

  const submitCreate = async () => {
    const name = createName.trim();
    if (!name || creating) return;
    setCreating(true);
    try {
      await createSpaceThenSwitch(name, scope);
      setCreateOpen(false);
    } catch (error) {
      // 后端会拒掉不合法/超长空间名（400）：不接住就没有任何反馈，用户点了像没反应
      showSpaceActionMessage(`新建空间失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setCreating(false);
    }
  };

  if (!visible("topbar.spaceSwitcher")) return null;

  return (
    <span id="topbar-space-switcher" className="topbar-space-switcher" style={{ display: "inline-flex", alignItems: "center", marginLeft: 10 }}>
      <Select
        size="small"
        value={value}
        placeholder="选择空间"
        options={options}
        onChange={changeSpace}
        style={{ minWidth: 140 }}
        aria-label="切换空间"
      />
      <div className="topbar-space-actions">
        {/* 空间操作 */}
        {visible("topbar.spaceExport") && <button
          type="button"
          className="topbar-primary-button"
          title="把当前空间导出为压缩包"
          aria-label="导出空间"
          onClick={() => void exportCurrentSpace(scope)}
        >
          <Download size={14} />
        </button>}
        {/* 导入是**新建**空间：后端导入不带 owner，qiankun 下导入完用户看不见它，故直接禁用 */}
        {visible("topbar.spaceImport") && <button
          type="button"
          className="topbar-primary-button"
          title={lockedUser ? "导入的空间没有归属，qiankun 下暂不支持" : "从压缩包导入空间（重名会询问覆盖还是改名）"}
          aria-label="导入空间"
          disabled={Boolean(lockedUser)}
          onClick={() => spaceArchiveInputRef.current?.click()}
        >
          <Upload size={14} />
        </button>}
        {/* 改名 / 删除都作用在**当前空间**（要动别的空间，先用左边的下拉框切过去）：pinned 的 default 不给删，
            列表未加载时 current 为空，两个按钮也一并禁用 */}
        {visible("topbar.spaceRename") && <button
          type="button"
          className="topbar-primary-button"
          title="重命名当前空间"
          aria-label="重命名空间"
          disabled={!current}
          onClick={() => void renameCurrentSpace(scope)}
        >
          <Pencil size={14} />
        </button>}
        {visible("topbar.spaceDelete") && <button
          type="button"
          className="topbar-primary-button"
          title="删除当前空间（数据移入回收目录）"
          aria-label="删除空间"
          disabled={!current || current.pinned}
          onClick={() => void deleteCurrentSpace(scope)}
        >
          <Trash2 size={14} />
        </button>}
      </div>
      <div className="topbar-dropdown topbar-space-actions-compact">
        {T("空间操作", <button type="button" className="topbar-primary-button topbar-dropdown-trigger" aria-label="空间操作" aria-haspopup="menu">
          <Menu size={16} />
          <ChevronDown size={13} />
        </button>)}
        <div className="topbar-dropdown-menu" role="menu" aria-label="空间操作">
          {visible("topbar.spaceExport") && <button type="button" role="menuitem" onClick={() => void exportCurrentSpace(scope)} title="导出空间" aria-label="导出空间"><Download size={16}/><span>导出空间</span></button>}
          {visible("topbar.spaceImport") && <button type="button" role="menuitem" onClick={() => spaceArchiveInputRef.current?.click()} disabled={Boolean(lockedUser)} title={lockedUser ? "导入的空间没有归属，qiankun 下暂不支持" : "导入空间"} aria-label="导入空间"><Upload size={16}/><span>导入空间</span></button>}
          {visible("topbar.spaceRename") && <button type="button" role="menuitem" onClick={() => void renameCurrentSpace(scope)} disabled={!current} title="重命名空间" aria-label="重命名空间"><Pencil size={16}/><span>重命名空间</span></button>}
          {visible("topbar.spaceDelete") && <button type="button" role="menuitem" onClick={() => void deleteCurrentSpace(scope)} disabled={!current || current.pinned} title="删除空间" aria-label="删除空间"><Trash2 size={16}/><span>删除空间</span></button>}
        </div>
      </div>
      <input
        ref={spaceArchiveInputRef}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            void importSpaceArchiveFromFile(file, scope);
          }
        }}
      />
      <Modal
        open={createOpen}
        title="新建空间"
        okText="创建并切换"
        cancelText="取消"
        confirmLoading={creating}
        onOk={() => void submitCreate()}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
      >
        <Input
          value={createName}
          onChange={(event) => setCreateName(event.target.value)}
          onPressEnter={() => void submitCreate()}
          placeholder="空间名称"
          aria-label="空间名称"
        />
      </Modal>
    </span>
  );
}

function PluginTopbarExtensions({ scope }: { scope: Record<string, any> }) {
  const registry = scope.pluginRegistry;
  if (!registry) return null;
  return <>{registry.getUi("topbar.actions").map((extension: any) => {
    try {
      if (extension.visible && !extension.visible(scope)) return null;
      return <span key={`${extension.pluginId}:${extension.id}`} data-plugin-extension={`${extension.pluginId}:${extension.id}`}>{createElement(extension.render, { scope })}</span>;
    } catch (error) {
      console.error(`[plugin:${extension.pluginId}] topbar extension failed`, error);
      return null;
    }
  })}</>;
}
function AppTopbarContent({ scope }: { scope: Record<string, any> }) {
  const [sendModelDialogOpen, setSendModelDialogOpen] = useState(false);
  const [aiAssistantDialogOpen, setAiAssistantDialogOpen] = useState(false);
  const [electricFlowSettingsDialogOpen, setElectricFlowSettingsDialogOpen] = useState(false);
  const {
    Bell, Cable, ChevronDown, ChevronRight, Download, FileJson, FolderOpen,
    Grid2X2, Layers, Network, Paintbrush, Palette, Pencil, Save, Settings2, Type, Zap,
    activeLayer, activeModelPathName, colorDisplayMode,
    deviceLabelsVisible, deviceMeasurementsVisible,
    eDeviceDefinitionInterfaceDialogOpen,
    eDeviceInterfaceTemplateLabel,
    exportCimFile, exportEFile, exportJsonFile, exportSvg, exportSvgFile,
    layerManagementDropdownRef,
    openColorPaletteDialog, openTopologyWarningPanel,
    openUserCustomizationManager, requestEncodedExport, renderLayerManager,
    runTopologyCalculation, saveCurrentProject, saveRequired,
    hasActiveModel,
    setDeviceLabelsVisible, setDeviceMeasurementsVisible, setEDeviceDefinitionInterfaceDialogOpen, setImageTarget,
    setSmartAlignmentEnabled, setVoltageLevelDialogOpen, smartAlignmentEnabled,
    setElectricFlowVisible, electricFlowVisible, setInterfaceCustomizationDialogOpen,
    toggleColorDisplayMode, toggleThemeMode, themeMode, topologyErrors, topologyWarningPanelClosed,
    undoLastOperation, undoStack, redoLastOperation, redoStack,
    pluginManagerOpen, setPluginManagerOpen
  } = scope;
  const modelActionsDisabled = !Boolean(hasActiveModel ?? scope.activeProjectKey);
  const visible = (id: string) => isInterfaceCustomizationVisible(scope.interfaceCustomization, id);
  const canUndo = !modelActionsDisabled && Array.isArray(undoStack) && undoStack.length > 0 && typeof undoLastOperation === "function";
  const canRedo = !modelActionsDisabled && Array.isArray(redoStack) && redoStack.length > 0 && typeof redoLastOperation === "function";

  const leftPanelVisible = Boolean(scope.leftPanelVisible);
  const leftPanelMode = scope.leftPanelMode;
  const setSidePanelMode = scope.setSidePanelMode;
  const toggleLeftSidebar = () => {
    if (typeof setSidePanelMode !== "function") return;
    if (leftPanelMode === "hidden") {
      setSidePanelMode("left", "pinned");
    } else if (leftPanelMode === "pinned") {
      setSidePanelMode("left", "hidden");
    } else {
      setSidePanelMode("left", leftPanelVisible ? "hidden" : "pinned");
    }
  };

  return (
    <>
    <header className="topbar">
      {visible("module.leftPanel") && (
        <button
          type="button"
          id="topbar-left-panel-toggle"
          className={`ui-sidebar-toggle${leftPanelVisible ? " is-active" : ""}`}
          title={leftPanelVisible ? "隐藏左栏" : "展开左栏"}
          aria-label={leftPanelVisible ? "隐藏左栏" : "展开左栏"}
          aria-expanded={leftPanelVisible}
          onClick={toggleLeftSidebar}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
          </svg>
        </button>
      )}
      {visible("topbar.brand") && <div id="topbar-brand" className="brand topbar-brand">
        <div className="brand-mark">GRP</div>
        <div>
          <h1>电力能源系统图上建模平台</h1>
        </div>
      </div>}
      {visible("topbar.activeModel") && <div className="topbar-model" id="topbar-active-model" title={`当前模型：${activeModelPathName}`}>
        <strong style={saveRequired ? { color: "#dc2626" } : undefined}>
          {activeModelPathName}
          {saveRequired && <sup style={{ fontSize: "0.7em", marginLeft: 2 }}>*</sup>}
        </strong>
      </div>}
      {visible("topbar.layerManagement") && <div ref={layerManagementDropdownRef} className={`topbar-dropdown layer-management-dropdown${modelActionsDisabled ? " model-actions-disabled" : ""}`}>
        {T(`激活图层：${activeLayer?.name ?? "默认图层"}`, <button type="button" id="topbar-layer-management" className="topbar-dropdown-trigger layer-management-trigger" disabled={modelActionsDisabled} aria-label="图层管理">
          <Layers size={15}/>
          <span>{activeLayer?.name ?? "默认图层"}</span>
          <ChevronDown size={13}/>
        </button>)}
        <div className="topbar-dropdown-menu layer-management-dropdown-menu" role="menu" aria-label="图层管理">
          {renderLayerManager()}
        </div>
      </div>}
      {/* 顶栏按钮分组：按动作域分组，组间以竖线分割 */}
      <div className="topbar-button-groups">
        <div className="topbar-button-group"><PluginTopbarExtensions scope={scope} /></div>
        <div className="topbar-button-group">
          {visible("topbar.undo") && T(canUndo ? "撤销 (Ctrl+Z)" : "无可撤销操作", <button type="button" id="topbar-undo" className="topbar-primary-button" onClick={() => undoLastOperation?.()} disabled={!canUndo} aria-label="撤销">
            <Undo2 size={16}/>
          </button>)}
          {visible("topbar.redo") && T(canRedo ? "重做 (Ctrl+Y / Ctrl+Shift+Z)" : "无可重做操作", <button type="button" id="topbar-redo" className="topbar-primary-button" onClick={() => redoLastOperation?.()} disabled={!canRedo} aria-label="重做">
            <Redo2 size={16}/>
          </button>)}
        </div>
        <div className="topbar-button-group">
          {visible("topbar.smartAlignment") && T(smartAlignmentEnabled ? "对齐标线：开" : "对齐标线：关", <button type="button" id="topbar-smart-alignment" className={`topbar-primary-button ${smartAlignmentEnabled ? "active" : ""}`} disabled={modelActionsDisabled} onClick={() => setSmartAlignmentEnabled((current: boolean) => !current)} aria-label={smartAlignmentEnabled ? "关闭对齐到标线" : "开启对齐到标线"}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <rect x="2" y="5" width="12" height="6" rx="1"/>
              <line x1="8" y1="0" x2="8" y2="16" strokeDasharray="2 2"/>
            </svg>
          </button>)}
        </div>
        {/* 拓扑组 */}
        <div className="topbar-button-group">
          {visible("topbar.topology") && T("图上拓扑", <button id="topbar-topology" className="topbar-primary-button" disabled={modelActionsDisabled} onClick={runTopologyCalculation}  aria-label="图上拓扑">
            <Grid2X2 size={16}/>
          </button>)}
          {visible("topbar.globalLines") && T(scope.globalLineListOpen ? "隐藏全局线路列表" : "显示全局线路列表", <button id="topbar-global-lines" className={`topbar-primary-button ${scope.globalLineListOpen ? "active" : ""}`} disabled={modelActionsDisabled} onClick={() => scope.setGlobalLineListOpen((current: boolean) => !current)} aria-label="全局线路" aria-pressed={Boolean(scope.globalLineListOpen)}>
            <Cable size={16}/>
          </button>)}
          {visible("topbar.allNetworkTopology") && T(scope.allNetworkTopologyDialogOpen ? "隐藏全网拓扑窗口" : "显示全网拓扑窗口", <button id="topbar-all-network-topology" className={`topbar-primary-button ${scope.allNetworkTopologyDialogOpen ? "active" : ""}`} disabled={modelActionsDisabled} onClick={() => scope.setAllNetworkTopologyDialogOpen((current: boolean) => !current)} aria-label="全网拓扑" aria-pressed={Boolean(scope.allNetworkTopologyDialogOpen)}>
            <Network size={16}/>
          </button>)}
          {visible("topbar.topologyWarning") && T(topologyErrors.length > 0 ? "显示告警窗口" : "当前没有拓扑告警", <button id="topbar-topology-warning" className={`topbar-primary-button ${topologyErrors.length > 0 && !topologyWarningPanelClosed ? "active" : ""}`} onClick={openTopologyWarningPanel} disabled={modelActionsDisabled || topologyErrors.length === 0} aria-label="告警窗口">
            <Bell size={16}/>
          </button>)}
        </div>
        {/* 显示与配色组 */}
        <div className="topbar-button-group">
          {visible("topbar.colorMode") && T(colorDisplayMode === "voltage" ? "显示方式：电压等级（点击切换）" : "显示方式：能源类型（点击切换）", <button id="topbar-color-mode" className={`topbar-primary-button ${colorDisplayMode === "voltage" ? "active" : ""}`} disabled={modelActionsDisabled} onClick={() => toggleColorDisplayMode()} aria-label="颜色切换">
            <Paintbrush size={16}/>
          </button>)}
          {visible("topbar.colorPalette") && T("配色设置", <button id="topbar-color-palette" className="topbar-primary-button" disabled={modelActionsDisabled} onClick={openColorPaletteDialog}  aria-label="配色设置"><Palette size={16}/></button>)}
          {visible("topbar.voltageLevel") && T("电压等级设置", <button id="topbar-voltage-level" className="topbar-primary-button" disabled={modelActionsDisabled} onClick={() => setVoltageLevelDialogOpen(true)}  aria-label="电压等级设置"><Zap size={16}/></button>)}
          {visible("topbar.deviceLabels") && T(deviceLabelsVisible ? "隐藏设备标识" : "显示设备标识", <button id="topbar-device-labels" className={`topbar-primary-button ${deviceLabelsVisible ? "active" : ""}`} disabled={modelActionsDisabled} onClick={() => setDeviceLabelsVisible((current: boolean) => !current)} aria-label={deviceLabelsVisible ? "隐藏设备标识" : "显示设备标识"}><Type size={16}/></button>)}
          {visible("topbar.deviceMeasurements") && T(deviceMeasurementsVisible ? "隐藏设备量测" : "显示设备量测", <button id="topbar-device-measurements" className={`topbar-primary-button ${deviceMeasurementsVisible ? "active" : ""}`} disabled={modelActionsDisabled} onClick={() => setDeviceMeasurementsVisible((current: boolean) => !current)} aria-label={deviceMeasurementsVisible ? "隐藏设备量测" : "显示设备量测"} style={{ fontWeight: 700, fontSize: 16, fontFamily: "'Times New Roman', Times, serif" }}>M</button>)}
          {/* 电流流水线：沿线路流动的方向箭头。与「设备标识 / 量测」同属显示类开关，
              文案口径沿用「对齐标线：开/关」那一组，让用户一眼看出它是可切换的显示态。
              悬浮展开下拉菜单（与导出文件按钮同一套 .topbar-dropdown 样式），
              菜单项「设置」打开流水线设置弹窗。 */}
          {visible("topbar.electricFlow") && <div className="topbar-dropdown electric-flow-dropdown">
            {T(electricFlowVisible ? "电流流水线：开（点击切换关闭）" : "电流流水线：关（点击切换开启）", <button type="button" id="topbar-electric-flow" className={`topbar-primary-button ${electricFlowVisible ? "active" : ""}`} disabled={modelActionsDisabled} onClick={() => setElectricFlowVisible((current: boolean) => !current)} aria-label={electricFlowVisible ? "关闭电流流水线" : "开启电流流水线"} aria-haspopup="menu" aria-pressed={Boolean(electricFlowVisible)}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M1.5 8h13"/>
                <path d="M10.5 4.5 14 8l-3.5 3.5"/>
              </svg>
            </button>)}
            <div className="topbar-dropdown-menu" role="menu" aria-label="电流流水线选项">
              {visible("topbar.electricFlowSettings") && <button type="button" id="topbar-electric-flow-settings" role="menuitem" onClick={() => { setElectricFlowSettingsDialogOpen(true); }} disabled={modelActionsDisabled} title="设置" aria-label="电流流水线设置" aria-haspopup="dialog">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1.5 8h7"/>
                  <path d="M5 4.5 8.5 8 5 11.5"/>
                  <circle cx="12.5" cy="8" r="1.6"/>
                </svg>
                <span>设置</span>
              </button>}
            </div>
          </div>}
        </div>
        {/* 图片资源组 */}
        <div className="topbar-button-group">
          {visible("topbar.imageLibrary") && T("分类图标库", <button id="topbar-image-library" className="topbar-primary-button" disabled={modelActionsDisabled} onClick={() => setImageTarget({ kind: "canvasIcon" })}  aria-label="分类图标库"><FolderOpen size={16}/></button>)}
        </div>
      </div>
      <div className={`topbar-dropdown topbar-button-groups-compact${modelActionsDisabled ? " model-actions-disabled" : ""}`}>
        {T("工具", <button type="button" className="topbar-primary-button topbar-dropdown-trigger" disabled={modelActionsDisabled} aria-label="工具" aria-haspopup="menu">
          <Menu size={16} />
          <ChevronDown size={13} />
        </button>)}
        <div className="topbar-dropdown-menu" role="menu" aria-label="工具">
          <button type="button" role="menuitem" id="topbar-compact-smart-alignment" className={smartAlignmentEnabled ? "active" : ""} disabled={modelActionsDisabled} onClick={() => setSmartAlignmentEnabled((current: boolean) => !current)} aria-label={smartAlignmentEnabled ? "关闭对齐到标线" : "开启对齐到标线"}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="2" y="5" width="12" height="6" rx="1"/><line x1="8" y1="0" x2="8" y2="16" strokeDasharray="2 2"/></svg><span>{smartAlignmentEnabled ? "对齐标线：开" : "对齐标线：关"}</span></button>
          <button type="button" role="menuitem" id="topbar-compact-topology" disabled={modelActionsDisabled} onClick={runTopologyCalculation} aria-label="图上拓扑"><Grid2X2 size={16}/><span>图上拓扑</span></button>
          <button type="button" role="menuitem" id="topbar-compact-global-lines" className={scope.globalLineListOpen ? "active" : ""} disabled={modelActionsDisabled} onClick={() => scope.setGlobalLineListOpen((current: boolean) => !current)} aria-label="全局线路" aria-pressed={Boolean(scope.globalLineListOpen)}><Cable size={16}/><span>全局线路</span></button>
          <button type="button" role="menuitem" id="topbar-compact-all-network-topology" className={scope.allNetworkTopologyDialogOpen ? "active" : ""} disabled={modelActionsDisabled} onClick={() => scope.setAllNetworkTopologyDialogOpen((current: boolean) => !current)} aria-label="全网拓扑" aria-pressed={Boolean(scope.allNetworkTopologyDialogOpen)}><Network size={16}/><span>全网拓扑</span></button>
          <button type="button" role="menuitem" id="topbar-compact-topology-warning" className={topologyErrors.length > 0 && !topologyWarningPanelClosed ? "active" : ""} onClick={openTopologyWarningPanel} disabled={modelActionsDisabled || topologyErrors.length === 0} aria-label="告警窗口"><Bell size={16}/><span>拓扑告警</span></button>
          <button type="button" role="menuitem" id="topbar-compact-color-mode" className={colorDisplayMode === "voltage" ? "active" : ""} disabled={modelActionsDisabled} onClick={() => toggleColorDisplayMode()} aria-label="颜色切换"><Paintbrush size={16}/><span>{colorDisplayMode === "voltage" ? "电压等级" : "能源类型"}</span></button>
          <button type="button" role="menuitem" id="topbar-compact-color-palette" disabled={modelActionsDisabled} onClick={openColorPaletteDialog} aria-label="配色设置"><Palette size={16}/><span>配色设置</span></button>
          <button type="button" role="menuitem" id="topbar-compact-voltage-level" disabled={modelActionsDisabled} onClick={() => setVoltageLevelDialogOpen(true)} aria-label="电压等级设置"><Zap size={16}/><span>电压等级设置</span></button>
          <button type="button" role="menuitem" id="topbar-compact-device-labels" className={deviceLabelsVisible ? "active" : ""} disabled={modelActionsDisabled} onClick={() => setDeviceLabelsVisible((current: boolean) => !current)} aria-label={deviceLabelsVisible ? "隐藏设备标识" : "显示设备标识"}><Type size={16}/><span>{deviceLabelsVisible ? "隐藏设备标识" : "显示设备标识"}</span></button>
          <button type="button" role="menuitem" id="topbar-compact-device-measurements" className={deviceMeasurementsVisible ? "active" : ""} disabled={modelActionsDisabled} onClick={() => setDeviceMeasurementsVisible((current: boolean) => !current)} aria-label={deviceMeasurementsVisible ? "隐藏设备量测" : "显示设备量测"}><span className="topbar-compact-letter-icon">M</span><span>{deviceMeasurementsVisible ? "隐藏设备量测" : "显示设备量测"}</span></button>
          <button type="button" role="menuitem" id="topbar-compact-electric-flow" className={electricFlowVisible ? "active" : ""} disabled={modelActionsDisabled} onClick={() => setElectricFlowVisible((current: boolean) => !current)} aria-label={electricFlowVisible ? "关闭电流流水线" : "开启电流流水线"}><span className="topbar-compact-flow-icon">&gt;</span><span>{electricFlowVisible ? "关闭电流流水线" : "开启电流流水线"}</span></button>
          <button type="button" role="menuitem" id="topbar-compact-electric-flow-settings" disabled={modelActionsDisabled} onClick={() => setElectricFlowSettingsDialogOpen(true)} aria-label="电流流水线设置" aria-haspopup="dialog"><Settings2 size={16}/><span>电流流水线设置</span></button>
          <button type="button" role="menuitem" id="topbar-compact-image-library" disabled={modelActionsDisabled} onClick={() => setImageTarget({ kind: "canvasIcon" })} aria-label="分类图标库"><FolderOpen size={16}/><span>分类图标库</span></button>
        </div>
      </div>
      <div className="topbar-center-actions">
        {visible("topbar.userCustomization") && T("用户自定义修改管理", <button id="topbar-user-customization" className="topbar-primary-button" onClick={() => void openUserCustomizationManager()}  aria-label="用户自定义修改管理"><Settings2 size={16}/></button>)}
        {visible("topbar.save") && T(hasActiveModel ? (saveRequired ? "保存当前模型" : "当前模型没有新的修改") : "没有打开模型", <button id="topbar-save" className="topbar-primary-button" onClick={() => void saveCurrentProject()} disabled={modelActionsDisabled || !saveRequired} aria-label="保存"><Save size={16}/></button>)}
        {visible("topbar.eInterface") && T("打开 E 文件接口定义", <button id="topbar-e-interface-definition" className={`topbar-primary-button ${eDeviceDefinitionInterfaceDialogOpen ? "active" : ""}`} disabled={modelActionsDisabled} onClick={() => setEDeviceDefinitionInterfaceDialogOpen(true)} aria-label="打开 E 文件接口定义" aria-pressed={Boolean(eDeviceDefinitionInterfaceDialogOpen)}><FileJson size={16}/></button>)}
        {visible("topbar.export") && <div className={`topbar-dropdown export-dropdown${modelActionsDisabled ? " model-actions-disabled" : ""}`}>
          {T("导出文件", <button type="button" id="topbar-export" className="topbar-primary-button" disabled={modelActionsDisabled} aria-label="导出文件" aria-haspopup="menu"><TopbarExportTriggerIcon/></button>)}
          <div className="topbar-dropdown-menu" role="menu" aria-label="导出选项">
            {[
              { key: "bundle", label: "导出 E、JSON 和 SVG", icon: <Download size={16}/>, action: exportSvg, validatesEInterface: true },
              { key: "e", label: "导出 E 文件", icon: <FileJson size={16}/>, action: exportEFile, validatesEInterface: true },
              { key: "svg", label: "导出 SVG", icon: <Download size={16}/>, action: exportSvgFile, validatesEInterface: false },
              { key: "json", label: "导出 JSON", icon: <Download size={16}/>, action: exportJsonFile, validatesEInterface: false },
              { key: "cim", label: "导出 CIM/XML", icon: <FileJson size={16}/>, action: exportCimFile, validatesEInterface: false }
            ].map((item) => {
              const defaultEncoding: "utf-8" | "gbk" = item.key === "e" ? "gbk" : "utf-8";
              return (
              <div className="export-menu-item" key={item.key}>
                <button type="button" id={`topbar-export-${item.key}`} className="export-menu-trigger" disabled={modelActionsDisabled} onClick={(event) => { event.currentTarget.blur(); requestEncodedExport(item.action, defaultEncoding, item.validatesEInterface); }} title={item.label} aria-label={item.label} aria-haspopup="menu">{item.icon}<span>{item.label}</span><ChevronRight className="export-submenu-chevron" size={14}/></button>
                <div className="export-encoding-submenu" role="menu" aria-label={`${item.label}字符编码`}>
                  <button type="button" id={`topbar-export-${item.key}-utf8`} role="menuitem" disabled={modelActionsDisabled} onClick={(event) => { event.currentTarget.blur(); requestEncodedExport(item.action, "utf-8", item.validatesEInterface); }} aria-label={`${item.label}，UTF-8 编码`}>UTF-8</button>
                  <button type="button" id={`topbar-export-${item.key}-gbk`} role="menuitem" disabled={modelActionsDisabled} onClick={(event) => { event.currentTarget.blur(); requestEncodedExport(item.action, "gbk", item.validatesEInterface); }} aria-label={`${item.label}，GBK 编码`}>GBK</button>
                </div>
              </div>
              );
            })}
          </div>
        </div>}
        {visible("topbar.sendModel") && T("发送", <button type="button" id="topbar-send-model" className="topbar-primary-button" disabled={modelActionsDisabled} onClick={() => setSendModelDialogOpen(true)} aria-label="发送"><Send size={16}/></button>)}
        {visible("topbar.template") && <div className="topbar-model" id="topbar-template" title={`当前模板：${eDeviceInterfaceTemplateLabel}`}>
          <strong>{eDeviceInterfaceTemplateLabel}</strong>
        </div>}
      </div>
      <SpaceSwitcher scope={scope}/>
      {/* AI 助手入口：打开非模态 DeepSeek + Agent Harness 建模助手悬浮窗 */}
      {visible("topbar.aiAssistant") && T("AI 建模助手（DeepSeek + Harness）", (
        <button
          type="button"
          id="topbar-ai-assistant"
          className={`topbar-primary-button topbar-ai-assistant-btn${aiAssistantDialogOpen ? " active" : ""}`}
          aria-label="AI 助手"
          aria-pressed={aiAssistantDialogOpen}
          onClick={() => setAiAssistantDialogOpen((prev) => !prev)}
        >
          <Sparkles size={16} />
        </button>
      ))}
      {/* 软件说明书入口：点击直接新标签页打开在线说明书，悬浮下拉可直接下载 HTML 或 PDF */}
      {visible("topbar.userManual") && (
        <div id="topbar-user-manual-group" className="topbar-dropdown user-manual-dropdown">
          {T("软件说明书（点击在线阅读，悬停可下载 HTML / PDF）", (
            <button
              type="button"
              id="topbar-user-manual"
              className="topbar-primary-button"
              aria-label="软件说明书"
              aria-haspopup="menu"
              onClick={() => {
                window.open(frontendPath("/user-manual/index.html"), "_blank", "noopener,noreferrer");
              }}
            >
              <BookOpen size={16} />
            </button>
          ))}
          <div className="topbar-dropdown-menu user-manual-dropdown-menu" role="menu" aria-label="软件说明书选项">
            <a
              id="topbar-user-manual-open"
              role="menuitem"
              className="topbar-dropdown-link"
              href={frontendPath("/user-manual/index.html")}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="在线阅读软件说明书"
            >
              <ExternalLink size={15} />
              <span>在线阅读说明书</span>
            </a>
            <a
              id="topbar-user-manual-download-html"
              role="menuitem"
              className="topbar-dropdown-link"
              href={frontendPath(`/user-manual/${encodeURIComponent("电力能源系统图上建模平台-软件说明书.html")}`)}
              download="电力能源系统图上建模平台-软件说明书.html"
              aria-label="下载 HTML 版软件说明书"
            >
              <FileCode2 size={15} />
              <span>下载 HTML 版（离线单文件）</span>
            </a>
            <a
              id="topbar-user-manual-download-pdf"
              role="menuitem"
              className="topbar-dropdown-link"
              href={frontendPath(`/user-manual/${encodeURIComponent("电力能源系统图上建模平台-软件说明书.pdf")}`)}
              download="电力能源系统图上建模平台-软件说明书.pdf"
              aria-label="下载 PDF 版软件说明书"
            >
              <FileText size={15} />
              <span>下载 PDF 版</span>
            </a>
            <a
              id="topbar-runtime-logs-open"
              role="menuitem"
              className="topbar-dropdown-link"
              href={frontendPath("/runtime-logs")}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="运行日志文件 (.log)"
            >
              <FileText size={15} />
              <span>运行日志文件 (.log)</span>
            </a>
          </div>
        </div>
      )}
      {/* 新手引导入口：点一下重放引导（跳过/完成后也能找回来） */}
      {visible("topbar.plugins") && T(pluginManagerOpen ? "关闭插件管理" : "插件管理", <button type="button" id="topbar-plugins" className={`topbar-primary-button ${pluginManagerOpen ? "active" : ""}`} onClick={() => setPluginManagerOpen((current: boolean) => !current)} aria-label="插件管理" aria-pressed={Boolean(pluginManagerOpen)}><Puzzle size={16}/></button>)}
      {visible("topbar.tour") && T("新手引导", <button type="button" id="topbar-tour" className="topbar-primary-button" onClick={() => startAppTour()} aria-label="新手引导">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9"/>
          <path d="M9.6 9.2a2.6 2.6 0 1 1 3.6 2.4c-.8.4-1.2 1-1.2 1.8v.3"/>
          <line x1="12" y1="17" x2="12" y2="17.01"/>
        </svg>
      </button>)}
      {/* 画布主题切换：紧贴新手引导右侧，按浅色 → 深色 → 自定义循环 */}
      {visible("topbar.theme") && <button
        type="button"
        id="topbar-theme-toggle"
        className={`topbar-primary-button topbar-theme-toggle${themeMode !== "light" ? " active" : ""}`}
        onClick={() => toggleThemeMode()}
        aria-label={themeMode === "light" ? "切换到深色模式" : themeMode === "dark" ? "切换到自定义模式" : "切换到浅色模式"}
        aria-pressed={themeMode !== "light"}
        title={themeMode === "light" ? "切换到深色模式" : themeMode === "dark" ? "切换到自定义模式" : "切换到浅色模式"}
        data-theme-mode={themeMode}
      >
        {themeMode === "custom" ? <Palette size={16}/> : themeMode === "dark" ? <Moon size={16}/> : <Sun size={16}/>}
      </button>}
      {visible("topbar.interfaceCustomization") && <button
        type="button"
        id="topbar-interface-customization"
        className="topbar-primary-button"
        onClick={() => setInterfaceCustomizationDialogOpen(true)}
        aria-label="界面定制设置"
        title="界面定制设置"
      >
        <Settings2 size={16}/>
      </button>}
      <RuntimeWsIndicator scope={scope}/>
    </header>
      {sendModelDialogOpen && (
        <Suspense fallback={null}>
          <SendModelDialog open={sendModelDialogOpen} onClose={() => setSendModelDialogOpen(false)} scope={scope}/>
        </Suspense>
      )}
      {aiAssistantDialogOpen && (
        <Suspense fallback={null}>
          <AiAssistantDialog open={aiAssistantDialogOpen} onClose={() => setAiAssistantDialogOpen(false)} scope={scope}/>
        </Suspense>
      )}
      <ElectricFlowSettingsDialog open={electricFlowSettingsDialogOpen} onClose={() => setElectricFlowSettingsDialogOpen(false)} scope={scope}/>
    </>
  );
}

type RecentGlyphsToolbarProps = {
  scope: Record<string, any>;
};

// 「选中操作」按钮组（组合 / 显示层级 / 对齐 / 旋转）连同隐藏的文件选择锚点。
// 渲染在画布底部悬浮工具栏的左侧，与视口控制按钮同一条、以竖线分隔（见 styles.css 的 .viewport-controls .action-cluster）。
export function SelectionActionCluster({ scope }: { scope: Record<string, any> }) {
  const {
    AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical,
    AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical,
    AlignVerticalDistributeCenter, ArrowDown, ArrowUp, ChevronDown, ChevronsDown, ChevronsUp,
    FlipHorizontal, FlipVertical, Group, Layers2, RotateCcw, RotateCw, Ungroup,
    adjustSelectedDisplayLayer, alignSelected, canAdjustSelectedDisplayLayer,
    canGroupSelectedGraphics, canUngroupSelectedGraphics,
    chooseCustomDeviceBackground, chooseDefinitionTemplateIcon, chooseImage,
    chooseStateIconDrawingImport, chooseStateVisualImage,
    customComponentSvgImportInputRef, customDeviceImageInputRef, definitionTemplateIconInputRef,
    distributeSelected, groupSelectedGraphics, imageInputRef,
    importCustomComponentSvg, importModelFile, importSchemeFile,
    mirrorSelectedNodes, modelImportInputRef,
    rotateSelectedLayoutUnits, schemeImportInputRef, selectedLayoutUnitCount,
    stateIconDrawingImportInputRef, stateVisualImageInputRef, ungroupSelectedGraphics,
    hasActiveModel
  } = scope;
  const modelActionsDisabled = !Boolean(hasActiveModel ?? scope.activeProjectKey);
  const visible = (id: string) => isInterfaceCustomizationVisible(scope.interfaceCustomization, id);

  return (
    <div className="action-cluster">
      <div className="topbar-dropdown group-dropdown">
        {T("组合操作", <button type="button" id="topbar-group" className="topbar-dropdown-trigger" disabled={modelActionsDisabled || (!canGroupSelectedGraphics && !canUngroupSelectedGraphics)} aria-label="组合操作"><Group size={16}/><ChevronDown size={13}/></button>)}
        <div className="topbar-dropdown-menu" role="menu" aria-label="组合操作">
          <button id="topbar-group-merge" onClick={groupSelectedGraphics} disabled={modelActionsDisabled || !canGroupSelectedGraphics} title="组合" aria-label="组合"><Group size={16}/><span>组合</span></button>
          <button id="topbar-group-unmerge" onClick={ungroupSelectedGraphics} disabled={modelActionsDisabled || !canUngroupSelectedGraphics} title="解除组合" aria-label="解除组合"><Ungroup size={16}/><span>解除组合</span></button>
        </div>
      </div>
      <div className="topbar-dropdown display-layer-dropdown">
        {T("显示层级", <button type="button" id="topbar-display-layer" className="topbar-dropdown-trigger" disabled={modelActionsDisabled || !canAdjustSelectedDisplayLayer} aria-label="显示层级"><Layers2 size={16}/><ChevronDown size={13}/></button>)}
        <div className="topbar-dropdown-menu" role="menu" aria-label="显示层级">
          <button id="topbar-display-layer-raise" onClick={() => adjustSelectedDisplayLayer("raise")} disabled={modelActionsDisabled || !canAdjustSelectedDisplayLayer} title="提升显示层级" aria-label="提升显示层级"><ArrowUp size={16}/><span>提升显示层级</span></button>
          <button id="topbar-display-layer-lower" onClick={() => adjustSelectedDisplayLayer("lower")} disabled={modelActionsDisabled || !canAdjustSelectedDisplayLayer} title="降低显示层级" aria-label="降低显示层级"><ArrowDown size={16}/><span>降低显示层级</span></button>
          <button id="topbar-display-layer-front" onClick={() => adjustSelectedDisplayLayer("front")} disabled={modelActionsDisabled || !canAdjustSelectedDisplayLayer} title="顶层显示" aria-label="顶层显示"><ChevronsUp size={16}/><span>顶层显示</span></button>
          <button id="topbar-display-layer-back" onClick={() => adjustSelectedDisplayLayer("back")} disabled={modelActionsDisabled || !canAdjustSelectedDisplayLayer} title="底层显示" aria-label="底层显示"><ChevronsDown size={16}/><span>底层显示</span></button>
        </div>
      </div>
      <div className="topbar-dropdown align-dropdown">
        {T("对齐操作", <button type="button" id="topbar-align" className="topbar-dropdown-trigger" disabled={modelActionsDisabled || selectedLayoutUnitCount < 2} aria-label="对齐操作"><AlignCenterHorizontal size={16}/><ChevronDown size={13}/></button>)}
        <div className="topbar-dropdown-menu" role="menu" aria-label="对齐操作">
          <button id="topbar-align-left" onClick={() => alignSelected("left")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 2} title="左对齐" aria-label="左对齐"><AlignStartVertical size={16}/><span>左对齐</span></button>
          <button id="topbar-align-right" onClick={() => alignSelected("right")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 2} title="右对齐" aria-label="右对齐"><AlignEndVertical size={16}/><span>右对齐</span></button>
          <button id="topbar-align-horizontal" onClick={() => alignSelected("horizontal")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 2} title="横向居中" aria-label="横向居中"><AlignCenterHorizontal size={16}/><span>横向居中</span></button>
          <button id="topbar-align-vertical" onClick={() => alignSelected("vertical")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 2} title="纵向居中" aria-label="纵向居中"><AlignCenterVertical size={16}/><span>纵向居中</span></button>
          <button id="topbar-align-top" onClick={() => alignSelected("top")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 2} title="上对齐" aria-label="上对齐"><AlignStartHorizontal size={16}/><span>上对齐</span></button>
          <button id="topbar-align-bottom" onClick={() => alignSelected("bottom")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 2} title="下对齐" aria-label="下对齐"><AlignEndHorizontal size={16}/><span>下对齐</span></button>
          <button id="topbar-align-distribute-horizontal" onClick={() => distributeSelected("horizontal")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 3} title="横向分布" aria-label="横向分布"><AlignHorizontalDistributeCenter size={16}/><span>横向分布</span></button>
          <button id="topbar-align-distribute-vertical" onClick={() => distributeSelected("vertical")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 3} title="纵向分布" aria-label="纵向分布"><AlignVerticalDistributeCenter size={16}/><span>纵向分布</span></button>
        </div>
      </div>
      <div className="topbar-dropdown rotate-dropdown">
        {T("旋转操作", <button type="button" id="topbar-rotate" className="topbar-dropdown-trigger" disabled={modelActionsDisabled || selectedLayoutUnitCount < 1} aria-label="旋转操作"><RotateCw size={16}/><ChevronDown size={13}/></button>)}
        <div className="topbar-dropdown-menu" role="menu" aria-label="旋转操作">
          <button id="topbar-rotate-left" onClick={() => rotateSelectedLayoutUnits("left")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 1} title="向左旋转90度" aria-label="向左旋转90度"><RotateCcw size={16}/><span>左转90度</span></button>
          <button id="topbar-rotate-right" onClick={() => rotateSelectedLayoutUnits("right")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 1} title="向右旋转90度" aria-label="向右旋转90度"><RotateCw size={16}/><span>右转90度</span></button>
          <button id="topbar-mirror-horizontal" onClick={() => mirrorSelectedNodes("horizontal")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 1} title="水平镜像" aria-label="水平镜像"><FlipHorizontal size={16}/><span>水平镜像</span></button>
          <button id="topbar-mirror-vertical" onClick={() => mirrorSelectedNodes("vertical")} disabled={modelActionsDisabled || selectedLayoutUnitCount < 1} title="垂直镜像" aria-label="垂直镜像"><FlipVertical size={16}/><span>垂直镜像</span></button>
        </div>
      </div>
      <input ref={imageInputRef} type="file" accept="image/*,.svg,image/svg+xml" data-image-import-kind="image" hidden multiple onChange={chooseImage}/>
      <input ref={scope.imageArchiveInputRef} type="file" accept=".docx,.docm,.pptx,.pptm,.ppsx,.ppsm,.xlsx,.xlsm,.vsdx,.wps,.dps,.zip" data-image-import-kind="archive" hidden multiple onChange={chooseImage}/>
      <input ref={customDeviceImageInputRef} type="file" accept="image/*,.svg,image/svg+xml" hidden onChange={chooseCustomDeviceBackground}/>
      <input ref={customComponentSvgImportInputRef} type="file" accept=".svg,image/svg+xml" hidden onChange={importCustomComponentSvg}/>
      <input ref={definitionTemplateIconInputRef} type="file" accept="image/*,.svg,image/svg+xml" hidden onChange={chooseDefinitionTemplateIcon}/>
      <input ref={stateVisualImageInputRef} type="file" accept="image/*,.svg,image/svg+xml" hidden onChange={chooseStateVisualImage}/>
      <input ref={stateIconDrawingImportInputRef} type="file" accept="image/*,.svg,image/svg+xml" hidden onChange={chooseStateIconDrawingImport}/>
      <input ref={modelImportInputRef} type="file" accept=".json,application/json" hidden onChange={importModelFile}/>
      <input ref={scope.svgModelImportInputRef} type="file" accept=".svg,image/svg+xml" hidden onChange={scope.importSvgModelFile}/>
      <input ref={scope.dotModelImportInputRef} type="file" accept=".dot,text/vnd.graphviz" hidden onChange={scope.importDotModelFile}/>
      <input ref={schemeImportInputRef} type="file" accept=".zip,application/zip,.json,application/json" hidden onChange={importSchemeFile}/>
      <input ref={scope.libraryPackageImportInputRef} type="file" accept=".json,application/json" hidden onChange={scope.importLibraryPackageFile}/>
      <input ref={scope.userCustomizationImportInputRef} type="file" accept=".json,application/json" hidden onChange={scope.importUserCustomizationFile}/>
    </div>
  );
}

export const RecentGlyphsToolbar = memo(function RecentGlyphsToolbar({ scope }: RecentGlyphsToolbarProps) {
  const recentGlyphKinds: string[] = scope.recentGlyphKinds ?? [];
  const libraryTemplates: readonly any[] = scope.libraryTemplates ?? [];
  const modelActionsDisabled = !Boolean(scope.hasActiveModel ?? scope.activeProjectKey);
  const [offsetX, setOffsetX] = useState(0);
  const dragRef = useRef<{ startX: number; startOffsetX: number } | null>(null);
  const offsetXRef = useRef(offsetX);
  offsetXRef.current = offsetX;

  const templateByKind = useMemo(() => {
    const map = new Map<string, any>();
    for (const t of libraryTemplates) map.set(t.kind, t);
    return map;
  }, [libraryTemplates]);

  const nodesByKind = useMemo(() => {
    const map = new Map<string, any>();
    for (const kind of recentGlyphKinds) {
      const template = templateByKind.get(kind);
      if (template) map.set(kind, createNodeFromTemplate(template, { x: 0, y: 0 }));
    }
    return map;
  }, [templateByKind, recentGlyphKinds]);

  const handleDragStart = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startOffsetX: offsetXRef.current };
    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      setOffsetX(dragRef.current.startOffsetX + (ev.clientX - dragRef.current.startX));
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, []);

  if (recentGlyphKinds.length === 0) return null;

  return (
    <div
      className="recent-glyphs-toolbar"
      style={{ "--rg-drag-x": `${offsetX}px` } as React.CSSProperties}
    >
      <div className="recent-glyphs-items">
        {recentGlyphKinds.map((kind) => {
          const template = templateByKind.get(kind);
          if (!template) return null;
          const node = nodesByKind.get(kind);
          if (!node) return null;
          const tw = template.size?.width ?? 40;
          const th = template.size?.height ?? 40;
          // 模型关联派生设备（ac-station-source 等）在 DeviceGlyph 走 "default" fallback：固定小圆（直径 48，
          // 见 DeviceGlyph.ts fallback circle r=24），与模板尺寸无关。viewBox 须按内容实际范围，否则图形只占一角。
          const fallbackGlyphContentSpan = modelAssociationModelTypeForKind(kind) ? 48 : 0;
          const contentW = fallbackGlyphContentSpan || tw;
          const contentH = fallbackGlyphContentSpan || th;
          const maxDim = Math.max(contentW, contentH);
          // viewBox 四周各留 12.5%（1/1.25=0.8），使图标图形占满 SVG 区域 80%，SVG 再铺满整个按钮
          const pad = maxDim * 0.125;
          const vb = `${-contentW / 2 - pad} ${-contentH / 2 - pad} ${contentW + pad * 2} ${contentH + pad * 2}`;
          return (
            <button
              key={kind}
              type="button"
              className="recent-glyph-item"
              disabled={modelActionsDisabled}
              title={template.label}
              aria-label={template.label}
              onClick={() => scope.startLibraryDevicePlacement?.(template)}
            >
              <svg width="100%" height="100%" viewBox={vb}>
                <MemoDeviceGlyph node={node} colorDisplayMode={scope.colorDisplayMode} colorPalette={scope.colorPalette} themeMode={scope.themeMode} />
              </svg>
            </button>
          );
        })}
      </div>
      <div
        className="recent-glyphs-drag-handle"
        onPointerDown={handleDragStart}
        title="拖动工具栏"
        aria-label="拖动工具栏"
      >
        <svg width="8" height="16" viewBox="0 0 8 16">
          <circle cx="2" cy="3" r="1.2" fill="currentColor" />
          <circle cx="6" cy="3" r="1.2" fill="currentColor" />
          <circle cx="2" cy="8" r="1.2" fill="currentColor" />
          <circle cx="6" cy="8" r="1.2" fill="currentColor" />
          <circle cx="2" cy="13" r="1.2" fill="currentColor" />
          <circle cx="6" cy="13" r="1.2" fill="currentColor" />
        </svg>
      </div>
    </div>
  );
});
