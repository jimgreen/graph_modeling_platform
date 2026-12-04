// DeepSeek + Agent Harness 运行配置管理（持久化在 data/ 下，已由 .gitignore 忽略，绝不入库）。
//
// 安全原则：
// 1. 支持「弹窗配置持久化文件」与「环境变量 DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL」双来源；
// 2. 对外读取（toPublicAiConfig）永远只返回掩码与 hasApiKey 标志，绝不向前端回传明文 API Key；
// 3. 所有配置写入走 atomicWriteFile，避免并发写坏文件。
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWriteFile } from "../../shared/atomicWrite.mjs";

export const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-chat";
export const DEFAULT_MAX_STEPS = 12;
export const DEFAULT_APPROVAL_POLICY = "destructive-only";

export const SUPPORTED_DEEPSEEK_MODELS = Object.freeze([
  { id: "deepseek-chat", label: "DeepSeek-V3 (deepseek-chat)", supportsReasoning: false },
  { id: "deepseek-reasoner", label: "DeepSeek-R1 (deepseek-reasoner)", supportsReasoning: true }
]);

export const APPROVAL_POLICIES = Object.freeze([
  "destructive-only",
  "all-writes",
  "auto"
]);

function normalizeBaseUrl(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return DEFAULT_DEEPSEEK_BASE_URL;
  return trimmed.replace(/\/+$/u, "");
}

function normalizeModel(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  return trimmed || DEFAULT_DEEPSEEK_MODEL;
}

function normalizeMaxSteps(raw) {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return DEFAULT_MAX_STEPS;
  return Math.max(1, Math.min(30, Math.round(numeric)));
}

function normalizeApprovalPolicy(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  return APPROVAL_POLICIES.includes(trimmed) ? trimmed : DEFAULT_APPROVAL_POLICY;
}

function normalizeTemperature(raw) {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return 0.2;
  return Math.max(0, Math.min(2, Math.round(numeric * 100) / 100));
}

/** 将 API Key 脱敏为 `sk-****1234` 形式，绝不暴露明文。 */
export function maskApiKey(apiKey) {
  const raw = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!raw) return "";
  if (raw.length <= 8) return `${raw.slice(0, 2)}****`;
  return `${raw.slice(0, 4)}****${raw.slice(-4)}`;
}

export function aiConfigFilePath(dataRoot) {
  return join(dataRoot, "ai-assistant.config.json");
}

async function readStoredAiConfigFile(dataRoot) {
  if (!dataRoot) return null;
  try {
    const raw = await readFile(aiConfigFilePath(dataRoot), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    return null;
  }
}

/**
 * 读取生效中的内部完整配置（含明文 apiKey，仅供后端请求 DeepSeek 使用，禁止直接返回给前端）。
 *
 * @param {object} options
 * @param {string} options.dataRoot 数据根目录
 * @param {Record<string, string|undefined>} [options.env=process.env]
 */
export async function readEffectiveAiConfig({ dataRoot, env = process.env } = {}) {
  const stored = await readStoredAiConfigFile(dataRoot);
  const fileKey = typeof stored?.apiKey === "string" ? stored.apiKey.trim() : "";
  const envKey = typeof env?.DEEPSEEK_API_KEY === "string" ? env.DEEPSEEK_API_KEY.trim() : "";
  const apiKey = fileKey || envKey;
  const apiKeySource = fileKey ? "file" : envKey ? "env" : "none";

  const baseUrl = normalizeBaseUrl(stored?.baseUrl || env?.DEEPSEEK_BASE_URL || DEFAULT_DEEPSEEK_BASE_URL);
  const model = normalizeModel(stored?.model || env?.DEEPSEEK_MODEL || DEFAULT_DEEPSEEK_MODEL);
  const maxSteps = normalizeMaxSteps(stored?.maxSteps ?? DEFAULT_MAX_STEPS);
  const approvalPolicy = normalizeApprovalPolicy(stored?.approvalPolicy ?? DEFAULT_APPROVAL_POLICY);
  const temperature = normalizeTemperature(stored?.temperature ?? 0.2);

  return {
    apiKey,
    apiKeySource,
    baseUrl,
    model,
    maxSteps,
    approvalPolicy,
    temperature,
    savedAt: typeof stored?.savedAt === "string" ? stored.savedAt : null
  };
}

/** 转为可安全返回给前端浏览器的脱敏配置视图。 */
export function toPublicAiConfig(effective) {
  return {
    hasApiKey: Boolean(effective?.apiKey),
    apiKeyMasked: maskApiKey(effective?.apiKey),
    apiKeySource: effective?.apiKeySource ?? "none",
    baseUrl: effective?.baseUrl ?? DEFAULT_DEEPSEEK_BASE_URL,
    model: effective?.model ?? DEFAULT_DEEPSEEK_MODEL,
    maxSteps: effective?.maxSteps ?? DEFAULT_MAX_STEPS,
    approvalPolicy: effective?.approvalPolicy ?? DEFAULT_APPROVAL_POLICY,
    temperature: effective?.temperature ?? 0.2,
    savedAt: effective?.savedAt ?? null,
    models: SUPPORTED_DEEPSEEK_MODELS
  };
}

/** 进程内按数据根目录串行化配置写操作，防止多人并发保存配置产生读-改-写竞争。 */
const writeQueueByRoot = new Map();

function enqueueConfigWrite(dataRoot, task) {
  const key = String(dataRoot);
  const prev = writeQueueByRoot.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const tracked = next.catch(() => undefined).finally(() => {
    if (writeQueueByRoot.get(key) === tracked) {
      writeQueueByRoot.delete(key);
    }
  });
  writeQueueByRoot.set(key, tracked);
  return next;
}

/**
 * 保存 AI 助手配置到本机 data/ai-assistant.config.json。
 * 若 payload.apiKey 为空且未设置 clearApiKey=true，则保留已保存的 apiKey。
 */
export async function writeAiConfig(payload, { dataRoot, env = process.env } = {}) {
  if (!dataRoot) {
    throw new Error("缺少数据根目录，无法保存 AI 助手配置。");
  }
  return enqueueConfigWrite(dataRoot, async () => {
    const existing = (await readStoredAiConfigFile(dataRoot)) ?? {};
    const incomingKey = typeof payload?.apiKey === "string" ? payload.apiKey.trim() : "";
    const clearApiKey = payload?.clearApiKey === true;
    const nextKey = clearApiKey ? "" : (incomingKey || (typeof existing.apiKey === "string" ? existing.apiKey.trim() : ""));

    const nextBaseUrl = payload?.baseUrl !== undefined
      ? normalizeBaseUrl(payload.baseUrl)
      : normalizeBaseUrl(existing.baseUrl || env?.DEEPSEEK_BASE_URL || DEFAULT_DEEPSEEK_BASE_URL);
    if (!/^https?:\/\/.+/iu.test(nextBaseUrl)) {
      const error = new Error("baseUrl 必须是以 http:// 或 https:// 开头的合法地址。");
      error.code = "bad-request";
      throw error;
    }

    const nextConfig = {
      apiKey: nextKey,
      baseUrl: nextBaseUrl,
      model: payload?.model !== undefined ? normalizeModel(payload.model) : normalizeModel(existing.model),
      maxSteps: payload?.maxSteps !== undefined ? normalizeMaxSteps(payload.maxSteps) : normalizeMaxSteps(existing.maxSteps),
      approvalPolicy: payload?.approvalPolicy !== undefined
        ? normalizeApprovalPolicy(payload.approvalPolicy)
        : normalizeApprovalPolicy(existing.approvalPolicy),
      temperature: payload?.temperature !== undefined
        ? normalizeTemperature(payload.temperature)
        : normalizeTemperature(existing.temperature),
      savedAt: new Date().toISOString()
    };

    await atomicWriteFile(aiConfigFilePath(dataRoot), `${JSON.stringify(nextConfig, null, 2)}\n`, "utf8");
    const effective = await readEffectiveAiConfig({ dataRoot, env });
    return toPublicAiConfig(effective);
  });
}
