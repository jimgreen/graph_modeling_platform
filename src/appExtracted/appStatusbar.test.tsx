// 底部状态栏的渲染契约。
//
// 状态栏是常驻可见的一行字，写错不需要造数据就能被用户看见，但此前零直接测试
// （只有 e2e 截图式的间接覆盖）。这里用 renderToStaticMarkup 钉住几条真实契约，
// 重点是**空间 id 与显示名会分叉**那条：目录名恒为 id，改名只改 spaces.json 里的
// name，所以正文必须显示 id、把 name 放进 title —— 写反了用户会拿着显示名去
// 找目录，找不到。
import { describe, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppStatusbar } from "./appStatusbar";

// SSR 不渲染 antd Tooltip 的弹层，这里把 Tooltip 换成同合同的最小替身，
// 以便在静态 HTML 里断言「每个格子都有即时提示」这一契约。
vi.mock("antd", async (importOriginal) => {
  const actual = await importOriginal<typeof import("antd")>();
  return {
    ...actual,
    Tooltip: ({ title, children, mouseEnterDelay, mouseLeaveDelay }: any) => {
      const resolvedTitle = typeof title === "function" ? title() : title;
      return (
        <span
          data-status-tooltip={typeof resolvedTitle === "string" ? resolvedTitle : ""}
          data-mouse-enter-delay={String(mouseEnterDelay)}
          data-mouse-leave-delay={String(mouseLeaveDelay)}
        >
          {children}
        </span>
      );
    }
  };
});

const makeScope = (over: Record<string, unknown> = {}) => ({
  Grid2X2: () => null,
  connectSource: null,
  currentSpaceId: "space-abc",
  currentZoomPercent: 100,
  edges: [{}, {}],
  mode: "select",
  mousePositionTextRef: { current: null },
  nodes: [{}, {}, {}],
  operationLogRef: { current: "就绪" },
  operationLogStatusRef: { current: null },
  resetViewportZoom: () => {},
  saveRequired: false,
  selectedCount: 0,
  selectedNodeTransformStatus: null,
  setTopologyWarningPanelClosed: () => {},
  setUnsavedChangesDialogOpen: () => {},
  spaces: [{ id: "space-abc", name: "我的工作空间" }],
  startStatusbarResize: () => {},
  topologyErrors: [] as unknown[],
  topologyStatus: { state: "idle", message: "正常" },
  warningStatusText: "无告警",
  warningStatusTitle: "拓扑告警",
  ...over
});

const render = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(<AppStatusbar scope={makeScope(over)} inputs={[]}/>);

describe("平台项目名", () => {
  test("未指定启动项目时显示占位符", () => {
    expect(render()).toContain("项目：--");
  });

});

describe("空间 ID：正文显示 id，名字只进 title", () => {
  test("正文里出现 id，不出现显示名", () => {
    const html = render();
    expect(html).toContain("space-abc");
    // 显示名只允许出现在悬浮提示里，不能占正文（栏宽有限，且名字会与目录名分叉）
    const body = html.replace(/\s(?:title|data-status-tooltip)="[^"]*"/gu, "");
    expect(body).not.toContain("我的工作空间");
  });

  test("title 同时给出名字与 id，并说明目录名就是 id", () => {
    const html = render();
    expect(html).toContain('data-status-tooltip="当前工作空间：我的工作空间（id：space-abc）。目录名就是 id，点击复制。"');
  });

  test("id 缺失时显示破折号占位，不显示 undefined/null", () => {
    const html = render({ currentSpaceId: "", spaces: [] });
    expect(html).toContain("空间ID");
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("null");
    expect(html).toContain('data-status-tooltip="当前工作空间：—（id：—）。目录名就是 id。"');
    expect(html).not.toContain("点击复制");
  });

  test("spaces 缺失或当前 id 不在其中时，title 退化为破折号", () => {
    expect(render({ spaces: undefined })).toContain('data-status-tooltip="当前工作空间：—（id：space-abc）。目录名就是 id，点击复制。"');
    expect(render({ spaces: [{ id: "other", name: "别的空间" }] })).toContain('data-status-tooltip="当前工作空间：—（id：space-abc）。目录名就是 id，点击复制。"');
  });

  test("复制单元格带无障碍标签（读屏可识别）", () => {
    expect(render()).toContain('aria-label="复制工作空间 ID：space-abc"');
  });
});

describe("计数与缩放", () => {
  test("元件/联络线/选中 三项计数取自 scope", () => {
    const html = render({ nodes: [{}], edges: [{}, {}, {}], selectedCount: 2 });
    expect(html).toContain("元件 1");
    expect(html).toContain("联络线 3");
    expect(html).toContain("选中 2");
  });

  test("缩放 pill 文案与 title 一致，且提示可点击回 100%", () => {
    const html = render({ currentZoomPercent: 62.5 });
    expect(html).toContain("缩放 62.5%");
    expect(html).toContain("当前视图缩放比 62.5%，点击回到 100%");
  });

  test("日志区显示 operationLogRef 的当前值", () => {
    expect(render()).toContain("日志 就绪");
    expect(render({ operationLogRef: { current: "已保存" } })).toContain("日志 已保存");
  });

  test("日志格悬停提示包含完整日志文本", () => {
    const longLog = "自动对齐 2 个图元，网格间距 50px（对齐会使线路拐点/交叉增加，已放弃本次对齐）";
    const html = render({ operationLogRef: { current: longLog } });
    expect(html).toContain(`data-status-tooltip="${longLog}"`);
  });
});

describe("条件区块", () => {
  test("未保存标记仅在 saveRequired 时出现", () => {
    expect(render()).not.toContain("未保存");
    expect(render({ saveRequired: true })).toContain("未保存");
  });

  test("图元变换状态仅在有值时出现", () => {
    expect(render()).not.toContain("图元 缩放");
    const html = render({ selectedNodeTransformStatus: { title: "t", scaleText: "150%", rotationText: "30°" } });
    expect(html).toContain("图元 缩放 150% 旋转 30°");
  });

  test("connect 模式按有无起点给出不同提示", () => {
    expect(render({ mode: "connect", connectSource: null })).toContain("选择起点端子");
    expect(render({ mode: "connect", connectSource: { node: {} } })).toContain("选择同类型目标端子");
  });

  test("static-draw 模式给出操作提示，其他模式不出现", () => {
    expect(render({ mode: "static-draw" })).toContain("点击落点，双击或 Enter 完成，Esc 取消");
    expect(render({ mode: "select" })).not.toContain("Esc 取消");
  });
});

describe("拓扑与告警 pill", () => {
  test("拓扑 pill 的 class 跟随状态、title 带消息", () => {
    const html = render({ topologyStatus: { state: "error", message: "有孤立节点" } });
    expect(html).toContain("topology-error");
    expect(html).toContain("有孤立节点");
  });

  test("无告警时 pill 为 idle，只显示标题不带「点击打开」", () => {
    const html = render({ topologyErrors: [], warningStatusTitle: "拓扑告警", warningStatusText: "无告警" });
    expect(html).toContain("warning-idle");
    expect(html).toContain("无告警");
    expect(html).not.toContain("点击打开拓扑告警窗口");
  });

  test("有告警时 pill 为 active，title 追加点击提示", () => {
    const html = render({ topologyErrors: [{ message: "x" }], warningStatusTitle: "拓扑告警" });
    expect(html).toContain("warning-active");
    expect(html).toContain("点击打开拓扑告警窗口");
  });

  test("每个状态格都挂即时 tooltip（进入/离开延迟均为 0）", () => {
    const html = render({
      saveRequired: true,
      selectedNodeTransformStatus: { title: "t", scaleText: "150%", rotationText: "30°" }
    });
    expect(html).toContain('data-mouse-enter-delay="0"');
    expect(html).toContain('data-mouse-leave-delay="0"');
    const tooltipCount = html.match(/data-status-tooltip=/g)?.length ?? 0;
    const pillCount = html.match(/class="status-pill/g)?.length ?? 0;
    // 每个 status-pill 外恰有一层 StatusTip，另加顶部高度拖拽手柄的一层。
    expect(tooltipCount).toBe(pillCount + 1);
    expect(html.match(/data-mouse-enter-delay="0"/g)?.length ?? 0).toBe(tooltipCount);
    expect(html.match(/data-mouse-leave-delay="0"/g)?.length ?? 0).toBe(tooltipCount);
  });

  test("可点击格标 status-action，只读格不标", () => {
    const html = render({ saveRequired: true, topologyErrors: [{ message: "x" }] });
    expect(html).toContain('class="status-pill status-action"');
    expect(html).toContain("status-pill warning-active status-action status-action-danger");
    expect(html).toContain("status-pill status-space status-action");
    expect(html).toContain("status-pill status-action status-action-warn");
    expect(html).toContain("生成模式：");
  });
});
