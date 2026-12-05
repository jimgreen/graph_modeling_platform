import { useState } from "react";
import { Button, Typography } from "antd";
import type { PluginPanelProps } from "../pluginPanel";

export function TopologyValidationPanel({ host }: PluginPanelProps) {
  const [status, setStatus] = useState("待运行");
  const run = () => {
    const snapshot = host.runtime.getSnapshot() as { nodes?: unknown[]; edges?: unknown[] };
    const results = host.validation.run({ nodes: Array.isArray(snapshot.nodes) ? snapshot.nodes as never[] : [], edges: Array.isArray(snapshot.edges) ? snapshot.edges as never[] : [] });
    setStatus(results.length ? `发现 ${results.length} 个问题` : "校验通过");
  };
  return <div><Typography.Text>拓扑校验插件</Typography.Text><div><Button onClick={run}>运行拓扑校验</Button><Typography.Text style={{ marginLeft: 8 }}>{status}</Typography.Text></div></div>;
}
