export interface SchemeNode {
  id: number | string;
  schemeId?: number;
  name?: string;
  children?: SchemeNode[];
}

interface SchemeOption {
  value: number;
  rawId: number | string;
  label: string;
}

// schemeId 由宿主归一化：优先数值 schemeId，否则回退 Number(id)。
export function collectSchemeOptions(nodes: SchemeNode[] | undefined, depth = 0, out: SchemeOption[] = []): SchemeOption[] {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const named = typeof node?.schemeId === "number" ? node.schemeId : Number(node?.id);
    if (Number.isSafeInteger(named) && named > 0) {
      out.push({ value: named, rawId: node.id, label: `${"　".repeat(depth)}${node.name ?? named}` });
    }
    collectSchemeOptions(node?.children, depth + 1, out);
  }
  return out;
}
