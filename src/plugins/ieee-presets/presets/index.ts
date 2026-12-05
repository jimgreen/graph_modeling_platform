import type { IeeePreset } from "../types.ts";
import { IEEE13 } from "./ieee13.ts";
import { IEEE34 } from "./ieee34.ts";
import { IEEE39 } from "./ieee39.ts";
import { IEEE118 } from "./ieee118.ts";
import { IEEE123 } from "./ieee123.ts";
import { IEEE300 } from "./ieee300.ts";
import rawIeee8500 from "./ieee8500.json";

export { IEEE13, IEEE34, IEEE39, IEEE118, IEEE123, IEEE300 };

type RawBus = [string, number, number, number];
type RawBranch = [number, number, number, number | null, number | null, number, number, number];
type RawLoad = [number, number, number];
type RawShunt = [number, number];

/**
 * 8500 节点算例单独存成索引压缩的 JSON（450 KB）：直接按对象字面量生成 TS 会超过
 * 编辑器和构建的舒适区间，这里在加载时还原成与其它预设相同的结构。
 * 数组元组依次是：母线 [key, 电压, x, y]、支路 [起点, 终点, 是否变压器, r, x, rOhm, xOhm, 容量]、
 * 负荷 [母线, P, Q]、并联 [母线, Q]。
 */
function decodeIeee8500(raw: typeof rawIeee8500): IeeePreset {
  const buses = (raw.buses as RawBus[]).map(([key, voltageKv, x, y]) => ({
    key,
    label: key,
    voltageKv,
    x,
    y
  }));
  const busByIndex = (index: number) => buses[index]?.key ?? buses[0].key;
  const branches = (raw.branches as RawBranch[]).flatMap(([from, to, isTransformer, r, x, rOhm, xOhm, rating]) => {
    const fromBus = buses[from];
    const toBus = buses[to];
    if (!fromBus || !toBus) return [];
    return [
      {
        from: fromBus.key,
        to: toBus.key,
        kind: isTransformer ? ("transformer" as const) : ("line" as const),
        r: r ?? undefined,
        x: x ?? undefined,
        rOhm,
        xOhm,
        ratingMva: rating > 0 ? rating : undefined,
        fromKv: fromBus.voltageKv,
        toKv: toBus.voltageKv
      }
    ];
  });
  const loads = (raw.loads as RawLoad[]).map(([bus, p, q]) => ({ bus: busByIndex(bus), p, q }));
  const shunts = (raw.shunts as RawShunt[]).map(([bus, qMvar]) => ({
    bus: busByIndex(bus),
    qMvar,
    voltageKv: buses[bus]?.voltageKv
  }));
  // 算例本身没有机组数据，只在最高压的母线上补一个变电站电源，保证图里有平衡节点。
  const substation = buses.reduce((best, bus) => (bus.voltageKv > best.voltageKv ? bus : best), buses[0]);
  return {
    id: raw.id,
    name: raw.name,
    category: "distribution",
    description: raw.description,
    source: raw.source,
    baseMva: 10,
    branchUnit: "ohm",
    buses,
    sources: [{ bus: substation.key, label: "变电站电源", p: 0, q: 0, v: 1, substation: true }],
    branches,
    loads,
    shunts
  };
}

export const IEEE8500: IeeePreset = decodeIeee8500(rawIeee8500);

/** 预设清单。主网在前、配网在后，面板按 category 分 tab。 */
export const IEEE_PRESETS: readonly IeeePreset[] = [
  IEEE39,
  IEEE118,
  IEEE300,
  IEEE13,
  IEEE34,
  IEEE123,
  IEEE8500
];

export function findIeeePreset(id: string): IeeePreset | undefined {
  return IEEE_PRESETS.find((preset) => preset.id === id);
}


