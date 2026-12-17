import {
  DEVICE_LIBRARY,
  ELEMENT_TREE_COMPONENT_LIBRARY_LABELS,
  calculateNodeVisualBounds,
  createNodeFromTemplate,
  type DeviceTemplate,
  type Edge,
  type ModelNode
} from "../../model";

export const ALL_ELEMENTS_GRID_GAP = 80;
export const ALL_ELEMENTS_MARGIN = 220;

export type AllElementsTemplateItem = {
  kind: string;
  label: string;
  template: DeviceTemplate;
};

export type AllElementsComponent = {
  key: string;
  section: string;
  label: string;
  templates: AllElementsTemplateItem[];
};

export type AllElementsCategory = {
  name: string;
  components: AllElementsComponent[];
};

export type AllElementsHierarchy = {
  categories: AllElementsCategory[];
};

export function allElementsComponentKey(categoryName: string, section: string): string {
  return `${categoryName}::${section}`;
}

export function allElementsTemplateKey(categoryName: string, section: string, kind: string): string {
  return `${categoryName}::${section}::${kind}`;
}

export type AllElementsTemplateEntry = {
  key: string;
  category: string;
  component: string;
  kind: string;
  label: string;
  template: DeviceTemplate;
};

export type AllElementsGraph = {
  nodes: ModelNode[];
  edges: Edge[];
  width: number;
  height: number;
};

type Box = { left: number; right: number; top: number; bottom: number };
type MeasuredEntry = {
  node: ModelNode;
  box: Box;
  width: number;
  height: number;
};

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function templateCategory(template: DeviceTemplate): string {
  const category = String(template.categoryLibrary ?? "").trim();
  return category || "未分类";
}

function templateSection(template: DeviceTemplate): string {
  const raw =
    template.params?.component_type ??
    template.params?.componentLibrary ??
    template.params?.componentType ??
    "";
  return String(raw).trim() || "其他";
}

function componentLabel(section: string): string {
  return ELEMENT_TREE_COMPONENT_LIBRARY_LABELS[section] ?? section;
}

export function buildAllElementsHierarchy(scope: {
  libraryTemplates?: unknown;
  categoryLibraries?: unknown;
}): AllElementsHierarchy {
  const templates: DeviceTemplate[] =
    Array.isArray(scope.libraryTemplates) && scope.libraryTemplates.length > 0
      ? (scope.libraryTemplates as DeviceTemplate[])
      : DEVICE_LIBRARY;
  const categoryOrder: string[] = Array.isArray(scope.categoryLibraries)
    ? scope.categoryLibraries
        .map((name: unknown) => String(name ?? "").trim())
        .filter(Boolean)
    : [];
  const categoryNames = new Set(categoryOrder);
  for (const template of templates) {
    categoryNames.add(templateCategory(template));
  }
  const categories: AllElementsCategory[] = [];
  for (const name of categoryNames) {
    const categoryTemplates = templates.filter(
      (template) => templateCategory(template) === name
    );
    if (categoryTemplates.length === 0) {
      continue;
    }
    const bySection = new Map<string, AllElementsTemplateItem[]>();
    for (const template of categoryTemplates) {
      const section = templateSection(template);
      const items = bySection.get(section) ?? [];
      items.push({
        kind: template.kind,
        label: template.label || template.kind,
        template
      });
      bySection.set(section, items);
    }
    categories.push({
      name,
      components: Array.from(bySection.entries()).map(([section, items]) => ({
        key: allElementsComponentKey(name, section),
        section,
        label: componentLabel(section),
        templates: items
      }))
    });
  }
  return { categories };
}

export function allElementsTemplateEntries(
  hierarchy: AllElementsHierarchy
): AllElementsTemplateEntry[] {
  const entries: AllElementsTemplateEntry[] = [];
  for (const category of hierarchy.categories) {
    for (const component of category.components) {
      for (const entry of component.templates) {
        entries.push({
          key: allElementsTemplateKey(category.name, component.section, entry.kind),
          category: category.name,
          component: component.section,
          kind: entry.kind,
          label: entry.label,
          template: entry.template
        });
      }
    }
  }
  return entries;
}

/*
 * 生成网格模型：用 calculateNodeVisualBounds 量出节点本体、路由条和标签的实际范围，
 * 再按行列最大尺寸留白。节点坐标是中心，视觉包围盒对齐到各自单元格中心。
 */
export function buildAllElementsGraph(
  templates: readonly DeviceTemplate[]
): AllElementsGraph {
  if (templates.length === 0) {
    return { nodes: [], edges: [], width: 0, height: 0 };
  }

  const columns = Math.max(1, Math.ceil(Math.sqrt(templates.length)));
  const measured: MeasuredEntry[] = templates.map((template, index) => {
    const node = createNodeFromTemplate(template, { x: 0, y: 0 });
    node.id = `all-elements-${index + 1}`;
    node.nodeNumber = String(index + 1);
    const box = calculateNodeVisualBounds(node, 0, { x: 0, y: 0 });
    return {
      node,
      box,
      width: Math.max(1, box.right - box.left),
      height: Math.max(1, box.bottom - box.top)
    };
  });
  const rows = Math.ceil(measured.length / columns);
  const colWidths = Array.from({ length: columns }, () => 0);
  const rowHeights = Array.from({ length: rows }, () => 0);
  measured.forEach((entry, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    colWidths[col] = Math.max(colWidths[col], entry.width);
    rowHeights[row] = Math.max(rowHeights[row], entry.height);
  });

  const colLefts: number[] = [];
  let cursorX = ALL_ELEMENTS_MARGIN;
  for (const width of colWidths) {
    colLefts.push(cursorX);
    cursorX += width + ALL_ELEMENTS_GRID_GAP;
  }
  const rowTops: number[] = [];
  let cursorY = ALL_ELEMENTS_MARGIN;
  for (const height of rowHeights) {
    rowTops.push(cursorY);
    cursorY += height + ALL_ELEMENTS_GRID_GAP;
  }

  const nodes = measured.map((entry, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const visualLeft = colLefts[col] + (colWidths[col] - entry.width) / 2;
    const visualTop = rowTops[row] + (rowHeights[row] - entry.height) / 2;
    return {
      ...entry.node,
      position: {
        x: round(visualLeft - entry.box.left),
        y: round(visualTop - entry.box.top)
      }
    };
  });

  return {
    nodes,
    edges: [],
    width: Math.ceil(cursorX - ALL_ELEMENTS_GRID_GAP + ALL_ELEMENTS_MARGIN),
    height: Math.ceil(cursorY - ALL_ELEMENTS_GRID_GAP + ALL_ELEMENTS_MARGIN)
  };
}
