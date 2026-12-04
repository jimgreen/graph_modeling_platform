import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AiAssistantDialog, AI_QUICK_PROMPTS, renderSimpleMarkdown } from "./AiAssistantDialog";
import {
  filterAiInstructionHistory,
  reorderQueueItems,
  resolveAiThemeVariant,
  type AiInstructionRecord
} from "./aiAssistantTypes";
import {
  INTERFACE_CUSTOMIZATION_DEFINITIONS,
  interfaceCustomizationCss,
  normalizeInterfaceCustomizationConfig
} from "./interfaceCustomization";

describe("AiAssistantDialog 与顶栏 AI 助手入口", () => {
  test("open=false 时不渲染浮窗；open=true 时渲染 8 向缩放、历史侧栏、三态分页与 6 个快捷指令", () => {
    const scope = {
      activeSpaceId: "default",
      themeMode: "light",
      projectName: "110kV测试站",
      modelType: "厂站",
      nodes: [],
      edges: []
    };
    expect(renderToStaticMarkup(<AiAssistantDialog open={false} onClose={() => undefined} scope={scope} />)).toBe("");

    const html = renderToStaticMarkup(<AiAssistantDialog open onClose={() => undefined} scope={scope} />);
    expect(html).toContain('id="ai-assistant-dialog"');
    expect(html).toContain('aria-modal="false"');
    expect(html).toContain('data-ai-theme="light"');
    expect(html).toContain('id="ai-assistant-input"');
    expect(html).toContain('id="ai-assistant-send-btn"');
    // 顶部三态分页：日志 / 结果 / 分屏
    expect(html).toContain(">日志<");
    expect(html).toContain(">结果<");
    expect(html).toContain(">分屏<");
    // 历史侧栏与检索框
    expect(html).toContain("历史指令");
    expect(html).toContain('aria-label="搜索历史指令"');
    // 8 向自由拖拽缩放手柄
    for (const dir of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
      expect(html).toContain(`ai-resize-${dir}`);
    }
    for (const preset of AI_QUICK_PROMPTS) {
      expect(html).toContain(preset.label);
    }
  });

  test("窗口风格实时跟随主画面 themeMode（light / dark / custom）", () => {
    expect(resolveAiThemeVariant("light")).toEqual({ variant: "light", isDark: false });
    expect(resolveAiThemeVariant("dark")).toEqual({ variant: "dark", isDark: true });
    expect(resolveAiThemeVariant("custom", "#192586")).toEqual({
      variant: "custom-dark",
      isDark: true,
      customBackground: "#192586"
    });
    expect(resolveAiThemeVariant("custom", "#f8fafc")).toEqual({
      variant: "custom-light",
      isDark: false,
      customBackground: "#f8fafc"
    });

    const darkHtml = renderToStaticMarkup(
      <AiAssistantDialog open onClose={() => undefined} scope={{ themeMode: "dark" }} />
    );
    expect(darkHtml).toContain('data-ai-theme="dark"');

    const customHtml = renderToStaticMarkup(
      <AiAssistantDialog
        open
        onClose={() => undefined}
        scope={{ themeMode: "custom", customTheme: { background: "#192586" } }}
      />
    );
    expect(customHtml).toContain('data-ai-theme="custom-dark"');
    expect(customHtml).toContain("--ai-custom-canvas-bg:#192586");
  });

  test("历史指令筛选（关键词/时间/状态）与排队重排工具函数准确无误", () => {
    const now = new Date("2026-12-04T15:00:00+08:00").getTime();
    const sample: AiInstructionRecord[] = [
      {
        id: "r1",
        sessionId: "s1",
        spaceId: "default",
        prompt: "绘制 110kV 交流母线与主变间隔",
        model: "deepseek-chat",
        status: "done",
        createdAt: now - 30 * 60 * 1000,
        updatedAt: now - 29 * 60 * 1000,
        reasoning: "",
        content: "已完成母线与主变绘制",
        toolSteps: [],
        steers: []
      },
      {
        id: "r2",
        sessionId: "s1",
        spaceId: "default",
        prompt: "导出全站 E 文件",
        model: "deepseek-reasoner",
        status: "error",
        createdAt: now - 10 * 24 * 60 * 60 * 1000,
        updatedAt: now - 10 * 24 * 60 * 60 * 1000,
        reasoning: "",
        content: "",
        toolSteps: [],
        steers: [{ id: "st1", content: "改成 UTF-8 编码", createdAt: now, status: "applied" }],
        error: "网络超时"
      }
    ];

    expect(filterAiInstructionHistory(sample, { keyword: "主变", timeFilter: "all", statusFilter: "all", now }).map((r) => r.id)).toEqual(["r1"]);
    expect(filterAiInstructionHistory(sample, { keyword: "UTF-8", timeFilter: "all", statusFilter: "all", now }).map((r) => r.id)).toEqual(["r2"]);
    expect(filterAiInstructionHistory(sample, { keyword: "", timeFilter: "7d", statusFilter: "all", now }).map((r) => r.id)).toEqual(["r1"]);
    expect(filterAiInstructionHistory(sample, { keyword: "", timeFilter: "all", statusFilter: "error", now }).map((r) => r.id)).toEqual(["r2"]);

    expect(reorderQueueItems(["A", "B", "C"], 2, 0)).toEqual(["C", "A", "B"]);
    expect(reorderQueueItems(["A", "B", "C"], 0, 1)).toEqual(["B", "A", "C"]);
  });

  test("renderSimpleMarkdown 正确渲染标题、加粗、行内代码、代码块、列表与表格", () => {
    const md = [
      "### 拓扑诊断结果",
      "",
      "- 检查 **交流母线** `ac-bus` 通过",
      "",
      "| 设备 | 状态 |",
      "| --- | --- |",
      "| #1主变 | 正常 |",
      "",
      "```json",
      "{\"ok\":true}",
      "```"
    ].join("\n");
    const html = renderToStaticMarkup(<div>{renderSimpleMarkdown(md)}</div>);
    expect(html).toContain("拓扑诊断结果");
    expect(html).toContain("<strong>交流母线</strong>");
    expect(html).toContain("ai-md-inline-code");
    expect(html).toContain("<table");
    expect(html).toContain("#1主变");
    expect(html).toContain("ai-md-code-block");
  });

  test("顶栏 appTopbar 已接入 AI 助手按钮并注册界面定制项 topbar.aiAssistant", () => {
    const topbarSource = readFileSync(new URL("./appExtracted/appTopbar.tsx", import.meta.url), "utf8");
    expect(topbarSource).toContain('visible("topbar.aiAssistant")');
    expect(topbarSource).toContain('id="topbar-ai-assistant"');
    expect(topbarSource).toContain("<AiAssistantDialog");

    const def = INTERFACE_CUSTOMIZATION_DEFINITIONS.find((item) => item.id === "topbar.aiAssistant");
    expect(def).toBeTruthy();
    expect(def?.defaultVisible).toBe(true);
    const hiddenConfig = normalizeInterfaceCustomizationConfig({
      buttons: { "topbar.aiAssistant": false }
    });
    expect(interfaceCustomizationCss(hiddenConfig)).toContain("#topbar-ai-assistant");
  });
});
