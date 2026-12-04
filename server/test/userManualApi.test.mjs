import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { apiPath, repositoryRoot } from "../config.mjs";
import { CHAPTERS_PART_1 } from "../../scripts/manual/chaptersPart1.mjs";
import { CHAPTERS_PART_2 } from "../../scripts/manual/chaptersPart2.mjs";
import { CHAPTERS_PART_3 } from "../../scripts/manual/chaptersPart3.mjs";
import { TUTORIALS_CHAPTER } from "../../scripts/manual/tutorialsData.mjs";

let server;
let baseUrl = "";
let tempDataDir = "";

beforeAll(async () => {
  tempDataDir = await mkdtemp(join(tmpdir(), "gmp-user-manual-test-"));
  process.env.GRAPH_MODEL_DATA_DIR = tempDataDir;
  const { createImageServer } = await import("../server.mjs?user-manual-test");
  server = await createImageServer({ port: 0, host: "127.0.0.1" });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (tempDataDir) {
    await rm(tempDataDir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("软件说明书静态访问与 HTML/PDF 附件下载接口", () => {
  test("GET /user-manual 与 /user-manual/index.html 返回完整在线图文说明书", async () => {
    for (const reqPath of ["/user-manual", "/user-manual/", "/user-manual/index.html"]) {
      const res = await fetch(`${baseUrl}${reqPath}`);
      expect(res.status, reqPath).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      const html = await res.text();
      expect(html).toContain('data-paper="a4"');
      expect(html).toContain("size: A4 portrait");
      expect(html).toContain("a4-cover-sheet");
      expect(html).toContain("a4-toc-sheet");
      expect(html).toContain("btn-print-a4");
      expect(html).toContain("handson-box");
      expect(html).toContain("项目背景、设计目的与核心产品特征");
      expect(html).toContain("七大手把手实战示例教学");
      expect(html).toContain("十步标准工程建模清单与 12 大常见疑难排错");
      expect(html).toContain("gmp_canvas_connect_devices");
      expect(html).toContain("gmp://spaces");
      expect(html).toContain("stdio.mjs");
      expect(html).toContain("DeepSeek + Agent Harness");
      expect(html).toContain("41-ai-assistant-dialog.png");
      expect(html).toContain("download?format=html");
      expect(html).toContain("download?format=pdf");
    }
  });

  test("GET /webgrp/user-manual/download?format=html 返回内嵌 Base64 截图的单文件离线 HTML 附件", async () => {
    const res = await fetch(`${baseUrl}${apiPath("/user-manual/download")}?format=html&space=non-existent-space`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const html = await res.text();
    expect(html).toContain('data-standalone="true"');
    expect(html).toContain('data-paper="a4"');
    expect(html).toMatch(/data:image\/(png|jpeg);base64,/u);
  });

  test("GET /webgrp/user-manual/download?format=pdf 返回有效 PDF 二进制附件", async () => {
    const res = await fetch(`${baseUrl}${apiPath("/user-manual/download")}?format=pdf`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const bytes = new Uint8Array(await res.arrayBuffer());
    const header = new TextDecoder("ascii").decode(bytes.slice(0, 5));
    expect(header).toBe("%PDF-");
    expect(bytes.byteLength).toBeGreaterThan(50_000);
  });

  test("不支持的下载格式返回 400 INVALID_MANUAL_FORMAT", async () => {
    const res = await fetch(`${baseUrl}${apiPath("/user-manual/download")}?format=docx`);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error?.code).toBe("INVALID_MANUAL_FORMAT");
  });

  test("全书每一项操作小节均有对应实拍截图，所有引用图片真实存在，且含防超宽 CSS 守卫", async () => {
    const manualDir = resolve(repositoryRoot, "public", "user-manual");
    const chapters = [...CHAPTERS_PART_1, ...CHAPTERS_PART_2, ...CHAPTERS_PART_3];
    const missingStepSections = [];
    const missingImages = [];

    for (const ch of chapters) {
      const blocks = ch.blocks || [];
      for (let i = 0; i < blocks.length; i += 1) {
        const b = blocks[i];
        if (b.type === "figure" && b.src) {
          const full = resolve(manualDir, b.src);
          if (!existsSync(full)) missingImages.push(b.src);
        }
        if (b.type === "section") {
          const steps = Array.isArray(b.steps) ? b.steps : [];
          let hasStepImg = false;
          for (const st of steps) {
            if (st && typeof st === "object" && st.img) {
              hasStepImg = true;
              const full = resolve(manualDir, st.img);
              if (!existsSync(full)) missingImages.push(st.img);
            }
          }
          const nextIsFigure = blocks[i + 1]?.type === "figure";
          if (steps.length > 0 && !hasStepImg && !nextIsFigure) {
            missingStepSections.push(`${ch.num} ${b.title}`);
          }
        }
      }
    }

    for (const tut of TUTORIALS_CHAPTER.tutorials || []) {
      for (const st of tut.steps || []) {
        expect(st.img, `${tut.title} ${st.stepNo}`).toBeTruthy();
        if (!existsSync(resolve(manualDir, st.img))) {
          missingImages.push(st.img);
        }
      }
    }

    expect(missingStepSections).toEqual([]);
    expect(missingImages).toEqual([]);

    const res = await fetch(`${baseUrl}/user-manual/index.html`);
    const html = await res.text();
    expect(html).toContain("max-width: 100% !important");
    expect(html).toContain("42-ai-dark-theme-split.png");
    expect(html).toContain("46-ai-queue-and-steer.png");
    expect(html).toContain("47-ai-tool-timeline-approval.png");
  });
});
