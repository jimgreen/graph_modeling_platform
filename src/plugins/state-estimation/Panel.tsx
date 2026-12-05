import { useState } from "react";
import { Button, Space, Typography } from "antd";
import type { PluginPanelProps } from "../pluginPanel";
import { runStateEstimation } from "./api";

export function StateEstimationPanel({ host }: PluginPanelProps) {
  const [status, setStatus] = useState("待运行");
  const run = async () => {
    const scope = host.runtime.getSnapshot() as { generateStateEstimationEFile?: () => Promise<Uint8Array>; stateEstimationEndpoint?: string; applyStateEstimation?: (meters: ReadonlyArray<{ id: string; value: number }>) => void };
    if (!scope.generateStateEstimationEFile) { setStatus("当前模型未提供 E 文件生成能力"); return; }
    setStatus("运行中");
    try {
      const result = await runStateEstimation(fetch, scope.stateEstimationEndpoint ?? "http://127.0.0.1:8000/api/analyze", await scope.generateStateEstimationEFile(), host.signal);
      scope.applyStateEstimation?.(result.meters.map(({ id, value }) => ({ id, value })));
      setStatus(`完成：${result.meters.length} 条量测`);
    } catch (error) {
      setStatus(`失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };
  return <Space direction="vertical"><Typography.Text>状态估计插件</Typography.Text><Button onClick={() => void run()}>状态估计计算</Button><Typography.Text>{status}</Typography.Text></Space>;
}
