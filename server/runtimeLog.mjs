/**
 * 按天存储、默认 90 天可配置自动清理的 Node.js 运行日志文件引擎与高密度 Web 日志查看器。
 * 零外部依赖，不写数据库，与平台 Python 模块日志格式和 API 契约完全一致。
 */
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_RETENTION_DAYS = 90;
const MIN_RETENTION_DAYS = 1;
const MAX_RETENTION_DAYS = 3650;
const CLEANUP_INTERVAL_MS = 3600 * 1000;
const CONFIG_FILENAME = ".runtime-log-config.json";
const DATE_IN_NAME_RE = /(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/;
const STRUCTURED_LINE_RE =
  /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)\s+\[([A-Za-z]+)\]\s+\[([^\]]+)\]\s+\[([^\]]+)\]\s*(.*)$/;
const LEVEL_MAP = { WARN: "WARNING", FATAL: "ERROR", CRITICAL: "ERROR" };

function normalizeLevel(level) {
  const raw = String(level || "INFO").trim().toUpperCase();
  const mapped = LEVEL_MAP[raw] || raw;
  return ["DEBUG", "INFO", "WARNING", "ERROR"].includes(mapped) ? mapped : "INFO";
}

function cleanSingleLine(val, maxLen = 1600) {
  const s = String(val ?? "").replace(/[\r\n]+/g, " | ").trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 3)}...` : s;
}

function parseRetentionDays(value, fallback = null) {
  if (typeof value === "boolean") {
    if (fallback !== null) return fallback;
    throw new Error("日志保留天数必须是 1 到 3650 之间的整数");
  }
  const num = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(num) || String(num) !== String(value).trim()) {
    if (fallback !== null) return fallback;
    throw new Error("日志保留天数必须是 1 到 3650 之间的整数");
  }
  if (num < MIN_RETENTION_DAYS || num > MAX_RETENTION_DAYS) {
    if (fallback !== null) return Math.max(MIN_RETENTION_DAYS, Math.min(MAX_RETENTION_DAYS, num));
    throw new Error(`日志保留天数必须在 ${MIN_RETENTION_DAYS} 到 ${MAX_RETENTION_DAYS} 之间`);
  }
  return num;
}

function formatLocalTimestamp(d = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
  );
}

function formatDayCompact(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

function formatDayIso(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function extractFileDate(filename, fallbackMtimeMs = null) {
  const m = DATE_IN_NAME_RE.exec(filename);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  if (fallbackMtimeMs != null) return formatDayIso(new Date(fallbackMtimeMs));
  return "";
}

function parseLine(rawLine, lineNo) {
  const line = rawLine.replace(/\r$/, "");
  const m = STRUCTURED_LINE_RE.exec(line);
  if (m) {
    return {
      line_no: lineNo,
      timestamp: m[1],
      level: normalizeLevel(m[2]),
      type: m[3].trim() || "system",
      event: m[4].trim() || "-",
      message: m[5].trim(),
      raw: line,
    };
  }
  return {
    line_no: lineNo,
    timestamp: "",
    level: "INFO",
    type: "raw",
    event: "-",
    message: line,
    raw: line,
  };
}

export class DailyRuntimeLogger {
  constructor(logDir, { module = "graph", envPrefix = "GRAPH", defaultRetentionDays = DEFAULT_RETENTION_DAYS } = {}) {
    this.logDir = path.resolve(String(logDir));
    this.module = String(module || "graph").toLowerCase().replace(/[^a-z0-9_-]+/g, "_") || "graph";
    this.envPrefix = String(envPrefix || this.module).toUpperCase();
    this.defaultRetentionDays = parseRetentionDays(defaultRetentionDays, DEFAULT_RETENTION_DAYS);
    this._throttle = new Map();
    this._lastCleanupMs = 0;
    this._lastDayKey = "";
    try {
      fs.mkdirSync(this.logDir, { recursive: true });
    } catch {
      // ignore
    }
  }

  get configPath() {
    return path.join(this.logDir, CONFIG_FILENAME);
  }

  getRetentionDays() {
    try {
      if (fs.existsSync(this.configPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
        if (parsed && typeof parsed === "object" && "retention_days" in parsed) {
          return parseRetentionDays(parsed.retention_days, this.defaultRetentionDays);
        }
      }
    } catch {
      // ignore
    }
    for (const key of [`${this.envPrefix}_LOG_RETENTION_DAYS`, "QINLING_LOG_RETENTION_DAYS"]) {
      const envVal = process.env[key];
      if (envVal && String(envVal).trim()) {
        return parseRetentionDays(envVal, this.defaultRetentionDays);
      }
    }
    return this.defaultRetentionDays;
  }

  getConfig() {
    return {
      module: this.module,
      log_dir: this.logDir,
      retention_days: this.getRetentionDays(),
      default_retention_days: DEFAULT_RETENTION_DAYS,
    };
  }

  setRetentionDays(days) {
    const valid = parseRetentionDays(days);
    fs.mkdirSync(this.logDir, { recursive: true });
    const payload = {
      retention_days: valid,
      updated_at: formatLocalTimestamp().slice(0, 19),
    };
    const tmp = `${this.configPath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    fs.renameSync(tmp, this.configPath);
    return {
      module: this.module,
      log_dir: this.logDir,
      retention_days: valid,
      updated_at: payload.updated_at,
    };
  }

  log(level, logType, event, message, { fileTag = "runtime", details = null, error = null } = {}) {
    const lv = normalizeLevel(level);
    const ltype = cleanSingleLine(logType || "system", 64).replace(/\]/g, ")");
    const ev = cleanSingleLine(event || "event", 80).replace(/\]/g, ")");
    const msg = cleanSingleLine(message, 1600);
    const extras = [];
    if (details && typeof details === "object") {
      for (const [k, v] of Object.entries(details).slice(0, 16)) {
        if (v === undefined || v === null || v === "") continue;
        extras.push(`${k}=${cleanSingleLine(v, 240)}`);
      }
    }
    if (error) {
      const errName = error?.name || "Error";
      const errMsg = error instanceof Error ? error.message : String(error);
      extras.push(`exc=${errName}: ${cleanSingleLine(errMsg, 400)}`);
    }
    const body = extras.length ? `${msg} | ${extras.join(" ")}` : msg;
    const now = new Date();
    const dayKey = formatDayCompact(now);
    const safeTag = String(fileTag || "runtime").toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "runtime";
    const filePath = path.join(this.logDir, `${this.module}-${safeTag}-${dayKey}.log`);
    const line = `${formatLocalTimestamp(now)} [${lv}] [${ltype}] [${ev}] ${body}\n`;
    try {
      fs.mkdirSync(this.logDir, { recursive: true });
      fs.appendFileSync(filePath, line, "utf8");
      if (dayKey !== this._lastDayKey || Date.now() - this._lastCleanupMs >= CLEANUP_INTERVAL_MS) {
        this._lastDayKey = dayKey;
        this.cleanupExpired({ force: false });
      }
      return filePath;
    } catch {
      return null;
    }
  }

  logThrottled(key, level, logType, event, message, { cooldownMs = 60000, fileTag = "runtime", details = null, error = null } = {}) {
    const lv = normalizeLevel(level);
    const sig = `${lv}:${logType}:${event}:${String(message || "").slice(0, 200)}`;
    const now = Date.now();
    const prev = this._throttle.get(key);
    let suppressed = 0;
    if (prev && cooldownMs > 0) {
      if (prev.sig === sig && now - prev.ts < cooldownMs) {
        prev.count += 1;
        return false;
      }
      suppressed = prev.count;
    }
    this._throttle.set(key, { ts: now, count: 0, sig });
    const mergedDetails = details ? { ...details } : {};
    if (suppressed > 0) mergedDetails.suppressed = suppressed;
    this.log(lv, logType, event, message, {
      fileTag,
      details: Object.keys(mergedDetails).length ? mergedDetails : null,
      error,
    });
    return true;
  }

  cleanupExpired({ force = true } = {}) {
    const now = Date.now();
    if (!force && now - this._lastCleanupMs < CLEANUP_INTERVAL_MS) {
      return { skipped: true, retention_days: this.getRetentionDays(), removed_files: 0, freed_bytes: 0 };
    }
    this._lastCleanupMs = now;
    const days = this.getRetentionDays();
    const cutoffMs = now - days * 86400 * 1000;
    const cutoffIso = formatDayIso(new Date(cutoffMs));
    let removed = 0;
    let freed = 0;
    if (fs.existsSync(this.logDir)) {
      for (const name of fs.readdirSync(this.logDir)) {
        if (!name.toLowerCase().endsWith(".log")) continue;
        const full = path.join(this.logDir, name);
        try {
          const st = fs.statSync(full);
          if (!st.isFile()) continue;
          const fdate = extractFileDate(name);
          const expired = fdate ? fdate < cutoffIso : st.mtimeMs < cutoffMs;
          if (expired) {
            fs.unlinkSync(full);
            removed += 1;
            freed += st.size;
          }
        } catch {
          // ignore
        }
      }
    }
    return { skipped: false, log_dir: this.logDir, retention_days: days, removed_files: removed, freed_bytes: freed };
  }

  _scanFiles() {
    if (!fs.existsSync(this.logDir)) return [];
    const items = [];
    for (const name of fs.readdirSync(this.logDir)) {
      if (!name.toLowerCase().endsWith(".log")) continue;
      const full = path.join(this.logDir, name);
      try {
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        items.push({
          name,
          date: extractFileDate(name, st.mtimeMs),
          size: st.size,
          mtime: formatLocalTimestamp(new Date(st.mtimeMs)).slice(0, 19),
          _mtimeMs: st.mtimeMs,
        });
      } catch {
        // ignore
      }
    }
    items.sort((a, b) => (b.date.localeCompare(a.date) || b._mtimeMs - a._mtimeMs || b.name.localeCompare(a.name)));
    return items.map(({ _mtimeMs, ...rest }) => rest);
  }

  listFiles({ dateStr = "", nameFilter = "" } = {}) {
    const all = this._scanFiles();
    const dates = [...new Set(all.map((f) => f.date).filter(Boolean))].sort((a, b) => b.localeCompare(a));
    const df = String(dateStr || "").trim();
    const nf = String(nameFilter || "").trim().toLowerCase();
    const files = all.filter((f) => (!df || f.date === df) && (!nf || f.name.toLowerCase().includes(nf)));
    return {
      module: this.module,
      log_dir: this.logDir,
      retention_days: this.getRetentionDays(),
      dates,
      total_files: all.length,
      files,
    };
  }

  resolveFilePath(fileName) {
    const raw = String(fileName || "").trim();
    if (!raw || raw.includes("/") || raw.includes("\\") || raw.includes("..") || !raw.toLowerCase().endsWith(".log")) {
      const err = new Error("无效的日志文件名");
      err.statusCode = 400;
      throw err;
    }
    const candidate = path.resolve(this.logDir, raw);
    const rel = path.relative(this.logDir, candidate);
    if (rel.startsWith("..") || path.isAbsolute(rel) || !fs.existsSync(candidate)) {
      const err = new Error(`日志文件不存在: ${raw}`);
      err.statusCode = 404;
      throw err;
    }
    return candidate;
  }

  readLogs({ fileName = "", dateStr = "", nameFilter = "", level = "", logType = "", keyword = "", limit = 500, order = "desc" } = {}) {
    const maxItems = Math.max(1, Math.min(5000, Number.parseInt(String(limit || 500), 10) || 500));
    const listing = this.listFiles({ dateStr, nameFilter });
    const targetName = String(fileName || "").trim() || (listing.files[0]?.name ?? "");
    if (!targetName) {
      return {
        module: this.module,
        log_dir: this.logDir,
        retention_days: listing.retention_days,
        file: "",
        date: String(dateStr || ""),
        total_lines: 0,
        matched_lines: 0,
        truncated: false,
        levels: [],
        types: [],
        items: [],
      };
    }
    const fullPath = this.resolveFilePath(targetName);
    const lvFilter = String(level || "").trim() ? normalizeLevel(level) : "";
    const typeFilter = String(logType || "").trim().toLowerCase();
    const kwFilter = String(keyword || "").trim().toLowerCase();

    const lines = fs.readFileSync(fullPath, "utf8").split("\n");
    const levelsSeen = new Set();
    const typesSeen = new Set();
    const matched = [];
    let totalLines = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = lines[i];
      if (!rawLine.trim()) continue;
      totalLines += 1;
      const rec = parseLine(rawLine, i + 1);
      levelsSeen.add(rec.level);
      typesSeen.add(rec.type);
      if (lvFilter && rec.level !== lvFilter) continue;
      if (typeFilter && rec.type.toLowerCase() !== typeFilter) continue;
      if (kwFilter && !rec.raw.toLowerCase().includes(kwFilter)) continue;
      matched.push(rec);
    }
    const sliced = matched.slice(-maxItems);
    if (String(order || "desc").toLowerCase() !== "asc") sliced.reverse();
    return {
      module: this.module,
      log_dir: this.logDir,
      retention_days: listing.retention_days,
      file: path.basename(fullPath),
      date: extractFileDate(path.basename(fullPath)),
      total_lines: totalLines,
      matched_lines: matched.length,
      truncated: matched.length > maxItems,
      levels: [...levelsSeen].sort(),
      types: [...typesSeen].sort(),
      items: sliced,
    };
  }
}

let globalLogger = null;

export function configureRuntimeLogger(logDir, opts = {}) {
  globalLogger = new DailyRuntimeLogger(logDir, { module: "graph", envPrefix: "GRAPH", ...opts });
  return globalLogger;
}

export function getRuntimeLogger() {
  if (!globalLogger) {
    globalLogger = new DailyRuntimeLogger(path.resolve(process.cwd(), "logs"), { module: "graph", envPrefix: "GRAPH" });
  }
  return globalLogger;
}

export function renderRuntimeLogViewerHtml({ moduleTitle = "图模一体化运行日志 (.log)", apiPrefix = "/webgrp/v1/system/logs", backUrl = "/" } = {}) {
  const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const titleEsc = escHtml(moduleTitle);
  const backEsc = escHtml(backUrl);
  const apiJson = JSON.stringify(String(apiPrefix).replace(/\/+$/, ""));
  return `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${titleEsc}</title>
<style>
:root,[data-theme="dark"]{color-scheme:dark;--bg-app:#0b1220;--bg-surface:#111a2e;--bg-subtle:#16223a;--bg-hover:rgba(56,189,248,.08);--bg-selected:rgba(56,189,248,.16);--border:rgba(148,163,184,.18);--text-primary:#f1f5f9;--text-secondary:#94a3b8;--accent:#38bdf8;--accent-text:#082f49;--ok:#34d399;--ok-soft:rgba(52,211,153,.14);--warn:#fbbf24;--warn-soft:rgba(251,191,36,.14);--danger:#f87171;--danger-soft:rgba(248,113,113,.15);--table-stripe:rgba(255,255,255,.02)}
[data-theme="light"]{color-scheme:light;--bg-app:#f1f5f9;--bg-surface:#fff;--bg-subtle:#f8fafc;--bg-hover:rgba(2,132,199,.06);--bg-selected:rgba(2,132,199,.12);--border:#cbd5e1;--text-primary:#0f172a;--text-secondary:#475569;--accent:#0284c7;--accent-text:#fff;--ok:#059669;--ok-soft:rgba(5,150,105,.12);--warn:#b45309;--warn-soft:rgba(217,119,6,.12);--danger:#dc2626;--danger-soft:rgba(220,38,38,.11);--table-stripe:#f8fafc}
*{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:var(--border) transparent}
html,body{margin:0;height:100%;overflow:hidden;font-family:"Inter","PingFang SC","Microsoft YaHei","Segoe UI",Roboto,Arial,sans-serif;font-size:13px;background:var(--bg-app);color:var(--text-primary);accent-color:var(--accent)}
select option{background:var(--bg-surface);color:var(--text-primary)}
.shell{display:flex;flex-direction:column;height:100vh;min-height:0}
.topbar{display:flex;align-items:center;gap:8px;height:40px;padding:0 10px;background:var(--bg-surface);border-bottom:1px solid var(--border);flex:0 0 auto;overflow-x:auto}
.topbar h1{margin:0;font-size:16px;font-weight:600;white-space:nowrap}
.dir-badge{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;color:var(--text-secondary);background:var(--bg-subtle);border:1px solid var(--border);padding:2px 6px;border-radius:4px;max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.spacer{flex:1 1 auto}
.ctrl{height:26px;padding:0 8px;font-size:12px;color:var(--text-primary);background:var(--bg-subtle);border:1px solid var(--border);border-radius:4px;outline:none}
.ctrl:focus{border-color:var(--accent)}
.btn{height:26px;padding:0 9px;font-size:12px;font-weight:500;color:var(--text-primary);background:var(--bg-subtle);border:1px solid var(--border);border-radius:4px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;text-decoration:none}
.btn:hover{background:var(--bg-hover);border-color:var(--accent)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-text)}
.btn.danger{color:var(--danger);border-color:var(--danger);background:var(--danger-soft)}
.retention-box{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--text-secondary);white-space:nowrap}
.retention-box input{width:58px;text-align:right;font-variant-numeric:tabular-nums}
.main{display:flex;flex:1 1 auto;min-height:0;gap:6px;padding:6px}
.sidebar{width:270px;flex:0 0 270px;display:flex;flex-direction:column;min-height:0;background:var(--bg-surface);border:1px solid var(--border);border-radius:6px;overflow:hidden}
.panel-head{display:flex;align-items:center;justify-content:space-between;height:32px;padding:0 8px;background:var(--bg-subtle);border-bottom:1px solid var(--border);font-size:12px;font-weight:600;flex:0 0 auto}
.side-filters{display:flex;flex-direction:column;gap:5px;padding:6px;border-bottom:1px solid var(--border);flex:0 0 auto}
.side-row{display:flex;gap:4px}.side-row>*{min-width:0;flex:1 1 auto}
.file-list{flex:1 1 auto;min-height:0;overflow-y:auto;padding:4px;display:flex;flex-direction:column;gap:2px}
.file-item{text-align:left;width:100%;border:0;border-radius:4px;padding:6px 8px;background:transparent;color:var(--text-primary);cursor:pointer;display:flex;flex-direction:column;gap:2px}
.file-item:hover{background:var(--bg-hover)}.file-item.selected{background:var(--bg-selected);box-shadow:inset 3px 0 0 var(--accent)}
.file-name{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.file-meta{font-size:11px;color:var(--text-secondary);display:flex;justify-content:space-between;font-variant-numeric:tabular-nums}
.content{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--bg-surface);border:1px solid var(--border);border-radius:6px;overflow:hidden}
.filterbar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:6px 8px;background:var(--bg-subtle);border-bottom:1px solid var(--border);flex:0 0 auto}
.filterbar .kw{flex:1 1 180px;min-width:140px}
.summary-pill{font-size:11px;color:var(--text-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}
.table-wrap{flex:1 1 auto;min-height:0;overflow:auto}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:12px}
thead th{position:sticky;top:0;z-index:2;background:var(--bg-subtle);color:var(--text-secondary);font-weight:600;text-align:left;padding:5px 8px;border-bottom:1px solid var(--border);vertical-align:middle;white-space:nowrap}
tbody td{padding:4px 8px;border-bottom:1px solid var(--border);vertical-align:middle;line-height:1.4;word-break:break-word}
tbody tr:nth-child(even){background:var(--table-stripe)}tbody tr:hover{background:var(--bg-hover)}
tbody tr.lv-ERROR{background:var(--danger-soft)}tbody tr.lv-WARNING{background:var(--warn-soft)}
.badge{display:inline-block;padding:1px 6px;border-radius:3px;font-size:11px;font-weight:600}
.badge.ERROR{color:var(--danger);background:var(--danger-soft)}.badge.WARNING{color:var(--warn);background:var(--warn-soft)}.badge.INFO{color:var(--ok);background:var(--ok-soft)}.badge.DEBUG{color:var(--text-secondary);background:var(--bg-subtle)}
.empty{text-align:center;color:var(--text-secondary);padding:28px}
.modal-mask{position:fixed;inset:0;background:rgba(2,6,23,.65);display:none;align-items:center;justify-content:center;z-index:50}.modal-mask.open{display:flex}
.modal{width:360px;max-width:92vw;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;padding:14px;display:flex;flex-direction:column;gap:12px}
.modal-title{font-size:14px;font-weight:600}.modal-actions{display:flex;justify-content:flex-end;gap:8px}
.toast{position:fixed;right:14px;bottom:14px;padding:7px 12px;border-radius:6px;background:var(--bg-surface);border:1px solid var(--accent);color:var(--text-primary);font-size:12px;display:none;z-index:60}.toast.show{display:block}
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <h1>${titleEsc}</h1>
    <span class="dir-badge" id="dirPath" title="">—</span>
    <div class="spacer"></div>
    <div class="retention-box">
      <span data-i18n="retention">保留</span>
      <input id="retentionInput" class="ctrl" type="number" min="1" max="3650" value="90" />
      <span data-i18n="days">天</span>
      <button id="saveRetentionBtn" class="btn" type="button" data-i18n="save">保存</button>
      <button id="cleanupBtn" class="btn danger" type="button" data-i18n="cleanup">清理</button>
    </div>
    <button id="themeBtn" class="btn" type="button" data-i18n="theme">主题</button>
    <select id="langSel" class="ctrl" aria-label="Language"><option value="zh-CN">中文</option><option value="en-US">English</option><option value="ru-RU">Русский</option></select>
    <a class="btn" href="${backEsc}" data-i18n="back">返回</a>
  </header>
  <main class="main">
    <aside class="sidebar">
      <div class="panel-head"><span data-i18n="files">日志文件</span><span class="summary-pill" id="fileCount">0</span></div>
      <div class="side-filters">
        <div class="side-row"><select id="dateSel" class="ctrl"></select><input id="datePicker" class="ctrl" type="date" /></div>
        <input id="nameFilter" class="ctrl" type="search" data-i18n-ph="namePh" placeholder="按名称过滤文件…" />
      </div>
      <div class="file-list" id="fileList"></div>
    </aside>
    <section class="content">
      <div class="filterbar">
        <select id="typeSel" class="ctrl"></select>
        <select id="levelSel" class="ctrl"><option value="" data-i18n="allLevels">全部级别</option><option value="ERROR">ERROR</option><option value="WARNING">WARNING</option><option value="INFO">INFO</option><option value="DEBUG">DEBUG</option></select>
        <input id="kwInput" class="ctrl kw" type="search" data-i18n-ph="kwPh" placeholder="关键字过滤内容…" />
        <select id="limitSel" class="ctrl"><option value="200">200</option><option value="500" selected>500</option><option value="1000">1000</option><option value="2000">2000</option></select>
        <button id="orderBtn" class="btn" type="button">↓</button>
        <label class="retention-box"><input id="autoRefresh" type="checkbox" /> <span data-i18n="auto">自动</span></label>
        <button id="refreshBtn" class="btn primary" type="button" data-i18n="refresh">刷新</button>
        <a id="downloadBtn" class="btn" href="#" target="_blank" data-i18n="download">下载</a>
        <span class="summary-pill" id="lineStat">—</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th style="width:54px">#</th><th style="width:170px" data-i18n="colTime">时间</th><th style="width:78px" data-i18n="colLevel">级别</th><th style="width:110px" data-i18n="colType">类型</th><th style="width:140px" data-i18n="colEvent">事件</th><th data-i18n="colMsg">内容</th></tr></thead>
          <tbody id="logBody"></tbody>
        </table>
      </div>
    </section>
  </main>
</div>
<div class="modal-mask" id="cleanupModal" role="dialog" aria-modal="true"><div class="modal"><div class="modal-title" id="cleanupText"></div><div class="modal-actions"><button id="cancelCleanupBtn" class="btn" type="button" data-i18n="cancel">取消</button><button id="confirmCleanupBtn" class="btn danger" type="button" data-i18n="confirmCleanup">确认清理</button></div></div></div>
<div class="toast" id="toast"></div>
<script>
(() => {
  const API = ${apiJson};
  const I18N = {
    "zh-CN": { retention:"保留", days:"天", save:"保存", cleanup:"清理", theme:"主题", back:"返回", files:"日志文件", namePh:"按名称过滤文件…", allDates:"全部日期", allTypes:"全部类型", allLevels:"全部级别", kwPh:"关键字过滤内容…", auto:"自动", refresh:"刷新", download:"下载", colTime:"时间", colLevel:"级别", colType:"类型", colEvent:"事件", colMsg:"内容", empty:"—", cancel:"取消", confirmCleanup:"确认清理", cleanupAsk:"清理超过 {days} 天的过期 .log 文件？", saved:"已保存保留 {days} 天", cleaned:"已删除 {n} 个过期文件", invalidDays:"保留天数须为 1–3650 整数" },
    "en-US": { retention:"Retain", days:"d", save:"Save", cleanup:"Purge", theme:"Theme", back:"Back", files:"Log Files", namePh:"Filter file name…", allDates:"All Dates", allTypes:"All Types", allLevels:"All Levels", kwPh:"Filter keyword…", auto:"Auto", refresh:"Refresh", download:"Download", colTime:"Time", colLevel:"Level", colType:"Type", colEvent:"Event", colMsg:"Message", empty:"—", cancel:"Cancel", confirmCleanup:"Confirm Purge", cleanupAsk:"Delete .log files older than {days} days?", saved:"Retention saved: {days}d", cleaned:"Removed {n} expired files", invalidDays:"Retention must be 1–3650" },
    "ru-RU": { retention:"Хранить", days:"дн", save:"Сохр.", cleanup:"Очист.", theme:"Тема", back:"Назад", files:"Файлы логов", namePh:"Фильтр имени…", allDates:"Все даты", allTypes:"Все типы", allLevels:"Все уровни", kwPh:"Ключевое слово…", auto:"Авто", refresh:"Обновить", download:"Скачать", colTime:"Время", colLevel:"Уровень", colType:"Тип", colEvent:"Событие", colMsg:"Сообщение", empty:"—", cancel:"Отмена", confirmCleanup:"Удалить", cleanupAsk:"Удалить .log старше {days} дн.?", saved:"Сохранено: {days} дн.", cleaned:"Удалено файлов: {n}", invalidDays:"Срок: 1–3650 дн." }
  };
  const $ = (id) => document.getElementById(id);
  const state = { lang: localStorage.getItem("qinling_log_lang") || "zh-CN", theme: localStorage.getItem("qinling_log_theme") || "dark", file: "", order: "desc", timer: null };
  const t = (k, vars) => { let s = (I18N[state.lang] || I18N["zh-CN"])[k] || I18N["zh-CN"][k] || k; if (vars) Object.entries(vars).forEach(([vk, vv]) => { s = s.replace("{" + vk + "}", String(vv)); }); return s; };
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const applyI18n = () => { document.documentElement.lang = state.lang; document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); }); document.querySelectorAll("[data-i18n-ph]").forEach((el) => { el.placeholder = t(el.dataset.i18nPh); }); };
  const applyTheme = () => { document.documentElement.dataset.theme = state.theme; };
  const toast = (msg) => { const el = $("toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), 2600); };
  async function reqJson(url, opts) { const res = await fetch(url, opts); const data = await res.json().catch(() => ({})); if (!res.ok) throw new Error(data.error || data.message || res.statusText); return data; }
  async function loadFiles(keep = true) {
    const qs = new URLSearchParams();
    const dv = $("datePicker").value || $("dateSel").value;
    if (dv) qs.set("date", dv);
    if ($("nameFilter").value.trim()) qs.set("name", $("nameFilter").value.trim());
    const data = await reqJson(API + "/files?" + qs.toString());
    $("dirPath").textContent = data.log_dir || "—"; $("dirPath").title = data.log_dir || "";
    if (data.retention_days != null && document.activeElement !== $("retentionInput")) $("retentionInput").value = String(data.retention_days);
    const prevD = $("dateSel").value; const dates = data.dates || [];
    $("dateSel").innerHTML = '<option value="">' + esc(t("allDates")) + "</option>" + dates.map((d) => '<option value="' + esc(d) + '">' + esc(d) + "</option>").join("");
    if (dates.includes(prevD)) $("dateSel").value = prevD;
    const files = data.files || []; $("fileCount").textContent = files.length + " / " + (data.total_files ?? files.length);
    if (!keep || !files.some((f) => f.name === state.file)) state.file = files.length ? files[0].name : "";
    $("fileList").innerHTML = files.length ? files.map((f) => '<button type="button" class="file-item ' + (f.name === state.file ? "selected" : "") + '" data-file="' + esc(f.name) + '" title="' + esc(f.name) + '"><span class="file-name">' + esc(f.name) + '</span><span class="file-meta"><span>' + esc(f.date || "—") + '</span><span>' + (Number(f.size || 0) / 1024).toFixed(1) + ' KB</span></span></button>').join("") : '<div class="empty">' + esc(t("empty")) + "</div>";
    $("fileList").querySelectorAll(".file-item").forEach((b) => b.addEventListener("click", () => { state.file = b.dataset.file || ""; $("fileList").querySelectorAll(".file-item").forEach((x) => x.classList.toggle("selected", x.dataset.file === state.file)); loadLogs().catch((e) => toast(e.message)); }));
    await loadLogs();
  }
  async function loadLogs() {
    const qs = new URLSearchParams();
    if (state.file) qs.set("file", state.file);
    const dv = $("datePicker").value || $("dateSel").value; if (dv) qs.set("date", dv);
    if ($("levelSel").value) qs.set("level", $("levelSel").value);
    if ($("typeSel").value) qs.set("type", $("typeSel").value);
    if ($("kwInput").value.trim()) qs.set("keyword", $("kwInput").value.trim());
    qs.set("limit", $("limitSel").value || "500"); qs.set("order", state.order);
    const data = await reqJson(API + "/read?" + qs.toString());
    const prevT = $("typeSel").value; const types = data.types || [];
    $("typeSel").innerHTML = '<option value="">' + esc(t("allTypes")) + "</option>" + types.map((tp) => '<option value="' + esc(tp) + '">' + esc(tp) + "</option>").join("");
    if (types.includes(prevT)) $("typeSel").value = prevT;
    const dl = $("downloadBtn");
    if (data.file) { dl.href = API + "/download?file=" + encodeURIComponent(data.file); dl.style.pointerEvents = ""; dl.style.opacity = ""; }
    else { dl.href = "#"; dl.style.pointerEvents = "none"; dl.style.opacity = "0.5"; }
    const items = data.items || []; $("lineStat").textContent = items.length + " / " + (data.matched_lines ?? items.length) + " (" + (data.total_lines ?? 0) + ")";
    $("logBody").innerHTML = items.length ? items.map((it) => '<tr class="lv-' + esc(it.level) + '"><td>' + esc(it.line_no) + "</td><td>" + esc(it.timestamp || "—") + '</td><td><span class="badge ' + esc(it.level) + '">' + esc(it.level) + "</span></td><td>" + esc(it.type || "—") + "</td><td>" + esc(it.event || "—") + "</td><td>" + esc(it.message || it.raw) + "</td></tr>").join("") : '<tr><td colspan="6" class="empty">' + esc(t("empty")) + "</td></tr>";
  }
  $("langSel").value = state.lang; applyTheme(); applyI18n();
  $("langSel").addEventListener("change", () => { state.lang = $("langSel").value; localStorage.setItem("qinling_log_lang", state.lang); applyI18n(); loadFiles(true).catch(() => {}); });
  $("themeBtn").addEventListener("click", () => { state.theme = state.theme === "dark" ? "light" : "dark"; localStorage.setItem("qinling_log_theme", state.theme); applyTheme(); });
  $("dateSel").addEventListener("change", () => { $("datePicker").value = $("dateSel").value; loadFiles(false).catch((e) => toast(e.message)); });
  $("datePicker").addEventListener("change", () => { $("dateSel").value = $("datePicker").value; loadFiles(false).catch((e) => toast(e.message)); });
  let nt = null; $("nameFilter").addEventListener("input", () => { clearTimeout(nt); nt = setTimeout(() => loadFiles(false).catch((e) => toast(e.message)), 180); });
  $("typeSel").addEventListener("change", () => loadLogs().catch((e) => toast(e.message)));
  $("levelSel").addEventListener("change", () => loadLogs().catch((e) => toast(e.message)));
  $("limitSel").addEventListener("change", () => loadLogs().catch((e) => toast(e.message)));
  let kt = null; $("kwInput").addEventListener("input", () => { clearTimeout(kt); kt = setTimeout(() => loadLogs().catch((e) => toast(e.message)), 200); });
  $("orderBtn").addEventListener("click", () => { state.order = state.order === "desc" ? "asc" : "desc"; $("orderBtn").textContent = state.order === "desc" ? "↓" : "↑"; loadLogs().catch((e) => toast(e.message)); });
  $("refreshBtn").addEventListener("click", () => loadFiles(true).catch((e) => toast(e.message)));
  $("autoRefresh").addEventListener("change", () => { clearInterval(state.timer); if ($("autoRefresh").checked) state.timer = setInterval(() => loadFiles(true).catch(() => {}), 5000); });
  $("saveRetentionBtn").addEventListener("click", async () => {
    const days = Number($("retentionInput").value);
    if (!Number.isInteger(days) || days < 1 || days > 3650) { toast(t("invalidDays")); return; }
    try { const res = await reqJson(API + "/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ retention_days: days }) }); $("retentionInput").value = String(res.retention_days ?? days); toast(t("saved", { days: res.retention_days ?? days })); } catch (e) { toast(e.message); }
  });
  $("cleanupBtn").addEventListener("click", () => { const days = Number($("retentionInput").value) || 90; $("cleanupText").textContent = t("cleanupAsk", { days }); $("cleanupModal").classList.add("open"); $("cancelCleanupBtn").focus(); });
  $("cancelCleanupBtn").addEventListener("click", () => $("cleanupModal").classList.remove("open"));
  $("confirmCleanupBtn").addEventListener("click", async () => {
    $("cleanupModal").classList.remove("open");
    try { const res = await reqJson(API + "/cleanup", { method: "POST", body: "{}" }); toast(t("cleaned", { n: res.removed_files ?? 0 })); loadFiles(true).catch(() => {}); } catch (e) { toast(e.message); }
  });
  loadFiles(false).catch((e) => toast(e.message));
})();
</script>
</body>
</html>`;
}
