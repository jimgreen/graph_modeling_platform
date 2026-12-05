import { Component, type ErrorInfo, type ReactNode } from "react";
import { Modal } from "antd";
import type { PluginPanelProps } from "./types";

type PluginDescriptor = { manifest: { id: string; name?: string; toolbar?: { label: string } }; host: PluginPanelProps["host"]; renderPanel?: PluginPanelProps extends never ? never : (props: PluginPanelProps) => ReactNode };
class PanelErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(_error: Error, _info: ErrorInfo) {}
  render() { return this.state.error ? <div role="alert">插件面板加载失败：{this.state.error.message}</div> : this.props.children; }
}
export function PluginPanelModal({ plugin, open, scope, onClose }: { plugin?: PluginDescriptor; open: boolean; scope: Record<string, unknown>; onClose: () => void }) {
  const Panel = plugin?.renderPanel;
  return <Modal open={open && Boolean(plugin)} mask={false} wrapClassName="plugin-panel-modal" title={plugin?.manifest.toolbar?.label ?? plugin?.manifest.name ?? plugin?.manifest.id} onCancel={onClose} footer={null}>{plugin ? <PanelErrorBoundary>{Panel ? <Panel host={plugin.host} close={onClose} scope={scope} /> : <div>该插件暂无可配置操作</div>}</PanelErrorBoundary> : null}</Modal>;
}
