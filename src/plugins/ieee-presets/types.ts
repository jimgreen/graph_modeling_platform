// 插件预设数据的公共类型。两个预设（IEEE 39 / IEEE 13）都用对象形式描述，
// 生成器见 scripts/generate-ieee-presets.mjs。
export type PresetCategory = "transmission" | "distribution";

/** 母线（节点）。电压单位 kV，负荷单位 MW / Mvar。 */
export interface PresetBus {
  key: string;
  label: string;
  voltageKv: number;
  loadP?: number;
  loadQ?: number;
  /** 算例自带的地理坐标（已翻成屏幕方向）。有坐标时不再跑分层布局。 */
  x?: number;
  y?: number;
}

/** 发电机 / 等值电源。p/q 单位 MW / Mvar，v 为电压设定值（标幺）。 */
export interface PresetSource {
  bus: string;
  label: string;
  p: number;
  q: number;
  v: number;
  voltageKv?: number;
  pMax?: number;
  qMax?: number;
  qMin?: number;
  substation?: boolean;
}

/**
 * 支路。输电算例用标幺阻抗（r/x/b）与容量 ratingMva；
 * 配网算例用欧姆阻抗（rOhm/xOhm）与长度 lengthFt。
 */
export interface PresetBranch {
  from: string;
  to: string;
  label?: string;
  kind?: "line" | "transformer";
  r?: number;
  x?: number;
  b?: number;
  ratingMva?: number;
  rOhm?: number;
  xOhm?: number;
  lengthFt?: number;
  phases?: number;
  tap?: number;
  shift?: number;
  switch?: boolean;
  fromKv?: number;
  toKv?: number;
  xPercent?: number;
}

/** 单独列出的负荷点（配网算例按相拆分后逐点列出）。 */
export interface PresetLoad {
  bus: string;
  label?: string;
  p: number;
  q: number;
  voltageKv?: number;
  phases?: number;
}

/** 并联电容器 / 电抗器。qMvar 为正表示容性。 */
export interface PresetShunt {
  bus: string;
  label?: string;
  qMvar: number;
  voltageKv?: number;
}

export interface IeeePreset {
  id: string;
  name: string;
  category: PresetCategory;
  description: string;
  source: string;
  baseMva: number;
  branchUnit: "pu" | "ohm";
  buses: PresetBus[];
  sources: PresetSource[];
  branches: PresetBranch[];
  loads?: PresetLoad[];
  shunts?: PresetShunt[];
}

