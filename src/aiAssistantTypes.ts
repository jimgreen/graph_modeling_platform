import { isLightCanvasBackground, type CanvasThemeMode } from "./canvasTheme";

export type ApprovalPolicy = "destructive-only" | "all-writes" | "auto";
export type ToolRiskLevel = "read" | "write" | "control" | "destructive";
export type AiViewMode = "log" | "result" | "split";
export type AiHistoryStatus = "running" | "done" | "error" | "aborted";
export type AiTimeFilter = "all" | "today" | "24h" | "7d" | "30d";
export type AiStatusFilter = "all" | AiHistoryStatus;
export type AiThemeVariant = "light" | "dark" | "custom-light" | "custom-dark";

export interface AiModelOption {
  id: string;
  label: string;
  supportsReasoning: boolean;
}

export interface AiPublicConfig {
  hasApiKey: boolean;
  apiKeyMasked: string;
  apiKeySource: "file" | "env" | "none";
  baseUrl: string;
  model: string;
  maxSteps: number;
  approvalPolicy: ApprovalPolicy;
  temperature: number;
  savedAt: string | null;
  models: AiModelOption[];
}

export interface ToolExecutionStep {
  callId: string;
  step: number;
  toolName: string;
  toolTitle: string;
  riskLevel: ToolRiskLevel;
  args: Record<string, unknown>;
  status: "running" | "waiting-approval" | "done" | "error" | "rejected";
  approvalId?: string;
  approvalDescription?: string;
  approvalReason?: string;
  durationMs?: number;
  preview?: string;
}

export interface AiSteerEntry {
  id: string;
  steerId?: string;
  content: string;
  createdAt: number;
  status: "sending" | "queued" | "applied" | "failed";
  error?: string;
}

export interface AiQueuedInstruction {
  id: string;
  content: string;
  createdAt: number;
}

export interface AiInstructionRecord {
  id: string;
  runId?: string;
  sessionId: string;
  spaceId: string;
  prompt: string;
  model: string;
  status: AiHistoryStatus;
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
  reasoning: string;
  content: string;
  toolSteps: ToolExecutionStep[];
  steers: AiSteerEntry[];
  error?: string;
}

export interface AiWindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AiUserPreferences {
  model?: string;
  approvalPolicy?: ApprovalPolicy;
  maxSteps?: number;
  temperature?: number;
  viewMode?: AiViewMode;
  historyOpen?: boolean;
  historyDocked?: boolean;
  historyWidth?: number;
  splitRatio?: number;
  maximized?: boolean;
}

export interface AiHistoryFilterCriteria {
  keyword: string;
  timeFilter: AiTimeFilter;
  statusFilter: AiStatusFilter;
  now?: number;
}

export interface AiThemeResolution {
  variant: AiThemeVariant;
  isDark: boolean;
  customBackground?: string;
}

export const AI_WINDOW_DEFAULT_WIDTH = 920;
export const AI_WINDOW_DEFAULT_HEIGHT = 640;
export const AI_WINDOW_MIN_WIDTH = 520;
export const AI_WINDOW_MIN_HEIGHT = 420;
export const AI_WINDOW_MARGIN = 12;
export const AI_HISTORY_MIN_WIDTH = 200;
export const AI_HISTORY_MAX_WIDTH = 380;
export const AI_HISTORY_DEFAULT_WIDTH = 248;

const STORAGE_RECT_KEY = "gmp.aiAssistant.windowRect.v2";
const STORAGE_PREFS_KEY = "gmp.aiAssistant.userPrefs.v2";
const STORAGE_HISTORY_PREFIX = "gmp.aiAssistant.history.v2.";
const MAX_STORED_RECORDS = 120;
const MAX_STORED_PREVIEW_CHARS = 3000;

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function createAiId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function clampAiWindowRect(rect: AiWindowRect): AiWindowRect {
  if (typeof window === "undefined") return rect;
  const maxW = Math.max(AI_WINDOW_MIN_WIDTH, window.innerWidth - AI_WINDOW_MARGIN * 2);
  const maxH = Math.max(AI_WINDOW_MIN_HEIGHT, window.innerHeight - AI_WINDOW_MARGIN * 2);
  const width = Math.max(AI_WINDOW_MIN_WIDTH, Math.min(Math.round(rect.width), maxW));
  const height = Math.max(AI_WINDOW_MIN_HEIGHT, Math.min(Math.round(rect.height), maxH));
  const x = Math.max(AI_WINDOW_MARGIN, Math.min(Math.round(rect.x), window.innerWidth - width - AI_WINDOW_MARGIN));
  const y = Math.max(AI_WINDOW_MARGIN, Math.min(Math.round(rect.y), window.innerHeight - height - AI_WINDOW_MARGIN));
  return { x, y, width, height };
}

export function defaultAiWindowRect(): AiWindowRect {
  if (typeof window === "undefined") {
    return { x: 240, y: 64, width: AI_WINDOW_DEFAULT_WIDTH, height: AI_WINDOW_DEFAULT_HEIGHT };
  }
  const width = Math.min(AI_WINDOW_DEFAULT_WIDTH, Math.max(AI_WINDOW_MIN_WIDTH, window.innerWidth - 64));
  const height = Math.min(AI_WINDOW_DEFAULT_HEIGHT, Math.max(AI_WINDOW_MIN_HEIGHT, window.innerHeight - 96));
  return clampAiWindowRect({
    x: window.innerWidth - width - 20,
    y: Math.max(54, window.innerHeight - height - 38),
    width,
    height
  });
}

export function loadAiWindowRect(): AiWindowRect {
  const storage = safeLocalStorage();
  if (!storage) return defaultAiWindowRect();
  try {
    const raw = storage.getItem(STORAGE_RECT_KEY);
    if (!raw) return defaultAiWindowRect();
    const parsed = JSON.parse(raw) as Partial<AiWindowRect>;
    if (
      typeof parsed?.x === "number" && Number.isFinite(parsed.x)
      && typeof parsed?.y === "number" && Number.isFinite(parsed.y)
      && typeof parsed?.width === "number" && Number.isFinite(parsed.width)
      && typeof parsed?.height === "number" && Number.isFinite(parsed.height)
    ) {
      return clampAiWindowRect({ x: parsed.x, y: parsed.y, width: parsed.width, height: parsed.height });
    }
  } catch {
    // 忽略损坏缓存
  }
  return defaultAiWindowRect();
}

export function saveAiWindowRect(rect: AiWindowRect): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_RECT_KEY, JSON.stringify(rect));
  } catch {
    // 忽略配额限制
  }
}

export function loadAiUserPreferences(): AiUserPreferences {
  const storage = safeLocalStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as AiUserPreferences) : {};
  } catch {
    return {};
  }
}

export function saveAiUserPreferences(prefs: AiUserPreferences): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略配额限制
  }
}

function historyStorageKey(spaceId: string): string {
  const safeSpace = (spaceId || "default").trim() || "default";
  return `${STORAGE_HISTORY_PREFIX}${safeSpace}`;
}

export function loadAiInstructionHistory(spaceId: string): AiInstructionRecord[] {
  const storage = safeLocalStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(historyStorageKey(spaceId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is AiInstructionRecord => Boolean(item && typeof item === "object" && typeof item.id === "string"))
      .slice(0, MAX_STORED_RECORDS)
      .map((item) => ({
        ...item,
        // 页面刷新后遗留的 running 状态修正为已中止，避免无法删除
        status: item.status === "running" ? "aborted" : item.status,
        toolSteps: Array.isArray(item.toolSteps) ? item.toolSteps : [],
        steers: Array.isArray(item.steers) ? item.steers : [],
        reasoning: typeof item.reasoning === "string" ? item.reasoning : "",
        content: typeof item.content === "string" ? item.content : ""
      }));
  } catch {
    return [];
  }
}

export function saveAiInstructionHistory(spaceId: string, records: AiInstructionRecord[]): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  const compact = records.slice(0, MAX_STORED_RECORDS).map((rec) => ({
    ...rec,
    toolSteps: rec.toolSteps.map((step) => ({
      ...step,
      preview: typeof step.preview === "string" && step.preview.length > MAX_STORED_PREVIEW_CHARS
        ? `${step.preview.slice(0, MAX_STORED_PREVIEW_CHARS)}...`
        : step.preview
    }))
  }));
  try {
    storage.setItem(historyStorageKey(spaceId), JSON.stringify(compact));
  } catch {
    // 超出 localStorage 配额时自动裁剪旧条目后重试
    try {
      storage.setItem(historyStorageKey(spaceId), JSON.stringify(compact.slice(0, 40)));
    } catch {
      // 忽略
    }
  }
}

/** 根据主画面 themeMode（light / dark / custom）及自定义画布背景色，计算 AI 窗口同步跟随的主题变体。 */
export function resolveAiThemeVariant(
  themeMode: unknown,
  customBackground?: unknown
): AiThemeResolution {
  const mode: CanvasThemeMode = themeMode === "dark" || themeMode === "custom" ? themeMode : "light";
  if (mode === "dark") {
    return { variant: "dark", isDark: true };
  }
  if (mode === "custom") {
    const bg = typeof customBackground === "string" ? customBackground.trim() : "";
    const lightBg = bg ? isLightCanvasBackground(bg) : false;
    return {
      variant: lightBg ? "custom-light" : "custom-dark",
      isDark: !lightBg,
      customBackground: bg || undefined
    };
  }
  return { variant: "light", isDark: false };
}

/** 按关键词、时间范围与执行状态过滤历史指令（供侧栏与单元测试共用）。 */
export function filterAiInstructionHistory(
  records: readonly AiInstructionRecord[],
  criteria: AiHistoryFilterCriteria
): AiInstructionRecord[] {
  const now = criteria.now ?? Date.now();
  const keyword = criteria.keyword.trim().toLowerCase();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();

  return records.filter((item) => {
    if (criteria.statusFilter !== "all" && item.status !== criteria.statusFilter) {
      return false;
    }
    if (criteria.timeFilter !== "all") {
      const ts = item.createdAt;
      if (criteria.timeFilter === "today" && ts < todayMs) return false;
      if (criteria.timeFilter === "24h" && now - ts > 24 * 60 * 60 * 1000) return false;
      if (criteria.timeFilter === "7d" && now - ts > 7 * 24 * 60 * 60 * 1000) return false;
      if (criteria.timeFilter === "30d" && now - ts > 30 * 24 * 60 * 60 * 1000) return false;
    }
    if (keyword) {
      const steerText = item.steers.map((s) => s.content).join(" ");
      const haystack = `${item.prompt}\n${item.content}\n${steerText}\n${item.error ?? ""}`.toLowerCase();
      if (!haystack.includes(keyword)) return false;
    }
    return true;
  });
}

export function formatAiShortTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (
    d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate()
  ) {
    return `${hh}:${mm}`;
  }
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  return `${mo}-${da} ${hh}:${mm}`;
}

export function formatAiFullTime(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${y}-${mo}-${da} ${hh}:${mm}:${ss}`;
}

export function reorderQueueItems<T>(list: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length || fromIndex === toIndex) {
    return [...list];
  }
  const copy = [...list];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy;
}
