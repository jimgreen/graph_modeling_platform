import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AiAssistantDialog, AI_QUICK_PROMPTS, renderSimpleMarkdown } from "./AiAssistantDialog";
import {
  INTERFACE_CUSTOMIZATION_DEFINITIONS,
  interfaceCustomizationCss,
  normalizeInterfaceCustomizationConfig
} from "./interfaceCustomization";

describe("AiAssistantDialog 与顶栏 AI 助手入口", () => {
  test("open=false 时不渲染浮窗；open=true 时渲染完整非模态浮窗与 6 个快捷指令", () => {
    const scope = { currentSpaceId: "default", projectName: "110kV测试站", modelType: "厂站", nodes: [], edges: [] };
    expect(renderToStaticMarkup(<AiAssistantDialog open={false} onClose={() => undefined} scope={scope} />)).toBe("");

    const html = renderToStaticMarkup(<AiAssistantDialog open onClose={() => undefined} scope={scope} />);
    expect(html).toContain('id="ai-assistant-dialog"');
    expect(html).toContain('aria-modal="false"');
    expect(html).toContain('id="ai-assistant-input"');
    expect(html).toContain('id="ai-assistant-send-btn"');
    for (const preset of AI_QUICK_PROMPTS) {
      expect(html).toContain(preset.label);
    }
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
