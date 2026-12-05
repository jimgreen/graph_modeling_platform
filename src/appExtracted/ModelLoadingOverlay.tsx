// 切换模型时的画布加载遮罩。
//
// 只铺满画布区域，不盖两侧面板与顶栏：切模型期间用户仍能点其它模型 —— 那会自增加载令牌，
// 上一次加载在下一个检查点立刻作废，新模型从头加载（而不是排队等旧模型加载完）。
// 「取消」回到切换前的模型（modelLoadPreviousRef 记录的目标）。
interface LoadingModelState {
  projectId?: string;
  name?: string;
  progress?: number;
  restoring?: boolean;
  phase?: "prepare" | "commit";
}

interface ModelLoadingOverlayScope {
  loadingModel?: LoadingModelState | null;
  cancelProjectLoad?: () => void;
}

const PHASE_TITLES: Record<string, string> = {
  prepare: "正在加载模型",
  commit: "正在渲染模型"
};

export function ModelLoadingOverlay({ scope }: { scope: ModelLoadingOverlayScope }) {
  const loading = (scope.loadingModel as LoadingModelState | null) ?? null;
  if (!loading) {
    return null;
  }
  const progress = Math.max(0, Math.min(100, Math.round(Number(loading.progress ?? 0))));
  const committing = loading.phase === "commit";
  const finished = !committing && progress >= 100;
  const title = committing
    ? PHASE_TITLES.commit
    : finished
      ? "模型已加载"
      : loading.restoring
        ? "正在恢复模型"
        : PHASE_TITLES.prepare;
  return (
    <div
      className="model-loading-overlay"
      role="status"
      aria-live="polite"
      aria-busy={finished ? "false" : "true"}
      data-ui-content="module.canvas.modelLoadingOverlay"
    >
      <div className="model-loading-card">
        <span className="model-loading-spinner" aria-hidden="true" />
        <strong className="model-loading-title">{title}</strong>
        <span className="model-loading-name">{loading.name || "未命名模型"}</span>
        <div className="model-loading-progress" aria-hidden="true">
          <i style={{ width: `${Math.max(progress, 4)}%` }} />
        </div>
        <span className="model-loading-percent">{progress}%</span>
        {!finished && !committing && !loading.restoring && (
          <button type="button" className="model-loading-cancel" onClick={() => scope.cancelProjectLoad?.()}>
            取消
          </button>
        )}
        {committing ? (
          <span className="model-loading-hint">图元较多，渲染期间画布短暂不响应</span>
        ) : (
          !finished && <span className="model-loading-hint">大模型需要几秒，也可直接点其它模型切换</span>
        )}
      </div>
    </div>
  );
}
