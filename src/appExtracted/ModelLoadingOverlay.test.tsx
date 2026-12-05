// 遮罩只做静态标记断言：本项目没有 jsdom，行为（取消/回滚）覆盖在
// src/appProjectCanvasFactories.test.ts 的「大模型协同加载」里。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { ModelLoadingOverlay } from "./ModelLoadingOverlay";

describe("模型加载遮罩", () => {
  test("分片阶段显示进度与取消按钮", () => {
    const html = renderToStaticMarkup(
      createElement(ModelLoadingOverlay, {
        scope: { loadingModel: { projectId: "p1", name: "IEEE 8500", progress: 42 }, cancelProjectLoad: () => undefined }
      })
    );
    expect(html).toContain("正在加载模型");
    expect(html).toContain("42%");
    expect(html).toContain("model-loading-cancel");
  });

  test("提交渲染阶段不再给取消按钮，文案改成渲染中", () => {
    const html = renderToStaticMarkup(
      createElement(ModelLoadingOverlay, {
        scope: { loadingModel: { projectId: "p1", name: "IEEE 8500", progress: 100, phase: "commit" }, cancelProjectLoad: () => undefined }
      })
    );
    expect(html).toContain("正在渲染模型");
    expect(html).toContain("100%");
    expect(html).not.toContain("model-loading-cancel");
  });
});
