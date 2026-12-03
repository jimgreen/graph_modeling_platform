/**
 * 编译生成软件说明书三套完整 A4 版产物：
 * 1. public/user-manual/index.html（在线高速浏览与 A4 直接打印版）
 * 2. public/user-manual/电力能源系统图上建模平台-软件说明书.html（全截图 235DPI 高清压缩内嵌离线单文件 A4 版）
 * 3. public/user-manual/电力能源系统图上建模平台-软件说明书.pdf（标准 ISO A4 纵向分页矢量排版 PDF）
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { apiPrefix, repositoryRoot } from "../server/config.mjs";
import { CHAPTERS_PART_1 } from "./manual/chaptersPart1.mjs";
import { CHAPTERS_PART_2 } from "./manual/chaptersPart2.mjs";
import { CHAPTERS_PART_3, CHAPTER_CONCLUSION } from "./manual/chaptersPart3.mjs";
import { TUTORIALS_CHAPTER } from "./manual/tutorialsData.mjs";
import { renderManualHtmlDocument } from "./manual/renderManualHtml.mjs";

const MANUAL_DIR = resolve(repositoryRoot, "public", "user-manual");
const ONLINE_HTML_PATH = join(MANUAL_DIR, "index.html");
const STANDALONE_HTML_PATH = join(MANUAL_DIR, "电力能源系统图上建模平台-软件说明书.html");
const PDF_OUTPUT_PATH = join(MANUAL_DIR, "电力能源系统图上建模平台-软件说明书.pdf");

function resolveBrowserExecutable() {
  const candidates = [
    process.env.E2E_BROWSER_EXECUTABLE || "",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** 收集全文引用的全部不重复截图相对路径 */
function collectReferencedImages(chapters, tutorialsChapter, conclusionChapter) {
  const set = new Set();
  for (const chap of [...chapters, conclusionChapter]) {
    for (const block of chap.blocks || []) {
      if (block.type === "figure" && block.src) {
        set.add(block.src.replace(/^\.?\//, ""));
      }
    }
  }
  for (const tut of tutorialsChapter.tutorials || []) {
    for (const step of tut.steps || []) {
      if (step.img) {
        set.add(step.img.replace(/^\.?\//, ""));
      }
    }
  }
  return Array.from(set);
}

/**
 * 在浏览器 Canvas 中将超大图按 A4 印刷高清规格（最大宽 1680px ≈ 235 DPI）编码为高质量 JPEG Data URI，
 * 既保证 A4 纸打印文字线条锐利清晰，又将离线单文件 HTML 与 PDF 体积从 ~100MB 精简至轻量级（~7-9MB）。
 */
async function buildCompressedImageMap(page, relPaths) {
  const map = new Map();
  for (const relPath of relPaths) {
    const fullPath = resolve(MANUAL_DIR, relPath);
    if (!existsSync(fullPath)) {
      throw new Error(`缺少说明书截图文件：${fullPath}（请先运行 node scripts/capture-manual-screenshots.mjs）`);
    }
    const rawPngBase64 = readFileSync(fullPath).toString("base64");
    const jpegDataUri = await page.evaluate(async (pngSrc) => {
      const img = new Image();
      img.src = pngSrc;
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
      });
      const maxWidth = 1680;
      const ratio = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
      const w = Math.round(img.naturalWidth * ratio);
      const h = Math.round(img.naturalHeight * ratio);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL("image/jpeg", 0.9);
    }, `data:image/png;base64,${rawPngBase64}`);
    map.set(relPath, jpegDataUri);
  }
  return map;
}

async function main() {
  mkdirSync(MANUAL_DIR, { recursive: true });
  const chaptersBeforeTutorials = [...CHAPTERS_PART_1, ...CHAPTERS_PART_2, ...CHAPTERS_PART_3];
  const downloadPrefix = `${apiPrefix}/user-manual/download`;
  const today = new Date().toISOString().slice(0, 10);
  const allRelPaths = collectReferencedImages(chaptersBeforeTutorials, TUTORIALS_CHAPTER, CHAPTER_CONCLUSION);

  // 1. 生成在线高速 A4 版 index.html（直连高清原图 PNG）
  const onlineHtml = renderManualHtmlDocument({
    chaptersBeforeTutorials,
    tutorialsChapter: TUTORIALS_CHAPTER,
    conclusionChapter: CHAPTER_CONCLUSION,
    resolveImgSrc: (relPath) => `./${relPath.replace(/^\.?\//, "")}`,
    standalone: false,
    apiDownloadPrefix: downloadPrefix,
    generatedDate: today,
    totalScreenshots: allRelPaths.length
  });
  writeFileSync(ONLINE_HTML_PATH, onlineHtml, "utf8");
  console.log(`[manual] 已生成在线 A4 版网页: ${ONLINE_HTML_PATH} (${(statSync(ONLINE_HTML_PATH).size / 1024).toFixed(1)} KB)`);

  const executablePath = resolveBrowserExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {})
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const compressedMap = await buildCompressedImageMap(page, allRelPaths);

    // 2. 生成全图片内嵌单文件离线 A4 版 HTML
    const standaloneHtml = renderManualHtmlDocument({
      chaptersBeforeTutorials,
      tutorialsChapter: TUTORIALS_CHAPTER,
      conclusionChapter: CHAPTER_CONCLUSION,
      resolveImgSrc: (relPath) => {
        const clean = relPath.replace(/^\.?\//, "");
        return compressedMap.get(clean) || `./${clean}`;
      },
      standalone: true,
      apiDownloadPrefix: downloadPrefix,
      generatedDate: today,
      totalScreenshots: allRelPaths.length
    });
    writeFileSync(STANDALONE_HTML_PATH, standaloneHtml, "utf8");
    console.log(
      `[manual] 已生成单文件离线 A4 版 HTML: ${STANDALONE_HTML_PATH} (${(statSync(STANDALONE_HTML_PATH).size / 1024 / 1024).toFixed(2)} MB)`
    );

    // 3. 导出带页眉页脚与页码的标准 ISO A4 纵向排版 PDF
    const fileUrl = new URL(`file:///${STANDALONE_HTML_PATH.replace(/\\/g, "/")}`).href;
    await page.goto(fileUrl, { waitUntil: "load", timeout: 60000 });
    await page.evaluate(async () => {
      document.querySelectorAll("img[loading='lazy']").forEach((img) => {
        img.removeAttribute("loading");
      });
      await Promise.all(
        Array.from(document.images).map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((res) => {
                img.onload = res;
                img.onerror = res;
              })
        )
      );
    });
    await page.emulateMedia({ media: "print" });
    await page.pdf({
      path: PDF_OUTPUT_PATH,
      format: "A4",
      preferCSSPageSize: false,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: `
        <div style="width:100%;font-size:8.5px;color:#64748b;padding:0 14mm;display:flex;justify-content:space-between;border-bottom:0.5px solid #e2e8f0;padding-bottom:3px;font-family:'Microsoft YaHei',sans-serif;">
          <span>电力能源系统图上建模平台 · 软件使用说明书（A4 标准打印版）</span>
          <span>ISO A4 · 图文实操与示例教学</span>
        </div>
      `,
      footerTemplate: `
        <div style="width:100%;font-size:8.5px;color:#64748b;padding:0 14mm;display:flex;justify-content:space-between;border-top:0.5px solid #e2e8f0;padding-top:3px;font-family:'Microsoft YaHei',sans-serif;">
          <span>全功能详解 + 5 套分步实战教学</span>
          <span>第 <span class="pageNumber"></span> / <span class="totalPages"></span> 页</span>
        </div>
      `,
      margin: {
        top: "15mm",
        bottom: "16mm",
        left: "14mm",
        right: "14mm"
      }
    });
    console.log(
      `[manual] 已生成标准 A4 打印版 PDF: ${PDF_OUTPUT_PATH} (${(statSync(PDF_OUTPUT_PATH).size / 1024 / 1024).toFixed(2)} MB)`
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[generate-user-manual] 构建失败:", err);
  process.exit(1);
});
