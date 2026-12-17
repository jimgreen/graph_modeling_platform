import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Input, Select, Space, Tree, Typography } from "antd";
import { Check, Folder, Layers2 } from "lucide-react";
import type { PluginPanelProps } from "../pluginPanel";
import { MemoDeviceGlyph } from "../../DeviceGlyph";
import {
  DEFAULT_COLOR_PALETTE,
  type ColorPalette
} from "../../model";
import { buildDeviceLibraryPreview } from "../../deviceLibraryPreview";
import { collectSchemeOptions, type SchemeNode } from "../schemeOptions";
import {
  allElementsTemplateEntries,
  allElementsComponentKey,
  allElementsTemplateKey,
  buildAllElementsGraph,
  buildAllElementsHierarchy,
  type AllElementsCategory,
  type AllElementsComponent
} from "./build";

interface AllElementsScope {
  schemes?: SchemeNode[];
  activeSchemeKey?: string;
  programmaticCreateBlankProject?: (
    name: string,
    schemeId?: number | string,
    modelType?: string,
    content?: {
      nodes: unknown[];
      edges: unknown[];
      canvasWidth?: number;
      canvasHeight?: number;
    }
  ) => Promise<{ id: string; name: string }>;
  categoryLibraries?: string[];
  groupedCategoryLibraryByComponentLibrary?: Record<string, unknown>;
  customComponentLibraries?: unknown[];
  libraryTreeOrder?: unknown;
  libraryTemplates?: unknown[];
  colorDisplayMode?: "energy" | "voltage";
  colorPalette?: ColorPalette;
  themeMode?: "light" | "dark";
}

export function AllElementsPanel({ host, close }: PluginPanelProps) {
  const scope = host.runtime.getSnapshot() as AllElementsScope;
  const colorDisplayMode = scope.colorDisplayMode === "voltage" ? "voltage" : "energy";
  const colorPalette = scope.colorPalette ?? DEFAULT_COLOR_PALETTE;
  const themeMode = scope.themeMode === "dark" ? "dark" : "light";
  const hierarchy = useMemo(
    () => buildAllElementsHierarchy(scope),
    [
      scope.categoryLibraries,
      scope.groupedCategoryLibraryByComponentLibrary,
      scope.customComponentLibraries,
      scope.libraryTreeOrder,
      scope.libraryTemplates
    ]
  );
  const entries = useMemo(() => allElementsTemplateEntries(hierarchy), [hierarchy]);
  const allKeys = useMemo(() => entries.map((entry) => entry.key), [entries]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set(allKeys));
  const knownKeysRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (knownKeysRef.current === null) {
      knownKeysRef.current = new Set(allKeys);
      return;
    }
    const added = allKeys.filter((key) => !knownKeysRef.current?.has(key));
    knownKeysRef.current = new Set(allKeys);
    if (added.length > 0) {
      setSelectedKeys((current) => new Set([...current, ...added]));
    }
  }, [allKeys]);

  const [expandedKeys, setExpandedKeys] = useState<string[]>(() =>
    hierarchy.categories.map((category) => `category:${category.name}`)
  );
  const [selectedCategoryName, setSelectedCategoryName] = useState(
    () => hierarchy.categories[0]?.name ?? ""
  );
  const [selectedComponentKey, setSelectedComponentKey] = useState("");
  const categoryByName = useMemo(
    () => new Map(hierarchy.categories.map((category) => [category.name, category])),
    [hierarchy.categories]
  );
  const componentByKey = useMemo(() => {
    const result = new Map<
      string,
      { category: AllElementsCategory; component: AllElementsComponent }
    >();
    for (const category of hierarchy.categories) {
      for (const component of category.components) {
        result.set(allElementsComponentKey(category.name, component.section), {
          category,
          component
        });
      }
    }
    return result;
  }, [hierarchy.categories]);
  useEffect(() => {
    if (!categoryByName.has(selectedCategoryName)) {
      setSelectedCategoryName(hierarchy.categories[0]?.name ?? "");
    }
    if (selectedComponentKey && !componentByKey.has(selectedComponentKey)) {
      setSelectedComponentKey("");
    }
  }, [categoryByName, componentByKey, hierarchy.categories, selectedCategoryName, selectedComponentKey]);

  const selectedCount = useMemo(
    () => entries.filter((entry) => selectedKeys.has(entry.key)).length,
    [entries, selectedKeys]
  );
  const selectedCategory = categoryByName.get(selectedCategoryName) ?? hierarchy.categories[0];
  const selectedComponentInfo = selectedComponentKey
    ? componentByKey.get(selectedComponentKey)
    : undefined;
  const displayGroups = selectedComponentInfo
    ? [{ category: selectedComponentInfo.category, component: selectedComponentInfo.component }]
    : selectedCategory
      ? selectedCategory.components.map((component) => ({
          category: selectedCategory,
          component
        }))
      : [];

  const templateKeysForComponent = (
    categoryName: string,
    component: AllElementsComponent
  ) =>
    component.templates.map((entry) =>
      allElementsTemplateKey(categoryName, component.section, entry.kind)
    );
  const templateKeysForCategory = (category: AllElementsCategory) =>
    category.components.flatMap((component) =>
      templateKeysForComponent(category.name, component)
    );
  const setKeys = (keys: readonly string[], selected: boolean) => {
    setSelectedKeys((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (selected) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const treeData = hierarchy.categories.map((category) => ({
    key: `category:${category.name}`,
    title: (
      <span className="device-library-tree-title device-library-tree-category-title">
        <Folder size={14} aria-hidden="true" />
        <input
          type="checkbox"
          checked={
            templateKeysForCategory(category).length > 0 &&
            templateKeysForCategory(category).every((key) => selectedKeys.has(key))
          }
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => setKeys(templateKeysForCategory(category), event.target.checked)}
          aria-label={`选择${category.name}`}
        />
        <strong className="device-library-display-label">{category.name}</strong>
        <span className="device-library-display-count">{category.components.length}</span>
      </span>
    ),
    children: category.components.map((component) => {
      const componentKey = allElementsComponentKey(category.name, component.section);
      const keys = templateKeysForComponent(category.name, component);
      return {
        key: `component:${componentKey}`,
        isLeaf: true,
        title: (
          <span className="device-library-tree-title">
            <Layers2 size={14} aria-hidden="true" />
            <input
              type="checkbox"
              checked={keys.length > 0 && keys.every((key) => selectedKeys.has(key))}
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => setKeys(keys, event.target.checked)}
              aria-label={`选择${component.label}`}
            />
            <span className="device-library-display-label">{component.label}</span>
            <span className="device-library-display-count">{component.templates.length}</span>
          </span>
        )
      };
    })
  }));

  const schemeOptions = collectSchemeOptions(scope.schemes);
  const [schemeId, setSchemeId] = useState<number | undefined>(() => {
    const active = schemeOptions.find(
      (option) => String(option.rawId) === String(scope.activeSchemeKey)
    );
    return (active ?? schemeOptions[0])?.value;
  });
  const [modelName, setModelName] = useState("全部图元");
  const [status, setStatus] = useState<{
    kind: "idle" | "busy" | "error" | "done";
    text: string;
  }>({ kind: "idle", text: "" });

  const addToScheme = async () => {
    if (!scope.programmaticCreateBlankProject) {
      setStatus({ kind: "error", text: "当前环境不支持新建模型。" });
      return;
    }
    if (selectedCount === 0) {
      setStatus({ kind: "error", text: "请至少选择一个图元。" });
      return;
    }
    const name = modelName.trim() || "全部图元";
    setStatus({
      kind: "busy",
      text: `正在生成包含 ${selectedCount} 个图元的模型「${name}」…`
    });
    try {
      const selectedTemplates = entries
        .filter((entry) => selectedKeys.has(entry.key))
        .map((entry) => entry.template);
      const graph = buildAllElementsGraph(selectedTemplates);
      const created = await scope.programmaticCreateBlankProject(name, schemeId, "其他", {
        nodes: graph.nodes,
        edges: graph.edges,
        canvasWidth: graph.width,
        canvasHeight: graph.height
      });
      setStatus({
        kind: "done",
        text: `已创建模型「${created.name}」，包含 ${graph.nodes.length} 个图元。`
      });
      close();
    } catch (error) {
      setStatus({
        kind: "error",
        text: `创建失败：${error instanceof Error ? error.message : String(error)}`
      });
    }
  };

  const paneTitle = selectedComponentInfo
    ? `${selectedComponentInfo.category.name} / ${selectedComponentInfo.component.label}`
    : selectedCategory
      ? `${selectedCategory.name} / 全部图元`
      : "选择一个分类库或类";

  return (
    <div
      className="device-library-display-dialog all-elements-panel"
      style={{ maxHeight: "none" }}
    >
      <p className="device-library-display-intro">
        勾选要包含的图元（分类、组件或单个图元），生成后按网格自动排列；默认全选。
      </p>
      <div className="device-library-display-toolbar">
        <Button size="small" onClick={() => setSelectedKeys(new Set(allKeys))}>
          全选
        </Button>
        <Button size="small" onClick={() => setSelectedKeys(new Set())}>
          清空
        </Button>
        <span>
          已选 {selectedCount} / {entries.length} 个图元
        </span>
      </div>
      <div
        className="device-library-display-columns"
        style={{ height: "min(52vh, 520px)" }}
      >
        <section
          className="device-library-display-pane device-library-display-navigation"
          aria-label="分类库和组件库"
        >
          <header className="device-library-display-pane-title">分类库 / 类</header>
          <div className="device-library-display-tree device-library-ant-tree">
            <Tree
              treeData={treeData}
              blockNode
              showLine
              selectable
              expandedKeys={expandedKeys}
              onExpand={(keys) => setExpandedKeys(keys.map(String))}
              selectedKeys={
                selectedComponentKey
                  ? [`component:${selectedComponentKey}`]
                  : selectedCategory
                    ? [`category:${selectedCategory.name}`]
                    : []
              }
              onSelect={(keys) => {
                const key = String(keys[0] ?? "");
                if (key.startsWith("component:")) {
                  const value = key.slice(10);
                  setSelectedComponentKey(value);
                  setSelectedCategoryName(componentByKey.get(value)?.category.name ?? "");
                } else if (key.startsWith("category:")) {
                  setSelectedComponentKey("");
                  setSelectedCategoryName(key.slice(9));
                }
              }}
            />
          </div>
        </section>
        <section
          className="device-library-display-pane device-library-display-devices"
          aria-label="具体图元"
        >
          <header className="device-library-display-pane-title">{paneTitle}</header>
          <div className="device-library-display-tree device-library-display-device-groups">
            {displayGroups.length > 0 ? (
              displayGroups.map(({ category, component }) => {
                const componentKey = allElementsComponentKey(category.name, component.section);
                return (
                  <section className="device-library-display-device-group" key={componentKey}>
                    <header className="device-library-display-device-group-title">
                      <Layers2 size={14} aria-hidden="true" />
                      <strong>{component.label}</strong>
                      <span>{component.templates.length}</span>
                    </header>
                    <div className="device-library-display-device-grid">
                      {component.templates.map((entry) => {
                        const key = allElementsTemplateKey(
                          category.name,
                          component.section,
                          entry.kind
                        );
                        const isSelected = selectedKeys.has(key);
                        const preview = buildDeviceLibraryPreview(entry.template);
                        return (
                          <label
                            className={`device-library-display-device-row${isSelected ? " selected" : ""}`}
                            key={key}
                          >
                            <input
                              className="device-library-display-card-checkbox"
                              type="checkbox"
                              checked={isSelected}
                              onChange={(event) => setKeys([key], event.target.checked)}
                              aria-label={`选择${entry.label}`}
                            />
                            <span
                              className={`device-library-card-selection-corner${isSelected ? " is-visible" : " is-hidden"}`}
                              aria-hidden="true"
                            >
                              {isSelected ? <Check size={12} strokeWidth={3} /> : null}
                            </span>
                            <span className="device-library-display-icon" aria-hidden="true">
                              <svg viewBox="-60 -45 120 90" focusable="false">
                                <g transform={`scale(${preview.scale})`}>
                                  <MemoDeviceGlyph
                                    node={preview.node}
                                    miniature={preview.miniature}
                                    mode="geometry"
                                    colorDisplayMode={colorDisplayMode}
                                    colorPalette={colorPalette}
                                    themeMode={themeMode}
                                  />
                                </g>
                              </svg>
                            </span>
                            <span
                              className="device-library-display-device-name"
                              title={entry.label || entry.kind}
                            >
                              {entry.label || entry.kind}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </section>
                );
              })
            ) : (
              <div className="device-library-display-empty">
                请在左侧选择一个分类库或类。
              </div>
            )}
          </div>
        </section>
      </div>
      <Space wrap>
        <span>方案</span>
        <Select
          style={{ minWidth: 180 }}
          placeholder="选择方案"
          value={schemeId}
          onChange={setSchemeId}
          options={schemeOptions.map((option) => ({
            value: option.value,
            label: option.label
          }))}
        />
        <span>模型名称</span>
        <Input
          style={{ width: 220 }}
          value={modelName}
          placeholder="全部图元"
          onChange={(event) => setModelName(event.target.value)}
        />
        <Button
          type="primary"
          onClick={() => void addToScheme()}
          disabled={status.kind === "busy" || selectedCount === 0}
        >
          生成模型
        </Button>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          共 {selectedCount} 个图元
        </Typography.Text>
      </Space>
      {status.kind === "error" ? <Alert type="error" showIcon title={status.text} /> : null}
      {status.kind === "done" ? <Alert type="success" showIcon title={status.text} /> : null}
      {status.kind === "busy" ? <Alert type="info" showIcon title={status.text} /> : null}
    </div>
  );
}
