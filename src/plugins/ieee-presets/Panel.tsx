import { useState } from "react";
import { Alert, Button, Input, Select, Space, Tabs, Tag, Typography } from "antd";
import { buildPresetGraph } from "./build";
import { IEEE_PRESETS } from "./presets/index.ts";
import { DRAG_TYPE } from "./dragType";
import type { PluginPanelProps } from "../pluginPanel";
import type { IeeePreset } from "./types.ts";

interface SchemeNode {
  id: number | string;
  schemeId?: number;
  name?: string;
  children?: SchemeNode[];
}

export interface IeeePresetsScope {
  schemes?: SchemeNode[];
  activeSchemeKey?: string;
  programmaticCreateBlankProject?: (
    name: string,
    schemeId?: number | string,
    modelType?: string,
    content?: { nodes: unknown[]; edges: unknown[]; canvasWidth?: number; canvasHeight?: number }
  ) => Promise<{ id: string; name: string }>;
  showGlobalMessage?: (message: string, kind?: string) => void;
}

interface SchemeOption {
  value: number;
  rawId: number | string;
  label: string;
}

// schemeId 由宿主归一化：优先数值 schemeId，否则回退 Number(id)。
function collectSchemeOptions(nodes: SchemeNode[] | undefined, depth = 0, out: SchemeOption[] = []): SchemeOption[] {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const named = typeof node?.schemeId === "number" ? node.schemeId : Number(node?.id);
    if (Number.isSafeInteger(named) && named > 0) {
      out.push({ value: named, rawId: node.id, label: `${"　".repeat(depth)}${node.name ?? named}` });
    }
    collectSchemeOptions(node?.children, depth + 1, out);
  }
  return out;
}

function presetSummary(preset: IeeePreset): string {
  const loadCount = preset.loads?.length ?? preset.buses.filter((bus) => bus.loadP || bus.loadQ).length;
  return `${preset.buses.length} 母线 · ${preset.branches.length} 支路 · ${preset.sources.length} 电源 · ${loadCount} 负荷 · ${preset.baseMva} MVA 基准`;
}

type PresetTab = "transmission" | "distribution";

const PRESET_TABS: readonly { key: PresetTab; label: string }[] = [
  { key: "transmission", label: "主网" },
  { key: "distribution", label: "配网" }
];

export function IeeePresetsPanel({ host, close }: PluginPanelProps) {
  const scope = host.runtime.getSnapshot() as IeeePresetsScope;
  const schemeOptions = collectSchemeOptions(scope.schemes);
  const [presetId, setPresetId] = useState(IEEE_PRESETS[0]?.id ?? "");
  const [schemeId, setSchemeId] = useState<number | undefined>(() => {
    const active = schemeOptions.find((option) => String(option.rawId) === String(scope.activeSchemeKey));
    return (active ?? schemeOptions[0])?.value;
  });
  const [modelName, setModelName] = useState("");
  const [tab, setTab] = useState<PresetTab>("transmission");
  const [status, setStatus] = useState<{ kind: "idle" | "busy" | "error" | "done"; text: string }>({ kind: "idle", text: "" });
  const preset = IEEE_PRESETS.find((item) => item.id === presetId) ?? IEEE_PRESETS[0];

  const addToScheme = async () => {
    if (!preset) return;
    if (!scope.programmaticCreateBlankProject) {
      setStatus({ kind: "error", text: "当前环境不支持新建模型。" });
      return;
    }
    const name = modelName.trim() || preset.name;
    setStatus({ kind: "busy", text: `正在把「${preset.name}」建为模型「${name}」…` });
    try {
      const graph = buildPresetGraph(preset);
      const created = await scope.programmaticCreateBlankProject(
        name,
        schemeId,
        preset.category === "transmission" ? "厂站" : "馈线",
        { nodes: graph.nodes, edges: graph.edges, canvasWidth: graph.width, canvasHeight: graph.height }
      );
      setStatus({ kind: "done", text: `已创建模型「${created.name}」。` });
      close();
    } catch (error) {
      setStatus({ kind: "error", text: `创建失败：${error instanceof Error ? error.message : String(error)}` });
    }
  };

  const onDragStart = (event: React.DragEvent<HTMLDivElement>, target: IeeePreset) => {
    event.dataTransfer.setData(DRAG_TYPE, target.id);
    event.dataTransfer.effectAllowed = "copy";
  };

  const renderCard = (item: IeeePreset) => {
    const active = item.id === preset?.id;
    return (
      <div
        key={item.id}
        draggable
        onDragStart={(event) => onDragStart(event, item)}
        onClick={() => {
          setPresetId(item.id);
          setModelName(item.name);
        }}
        style={{
          border: active ? "1px solid #1677ff" : "1px solid #d9d9d9",
          borderRadius: 8,
          padding: 10,
          cursor: "grab"
        }}
      >
        <Space size={6} wrap>
          <Typography.Text strong>{item.name}</Typography.Text>
          <Tag>{item.category === "transmission" ? "主网" : "配网"}</Tag>
        </Space>
        <Typography.Paragraph style={{ marginBottom: 4, fontSize: 12 }} type="secondary">
          {item.description}
        </Typography.Paragraph>
        <Typography.Text style={{ fontSize: 12 }}>{presetSummary(item)}</Typography.Text>
        <div>
          <Typography.Text style={{ fontSize: 12 }} type="secondary">
            数据来源：{item.source}
          </Typography.Text>
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <Typography.Text type="secondary">
        选择预设后可直接新建为方案下的模型；也可把预设卡片拖到画布上作为模板放置。
      </Typography.Text>
      <Tabs
        size="small"
        activeKey={tab}
        onChange={(key) => setTab(key as PresetTab)}
        items={PRESET_TABS.map(({ key, label }) => ({
          key,
          label,
          children: (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 8 }}>
              {IEEE_PRESETS.filter((item) => item.category === key).map(renderCard)}
            </div>
          )
        }))}
      />
      <Space wrap>
        <span>方案</span>
        <Select
          style={{ minWidth: 180 }}
          placeholder="选择方案"
          value={schemeId}
          onChange={setSchemeId}
          options={schemeOptions.map((option) => ({ value: option.value, label: option.label }))}
        />
        <span>模型名称</span>
        <Input
          style={{ width: 220 }}
          value={modelName}
          placeholder={preset?.name}
          onChange={(event) => setModelName(event.target.value)}
        />
        <Button type="primary" onClick={addToScheme} disabled={status.kind === "busy"}>
          添加到方案
        </Button>
      </Space>
      {status.kind === "error" ? <Alert type="error" showIcon title={status.text} /> : null}
      {status.kind === "done" ? <Alert type="success" showIcon title={status.text} /> : null}
      {status.kind === "busy" ? <Alert type="info" showIcon title={status.text} /> : null}
      {status.kind === "idle" ? (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          提示：拖拽卡片到画布时面板不遮挡落点，放下即按模板生成。
        </Typography.Text>
      ) : null}
    </div>
  );
}

