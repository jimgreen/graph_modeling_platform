import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Button, Input, InputNumber, Select, Tag, Tooltip } from "antd";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Maximize2,
  Minimize2,
  PlugZap,
  RotateCcw,
  SendHorizontal,
  Settings,
  ShieldAlert,
  Sparkles,
  Square,
  Wrench,
  XCircle
} from "lucide-react";
import { WindowCloseButton } from "./WindowCloseButton";
import { apiPath } from "./config";
import { useRuntimeWsIndicatorSnapshot } from "./runtimeWsIndicatorStore";

export type ApprovalPolicy = "destructive-only" | "all-writes" | "auto";
export type ToolRiskLevel = "read" | "write" | "control" | "destructive";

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

export interface AssistantChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  toolSteps?: ToolExecutionStep[];
  streaming?: boolean;
  error?: string;
  createdAt: number;
}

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

const DEFAULT_WIDTH = 440;
const DEFAULT_HEIGHT = 640;
const MIN_WIDTH = 360;
const MIN_HEIGHT = 420;
const WINDOW_MARGIN = 12;

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function clampWindowRect(rect: { x: number; y: number; width: number; height: number }) {
  if (typeof window === "undefined") return rect;
  const maxW = Math.max(MIN_WIDTH, window.innerWidth - WINDOW_MARGIN * 2);
  const maxH = Math.max(MIN_HEIGHT, window.innerHeight - WINDOW_MARGIN * 2);
  const width = Math.max(MIN_WIDTH, Math.min(rect.width, maxW));
  const height = Math.max(MIN_HEIGHT, Math.min(rect.height, maxH));
  const x = Math.max(WINDOW_MARGIN, Math.min(rect.x, window.innerWidth - width - WINDOW_MARGIN));
  const y = Math.max(WINDOW_MARGIN, Math.min(rect.y, window.innerHeight - height - WINDOW_MARGIN));
  return { x, y, width, height };
}

function initialWindowRect() {
  if (typeof window === "undefined") {
    return { x: 800, y: 72, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  }
  const width = Math.min(DEFAULT_WIDTH, Math.max(MIN_WIDTH, window.innerWidth - WINDOW_MARGIN * 2));
  const height = Math.min(DEFAULT_HEIGHT, Math.max(MIN_HEIGHT, window.innerHeight - 96));
  return clampWindowRect({
    x: window.innerWidth - width - 16,
    y: Math.max(56, window.innerHeight - height - 42),
    width,
    height
  });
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
      const code = firstNewline >= 0 ? segment.slice(firstNewline + 1) : segment;
      blocks.push(
        <pre key={`code-${segIndex}`} className="ai-md-code-block">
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
      // 表格块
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
      // 标题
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
      // 列表项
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

function riskTagMeta(risk: ToolRiskLevel): { color: string; label: string } {
  if (risk === "destructive") return { color: "red", label: "高危" };
  if (risk === "control") return { color: "blue", label: "画布" };
  if (risk === "write") return { color: "orange", label: "写入" };
  return { color: "default", label: "只读" };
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
 * 基于 DeepSeek + Agent Harness 的非模态可交互 AI 助手悬浮弹窗。
 */
export function AiAssistantDialog({ open, onClose, scope }: AiAssistantDialogProps) {
  const wsSnapshot = useRuntimeWsIndicatorSnapshot();
  const [rect, setRect] = useState(initialWindowRect);
  const [minimized, setMinimized] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [config, setConfig] = useState<AiPublicConfig>(DEFAULT_CONFIG);
  const [selectedModel, setSelectedModel] = useState<string>(DEFAULT_CONFIG.model);
  const [selectedPolicy, setSelectedPolicy] = useState<ApprovalPolicy>(DEFAULT_CONFIG.approvalPolicy);

  // 设置面板草稿
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState(DEFAULT_CONFIG.baseUrl);
  const [maxStepsDraft, setMaxStepsDraft] = useState<number>(DEFAULT_CONFIG.maxSteps);
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [configNotice, setConfigNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // 对话状态
  const [sessionId, setSessionId] = useState(() => createId("ai-sess"));
  const [messages, setMessages] = useState<AssistantChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [running, setRunning] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({});
  const [approvingIds, setApprovingIds] = useState<Record<string, boolean>>({});

  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const autoScrollRef = useRef(true);
  const dragStateRef = useRef<{
    mode: "move" | "resize";
    startX: number;
    startY: number;
    origin: { x: number; y: number; width: number; height: number };
  } | null>(null);

  const currentSpaceId = typeof scope.currentSpaceId === "string" && scope.currentSpaceId.trim()
    ? scope.currentSpaceId.trim()
    : "default";
  const activeModelSummary = useMemo(() => summarizeActiveModel(scope), [
    scope.projectName,
    scope.activeModelTitle,
    scope.modelType,
    scope.nodes,
    scope.edges,
    scope.selectedNodeIds
  ]);

  // 首次打开时拉取脱敏配置
  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch(apiPath("/ai/config"), { cache: "no-store" });
      const json = await res.json();
      if (json?.ok && json.data) {
        const next = json.data as AiPublicConfig;
        setConfig(next);
        setSelectedModel(next.model || DEFAULT_CONFIG.model);
        setSelectedPolicy(next.approvalPolicy || DEFAULT_CONFIG.approvalPolicy);
        setBaseUrlDraft(next.baseUrl || DEFAULT_CONFIG.baseUrl);
        setMaxStepsDraft(next.maxSteps || DEFAULT_CONFIG.maxSteps);
        if (!next.hasApiKey) {
          setSettingsOpen(true);
        }
      }
    } catch {
      // 忽略网络瞬断
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadConfig();
    }
  }, [open, loadConfig]);

  // 卸载时清理进行中的流
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // 自动滚底（用户手动往上翻时暂停自动滚底）
  useEffect(() => {
    if (!autoScrollRef.current || !listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, statusText]);

  const handleListScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    autoScrollRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  }, []);

  // 浮窗拖拽与缩放
  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (drag.mode === "move") {
        setRect(clampWindowRect({
          ...drag.origin,
          x: drag.origin.x + dx,
          y: drag.origin.y + dy
        }));
      } else {
        setRect(clampWindowRect({
          ...drag.origin,
          width: drag.origin.width + dx,
          height: drag.origin.height + dy
        }));
      }
    };
    const onPointerUp = () => {
      dragStateRef.current = null;
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  const startDrag = useCallback((mode: "move" | "resize", event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (mode === "move" && target?.closest("button, input, select, .ant-select")) {
      return;
    }
    event.preventDefault();
    dragStateRef.current = {
      mode,
      startX: event.clientX,
      startY: event.clientY,
      origin: { ...rect }
    };
  }, [rect]);

  // 保存 AI 配置
  const handleSaveConfig = useCallback(async (clearApiKey = false) => {
    setSavingConfig(true);
    setConfigNotice(null);
    try {
      const res = await fetch(apiPath("/ai/config"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(clearApiKey ? { clearApiKey: true } : apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
          baseUrl: baseUrlDraft.trim(),
          model: selectedModel,
          maxSteps: maxStepsDraft,
          approvalPolicy: selectedPolicy
        })
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        setConfigNotice({ ok: false, text: json?.error?.message || "保存失败" });
        return;
      }
      const next = json.data as AiPublicConfig;
      setConfig(next);
      setApiKeyDraft("");
      setConfigNotice({ ok: true, text: clearApiKey ? "已清除本地 Key" : "配置已保存" });
    } catch (error) {
      setConfigNotice({ ok: false, text: error instanceof Error ? error.message : "网络错误" });
    } finally {
      setSavingConfig(false);
    }
  }, [apiKeyDraft, baseUrlDraft, selectedModel, maxStepsDraft, selectedPolicy]);

  // 测试 DeepSeek 连通性
  const handleTestConnection = useCallback(async () => {
    setTestingConn(true);
    setConfigNotice(null);
    try {
      const res = await fetch(apiPath("/ai/test"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
          baseUrl: baseUrlDraft.trim(),
          model: selectedModel
        })
      });
      const json = await res.json();
      const data = json?.data;
      setConfigNotice({
        ok: Boolean(data?.ok),
        text: data?.message || json?.error?.message || "连接测试失败"
      });
    } catch (error) {
      setConfigNotice({ ok: false, text: error instanceof Error ? error.message : "测试失败" });
    } finally {
      setTestingConn(false);
    }
  }, [apiKeyDraft, baseUrlDraft, selectedModel]);

  // 提交高危工具审批决定
  const handleApprovalDecision = useCallback(async (approvalId: string, approved: boolean) => {
    setApprovingIds((prev) => ({ ...prev, [approvalId]: true }));
    try {
      await fetch(apiPath("/ai/approvals"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ approvalId, approved })
      });
    } finally {
      setApprovingIds((prev) => {
        const next = { ...prev };
        delete next[approvalId];
        return next;
      });
    }
  }, []);

  // 中止当前生成
  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setStatusText("");
  }, []);

  // 新建会话
  const handleResetSession = useCallback(async () => {
    handleStop();
    const oldSession = sessionId;
    setMessages([]);
    setSessionId(createId("ai-sess"));
    setStatusText("");
    try {
      await fetch(apiPath("/ai/sessions/clear"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: oldSession })
      });
    } catch {
      // 忽略清理失败
    }
  }, [handleStop, sessionId]);

  // 发送消息并消费 SSE Harness 事件流
  const sendMessage = useCallback(async (rawText?: string) => {
    const text = (rawText ?? inputText).trim();
    if (!text || running) return;

    if (!config.hasApiKey) {
      setSettingsOpen(true);
      setConfigNotice({ ok: false, text: "请先配置 DeepSeek API Key 并保存。" });
      return;
    }

    autoScrollRef.current = true;
    setInputText("");
    setSettingsOpen(false);
    setRunning(true);
    setStatusText("连接 DeepSeek...");

    const userMsgId = createId("msg-u");
    const assistantMsgId = createId("msg-a");
    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", content: text, createdAt: Date.now() },
      { id: assistantMsgId, role: "assistant", content: "", reasoning: "", toolSteps: [], streaming: true, createdAt: Date.now() }
    ]);

    const updateAssistant = (updater: (msg: AssistantChatMessage) => AssistantChatMessage) => {
      setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? updater(m) : m)));
    };

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch(apiPath("/ai/chat"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-space": currentSpaceId
        },
        body: JSON.stringify({
          sessionId,
          message: text,
          model: selectedModel,
          approvalPolicy: selectedPolicy,
          clientToken: wsSnapshot.status === "open" ? wsSnapshot.clientId : "",
          activeModelSummary
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        const errMsg = errJson?.error?.message || `HTTP ${response.status}`;
        updateAssistant((m) => ({ ...m, streaming: false, error: errMsg }));
        setRunning(false);
        setStatusText("");
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("无法读取 AI 响应流。");
      }
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      const handleEvent = (event: Record<string, unknown>) => {
        const type = String(event.type ?? "");
        if (type === "step_start") {
          setStatusText(`第 ${String(event.step ?? 1)}/${String(event.maxSteps ?? maxStepsDraft)} 步推理中...`);
        } else if (type === "reasoning_delta") {
          const delta = String(event.delta ?? "");
          updateAssistant((m) => ({ ...m, reasoning: `${m.reasoning ?? ""}${delta}` }));
        } else if (type === "content_delta") {
          const delta = String(event.delta ?? "");
          updateAssistant((m) => ({ ...m, content: `${m.content}${delta}` }));
        } else if (type === "tool_call_start") {
          const toolName = String(event.toolName ?? "");
          const toolTitle = String(event.toolTitle ?? toolName);
          setStatusText(`执行工具：${toolName}`);
          const nextStep: ToolExecutionStep = {
            callId: String(event.callId ?? createId("call")),
            step: Number(event.step ?? 1),
            toolName,
            toolTitle,
            riskLevel: (event.riskLevel as ToolRiskLevel) ?? "read",
            args: (event.args as Record<string, unknown>) ?? {},
            status: "running"
          };
          updateAssistant((m) => ({ ...m, toolSteps: [...(m.toolSteps ?? []), nextStep] }));
        } else if (type === "approval_required") {
          const callId = String(event.callId ?? "");
          setStatusText("等待人工确认高危操作...");
          updateAssistant((m) => ({
            ...m,
            toolSteps: (m.toolSteps ?? []).map((step) =>
              step.callId === callId
                ? {
                    ...step,
                    status: "waiting-approval",
                    approvalId: String(event.approvalId ?? ""),
                    approvalDescription: String(event.description ?? "")
                  }
                : step
            )
          }));
        } else if (type === "approval_resolved") {
          const callId = String(event.callId ?? "");
          const approved = Boolean(event.approved);
          setStatusText(approved ? "已批准，正在执行..." : "已拒绝该操作，等待 AI 调整...");
          updateAssistant((m) => ({
            ...m,
            toolSteps: (m.toolSteps ?? []).map((step) =>
              step.callId === callId
                ? {
                    ...step,
                    status: approved ? "running" : "rejected",
                    approvalReason: String(event.reason ?? "")
                  }
                : step
            )
          }));
        } else if (type === "tool_call_result") {
          const callId = String(event.callId ?? "");
          const ok = Boolean(event.ok);
          const rejected = Boolean(event.rejected);
          updateAssistant((m) => ({
            ...m,
            toolSteps: (m.toolSteps ?? []).map((step) =>
              step.callId === callId
                ? {
                    ...step,
                    status: rejected ? "rejected" : ok ? "done" : "error",
                    durationMs: Number(event.durationMs ?? 0),
                    preview: String(event.preview ?? "")
                  }
                : step
            )
          }));
        } else if (type === "run_error") {
          const msg = String(event.message ?? "执行失败");
          if (event.code === "missing-api-key") {
            setSettingsOpen(true);
          }
          updateAssistant((m) => ({ ...m, streaming: false, error: msg }));
          setRunning(false);
          setStatusText("");
        } else if (type === "run_done") {
          updateAssistant((m) => ({ ...m, streaming: false }));
          setRunning(false);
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
          if (line.startsWith("data:")) {
            const payloadStr = line.slice(5).trim();
            if (!payloadStr) continue;
            try {
              handleEvent(JSON.parse(payloadStr) as Record<string, unknown>);
            } catch {
              // 忽略不完整行
            }
          }
        }
      }
      updateAssistant((m) => ({ ...m, streaming: false }));
    } catch (error) {
      const isAbort = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      updateAssistant((m) => ({
        ...m,
        streaming: false,
        ...(isAbort ? {} : { error: error instanceof Error ? error.message : "连接中断" })
      }));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setRunning(false);
      setStatusText("");
    }
  }, [
    inputText,
    running,
    config.hasApiKey,
    currentSpaceId,
    sessionId,
    selectedModel,
    selectedPolicy,
    wsSnapshot.status,
    wsSnapshot.clientId,
    activeModelSummary,
    maxStepsDraft
  ]);

  const handleInputKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  }, [sendMessage]);

  if (!open) return null;

  const modelOptions = (config.models?.length ? config.models : DEFAULT_CONFIG.models).map((m) => ({
    value: m.id,
    label: m.id === "deepseek-chat" ? "DeepSeek-V3" : m.id === "deepseek-reasoner" ? "DeepSeek-R1" : m.label
  }));

  if (minimized) {
    return (
      <div
        id="ai-assistant-dock"
        className="ai-assistant-minimized"
        style={{ right: 16, bottom: 38 }}
        role="region"
        aria-label="AI 助手最小化浮条"
      >
        <button type="button" className="ai-mini-expand" onClick={() => setMinimized(false)}>
          <Sparkles size={14} />
          <span>AI 助手</span>
          {running && <Loader2 size={13} className="ai-spin" />}
          <Maximize2 size={13} />
        </button>
        <WindowCloseButton onClick={onClose} aria-label="关闭 AI 助手" />
      </div>
    );
  }

  return (
    <section
      id="ai-assistant-dialog"
      className="ai-assistant-floating"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      role="dialog"
      aria-modal="false"
      aria-label="AI 建模助手"
    >
      {/* 顶部紧凑拖拽标题栏 */}
      <header className="ai-assistant-header" onPointerDown={(e) => startDrag("move", e)}>
        <div className="ai-assistant-title-group">
          <Sparkles size={15} className="ai-brand-icon" />
          <strong>AI 助手</strong>
          <Tooltip title={wsSnapshot.status === "open" ? `画布已连线（token: ${wsSnapshot.clientId}）` : "未连接在线画布，仅可执行离线与查询工具"}>
            <span className={`ai-ws-pill ${wsSnapshot.status === "open" ? "online" : "offline"}`}>
              <span className="ai-ws-dot" />
              {wsSnapshot.status === "open" ? currentSpaceId : "离线"}
            </span>
          </Tooltip>
        </div>

        <div className="ai-assistant-header-actions">
          <Select
            size="small"
            value={selectedModel}
            options={modelOptions}
            onChange={(val) => setSelectedModel(val)}
            className="ai-model-select"
            popupMatchSelectWidth={false}
            aria-label="选择 DeepSeek 模型"
          />
          <Tooltip title="模型与审批设置">
            <button
              type="button"
              id="ai-assistant-settings-btn"
              className={`ai-icon-btn${settingsOpen ? " active" : ""}`}
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-label="AI 助手设置"
            >
              <Settings size={14} />
            </button>
          </Tooltip>
          <Tooltip title="新建对话">
            <button
              type="button"
              id="ai-assistant-reset-btn"
              className="ai-icon-btn"
              onClick={() => void handleResetSession()}
              aria-label="新建对话"
            >
              <RotateCcw size={14} />
            </button>
          </Tooltip>
          <Tooltip title="收起">
            <button
              type="button"
              className="ai-icon-btn"
              onClick={() => setMinimized(true)}
              aria-label="收起 AI 助手"
            >
              <Minimize2 size={14} />
            </button>
          </Tooltip>
          <WindowCloseButton onClick={onClose} aria-label="关闭 AI 助手" />
        </div>
      </header>

      {/* 紧凑配置面板 */}
      {settingsOpen && (
        <div className="ai-settings-drawer" id="ai-assistant-settings-panel">
          <div className="ai-settings-grid">
            <label className="ai-settings-row">
              <span>API Key</span>
              <div className="ai-settings-inline">
                <Input.Password
                  size="small"
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder={config.hasApiKey ? `已配置（${config.apiKeyMasked}）留空保持` : "sk-..."}
                  autoComplete="off"
                />
                {config.apiKeySource === "file" && (
                  <Button size="small" danger onClick={() => void handleSaveConfig(true)} disabled={savingConfig}>
                    清除
                  </Button>
                )}
              </div>
            </label>
            <label className="ai-settings-row">
              <span>Base URL</span>
              <Input
                size="small"
                value={baseUrlDraft}
                onChange={(e) => setBaseUrlDraft(e.target.value)}
                placeholder="https://api.deepseek.com"
              />
            </label>
            <div className="ai-settings-row-split">
              <label className="ai-settings-row">
                <span>审批策略</span>
                <Select
                  size="small"
                  value={selectedPolicy}
                  options={APPROVAL_POLICY_OPTIONS}
                  onChange={(val) => setSelectedPolicy(val)}
                />
              </label>
              <label className="ai-settings-row ai-steps-input">
                <span>步数上限</span>
                <InputNumber
                  size="small"
                  min={1}
                  max={30}
                  value={maxStepsDraft}
                  onChange={(val) => setMaxStepsDraft(Number(val) || 12)}
                />
              </label>
            </div>
          </div>
          <div className="ai-settings-footer">
            <span className={`ai-settings-notice${configNotice ? (configNotice.ok ? " ok" : " err") : ""}`}>
              {configNotice?.text || (config.apiKeySource === "env" ? "环境变量 Key 生效中" : "")}
            </span>
            <div className="ai-settings-btns">
              <Button size="small" icon={<PlugZap size={12} />} loading={testingConn} onClick={() => void handleTestConnection()}>
                测试
              </Button>
              <Button size="small" type="primary" loading={savingConfig} onClick={() => void handleSaveConfig(false)}>
                保存
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 对话与 Harness 执行轨迹区 */}
      <div className="ai-messages-body" ref={listRef} onScroll={handleListScroll}>
        {messages.length === 0 ? (
          <div className="ai-empty-state">
            <div className="ai-empty-head">
              <Bot size={20} />
              <span>DeepSeek + 59 项画布/模型工具已就绪</span>
            </div>
            <div className="ai-quick-grid">
              {AI_QUICK_PROMPTS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="ai-quick-chip"
                  disabled={running}
                  onClick={() => void sendMessage(preset.prompt)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={`ai-msg ai-msg-${msg.role}`}>
              {msg.role === "user" ? (
                <div className="ai-bubble ai-bubble-user">{msg.content}</div>
              ) : (
                <div className="ai-bubble ai-bubble-assistant">
                  {/* DeepSeek-R1 思考过程折叠区 */}
                  {msg.reasoning && (
                    <div className="ai-reasoning-box">
                      <button
                        type="button"
                        className="ai-collapse-toggle"
                        onClick={() => setExpandedReasoning((p) => ({ ...p, [msg.id]: !p[msg.id] }))}
                      >
                        {expandedReasoning[msg.id] ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>深度思考（{msg.reasoning.length} 字）</span>
                      </button>
                      {expandedReasoning[msg.id] && (
                        <div className="ai-reasoning-content">{msg.reasoning}</div>
                      )}
                    </div>
                  )}

                  {/* Harness 工具执行时间线 */}
                  {msg.toolSteps && msg.toolSteps.length > 0 && (
                    <div className="ai-tools-timeline">
                      {msg.toolSteps.map((step) => {
                        const risk = riskTagMeta(step.riskLevel);
                        const isExpanded = Boolean(expandedSteps[step.callId]);
                        return (
                          <div key={step.callId} className={`ai-tool-card ai-tool-${step.status}`}>
                            <button
                              type="button"
                              className="ai-tool-row"
                              onClick={() => setExpandedSteps((p) => ({ ...p, [step.callId]: !p[step.callId] }))}
                            >
                              <span className="ai-tool-status-icon">
                                {step.status === "running" && <Loader2 size={13} className="ai-spin" />}
                                {step.status === "waiting-approval" && <ShieldAlert size={13} className="ai-warn-icon" />}
                                {step.status === "done" && <CheckCircle2 size={13} className="ai-ok-icon" />}
                                {step.status === "error" && <XCircle size={13} className="ai-err-icon" />}
                                {step.status === "rejected" && <AlertTriangle size={13} className="ai-warn-icon" />}
                              </span>
                              <Wrench size={12} className="ai-tool-wrench" />
                              <span className="ai-tool-name" title={step.toolTitle}>{step.toolName}</span>
                              <Tag color={risk.color} className="ai-risk-tag">{risk.label}</Tag>
                              {typeof step.durationMs === "number" && step.status !== "running" && (
                                <span className="ai-tool-ms">{step.durationMs}ms</span>
                              )}
                              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                            </button>

                            {/* 高危工具人工审批确认条 */}
                            {step.status === "waiting-approval" && step.approvalId && (
                              <div className="ai-approval-card" role="alertdialog" aria-label="高危操作确认">
                                <div className="ai-approval-title">
                                  <ShieldAlert size={14} />
                                  <span>高危操作待确认：{step.toolTitle}</span>
                                </div>
                                <pre className="ai-approval-args">{JSON.stringify(step.args, null, 2)}</pre>
                                <div className="ai-approval-actions">
                                  <Button
                                    size="small"
                                    disabled={Boolean(approvingIds[step.approvalId])}
                                    onClick={() => void handleApprovalDecision(step.approvalId!, false)}
                                  >
                                    拒绝
                                  </Button>
                                  <Button
                                    size="small"
                                    type="primary"
                                    danger
                                    loading={Boolean(approvingIds[step.approvalId])}
                                    onClick={() => void handleApprovalDecision(step.approvalId!, true)}
                                  >
                                    确认执行
                                  </Button>
                                </div>
                              </div>
                            )}

                            {isExpanded && (
                              <div className="ai-tool-detail">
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

                  {/* 主回复 Markdown */}
                  {msg.content && (
                    <div className="ai-md-body">{renderSimpleMarkdown(msg.content)}</div>
                  )}

                  {msg.streaming && !msg.content && (!msg.toolSteps || msg.toolSteps.length === 0) && (
                    <div className="ai-thinking-inline">
                      <Loader2 size={13} className="ai-spin" />
                      <span>{statusText || "思考中..."}</span>
                    </div>
                  )}

                  {msg.error && (
                    <div className="ai-error-banner">
                      <XCircle size={13} />
                      <span>{msg.error}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* 底部快捷指令与输入栏 */}
      <footer className="ai-assistant-footer">
        {statusText && (
          <div className="ai-status-strip">
            <Loader2 size={12} className="ai-spin" />
            <span>{statusText}</span>
          </div>
        )}
        <div className="ai-composer-row">
          <textarea
            id="ai-assistant-input"
            className="ai-composer-textarea"
            rows={2}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="输入建模指令（Enter 发送，Shift+Enter 换行）"
            disabled={running}
          />
          {running ? (
            <Button
              id="ai-assistant-stop-btn"
              danger
              type="primary"
              icon={<Square size={13} />}
              onClick={handleStop}
              className="ai-send-btn"
            >
              停止
            </Button>
          ) : (
            <Button
              id="ai-assistant-send-btn"
              type="primary"
              icon={<SendHorizontal size={14} />}
              disabled={!inputText.trim()}
              onClick={() => void sendMessage()}
              className="ai-send-btn"
            >
              发送
            </Button>
          )}
        </div>
      </footer>

      {/* 右下角缩放手柄 */}
      <div
        className="ai-resize-handle"
        onPointerDown={(e) => startDrag("resize", e)}
        aria-hidden="true"
      />
    </section>
  );
}
