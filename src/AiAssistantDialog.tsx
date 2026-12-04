import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from "react";
import { Button, ConfigProvider, Input, InputNumber, Modal, Select, Tag, Tooltip, theme as antdTheme } from "antd";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  CornerDownRight,
  Download,
  FileText,
  GripVertical,
  History,
  ListOrdered,
  Loader2,
  Maximize2,
  Minimize2,
  PanelLeft,
  Pencil,
  Pin,
  PinOff,
  PlugZap,
  Printer,
  RotateCcw,
  ScrollText,
  Search,
  SendHorizontal,
  Settings,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
  XCircle
} from "lucide-react";
import { WindowCloseButton } from "./WindowCloseButton";
import { apiPath } from "./config";
import { useRuntimeWsIndicatorSnapshot } from "./runtimeWsIndicatorStore";
import {
  AI_HISTORY_DEFAULT_WIDTH,
  AI_HISTORY_MAX_WIDTH,
  AI_HISTORY_MIN_WIDTH,
  AI_WINDOW_MARGIN,
  AI_WINDOW_MIN_HEIGHT,
  AI_WINDOW_MIN_WIDTH,
  clampAiWindowRect,
  createAiId,
  filterAiInstructionHistory,
  formatAiFullTime,
  formatAiShortTime,
  loadAiInstructionHistory,
  loadAiUserPreferences,
  loadAiWindowRect,
  reorderQueueItems,
  resolveAiThemeVariant,
  saveAiInstructionHistory,
  saveAiUserPreferences,
  saveAiWindowRect,
  type AiHistoryStatus,
  type AiInstructionRecord,
  type AiPublicConfig,
  type AiQueuedInstruction,
  type AiStatusFilter,
  type AiSteerEntry,
  type AiTimeFilter,
  type AiViewMode,
  type AiWindowRect,
  type ApprovalPolicy,
  type ToolExecutionStep,
  type ToolRiskLevel
} from "./aiAssistantTypes";

export type {
  AiHistoryStatus,
  AiInstructionRecord,
  AiPublicConfig,
  AiQueuedInstruction,
  AiSteerEntry,
  AiViewMode,
  ApprovalPolicy,
  ToolExecutionStep,
  ToolRiskLevel
};

interface QuickPromptPreset {
  id: string;
  label: string;
  prompt: string;
}

export const AI_QUICK_PROMPTS: readonly QuickPromptPreset[] = [
  {
    id: "topology-check",
    label: "诊断当前拓扑",
    prompt: "检查当前打开模型的拓扑问题，列出所有阻断错误与告警，并给出可执行的修复建议。"
  },
  {
    id: "draw-bay",
    label: "绘制 110kV 间隔",
    prompt: "在当前画布空白区域绘制一个标准 110kV 交流主变间隔（交流母线、交流断路器、双绕组主变、交流负荷），合理拉开间距并完成端子连线，最后做一次拓扑检查。"
  },
  {
    id: "arrange-routes",
    label: "整理并重绘连线",
    prompt: "对当前画布执行自动对齐并重绘全部连接线。"
  },
  {
    id: "inspect-devices",
    label: "盘点当前设备",
    prompt: "读取当前打开模型与画布上的所有图元，按设备类型统计数量并列出关键设备名称与 ID。"
  },
  {
    id: "list-schemes",
    label: "列出方案与模型",
    prompt: "列出当前工作空间的全部方案层级与模型清单。"
  },
  {
    id: "preview-efile",
    label: "预览 E 文件摘要",
    prompt: "导出当前打开模型的 E 文件，汇总包含的表段名称与记录概况。"
  }
];

const APPROVAL_POLICY_OPTIONS: Array<{ value: ApprovalPolicy; label: string }> = [
  { value: "destructive-only", label: "仅高危确认" },
  { value: "all-writes", label: "全部写操作确认" },
  { value: "auto", label: "全自动执行" }
];

const TIME_FILTER_OPTIONS: Array<{ value: AiTimeFilter; label: string }> = [
  { value: "all", label: "全部时间" },
  { value: "today", label: "今天" },
  { value: "24h", label: "近 24h" },
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" }
];

const STATUS_FILTER_OPTIONS: Array<{ value: AiStatusFilter; label: string }> = [
  { value: "all", label: "全部状态" },
  { value: "done", label: "已完成" },
  { value: "running", label: "执行中" },
  { value: "error", label: "失败" },
  { value: "aborted", label: "已中止" }
];

const DEFAULT_CONFIG: AiPublicConfig = {
  hasApiKey: false,
  apiKeyMasked: "",
  apiKeySource: "none",
  baseUrl: "https://api.deepseek.com",
  model: "deepseek-chat",
  maxSteps: 12,
  approvalPolicy: "destructive-only",
  temperature: 0.2,
  savedAt: null,
  models: [
    { id: "deepseek-chat", label: "DeepSeek-V3 (deepseek-chat)", supportsReasoning: false },
    { id: "deepseek-reasoner", label: "DeepSeek-R1 (deepseek-reasoner)", supportsReasoning: true }
  ]
};

type ResizeDirection = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const RESIZE_DIRECTIONS: readonly ResizeDirection[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

interface HistoryContextMenuState {
  x: number;
  y: number;
  recordId: string;
}

interface ConfirmDialogState {
  title: string;
  content: string;
  okText: string;
  onConfirm: () => void;
}

/** 轻量安全 Markdown 渲染：支持代码块、行内代码、加粗、标题、列表与表格，无危险 HTML 注入。 */
function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*)/gu;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;
  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(<code key={`ic-${keyIdx++}`} className="ai-md-inline-code">{token.slice(1, -1)}</code>);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={`b-${keyIdx++}`}>{token.slice(2, -2)}</strong>);
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function renderSimpleMarkdown(source: string): ReactNode {
  if (!source) return null;
  const blocks: ReactNode[] = [];
  const segments = source.split(/```/u);
  segments.forEach((segment, segIndex) => {
    if (segIndex % 2 === 1) {
      const firstNewline = segment.indexOf("\n");
      const lang = firstNewline >= 0 ? segment.slice(0, firstNewline).trim() : "";
      const code = firstNewline >= 0 ? segment.slice(firstNewline + 1) : segment;
      blocks.push(
        <pre key={`code-${segIndex}`} className="ai-md-code-block" data-lang={lang || undefined}>
          <code>{code.replace(/\n$/u, "")}</code>
        </pre>
      );
      return;
    }
    const lines = segment.split(/\r?\n/u);
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i += 1;
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/u.test(lines[i + 1])) {
        const parseCells = (row: string) =>
          row.trim().replace(/^\|/u, "").replace(/\|$/u, "").split("|").map((c) => c.trim());
        const headers = parseCells(line);
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
          bodyRows.push(parseCells(lines[i]));
          i += 1;
        }
        blocks.push(
          <div key={`tbl-${segIndex}-${i}`} className="ai-md-table-wrap">
            <table className="ai-md-table">
              <thead>
                <tr>{headers.map((h, idx) => <th key={idx}>{renderInlineMarkdown(h)}</th>)}</tr>
              </thead>
              <tbody>
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx}>{row.map((cell, cIdx) => <td key={cIdx}>{renderInlineMarkdown(cell)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }
      const heading = /^(#{1,4})\s+(.+)$/u.exec(line.trim());
      if (heading) {
        blocks.push(
          <div key={`h-${segIndex}-${i}`} className={`ai-md-heading ai-md-h${heading[1].length}`}>
            {renderInlineMarkdown(heading[2])}
          </div>
        );
        i += 1;
        continue;
      }
      if (/^\s*([-*+]|\d+\.)\s+/u.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/u.test(lines[i])) {
          items.push(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/u, ""));
          i += 1;
        }
        blocks.push(
          <ul key={`ul-${segIndex}-${i}`} className="ai-md-list">
            {items.map((item, idx) => <li key={idx}>{renderInlineMarkdown(item)}</li>)}
          </ul>
        );
        continue;
      }
      blocks.push(
        <p key={`p-${segIndex}-${i}`} className="ai-md-p">
          {renderInlineMarkdown(line)}
        </p>
      );
      i += 1;
    }
  });
  return blocks;
}

/** 高亮历史列表中的搜索命中词。 */
function renderHighlightedText(text: string, keyword: string): ReactNode {
  const cleanKeyword = keyword.trim();
  if (!cleanKeyword) return text;
  const escaped = cleanKeyword.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "giu"));
  return parts.map((part, idx) =>
    part.toLowerCase() === cleanKeyword.toLowerCase()
      ? <mark key={idx} className="ai-search-mark">{part}</mark>
      : part
  );
}

function riskTagMeta(risk: ToolRiskLevel): { color: string; label: string } {
  if (risk === "destructive") return { color: "red", label: "高危" };
  if (risk === "control") return { color: "blue", label: "画布" };
  if (risk === "write") return { color: "orange", label: "写入" };
  return { color: "default", label: "只读" };
}

function statusMeta(status: AiHistoryStatus): { label: string; className: string } {
  if (status === "running") return { label: "执行中", className: "is-running" };
  if (status === "error") return { label: "失败", className: "is-error" };
  if (status === "aborted") return { label: "已中止", className: "is-aborted" };
  return { label: "已完成", className: "is-done" };
}

function steerStatusLabel(status: AiSteerEntry["status"]): string {
  if (status === "sending") return "提交中";
  if (status === "queued") return "待注入";
  if (status === "applied") return "已落实";
  return "注入失败";
}

function summarizeActiveModel(scope: Record<string, unknown>): string {
  const name = typeof scope.projectName === "string" && scope.projectName.trim()
    ? scope.projectName.trim()
    : (typeof scope.activeModelTitle === "string" ? scope.activeModelTitle.trim() : "");
  const modelType = typeof scope.modelType === "string" ? scope.modelType : "";
  const nodes = Array.isArray(scope.nodes) ? scope.nodes.length : 0;
  const edges = Array.isArray(scope.edges) ? scope.edges.length : 0;
  const selected = Array.isArray(scope.selectedNodeIds) ? scope.selectedNodeIds.length : 0;
  if (!name && nodes === 0 && edges === 0) return "";
  return `模型名「${name || "未命名模型"}」，类型=${modelType || "未知"}，图元=${nodes}，连线=${edges}，当前选中图元=${selected}`;
}

export interface AiAssistantDialogProps {
  open: boolean;
  onClose: () => void;
  scope: Record<string, unknown>;
}

/**
 * 基于 DeepSeek + Agent Harness 的工程级非模态 AI 助手控制台浮窗。
 * 支持：8 向缩放与移动、主画面主题实时跟随、历史侧栏浏览/筛选/删除、
 * 日志/结果/分屏三态切换、等候序列排队/排序/撤回/删除、运行中动态插入指令（Steer）、多人独立并发。
 */
export function AiAssistantDialog({ open, onClose, scope }: AiAssistantDialogProps) {
  const wsSnapshot = useRuntimeWsIndicatorSnapshot();
  const initialPrefs = useMemo(() => loadAiUserPreferences(), []);

  // 主画面空间与主题实时跟随
  const rawSpace = typeof scope.activeSpaceId === "string" && scope.activeSpaceId.trim()
    ? scope.activeSpaceId.trim()
    : (typeof scope.currentSpaceId === "string" && scope.currentSpaceId.trim() ? scope.currentSpaceId.trim() : "default");
  const activeSpaceId = rawSpace;
  const customThemeBg = useMemo(() => {
    const ct = scope.customTheme as { background?: unknown } | undefined;
    return typeof ct?.background === "string" ? ct.background : undefined;
  }, [scope.customTheme]);
  const themeResolution = useMemo(
    () => resolveAiThemeVariant(scope.themeMode, customThemeBg),
    [scope.themeMode, customThemeBg]
  );

  // 窗口几何与模式
  const [rect, setRect] = useState<AiWindowRect>(() => loadAiWindowRect());
  const [maximized, setMaximized] = useState<boolean>(() => Boolean(initialPrefs.maximized));
  const [minimized, setMinimized] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // 视图布局：历史侧栏 + 日志/结果/分屏
  const [viewMode, setViewMode] = useState<AiViewMode>(() => initialPrefs.viewMode ?? "log");
  const [historyOpen, setHistoryOpen] = useState<boolean>(() => initialPrefs.historyOpen ?? true);
  const [historyDocked, setHistoryDocked] = useState<boolean>(() => initialPrefs.historyDocked ?? true);
  const [historyWidth, setHistoryWidth] = useState<number>(() =>
    Math.max(AI_HISTORY_MIN_WIDTH, Math.min(AI_HISTORY_MAX_WIDTH, initialPrefs.historyWidth ?? AI_HISTORY_DEFAULT_WIDTH))
  );
  const [splitRatio, setSplitRatio] = useState<number>(() =>
    Math.max(0.3, Math.min(0.72, initialPrefs.splitRatio ?? 0.5))
  );

  // 服务端共享配置 + 个人独立运行参数（多人并发互不覆盖）
  const [config, setConfig] = useState<AiPublicConfig>(DEFAULT_CONFIG);
  const [selectedModel, setSelectedModel] = useState<string>(() => initialPrefs.model || DEFAULT_CONFIG.model);
  const [selectedPolicy, setSelectedPolicy] = useState<ApprovalPolicy>(() => initialPrefs.approvalPolicy || DEFAULT_CONFIG.approvalPolicy);
  const [personalMaxSteps, setPersonalMaxSteps] = useState<number>(() => initialPrefs.maxSteps ?? DEFAULT_CONFIG.maxSteps);

  // 设置面板草稿
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState(DEFAULT_CONFIG.baseUrl);
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [configNotice, setConfigNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // 会话、历史记录与排队状态
  const [sessionId, setSessionId] = useState(() => createAiId("ai-sess"));
  const [records, setRecords] = useState<AiInstructionRecord[]>(() => loadAiInstructionHistory(activeSpaceId));
  const [selectedRecordId, setSelectedRecordId] = useState<string>("");
  const [queue, setQueue] = useState<AiQueuedInstruction[]>([]);
  const [queueCollapsed, setQueueCollapsed] = useState(false);
  const [dragQueueIdx, setDragQueueIdx] = useState<number | null>(null);
  const [dragOverQueueIdx, setDragOverQueueIdx] = useState<number | null>(null);

  // 历史筛选、右键菜单与高危删除受控确认框
  const [historyKeyword, setHistoryKeyword] = useState("");
  const [historyTimeFilter, setHistoryTimeFilter] = useState<AiTimeFilter>("all");
  const [historyStatusFilter, setHistoryStatusFilter] = useState<AiStatusFilter>("all");
  const [contextMenu, setContextMenu] = useState<HistoryContextMenuState | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  // 结果独立页状态
  const [resultRawMode, setResultRawMode] = useState(false);
  const [copiedId, setCopiedId] = useState<string>("");

  // 运行态与输入区
  const [inputText, setInputText] = useState("");
  const [running, setRunning] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string>("");
  const [activeRecordId, setActiveRecordId] = useState<string>("");
  const [statusText, setStatusText] = useState("");
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({});
  const [approvingIds, setApprovingIds] = useState<Record<string, boolean>>({});

  // 方向键上下遍历历史游标（-1 表示当前草稿）
  const historyCursorRef = useRef<number>(-1);
  const draftBeforeBrowseRef = useRef<string>("");

  const abortRef = useRef<AbortController | null>(null);
  const logListRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const autoScrollRef = useRef(true);
  const activeSpaceRef = useRef(activeSpaceId);
  const runningRef = useRef(false);
  const queueRef = useRef<AiQueuedInstruction[]>(queue);
  const startNextFromQueueRef = useRef<(() => void) | null>(null);

  const windowDragRef = useRef<{
    mode: "move" | ResizeDirection;
    startX: number;
    startY: number;
    origin: AiWindowRect;
  } | null>(null);

  const paneDragRef = useRef<{
    kind: "history" | "split";
    startX: number;
    originValue: number;
  } | null>(null);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  // 切换工作空间时同步加载对应空间的历史记录
  useEffect(() => {
    if (activeSpaceRef.current !== activeSpaceId) {
      activeSpaceRef.current = activeSpaceId;
      const loaded = loadAiInstructionHistory(activeSpaceId);
      setRecords(loaded);
      setSelectedRecordId(loaded[0]?.id ?? "");
    }
  }, [activeSpaceId]);

  // 持久化历史记录（按空间隔离）
  useEffect(() => {
    saveAiInstructionHistory(activeSpaceId, records);
  }, [activeSpaceId, records]);

  // 持久化个人偏好（各用户本地独立）
  useEffect(() => {
    saveAiUserPreferences({
      model: selectedModel,
      approvalPolicy: selectedPolicy,
      maxSteps: personalMaxSteps,
      viewMode,
      historyOpen,
      historyDocked,
      historyWidth,
      splitRatio,
      maximized
    });
  }, [selectedModel, selectedPolicy, personalMaxSteps, viewMode, historyOpen, historyDocked, historyWidth, splitRatio, maximized]);

  // 持久化窗口尺寸与位置
  useEffect(() => {
    if (!maximized) {
      saveAiWindowRect(rect);
    }
  }, [rect, maximized]);

  // 视口变化时确保浮窗不越界
  useEffect(() => {
    const onResize = () => setRect((prev) => clampAiWindowRect(prev));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 点击空白处或 Esc 关闭右键菜单
  useEffect(() => {
    if (!contextMenu) return;
    const closeMenu = () => setContextMenu(null);
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", closeMenu);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  // 首次打开时拉取服务端共享配置（密钥掩码、BaseURL 与默认模型）
  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch(apiPath("/ai/config"), { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { ok?: boolean; data?: AiPublicConfig };
      if (json?.ok && json.data) {
        setConfig(json.data);
        setBaseUrlDraft(json.data.baseUrl);
        // 仅在用户本地未自定义偏好时采用服务端默认
        if (!initialPrefs.model) setSelectedModel(json.data.model);
        if (!initialPrefs.approvalPolicy) setSelectedPolicy(json.data.approvalPolicy);
        if (!initialPrefs.maxSteps) setPersonalMaxSteps(json.data.maxSteps);
        if (!json.data.hasApiKey) {
          setSettingsOpen(true);
        }
      }
    } catch {
      // 网络暂不可用时保留本地默认值
    }
  }, [initialPrefs.approvalPolicy, initialPrefs.maxSteps, initialPrefs.model]);

  useEffect(() => {
    if (open) {
      void loadConfig();
    }
  }, [open, loadConfig]);

  // 过滤后的历史列表（新到旧）
  const filteredHistory = useMemo(
    () => filterAiInstructionHistory(records, {
      keyword: historyKeyword,
      timeFilter: historyTimeFilter,
      statusFilter: historyStatusFilter
    }),
    [records, historyKeyword, historyTimeFilter, historyStatusFilter]
  );

  // 按时间正序展示在日志流中（旧在上、新在下）
  const chronologicalRecords = useMemo(() => [...records].reverse(), [records]);

  // 当前在独立结果页展示的记录
  const activeResultRecord = useMemo(() => {
    if (selectedRecordId) {
      const found = records.find((item) => item.id === selectedRecordId);
      if (found) return found;
    }
    return records[0] ?? null;
  }, [records, selectedRecordId]);

  const resultIndex = useMemo(() => {
    if (!activeResultRecord) return -1;
    return records.findIndex((item) => item.id === activeResultRecord.id);
  }, [records, activeResultRecord]);

  // 自动滚底（日志区）
  useEffect(() => {
    if (viewMode === "result") return;
    const el = logListRef.current;
    if (!el || !autoScrollRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [records, statusText, viewMode]);

  // 窗口移动与 8 向自由缩放
  const beginWindowPointer = useCallback(
    (mode: "move" | ResizeDirection) => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || maximized) return;
      if (mode === "move" && (event.target as HTMLElement | null)?.closest("button, input, select, .ant-select")) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      windowDragRef.current = {
        mode,
        startX: event.clientX,
        startY: event.clientY,
        origin: rect
      };
      const onMove = (ev: PointerEvent) => {
        const drag = windowDragRef.current;
        if (!drag) return;
        const dx = ev.clientX - drag.startX;
        const dy = ev.clientY - drag.startY;
        const o = drag.origin;
        if (drag.mode === "move") {
          setRect(clampAiWindowRect({ ...o, x: o.x + dx, y: o.y + dy }));
          return;
        }
        let nextX = o.x;
        let nextY = o.y;
        let nextW = o.width;
        let nextH = o.height;
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        if (drag.mode.includes("e")) {
          nextW = Math.max(AI_WINDOW_MIN_WIDTH, Math.min(vw - o.x - AI_WINDOW_MARGIN, o.width + dx));
        }
        if (drag.mode.includes("s")) {
          nextH = Math.max(AI_WINDOW_MIN_HEIGHT, Math.min(vh - o.y - AI_WINDOW_MARGIN, o.height + dy));
        }
        if (drag.mode.includes("w")) {
          const maxLeftDelta = o.width - AI_WINDOW_MIN_WIDTH;
          const minLeftDelta = AI_WINDOW_MARGIN - o.x;
          const clampedDx = Math.max(minLeftDelta, Math.min(maxLeftDelta, dx));
          nextX = o.x + clampedDx;
          nextW = o.width - clampedDx;
        }
        if (drag.mode.includes("n")) {
          const maxTopDelta = o.height - AI_WINDOW_MIN_HEIGHT;
          const minTopDelta = AI_WINDOW_MARGIN - o.y;
          const clampedDy = Math.max(minTopDelta, Math.min(maxTopDelta, dy));
          nextY = o.y + clampedDy;
          nextH = o.height - clampedDy;
        }
        setRect(clampAiWindowRect({ x: nextX, y: nextY, width: nextW, height: nextH }));
      };
      const onUp = () => {
        windowDragRef.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [maximized, rect]
  );

  // 侧栏调宽 / 分屏比例拖拽
  const beginPaneResize = useCallback(
    (kind: "history" | "split") => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      paneDragRef.current = {
        kind,
        startX: event.clientX,
        originValue: kind === "history" ? historyWidth : splitRatio
      };
      const onMove = (ev: PointerEvent) => {
        const drag = paneDragRef.current;
        if (!drag) return;
        const dx = ev.clientX - drag.startX;
        if (drag.kind === "history") {
          setHistoryWidth(Math.max(AI_HISTORY_MIN_WIDTH, Math.min(AI_HISTORY_MAX_WIDTH, Math.round(drag.originValue + dx))));
        } else {
          const containerW = splitContainerRef.current?.getBoundingClientRect().width || 600;
          const nextRatio = drag.originValue + dx / Math.max(320, containerW);
          setSplitRatio(Math.max(0.3, Math.min(0.72, Number(nextRatio.toFixed(3)))));
        }
      };
      const onUp = () => {
        paneDragRef.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [historyWidth, splitRatio]
  );

  // 保存服务端配置（共享 API Key / BaseURL；个人模型与审批策略仅存本地，多人不冲突）
  const handleSaveConfig = useCallback(async () => {
    setSavingConfig(true);
    setConfigNotice(null);
    try {
      const payload: Record<string, unknown> = {
        baseUrl: baseUrlDraft.trim(),
        model: selectedModel,
        maxSteps: personalMaxSteps,
        approvalPolicy: selectedPolicy
      };
      if (apiKeyDraft.trim()) {
        payload.apiKey = apiKeyDraft.trim();
      }
      const res = await fetch(apiPath("/ai/config"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      const json = (await res.json()) as { ok?: boolean; data?: AiPublicConfig; error?: { message?: string } };
      if (!res.ok || !json?.ok || !json.data) {
        setConfigNotice({ ok: false, text: json?.error?.message ?? "保存失败。" });
        return;
      }
      setConfig(json.data);
      setApiKeyDraft("");
      setConfigNotice({ ok: true, text: "已保存配置。" });
    } catch (error) {
      setConfigNotice({ ok: false, text: error instanceof Error ? error.message : "保存请求失败。" });
    } finally {
      setSavingConfig(false);
    }
  }, [apiKeyDraft, baseUrlDraft, personalMaxSteps, selectedModel, selectedPolicy]);

  const handleTestConnection = useCallback(async () => {
    setTestingConn(true);
    setConfigNotice(null);
    try {
      const res = await fetch(apiPath("/ai/test"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          apiKey: apiKeyDraft.trim() || undefined,
          baseUrl: baseUrlDraft.trim() || undefined,
          model: selectedModel
        })
      });
      const json = (await res.json()) as { ok?: boolean; data?: { ok?: boolean; message?: string }; error?: { message?: string } };
      if (!res.ok || !json?.ok) {
        setConfigNotice({ ok: false, text: json?.error?.message ?? "测试失败。" });
        return;
      }
      setConfigNotice({
        ok: Boolean(json.data?.ok),
        text: json.data?.message ?? (json.data?.ok ? "连接成功。" : "连接失败。")
      });
    } catch (error) {
      setConfigNotice({ ok: false, text: error instanceof Error ? error.message : "连通性测试异常。" });
    } finally {
      setTestingConn(false);
    }
  }, [apiKeyDraft, baseUrlDraft, selectedModel]);

  // 高危操作人工审批（附带 sessionId + clientToken 供后端校验归属）
  const handleResolveApproval = useCallback(async (approvalId: string, approved: boolean) => {
    setApprovingIds((prev) => ({ ...prev, [approvalId]: true }));
    try {
      await fetch(apiPath("/ai/approvals"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          approvalId,
          approved,
          sessionId,
          clientToken: wsSnapshot.clientId || undefined,
          reason: approved ? "用户在 AI 助手窗口中批准执行。" : "用户在 AI 助手窗口中拒绝执行。"
        })
      });
    } finally {
      setApprovingIds((prev) => {
        const next = { ...prev };
        delete next[approvalId];
        return next;
      });
    }
  }, [sessionId, wsSnapshot.clientId]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  // 新建独立后端上下文会话（不删除历史浏览列表，便于继续翻阅历史）
  const handleResetSession = useCallback(async () => {
    if (runningRef.current) {
      abortRef.current?.abort();
    }
    const prevSession = sessionId;
    const nextSession = createAiId("ai-sess");
    setSessionId(nextSession);
    setStatusText("已开启全新对话上下文");
    try {
      await fetch(apiPath("/ai/sessions/clear"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: prevSession, clientToken: wsSnapshot.clientId || undefined })
      });
    } catch {
      // 忽略清理异常
    }
  }, [sessionId, wsSnapshot.clientId]);

  const updateRecordById = useCallback(
    (recordId: string, updater: (rec: AiInstructionRecord) => AiInstructionRecord) => {
      setRecords((prev) => prev.map((rec) => (rec.id === recordId ? updater(rec) : rec)));
    },
    []
  );

  // 插入指令（Steer）：向正在执行的任务动态注入修正/补充指令
  const sendSteerToActiveRun = useCallback(async (rawContent: string): Promise<boolean> => {
    const content = rawContent.trim();
    if (!content || !runningRef.current || !activeRecordId) {
      return false;
    }
    const localId = createAiId("steer");
    const targetRecordId = activeRecordId;
    const optimistic: AiSteerEntry = {
      id: localId,
      content,
      createdAt: Date.now(),
      status: "sending"
    };
    updateRecordById(targetRecordId, (rec) => ({
      ...rec,
      updatedAt: Date.now(),
      steers: [...rec.steers, optimistic]
    }));

    try {
      const res = await fetch(apiPath("/ai/steer"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          runId: activeRunId || undefined,
          sessionId,
          clientToken: wsSnapshot.clientId || undefined,
          content
        })
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: { steer?: { steerId?: string } };
        error?: { message?: string };
      };
      if (!res.ok || !json?.ok) {
        updateRecordById(targetRecordId, (rec) => ({
          ...rec,
          steers: rec.steers.map((s) =>
            s.id === localId ? { ...s, status: "failed", error: json?.error?.message ?? "注入失败" } : s
          )
        }));
        return false;
      }
      const serverSteerId = json.data?.steer?.steerId;
      updateRecordById(targetRecordId, (rec) => ({
        ...rec,
        steers: rec.steers.map((s) =>
          s.id === localId
            ? {
              ...s,
              steerId: serverSteerId ?? s.steerId,
              status: s.status === "applied" ? "applied" : "queued"
            }
            : s
        )
      }));
      setStatusText("已向当前任务插入补充指令，下一轮自动生效");
      return true;
    } catch (error) {
      updateRecordById(targetRecordId, (rec) => ({
        ...rec,
        steers: rec.steers.map((s) =>
          s.id === localId
            ? { ...s, status: "failed", error: error instanceof Error ? error.message : "网络异常" }
            : s
        )
      }));
      return false;
    }
  }, [activeRecordId, activeRunId, sessionId, updateRecordById, wsSnapshot.clientId]);

  // 真正发起一条 AI 任务（SSE 流式执行）
  const executeInstruction = useCallback(async (promptText: string) => {
    const content = promptText.trim();
    if (!content || runningRef.current) return;

    const recordId = createAiId("rec");
    const now = Date.now();
    const newRecord: AiInstructionRecord = {
      id: recordId,
      sessionId,
      spaceId: activeSpaceId,
      prompt: content,
      model: selectedModel,
      status: "running",
      createdAt: now,
      updatedAt: now,
      reasoning: "",
      content: "",
      toolSteps: [],
      steers: []
    };

    autoScrollRef.current = true;
    setRecords((prev) => [newRecord, ...prev]);
    setSelectedRecordId(recordId);
    setActiveRecordId(recordId);
    setActiveRunId("");
    setRunning(true);
    runningRef.current = true;
    setStatusText("正在连接 DeepSeek...");

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch(apiPath("/ai/chat"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-space": activeSpaceId
        },
        body: JSON.stringify({
          sessionId,
          message: content,
          clientToken: wsSnapshot.clientId || undefined,
          activeModelSummary: summarizeActiveModel(scope),
          model: selectedModel,
          approvalPolicy: selectedPolicy,
          maxSteps: personalMaxSteps
        }),
        signal: controller.signal
      });

      if (!response.ok || !response.body) {
        const errText = await response.text().catch(() => "");
        let msg = `请求失败（HTTP ${response.status}）`;
        try {
          const parsed = JSON.parse(errText) as { error?: { message?: string } };
          if (parsed?.error?.message) msg = parsed.error.message;
        } catch {
          if (errText) msg = `${msg}：${errText.slice(0, 180)}`;
        }
        updateRecordById(recordId, (rec) => ({
          ...rec,
          status: "error",
          error: msg,
          updatedAt: Date.now(),
          finishedAt: Date.now()
        }));
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      const handleEvent = (ev: Record<string, unknown>) => {
        const type = String(ev.type ?? "");
        if (type === "run_start") {
          const rid = typeof ev.runId === "string" ? ev.runId : "";
          if (rid) setActiveRunId(rid);
          setStatusText(`已连接 ${String(ev.model ?? selectedModel)}（可用工具 ${String(ev.toolCount ?? 0)} 项）`);
          updateRecordById(recordId, (rec) => ({ ...rec, runId: rid || rec.runId, updatedAt: Date.now() }));
          return;
        }
        if (type === "step_start") {
          setStatusText(`执行第 ${String(ev.step ?? 1)} / ${String(ev.maxSteps ?? personalMaxSteps)} 轮...`);
          return;
        }
        if (type === "reasoning_delta") {
          const delta = String(ev.delta ?? "");
          updateRecordById(recordId, (rec) => ({
            ...rec,
            reasoning: `${rec.reasoning}${delta}`,
            updatedAt: Date.now()
          }));
          return;
        }
        if (type === "content_delta") {
          const delta = String(ev.delta ?? "");
          updateRecordById(recordId, (rec) => ({
            ...rec,
            content: `${rec.content}${delta}`,
            updatedAt: Date.now()
          }));
          return;
        }
        if (type === "steer_queued") {
          const sid = String(ev.steerId ?? "");
          const sc = String(ev.content ?? "");
          updateRecordById(recordId, (rec) => {
            const exists = rec.steers.some((s) => (sid && s.steerId === sid) || (s.status === "sending" && s.content === sc));
            if (exists) {
              return {
                ...rec,
                updatedAt: Date.now(),
                steers: rec.steers.map((s) =>
                  ((sid && s.steerId === sid) || (s.status === "sending" && s.content === sc))
                    ? { ...s, steerId: sid || s.steerId, status: s.status === "applied" ? "applied" : "queued" }
                    : s
                )
              };
            }
            return {
              ...rec,
              updatedAt: Date.now(),
              steers: [...rec.steers, { id: createAiId("steer"), steerId: sid, content: sc, createdAt: Date.now(), status: "queued" }]
            };
          });
          return;
        }
        if (type === "steer_applied") {
          const sid = String(ev.steerId ?? "");
          const sc = String(ev.content ?? "");
          setStatusText(`已将插入指令注入第 ${String(ev.step ?? 1)} 轮`);
          updateRecordById(recordId, (rec) => ({
            ...rec,
            updatedAt: Date.now(),
            steers: rec.steers.map((s) =>
              ((sid && s.steerId === sid) || s.content === sc) ? { ...s, steerId: sid || s.steerId, status: "applied" } : s
            )
          }));
          return;
        }
        if (type === "tool_call_start") {
          const stepItem: ToolExecutionStep = {
            callId: String(ev.callId ?? createAiId("call")),
            step: Number(ev.step ?? 1),
            toolName: String(ev.toolName ?? ""),
            toolTitle: String(ev.toolTitle ?? ev.toolName ?? ""),
            riskLevel: (ev.riskLevel as ToolRiskLevel) || "read",
            args: (ev.args && typeof ev.args === "object" ? ev.args : {}) as Record<string, unknown>,
            status: "running"
          };
          setStatusText(`调用工具：${stepItem.toolTitle}`);
          updateRecordById(recordId, (rec) => ({
            ...rec,
            updatedAt: Date.now(),
            toolSteps: [...rec.toolSteps, stepItem]
          }));
          return;
        }
        if (type === "approval_required") {
          const callId = String(ev.callId ?? "");
          const approvalId = String(ev.approvalId ?? "");
          setStatusText(`等待确认高危操作：${String(ev.toolTitle ?? ev.toolName ?? "")}`);
          updateRecordById(recordId, (rec) => ({
            ...rec,
            updatedAt: Date.now(),
            toolSteps: rec.toolSteps.map((s) =>
              s.callId === callId
                ? {
                  ...s,
                  status: "waiting-approval",
                  approvalId,
                  approvalDescription: String(ev.description ?? "")
                }
                : s
            )
          }));
          return;
        }
        if (type === "approval_resolved") {
          const callId = String(ev.callId ?? "");
          const approved = Boolean(ev.approved);
          updateRecordById(recordId, (rec) => ({
            ...rec,
            updatedAt: Date.now(),
            toolSteps: rec.toolSteps.map((s) =>
              s.callId === callId
                ? {
                  ...s,
                  status: approved ? "running" : "rejected",
                  approvalReason: String(ev.reason ?? "")
                }
                : s
            )
          }));
          return;
        }
        if (type === "tool_call_result") {
          const callId = String(ev.callId ?? "");
          const ok = Boolean(ev.ok);
          const rejected = Boolean(ev.rejected);
          updateRecordById(recordId, (rec) => ({
            ...rec,
            updatedAt: Date.now(),
            toolSteps: rec.toolSteps.map((s) =>
              s.callId === callId
                ? {
                  ...s,
                  status: rejected ? "rejected" : ok ? "done" : "error",
                  durationMs: Number(ev.durationMs ?? 0),
                  preview: String(ev.preview ?? "")
                }
                : s
            )
          }));
          return;
        }
        if (type === "run_done") {
          const finalText = typeof ev.content === "string" ? ev.content : "";
          updateRecordById(recordId, (rec) => ({
            ...rec,
            status: "done",
            content: rec.content || finalText,
            updatedAt: Date.now(),
            finishedAt: Date.now()
          }));
          setStatusText("");
          return;
        }
        if (type === "run_error") {
          const code = String(ev.code ?? "");
          const errMsg = String(ev.message ?? "执行失败。");
          if (code === "missing-api-key") {
            setSettingsOpen(true);
          }
          updateRecordById(recordId, (rec) => ({
            ...rec,
            status: code === "aborted" ? "aborted" : "error",
            error: code === "aborted" ? undefined : errMsg,
            updatedAt: Date.now(),
            finishedAt: Date.now()
          }));
          setStatusText("");
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, idx).replace(/\r$/u, "");
          buffer = buffer.slice(idx + 1);
          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;
          try {
            handleEvent(JSON.parse(payloadStr) as Record<string, unknown>);
          } catch {
            // 忽略单帧解析异常
          }
        }
      }

      // 确保流自然结束后不残留 running 状态
      updateRecordById(recordId, (rec) =>
        rec.status === "running"
          ? { ...rec, status: "done", updatedAt: Date.now(), finishedAt: Date.now() }
          : rec
      );
    } catch (error) {
      const aborted = controller.signal.aborted;
      updateRecordById(recordId, (rec) => ({
        ...rec,
        status: aborted ? "aborted" : "error",
        error: aborted ? undefined : (error instanceof Error ? error.message : "网络连接异常。"),
        updatedAt: Date.now(),
        finishedAt: Date.now()
      }));
    } finally {
      abortRef.current = null;
      setRunning(false);
      runningRef.current = false;
      setActiveRunId("");
      setActiveRecordId("");
      setStatusText("");
      // 任务结束后自动推进等候序列中的下一条指令
      setTimeout(() => {
        startNextFromQueueRef.current?.();
      }, 40);
    }
  }, [activeSpaceId, personalMaxSteps, scope, selectedModel, selectedPolicy, sessionId, updateRecordById, wsSnapshot.clientId]);

  // 自动出队执行下一条排队指令
  useEffect(() => {
    startNextFromQueueRef.current = () => {
      if (runningRef.current) return;
      const currentQueue = queueRef.current;
      if (currentQueue.length === 0) return;
      const [head, ...rest] = currentQueue;
      queueRef.current = rest;
      setQueue(rest);
      void executeInstruction(head.content);
    };
  }, [executeInstruction]);

  // 发送入口：空闲时立即执行，运行中自动入「等候序列」排队
  const handleSubmitInput = useCallback((overrideText?: string) => {
    const content = (overrideText ?? inputText).trim();
    if (!content) return;
    if (overrideText === undefined) {
      setInputText("");
      historyCursorRef.current = -1;
      draftBeforeBrowseRef.current = "";
    }
    if (runningRef.current) {
      setQueue((prev) => [...prev, { id: createAiId("q"), content, createdAt: Date.now() }]);
      setQueueCollapsed(false);
      return;
    }
    void executeInstruction(content);
  }, [executeInstruction, inputText]);

  // 从输入框直接插入当前运行任务
  const handleInsertFromComposer = useCallback(async () => {
    const content = inputText.trim();
    if (!content) return;
    if (!runningRef.current) {
      handleSubmitInput(content);
      setInputText("");
      return;
    }
    setInputText("");
    historyCursorRef.current = -1;
    await sendSteerToActiveRun(content);
  }, [handleSubmitInput, inputText, sendSteerToActiveRun]);

  // 队列操作：上移/下移、拖拽排序、撤回编辑、插入当前、删除、清空
  const handleMoveQueueItem = useCallback((idx: number, delta: -1 | 1) => {
    setQueue((prev) => reorderQueueItems(prev, idx, idx + delta));
  }, []);

  const handleQueueDrop = useCallback((targetIdx: number) => {
    setDragQueueIdx((fromIdx) => {
      if (fromIdx !== null && fromIdx !== targetIdx) {
        setQueue((prev) => reorderQueueItems(prev, fromIdx, targetIdx));
      }
      return null;
    });
    setDragOverQueueIdx(null);
  }, []);

  const handleRemoveQueueItem = useCallback((id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleRecallQueueItem = useCallback((item: AiQueuedInstruction) => {
    setQueue((prev) => prev.filter((q) => q.id !== item.id));
    setInputText(item.content);
    inputRef.current?.focus();
  }, []);

  const handleSteerQueueItem = useCallback(async (item: AiQueuedInstruction) => {
    if (!runningRef.current) return;
    setQueue((prev) => prev.filter((q) => q.id !== item.id));
    const ok = await sendSteerToActiveRun(item.content);
    if (!ok) {
      setQueue((prev) => [item, ...prev]);
    }
  }, [sendSteerToActiveRun]);

  const handleClearQueue = useCallback(() => {
    if (queue.length === 0) return;
    setConfirmDialog({
      title: "清空等候序列",
      content: `确定移除全部 ${queue.length} 条排队指令吗？`,
      okText: "清空",
      onConfirm: () => setQueue([])
    });
  }, [queue.length]);

  // 历史删除（全部走受控二次确认弹窗 + 执行中保护）
  const handleDeleteRecord = useCallback((record: AiInstructionRecord) => {
    if (record.status === "running") return;
    setConfirmDialog({
      title: "删除历史指令",
      content: `确定删除指令「${record.prompt.slice(0, 48)}${record.prompt.length > 48 ? "…" : ""}」及其执行结果吗？`,
      okText: "删除",
      onConfirm: () => {
        setRecords((prev) => {
          const next = prev.filter((item) => item.id !== record.id);
          setSelectedRecordId((cur) => (cur === record.id ? (next[0]?.id ?? "") : cur));
          return next;
        });
      }
    });
  }, []);

  const handleDeleteFilteredRecords = useCallback(() => {
    const deletable = filteredHistory.filter((item) => item.status !== "running");
    if (deletable.length === 0) return;
    const deletableIds = new Set(deletable.map((item) => item.id));
    setConfirmDialog({
      title: "批量删除筛选结果",
      content: `确定删除当前筛选命中的 ${deletable.length} 条历史指令吗？（执行中的任务将保留）`,
      okText: "删除",
      onConfirm: () => {
        setRecords((prev) => {
          const next = prev.filter((item) => !deletableIds.has(item.id));
          setSelectedRecordId((cur) => (cur && deletableIds.has(cur) ? (next[0]?.id ?? "") : cur));
          return next;
        });
      }
    });
  }, [filteredHistory]);

  const handleClearAllHistory = useCallback(() => {
    const deletable = records.filter((item) => item.status !== "running");
    if (deletable.length === 0) return;
    setConfirmDialog({
      title: "清空全部历史指令",
      content: `确定清空本空间全部 ${deletable.length} 条历史指令与结果吗？此操作不可撤销。`,
      okText: "清空全部",
      onConfirm: () => {
        setRecords((prev) => prev.filter((item) => item.status === "running"));
        setSelectedRecordId("");
      }
    });
  }, [records]);

  // 选中历史条目并定位
  const handleSelectHistoryRecord = useCallback((record: AiInstructionRecord, openResultTab = false) => {
    setSelectedRecordId(record.id);
    if (openResultTab && viewMode === "log") {
      setViewMode("result");
    } else if (viewMode !== "result") {
      const el = logListRef.current?.querySelector(`[data-record-id="${record.id}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    if (!historyDocked) {
      setHistoryOpen(false);
    }
  }, [historyDocked, viewMode]);

  // 输入框快捷键：Enter 发送/排队、Ctrl+Enter 插入当前、↑/↓ 遍历历史指令
  const handleComposerKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if ((event.ctrlKey || event.metaKey) && runningRef.current) {
        void handleInsertFromComposer();
      } else {
        handleSubmitInput();
      }
      return;
    }
    const el = event.currentTarget;
    const prompts = records.map((r) => r.prompt).filter(Boolean);
    if (prompts.length === 0) return;
    if (event.key === "ArrowUp" && el.selectionStart === 0 && el.selectionEnd === 0) {
      event.preventDefault();
      if (historyCursorRef.current === -1) {
        draftBeforeBrowseRef.current = inputText;
      }
      const nextCursor = Math.min(prompts.length - 1, historyCursorRef.current + 1);
      historyCursorRef.current = nextCursor;
      setInputText(prompts[nextCursor]);
      return;
    }
    if (event.key === "ArrowDown" && historyCursorRef.current >= 0 && el.selectionStart === el.value.length) {
      event.preventDefault();
      const nextCursor = historyCursorRef.current - 1;
      historyCursorRef.current = nextCursor;
      setInputText(nextCursor < 0 ? draftBeforeBrowseRef.current : prompts[nextCursor]);
    }
  }, [handleInsertFromComposer, handleSubmitInput, inputText, records]);

  // 复制 / 下载 / 打印结果
  const handleCopyText = useCallback(async (id: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? "" : cur)), 1600);
    } catch {
      // 忽略剪贴板权限限制
    }
  }, []);

  const handleDownloadResult = useCallback((record: AiInstructionRecord) => {
    const md = [
      `# ${record.prompt}`,
      "",
      `- 时间：${formatAiFullTime(record.createdAt)}`,
      `- 模型：${record.model}`,
      `- 状态：${statusMeta(record.status).label}`,
      "",
      record.content || record.error || "（无正文输出）"
    ].join("\n");
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ai-result-${record.id.slice(-8)}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }, []);

  const handlePrintResult = useCallback((record: AiInstructionRecord) => {
    const win = window.open("", "_blank", "width=860,height=680");
    if (!win) return;
    const escapedPrompt = record.prompt.replace(/[<>&]/gu, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c] ?? c));
    const escapedBody = (record.content || record.error || "（无正文输出）")
      .replace(/[<>&]/gu, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c] ?? c));
    win.document.write(
      `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapedPrompt}</title>`
      + `<style>body{font-family:Inter,"Microsoft YaHei",sans-serif;padding:24px;color:#0f172a;line-height:1.6}`
      + `h1{font-size:18px;margin:0 0 8px}pre{white-space:pre-wrap;background:#f8fafc;border:1px solid #cbd5e1;padding:12px;border-radius:6px;font-size:13px}</style>`
      + `</head><body><h1>${escapedPrompt}</h1><p style="color:#64748b;font-size:12px">${formatAiFullTime(record.createdAt)} · ${record.model}</p><pre>${escapedBody}</pre></body></html>`
    );
    win.document.close();
    win.focus();
    win.print();
  }, []);

  if (!open) return null;

  const modelOptions = (config.models?.length ? config.models : DEFAULT_CONFIG.models).map((m) => ({
    value: m.id,
    label: m.id === "deepseek-reasoner" ? "DeepSeek-R1" : m.id === "deepseek-chat" ? "DeepSeek-V3" : m.label
  }));

  const floatingStyle: CSSProperties = maximized
    ? {
      left: AI_WINDOW_MARGIN,
      top: AI_WINDOW_MARGIN,
      width: `calc(100vw - ${AI_WINDOW_MARGIN * 2}px)`,
      height: `calc(100vh - ${AI_WINDOW_MARGIN * 2}px)`
    }
    : {
      left: rect.x,
      top: rect.y,
      width: rect.width,
      height: rect.height
    };

  if (themeResolution.customBackground) {
    (floatingStyle as Record<string, string>)["--ai-custom-canvas-bg"] = themeResolution.customBackground;
  }

  // 最小化紧凑悬浮条
  if (minimized) {
    return (
      <div
        className="ai-assistant-minimized"
        data-ai-theme={themeResolution.variant}
        style={{ right: 18, bottom: 38 }}
        role="region"
        aria-label="AI 助手（已收起）"
      >
        <button type="button" className="ai-mini-expand" onClick={() => setMinimized(false)}>
          <Sparkles size={14} />
          <span>AI 助手</span>
          {running && <Loader2 size={12} className="ai-spin" />}
          {queue.length > 0 && <span className="ai-mini-badge">排队 {queue.length}</span>}
        </button>
        <WindowCloseButton onClick={onClose} aria-label="关闭 AI 助手" />
      </div>
    );
  }

  const contextMenuRecord = contextMenu ? records.find((r) => r.id === contextMenu.recordId) ?? null : null;

  // 渲染独立「结果」视口（供「结果」单页与「分屏」右栏共用）
  const renderResultPane = () => {
    if (!activeResultRecord) {
      return (
        <div className="ai-result-empty">
          <FileText size={24} />
          <span>暂无可浏览的执行结果</span>
        </div>
      );
    }
    const st = statusMeta(activeResultRecord.status);
    const hasPrev = resultIndex >= 0 && resultIndex < records.length - 1;
    const hasNext = resultIndex > 0;
    const displayText = activeResultRecord.content || activeResultRecord.error || "";

    return (
      <div className="ai-result-pane" data-testid="ai-result-pane">
        <div className="ai-result-toolbar">
          <div className="ai-result-nav">
            <Tooltip title="上一份（较早）">
              <button
                type="button"
                className="ai-icon-btn"
                disabled={!hasPrev}
                onClick={() => hasPrev && setSelectedRecordId(records[resultIndex + 1].id)}
                aria-label="上一份结果"
              >
                <ChevronLeft size={14} />
              </button>
            </Tooltip>
            <span className="ai-result-counter">
              {resultIndex >= 0 ? `${resultIndex + 1} / ${records.length}` : "—"}
            </span>
            <Tooltip title="下一份（较新）">
              <button
                type="button"
                className="ai-icon-btn"
                disabled={!hasNext}
                onClick={() => hasNext && setSelectedRecordId(records[resultIndex - 1].id)}
                aria-label="下一份结果"
              >
                <ChevronRight size={14} />
              </button>
            </Tooltip>
            <span className={`ai-status-dot ${st.className}`} />
            <span className="ai-result-title" title={activeResultRecord.prompt}>
              {activeResultRecord.prompt}
            </span>
          </div>
          <div className="ai-result-actions">
            <Tooltip title={resultRawMode ? "切换渲染视图" : "切换 Markdown 原文"}>
              <button
                type="button"
                className={`ai-mini-btn ${resultRawMode ? "active" : ""}`}
                onClick={() => setResultRawMode((v) => !v)}
              >
                <Code2 size={12} />
                <span>{resultRawMode ? "渲染" : "原文"}</span>
              </button>
            </Tooltip>
            <Tooltip title="复制结果">
              <button
                type="button"
                className="ai-icon-btn"
                onClick={() => void handleCopyText(`res-${activeResultRecord.id}`, displayText)}
                aria-label="复制结果"
              >
                {copiedId === `res-${activeResultRecord.id}` ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </Tooltip>
            <Tooltip title="下载 Markdown">
              <button
                type="button"
                className="ai-icon-btn"
                onClick={() => handleDownloadResult(activeResultRecord)}
                aria-label="下载结果"
              >
                <Download size={13} />
              </button>
            </Tooltip>
            <Tooltip title="打印结果">
              <button
                type="button"
                className="ai-icon-btn"
                onClick={() => handlePrintResult(activeResultRecord)}
                aria-label="打印结果"
              >
                <Printer size={13} />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="ai-result-meta-strip">
          <span>{formatAiFullTime(activeResultRecord.createdAt)}</span>
          <span>·</span>
          <span>{activeResultRecord.model}</span>
          <span>·</span>
          <span>{st.label}</span>
          {activeResultRecord.toolSteps.length > 0 && (
            <>
              <span>·</span>
              <span>工具调用 {activeResultRecord.toolSteps.length} 步</span>
            </>
          )}
          {activeResultRecord.steers.length > 0 && (
            <>
              <span>·</span>
              <span>插入指令 {activeResultRecord.steers.length} 条</span>
            </>
          )}
        </div>

        <div className="ai-result-scroll">
          {activeResultRecord.steers.length > 0 && (
            <div className="ai-result-steers">
              {activeResultRecord.steers.map((steer) => (
                <div key={steer.id} className="ai-steer-pill">
                  <CornerDownRight size={12} />
                  <span className="ai-steer-text">{steer.content}</span>
                  <span className={`ai-steer-badge is-${steer.status}`}>{steerStatusLabel(steer.status)}</span>
                </div>
              ))}
            </div>
          )}

          {activeResultRecord.error && (
            <div className="ai-error-banner">
              <AlertTriangle size={13} />
              <span>{activeResultRecord.error}</span>
            </div>
          )}

          {displayText ? (
            resultRawMode ? (
              <pre className="ai-result-raw">{displayText}</pre>
            ) : (
              <div className="ai-md-body ai-result-md">{renderSimpleMarkdown(displayText)}</div>
            )
          ) : activeResultRecord.status === "running" ? (
            <div className="ai-thinking-inline">
              <Loader2 size={14} className="ai-spin" />
              <span>{statusText || "正在生成结果..."}</span>
            </div>
          ) : (
            <div className="ai-result-empty-inline">—</div>
          )}

          {activeResultRecord.toolSteps.length > 0 && (
            <details className="ai-result-tools-summary">
              <summary>工具执行清单（{activeResultRecord.toolSteps.length} 项）</summary>
              <div className="ai-result-tools-list">
                {activeResultRecord.toolSteps.map((step) => (
                  <div key={step.callId} className="ai-result-tool-row">
                    <span className="ai-tool-name">{step.toolName}</span>
                    <span className="ai-tool-ms">{step.durationMs !== undefined ? `${step.durationMs}ms` : ""}</span>
                    <span className={`ai-tool-state is-${step.status}`}>{step.status}</span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      </div>
    );
  };

  // 渲染「日志」执行流视口
  const renderLogPane = () => (
    <div
      className="ai-messages-body"
      ref={logListRef}
      data-testid="ai-log-pane"
      onScroll={(ev) => {
        const el = ev.currentTarget;
        autoScrollRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
      }}
    >
      {chronologicalRecords.length === 0 ? (
        <div className="ai-empty-state">
          <div className="ai-empty-head">
            <Bot size={20} />
            <span>DeepSeek + Agent Harness 工程助手</span>
          </div>
          <div className="ai-quick-grid">
            {AI_QUICK_PROMPTS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="ai-quick-chip"
                onClick={() => handleSubmitInput(preset.prompt)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        chronologicalRecords.map((rec) => {
          const st = statusMeta(rec.status);
          const isSelected = activeResultRecord?.id === rec.id;
          return (
            <div
              key={rec.id}
              data-record-id={rec.id}
              className={`ai-record-group ${isSelected ? "is-selected" : ""}`}
              onClick={() => setSelectedRecordId(rec.id)}
            >
              {/* 用户指令卡 */}
              <div className="ai-msg ai-msg-user">
                <div className="ai-bubble ai-bubble-user">
                  <div className="ai-user-prompt-text">{rec.prompt}</div>
                  <div className="ai-user-prompt-meta">
                    <span>{formatAiShortTime(rec.createdAt)}</span>
                    <button
                      type="button"
                      className="ai-bubble-action"
                      title="填入输入框重新编辑"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setInputText(rec.prompt);
                        inputRef.current?.focus();
                      }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      className="ai-bubble-action"
                      title="在独立结果页查看"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSelectedRecordId(rec.id);
                        setViewMode("result");
                      }}
                    >
                      <FileText size={11} />
                    </button>
                    {rec.status !== "running" && (
                      <button
                        type="button"
                        className="ai-bubble-action"
                        title="删除该条记录"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          handleDeleteRecord(rec);
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 运行中插入的 Steer 补充/修正子条 */}
              {rec.steers.length > 0 && (
                <div className="ai-steer-list">
                  {rec.steers.map((steer) => (
                    <div key={steer.id} className="ai-steer-pill">
                      <CornerDownRight size={12} />
                      <span className="ai-steer-text">{steer.content}</span>
                      <span className={`ai-steer-badge is-${steer.status}`}>{steerStatusLabel(steer.status)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* 助手执行与回复卡 */}
              <div className="ai-msg ai-msg-assistant">
                <div className="ai-bubble ai-bubble-assistant">
                  <div className="ai-assistant-card-head">
                    <span className={`ai-status-dot ${st.className}`} />
                    <span className="ai-card-model">{rec.model}</span>
                    <span className="ai-card-status">{st.label}</span>
                    <div className="ai-card-head-right">
                      {rec.content && (
                        <button
                          type="button"
                          className="ai-card-mini-btn"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            void handleCopyText(`log-${rec.id}`, rec.content);
                          }}
                        >
                          {copiedId === `log-${rec.id}` ? <Check size={11} /> : <Copy size={11} />}
                          <span>复制</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="ai-card-mini-btn"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedRecordId(rec.id);
                          if (viewMode === "log") setViewMode("result");
                        }}
                      >
                        <FileText size={11} />
                        <span>看结果</span>
                      </button>
                    </div>
                  </div>

                  {rec.reasoning && (
                    <div className="ai-reasoning-box">
                      <button
                        type="button"
                        className="ai-collapse-toggle"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setExpandedReasoning((prev) => ({ ...prev, [rec.id]: !prev[rec.id] }));
                        }}
                      >
                        {expandedReasoning[rec.id] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <span>深度思考（{rec.reasoning.length} 字）</span>
                      </button>
                      {expandedReasoning[rec.id] && (
                        <div className="ai-reasoning-content">{rec.reasoning}</div>
                      )}
                    </div>
                  )}

                  {rec.toolSteps.length > 0 && (
                    <div className="ai-tools-timeline">
                      {rec.toolSteps.map((step) => {
                        const expanded = Boolean(expandedSteps[step.callId]);
                        const risk = riskTagMeta(step.riskLevel);
                        return (
                          <div key={step.callId} className={`ai-tool-card ai-tool-${step.status}`}>
                            <button
                              type="button"
                              className="ai-tool-row"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setExpandedSteps((prev) => ({ ...prev, [step.callId]: !prev[step.callId] }));
                              }}
                            >
                              {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                              <span className="ai-tool-status-icon">
                                {step.status === "running" && <Loader2 size={12} className="ai-spin" />}
                                {step.status === "waiting-approval" && <ShieldAlert size={12} className="ai-warn-icon" />}
                                {step.status === "done" && <CheckCircle2 size={12} className="ai-ok-icon" />}
                                {(step.status === "error" || step.status === "rejected") && (
                                  <XCircle size={12} className="ai-err-icon" />
                                )}
                              </span>
                              <Wrench size={11} className="ai-tool-wrench" />
                              <span className="ai-tool-name" title={step.toolTitle}>{step.toolName}</span>
                              <Tag color={risk.color} className="ai-risk-tag">{risk.label}</Tag>
                              {step.durationMs !== undefined && step.status !== "running" && (
                                <span className="ai-tool-ms">{step.durationMs}ms</span>
                              )}
                            </button>

                            {step.status === "waiting-approval" && step.approvalId && (
                              <div className="ai-approval-card" onClick={(ev) => ev.stopPropagation()}>
                                <div className="ai-approval-title">
                                  <ShieldAlert size={13} />
                                  <span>高危操作待确认：{step.toolTitle}</span>
                                </div>
                                <pre className="ai-approval-args">{JSON.stringify(step.args, null, 2)}</pre>
                                <div className="ai-approval-actions">
                                  <Button
                                    size="small"
                                    disabled={Boolean(approvingIds[step.approvalId])}
                                    onClick={() => void handleResolveApproval(step.approvalId!, false)}
                                  >
                                    拒绝
                                  </Button>
                                  <Button
                                    size="small"
                                    type="primary"
                                    danger
                                    loading={Boolean(approvingIds[step.approvalId])}
                                    onClick={() => void handleResolveApproval(step.approvalId!, true)}
                                  >
                                    批准执行
                                  </Button>
                                </div>
                              </div>
                            )}

                            {expanded && (
                              <div className="ai-tool-detail" onClick={(ev) => ev.stopPropagation()}>
                                <div className="ai-tool-detail-label">入参</div>
                                <pre className="ai-tool-pre">{JSON.stringify(step.args, null, 2)}</pre>
                                {step.preview && (
                                  <>
                                    <div className="ai-tool-detail-label">返回</div>
                                    <pre className="ai-tool-pre">{step.preview}</pre>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {rec.content && <div className="ai-md-body">{renderSimpleMarkdown(rec.content)}</div>}

                  {rec.status === "running" && !rec.content && rec.toolSteps.length === 0 && (
                    <div className="ai-thinking-inline">
                      <Loader2 size={13} className="ai-spin" />
                      <span>{statusText || "思考中..."}</span>
                    </div>
                  )}

                  {rec.error && (
                    <div className="ai-error-banner">
                      <AlertTriangle size={13} />
                      <span>{rec.error}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );

  const antdThemeConfig = useMemo(() => ({
    algorithm: themeResolution.isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: themeResolution.isDark
      ? {
        colorBgContainer: "#1e293b",
        colorBgElevated: "#172033",
        colorBorder: "#334155",
        colorText: "#e2e8f0",
        colorTextPlaceholder: "#94a3b8"
      }
      : undefined
  }), [themeResolution.isDark]);

  return (
    <ConfigProvider theme={antdThemeConfig}>
      <div
        id="ai-assistant-dialog"
        className={`ai-assistant-floating ${maximized ? "is-maximized" : ""}`}
        data-ai-theme={themeResolution.variant}
        style={floatingStyle}
        role="dialog"
        aria-label="AI 建模助手"
        aria-modal="false"
      >
      {/* 1. 顶部标题与控制条（拖拽移动 / 双击最大化 / 视图三态切换） */}
      <div
        className="ai-assistant-header"
        onPointerDown={beginWindowPointer("move")}
        onDoubleClick={() => setMaximized((v) => !v)}
      >
        <div className="ai-assistant-title-group">
          <Tooltip title={historyOpen ? "隐藏历史侧栏" : "展开历史侧栏"}>
            <button
              type="button"
              className={`ai-icon-btn ${historyOpen ? "active" : ""}`}
              onClick={() => setHistoryOpen((v) => !v)}
              aria-label="切换历史侧栏"
            >
              <PanelLeft size={14} />
            </button>
          </Tooltip>
          <Sparkles size={15} className="ai-brand-icon" />
          <strong>AI 助手</strong>
          <span className={`ai-ws-pill ${wsSnapshot.status === "open" ? "online" : "offline"}`}>
            <span className="ai-ws-dot" />
            {wsSnapshot.status === "open" ? "画布在线" : "离线"}
          </span>
        </div>

        {/* 单行分页切换：日志 / 结果 / 分屏 */}
        <div className="ai-view-tabs" role="tablist" aria-label="AI 视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "log"}
            className={`ai-view-tab ${viewMode === "log" ? "active" : ""}`}
            onClick={() => setViewMode("log")}
          >
            <ScrollText size={12} />
            <span>日志</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "result"}
            className={`ai-view-tab ${viewMode === "result" ? "active" : ""}`}
            onClick={() => setViewMode("result")}
          >
            <FileText size={12} />
            <span>结果</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "split"}
            className={`ai-view-tab ${viewMode === "split" ? "active" : ""}`}
            onClick={() => setViewMode("split")}
          >
            <Columns2 size={12} />
            <span>分屏</span>
          </button>
        </div>

        <div className="ai-assistant-header-actions">
          <Select
            size="small"
            value={selectedModel}
            options={modelOptions}
            onChange={(val) => setSelectedModel(val)}
            className="ai-model-select"
            popupMatchSelectWidth={false}
          />
          <Tooltip title="开启新上下文会话（保留历史列表）">
            <button type="button" className="ai-icon-btn" onClick={() => void handleResetSession()} aria-label="新会话">
              <RotateCcw size={13} />
            </button>
          </Tooltip>
          <Tooltip title="模型与接入配置">
            <button
              type="button"
              className={`ai-icon-btn ${settingsOpen ? "active" : ""}`}
              onClick={() => setSettingsOpen((v) => !v)}
              aria-label="打开 AI 配置"
            >
              <Settings size={13} />
            </button>
          </Tooltip>
          <Tooltip title={maximized ? "还原窗口大小" : "最大化"}>
            <button
              type="button"
              className="ai-icon-btn"
              onClick={() => setMaximized((v) => !v)}
              aria-label={maximized ? "还原窗口" : "最大化窗口"}
            >
              <Maximize2 size={13} />
            </button>
          </Tooltip>
          <Tooltip title="收起为浮条">
            <button type="button" className="ai-icon-btn" onClick={() => setMinimized(true)} aria-label="收起窗口">
              <Minimize2 size={13} />
            </button>
          </Tooltip>
          <WindowCloseButton onClick={onClose} aria-label="关闭 AI 助手" />
        </div>
      </div>

      {/* 2. 可折叠配置抽屉（区分服务端共享密钥与个人独立运行参数） */}
      {settingsOpen && (
        <div className="ai-settings-drawer">
          <div className="ai-settings-grid">
            <label className="ai-settings-row">
              <span>DeepSeek API Key（服务端共享）</span>
              <div className="ai-settings-inline">
                <Input.Password
                  size="small"
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder={config.hasApiKey ? `已配置 ${config.apiKeyMasked}（留空保持不变）` : "输入 sk-..."}
                />
              </div>
            </label>
            <label className="ai-settings-row">
              <span>API 地址</span>
              <Input
                size="small"
                value={baseUrlDraft}
                onChange={(e) => setBaseUrlDraft(e.target.value)}
                placeholder="https://api.deepseek.com"
              />
            </label>
            <div className="ai-settings-row-split">
              <label className="ai-settings-row">
                <span>个人审批策略</span>
                <Select
                  size="small"
                  value={selectedPolicy}
                  options={APPROVAL_POLICY_OPTIONS}
                  onChange={(val) => setSelectedPolicy(val)}
                />
              </label>
              <label className="ai-settings-row ai-steps-input">
                <span>个人最大步数</span>
                <InputNumber
                  size="small"
                  min={1}
                  max={30}
                  value={personalMaxSteps}
                  onChange={(val) => setPersonalMaxSteps(typeof val === "number" ? val : 12)}
                />
              </label>
            </div>
          </div>
          <div className="ai-settings-footer">
            <span className={`ai-settings-notice ${configNotice ? (configNotice.ok ? "ok" : "err") : ""}`}>
              {configNotice?.text ?? (config.hasApiKey ? `当前密钥：${config.apiKeyMasked}` : "未配置密钥")}
            </span>
            <div className="ai-settings-btns">
              <Button size="small" icon={<PlugZap size={12} />} loading={testingConn} onClick={() => void handleTestConnection()}>
                测通
              </Button>
              <Button size="small" type="primary" loading={savingConfig} onClick={() => void handleSaveConfig()}>
                保存
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 3. 主体区域：左侧历史指令侧栏 + 右侧主视口（日志 / 结果 / 分屏） */}
      <div className="ai-workspace-shell">
        {historyOpen && (
          <>
            <aside
              className={`ai-history-sidebar ${historyDocked ? "is-docked" : "is-overlay"}`}
              style={{ width: historyWidth }}
              aria-label="历史指令"
            >
              <div className="ai-history-head">
                <span className="ai-history-title">
                  <History size={13} />
                  <span>历史指令</span>
                  <span className="ai-history-count">{filteredHistory.length}/{records.length}</span>
                </span>
                <div className="ai-history-head-actions">
                  <Tooltip title={historyDocked ? "切换悬浮侧栏" : "固定侧栏"}>
                    <button
                      type="button"
                      className="ai-icon-btn"
                      onClick={() => setHistoryDocked((v) => !v)}
                      aria-label={historyDocked ? "切换悬浮侧栏" : "固定侧栏"}
                    >
                      {historyDocked ? <Pin size={12} /> : <PinOff size={12} />}
                    </button>
                  </Tooltip>
                  <Tooltip title="清空全部历史">
                    <button
                      type="button"
                      className="ai-icon-btn"
                      disabled={records.every((r) => r.status === "running")}
                      onClick={handleClearAllHistory}
                      aria-label="清空全部历史"
                    >
                      <Trash2 size={12} />
                    </button>
                  </Tooltip>
                  <button
                    type="button"
                    className="ai-icon-btn"
                    onClick={() => setHistoryOpen(false)}
                    aria-label="收起历史侧栏"
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>

              <div className="ai-history-filters">
                <div className="ai-history-search-wrap">
                  <Search size={12} className="ai-history-search-icon" />
                  <input
                    type="text"
                    className="ai-history-search-input"
                    value={historyKeyword}
                    onChange={(e) => setHistoryKeyword(e.target.value)}
                    placeholder="检索指令或结果..."
                    aria-label="搜索历史指令"
                  />
                  {historyKeyword && (
                    <button
                      type="button"
                      className="ai-history-search-clear"
                      onClick={() => setHistoryKeyword("")}
                      aria-label="清空搜索词"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
                <div className="ai-history-filter-row">
                  <Select
                    size="small"
                    value={historyTimeFilter}
                    options={TIME_FILTER_OPTIONS}
                    onChange={(val) => setHistoryTimeFilter(val)}
                    className="ai-filter-select"
                    popupMatchSelectWidth={false}
                  />
                  <Select
                    size="small"
                    value={historyStatusFilter}
                    options={STATUS_FILTER_OPTIONS}
                    onChange={(val) => setHistoryStatusFilter(val)}
                    className="ai-filter-select"
                    popupMatchSelectWidth={false}
                  />
                </div>
              </div>

              <div className="ai-history-list">
                {filteredHistory.length === 0 ? (
                  <div className="ai-history-empty">—</div>
                ) : (
                  filteredHistory.map((item) => {
                    const st = statusMeta(item.status);
                    const isSelected = activeResultRecord?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`ai-history-item ${isSelected ? "is-active" : ""}`}
                        onClick={() => handleSelectHistoryRecord(item)}
                        onDoubleClick={() => handleSelectHistoryRecord(item, true)}
                        onContextMenu={(ev: ReactMouseEvent<HTMLDivElement>) => {
                          ev.preventDefault();
                          setContextMenu({ x: ev.clientX, y: ev.clientY, recordId: item.id });
                        }}
                      >
                        <div className="ai-history-item-top">
                          <span className={`ai-status-dot ${st.className}`} title={st.label} />
                          <span className="ai-history-item-prompt">
                            {renderHighlightedText(item.prompt, historyKeyword)}
                          </span>
                        </div>
                        <div className="ai-history-item-bottom">
                          <span className="ai-history-item-meta">
                            {formatAiShortTime(item.createdAt)}
                            {item.toolSteps.length > 0 ? ` · ${item.toolSteps.length}步` : ""}
                            {item.steers.length > 0 ? ` · +${item.steers.length}插` : ""}
                          </span>
                          <div className="ai-history-item-actions" onClick={(ev) => ev.stopPropagation()}>
                            <button
                              type="button"
                              className="ai-history-mini-btn"
                              title="填入输入框"
                              onClick={() => {
                                setInputText(item.prompt);
                                inputRef.current?.focus();
                              }}
                            >
                              <Pencil size={11} />
                            </button>
                            <button
                              type="button"
                              className="ai-history-mini-btn is-danger"
                              title={item.status === "running" ? "执行中不可删除" : "删除该条历史"}
                              disabled={item.status === "running"}
                              onClick={() => handleDeleteRecord(item)}
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {(historyKeyword || historyTimeFilter !== "all" || historyStatusFilter !== "all") && filteredHistory.length > 0 && (
                <div className="ai-history-foot">
                  <button
                    type="button"
                    className="ai-history-batch-del"
                    onClick={handleDeleteFilteredRecords}
                  >
                    <Trash2 size={11} />
                    <span>删除筛选结果（{filteredHistory.filter((i) => i.status !== "running").length}）</span>
                  </button>
                </div>
              )}
            </aside>

            {historyDocked && (
              <div
                className="ai-pane-splitter"
                onPointerDown={beginPaneResize("history")}
                role="separator"
                aria-orientation="vertical"
                aria-label="调节历史侧栏宽度"
              />
            )}
          </>
        )}

        {/* 右侧主视口 */}
        <div className="ai-main-column">
          <div className={`ai-content-stage is-${viewMode}`} ref={splitContainerRef}>
            {viewMode === "log" && renderLogPane()}
            {viewMode === "result" && renderResultPane()}
            {viewMode === "split" && (
              <>
                <div className="ai-split-left" style={{ flexBasis: `${Math.round(splitRatio * 100)}%` }}>
                  {renderLogPane()}
                </div>
                <div
                  className="ai-pane-splitter"
                  onPointerDown={beginPaneResize("split")}
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="调节分屏比例"
                />
                <div className="ai-split-right" style={{ flexBasis: `${Math.round((1 - splitRatio) * 100)}%` }}>
                  {renderResultPane()}
                </div>
              </>
            )}
          </div>

          {/* 4. 等候序列托盘（排队 / 拖拽排序 / 上移下移 / 插入当前 / 撤回编辑 / 删除） */}
          {queue.length > 0 && (
            <div className="ai-queue-tray" data-testid="ai-queue-tray">
              <div className="ai-queue-head">
                <button
                  type="button"
                  className="ai-queue-toggle"
                  onClick={() => setQueueCollapsed((v) => !v)}
                >
                  {queueCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  <ListOrdered size={12} />
                  <span>等候序列（{queue.length}）</span>
                </button>
                <button
                  type="button"
                  className="ai-queue-clear-btn"
                  onClick={handleClearQueue}
                >
                  清空队列
                </button>
              </div>
              {!queueCollapsed && (
                <div className="ai-queue-list">
                  {queue.map((item, idx) => (
                    <div
                      key={item.id}
                      className={`ai-queue-item ${dragOverQueueIdx === idx ? "is-drag-over" : ""}`}
                      draggable
                      onDragStart={(ev: DragEvent<HTMLDivElement>) => {
                        setDragQueueIdx(idx);
                        ev.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(ev: DragEvent<HTMLDivElement>) => {
                        ev.preventDefault();
                        if (dragOverQueueIdx !== idx) setDragOverQueueIdx(idx);
                      }}
                      onDrop={(ev: DragEvent<HTMLDivElement>) => {
                        ev.preventDefault();
                        handleQueueDrop(idx);
                      }}
                      onDragEnd={() => {
                        setDragQueueIdx(null);
                        setDragOverQueueIdx(null);
                      }}
                    >
                      <span className="ai-queue-drag" title="拖拽调整执行顺序">
                        <GripVertical size={12} />
                      </span>
                      <span className="ai-queue-index">#{idx + 1}</span>
                      <span className="ai-queue-text" title={item.content}>{item.content}</span>
                      <div className="ai-queue-actions">
                        <button
                          type="button"
                          className="ai-queue-btn"
                          disabled={idx === 0}
                          title="上移"
                          onClick={() => handleMoveQueueItem(idx, -1)}
                          aria-label="上移排队指令"
                        >
                          <ArrowUp size={11} />
                        </button>
                        <button
                          type="button"
                          className="ai-queue-btn"
                          disabled={idx === queue.length - 1}
                          title="下移"
                          onClick={() => handleMoveQueueItem(idx, 1)}
                          aria-label="下移排队指令"
                        >
                          <ArrowDown size={11} />
                        </button>
                        {running && (
                          <button
                            type="button"
                            className="ai-queue-btn is-steer"
                            title="立即插入当前运行任务"
                            onClick={() => void handleSteerQueueItem(item)}
                          >
                            <CornerDownRight size={11} />
                            <span>插入</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="ai-queue-btn"
                          title="撤回到输入框编辑"
                          onClick={() => handleRecallQueueItem(item)}
                          aria-label="撤回排队指令"
                        >
                          <Pencil size={11} />
                        </button>
                        <button
                          type="button"
                          className="ai-queue-btn is-danger"
                          title="删除该排队指令"
                          onClick={() => handleRemoveQueueItem(item.id)}
                          aria-label="删除排队指令"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 5. 底部输入与控制区 */}
          <div className="ai-assistant-footer">
            {statusText && (
              <div className="ai-status-strip">
                {running && <Loader2 size={12} className="ai-spin" />}
                <span>{statusText}</span>
              </div>
            )}
            <div className="ai-composer-row">
              <textarea
                id="ai-assistant-input"
                ref={inputRef}
                className="ai-composer-textarea"
                rows={2}
                value={inputText}
                onChange={(e) => {
                  setInputText(e.target.value);
                  historyCursorRef.current = -1;
                }}
                onKeyDown={handleComposerKeyDown}
                placeholder={
                  running
                    ? "执行中：Enter 加入排队 · Ctrl+Enter 插入当前任务 · ↑/↓ 历史"
                    : "输入建模/排错/导出指令（Enter 发送 · Shift+Enter 换行 · ↑/↓ 历史）"
                }
              />
              <div className="ai-composer-btns">
                {running ? (
                  <>
                    <Tooltip title="将输入内容作为补充/修正立即注入当前运行任务（Ctrl+Enter）">
                      <Button
                        size="small"
                        className="ai-steer-btn"
                        icon={<CornerDownRight size={13} />}
                        disabled={!inputText.trim()}
                        onClick={() => void handleInsertFromComposer()}
                      >
                        插入
                      </Button>
                    </Tooltip>
                    <Tooltip title="加入等候序列，当前任务完成后自动执行（Enter）">
                      <Button
                        id="ai-assistant-send-btn"
                        type="primary"
                        size="small"
                        className="ai-queue-submit-btn"
                        icon={<ListOrdered size={13} />}
                        disabled={!inputText.trim()}
                        onClick={() => handleSubmitInput()}
                      >
                        排队
                      </Button>
                    </Tooltip>
                    <Tooltip title="停止当前执行">
                      <Button
                        danger
                        size="small"
                        icon={<Square size={12} />}
                        onClick={handleStop}
                        aria-label="停止执行"
                      />
                    </Tooltip>
                  </>
                ) : (
                  <Button
                    id="ai-assistant-send-btn"
                    type="primary"
                    icon={<SendHorizontal size={14} />}
                    disabled={!inputText.trim()}
                    onClick={() => handleSubmitInput()}
                    className="ai-send-btn"
                  >
                    发送
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 历史项右键菜单 */}
      {contextMenu && contextMenuRecord && (
        <div
          className="ai-context-menu"
          style={{ left: Math.min(contextMenu.x, window.innerWidth - 180), top: Math.min(contextMenu.y, window.innerHeight - 190) }}
          onClick={(ev) => ev.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              handleSelectHistoryRecord(contextMenuRecord, true);
              setContextMenu(null);
            }}
          >
            <FileText size={12} />
            <span>在结果页查看</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInputText(contextMenuRecord.prompt);
              inputRef.current?.focus();
              setContextMenu(null);
            }}
          >
            <Pencil size={12} />
            <span>填入输入框</span>
          </button>
          <button
            type="button"
            className="is-danger"
            disabled={contextMenuRecord.status === "running"}
            onClick={() => {
              setContextMenu(null);
              handleDeleteRecord(contextMenuRecord);
            }}
          >
            <Trash2 size={12} />
            <span>删除此条</span>
          </button>
          <div className="ai-context-divider" />
          <button
            type="button"
            className="is-danger"
            disabled={filteredHistory.every((r) => r.status === "running")}
            onClick={() => {
              setContextMenu(null);
              handleDeleteFilteredRecords();
            }}
          >
            <Trash2 size={12} />
            <span>删除当前筛选结果</span>
          </button>
          <button
            type="button"
            className="is-danger"
            disabled={records.every((r) => r.status === "running")}
            onClick={() => {
              setContextMenu(null);
              handleClearAllHistory();
            }}
          >
            <Trash2 size={12} />
            <span>清空全部历史</span>
          </button>
        </div>
      )}

      {/* 8 向自由拖拽缩放手柄（最大化时隐藏） */}
      {!maximized && RESIZE_DIRECTIONS.map((dir) => (
        <div
          key={dir}
          className={`ai-resize-edge ai-resize-${dir}`}
          onPointerDown={beginWindowPointer(dir)}
          aria-hidden="true"
        />
      ))}

      {/* 高危删除/清空受控二次确认模态框（零静态调用警告，高于浮窗层级） */}
      <Modal
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title}
        centered
        width={400}
        zIndex={1040}
        onCancel={() => setConfirmDialog(null)}
        footer={[
          <Button key="cancel" autoFocus onClick={() => setConfirmDialog(null)}>
            取消
          </Button>,
          <Button
            key="ok"
            type="primary"
            danger
            onClick={() => {
              const fn = confirmDialog?.onConfirm;
              setConfirmDialog(null);
              fn?.();
            }}
          >
            {confirmDialog?.okText ?? "确认"}
          </Button>
        ]}
      >
        <p style={{ margin: 0 }}>{confirmDialog?.content}</p>
      </Modal>
      </div>
    </ConfigProvider>
  );
}
