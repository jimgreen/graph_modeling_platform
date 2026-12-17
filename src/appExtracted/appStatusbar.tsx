import type { ReactElement, ReactNode } from "react";
import { Tooltip } from "antd";
import { MemoizedViewSection } from "./appViewRenderBoundary";
import { FRONTEND_EXPORT_MODE, PROJECT_NAME } from "../config";
import type { Space } from "../spaceClient";

type AppStatusbarProps = {
  scope: Record<string, any>;
  inputs: readonly unknown[];
};

export function AppStatusbar({ scope, inputs }: AppStatusbarProps) {
  return (
    <MemoizedViewSection
      section="statusbar"
      inputs={inputs}
      render={() => <AppStatusbarContent scope={scope} />}
    />
  );
}

// 状态栏悬浮提示：鼠标进入立刻弹出、离开立刻消失（与顶栏即时 tooltip 同款）。
function StatusTip({ title, children }: { title: ReactNode | (() => ReactNode); children: ReactElement }) {
  return (
    <Tooltip title={title} placement="top" mouseEnterDelay={0} mouseLeaveDelay={0}>
      {children}
    </Tooltip>
  );
}

function AppStatusbarContent({ scope }: { scope: Record<string, any> }) {
  const {
    Grid2X2,
    connectSource,
    currentSpaceId,
    currentZoomPercent,
    edges,
    mode,
    mousePositionTextRef,
    nodes,
    operationLogRef,
    operationLogStatusRef,
    resetViewportZoom,
    saveRequired,
    selectedCount,
    selectedNodeTransformStatus,
    setTopologyWarningPanelClosed,
    setUnsavedChangesDialogOpen,
    startStatusbarResize,
    topologyErrors,
    topologyStatus,
    warningStatusText,
    warningStatusTitle,
    zoomPercentButtonRef
  } = scope;
  // 目录名 = 空间 id（data/workspaces/<id>/），改名只改显示名、id 不动，故两者会分叉 ——
  // 认目录只能靠 id，这里固定显示它。名字放 title（悬浮可见），不占栏宽。
  const currentSpaceName = (Array.isArray(scope.spaces) ? scope.spaces : [])
    .find((space: Space) => space?.id === currentSpaceId)?.name ?? "";
  const hasTopologyErrors = topologyErrors.length > 0;
  const exportModeLabel = FRONTEND_EXPORT_MODE === "frontend" ? "前端" : "后端";
  const currentSpaceIdText = String(currentSpaceId ?? "");
  const spaceTooltip = currentSpaceIdText
    ? `当前工作空间：${currentSpaceName || "—"}（id：${currentSpaceIdText}）。目录名就是 id，点击复制。`
    : `当前工作空间：${currentSpaceName || "—"}（id：—）。目录名就是 id。`;
  const copySpaceId = (event: any) => {
    const id = String(currentSpaceId ?? "");
    if (!id) return;
    const rect = event.currentTarget.getBoundingClientRect();
    navigator.clipboard.writeText(id).then(() => {
      const toast = document.createElement("span");
      toast.className = "id-copy-toast";
      toast.textContent = "已复制";
      toast.style.position = "fixed";
      toast.style.left = `${rect.left + rect.width / 2}px`;
      toast.style.top = `${rect.top - 8}px`;
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 1000);
    });
  };

  return (
    <footer className="bottom-statusbar" aria-label="运行状态" data-ui-module="module.statusbar">
      <StatusTip title="拖拽调整提示信息栏高度">
        <div className="statusbar-resize-handle" role="separator" aria-orientation="horizontal" aria-label="调整提示信息栏高度" onPointerDown={startStatusbarResize}/>
      </StatusTip>
      <StatusTip title={PROJECT_NAME ? `当前启动项目：${PROJECT_NAME}` : "未指定启动项目"}>
        <span className="status-pill status-project">
          项目：{PROJECT_NAME || "--"}
        </span>
      </StatusTip>
      <StatusTip title={`当前文件生成方式：${exportModeLabel}生成。`}>
        <span className="status-pill">
          生成模式：{exportModeLabel}
        </span>
      </StatusTip>
      <StatusTip title="鼠标在画布上的当前坐标。">
        <span className="status-pill">
          坐标 <span ref={mousePositionTextRef}>X:- Y:-</span>
        </span>
      </StatusTip>
      <StatusTip title={() => {
        const zoomText = zoomPercentButtonRef?.current?.textContent?.replace(/^缩放\s*/, "") || `${currentZoomPercent}%`;
        return `当前视图缩放比 ${zoomText}，点击回到 100%`;
      }}>
        <button
          ref={zoomPercentButtonRef}
          type="button"
          className="status-pill status-action"
          aria-label="缩放回到 100%"
          onClick={resetViewportZoom}
        >
          缩放 {currentZoomPercent}%
        </button>
      </StatusTip>
      <StatusTip title={topologyStatus.message}>
        <span className={`status-pill topology-${topologyStatus.state}`}>
          拓扑 {topologyStatus.message}
        </span>
      </StatusTip>
      <StatusTip title={hasTopologyErrors ? `${warningStatusTitle}；点击打开拓扑告警窗口。` : warningStatusTitle}>
        {hasTopologyErrors ? (
          <button
            type="button"
            className="status-pill warning-active status-action status-action-danger"
            onClick={() => setTopologyWarningPanelClosed(false)}
          >
            {warningStatusText}
          </button>
        ) : (
          <span className="status-pill warning-idle">
            {warningStatusText}
          </span>
        )}
      </StatusTip>
      <StatusTip title={() => operationLogRef.current || "—"}>
        <span ref={operationLogStatusRef} className="status-pill status-log">
          日志 {operationLogRef.current}
        </span>
      </StatusTip>
      <StatusTip title={`当前模型中的元件总数：${nodes.length}`}>
        <span className="status-pill">
          <Grid2X2 size={15}/>
          元件 {nodes.length}
        </span>
      </StatusTip>
      <StatusTip title={`当前模型中的联络线总数：${edges.length}`}>
        <span className="status-pill">联络线 {edges.length}</span>
      </StatusTip>
      <StatusTip title={`当前画布已选中的对象数量：${selectedCount}`}>
        <span className="status-pill">选中 {selectedCount}</span>
      </StatusTip>
      <StatusTip title={spaceTooltip}>
        {currentSpaceId ? (
          <button
            type="button"
            className="status-pill status-space status-action"
            aria-label={`复制工作空间 ID：${currentSpaceIdText}`}
            onClick={copySpaceId}
          >
            空间ID
            {/* 间距交给 .status-pill 自己的 gap: 6px，不再叠一层 inline margin */}
            <span className="id-copy-cell">
              {currentSpaceId}
            </span>
          </button>
        ) : (
          <span className="status-pill status-space">
            空间ID
            <span className="id-copy-cell id-copy-cell-empty">—</span>
          </span>
        )}
      </StatusTip>
      {selectedNodeTransformStatus && (
        <StatusTip title={selectedNodeTransformStatus.title}>
          <span className="status-pill status-transform">
            图元 缩放 {selectedNodeTransformStatus.scaleText} 旋转 {selectedNodeTransformStatus.rotationText}
          </span>
        </StatusTip>
      )}
      {saveRequired && (
        <StatusTip title="当前有未保存的修改；点击查看未保存的修改。">
          <button
            type="button"
            className="status-pill status-action status-action-warn"
            onClick={() => setUnsavedChangesDialogOpen(true)}
          >
            未保存
          </button>
        </StatusTip>
      )}
      {mode === "connect" && (
        <StatusTip title="连接模式：选择起点和同类型目标端子，Esc 取消。">
          <strong>{connectSource ? "选择同类型目标端子" : "选择起点端子"}</strong>
        </StatusTip>
      )}
      {mode === "static-draw" && (
        <StatusTip title="静态绘制模式：点击落点，双击或 Enter 完成，Esc 取消。">
          <strong>点击落点，双击或 Enter 完成，Esc 取消</strong>
        </StatusTip>
      )}
    </footer>
  );
}
