import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { INTERFACE_CUSTOMIZATION_DEFINITIONS, interfaceCustomizationCss } from "../interfaceCustomization";

describe("顶栏软件说明书入口与定制配置契约", () => {
  const topbarSource = readFileSync(new URL("./appTopbar.tsx", import.meta.url), "utf8");

  test("顶栏包含软件说明书在线阅读入口及 HTML / PDF 双格式下载菜单项", () => {
    expect(topbarSource).toContain('id="topbar-user-manual-group"');
    expect(topbarSource).toContain('id="topbar-user-manual"');
    expect(topbarSource).toContain('frontendPath("/user-manual/index.html")');
    // 下载改走同源静态资源（public/user-manual/ → dist/），不再经后端 /webgrp/user-manual/download
    expect(topbarSource).not.toContain('apiPath("/user-manual/download');
    for (const file of ["电力能源系统图上建模平台-软件说明书.html", "电力能源系统图上建模平台-软件说明书.pdf"]) {
      expect(topbarSource).toContain(`frontendPath(\`/user-manual/\${encodeURIComponent("${file}")}\`)`);
      expect(topbarSource).toContain(`download="${file}"`);
    }
  });

  test("topbar.userManual 已注册进界面定制定义并支持 CSS 隐藏映射", () => {
    const def = INTERFACE_CUSTOMIZATION_DEFINITIONS.find((item) => item.id === "topbar.userManual");
    expect(def).toBeDefined();
    expect(def?.defaultVisible).toBe(true);

    const hiddenCss = interfaceCustomizationCss({
      schemaVersion: 1,
      buttons: { "topbar.userManual": false },
      modules: {},
      deviceLibrary: {
        categories: {},
        componentLibraries: {},
        devices: {},
        categoryOrder: [],
        componentOrder: {},
        deviceOrder: {}
      }
    });
    expect(hiddenCss).toContain("#topbar-user-manual-group");
  });
});
