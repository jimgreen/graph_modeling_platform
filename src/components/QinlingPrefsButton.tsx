import React, { useCallback, useEffect, useRef, useState } from "react";

/** 全平台统一 14 套标准界面风格与三语配置（与门户及全部子模块 100% 同源） */
export interface QlThemeMeta {
  id: string;
  group: "light" | "dark";
  bg: string;
  accent: string;
  zh: string;
  en: string;
  ru: string;
}

const QL_THEMES: readonly QlThemeMeta[] = [
  { id: "minimalist-light", group: "light", bg: "#F8FAFC", accent: "#2563EB", zh: "极简明亮", en: "Light", ru: "Светлая" },
  { id: "arctic-frost",     group: "light", bg: "#F0F9FF", accent: "#0284C7", zh: "极地冰霜", en: "Arctic", ru: "Арктика" },
  { id: "warm-paper",       group: "light", bg: "#FAF8F5", accent: "#B45309", zh: "暖纸阅读", en: "Warm", ru: "Тёплая" },
  { id: "slate-daylight",   group: "light", bg: "#F1F5F9", accent: "#4F46E5", zh: "岩灰日光", en: "Daylight", ru: "Дневная" },
  { id: "bento-grid",       group: "light", bg: "#F5F5F7", accent: "#0071E3", zh: "便当网格", en: "Bento", ru: "Бенто" },
  { id: "editorial",        group: "light", bg: "#FDFBF7", accent: "#1C1917", zh: "编辑杂志", en: "Editorial", ru: "Журнал" },
  { id: "precision-dark",   group: "dark",  bg: "#0B0F19", accent: "#38BDF8", zh: "精密暗黑", en: "Dark", ru: "Тёмная" },
  { id: "ocean-slate",      group: "dark",  bg: "#0C1929", accent: "#22D3EE", zh: "深海蓝灰", en: "Ocean", ru: "Океан" },
  { id: "nord-dark",        group: "dark",  bg: "#242933", accent: "#88C0D0", zh: "北欧霜夜", en: "Nord", ru: "Норд" },
  { id: "industrial-amber", group: "dark",  bg: "#141210", accent: "#F59E0B", zh: "工业琥珀", en: "Amber", ru: "Янтарь" },
  { id: "glassmorphism",    group: "dark",  bg: "#0F172A", accent: "#60A5FA", zh: "极光毛玻璃", en: "Glass", ru: "Стекло" },
  { id: "sci-fi-cyan",      group: "dark",  bg: "#071022", accent: "#67E8F9", zh: "星际青岚", en: "Sci-Fi Cyan", ru: "Неон-циан" },
  { id: "sci-fi-purple",    group: "dark",  bg: "#090614", accent: "#C084FC", zh: "幻紫星云", en: "Sci-Fi Purple", ru: "Неон-пурпур" },
  { id: "sci-fi-matrix",    group: "dark",  bg: "#06120B", accent: "#34D399", zh: "矩阵翠绿", en: "Matrix", ru: "Матрица" },
];

const QL_THEME_MAP = new Map<string, QlThemeMeta>(QL_THEMES.map((t) => [t.id, t]));
const QL_THEME_ALIASES: Record<string, string> = {
  "ethereal-scifi": "sci-fi-cyan",
  "ethereal-aurora": "sci-fi-cyan",
  "celestial-aurora": "sci-fi-cyan",
  "celestial-mist": "arctic-frost",
  "nordic-frost": "arctic-frost",
  "blueprint-light": "slate-daylight",
  "obsidian-amber": "industrial-amber",
  "nord-slate": "nord-dark",
  "light": "minimalist-light",
  "dark": "precision-dark",
};

type QlLang = "zh-CN" | "en-US" | "ru-RU";

const QL_LANGS: readonly { id: QlLang; label: string; code: string }[] = [
  { id: "zh-CN", label: "中文", code: "中" },
  { id: "en-US", label: "EN",   code: "EN" },
  { id: "ru-RU", label: "RU",   code: "RU" },
];

const CHROME_DICT: Record<"en-US" | "ru-RU", Record<string, string>> = {
  "en-US": {
    "模型库": "Models",
    "图元库": "Symbols",
    "模板库": "Templates",
    "基础": "Basic",
    "图元树": "Tree",
    "图元": "Items",
    "悬浮": "Float",
    "内嵌": "Dock",
    "默认图层": "Default Layer",
    "默认空间": "Default Space",
    "未选择方案 / 未选择模型": "No Scheme / No Model",
    "请先打开模型": "Open a Model",
    "请打开要编辑的模型": "Open a Model to Edit",
    "新建": "New",
    "保存": "Save",
    "导出": "Export",
    "导入": "Import",
    "运行日志": "Logs",
    "插件管理": "Plugins",
    "新手引导": "Guide",
    "界面定制设置": "UI Settings",
  },
  "ru-RU": {
    "模型库": "Модели",
    "图元库": "Символы",
    "模板库": "Шаблоны",
    "基础": "База",
    "图元树": "Дерево",
    "图元": "Элементы",
    "悬浮": "Поверх",
    "内嵌": "Встр.",
    "默认图层": "Слой по умолч.",
    "默认空间": "Пространство",
    "未选择方案 / 未选择模型": "Нет схемы / модели",
    "请先打开模型": "Откройте модель",
    "请打开要编辑的模型": "Откройте модель для правки",
    "新建": "Создать",
    "保存": "Сохранить",
    "导出": "Экспорт",
    "导入": "Импорт",
    "运行日志": "Журнал",
    "插件管理": "Плагины",
    "新手引导": "Гид",
    "界面定制设置": "Настройки UI",
  },
};

function normalizeThemeId(raw: string | null | undefined, fallback = "minimalist-light"): string {
  const s = String(raw || "").trim();
  if (QL_THEME_MAP.has(s)) return s;
  if (QL_THEME_ALIASES[s]) return QL_THEME_ALIASES[s];
  return QL_THEME_MAP.has(fallback) ? fallback : "minimalist-light";
}

function normalizeLangId(raw: string | null | undefined): QlLang {
  const s = String(raw || "").trim();
  if (s === "zh-CN" || s === "en-US" || s === "ru-RU") return s;
  if (s.toLowerCase().startsWith("en")) return "en-US";
  if (s.toLowerCase().startsWith("ru")) return "ru-RU";
  return "zh-CN";
}

function applyChromeTranslations(lang: QlLang) {
  document.documentElement.lang = lang;
  const targets = document.querySelectorAll<HTMLElement>(
    ".topbar span, .topbar button, .side-panel button, .side-panel span, .side-panel h3, .empty-canvas-card h3, .empty-canvas-card p"
  );
  const dict = lang === "zh-CN" ? null : CHROME_DICT[lang];
  targets.forEach((el) => {
    if (el.closest(".ql-prefs-pop") || el.closest(".ql-prefs-btn") || el.children.length > 0) return;
    const cur = (el.textContent || "").trim();
    if (!cur) return;
    if (!el.dataset.qlZhOrig) {
      if (CHROME_DICT["en-US"][cur]) el.dataset.qlZhOrig = cur;
      else return;
    }
    const orig = el.dataset.qlZhOrig;
    el.textContent = dict && dict[orig] ? dict[orig] : orig;
  });
}

export interface QinlingPrefsButtonProps {
  themeMode: string;
  setThemeMode?: (mode: string) => void;
  toggleThemeMode: () => void;
}

export function QinlingPrefsButton({ themeMode, setThemeMode, toggleThemeMode }: QinlingPrefsButtonProps) {
  const [themeId, setThemeId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("graph_ui_theme");
      if (saved) return normalizeThemeId(saved, "minimalist-light");
    } catch { /* ignore */ }
    return themeMode === "dark" ? "precision-dark" : "minimalist-light";
  });
  const [lang, setLang] = useState<QlLang>(() => {
    try {
      return normalizeLangId(localStorage.getItem("graph_ui_lang") || document.documentElement.lang);
    } catch {
      return "zh-CN";
    }
  });
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 8, top: 44 });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const syncCanvasMode = useCallback((group: "light" | "dark") => {
    if (typeof setThemeMode === "function") {
      setThemeMode(group);
    } else if (themeMode !== group) {
      // 最多循环切换 2 次对齐亮/暗画布态
      toggleThemeMode();
    }
  }, [setThemeMode, themeMode, toggleThemeMode]);

  const applyTheme = useCallback((nextId: string, syncCanvas = true) => {
    const norm = normalizeThemeId(nextId, "minimalist-light");
    const meta = QL_THEME_MAP.get(norm) || QL_THEMES[0];
    setThemeId(norm);
    document.documentElement.setAttribute("data-theme", norm);
    document.documentElement.setAttribute("data-color-scheme", meta.group);
    try { localStorage.setItem("graph_ui_theme", norm); } catch { /* ignore */ }
    if (syncCanvas) syncCanvasMode(meta.group);
  }, [syncCanvasMode]);

  const applyLang = useCallback((nextLang: string) => {
    const norm = normalizeLangId(nextLang);
    setLang(norm);
    try { localStorage.setItem("graph_ui_lang", norm); } catch { /* ignore */ }
    applyChromeTranslations(norm);
  }, []);

  useEffect(() => {
    let embedded = false;
    try { embedded = window.self !== window.top; } catch { embedded = true; }
    if (embedded) document.documentElement.dataset.qlEmbedded = "1";
    else delete document.documentElement.dataset.qlEmbedded;
    applyTheme(themeId, false);
    applyChromeTranslations(lang);
    // 监听动态重渲染后的外壳标签保持翻译一致
    let raf = 0;
    const mo = new MutationObserver(() => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const curLang = normalizeLangId(document.documentElement.lang);
        if (curLang !== "zh-CN") applyChromeTranslations(curLang);
      });
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 监听集成门户广播的 qinling:sync-prefs
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      const data = ev?.data;
      if (!data || data.type !== "qinling:sync-prefs") return;
      if (data.theme) applyTheme(String(data.theme), true);
      if (data.lang) applyLang(String(data.lang));
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [applyTheme, applyLang]);

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      const popW = 276;
      const left = Math.max(8, Math.min(window.innerWidth - popW - 8, r.right - popW));
      const top = Math.min(window.innerHeight - 360, r.bottom + 6);
      setPos({ left: Math.round(left), top: Math.max(8, Math.round(top)) });
    };
    updatePos();
    const onDocClick = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (!btnRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", updatePos);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updatePos);
    };
  }, [open]);

  const curMeta = QL_THEME_MAP.get(themeId) || QL_THEMES[0];
  const langObj = QL_LANGS.find((l) => l.id === lang) || QL_LANGS[0];
  const themeName = (t: QlThemeMeta) => (lang === "en-US" ? t.en : lang === "ru-RU" ? t.ru : t.zh);
  const lightLbl = lang === "en-US" ? "Light" : lang === "ru-RU" ? "Светлые" : "浅色";
  const darkLbl = lang === "en-US" ? "Dark" : lang === "ru-RU" ? "Тёмные" : "暗色";
  const customLbl = lang === "en-US" ? "Custom Canvas Color" : lang === "ru-RU" ? "Цвет холста" : "自定义画布配色";

  return (
    <div className="ql-prefs-mount">
      <button
        ref={btnRef}
        type="button"
        id="topbar-theme-toggle"
        className="ql-prefs-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-theme-mode={themeMode}
        title={`${themeName(curMeta)} / ${langObj.label}`}
        onClick={(ev) => {
          ev.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <span className="ql-prefs-dot" style={{ background: curMeta.accent }} aria-hidden="true" />
        <svg className="ql-prefs-globe" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
        <span className="ql-prefs-code">{langObj.code}</span>
        <svg className="ql-prefs-caret" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div
          ref={popRef}
          className="ql-prefs-pop"
          role="dialog"
          style={{ left: pos.left, top: pos.top }}
        >
          <div className="ql-prefs-lang" role="group" aria-label="Language">
            {QL_LANGS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`ql-prefs-lang-btn${item.id === lang ? " is-active" : ""}`}
                onClick={() => applyLang(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="ql-prefs-group-lbl">{lightLbl}</div>
          <div className="ql-prefs-grid">
            {QL_THEMES.filter((t) => t.group === "light").map((t) => (
              <button
                key={t.id}
                type="button"
                className={`ql-prefs-item${t.id === themeId ? " is-active" : ""}`}
                onClick={() => applyTheme(t.id, true)}
              >
                <span className="ql-prefs-sw">
                  <i style={{ background: t.bg }} />
                  <i style={{ background: t.accent }} />
                </span>
                <span className="ql-prefs-name">{themeName(t)}</span>
              </button>
            ))}
          </div>
          <div className="ql-prefs-group-lbl">{darkLbl}</div>
          <div className="ql-prefs-grid">
            {QL_THEMES.filter((t) => t.group === "dark").map((t) => (
              <button
                key={t.id}
                type="button"
                className={`ql-prefs-item${t.id === themeId ? " is-active" : ""}`}
                onClick={() => applyTheme(t.id, true)}
              >
                <span className="ql-prefs-sw">
                  <i style={{ background: t.bg }} />
                  <i style={{ background: t.accent }} />
                </span>
                <span className="ql-prefs-name">{themeName(t)}</span>
              </button>
            ))}
          </div>
          <div className="ql-prefs-foot">
            <button
              type="button"
              className={`ql-prefs-item${themeMode === "custom" ? " is-active" : ""}`}
              style={{ flex: 1, justifyContent: "center" }}
              onClick={() => {
                if (typeof setThemeMode === "function") setThemeMode("custom");
                else toggleThemeMode();
                setOpen(false);
              }}
            >
              {customLbl}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
