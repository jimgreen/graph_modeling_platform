/**
 * 软件说明书 A4 标准打印版 HTML 渲染器（手把手详尽版）
 * - 支持正文小节内嵌：手把手分步操作列表（steps）、字段参数对照表（table）、实战避坑提示框（note）、接口命令代码块（codeBlock）与高清灯箱配图（figure）
 * - 屏幕端：210mm 标准 A4 纸页流仿真布局 + 左侧悬浮章节导航 + 全文即时搜索 + 多语言与深浅阅读主题
 * - 打印与 PDF 端：严格遵循 @page { size: A4 portrait }，独立封面页、自动跨页纸质目录、各章与各套教学新起一页、图表与步骤块防截断
 */

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 支持行内反引号 `code` 与 **加粗** 转换 */
function formatInlineRichText(text) {
  const escaped = escapeHtml(text);
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function renderBlock(block, resolveImgSrc) {
  if (block.type === "figure") {
    const src = resolveImgSrc(block.src);
    return `
      <figure class="manual-figure">
        <div class="manual-img-frame" data-lightbox-src="${escapeHtml(src)}" data-lightbox-caption="${escapeHtml(block.caption)}">
          <img src="${escapeHtml(src)}" alt="${escapeHtml(block.caption)}" loading="lazy" />
          <span class="zoom-badge" data-i18n="ui.clickZoom">点击放大</span>
        </div>
        <figcaption>${formatInlineRichText(block.caption)}</figcaption>
      </figure>
    `;
  }

  if (block.type === "section") {
    const paragraphsHtml = (block.paragraphs || [])
      .map((p) => `<p>${formatInlineRichText(p)}</p>`)
      .join("\n");

    const stepsHtml =
      Array.isArray(block.steps) && block.steps.length > 0
        ? `
          <div class="handson-box">
            <div class="handson-title">${escapeHtml(block.stepsTitle || "手把手操作步骤")}</div>
            <ol class="handson-list">
              ${block.steps
                .map((st, i) => {
                  const text = typeof st === "string" ? st : String(st?.text ?? "");
                  const imgSrc = typeof st === "object" && st?.img ? resolveImgSrc(st.img) : "";
                  const caption = typeof st === "object" && st?.caption ? String(st.caption) : "";
                  const stepFigHtml = imgSrc
                    ? `
                      <figure class="handson-step-figure">
                        <div class="manual-img-frame" data-lightbox-src="${escapeHtml(imgSrc)}" data-lightbox-caption="${escapeHtml(caption || text)}">
                          <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(caption || text)}" loading="lazy" />
                          <span class="zoom-badge" data-i18n="ui.clickZoom">点击放大</span>
                        </div>
                        ${caption ? `<figcaption>${formatInlineRichText(caption)}</figcaption>` : ""}
                      </figure>`
                    : "";
                  return `
                  <li class="${imgSrc ? "handson-step-with-img" : ""}">
                    <span class="handson-idx">${i + 1}</span>
                    <div class="handson-body">
                      <div class="handson-text">${formatInlineRichText(text)}</div>
                      ${stepFigHtml}
                    </div>
                  </li>`;
                })
                .join("")}
            </ol>
          </div>
        `
        : "";

    const listHtml = block.list
      ? `<ul class="manual-list">${block.list.map((item) => `<li>${formatInlineRichText(item)}</li>`).join("")}</ul>`
      : "";

    let tableHtml = "";
    if (block.table) {
      const ths = block.table.headers.map((h) => `<th>${formatInlineRichText(h)}</th>`).join("");
      const trs = block.table.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${formatInlineRichText(cell)}</td>`).join("")}</tr>`)
        .join("");
      tableHtml = `
        <div class="manual-table-wrap">
          <table class="manual-table">
            <thead><tr>${ths}</tr></thead>
            <tbody>${trs}</tbody>
          </table>
        </div>
      `;
    }

    const codeHtml = block.codeBlock
      ? `<pre class="manual-codeblock"><code>${escapeHtml(block.codeBlock)}</code></pre>`
      : "";

    const noteHtml = block.note
      ? `<div class="manual-note"><strong>注意与窍门：</strong>${formatInlineRichText(block.note)}</div>`
      : "";

    return `
      <section class="manual-subsection">
        <h3>${formatInlineRichText(block.title)}</h3>
        ${paragraphsHtml}
        ${stepsHtml}
        ${listHtml}
        ${tableHtml}
        ${codeHtml}
        ${noteHtml}
      </section>
    `;
  }

  return "";
}

function renderChapter(chapter, resolveImgSrc) {
  const blocksHtml = (chapter.blocks || []).map((b) => renderBlock(b, resolveImgSrc)).join("\n");
  return `
    <article class="manual-chapter a4-sheet" id="${escapeHtml(chapter.id)}">
      <span class="a4-sheet-tag" aria-hidden="true">A4 · ${escapeHtml(chapter.num)}</span>
      <header class="chapter-header">
        <span class="chapter-num">${escapeHtml(chapter.num)}</span>
        <h2 data-zh="${escapeHtml(chapter.title)}" data-en="${escapeHtml(chapter.enTitle)}" data-ru="${escapeHtml(chapter.ruTitle)}">${escapeHtml(chapter.title)}</h2>
        <p class="chapter-lead">${formatInlineRichText(chapter.lead)}</p>
      </header>
      ${blocksHtml}
    </article>
  `;
}

function renderTutorialsChapter(tutChapter, resolveImgSrc) {
  const tutorialsHtml = tutChapter.tutorials
    .map((tut) => {
      const stepsHtml = tut.steps
        .map((step) => {
          const src = resolveImgSrc(step.img);
          const verifyHtml = step.expect
            ? `<p class="step-expect"><strong>预期画面结果：</strong>${formatInlineRichText(step.expect)}</p>`
            : "";
          return `
            <div class="tutorial-step-card">
              <div class="tutorial-step-head">
                <span class="step-pill">${escapeHtml(step.stepNo)}</span>
                <h4>${formatInlineRichText(step.title)}</h4>
              </div>
              <div class="tutorial-step-body">
                <p class="step-action"><strong>具体怎么点：</strong>${formatInlineRichText(step.action)}</p>
                ${verifyHtml}
                <p class="step-tip"><strong>避坑与窍门：</strong>${formatInlineRichText(step.tip)}</p>
                <figure class="manual-figure step-figure">
                  <div class="manual-img-frame" data-lightbox-src="${escapeHtml(src)}" data-lightbox-caption="${escapeHtml(step.caption)}">
                    <img src="${escapeHtml(src)}" alt="${escapeHtml(step.caption)}" loading="lazy" />
                    <span class="zoom-badge" data-i18n="ui.clickZoom">点击放大</span>
                  </div>
                  <figcaption>${formatInlineRichText(step.caption)}</figcaption>
                </figure>
              </div>
            </div>
          `;
        })
        .join("\n");

      return `
        <section class="tutorial-block" id="${escapeHtml(tut.id)}">
          <div class="tutorial-banner">
            <span class="tutorial-badge">${escapeHtml(tut.badge)}</span>
            <h3>${formatInlineRichText(tut.title)}</h3>
            <p class="tutorial-goal"><strong>本节目标：</strong>${formatInlineRichText(tut.goal)}</p>
          </div>
          <div class="tutorial-steps-list">
            ${stepsHtml}
          </div>
        </section>
      `;
    })
    .join("\n");

  return `
    <article class="manual-chapter a4-sheet" id="${escapeHtml(tutChapter.id)}">
      <span class="a4-sheet-tag" aria-hidden="true">A4 · ${escapeHtml(tutChapter.num)}</span>
      <header class="chapter-header">
        <span class="chapter-num">${escapeHtml(tutChapter.num)}</span>
        <h2 data-zh="${escapeHtml(tutChapter.title)}" data-en="${escapeHtml(tutChapter.enTitle)}" data-ru="${escapeHtml(tutChapter.ruTitle)}">${escapeHtml(tutChapter.title)}</h2>
        <p class="chapter-lead">${formatInlineRichText(tutChapter.lead)}</p>
      </header>
      ${tutorialsHtml}
    </article>
  `;
}

export function renderManualHtmlDocument({
  chaptersBeforeTutorials,
  tutorialsChapter,
  conclusionChapter,
  resolveImgSrc,
  standalone = false,
  manualDownloadBase = "./电力能源系统图上建模平台-软件说明书",
  generatedDate = "2026-12",
  totalScreenshots = 78
}) {
  const totalChaptersCount = chaptersBeforeTutorials.length + 2;
  const totalTutorialsCount = (tutorialsChapter.tutorials || []).length;
  const totalTutStepsCount = (tutorialsChapter.tutorials || []).reduce((acc, t) => acc + (t.steps?.length || 0), 0);

  const allTocEntries = [
    ...chaptersBeforeTutorials.map((c) => ({
      id: c.id,
      num: c.num,
      title: c.title,
      zh: `${c.num} · ${c.title}`,
      en: c.enTitle,
      ru: c.ruTitle,
      children: (c.blocks || [])
        .filter((b) => b.type === "section" && b.title)
        .map((b) => ({
          id: c.id,
          zh: b.title,
          en: b.title,
          ru: b.title,
          isSection: true
        }))
    })),
    {
      id: tutorialsChapter.id,
      num: tutorialsChapter.num,
      title: tutorialsChapter.title,
      zh: `${tutorialsChapter.num} · ${tutorialsChapter.title}`,
      en: tutorialsChapter.enTitle,
      ru: tutorialsChapter.ruTitle,
      children: tutorialsChapter.tutorials.map((t, idx) => ({
        id: t.id,
        zh: `实战教学 ${idx + 1}：${t.title}`,
        en: `Tutorial ${idx + 1}`,
        ru: `Практикум ${idx + 1}`,
        isSection: false
      }))
    },
    {
      id: conclusionChapter.id,
      num: conclusionChapter.num,
      title: conclusionChapter.title,
      zh: `${conclusionChapter.num} · ${conclusionChapter.title}`,
      en: conclusionChapter.enTitle,
      ru: conclusionChapter.ruTitle,
      children: (conclusionChapter.blocks || [])
        .filter((b) => b.type === "section" && b.title)
        .map((b) => ({
          id: conclusionChapter.id,
          zh: b.title,
          en: b.title,
          ru: b.title,
          isSection: true
        }))
    }
  ];

  const tocHtml = allTocEntries
    .map((entry) => {
      const navSubs = entry.children.filter((c) => !c.isSection);
      const subHtml = navSubs.length
        ? `<div class="toc-sublist">${navSubs
            .map(
              (sub) =>
                `<a class="toc-sublink" href="#${escapeHtml(sub.id)}" data-zh="${escapeHtml(sub.zh)}" data-en="${escapeHtml(sub.en)}" data-ru="${escapeHtml(sub.ru)}" title="${escapeHtml(sub.zh)}">${escapeHtml(sub.zh)}</a>`
            )
            .join("")}</div>`
        : "";
      return `
        <div class="toc-group">
          <a class="toc-link" href="#${escapeHtml(entry.id)}" data-zh="${escapeHtml(entry.zh)}" data-en="${escapeHtml(entry.en)}" data-ru="${escapeHtml(entry.ru)}" title="${escapeHtml(entry.zh)}">${escapeHtml(entry.zh)}</a>
          ${subHtml}
        </div>
      `;
    })
    .join("\n");

  const printTocListHtml = allTocEntries
    .map((entry) => {
      const subItems = entry.children.length
        ? `<ul class="print-toc-sublist">${entry.children
            .map(
              (sub) => `
                <li>
                  <a href="#${escapeHtml(sub.id)}">
                    <span class="print-toc-text">${escapeHtml(sub.zh)}</span>
                    <span class="print-toc-dots" aria-hidden="true"></span>
                  </a>
                </li>`
            )
            .join("")}</ul>`
        : "";
      return `
        <li class="print-toc-item">
          <a href="#${escapeHtml(entry.id)}">
            <span class="print-toc-num">${escapeHtml(entry.num)}</span>
            <span class="print-toc-title">${escapeHtml(entry.title)}</span>
            <span class="print-toc-dots" aria-hidden="true"></span>
          </a>
          ${subItems}
        </li>
      `;
    })
    .join("\n");

  const bodyChaptersHtml = [
    ...chaptersBeforeTutorials.map((c) => renderChapter(c, resolveImgSrc)),
    renderTutorialsChapter(tutorialsChapter, resolveImgSrc),
    renderChapter(conclusionChapter, resolveImgSrc)
  ].join("\n");

  // 下载走同源静态文件（与 index.html 同目录），不经后端 /webgrp/user-manual/download
  const htmlDownloadHref = standalone ? "#download-self-html" : `${manualDownloadBase}.html`;
  const pdfDownloadHref = standalone ? "#print-to-pdf" : `${manualDownloadBase}.pdf`;

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="minimalist-light" data-paper="a4" data-standalone="${standalone ? "true" : "false"}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>电力能源系统图上建模平台 — 软件使用说明书（A4手把手详尽版）</title>
  <style>
    :root,
    [data-theme="minimalist-light"] {
      color-scheme: light;
      --bg-canvas: #E2E8F0;
      --bg-surface: #FFFFFF;
      --bg-subtle: #F1F5F9;
      --bg-selected: rgba(37, 99, 235, 0.09);
      --table-stripe: #F8FAFC;
      --table-hover: #EFF6FF;
      --text-primary: #0F172A;
      --text-secondary: #334155;
      --text-tertiary: #64748B;
      --accent: #1D4ED8;
      --accent-hover: #1E40AF;
      --ok: #0D9488;
      --ok-soft: rgba(13, 148, 136, 0.10);
      --warn: #B45309;
      --warn-soft: rgba(245, 158, 11, 0.12);
      --border-color: #CBD5E1;
      --border: 1px solid #CBD5E1;
      --radius-btn: 6px;
      --shadow-sheet: 0 6px 24px rgba(15, 23, 42, 0.10), 0 1px 3px rgba(15, 23, 42, 0.06);
      --a4-width: 210mm;
      --a4-min-height: 297mm;
      --a4-pad-y: 15mm;
      --a4-pad-x: 14mm;
    }

    [data-theme="precision-dark"] {
      color-scheme: dark;
      accent-color: var(--accent);
      --bg-canvas: #0B0F19;
      --bg-surface: #111827;
      --bg-subtle: #1E293B;
      --bg-selected: rgba(56, 189, 248, 0.15);
      --table-stripe: #162032;
      --table-hover: #1E293B;
      --text-primary: #F8FAFC;
      --text-secondary: #CBD5E1;
      --text-tertiary: #94A3B8;
      --accent: #38BDF8;
      --accent-hover: #0EA5E9;
      --ok: #34D399;
      --ok-soft: rgba(52, 211, 153, 0.14);
      --warn: #FBBF24;
      --warn-soft: rgba(251, 191, 36, 0.14);
      --border-color: rgba(255, 255, 255, 0.12);
      --border: 1px solid rgba(255, 255, 255, 0.12);
      --radius-btn: 6px;
      --shadow-sheet: 0 8px 30px rgba(0, 0, 0, 0.45);
    }

    * {
      box-sizing: border-box;
    }

    html {
      scroll-behavior: smooth;
      scrollbar-width: thin;
      scrollbar-color: var(--text-tertiary) transparent;
    }

    body {
      margin: 0;
      font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Inter", "Segoe UI", Arial, sans-serif;
      font-size: 10.2pt;
      line-height: 1.66;
      background: var(--bg-canvas);
      color: var(--text-primary);
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    code {
      font-family: "JetBrains Mono", "Fira Code", Consolas, ui-monospace, monospace;
      font-size: 8.8pt;
      padding: 1px 5px;
      border-radius: 4px;
      background: var(--bg-subtle);
      border: var(--border);
    }

    .manual-topbar {
      position: sticky;
      top: 0;
      z-index: 60;
      height: 50px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 0 18px;
      background: var(--bg-surface);
      border-bottom: var(--border);
    }

    .brand-group {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .brand-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border-radius: 6px;
      background: var(--accent);
      color: #ffffff;
      font-weight: 800;
      font-size: 12px;
      flex-shrink: 0;
    }

    .brand-title {
      font-size: 14.5px;
      font-weight: 700;
      margin: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .paper-spec-pill {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 700;
      background: var(--bg-selected);
      color: var(--accent);
      border: 1px solid currentColor;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .search-box {
      margin-left: auto;
      position: relative;
      width: 210px;
      max-width: 24vw;
    }

    .search-box input {
      width: 100%;
      height: 32px;
      padding: 0 10px;
      border-radius: var(--radius-btn);
      border: var(--border);
      background: var(--bg-subtle);
      color: var(--text-primary);
      font-size: 12.5px;
      outline: none;
    }

    .search-box input:focus {
      border-color: var(--accent);
    }

    .topbar-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .lang-select,
    .action-btn {
      height: 32px;
      padding: 0 10px;
      border-radius: var(--radius-btn);
      border: var(--border);
      background: var(--bg-surface);
      color: var(--text-primary);
      font-size: 12.5px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      text-decoration: none;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
    }

    .lang-select option {
      background: var(--bg-surface);
      color: var(--text-primary);
    }

    .action-btn:hover {
      border-color: var(--accent);
      color: var(--accent);
    }

    .action-btn.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #ffffff;
    }

    .action-btn.primary:hover {
      background: var(--accent-hover);
      border-color: var(--accent-hover);
      color: #ffffff;
    }

    .manual-layout {
      display: grid;
      grid-template-columns: 280px minmax(0, 1fr);
      align-items: start;
    }

    .manual-sidebar {
      position: sticky;
      top: 50px;
      height: calc(100vh - 50px);
      overflow-y: auto;
      padding: 14px 12px 28px;
      border-right: var(--border);
      background: var(--bg-surface);
    }

    .sidebar-heading {
      font-size: 11.5px;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: var(--text-tertiary);
      padding: 0 10px 8px;
    }

    .toc-nav {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .toc-indicator {
      position: absolute;
      left: 0;
      width: 3px;
      height: 26px;
      border-radius: 999px;
      background: var(--accent);
      transition: transform 180ms cubic-bezier(0.2, 0, 0, 1), height 180ms cubic-bezier(0.2, 0, 0, 1);
      pointer-events: none;
    }

    .toc-link,
    .toc-sublink {
      display: block;
      padding: 5px 10px 5px 13px;
      border-radius: 5px;
      color: var(--text-secondary);
      text-decoration: none;
      font-size: 12.2px;
      line-height: 1.38;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: background-color 140ms ease, color 140ms ease;
    }

    .toc-sublist {
      padding-left: 12px;
      display: flex;
      flex-direction: column;
      gap: 1px;
      margin: 2px 0 4px;
    }

    .toc-sublink {
      font-size: 11.5px;
      color: var(--text-tertiary);
    }

    .toc-link:hover,
    .toc-sublink:hover {
      background: var(--bg-subtle);
      color: var(--text-primary);
    }

    .toc-link.active,
    .toc-sublink.active {
      background: var(--bg-selected);
      color: var(--accent);
      font-weight: 600;
    }

    .manual-main {
      padding: 24px 20px 64px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 20px;
      min-width: 0;
    }

    .a4-sheet {
      position: relative;
      width: var(--a4-width);
      max-width: 100%;
      min-height: var(--a4-min-height);
      padding: var(--a4-pad-y) var(--a4-pad-x);
      background: var(--bg-surface);
      border: var(--border);
      box-shadow: var(--shadow-sheet);
      scroll-margin-top: 64px;
    }

    .a4-sheet-tag {
      position: absolute;
      top: 6mm;
      right: 14mm;
      font-size: 8.5pt;
      color: var(--text-tertiary);
      letter-spacing: 0.03em;
      user-select: none;
    }

    /* 第 1 页：A4 标准独立封面页 */
    .a4-cover-sheet {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      min-height: var(--a4-min-height);
      padding: 24mm 18mm 20mm;
    }

    .cover-top-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 10px;
      border-bottom: 2px solid var(--accent);
      font-size: 9.5pt;
      color: var(--text-secondary);
      font-weight: 600;
    }

    .cover-center {
      margin: auto 0;
      padding: 16mm 0;
    }

    .cover-eyebrow {
      display: inline-block;
      font-size: 10pt;
      font-weight: 700;
      color: var(--accent);
      background: var(--bg-selected);
      padding: 4px 12px;
      border-radius: 4px;
      margin-bottom: 16px;
    }

    .cover-title {
      margin: 0 0 12px;
      font-size: 25pt;
      line-height: 1.28;
      font-weight: 800;
      letter-spacing: -0.01em;
      color: var(--text-primary);
    }

    .cover-subtitle {
      margin: 0 0 20px;
      font-size: 13.5pt;
      font-weight: 600;
      color: var(--accent);
    }

    .cover-desc {
      margin: 0;
      font-size: 10.2pt;
      line-height: 1.78;
      color: var(--text-secondary);
      max-width: 168mm;
    }

    .cover-specs-table {
      width: 100%;
      border-collapse: collapse;
      border-top: 1.5px solid var(--border-color);
      border-bottom: 1.5px solid var(--border-color);
      font-size: 9.5pt;
    }

    .cover-specs-table th,
    .cover-specs-table td {
      padding: 7px 10px;
      border-bottom: var(--border);
      text-align: left;
      vertical-align: middle;
    }

    .cover-specs-table th {
      width: 28%;
      color: var(--text-tertiary);
      font-weight: 600;
      background: var(--bg-subtle);
    }

    .cover-specs-table tr:last-child th,
    .cover-specs-table tr:last-child td {
      border-bottom: 0;
    }

    /* 第 2 页起：A4 纸质装订详细目录页（含全部章与小节） */
    .a4-toc-sheet h2 {
      margin: 0 0 12px;
      padding-bottom: 8px;
      border-bottom: 2px solid var(--text-primary);
      font-size: 17pt;
    }

    .print-toc-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }

    .print-toc-item {
      margin-bottom: 6px;
    }

    .print-toc-item > a,
    .print-toc-sublist li > a {
      display: flex;
      align-items: baseline;
      gap: 8px;
      color: var(--text-primary);
      text-decoration: none;
      font-size: 9.8pt;
      line-height: 1.5;
    }

    .print-toc-item > a:hover,
    .print-toc-sublist li > a:hover {
      color: var(--accent);
    }

    .print-toc-num {
      font-weight: 700;
      color: var(--accent);
      min-width: 52px;
      flex-shrink: 0;
    }

    .print-toc-title {
      font-weight: 700;
    }

    .print-toc-dots {
      flex: 1;
      border-bottom: 1px dotted var(--border-color);
      margin: 0 4px;
      min-width: 16px;
    }

    .print-toc-sublist {
      list-style: none;
      margin: 2px 0 6px;
      padding-left: 60px;
    }

    .print-toc-sublist li {
      margin-bottom: 2px;
    }

    .print-toc-sublist li > a {
      font-size: 8.8pt;
      color: var(--text-secondary);
    }

    /* 章节正文排版 */
    .chapter-header {
      border-bottom: 1.5px solid var(--border-color);
      padding-bottom: 10px;
      margin-bottom: 14px;
    }

    .chapter-num {
      display: inline-block;
      font-size: 9.5pt;
      font-weight: 700;
      color: var(--accent);
      margin-bottom: 2px;
    }

    .chapter-header h2 {
      margin: 0 0 6px;
      font-size: 16.5pt;
      line-height: 1.32;
    }

    .chapter-lead {
      margin: 0;
      color: var(--text-secondary);
      font-size: 9.8pt;
      line-height: 1.6;
    }

    .manual-subsection {
      margin-top: 15px;
    }

    .manual-subsection h3 {
      margin: 0 0 7px;
      font-size: 12.2pt;
      line-height: 1.4;
      color: var(--text-primary);
    }

    .manual-subsection p {
      margin: 0 0 8px;
      text-align: justify;
    }

    .manual-list {
      margin: 6px 0 10px;
      padding-left: 18px;
    }

    .manual-list li {
      margin-bottom: 5px;
      text-align: justify;
    }

    /* 手把手分步操作框 */
    .handson-box {
      margin: 9px 0 12px;
      padding: 9px 12px;
      border-radius: 6px;
      border: var(--border);
      border-left: 3.5px solid var(--accent);
      background: var(--bg-subtle);
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .handson-title {
      font-size: 9.5pt;
      font-weight: 700;
      color: var(--accent);
      margin-bottom: 6px;
    }

    .handson-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .handson-list li {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      font-size: 9.6pt;
      line-height: 1.56;
    }

    .handson-idx {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 19px;
      height: 19px;
      margin-top: 2px;
      border-radius: 999px;
      background: var(--accent);
      color: #ffffff;
      font-size: 8pt;
      font-weight: 700;
      flex-shrink: 0;
    }

    .handson-body {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .handson-text {
      flex: 1;
      min-width: 0;
      text-align: justify;
    }

    .handson-step-with-img {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .handson-step-figure {
      width: 100%;
      max-width: 100%;
      box-sizing: border-box;
      margin: 2px 0 4px;
      padding: 6px;
      border-radius: 6px;
      background: var(--bg-surface);
      border: 1px solid var(--border-color, #e2e8f0);
      overflow: hidden;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .handson-step-figure img {
      display: block;
      max-width: 100%;
      width: auto;
      height: auto;
      max-height: 68mm;
      object-fit: contain;
      margin: 0 auto;
      background: #ffffff;
    }

    .handson-step-figure figcaption {
      margin-top: 4px;
      font-size: 8.4pt;
      color: var(--text-muted);
      line-height: 1.4;
      text-align: center;
    }

    /* 实战避坑提示框 */
    .manual-note {
      margin: 8px 0 12px;
      padding: 7px 11px;
      border-radius: 5px;
      background: var(--warn-soft);
      border-left: 3px solid var(--warn);
      font-size: 9.2pt;
      line-height: 1.55;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    /* 接口与配置代码块 */
    .manual-codeblock {
      margin: 8px 0 12px;
      padding: 9px 12px;
      border-radius: 6px;
      border: var(--border);
      background: var(--bg-subtle);
      overflow-x: auto;
      font-family: "JetBrains Mono", "Fira Code", Consolas, monospace;
      font-size: 8.4pt;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-all;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .manual-codeblock code {
      border: 0;
      padding: 0;
      background: transparent;
      font-size: inherit;
    }

    /* 截图框：严格防超宽，适配 A4 版心宽度与防跨页高度上限 */
    .manual-figure {
      width: 100%;
      max-width: 100%;
      box-sizing: border-box;
      margin: 10px 0 14px;
      border: var(--border);
      border-radius: 6px;
      overflow: hidden;
      background: var(--bg-subtle);
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .manual-img-frame {
      position: relative;
      width: 100%;
      max-width: 100%;
      box-sizing: border-box;
      overflow: hidden;
      cursor: zoom-in;
      display: flex;
      justify-content: center;
      align-items: center;
      background: #f8fafc;
      padding: 4px;
    }

    .manual-img-frame img {
      display: block;
      max-width: 100%;
      width: auto;
      height: auto;
      max-height: 86mm;
      object-fit: contain;
    }

    .step-figure .manual-img-frame img {
      max-height: 72mm;
    }

    .zoom-badge {
      position: absolute;
      right: 8px;
      top: 8px;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.72);
      color: #ffffff;
      font-size: 11px;
      font-weight: 600;
      opacity: 0;
      transition: opacity 150ms ease;
      pointer-events: none;
    }

    .manual-img-frame:hover .zoom-badge {
      opacity: 1;
    }

    .manual-figure figcaption {
      padding: 5px 10px;
      font-size: 8.8pt;
      line-height: 1.45;
      color: var(--text-secondary);
      background: var(--bg-surface);
      border-top: var(--border);
      text-align: center;
    }

    /* 参数与说明表格（单元格垂直居中 + A4 紧凑字号） */
    .manual-table-wrap {
      overflow-x: auto;
      margin: 9px 0 13px;
      border: var(--border);
      border-radius: 6px;
    }

    .manual-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9pt;
      line-height: 1.46;
      font-variant-numeric: tabular-nums;
    }

    .manual-table thead {
      display: table-header-group;
    }

    .manual-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .manual-table th,
    .manual-table td {
      padding: 6px 8px;
      border-bottom: var(--border);
      text-align: left;
      vertical-align: middle;
    }

    .manual-table th {
      background: var(--bg-subtle);
      font-weight: 700;
      font-size: 8.8pt;
    }

    .manual-table tbody tr:nth-child(even) {
      background: var(--table-stripe);
    }

    .manual-table tbody tr:last-child td {
      border-bottom: 0;
    }

    /* 实战示例教学分步卡片 */
    .tutorial-block {
      margin-top: 16px;
      padding-top: 12px;
      border-top: 1.5px solid var(--border-color);
      scroll-margin-top: 64px;
    }

    .tutorial-banner {
      padding: 10px 14px;
      border-radius: 6px;
      background: var(--bg-subtle);
      border-left: 4px solid var(--accent);
      margin-bottom: 12px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .tutorial-badge {
      display: inline-block;
      font-size: 9pt;
      font-weight: 700;
      color: var(--accent);
      margin-bottom: 2px;
    }

    .tutorial-banner h3 {
      margin: 0 0 4px;
      font-size: 12.8pt;
    }

    .tutorial-goal {
      margin: 0;
      font-size: 9.4pt;
      color: var(--text-secondary);
    }

    .tutorial-step-card {
      border: var(--border);
      border-radius: 6px;
      padding: 10px 12px;
      margin-bottom: 12px;
      background: var(--bg-surface);
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .tutorial-step-head {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
    }

    .step-pill {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--accent);
      color: #ffffff;
      font-size: 8.5pt;
      font-weight: 700;
      flex-shrink: 0;
    }

    .tutorial-step-head h4 {
      margin: 0;
      font-size: 10.6pt;
    }

    .step-action,
    .step-expect {
      margin: 0 0 5px;
      font-size: 9.5pt;
      text-align: justify;
    }

    .step-tip {
      margin: 0 0 8px;
      padding: 5px 9px;
      border-radius: 4px;
      background: var(--ok-soft);
      font-size: 9pt;
    }

    .lightbox-backdrop {
      position: fixed;
      inset: 0;
      z-index: 999;
      display: none;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 28px;
      background: rgba(15, 23, 42, 0.88);
    }

    .lightbox-backdrop.open {
      display: flex;
    }

    .lightbox-backdrop img {
      max-width: 94vw;
      max-height: 85vh;
      border-radius: 6px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
      background: #ffffff;
    }

    .lightbox-caption {
      margin-top: 10px;
      color: #f8fafc;
      font-size: 13.5px;
      text-align: center;
    }

    .lightbox-close {
      position: absolute;
      top: 18px;
      right: 24px;
      height: 34px;
      padding: 0 14px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.25);
      background: rgba(15, 23, 42, 0.7);
      color: #ffffff;
      font-size: 13px;
      cursor: pointer;
    }

    .search-hidden {
      display: none !important;
    }

    @media (max-width: 1120px) {
      .manual-layout {
        grid-template-columns: 1fr;
      }
      .manual-sidebar {
        position: static;
        height: auto;
        border-right: 0;
        border-bottom: var(--border);
      }
      .manual-main {
        padding: 14px 10px 48px;
      }
      .a4-sheet {
        padding: 10mm 8mm;
      }
    }

    /* =====================================================================
     * 标准 A4 纵向纸张打印规格（@page size: A4 portrait）
     * ===================================================================== */
    @page {
      size: A4 portrait;
      margin: 15mm 14mm 16mm 14mm;
    }

    @media print {
      :root,
      [data-theme="minimalist-light"],
      [data-theme="precision-dark"] {
        color-scheme: light !important;
        --bg-canvas: #FFFFFF !important;
        --bg-surface: #FFFFFF !important;
        --bg-subtle: #F8FAFC !important;
        --bg-selected: #EFF6FF !important;
        --table-stripe: #F8FAFC !important;
        --text-primary: #0F172A !important;
        --text-secondary: #334155 !important;
        --text-tertiary: #64748B !important;
        --accent: #1D4ED8 !important;
        --ok-soft: #F0FDFA !important;
        --warn: #B45309 !important;
        --warn-soft: #FFFBEB !important;
        --border-color: #CBD5E1 !important;
        --border: 1px solid #CBD5E1 !important;
      }

      html,
      body {
        width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #FFFFFF !important;
        color: #0F172A !important;
        font-size: 9.8pt !important;
        line-height: 1.58 !important;
      }

      .manual-topbar,
      .manual-sidebar,
      .a4-sheet-tag,
      .zoom-badge,
      .lightbox-backdrop {
        display: none !important;
      }

      .manual-layout,
      .manual-main {
        display: block !important;
        width: 100% !important;
        max-width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
      }

      .a4-sheet {
        width: 100% !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        border: 0 !important;
        box-shadow: none !important;
      }

      .a4-cover-sheet {
        min-height: 256mm !important;
        padding: 12mm 4mm 8mm !important;
        break-after: page !important;
        page-break-after: always !important;
      }

      .a4-toc-sheet {
        break-after: page !important;
        page-break-after: always !important;
      }

      .manual-chapter {
        break-before: page !important;
        page-break-before: always !important;
      }

      .tutorial-block + .tutorial-block {
        break-before: page !important;
        page-break-before: always !important;
        border-top: 0 !important;
        padding-top: 0 !important;
      }

      h2,
      h3,
      h4,
      .chapter-header,
      .tutorial-banner,
      .handson-title {
        break-after: avoid !important;
        page-break-after: avoid !important;
      }

      .manual-figure,
      .handson-step-figure,
      .handson-step-with-img,
      .tutorial-step-card,
      .manual-note,
      .manual-codeblock,
      .manual-table tr {
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }

      .manual-subsection,
      .handson-box,
      .handson-list li,
      .handson-body,
      .manual-figure,
      .handson-step-figure,
      .manual-img-frame {
        max-width: 100% !important;
        box-sizing: border-box !important;
        min-width: 0 !important;
        overflow: hidden !important;
      }

      .manual-img-frame img {
        max-height: 78mm !important;
        max-width: 100% !important;
        width: auto !important;
        height: auto !important;
        object-fit: contain !important;
        margin: 0 auto !important;
      }

      .handson-step-figure .manual-img-frame img {
        max-height: 62mm !important;
        max-width: 100% !important;
      }

      .step-figure .manual-img-frame img {
        max-height: 68mm !important;
        max-width: 100% !important;
      }
    }
  </style>
</head>
<body>
  <header class="manual-topbar">
    <div class="brand-group">
      <span class="brand-badge">GRP</span>
      <h1 class="brand-title" data-i18n="ui.docTitle">电力能源系统图上建模平台 · 软件使用说明书</h1>
      <span class="paper-spec-pill" data-i18n="ui.paperSpec">A4 详尽打印版 (210×297mm)</span>
    </div>
    <div class="search-box">
      <input id="manual-search" type="search" placeholder="搜索功能、按钮、弹窗或教程关键字..." data-i18n-placeholder="ui.searchPlaceholder" aria-label="搜索说明书" />
    </div>
    <div class="topbar-actions">
      <select id="lang-switcher" class="lang-select" aria-label="语言切换">
        <option value="zh-CN">简体中文</option>
        <option value="en-US">English</option>
        <option value="ru-RU">Русский</option>
      </select>
      <button type="button" id="theme-switcher" class="action-btn" data-i18n="ui.toggleTheme">深色阅读</button>
      <button type="button" id="btn-print-a4" class="action-btn" data-i18n="ui.printA4">打印 A4</button>
      <a id="btn-download-html" class="action-btn" href="${escapeHtml(htmlDownloadHref)}" download="电力能源系统图上建模平台-软件说明书.html" data-i18n="ui.downloadHtml">下载 HTML</a>
      <a id="btn-download-pdf" class="action-btn primary" href="${escapeHtml(pdfDownloadHref)}" download="电力能源系统图上建模平台-软件说明书.pdf" data-i18n="ui.downloadPdf">下载 PDF</a>
    </div>
  </header>

  <div class="manual-layout">
    <aside class="manual-sidebar" aria-label="章节目录">
      <div class="sidebar-heading" data-i18n="ui.tocHeading">目录导航（${totalChaptersCount} 章 + ${totalTutorialsCount} 套教学）</div>
      <nav class="toc-nav" id="toc-nav">
        <span class="toc-indicator" id="toc-indicator"></span>
        ${tocHtml}
      </nav>
    </aside>

    <main class="manual-main" id="manual-main">
      <!-- 第 1 页：A4 标准封面页 -->
      <section class="a4-sheet a4-cover-sheet" id="manual-cover">
        <span class="a4-sheet-tag" aria-hidden="true">A4 · 封面</span>
        <div class="cover-top-meta">
          <span>GRP · 电力与综合能源图形化建模技术手册</span>
          <span>版式规格：ISO A4 (210 × 297 mm) · 手把手详尽版</span>
        </div>
        <div class="cover-center">
          <span class="cover-eyebrow" data-i18n="ui.heroBadge">零基础手把手实操手册 · A4 标准图文印刷版</span>
          <h1 class="cover-title" data-i18n="ui.heroTitle">电力能源系统图上建模平台<br/>软件使用说明书</h1>
          <p class="cover-subtitle">全平台 ${totalChaptersCount} 章逐按钮拆解 · ${totalScreenshots} 幅真实界面截图 · ${totalTutorialsCount} 套共 ${totalTutStepsCount} 步实战教学</p>
          <p class="cover-desc" data-i18n="ui.heroDesc">面向电网规划设计、调度自动化与电-直-氢-热综合能源仿真的浏览器端图形化拓扑建模平台手把手指南。对顶栏全部按钮、全部右键菜单、弹窗每个字段、多空间隔离、分类图标库、自定义元件多状态绘制、正交布线、背景页叠加、静态跳转按钮、电压基值批量设置、交流容器、跨站全局线路、量测查重、E 格式/CIM 导出发送、REST/WS/全量 MCP 服务及内置 DeepSeek + Agent Harness AI 建模助手均给出分步操作细则。</p>
        </div>
        <table class="cover-specs-table" aria-label="手册基本信息">
          <tbody>
            <tr>
              <th>适用系统</th>
              <td>电力能源系统图上建模平台（Web 建模工作台 &amp; <code>/webgrp/v1</code> / <code>/mcp</code> 全量 MCP 开放服务）</td>
            </tr>
            <tr>
              <th>手册规模</th>
              <td>共 ${totalChaptersCount} 章详细功能教程 + ${totalTutorialsCount} 套实战案例（合计 ${totalTutStepsCount} 步手把手教学，配 ${totalScreenshots} 幅实操截图）</td>
            </tr>
            <tr>
              <th>排版与打印规格</th>
              <td>标准 ISO A4 竖向版心（支持浏览器一键 <code>Ctrl + P</code> 打印及离线单文件 HTML / 矢量 PDF 下载）</td>
            </tr>
            <tr>
              <th>编制更新日期</th>
              <td>${escapeHtml(generatedDate)}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- 第 2 页起：A4 纸质装订详细目录页 -->
      <section class="a4-sheet a4-toc-sheet" id="manual-print-toc" aria-label="纸质目录">
        <span class="a4-sheet-tag" aria-hidden="true">A4 · 目录</span>
        <h2>目 录</h2>
        <ol class="print-toc-list">
          ${printTocListHtml}
        </ol>
      </section>

      <!-- 正文各章（A4 分页书页） -->
      ${bodyChaptersHtml}
    </main>
  </div>

  <div class="lightbox-backdrop" id="lightbox" role="dialog" aria-modal="true" aria-label="截图放大预览">
    <button type="button" class="lightbox-close" id="lightbox-close" data-i18n="ui.closeZoom">关闭 (Esc)</button>
    <img id="lightbox-img" src="" alt="" />
    <div class="lightbox-caption" id="lightbox-caption"></div>
  </div>

  <script>
    (function () {
      var I18N_DICT = {
        "zh-CN": {
          "ui.docTitle": "电力能源系统图上建模平台 · 软件使用说明书",
          "ui.paperSpec": "A4 详尽打印版 (210×297mm)",
          "ui.searchPlaceholder": "搜索功能、按钮、弹窗或教程关键字...",
          "ui.toggleTheme": "深色阅读",
          "ui.toggleThemeLight": "浅色阅读",
          "ui.printA4": "打印 A4",
          "ui.downloadHtml": "下载 HTML",
          "ui.downloadPdf": "下载 PDF",
          "ui.tocHeading": "目录导航（${totalChaptersCount} 章 + ${totalTutorialsCount} 套教学）",
          "ui.heroBadge": "零基础手把手实操手册 · A4 标准图文印刷版",
          "ui.heroTitle": "电力能源系统图上建模平台 软件使用说明书",
          "ui.heroDesc": "面向电网规划设计、调度自动化与电-直-氢-热综合能源仿真的浏览器端图形化拓扑建模平台手把手指南。对顶栏全部按钮、右键菜单、弹窗每个字段、多空间隔离、分类图标库、自定义元件多状态绘制、正交布线、静态跳转按钮、电压基值批量设置、交流容器、跨站全局线路、量测查重、E格式/CIM导出发送及开放接口均给出分步操作细则。",
          "ui.clickZoom": "点击放大",
          "ui.closeZoom": "关闭 (Esc)"
        },
        "en-US": {
          "ui.docTitle": "Power & Multi-Energy Graph Modeling Platform · User Manual",
          "ui.paperSpec": "A4 Detailed Edition",
          "ui.searchPlaceholder": "Search features, dialogs or tutorials...",
          "ui.toggleTheme": "Dark Mode",
          "ui.toggleThemeLight": "Light Mode",
          "ui.printA4": "Print A4",
          "ui.downloadHtml": "Download HTML",
          "ui.downloadPdf": "Download PDF",
          "ui.tocHeading": "Contents (${totalChaptersCount} Chapters + ${totalTutorialsCount} Tutorials)",
          "ui.heroBadge": "Step-by-Step Engineering Manual · ISO A4 Print Edition",
          "ui.heroTitle": "Power & Multi-Energy Graph Modeling Platform Manual",
          "ui.heroDesc": "Comprehensive A4 print-ready step-by-step manual covering every toolbar action, context menu, dialog field, custom multi-state symbol drawing, orthogonal routing, topology diagnostics, E-file/CIM export, and REST/WS/MCP APIs.",
          "ui.clickZoom": "Click to Zoom",
          "ui.closeZoom": "Close (Esc)"
        },
        "ru-RU": {
          "ui.docTitle": "Платформа графического моделирования энергосистем · Руководство",
          "ui.paperSpec": "Подробный формат A4",
          "ui.searchPlaceholder": "Поиск функций, окон или уроков...",
          "ui.toggleTheme": "Тёмная тема",
          "ui.toggleThemeLight": "Светлая тема",
          "ui.printA4": "Печать A4",
          "ui.downloadHtml": "Скачать HTML",
          "ui.downloadPdf": "Скачать PDF",
          "ui.tocHeading": "Содержание (${totalChaptersCount} глав + ${totalTutorialsCount} практикумов)",
          "ui.heroBadge": "Подробное пошаговое руководство · Формат печати A4",
          "ui.heroTitle": "Руководство пользователя платформы моделирования энергосистем",
          "ui.heroDesc": "Полное готовое к печати на A4 пошаговое руководство по всем кнопкам, контекстным меню, диалоговым окнам, редактору символов, топологии, экспорту E/CIM и открытым API.",
          "ui.clickZoom": "Увеличить",
          "ui.closeZoom": "Закрыть (Esc)"
        }
      };

      var root = document.documentElement;
      var isStandalone = root.getAttribute("data-standalone") === "true" || window.location.protocol === "file:";
      var langSelect = document.getElementById("lang-switcher");
      var themeBtn = document.getElementById("theme-switcher");
      var printBtn = document.getElementById("btn-print-a4");
      var currentLang = "zh-CN";

      function t(key) {
        return (I18N_DICT[currentLang] && I18N_DICT[currentLang][key]) || I18N_DICT["zh-CN"][key] || key;
      }

      function applyLanguage(lang) {
        currentLang = I18N_DICT[lang] ? lang : "zh-CN";
        root.lang = currentLang;
        if (langSelect) langSelect.value = currentLang;
        document.querySelectorAll("[data-i18n]").forEach(function (el) {
          var key = el.getAttribute("data-i18n");
          if (key === "ui.toggleTheme") {
            var isDark = root.getAttribute("data-theme") === "precision-dark";
            el.textContent = t(isDark ? "ui.toggleThemeLight" : "ui.toggleTheme");
          } else {
            el.textContent = t(key);
          }
        });
        document.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
          el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
        });
        var attrName = currentLang === "en-US" ? "data-en" : currentLang === "ru-RU" ? "data-ru" : "data-zh";
        document.querySelectorAll("[data-zh]").forEach(function (el) {
          var text = el.getAttribute(attrName) || el.getAttribute("data-zh");
          if (text) el.textContent = text;
        });
        try { localStorage.setItem("gmp_manual_lang", currentLang); } catch (e) {}
      }

      function applyTheme(theme) {
        var next = theme === "precision-dark" ? "precision-dark" : "minimalist-light";
        root.setAttribute("data-theme", next);
        if (themeBtn) {
          themeBtn.textContent = t(next === "precision-dark" ? "ui.toggleThemeLight" : "ui.toggleTheme");
        }
        try { localStorage.setItem("gmp_manual_theme", next); } catch (e) {}
      }

      try {
        var savedTheme = localStorage.getItem("gmp_manual_theme");
        if (savedTheme) applyTheme(savedTheme);
        var savedLang = localStorage.getItem("gmp_manual_lang");
        if (savedLang) applyLanguage(savedLang);
      } catch (e) {}

      if (langSelect) {
        langSelect.addEventListener("change", function (e) {
          applyLanguage(e.target.value);
        });
      }
      if (themeBtn) {
        themeBtn.addEventListener("click", function () {
          var cur = root.getAttribute("data-theme");
          applyTheme(cur === "precision-dark" ? "minimalist-light" : "precision-dark");
        });
      }
      if (printBtn) {
        printBtn.addEventListener("click", function () {
          window.print();
        });
      }

      if (isStandalone) {
        var btnHtml = document.getElementById("btn-download-html");
        var btnPdf = document.getElementById("btn-download-pdf");
        if (btnHtml) {
          btnHtml.addEventListener("click", function (e) {
            e.preventDefault();
            var blob = new Blob(["<!DOCTYPE html>\\n" + document.documentElement.outerHTML], { type: "text/html;charset=utf-8" });
            var url = URL.createObjectURL(blob);
            var a = document.createElement("a");
            a.href = url;
            a.download = "电力能源系统图上建模平台-软件说明书.html";
            a.click();
            setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
          });
        }
        if (btnPdf) {
          btnPdf.removeAttribute("download");
          btnPdf.addEventListener("click", function (e) {
            e.preventDefault();
            window.print();
          });
        }
      }

      var searchInput = document.getElementById("manual-search");
      var coverSheet = document.getElementById("manual-cover");
      var printTocSheet = document.getElementById("manual-print-toc");
      if (searchInput) {
        searchInput.addEventListener("input", function () {
          var q = searchInput.value.trim().toLowerCase();
          if (coverSheet) coverSheet.classList.toggle("search-hidden", Boolean(q));
          if (printTocSheet) printTocSheet.classList.toggle("search-hidden", Boolean(q));
          document.querySelectorAll(".manual-chapter").forEach(function (chap) {
            if (!q) {
              chap.classList.remove("search-hidden");
              return;
            }
            var match = chap.textContent.toLowerCase().indexOf(q) !== -1;
            chap.classList.toggle("search-hidden", !match);
          });
        });
      }

      var indicator = document.getElementById("toc-indicator");
      var tocLinks = Array.prototype.slice.call(document.querySelectorAll(".toc-link, .toc-sublink"));
      function setActiveTocLink(link) {
        if (!link) return;
        tocLinks.forEach(function (item) { item.classList.toggle("active", item === link); });
        if (indicator) {
          var navRect = document.getElementById("toc-nav").getBoundingClientRect();
          var linkRect = link.getBoundingClientRect();
          indicator.style.transform = "translateY(" + (linkRect.top - navRect.top) + "px)";
          indicator.style.height = linkRect.height + "px";
        }
      }
      if (tocLinks.length > 0) {
        setActiveTocLink(tocLinks[0]);
      }
      if ("IntersectionObserver" in window) {
        var linkById = {};
        tocLinks.forEach(function (l) {
          var hash = l.getAttribute("href") || "";
          if (hash.charAt(0) === "#") linkById[hash.slice(1)] = l;
        });
        var observer = new IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting && linkById[entry.target.id]) {
              setActiveTocLink(linkById[entry.target.id]);
            }
          });
        }, { rootMargin: "-70px 0px -70% 0px", threshold: 0 });
        Object.keys(linkById).forEach(function (id) {
          var el = document.getElementById(id);
          if (el) observer.observe(el);
        });
      }

      var lightbox = document.getElementById("lightbox");
      var lightboxImg = document.getElementById("lightbox-img");
      var lightboxCaption = document.getElementById("lightbox-caption");
      var lightboxClose = document.getElementById("lightbox-close");
      function closeLightbox() {
        lightbox.classList.remove("open");
      }
      document.querySelectorAll("[data-lightbox-src]").forEach(function (frame) {
        frame.addEventListener("click", function () {
          lightboxImg.src = frame.getAttribute("data-lightbox-src");
          lightboxCaption.textContent = frame.getAttribute("data-lightbox-caption") || "";
          lightbox.classList.add("open");
        });
      });
      if (lightboxClose) lightboxClose.addEventListener("click", closeLightbox);
      if (lightbox) {
        lightbox.addEventListener("click", function (e) {
          if (e.target === lightbox) closeLightbox();
        });
      }
      window.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && lightbox && lightbox.classList.contains("open")) {
          closeLightbox();
        }
      });
    })();
  </script>
</body>
</html>`;
}
