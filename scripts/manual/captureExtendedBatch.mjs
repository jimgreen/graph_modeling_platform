/**
 * 扩展特写与手把手教学截图采集批次（第 27～40 张功能细节图 + 实战教学六 6 张 + 实战教学七 6 张）
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { apiPath, repositoryRoot } from "../../server/config.mjs";

const SCREENSHOT_DIR = join(repositoryRoot, "public", "user-manual", "screenshots");

export async function captureExtendedBatch({
  page,
  frontendUrl,
  backendUrl,
  snap,
  closeAnyModalOrBackdrop,
  dismissTourIfPresent,
  makeNode
}) {
  const skipExisting = process.argv.includes("--missing-only");
  const need = (name) => !skipExisting || !existsSync(join(SCREENSHOT_DIR, name));

  // 1. 在后台预置「华东示范区总览导航图」模型（含静态分区底框与静态跳转按钮，供背景页叠加与教学七使用）
  const defaultHeaders = { "content-type": "application/json", "X-Space": "default" };
  const titleCard = makeNode("static-rounded-rect", "ov-box-east", "110kV城东供电分区", { x: 480, y: 260 }, {
    size: { width: 360, height: 180 },
    params: {
      staticWidth: "360",
      staticHeight: "180",
      text: "110kV城东供电分区（双主变 100MVA）",
      fillColor: "#eff6ff",
      strokeColor: "#2563eb"
    }
  });
  const westCard = makeNode("static-rounded-rect", "ov-box-west", "110kV城西高新分区", { x: 960, y: 260 }, {
    size: { width: 360, height: 180 },
    params: {
      staticWidth: "360",
      staticHeight: "180",
      text: "110kV城西高新分区（主变 63MVA）",
      fillColor: "#f0fdfa",
      strokeColor: "#0d9488"
    }
  });
  const jumpBtnEast = makeNode("static-button", "ov-btn-east", "进入 110kV城东变电站 ▸", { x: 480, y: 395 }, {
    size: { width: 230, height: 46 },
    params: {
      staticWidth: "230",
      staticHeight: "46",
      text: "进入 110kV城东变电站 ▸",
      buttonTargetProjectId: "区域电网规划方案/110kV城东变电站",
      buttonTargetProjectName: "110kV城东变电站"
    }
  });
  const jumpBtnWest = makeNode("static-button", "ov-btn-west", "进入 110kV城西变电站 ▸", { x: 960, y: 395 }, {
    size: { width: 230, height: 46 },
    params: {
      staticWidth: "230",
      staticHeight: "46",
      text: "进入 110kV城西变电站 ▸",
      buttonTargetProjectId: "区域电网规划方案/110kV城西变电站",
      buttonTargetProjectName: "110kV城西变电站"
    }
  });

  await fetch(`${backendUrl}${apiPath("/schemes/project")}`, {
    method: "PUT",
    headers: defaultHeaders,
    body: JSON.stringify({
      schemePath: ["区域电网规划方案"],
      record: {
        name: "华东示范区总览导航图",
        updatedAt: new Date().toISOString(),
        project: {
          version: 1,
          name: "华东示范区总览导航图",
          modelType: "微网",
          canvasWidth: 1440,
          canvasHeight: 860,
          allowAutoExpandCanvas: true,
          powerUnit: "MW",
          voltageUnit: "kV",
          currentUnit: "A",
          powerBaseValue: 100,
          subcontrolarea: "华东示范电网",
          deviceIndexCounters: {},
          layers: [{ id: "layer-default", name: "总览导航层", visible: true }],
          activeLayerId: "layer-default",
          nodes: [titleCard, westCard, jumpBtnEast, jumpBtnWest],
          edges: [],
          groups: [],
          measurements: { version: 1, groups: [] }
        }
      }
    })
  });

  const schemesTreeRes = await fetch(`${backendUrl}${apiPath("/schemes")}`, {
    headers: { "X-Space": "default" }
  });
  const schemesTreeJson = await schemesTreeRes.json();
  const modelIndexByName = new Map();
  const walkSchemes = (list) => {
    for (const sc of list || []) {
      for (const pr of sc.projects || []) {
        modelIndexByName.set(pr.name, { modelIdx: pr.project?.idx, schemeId: sc.schemeId, id: pr.id });
      }
      walkSchemes(sc.children);
    }
  };
  walkSchemes(schemesTreeJson.schemes);

  const openModel = async (name) => {
    await closeAnyModalOrBackdrop(page);
    const ref = modelIndexByName.get(name);
    if (!ref) throw new Error(`未找到预置模型: ${name}`);
    await page.evaluate(() => {
      try {
        sessionStorage.clear();
      } catch {}
    });
    await page.goto(`${frontendUrl}/#space=default&model=${ref.modelIdx}&scheme=${ref.schemeId}`, {
      waitUntil: "domcontentloaded"
    });
    await page.locator(".diagram-canvas").first().waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(1000);
    await dismissTourIfPresent(page);
    await closeAnyModalOrBackdrop(page);
  };

  await openModel("110kV城东变电站");
  const colorModeBtn = page.locator("#topbar-color-mode");
  if (await colorModeBtn.isVisible()) {
    const cls = (await colorModeBtn.getAttribute("class")) || "";
    if (!cls.includes("active")) {
      await colorModeBtn.click();
      await page.waitForTimeout(250);
    }
  }

  // 27. 模型库：四类模型彩色筛选栏 + 右键从 SVG / dot 生成模型菜单
  if (need("27-model-library-import-svg-dot.png")) {
    await page.locator('[role="tab"]:has-text("模型库")').first().click();
    await page.waitForTimeout(250);
    const stationTypeFilter = page.locator('.project-model-type-btn:has-text("厂站")').first();
    if (await stationTypeFilter.count() > 0 && await stationTypeFilter.isVisible()) {
      await stationTypeFilter.click();
      await page.waitForTimeout(200);
    }
    const schemeNode = page.locator('.project-tree-antd .ant-tree-node-content-wrapper:has-text("区域电网规划方案")').first();
    if (await schemeNode.count() > 0) {
      await schemeNode.click({ button: "right" });
      await page.waitForTimeout(300);
    }
    await snap(page, "27-model-library-import-svg-dot.png", [
      { selector: ".project-model-type-filter", badge: "① 按模型类型彩色多选筛选", pad: 3 },
      { selector: ".context-menu", badge: "② 新建模型 / 导入JSON / 从 SVG 或 dot 自动生成模型", pad: 4, badgePos: "bottom-left" }
    ]);
    await page.mouse.click(820, 40);
    if (await stationTypeFilter.count() > 0 && await stationTypeFilter.isVisible()) {
      await stationTypeFilter.click().catch(() => {});
    }
    await page.waitForTimeout(200);
  }

  // 28. 顶栏「分类图标库」
  if (need("28-image-library-catalog.png") || need("tut7-step2-open-icon-catalog.png")) {
    await page.locator("#topbar-image-library").click({ force: true });
    await page.waitForTimeout(650);
    await snap(page, "28-image-library-catalog.png", [
      { selector: "#topbar-image-library", badge: "① 点击打开分类图标库", pad: 4, badgePos: "bottom-left" },
      { selector: ".image-picker-dialog", badge: "② 118 个分类共 7,862 个矢量图标检索及外部 SVG/PNG 素材导入", pad: 4 }
    ]);
    await snap(page, "tut7-step2-open-icon-catalog.png", [
      { selector: ".image-picker-dialog", badge: "步骤 2：在「分类图标库」按分类或关键词检索矢量图标并单击放入画布", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(250);
  }

  // 29. 自定义元件图元定义与端子锚点
  if (need("29-custom-device-create-dialog.png")) {
    await page.locator('[role="tab"]:has-text("图元库")').first().click();
    await page.waitForTimeout(300);
    const devDefBtn = page.locator('button:has-text("元件定义")').first();
    if (await devDefBtn.count() > 0 && await devDefBtn.isVisible()) {
      await devDefBtn.click();
      await page.waitForTimeout(450);
      const createCompBtn = page.locator('.custom-device-dialog button:has-text("新建元件"), .device-definition-dialog button:has-text("全部展开")').first();
      if (await createCompBtn.count() > 0 && await createCompBtn.isVisible()) {
        await createCompBtn.click().catch(() => {});
        await page.waitForTimeout(250);
      }
      const anyLeaf = page.locator(".device-definition-item, .custom-component-tree-leaf").first();
      if (await anyLeaf.count() > 0 && await anyLeaf.isVisible()) {
        await anyLeaf.click().catch(() => {});
        await page.waitForTimeout(250);
      }
      await snap(page, "29-custom-device-create-dialog.png", [
        { selector: ".device-definition-dialog, .custom-device-dialog", badge: "设置元件名称、变形权限、多状态外观分页及精确 X/Y 端子锚点", pad: 4 }
      ]);
      await closeAnyModalOrBackdrop(page);
      await page.waitForTimeout(250);
    }
  }

  // 按 Ctrl+A 全选当前图层设备并点击「组合」，使 activeSelectedGroupIds.length === 1，从而采集 31(添加到模板库) 与 30(定义为元件)
  if (need("31-add-template-dialog.png") || need("30-group-define-as-device.png")) {
    await page.locator(".diagram-canvas").first().click({ position: { x: 200, y: 200 } });
    await page.waitForTimeout(200);
    await page.keyboard.press("Control+a");
    await page.waitForTimeout(300);

    const hudGroupBtn = page.locator('button[aria-label="组合"]:not([disabled])').first();
    if (await hudGroupBtn.count() > 0 && await hudGroupBtn.isVisible()) {
      await hudGroupBtn.click({ force: true });
      await page.waitForTimeout(350);
    } else {
      await page.locator("#topbar-group").hover({ force: true }).catch(() => {});
      await page.waitForTimeout(200);
      await page.locator("#topbar-group-merge").click({ force: true }).catch(() => {});
      await page.waitForTimeout(350);
    }

    const hudTplBtn = page.locator('button[aria-label="添加到模板库"]').first();
    if (await hudTplBtn.count() > 0 && await hudTplBtn.isVisible()) {
      await hudTplBtn.click({ force: true });
      await page.waitForTimeout(350);
      await snap(page, "31-add-template-dialog.png", [
        { selector: ".template-dialog", badge: "预览组合缩略图与真实尺寸，选择或新增模板分类并命名保存", pad: 4 }
      ]);
      await closeAnyModalOrBackdrop(page);
      await page.waitForTimeout(250);
    }

    const hudDefBtn = page.locator('button[aria-label="定义为元件"]').first();
    if (await hudDefBtn.count() > 0 && await hudDefBtn.isVisible()) {
      await hudDefBtn.click({ force: true });
      await page.waitForTimeout(350);
      await snap(page, "30-group-define-as-device.png", [
        { selector: ".group-device-dialog", badge: "将画布选中的图形组合直接提取合成为新元件图标或替换旧图标", pad: 4 }
      ]);
      await closeAnyModalOrBackdrop(page);
      await page.waitForTimeout(250);
    }
  }

  // 选用未绑定旧组合的 #2主变间隔（brk-102 + tr-2）采集：38(图层修改)、36(双击独立属性浮窗)
  const brk102Geo = page.locator('[data-node-id="brk-102"] .node-geometry').first();
  const tr2Node = page.locator('[data-node-id="tr-2"]').first();
  const tr2Geo = page.locator('[data-node-id="tr-2"] .node-geometry').first();

  if (await brk102Geo.count() > 0 && await tr2Geo.count() > 0 && (need("38-layer-assignment-dialog.png") || need("36-node-double-click-dialog.png") || need("tut6-step5-double-click-float.png"))) {
    await tr2Geo.click({ force: true });
    await page.waitForTimeout(200);

    // 38. 图层修改弹窗
    await tr2Geo.click({ button: "right", force: true });
    await page.waitForTimeout(300);
    const layerModBtn = page.locator('[data-canvas-context-menu="true"] button:has-text("图层修改")').first();
    if (await layerModBtn.count() > 0 && await layerModBtn.isVisible()) {
      await layerModBtn.click({ force: true });
      await page.waitForTimeout(350);
      await snap(page, "38-layer-assignment-dialog.png", [
        { selector: ".layer-assignment-dialog", badge: "将当前选中的一台或多台图元批量迁移至指定目标图层", pad: 4 }
      ]);
      await closeAnyModalOrBackdrop(page);
      await page.waitForTimeout(200);
    }

    // 36 & tut6-step5：双击 #2主变 弹出独立可拖拽缩放属性编辑窗
    await tr2Node.dispatchEvent("dblclick");
    await page.waitForTimeout(450);
    if (!(await page.locator(".node-double-click-dialog").isVisible().catch(() => false))) {
      await tr2Geo.dblclick({ force: true });
      await page.waitForTimeout(450);
    }
    await snap(page, "36-node-double-click-dialog.png", [
      { selector: ".node-double-click-dialog", badge: "双击任意图元弹出的独立可拖拽移动与右下角缩放的专属参数/量测编辑窗", pad: 4 }
    ]);
    await snap(page, "tut6-step5-double-click-float.png", [
      { selector: ".node-double-click-dialog", badge: "步骤 5：双击主变打开独立大浮窗，同屏核对全部阻抗、分接头与遥测列表", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(250);
  }

  // 32, 33, 34, 35, 37, 40（若尚未生成则补采）
  if (need("32-canvas-blank-context-menu.png") || need("33-filter-selection-dialog.png")) {
    const canvasBox = await page.locator(".diagram-canvas").first().boundingBox();
    const blankX = canvasBox ? Math.round(canvasBox.x + canvasBox.width * 0.5) : 920;
    const blankY = canvasBox ? Math.round(canvasBox.y + canvasBox.height * 0.42) : 410;
    await page.mouse.click(blankX, blankY);
    await page.waitForTimeout(200);
    await page.mouse.click(blankX, blankY, { button: "right" });
    await page.waitForTimeout(300);
    await snap(page, "32-canvas-blank-context-menu.png", [
      { selector: '[data-canvas-context-menu="true"]', badge: "画布空白处右键菜单：过滤选择 / 电压基值 / 自动对齐散开 / 连接线重绘", pad: 6, badgePos: "bottom-left" }
    ]);
    await snap(page, "tut6-step1-blank-menu-filter.png", [
      { selector: '[data-canvas-context-menu="true"]', badge: "步骤 1：在画布空白网格点击右键，选择「过滤选择」", pad: 6, badgePos: "bottom-left" }
    ]);
    const filterItem = page.locator('[data-canvas-context-menu="true"] button:has-text("过滤选择")').first();
    if (await filterItem.count() > 0 && await filterItem.isVisible()) {
      await filterItem.click({ force: true });
      await page.waitForTimeout(350);
      await snap(page, "33-filter-selection-dialog.png", [
        { selector: "[role='dialog']", badge: "按设备类型勾选，一键从全图精准筛出目标类别设备", pad: 4 }
      ]);
      await snap(page, "tut6-step2-filter-breakers.png", [
        { selector: "[role='dialog']", badge: "步骤 2：仅勾选断路器类别并点击确定，一键选中全站开关", pad: 4 }
      ]);
      await closeAnyModalOrBackdrop(page);
    }
  }

  if (need("40-send-model-dialog.png") || need("tut7-step6-send-model-api.png")) {
    await page.locator("#topbar-send-model").click({ force: true });
    await page.waitForTimeout(450);
    const sendUrlInput = page.locator("#send-model-url");
    if (await sendUrlInput.count() > 0 && await sendUrlInput.isVisible()) {
      await sendUrlInput.fill(`${backendUrl}${apiPath("/v1/receive")}`);
      await page.waitForTimeout(200);
    }
    await snap(page, "40-send-model-dialog.png", [
      { selector: ".send-model-dialog", badge: "左栏勾选 JSON/E/SVG/CIM 多格式与编码推送，右栏内置可一键复制的 Python/Node 接收代码", pad: 4 }
    ]);
    const sendSubmitBtn = page.locator("#send-model-submit");
    if (await sendSubmitBtn.count() > 0 && await sendSubmitBtn.isVisible()) {
      await sendSubmitBtn.click();
      await page.waitForTimeout(500);
    }
    await snap(page, "tut7-step6-send-model-api.png", [
      { selector: ".send-model-dialog", badge: "步骤 6：填写接收 URL 点击「发送」，底部立即返回绿色推送成功回执", pad: 4 }
    ]);
    await closeAnyModalOrBackdrop(page);
    await page.waitForTimeout(250);
  }

  // 39 & 教学七 Step 1, 3, 4, 5：打开「华东示范区总览导航图」
  await openModel("华东示范区总览导航图");
  const baseTab = page.locator('aside.inspector-panel button[data-ui-content="module.rightPanel.baseTab"]').first();
  if (await baseTab.count() > 0 && await baseTab.isVisible()) {
    await baseTab.click();
    await page.waitForTimeout(250);
  }
  const bgPageSelect = page.locator('tr:has-text("背景页面") .ant-select, tr:has-text("backgroundProjectId") .ant-select').first();
  if (await bgPageSelect.count() > 0 && await bgPageSelect.isVisible()) {
    await bgPageSelect.click({ force: true }).catch(() => {});
    await page.waitForTimeout(250);
    const eastOpt = page.locator('.ant-select-dropdown .ant-select-item-option:has-text("110kV城东变电站")').first();
    if (await eastOpt.count() > 0 && await eastOpt.isVisible()) {
      await eastOpt.click({ force: true });
      await page.waitForTimeout(450);
    }
  }
  if (need("39-background-page-overlay.png")) {
    await snap(page, "39-background-page-overlay.png", [
      { selector: "aside.inspector-panel", badge: "① 在右侧「基础 → 背景页面」选定关联参考模型与可见图层", pad: 2 },
      { rect: { x: 290, y: 80, w: 920, h: 660 }, badge: "② 画布底层实时叠加所选模型的半透明只读参考底图" }
    ]);
  }
  if (need("tut7-step1-create-overview-model.png")) {
    await snap(page, "tut7-step1-create-overview-model.png", [
      { selector: "aside.inspector-panel", badge: "步骤 1：新建总览模型并在右侧「基础」开启背景页面底图参照", pad: 2 }
    ]);
  }

  // 教学七 Step 3：左侧图元库搜索「静态按钮」（注意 withCallouts 只用合法原生 CSS 选择器！）
  await page.locator('[role="tab"]:has-text("图元库")').first().click();
  await page.waitForTimeout(250);
  const libSearch = page.locator('aside.library-panel input[placeholder*="搜索"]').first();
  if (await libSearch.count() > 0 && await libSearch.isVisible()) {
    await libSearch.fill("静态按钮");
    await page.waitForTimeout(300);
  }
  await snap(page, "tut7-step3-place-static-button.png", [
    { selector: "aside.library-panel", badge: "① 在图元库搜索并选择「静态按钮」", pad: 2 },
    { selector: '[data-node-id="ov-btn-east"]', badge: "步骤 3：将静态跳转按钮放置到总览图对应变电站分区内", pad: 8 }
  ]);
  if (await libSearch.count() > 0 && await libSearch.isVisible()) {
    await libSearch.fill("");
    await page.waitForTimeout(150);
  }

  // 教学七 Step 4 & Step 5：选中静态按钮，在右侧属性栏绑定目标模型，再右键展示「跳转」
  const jumpBtnGeo = page.locator('[data-node-id="ov-btn-east"] .node-geometry, [data-node-id="ov-btn-east"]').first();
  if (await jumpBtnGeo.count() > 0) {
    await jumpBtnGeo.click({ force: true });
    await page.waitForTimeout(300);
    const graphTab = page.locator('aside.inspector-panel button[data-ui-content="module.rightPanel.graphTab"]').first();
    if (await graphTab.count() > 0 && await graphTab.isVisible()) {
      await graphTab.click().catch(() => {});
      await page.waitForTimeout(200);
    }
    const targetProjSelect = page.locator('aside.inspector-panel tr:has-text("目标模型") .ant-select, aside.inspector-panel tr:has-text("buttonTargetProjectId") .ant-select').first();
    if (await targetProjSelect.count() > 0 && await targetProjSelect.isVisible()) {
      await targetProjSelect.click({ force: true }).catch(() => {});
      await page.waitForTimeout(200);
      const targetOpt = page.locator('.ant-select-dropdown .ant-select-item-option:has-text("110kV城东变电站")').first();
      if (await targetOpt.count() > 0 && await targetOpt.isVisible()) {
        await targetOpt.click({ force: true });
        await page.waitForTimeout(250);
      }
    }
    await snap(page, "tut7-step4-bind-button-target.png", [
      { selector: '[data-node-id="ov-btn-east"]', badge: "① 选中的静态导航按钮", pad: 8 },
      { selector: "aside.inspector-panel", badge: "步骤 4：在右侧属性栏修改按钮标题并指定点击跳转的目标模型", pad: 2 }
    ]);

    await jumpBtnGeo.click({ button: "right", force: true });
    await page.waitForTimeout(300);
    await snap(page, "tut7-step5-click-jump-verify.png", [
      { selector: '[data-canvas-context-menu="true"]', badge: "步骤 5：右键点击按钮选择「跳转」（或直接触发按钮），一键进入下级变电站主接线", pad: 6, badgePos: "bottom-left" }
    ]);
    await page.mouse.click(100, 100);
  }

  console.log("[done] 扩展批次全部特写与手把手教学截图采集完成！");
}
