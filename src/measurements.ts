import {
  DEFAULT_DEVICE_LABEL_FONT_SIZE,
  describeContainerTerminalAssociations,
  resolveEffectiveTemplateParameterDefinitions,
  gatewayBoundMemberId,
  inferESection,
  isContainerKind,
  templateDerivedComponentLibraryInfo,
  type DeviceParameterDefinition,
  type DeviceTemplate,
  type ModelNode
} from "./model.ts";
import { finiteNumber, degreesToRadians } from "./formatUtils.ts";
import { clampNumber } from "./canvasViewport.ts";
import { createMeasurementFieldParameterDefinition } from "./measurementDefinitionTypes.ts";
import { numericNodeParam } from "./nodeLabelUtils.ts";

export type MeasurementValueType = "number" | "string" | "boolean";
export type MeasurementQuality = "good" | "bad" | "stale" | "missing";
export type MeasurementGroupAnchor = "top" | "bottom" | "left" | "right" | "custom";
export type MeasurementGroupLayout = "vertical" | "horizontal" | "grid";
export type MeasurementFontWeight = "400" | "500" | "700";
export type MeasurementFontStyle = "normal" | "italic";
export type MeasurementTextDecoration = "none" | "underline";
export type MeasurementGroupBorderStyle = "none" | "solid" | "dashed" | "dotted";

export type MeasurementGroupDefaults = {
  backgroundColor: string;
  borderColor: string;
  borderStyle: MeasurementGroupBorderStyle;
  borderWidth: number;
};

export type MeasurementStyleOverride = {
  color?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: MeasurementFontWeight;
  fontStyle?: MeasurementFontStyle;
  textDecoration?: MeasurementTextDecoration;
};

export type MeasurementTypeDefinition = {
  id: string;
  key: string;
  name: string;
  shortLabel: string;
  defaultUnit: string;
  valueType: MeasurementValueType;
  defaultDecimals: number;
  defaultFormat?: string;
  defaultValue: number;
  defaultColor: string;
  defaultFontFamily: string;
  defaultFontSize: number;
  defaultFontWeight: MeasurementFontWeight;
  defaultVisible: boolean;
};

export type DeviceMeasurementProfileItem = {
  name?: string;
  measurementTypeId: string;
  position?: string;
  associatedField?: string;
  role?: string;
  defaultVisible?: boolean;
  labelOverride?: string;
  unitOverride?: string;
  formatOverride?: string;
  decimalsOverride?: number;
  defaultValue?: number;
  styleOverride?: MeasurementStyleOverride;
};

export type DeviceMeasurementProfile = {
  deviceKind: string;
  items: DeviceMeasurementProfileItem[];
};

export type MeasurementProfilePositionDefinition = {
  value: string;
  label: string;
  deviceModel?: string;
  parameterDefinitions: readonly DeviceParameterDefinition[];
};

export type MaterializedMeasurementFieldAddition = {
  position: string;
  deviceKind?: string;
  field: string;
  definition: DeviceParameterDefinition;
};

export function materializeNewMeasurementDefinitionFields(options: {
  previousItems?: readonly DeviceMeasurementProfileItem[];
  nextItems: readonly DeviceMeasurementProfileItem[];
  measurementTypes?: readonly MeasurementTypeDefinition[];
  parameterDefinitions: readonly DeviceParameterDefinition[];
  positionDefinitions?: readonly MeasurementProfilePositionDefinition[];
  materializeDeviceFields?: boolean;
}): {
  parameterDefinitions: DeviceParameterDefinition[];
  positionDefinitions: MeasurementProfilePositionDefinition[];
  additions: MaterializedMeasurementFieldAddition[];
} {
  const positionDefinitions = (options.positionDefinitions?.length
    ? options.positionDefinitions
    : [{ value: "device", label: "设备本体", parameterDefinitions: options.parameterDefinitions }]
  ).map((position) => ({ ...position, parameterDefinitions: [...position.parameterDefinitions] }));
  const positionByValue = new Map(positionDefinitions.map((position) => [position.value, position]));
  const previousReferences = new Set((options.previousItems ?? []).flatMap((item) => {
    const field = String(item.associatedField ?? "").trim().toLowerCase();
    return field ? [`${String(item.position ?? "device").trim() || "device"}\u0000${field}`] : [];
  }));
  const typeById = new Map((options.measurementTypes ?? []).map((type) => [type.id, type]));
  const additions: MaterializedMeasurementFieldAddition[] = [];
  const addedReferences = new Set<string>();

  for (const item of options.nextItems) {
    const position = String(item.position ?? "device").trim() || "device";
    if (position === "device" && options.materializeDeviceFields === false) continue;
    const field = String(item.associatedField ?? "").trim();
    if (!field) continue;
    const referenceKey = `${position}\u0000${field.toLowerCase()}`;
    if (previousReferences.has(referenceKey) || addedReferences.has(referenceKey)) continue;
    const target = positionByValue.get(position);
    if (!target || target.parameterDefinitions.some((definition) => measurementParameterDefinitionKey(definition) === field.toLowerCase())) {
      continue;
    }
    const measurementType = typeById.get(item.measurementTypeId);
    const definition = createMeasurementFieldParameterDefinition(field, {
      cnName: item.name || measurementType?.name,
      valueType: measurementType?.valueType === "string" || measurementType?.valueType === "boolean" ? "string" : "float"
    });
    if (!definition) continue;
    const addition = { position, deviceKind: target.deviceModel, field: definition.enName, definition };
    target.parameterDefinitions = [...target.parameterDefinitions, definition];
    additions.push(addition);
    addedReferences.add(referenceKey);
  }

  const bodyDefinitions = positionByValue.get("device")?.parameterDefinitions ?? [...options.parameterDefinitions];
  return { parameterDefinitions: [...bodyDefinitions], positionDefinitions, additions };
}

export type MeasurementProfilePositionSource = Pick<DeviceTemplate, "kind" | "terminalCount"> &
  Partial<Pick<DeviceTemplate,
    | "label"
    | "categoryLibrary"
    | "size"
    | "params"
    | "terminalType"
    | "terminalTypes"
    | "terminalLabels"
    | "terminalRoles"
    | "terminalAssociations"
    | "isContainer"
    | "parameterDefinitions"
    // 函数内部会把 source 断言成 DeviceTemplate 再交给 resolveEffectiveTemplateParameterDefinitions，
    // 而后者要读 template.isDerivedComponentLibrary 决定是否走派生元件的继承规则。
    // 调用方（appRenderBatch / appView 的自定义元件草稿）确实会传这个字段，此前类型里没列，
    // 被 @ts-nocheck 一起遮住了。
    | "isDerivedComponentLibrary"
    | "derivedFromComponentLibrary"
    | "derivedComponentLibrary"
    | "derivedComponentLibraryLabel"
  >>;

function measurementParameterDefinitionKey(definition: Pick<DeviceParameterDefinition, "enName">) {
  return String(definition.enName ?? "").trim().toLowerCase();
}

function mergeMeasurementParameterDefinitions(
  ...definitionGroups: readonly (readonly DeviceParameterDefinition[] | undefined)[]
): DeviceParameterDefinition[] {
  const seen = new Set<string>();
  const merged: DeviceParameterDefinition[] = [];
  for (const definitions of definitionGroups) {
    for (const definition of definitions ?? []) {
      const key = measurementParameterDefinitionKey(definition);
      if (!key || seen.has(key)) {
        continue;
      }
      seen.add(key);
      merged.push(definition);
    }
  }
  return merged;
}

const ASSOCIATED_RUNTIME_MEASUREMENT_FIELDS: Record<string, readonly DeviceParameterDefinition[]> = {
  ACLoad: [
    { cnName: "有功值", enName: "p", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "无功值", enName: "q", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "电压值", enName: "u", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "电流值", enName: "i", valueType: "float", typicalValue: "0", readonly: true }
  ],
  DCLoad: [
    { cnName: "有功值", enName: "p", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "电压值", enName: "u", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "电流值", enName: "i", valueType: "float", typicalValue: "0", readonly: true }
  ],
  ACGenerator: [
    { cnName: "有功值", enName: "p", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "无功值", enName: "q", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "电压值", enName: "u", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "电流值", enName: "i", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "频率值", enName: "f", valueType: "float", typicalValue: "0", readonly: true }
  ],
  DCGenerator: [
    { cnName: "有功值", enName: "p", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "电压值", enName: "u", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "电流值", enName: "i", valueType: "float", typicalValue: "0", readonly: true }
  ],
  HydroSource: [
    { cnName: "压力值", enName: "pressure", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "流量值", enName: "flow", valueType: "float", typicalValue: "0", readonly: true }
  ],
  HydroLoad: [
    { cnName: "压力值", enName: "pressure", valueType: "float", typicalValue: "0", readonly: true },
    { cnName: "流量值", enName: "flow", valueType: "float", typicalValue: "0", readonly: true }
  ]
};

function derivedBaseTemplateForMeasurementSource(
  source: MeasurementProfilePositionSource,
  libraryTemplates: readonly DeviceTemplate[] = []
) {
  const derivedInfo = templateDerivedComponentLibraryInfo({ ...source, params: source.params ?? {} });
  if (!derivedInfo) {
    return undefined;
  }
  const baseLibraryKey = String(derivedInfo.baseComponentLibrary ?? "").trim().toLowerCase();
  if (!baseLibraryKey) {
    return undefined;
  }
  return libraryTemplates.find((template) =>
    !templateDerivedComponentLibraryInfo(template) &&
    String(inferESection(template.kind, template.params ?? {})).trim().toLowerCase() === baseLibraryKey
  );
}

export function buildMeasurementProfilePositionDefinitions(options: {
  source: MeasurementProfilePositionSource;
  parameterDefinitions?: readonly DeviceParameterDefinition[];
  libraryTemplates?: readonly DeviceTemplate[];
}): MeasurementProfilePositionDefinition[] {
  const { source } = options;
  const sourceTemplate = source as DeviceTemplate;
  const directParameterDefinitions = options.parameterDefinitions ??
    resolveEffectiveTemplateParameterDefinitions(sourceTemplate, options.libraryTemplates);
  const derivedBaseTemplate = derivedBaseTemplateForMeasurementSource(source, options.libraryTemplates);
  const parentParameterDefinitions = mergeMeasurementParameterDefinitions(
    derivedBaseTemplate ? resolveEffectiveTemplateParameterDefinitions(derivedBaseTemplate, options.libraryTemplates) : undefined,
    directParameterDefinitions
  );
  const positions: MeasurementProfilePositionDefinition[] = [{
    value: "device",
    label: "设备本体",
    parameterDefinitions: parentParameterDefinitions
  }];
  const terminalCount = Math.max(0, Number(source.terminalCount) || 0);
  if (!source.isContainer || terminalCount === 0) {
    return positions;
  }

  const associationTemplate: DeviceTemplate = {
    kind: source.kind,
    label: source.label ?? String(source.kind),
    categoryLibrary: source.categoryLibrary ?? "",
    size: source.size ?? { width: 1, height: 1 },
    params: source.params ?? {},
    terminalType: source.terminalType ?? source.terminalTypes?.[0] ?? "ac",
    terminalCount,
    terminalTypes: source.terminalTypes ? [...source.terminalTypes] : undefined,
    terminalLabels: source.terminalLabels ? [...source.terminalLabels] : undefined,
    terminalRoles: source.terminalRoles ? [...source.terminalRoles] : undefined,
    terminalAssociations: source.terminalAssociations ? [...source.terminalAssociations] : undefined,
    isContainer: true,
    parameterDefinitions: [...parentParameterDefinitions]
  };
  const templateByDeviceModel = new Map<string, DeviceTemplate>();
  for (const template of options.libraryTemplates ?? []) {
    const deviceModel = String(inferESection(template.kind, template.params) ?? "").trim().toLowerCase();
    if (deviceModel && !templateByDeviceModel.has(deviceModel)) {
      templateByDeviceModel.set(deviceModel, template);
    }
  }

  for (const association of describeContainerTerminalAssociations(associationTemplate)) {
    const deviceModelKey = String(association.deviceModel ?? "").trim().toLowerCase();
    const associatedTemplate = templateByDeviceModel.get(deviceModelKey);
    const roleLabel = String(association.roleLabel ?? "").trim();
    positions.push({
      value: `t${association.terminalIndex + 1}`,
      label: `端${association.terminalIndex + 1}${roleLabel ? `（${roleLabel}）` : ""}`,
      deviceModel: association.deviceModel,
      parameterDefinitions: mergeMeasurementParameterDefinitions(
        associatedTemplate ? resolveEffectiveTemplateParameterDefinitions(associatedTemplate, options.libraryTemplates) : undefined,
        ASSOCIATED_RUNTIME_MEASUREMENT_FIELDS[association.deviceModel]
      )
    });
  }
  return positions;
}

export type PlatformMeasurementConfig = {
  groupDefaults: MeasurementGroupDefaults;
  measurementTypes: MeasurementTypeDefinition[];
  deviceProfiles: DeviceMeasurementProfile[];
};

export type PlatformMeasurementConfigInput = {
  groupDefaults?: Partial<MeasurementGroupDefaults>;
  measurementTypes?: Array<Partial<MeasurementTypeDefinition>>;
  deviceProfiles?: Array<Partial<DeviceMeasurementProfile> & { items?: Partial<DeviceMeasurementProfileItem>[] }>;
};

export type MeasurementItemBinding = {
  id: string;
  name?: string;
  measurementTypeId: string;
  role?: string;
  sourcePoint: string;
  visible?: boolean;
  labelOverride?: string;
  unitOverride?: string;
  formatOverride?: string;
  decimalsOverride?: number;
  defaultValue?: number;
  styleOverride?: MeasurementStyleOverride;
};

export type MeasurementGroup = {
  id: string;
  nodeId: string;
  terminalId?: string;
  visible: boolean;
  labelVisible?: boolean;
  unitVisible?: boolean;
  backgroundColor?: string;
  borderColor?: string;
  borderStyle?: MeasurementGroupBorderStyle;
  borderWidth?: number;
  anchor: MeasurementGroupAnchor;
  offset: { x: number; y: number };
  layout: MeasurementGroupLayout;
  groupStyleOverride?: MeasurementStyleOverride;
  items: MeasurementItemBinding[];
};

export type ProjectMeasurementConfig = {
  version: 1;
  groups: MeasurementGroup[];
};

export const DEFAULT_MEASUREMENT_GROUP_BACKGROUND_COLOR = "transparent";
export const DEFAULT_MEASUREMENT_GROUP_BORDER_COLOR = "#64748b";
export const DEFAULT_MEASUREMENT_GROUP_BORDER_STYLE: MeasurementGroupBorderStyle = "none";
export const DEFAULT_MEASUREMENT_GROUP_BORDER_WIDTH = 0;

export type MeasurementRuntimeValue = {
  sourcePoint: string;
  value: number | string | boolean | null;
  unit?: string;
  quality: MeasurementQuality;
  timestamp: number;
  sequence?: number;
};

export type ResolvedMeasurementDisplay = {
  label: string;
  unit: string;
  format: string;
  formatOverride?: string;
  decimals: number;
  color: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: MeasurementFontWeight;
  fontStyle: MeasurementFontStyle;
  textDecoration: MeasurementTextDecoration;
  visible: boolean;
  defaultValue: number;
};

const DEFAULT_TYPE_VALUES = {
  defaultUnit: "",
  valueType: "number" as MeasurementValueType,
  defaultDecimals: 3,
  defaultFormat: "%.3f",
  defaultValue: 0,
  defaultColor: "#334155",
  defaultFontFamily: "Arial",
  defaultFontSize: 12,
  defaultFontWeight: "700" as MeasurementFontWeight,
  defaultVisible: true
};
const LEGACY_DEFAULT_MEASUREMENT_FONT_SIZE = 12;
const STORAGE_SOC_MEASUREMENT_TYPE: MeasurementTypeDefinition = {
  id: "soc",
  key: "soc",
  name: "soc",
  shortLabel: "soc",
  defaultUnit: "%",
  valueType: "number",
  defaultDecimals: 1,
  defaultValue: 0,
  defaultColor: "#334155",
  defaultFontFamily: "Arial",
  defaultFontSize: 12,
  defaultFontWeight: "700",
  defaultVisible: true
};
const GAS_QUANTITY_MEASUREMENT_TYPE: MeasurementTypeDefinition = {
  id: "gasQuantity",
  key: "gas_quantity",
  name: "储气量",
  shortLabel: "储气量",
  defaultUnit: "Nm3",
  valueType: "number",
  defaultDecimals: 2,
  defaultValue: 0,
  defaultColor: "#334155",
  defaultFontFamily: "Arial",
  defaultFontSize: 12,
  defaultFontWeight: "700",
  defaultVisible: true
};
const TAP_POSITION_MEASUREMENT_TYPE: MeasurementTypeDefinition = {
  id: "tapPosition",
  key: "tap",
  name: "分接头档位",
  shortLabel: "档位",
  defaultUnit: "",
  valueType: "number",
  defaultDecimals: 0,
  defaultValue: 0,
  defaultColor: "#334155",
  defaultFontFamily: "Arial",
  defaultFontSize: 12,
  defaultFontWeight: "700",
  defaultVisible: false
};
const ELECTRIC_STORAGE_MEASUREMENT_PROFILE_KINDS = new Set(["ac-storage", "dc-storage"]);
const HYDROGEN_TANK_MEASUREMENT_PROFILE_KINDS = new Set([
  "hydrogen-tank",
  "hydrogen-tank-horizontal",
  "hydrogen-tank-container"
]);
const HYDROGEN_TANK_LEGACY_LABEL_OVERRIDES = new Map([
  ["pressure", "PRESS"],
  ["flow", "FLOW"],
  ["gasQuantity", "GAS_QUANTITY"],
  ["soc", "SOC"]
]);
const HYDROGEN_TANK_GENERATED_MEASUREMENT_INDEX = new Map([
  ["pressure", 0],
  ["flow", 1],
  ["gasQuantity", 2],
  ["soc", 3]
]);
const HYDROGEN_TANK_MEASUREMENT_PROFILE_ITEMS: DeviceMeasurementProfileItem[] = [
  { measurementTypeId: "pressure", associatedField: "pressure", unitOverride: "MPa" },
  { measurementTypeId: "flow", associatedField: "flow", unitOverride: "Nm3/h" },
  { measurementTypeId: "gasQuantity", associatedField: "gas_quantity", unitOverride: "Nm3" },
  { measurementTypeId: "soc", associatedField: "soc", unitOverride: "%" }
];

function migrateHydrogenTankLegacyLabelOverride<T extends { measurementTypeId?: string; labelOverride?: string }>(item: T): T {
  const legacyLabel = HYDROGEN_TANK_LEGACY_LABEL_OVERRIDES.get(String(item.measurementTypeId ?? "").trim());
  if (!legacyLabel || String(item.labelOverride ?? "").trim() !== legacyLabel) {
    return item;
  }
  return { ...item, labelOverride: undefined };
}

function migrateHydrogenTankMeasurementProfileItems(
  deviceKind: string,
  items: readonly DeviceMeasurementProfileItem[]
): readonly DeviceMeasurementProfileItem[] {
  if (!HYDROGEN_TANK_MEASUREMENT_PROFILE_KINDS.has(deviceKind)) {
    return items;
  }
  const legacyIds = items.map((item) => String(item.measurementTypeId ?? "").trim());
  const legacySignature = legacyIds.join("|");
  const migratedItems = legacyIds.length === 3 && [
    "pressure|level|temperature",
    "pressure|flow|gasQuantity"
  ].includes(legacySignature)
    ? HYDROGEN_TANK_MEASUREMENT_PROFILE_ITEMS.map((replacement, index) => ({
        ...(items[index] ?? {}),
        ...replacement
      }))
    : items;
  return migratedItems.map(migrateHydrogenTankLegacyLabelOverride);
}

const HYDROGEN_COUPLING_MEASUREMENT_PROFILE_KINDS = new Set([
  "ac-electrolyzer",
  "dc-electrolyzer",
  "ac-fuel-cell",
  "dc-fuel-cell"
]);

function migrateHydrogenCouplingMeasurementProfileItems(
  deviceKind: string,
  items: readonly Partial<DeviceMeasurementProfileItem>[]
) {
  if (!HYDROGEN_COUPLING_MEASUREMENT_PROFILE_KINDS.has(deviceKind)) {
    return items;
  }
  return items.map((item) => {
    const measurementTypeId = String(item.measurementTypeId ?? "").trim();
    if (measurementTypeId === "activePower") {
      return { ...item, position: "t1", associatedField: "p" };
    }
    if (measurementTypeId === "voltage") {
      return { ...item, position: "t1", associatedField: "u" };
    }
    if (measurementTypeId === "flow") {
      return { ...item, position: "t2", associatedField: "flow", unitOverride: item.unitOverride || "Nm3/h" };
    }
    return item;
  });
}

function normalizedDefaultMeasurementFontSize(value: unknown, fallback?: MeasurementTypeDefinition) {
  const next = clampNumber(finiteNumber(value, fallback?.defaultFontSize ?? DEFAULT_TYPE_VALUES.defaultFontSize), 6, 96);
  return fallback?.defaultFontSize === DEFAULT_TYPE_VALUES.defaultFontSize && next === LEGACY_DEFAULT_MEASUREMENT_FONT_SIZE
    ? DEFAULT_TYPE_VALUES.defaultFontSize
    : next;
}

export const DEFAULT_MEASUREMENT_CONFIG: PlatformMeasurementConfig = {
  groupDefaults: {
    backgroundColor: DEFAULT_MEASUREMENT_GROUP_BACKGROUND_COLOR,
    borderColor: DEFAULT_MEASUREMENT_GROUP_BORDER_COLOR,
    borderStyle: DEFAULT_MEASUREMENT_GROUP_BORDER_STYLE,
    borderWidth: DEFAULT_MEASUREMENT_GROUP_BORDER_WIDTH
  },
  measurementTypes: [
    { id: "activePower", key: "p", name: "有功功率", shortLabel: "P", defaultUnit: "MW", valueType: "number", defaultDecimals: 3, defaultValue: 0, defaultColor: "#334155", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: true },
    { id: "reactivePower", key: "q", name: "无功功率", shortLabel: "Q", defaultUnit: "Mvar", valueType: "number", defaultDecimals: 3, defaultValue: 0, defaultColor: "#475569", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: true },
    { id: "voltage", key: "u", name: "电压", shortLabel: "U", defaultUnit: "kV", valueType: "number", defaultDecimals: 2, defaultValue: 0, defaultColor: "#334155", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: true },
    { id: "current", key: "i", name: "电流", shortLabel: "I", defaultUnit: "A", valueType: "number", defaultDecimals: 1, defaultValue: 0, defaultColor: "#334155", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: false },
    { id: "frequency", key: "f", name: "频率", shortLabel: "f", defaultUnit: "Hz", valueType: "number", defaultDecimals: 2, defaultValue: 0, defaultColor: "#334155", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: false },
    { id: "pressure", key: "pressure", name: "压力", shortLabel: "压力", defaultUnit: "MPa", valueType: "number", defaultDecimals: 3, defaultValue: 0, defaultColor: "#334155", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: true },
    { id: "temperature", key: "temperature", name: "温度", shortLabel: "温度", defaultUnit: "degC", valueType: "number", defaultDecimals: 1, defaultValue: 0, defaultColor: "#334155", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: false },
    { id: "flow", key: "flow", name: "流量", shortLabel: "流量", defaultUnit: "kg/s", valueType: "number", defaultDecimals: 2, defaultValue: 0, defaultColor: "#334155", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: true },
    { id: "level", key: "level", name: "液位", shortLabel: "液位", defaultUnit: "%", valueType: "number", defaultDecimals: 1, defaultValue: 0, defaultColor: "#334155", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: true },
    STORAGE_SOC_MEASUREMENT_TYPE,
    GAS_QUANTITY_MEASUREMENT_TYPE,
    TAP_POSITION_MEASUREMENT_TYPE,
    { id: "status", key: "status", name: "状态", shortLabel: "状态", defaultUnit: "", valueType: "string", defaultDecimals: 0, defaultValue: 0, defaultColor: "#334155", defaultFontFamily: "Arial", defaultFontSize: 12, defaultFontWeight: "700", defaultVisible: false }
  ],
  deviceProfiles: [
    // 容器:容器无 E 设备类,档键取段名 —— measurementProfileForNode 的
    // directKeys[0] = inferESection(容器) = "ACContainer"/"DCContainer"/"HydroContainer"/"HeatContainer",
    // 一段一条即覆盖该流全部容器 kind(单源,不给每个 kind 各写一条)
    // (测点集与 model.ts 的 CONTAINER_MEASUREMENT_DEFINITIONS 同集;不在此处派生 —— measurements 处于
    //  model ⇄ model-routing 的加载环里,模块体读 model 的值导出会踩 TDZ/undefined)
    { deviceKind: "ACContainer", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "DCContainer", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "HydroContainer", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "HeatContainer", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "ac-load", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "dc-load", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "ac-source", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "frequency" }] },
    { deviceKind: "ac-wind-source", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "frequency" }] },
    { deviceKind: "ac-pv-source", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "frequency" }] },
    { deviceKind: "ac-thermal-source", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "frequency" }] },
    { deviceKind: "ac-hydro-source", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "frequency" }] },
    { deviceKind: "ac-nuclear-source", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "frequency" }] },
    { deviceKind: "dc-source", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "dc-wind-source", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "dc-pv-source", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "ac-storage", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "reactivePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "soc" }] },
    { deviceKind: "dc-storage", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }, { measurementTypeId: "soc" }] },
    { deviceKind: "ac-line", items: [
      { measurementTypeId: "activePower", associatedField: "i_p", labelOverride: "首端有功量测值" },
      { measurementTypeId: "reactivePower", associatedField: "i_q", labelOverride: "首端无功量测值" },
      { measurementTypeId: "voltage", associatedField: "i_u", labelOverride: "首端电压量测值" },
      { measurementTypeId: "current", associatedField: "i_i", labelOverride: "首端电流量测值" },
      { measurementTypeId: "activePower", associatedField: "j_p", labelOverride: "末端有功量测值" },
      { measurementTypeId: "reactivePower", associatedField: "j_q", labelOverride: "末端无功量测值" },
      { measurementTypeId: "voltage", associatedField: "j_u", labelOverride: "末端电压量测值" },
      { measurementTypeId: "current", associatedField: "j_i", labelOverride: "末端电流量测值" }
    ] },
    { deviceKind: "ac-capacitor", items: [{ measurementTypeId: "reactivePower", associatedField: "q" }, { measurementTypeId: "current", associatedField: "current" }] },
    { deviceKind: "ac-reactor", items: [{ measurementTypeId: "reactivePower", associatedField: "q" }, { measurementTypeId: "current", associatedField: "current" }] },
    { deviceKind: "ac-series-capacitor", items: [{ measurementTypeId: "activePower", associatedField: "p" }, { measurementTypeId: "reactivePower", associatedField: "q" }, { measurementTypeId: "current", associatedField: "current" }] },
    { deviceKind: "ac-series-reactor", items: [{ measurementTypeId: "activePower", associatedField: "p" }, { measurementTypeId: "reactivePower", associatedField: "q" }, { measurementTypeId: "current", associatedField: "current" }] },
    { deviceKind: "dc-line", items: [
      { measurementTypeId: "activePower", associatedField: "i_p", labelOverride: "首端有功量测值" },
      { measurementTypeId: "voltage", associatedField: "i_u", labelOverride: "首端电压量测值" },
      { measurementTypeId: "current", associatedField: "i_i", labelOverride: "首端电流量测值" },
      { measurementTypeId: "activePower", associatedField: "j_p", labelOverride: "末端有功量测值" },
      { measurementTypeId: "voltage", associatedField: "j_u", labelOverride: "末端电压量测值" },
      { measurementTypeId: "current", associatedField: "j_i", labelOverride: "末端电流量测值" }
    ] },
    { deviceKind: "ac-bus", items: [{ measurementTypeId: "voltage" }, { measurementTypeId: "frequency" }] },
    { deviceKind: "dc-bus", items: [{ measurementTypeId: "voltage" }, { measurementTypeId: "current", defaultVisible: false }] },
    { deviceKind: "ac-switch", items: [
      { measurementTypeId: "status", associatedField: "status" },
      { measurementTypeId: "activePower", associatedField: "p" },
      { measurementTypeId: "reactivePower", associatedField: "q" },
      { measurementTypeId: "voltage", associatedField: "u" },
      { measurementTypeId: "current", associatedField: "i" }
    ] },
    { deviceKind: "dc-switch", items: [
      { measurementTypeId: "status", associatedField: "status" },
      { measurementTypeId: "activePower", associatedField: "p" },
      { measurementTypeId: "voltage", associatedField: "u" },
      { measurementTypeId: "current", associatedField: "i" }
    ] },
    { deviceKind: "ac-breaker", items: [
      { measurementTypeId: "status", associatedField: "status" },
      { measurementTypeId: "activePower", associatedField: "p" },
      { measurementTypeId: "reactivePower", associatedField: "q" },
      { measurementTypeId: "voltage", associatedField: "u" },
      { measurementTypeId: "current", associatedField: "i" }
    ] },
    { deviceKind: "dc-breaker", items: [
      { measurementTypeId: "status", associatedField: "status" },
      { measurementTypeId: "activePower", associatedField: "p" },
      { measurementTypeId: "voltage", associatedField: "u" },
      { measurementTypeId: "current", associatedField: "i" }
    ] },
    { deviceKind: "ac-transformer", items: [
      { labelOverride: "高压侧有功值", measurementTypeId: "activePower", associatedField: "i_p" },
      { labelOverride: "高压侧无功值", measurementTypeId: "reactivePower", associatedField: "i_q" },
      { labelOverride: "高压侧电压值", measurementTypeId: "voltage", associatedField: "i_u" },
      { labelOverride: "高压侧电流值", measurementTypeId: "current", associatedField: "i_i" },
      { labelOverride: "低压侧有功值", measurementTypeId: "activePower", associatedField: "j_p" },
      { labelOverride: "低压侧无功值", measurementTypeId: "reactivePower", associatedField: "j_q" },
      { labelOverride: "低压侧电压值", measurementTypeId: "voltage", associatedField: "j_u" },
      { labelOverride: "低压侧电流值", measurementTypeId: "current", associatedField: "j_i" },
      { labelOverride: "分接头档位", measurementTypeId: "tapPosition", associatedField: "tap" }
    ] },
    { deviceKind: "converter", items: [{ measurementTypeId: "activePower" }, { measurementTypeId: "voltage" }, { measurementTypeId: "current" }] },
    { deviceKind: "ac-electrolyzer", items: [
      { measurementTypeId: "activePower", position: "t1", associatedField: "p" },
      { measurementTypeId: "voltage", position: "t1", associatedField: "u" },
      { measurementTypeId: "flow", position: "t2", associatedField: "flow", unitOverride: "Nm3/h" }
    ] },
    { deviceKind: "dc-electrolyzer", items: [
      { measurementTypeId: "activePower", position: "t1", associatedField: "p" },
      { measurementTypeId: "voltage", position: "t1", associatedField: "u" },
      { measurementTypeId: "flow", position: "t2", associatedField: "flow", unitOverride: "Nm3/h" }
    ] },
    { deviceKind: "ac-fuel-cell", items: [
      { measurementTypeId: "activePower", position: "t1", associatedField: "p" },
      { measurementTypeId: "voltage", position: "t1", associatedField: "u" },
      { measurementTypeId: "flow", position: "t2", associatedField: "flow", unitOverride: "Nm3/h" }
    ] },
    { deviceKind: "dc-fuel-cell", items: [
      { measurementTypeId: "activePower", position: "t1", associatedField: "p" },
      { measurementTypeId: "voltage", position: "t1", associatedField: "u" },
      { measurementTypeId: "flow", position: "t2", associatedField: "flow", unitOverride: "Nm3/h" }
    ] },
    { deviceKind: "hydrogen-source", items: [{ measurementTypeId: "pressure", associatedField: "pressure", unitOverride: "MPa" }, { measurementTypeId: "flow", associatedField: "flow", unitOverride: "Nm3/h" }, { measurementTypeId: "status" }] },
    { deviceKind: "hydrogen-load", items: [{ measurementTypeId: "pressure", associatedField: "pressure", unitOverride: "MPa" }, { measurementTypeId: "flow", associatedField: "flow", unitOverride: "Nm3/h" }] },
    { deviceKind: "hydrogen-tank", items: HYDROGEN_TANK_MEASUREMENT_PROFILE_ITEMS },
    { deviceKind: "hydrogen-tank-horizontal", items: HYDROGEN_TANK_MEASUREMENT_PROFILE_ITEMS },
    { deviceKind: "hydrogen-tank-container", items: HYDROGEN_TANK_MEASUREMENT_PROFILE_ITEMS },
    { deviceKind: "hydrogen-pipeline", items: [{ measurementTypeId: "pressure" }, { measurementTypeId: "flow" }] },
    { deviceKind: "hydrogen-compressor", items: [{ measurementTypeId: "pressure" }, { measurementTypeId: "flow" }, { measurementTypeId: "status" }] },
    { deviceKind: "heat-bus", items: [{ measurementTypeId: "temperature" }, { measurementTypeId: "flow", defaultVisible: false }] },
    { deviceKind: "heat-pipeline", items: [{ measurementTypeId: "temperature" }, { measurementTypeId: "flow" }] },
    { deviceKind: "thermal-storage-tank", items: [{ measurementTypeId: "temperature" }, { measurementTypeId: "flow" }, { measurementTypeId: "level" }] },
    { deviceKind: "heat-source", items: [{ measurementTypeId: "temperature" }, { measurementTypeId: "flow" }, { measurementTypeId: "activePower" }] },
    { deviceKind: "heat-load", items: [{ measurementTypeId: "temperature" }, { measurementTypeId: "flow" }, { measurementTypeId: "activePower" }] }
  ]
};

export const EMPTY_PROJECT_MEASUREMENTS: ProjectMeasurementConfig = {
  version: 1,
  groups: []
};

const REQUIRED_BUILT_IN_MEASUREMENT_PROFILE_KINDS = new Set([
  "ac-line",
  "dc-line"
]);

function withRequiredBuiltInMeasurementProfileItems(
  deviceKind: string,
  items: readonly DeviceMeasurementProfileItem[]
): DeviceMeasurementProfileItem[] {
  if (!REQUIRED_BUILT_IN_MEASUREMENT_PROFILE_KINDS.has(deviceKind)) return [...items];
  const requiredItems = DEFAULT_MEASUREMENT_CONFIG.deviceProfiles.find((profile) => profile.deviceKind === deviceKind)?.items ?? [];
  if (requiredItems.length === 0) return [...items];
  const requiredFields = new Set(requiredItems.map((item) => String(item.associatedField ?? "").trim()).filter(Boolean));
  const requiredTypeIds = new Set(requiredItems.map((item) => item.measurementTypeId));
  const overridesByField = new Map<string, DeviceMeasurementProfileItem>();
  const extras: DeviceMeasurementProfileItem[] = [];
  const isBranch = deviceKind === "ac-line" || deviceKind === "dc-line";
  for (const item of items) {
    const field = String(item.associatedField ?? "").trim();
    if (requiredFields.has(field)) {
      overridesByField.set(field, item);
      continue;
    }
    if (
      (!field && requiredTypeIds.has(item.measurementTypeId)) ||
      (isBranch && ["p", "q", "u", "i"].includes(field))
    ) {
      continue;
    }
    extras.push(item);
  }
  return [
    ...requiredItems.map((requiredItem) => {
      const field = String(requiredItem.associatedField ?? "").trim();
      const override = overridesByField.get(field);
      return override ? { ...requiredItem, ...override, associatedField: field } : { ...requiredItem };
    }),
    ...extras
  ];
}

const typeById = (types: readonly MeasurementTypeDefinition[]) => new Map(types.map((item) => [item.id, item]));

export function measurementFontScaleForNode(node: ModelNode): number {
  // 量测框内容不随设备缩放
  return 1;
}

export function measurementOffsetScaleForNode(node: ModelNode): { x: number; y: number } {
  // 量测框与设备间距不随设备缩放
  return { x: 1, y: 1 };
}

// 量测框文本布局工具

export const MEASUREMENT_FONT_FAMILY = 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", Menlo, monospace';
export const MEASUREMENT_LABEL_VISUAL_WIDTH = 14;
// 整数位（含负号）固定保留 4 位有效字符，不足部分以等宽空格前置占位
export const MEASUREMENT_VALUE_INTEGER_WIDTH = 4;
export const MEASUREMENT_VALUE_DECIMAL_WIDTH = 3;
export const MEASUREMENT_VALUE_TOTAL_WIDTH = MEASUREMENT_VALUE_INTEGER_WIDTH + 1 + MEASUREMENT_VALUE_DECIMAL_WIDTH;
export const MEASUREMENT_VALUE_DECIMALS = 3;
export const MEASUREMENT_CHAR_WIDTH_RATIO = 0.5;
// 数值列末尾与单位之间的水平间距系数（相对 charWidth，约 1 个自然空格宽度）
export const MEASUREMENT_VALUE_UNIT_GAP_FACTOR = 0.7;
export const MEASUREMENT_INTER_COLUMN_GAP = 6;
// 行距：字号不变，只收紧行间余量（旧的 max(16, 字号+6) 在默认字号 12 时给到 18，偏松）。
// 默认字号 12 ⇒ 行距 max(12, 12+2) = 14，字形 12px 在 dominant-baseline=middle 下
// 上下各留 1px，不压字。
// 下限必须小于「最小字号 + 余量」，否则下限会把这个收紧直接吃掉。
export const MEASUREMENT_LINE_HEIGHT_MIN = 12;
export const MEASUREMENT_LINE_HEIGHT_EXTRA = 2;
// 实时画布（appGraphMeasurementFactories）、SVG 导出（svgExportUtils）与默认占位高度
// （defaultMeasurementGroupEstimatedHeight）三处共用，否则导出与画布会错位。
export function measurementRowLineHeight(maxFontSize: number): number {
  return Math.max(MEASUREMENT_LINE_HEIGHT_MIN, maxFontSize + MEASUREMENT_LINE_HEIGHT_EXTRA);
}

export function measurementVisualWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const isWide = (code >= 0x4E00 && code <= 0x9FFF) ||
                   (code >= 0x3400 && code <= 0x4DBF) ||
                   (code >= 0xF900 && code <= 0xFAFF) ||
                   (code >= 0xFF00 && code <= 0xFFEF) ||
                   (code >= 0x3000 && code <= 0x303F);
    width += isWide ? 2 : 1;
  }
  return width;
}

export function measurementPadTextToVisualWidth(text: string, targetWidth: number): string {
  const currentWidth = measurementVisualWidth(text);
  if (currentWidth >= targetWidth) return text;
  return " ".repeat(targetWidth - currentWidth) + text;
}

export function measurementFormatValueText(
  text: string,
  displayFormat?: string,
  decimalWidth: number = MEASUREMENT_VALUE_DECIMAL_WIDTH
): string {
  const safeDecimalWidth = Math.max(0, Math.floor(decimalWidth));
  const totalWidth = safeDecimalWidth > 0
    ? MEASUREMENT_VALUE_INTEGER_WIDTH + 1 + safeDecimalWidth
    : MEASUREMENT_VALUE_INTEGER_WIDTH;
  if (text === "--") return text.padStart(totalWidth);
  if (!text.includes(".")) {
    // Integer formats occupy the integer column and end immediately before
    // the decimal column, even though they do not render a decimal point.
    const isIntegerFormat = /^%0?\d*(?:\.0)?[df]$/.test(displayFormat?.trim() ?? "");
    if (isIntegerFormat) {
      return text.padStart(MEASUREMENT_VALUE_INTEGER_WIDTH).padEnd(totalWidth);
    }
    return text.padStart(totalWidth);
  }
  const [intPart, decPart] = text.split(".");
  const decimalText = decPart ?? "";
  // Keep the decimal point in one fixed column. The number of decimals may
  // vary by format, so fill only up to the group's decimal column width.
  const alignedText = `${intPart.padStart(MEASUREMENT_VALUE_INTEGER_WIDTH)}.${decimalText}`;
  return alignedText.padEnd(totalWidth);
}

function normalizedFontWeight(value: unknown, fallback: MeasurementFontWeight): MeasurementFontWeight {
  return value === "400" || value === "500" || value === "700" ? value : fallback;
}

function normalizedFontStyle(value: unknown): MeasurementFontStyle {
  return value === "italic" ? "italic" : "normal";
}

function normalizedTextDecoration(value: unknown): MeasurementTextDecoration {
  return value === "underline" ? "underline" : "none";
}

function normalizedValueType(value: unknown, fallback: MeasurementValueType): MeasurementValueType {
  return value === "string" || value === "boolean" || value === "number" ? value : fallback;
}

function normalizedOptionalStringPreservingEmpty(value: unknown): string | undefined {
  return value === undefined || value === null ? undefined : String(value);
}

function normalizedMeasurementFormat(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const format = String(value).trim();
  return format || undefined;
}

export function defaultMeasurementDisplayFormat(
  valueType: MeasurementValueType = DEFAULT_TYPE_VALUES.valueType,
  decimals: number = DEFAULT_TYPE_VALUES.defaultDecimals
): string {
  if (valueType === "string" || valueType === "boolean") {
    return "%s";
  }
  return `%.${clampNumber(decimals, 0, 8)}f`;
}

function normalizedAnchor(value: unknown): MeasurementGroupAnchor {
  return value === "top" || value === "left" || value === "right" || value === "custom" ? value : "bottom";
}

function normalizedLayout(value: unknown): MeasurementGroupLayout {
  return value === "horizontal" || value === "grid" ? value : "vertical";
}

function normalizedGroupBorderStyle(value: unknown): MeasurementGroupBorderStyle | undefined {
  if (value === "none" || value === "solid" || value === "dashed" || value === "dotted") {
    return value;
  }
  return undefined;
}

function normalizedGroupColor(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const color = String(value).trim();
  return color ? color : undefined;
}

function normalizedGroupBorderWidth(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return clampNumber(finiteNumber(value, 1), 0, 12);
}

function normalizedProfilePosition(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const position = String(value).trim();
  return position ? position : undefined;
}

function normalizedAssociatedField(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const associatedField = String(value).trim();
  if (!associatedField) {
    return undefined;
  }
  if (/^(?:gasQuantity|gasquantity)$/.test(associatedField)) return "gas_quantity";
  if (/^(?:state_of_charge|stateOfCharge)$/.test(associatedField)) return "soc";
  return associatedField;
}

function normalizedMeasurementSourcePoint(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/(^|\.)(?:gasQuantity|gasquantity)$/u, "$1gas_quantity")
    .replace(/(^|\.)(?:state_of_charge|stateOfCharge)$/u, "$1soc");
}

function normalizedMeasurementTypeId(value: unknown): string {
  const measurementTypeId = String(value ?? "").trim();
  return /^(?:state_of_charge|stateOfCharge)$/u.test(measurementTypeId) ? "soc" : measurementTypeId;
}

function baseDeviceKind(kind: string): string {
  return kind.endsWith("-vertical") && kind !== "ac-ground-disconnector-vertical"
    ? kind.slice(0, -"-vertical".length)
    : kind;
}

function fallbackMeasurementProfileKinds(kind: string): string[] {
  const baseKind = baseDeviceKind(kind);
  const fallbacks: string[] = [];
  const push = (profileKind: string) => {
    if (profileKind !== baseKind && !fallbacks.includes(profileKind)) {
      fallbacks.push(profileKind);
    }
  };
  if (baseKind.includes("transformer")) {
    push("ac-transformer");
  }
  if (baseKind.includes("converter")) {
    push("converter");
  }
  if (baseKind.includes("line") || baseKind.includes("branch")) {
    if (baseKind.startsWith("ac-")) push("ac-line");
    if (baseKind.startsWith("dc-")) push("dc-line");
    if (baseKind.startsWith("heat-")) push("heat-pipeline");
  }
  if (baseKind.includes("pipeline")) {
    if (baseKind.startsWith("hydrogen-")) push("hydrogen-pipeline");
    if (baseKind.startsWith("heat-")) push("heat-pipeline");
  }
  if (baseKind.includes("bus")) {
    if (baseKind.startsWith("ac-")) push("ac-bus");
    if (baseKind.startsWith("dc-")) push("dc-bus");
    if (baseKind.startsWith("heat-")) push("heat-bus");
    if (baseKind.startsWith("hydrogen-")) push("hydrogen-pipeline");
  }
  if (baseKind.includes("switch") || baseKind.includes("disconnector")) {
    if (baseKind.startsWith("ac-")) push("ac-switch");
    if (baseKind.startsWith("dc-")) push("dc-switch");
  }
  if (baseKind.includes("breaker")) {
    if (baseKind.startsWith("ac-")) push("ac-breaker");
    if (baseKind.startsWith("dc-")) push("dc-breaker");
  }
  if (baseKind.includes("storage")) {
    if (baseKind.startsWith("ac-")) push("ac-storage");
    if (baseKind.startsWith("dc-")) push("dc-storage");
  }
  if (baseKind.includes("load")) {
    if (baseKind.startsWith("ac-")) push("ac-load");
    if (baseKind.startsWith("dc-")) push("dc-load");
    if (baseKind.startsWith("heat-") || baseKind.startsWith("single-port-heat-") || baseKind.startsWith("two-port-heat-")) push("heat-load");
    if (baseKind.startsWith("hydrogen-")) push("hydrogen-load");
  }
  if (baseKind.includes("source") || baseKind.includes("generator")) {
    if (baseKind.startsWith("ac-")) push("ac-source");
    if (baseKind.startsWith("dc-")) push("dc-source");
    if (baseKind.startsWith("heat-") || baseKind.startsWith("two-port-heat-")) push("heat-source");
    if (baseKind.startsWith("hydrogen-")) push("hydrogen-source");
  }
  if (baseKind.includes("heater")) {
    if (baseKind.startsWith("ac-")) push("ac-source");
    if (baseKind.startsWith("dc-")) push("dc-source");
  }
  if (baseKind.startsWith("heat-") || baseKind.startsWith("two-port-heat-") || baseKind.startsWith("three-port-heat-") || baseKind.startsWith("four-port-heat-")) {
    push("heat-source");
  }
  if (baseKind.startsWith("hydrogen-")) {
    push("hydrogen-source");
  }
  if (baseKind.startsWith("ac-")) {
    push("ac-source");
  }
  if (baseKind.startsWith("dc-")) {
    push("dc-source");
  }
  return fallbacks;
}

function measurementProfileForNode(node: ModelNode, config: PlatformMeasurementConfig): DeviceMeasurementProfile | undefined {
  const kind = node.kind;
  const baseKind = baseDeviceKind(kind);
  const componentLibrary = inferESection(node.kind, node.params);
  const directKeys = Array.from(new Set([componentLibrary, kind, baseKind].filter(Boolean)));
  return directKeys.flatMap((profileKind) => config.deviceProfiles.find((profile) => profile.deviceKind === profileKind) ?? [])[0] ??
    fallbackMeasurementProfileKinds(baseKind).flatMap((profileKind) => config.deviceProfiles.find((profile) => profile.deviceKind === profileKind) ?? [])[0];
}

export function resolveMeasurementItemBindingMetadata({
  config,
  node,
  group,
  item
}: {
  config: PlatformMeasurementConfig;
  node: ModelNode;
  group?: Pick<MeasurementGroup, "terminalId">;
  item: MeasurementItemBinding;
}): { measurementTypeId: string; bindingField: string; sourcePoint: string } {
  const measurementTypeId = String(item.measurementTypeId ?? "").trim();
  const sourcePoint = String(item.sourcePoint ?? "").trim();
  const profileItems = measurementProfileForNode(node, config)?.items.filter((candidate) =>
    candidate.measurementTypeId === measurementTypeId && (candidate.role ?? "") === (item.role ?? "")
  ) ?? [];
  const profileItem = profileItems.find((candidate) => group?.terminalId
    ? candidate.position === group.terminalId
    : candidate.position === "device" || !candidate.position
  ) ?? profileItems[0];
  const associatedField = String(profileItem?.associatedField ?? "").trim();
  const bindingField = associatedField || measurementTypeId;
  if (!associatedField) {
    return { measurementTypeId, bindingField, sourcePoint: sourcePoint || `${node.id}.${bindingField}` };
  }
  if (!sourcePoint) {
    return { measurementTypeId, bindingField, sourcePoint: `${node.id}.${associatedField}` };
  }
  const nodePrefix = `${node.id}.`;
  if (!sourcePoint.startsWith(nodePrefix)) {
    return { measurementTypeId, bindingField, sourcePoint };
  }
  const localField = sourcePoint.slice(nodePrefix.length);
  if (localField === measurementTypeId) {
    return { measurementTypeId, bindingField, sourcePoint: `${nodePrefix}${associatedField}` };
  }
  const typeSuffix = `.${measurementTypeId}`;
  if (measurementTypeId && localField.endsWith(typeSuffix)) {
    return {
      measurementTypeId,
      bindingField,
      sourcePoint: `${nodePrefix}${localField.slice(0, -measurementTypeId.length)}${associatedField}`
    };
  }
  return { measurementTypeId, bindingField, sourcePoint };
}

function normalizeStyleOverride(value: unknown): MeasurementStyleOverride | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const source = value as MeasurementStyleOverride;
  const style: MeasurementStyleOverride = {};
  if (source.color) {
    style.color = String(source.color);
  }
  if (source.fontFamily) {
    style.fontFamily = String(source.fontFamily);
  }
  if (source.fontSize !== undefined) {
    style.fontSize = finiteNumber(source.fontSize, DEFAULT_TYPE_VALUES.defaultFontSize);
  }
  if (source.fontWeight) {
    style.fontWeight = normalizedFontWeight(source.fontWeight, DEFAULT_TYPE_VALUES.defaultFontWeight);
  }
  if (source.fontStyle) {
    style.fontStyle = normalizedFontStyle(source.fontStyle);
  }
  if (source.textDecoration) {
    style.textDecoration = normalizedTextDecoration(source.textDecoration);
  }
  return Object.keys(style).length > 0 ? style : undefined;
}

export function normalizeMeasurementConfig(input: PlatformMeasurementConfigInput | undefined): PlatformMeasurementConfig {
  const rawGroupDefaults = input?.groupDefaults ?? DEFAULT_MEASUREMENT_CONFIG.groupDefaults;
  const groupDefaults: MeasurementGroupDefaults = {
    backgroundColor: normalizedGroupColor(rawGroupDefaults.backgroundColor) ?? DEFAULT_MEASUREMENT_GROUP_BACKGROUND_COLOR,
    borderColor: normalizedGroupColor(rawGroupDefaults.borderColor) ?? DEFAULT_MEASUREMENT_GROUP_BORDER_COLOR,
    borderStyle: normalizedGroupBorderStyle(rawGroupDefaults.borderStyle) ?? DEFAULT_MEASUREMENT_GROUP_BORDER_STYLE,
    borderWidth: normalizedGroupBorderWidth(rawGroupDefaults.borderWidth) ?? DEFAULT_MEASUREMENT_GROUP_BORDER_WIDTH
  };
  const defaults = typeById(DEFAULT_MEASUREMENT_CONFIG.measurementTypes);
  const configuredTypes = Array.isArray(input?.measurementTypes) && input.measurementTypes.length > 0
    ? input.measurementTypes
    : DEFAULT_MEASUREMENT_CONFIG.measurementTypes;
  const rawProfiles = Array.isArray(input?.deviceProfiles) ? input.deviceProfiles : [];
  const rawTypes = [...configuredTypes];
  if (!rawTypes.some((item) => String(item.id ?? "").trim() === STORAGE_SOC_MEASUREMENT_TYPE.id)) {
    rawTypes.push(STORAGE_SOC_MEASUREMENT_TYPE);
  }
  if (!rawTypes.some((item) => String(item.id ?? "").trim() === GAS_QUANTITY_MEASUREMENT_TYPE.id)) {
    rawTypes.push(GAS_QUANTITY_MEASUREMENT_TYPE);
  }
  if (!rawTypes.some((item) => String(item.id ?? "").trim() === TAP_POSITION_MEASUREMENT_TYPE.id)) {
    rawTypes.push(TAP_POSITION_MEASUREMENT_TYPE);
  }
  const seenTypes = new Set<string>();
  const measurementTypes = rawTypes.flatMap((item) => {
    const id = normalizedMeasurementTypeId((item as Partial<MeasurementTypeDefinition>)?.id);
    if (!id || seenTypes.has(id)) {
      return [];
    }
    seenTypes.add(id);
    const fallback = defaults.get(id);
    const rawKey = String(item.key ?? fallback?.key ?? id).trim() || id;
    const key = /^(?:gasQuantity|gasquantity)$/.test(rawKey)
      ? "gas_quantity"
      : /^(?:state_of_charge|stateOfCharge)$/.test(rawKey)
        ? "soc"
        : rawKey;
    const name = String(item.name ?? fallback?.name ?? key).trim() || key;
    return [{
      id,
      key,
      name,
      shortLabel: String(item.shortLabel ?? fallback?.shortLabel ?? name).trim() || name,
      defaultUnit: String(item.defaultUnit ?? fallback?.defaultUnit ?? DEFAULT_TYPE_VALUES.defaultUnit),
      valueType: normalizedValueType(item.valueType, fallback?.valueType ?? DEFAULT_TYPE_VALUES.valueType),
      defaultDecimals: clampNumber(finiteNumber(item.defaultDecimals, fallback?.defaultDecimals ?? DEFAULT_TYPE_VALUES.defaultDecimals), 0, 8),
      defaultFormat: normalizedMeasurementFormat(item.defaultFormat ?? fallback?.defaultFormat),
      defaultValue: finiteNumber(item.defaultValue, fallback?.defaultValue ?? DEFAULT_TYPE_VALUES.defaultValue),
      defaultColor: String(item.defaultColor ?? fallback?.defaultColor ?? DEFAULT_TYPE_VALUES.defaultColor),
      defaultFontFamily: String(item.defaultFontFamily ?? fallback?.defaultFontFamily ?? DEFAULT_TYPE_VALUES.defaultFontFamily),
      defaultFontSize: normalizedDefaultMeasurementFontSize(item.defaultFontSize, fallback),
      defaultFontWeight: normalizedFontWeight(item.defaultFontWeight, fallback?.defaultFontWeight ?? DEFAULT_TYPE_VALUES.defaultFontWeight),
      defaultVisible: item.defaultVisible ?? fallback?.defaultVisible ?? DEFAULT_TYPE_VALUES.defaultVisible
    }];
  });
  const validTypeIds = new Set(measurementTypes.map((item) => item.id));
  const seenProfiles = new Set<string>();
  const deviceProfiles = [...rawProfiles, ...DEFAULT_MEASUREMENT_CONFIG.deviceProfiles].flatMap((profile) => {
    const deviceKind = String((profile as Partial<DeviceMeasurementProfile>)?.deviceKind ?? "").trim();
    if (!deviceKind || seenProfiles.has(deviceKind)) {
      return [];
    }
    seenProfiles.add(deviceKind);
    const profileItems = migrateHydrogenCouplingMeasurementProfileItems(
      deviceKind,
      migrateHydrogenTankMeasurementProfileItems(
        deviceKind,
        Array.isArray(profile.items) ? profile.items : []
      )
    );
    const items = profileItems.flatMap((item) => {
      const rawMeasurementTypeId = String(item.measurementTypeId ?? "").trim();
      const measurementTypeId = ELECTRIC_STORAGE_MEASUREMENT_PROFILE_KINDS.has(deviceKind) && rawMeasurementTypeId === "level"
        ? "soc"
        : normalizedMeasurementTypeId(rawMeasurementTypeId);
      if (!measurementTypeId || !validTypeIds.has(measurementTypeId)) {
        return [];
      }
      const associatedField = normalizedAssociatedField(item.associatedField);
      return [{
        name: item.name !== undefined ? String(item.name) : undefined,
        measurementTypeId,
        position: normalizedProfilePosition(item.position),
        associatedField: rawMeasurementTypeId === "level" && measurementTypeId === "soc" && associatedField === "level"
          ? "soc"
          : associatedField,
        role: item.role ? String(item.role) : undefined,
        defaultVisible: item.defaultVisible,
        labelOverride: normalizedOptionalStringPreservingEmpty(item.labelOverride),
        unitOverride: normalizedOptionalStringPreservingEmpty(item.unitOverride),
        formatOverride: normalizedMeasurementFormat(item.formatOverride),
        decimalsOverride: item.decimalsOverride === undefined ? undefined : clampNumber(finiteNumber(item.decimalsOverride, 3), 0, 8),
        defaultValue: item.defaultValue === undefined ? undefined : finiteNumber(item.defaultValue, 0),
        styleOverride: normalizeStyleOverride(item.styleOverride)
      }];
    });
    return [{ deviceKind, items: withRequiredBuiltInMeasurementProfileItems(deviceKind, items) }];
  });
  return { groupDefaults, measurementTypes, deviceProfiles };
}

function normalizeMeasurementItem(item: Partial<MeasurementItemBinding>, validTypeIds?: ReadonlySet<string>): MeasurementItemBinding | null {
  const measurementTypeId = normalizedMeasurementTypeId(item.measurementTypeId);
  if (!measurementTypeId || (validTypeIds && !validTypeIds.has(measurementTypeId))) {
    return null;
  }
  const id = String(item.id ?? `${measurementTypeId}-${item.role ?? "item"}`).trim() || `${measurementTypeId}-${Date.now()}`;
  return {
    id,
    name: item.name !== undefined ? String(item.name) : undefined,
    measurementTypeId,
    role: item.role ? String(item.role) : undefined,
    sourcePoint: normalizedMeasurementSourcePoint(item.sourcePoint),
    visible: item.visible,
    labelOverride: item.labelOverride !== undefined ? String(item.labelOverride) : undefined,
    unitOverride: item.unitOverride !== undefined ? String(item.unitOverride) : undefined,
    formatOverride: normalizedMeasurementFormat(item.formatOverride),
    decimalsOverride: item.decimalsOverride === undefined ? undefined : clampNumber(finiteNumber(item.decimalsOverride, 3), 0, 8),
    defaultValue: item.defaultValue === undefined ? undefined : finiteNumber(item.defaultValue, 0),
    styleOverride: normalizeStyleOverride(item.styleOverride)
  };
}

export function measurementGroupsForExistingNodes(groups: readonly MeasurementGroup[], nodeIds: ReadonlySet<string>): MeasurementGroup[] {
  return groups.flatMap((group) => {
    if (!group?.nodeId || !nodeIds.has(group.nodeId)) {
      return [];
    }
    return [{
      id: String(group.id || `measurement-${group.nodeId}`),
      nodeId: group.nodeId,
      terminalId: group.terminalId ? String(group.terminalId) : undefined,
      visible: group.visible === true,
      labelVisible: group.labelVisible === undefined ? undefined : group.labelVisible !== false,
      unitVisible: group.unitVisible === undefined ? undefined : group.unitVisible !== false,
      backgroundColor: normalizedGroupColor(group.backgroundColor) ?? DEFAULT_MEASUREMENT_GROUP_BACKGROUND_COLOR,
      borderColor: normalizedGroupColor(group.borderColor) ?? DEFAULT_MEASUREMENT_GROUP_BORDER_COLOR,
      borderStyle: normalizedGroupBorderStyle(group.borderStyle) ?? DEFAULT_MEASUREMENT_GROUP_BORDER_STYLE,
      borderWidth: normalizedGroupBorderWidth(group.borderWidth) ?? DEFAULT_MEASUREMENT_GROUP_BORDER_WIDTH,
      anchor: normalizedAnchor(group.anchor),
      offset: {
        x: finiteNumber(group.offset?.x, 0),
        y: finiteNumber(group.offset?.y, 70)
      },
      layout: normalizedLayout(group.layout),
      groupStyleOverride: normalizeStyleOverride(group.groupStyleOverride),
      items: (Array.isArray(group.items) ? group.items : [])
        .map((item) => normalizeMeasurementItem(item))
        .filter((item): item is MeasurementItemBinding => Boolean(item))
    }];
  });
}

// 归一化 = 按现有节点收敛量测组:丢孤儿组 + 历史标签迁移 + 关口容器组收敛。
// 容器组收敛放在这里而非各调用点:量测变更(updateProjectMeasurementsWithUndo)、删除图元、
// 加载/导入模型都会走本函数,容器组才不会在任一路径上落后于图。
export function normalizeProjectMeasurements(input: ProjectMeasurementConfig | undefined, nodes: readonly ModelNode[]): ProjectMeasurementConfig {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const normalized: ProjectMeasurementConfig = {
    version: 1,
    groups: measurementGroupsForExistingNodes(input?.groups ?? [], nodeIds).map((group) => {
      const node = nodeById.get(group.nodeId);
      if (!node || !HYDROGEN_TANK_MEASUREMENT_PROFILE_KINDS.has(node.kind) || group.id !== `measurement-${node.id}`) {
        return group;
      }
      let changed = false;
      const items = group.items.map((item) => {
        const expectedIndex = HYDROGEN_TANK_GENERATED_MEASUREMENT_INDEX.get(item.measurementTypeId);
        if (expectedIndex === undefined || item.id !== `${group.id}-${item.measurementTypeId}-${expectedIndex}`) {
          return item;
        }
        const migratedItem = migrateHydrogenTankLegacyLabelOverride(item);
        changed ||= migratedItem !== item;
        return migratedItem;
      });
      return changed ? { ...group, items } : group;
    })
  };
  return reconcileContainerMeasurementGroups(normalized, nodes);
}

export function measurementGroupForNode(measurements: ProjectMeasurementConfig, nodeId: string): MeasurementGroup | undefined {
  return measurements.groups.find((group) => group.nodeId === nodeId);
}

export function measurementGroupsForNode(measurements: ProjectMeasurementConfig, nodeId: string): MeasurementGroup[] {
  return measurements.groups.filter((group) => group.nodeId === nodeId);
}

export function measurementGroupForNodeTerminal(
  measurements: ProjectMeasurementConfig,
  nodeId: string,
  terminalId: string
): MeasurementGroup | undefined {
  return measurements.groups.find((group) => group.nodeId === nodeId && group.terminalId === terminalId);
}

export function updateMeasurementValuesById(measurements: ProjectMeasurementConfig, updates: readonly { id: string; value: number }[]): ProjectMeasurementConfig {
  const values = new Map(updates.map((update) => [update.id, update.value]));
  return { version: 1, groups: measurements.groups.map((group) => ({ ...group, items: group.items.map((item) => values.has(item.id) ? { ...item, defaultValue: values.get(item.id) } : item) })) };
}
export function upsertMeasurementGroup(measurements: ProjectMeasurementConfig, group: MeasurementGroup): ProjectMeasurementConfig {
  const groups = measurements.groups.some((item) => item.id === group.id)
    ? measurements.groups.map((item) => (item.id === group.id ? group : item))
    : [...measurements.groups, group];
  return { version: 1, groups };
}


export function upsertMeasurementGroups(measurements: ProjectMeasurementConfig, incomingGroups: readonly MeasurementGroup[]): ProjectMeasurementConfig {
  const groupById = new Map(measurements.groups.map((group) => [group.id, group]));
  for (const group of incomingGroups) {
    groupById.set(group.id, group);
  }
  return { version: 1, groups: Array.from(groupById.values()) };
}

export function removeMeasurementGroupForNode(measurements: ProjectMeasurementConfig, nodeId: string): ProjectMeasurementConfig {
  return {
    version: 1,
    groups: measurements.groups.filter((group) => group.nodeId !== nodeId)
  };
}

// ─── 关口容器量测组(需求 7):关口时容器组 = 绑定设备量测组的副本,单向 绑定设备 → 容器 ───
//
// 关口 + 绑定有效:容器组 = 绑定设备全部测点的镜像(nodeId = 容器 id)。单向同步意味着
// 容器组的编辑/拖动会被下一次同步覆盖,这是设计口径而非缺陷。
// 非关口容器(或绑定失效):镜像不再刷新但**保留**;容器自身的组(手建 /【默认】按 ACContainer 档建)
// 亦由 reconcileContainerMeasurementGroups 保留,不再清理。

/** 容器量测组 id(与 createMeasurementGroupShellForNode 同构:`measurement-<nodeId>`) */
export function containerMeasurementGroupId(containerId: string): string {
  return `measurement-${containerId}`;
}

/** 测点深拷贝:两个组共享同一 item 引用会让「改容器组」串改绑定设备。弹窗草稿拷贝也走它(见 cloneMeasurementGroupForDraft) */
export function cloneMeasurementItemBinding(item: MeasurementItemBinding): MeasurementItemBinding {
  return { ...item, styleOverride: item.styleOverride ? { ...item.styleOverride } : undefined };
}

/**
 * 同步容器量测组:把绑定设备的量测组(设备级 + 各端子级测点合并)复制为容器组。
 * - 覆盖式:先删该容器全部旧组再挂新组,故**重复同步不重复建组**(id 恒为 `measurement-<containerId>`)
 * - 绑定设备没有任何测点 → 删除容器组(空镜像无意义,设备之后加测点会再同步回来)
 * - 组级呈现字段(anchor/offset/visible 等)以绑定设备的组为模板整体复制
 */
export function syncContainerMeasurementGroup(
  config: ProjectMeasurementConfig,
  containerId: string,
  boundDeviceId: string
): ProjectMeasurementConfig {
  const sources = config.groups.filter((group) => group.nodeId === boundDeviceId);
  const items = sources.flatMap((group) => group.items.map(cloneMeasurementItemBinding));
  if (items.length === 0) {
    return removeContainerMeasurementGroup(config, containerId);
  }
  const mirror: MeasurementGroup = {
    ...sources[0],
    id: containerMeasurementGroupId(containerId),
    nodeId: containerId,
    terminalId: undefined,
    // 组级 offset 与 items 同口径隔离:共享引用会让「拖容器量测组」串改绑定设备组的偏移
    offset: { ...sources[0].offset },
    items
  };
  return {
    version: 1,
    groups: [...config.groups.filter((group) => group.nodeId !== containerId), mirror]
  };
}

/** 删除容器量测组;本来就没有该容器的组时原样返回(引用不变,调用方可据此短路) */
export function removeContainerMeasurementGroup(
  config: ProjectMeasurementConfig,
  containerId: string
): ProjectMeasurementConfig {
  const groups = config.groups.filter((group) => group.nodeId !== containerId);
  return groups.length === config.groups.length ? config : { version: 1, groups };
}

/**
 * 按最新图收敛全部容器量测组(幂等):关口且绑定设备存在且仍是该容器成员 → 用绑定设备测点镜像覆盖;
 * 其余情况(非关口 / 绑定失效)一律**保留**容器名下的组,不再清理。
 * 这是容器量测的唯一判定出口 —— 面板绑定/解绑、移出、改归属、Alt 拖出、删除绑定设备、绑定设备改测点
 * 都汇到这里,避免多处各写一套「该建还是该删」。
 *
 * 口径(fb13 修正):容器组有两个合法来源 —— ① 关口绑定时的镜像(覆盖式同步);
 * ② 非关口容器自身的组(用户数据:手建 / 【默认】按钮按容器档 ACContainer=P/Q/U/I 建)。
 * 「关口 → 非关口」或绑定失效时旧镜像**残留**(不再自动清空):它已不再随绑定设备刷新,
 * 用户可在【量测】页用【默认】按钮重建。
 */
export function reconcileContainerMeasurementGroups(
  config: ProjectMeasurementConfig,
  nodes: readonly ModelNode[]
): ProjectMeasurementConfig {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  let next = config;
  for (const node of nodes) {
    if (!isContainerKind(node.kind)) {
      continue;
    }
    // 关口判据与导出(activeGatewayBoundDevice)同源:开着口 + 绑定设备仍是本容器成员
    const boundDeviceId = gatewayBoundMemberId(node, byId);
    if (boundDeviceId) {
      next = syncContainerMeasurementGroup(next, node.id, boundDeviceId);
    }
  }
  return next;
}

export function createDefaultMeasurementGroupForNode(
  node: ModelNode,
  config: PlatformMeasurementConfig
): MeasurementGroup | null {
  return createDefaultMeasurementGroupsForNode(node, config)[0] ?? null;
}

export function measurementProfileItemsForNodePosition(
  node: ModelNode,
  config: PlatformMeasurementConfig,
  terminalId?: string
): DeviceMeasurementProfileItem[] {
  const normalizedConfig = normalizeMeasurementConfig(config);
  const profile = measurementProfileForNode(node, normalizedConfig);
  if (!profile || profile.items.length === 0) {
    return [];
  }
  if (terminalId) {
    const terminalExists = node.terminals.some((terminal) => terminal.id === terminalId);
    if (!terminalExists) {
      return [];
    }
    return profile.items.filter((item) => item.position === terminalId);
  }
  return profile.items.filter((item) =>
    item.position === "device" || !item.position
  );
}

function measurementSourcePointForProfileItem(nodeId: string, item: Pick<DeviceMeasurementProfileItem, "measurementTypeId" | "role" | "associatedField">, terminalId?: string): string {
  const sourceKey = item.associatedField || `${item.role ? `${item.role}.` : ""}${item.measurementTypeId}`;
  return terminalId ? `${nodeId}.${terminalId}.${sourceKey}` : `${nodeId}.${sourceKey}`;
}

function defaultMeasurementGroupEstimatedHeight(
  node: ModelNode,
  items: readonly DeviceMeasurementProfileItem[],
  config: PlatformMeasurementConfig
) {
  const visibleItems = items.filter((item) => item.defaultVisible !== false);
  const visibleCount = Math.max(1, visibleItems.length);
  const measurementTypesById = typeById(config.measurementTypes);
  const fontScale = measurementFontScaleForNode(node);
  const maxFontSize = Math.max(
    DEFAULT_TYPE_VALUES.defaultFontSize,
    ...visibleItems.map((item) => {
      const type = measurementTypesById.get(item.measurementTypeId);
      return (item.styleOverride?.fontSize ?? type?.defaultFontSize ?? DEFAULT_TYPE_VALUES.defaultFontSize) * fontScale;
    })
  );
  const lineHeight = measurementRowLineHeight(maxFontSize);
  return visibleCount * lineHeight;
}

function defaultMeasurementGroupDeviceOffsetY(
  node: ModelNode,
  items: readonly DeviceMeasurementProfileItem[] = [],
  config: PlatformMeasurementConfig = DEFAULT_MEASUREMENT_CONFIG
) {
  const baseOffset = Math.round(node.size.height / 2 + 42);
  if (node.params._labelVisible === "0") {
    return baseOffset;
  }
  const labelY = numericNodeParam(node, "_labelY", Math.round(node.size.height / 2 + 22));
  if (labelY < node.size.height / 2) {
    return baseOffset;
  }
  const labelFontSize = Math.max(6, numericNodeParam(node, "_labelFontSize", DEFAULT_DEVICE_LABEL_FONT_SIZE));
  const labelBottom = labelY + labelFontSize * 0.75;
  const measurementHeight = defaultMeasurementGroupEstimatedHeight(node, items, config);
  // 设备名称底边与量测组顶边保留 14px 缓冲间隙，避免贴压
  return Math.max(baseOffset, Math.ceil(labelBottom + 14 + measurementHeight / 2));
}

function defaultMeasurementGroupOffsetForNode(
  node: ModelNode,
  terminal?: ModelNode["terminals"][number],
  items?: readonly DeviceMeasurementProfileItem[],
  config?: PlatformMeasurementConfig
): { x: number; y: number } {
  const rotateOffset = (offset: { x: number; y: number }) => {
    const radians = degreesToRadians(node.rotation);
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    return {
      x: Math.round((offset.x * cos - offset.y * sin) * 10) / 10,
      y: Math.round((offset.x * sin + offset.y * cos) * 10) / 10
    };
  };
  if (!terminal) {
    return { x: 0, y: defaultMeasurementGroupDeviceOffsetY(node, items, config) };
  }
  const anchor = terminal.anchor;
  if (Math.abs(anchor.x) >= Math.abs(anchor.y) && Math.abs(anchor.x) > 0.001) {
    return rotateOffset({ x: Math.sign(anchor.x) * 54, y: 0 });
  }
  if (Math.abs(anchor.y) > 0.001) {
    return rotateOffset({ x: 0, y: Math.sign(anchor.y) * 42 });
  }
  return rotateOffset({ x: 0, y: 42 });
}

export function createDefaultMeasurementGroupsForNode(
  node: ModelNode,
  config: PlatformMeasurementConfig
): MeasurementGroup[] {
  const normalizedConfig = normalizeMeasurementConfig(config);
  const profile = measurementProfileForNode(node, normalizedConfig);
  if (!profile || profile.items.length === 0) {
    return [];
  }
  const groupPositions = [
    { key: "device", terminal: undefined },
    ...node.terminals.map((terminal) => ({ key: terminal.id, terminal }))
  ];
  return groupPositions.flatMap(({ terminal }) => {
    const items = measurementProfileItemsForNodePosition(node, normalizedConfig, terminal?.id);
    if (items.length === 0) {
      return [];
    }
    return {
      id: terminal ? `measurement-${node.id}-${terminal.id}` : `measurement-${node.id}`,
      nodeId: node.id,
      terminalId: terminal?.id,
      visible: false,
      labelVisible: true,
      unitVisible: true,
      backgroundColor: normalizedConfig.groupDefaults.backgroundColor,
      borderColor: normalizedConfig.groupDefaults.borderColor,
      borderStyle: normalizedConfig.groupDefaults.borderStyle,
      borderWidth: normalizedConfig.groupDefaults.borderWidth,
      anchor: "bottom",
      offset: defaultMeasurementGroupOffsetForNode(node, terminal, items, normalizedConfig),
      layout: "vertical",
      items: items.map((item, index) => ({
        id: terminal
          ? `measurement-${node.id}-${terminal.id}-${item.measurementTypeId}-${item.role ?? index}`
          : `measurement-${node.id}-${item.measurementTypeId}-${item.role ?? index}`,
        measurementTypeId: item.measurementTypeId,
        role: item.role,
        sourcePoint: measurementSourcePointForProfileItem(node.id, item, terminal?.id),
        visible: item.defaultVisible !== false,
        labelOverride: item.name ?? item.labelOverride,
        unitOverride: item.unitOverride,
        formatOverride: item.formatOverride,
        decimalsOverride: item.decimalsOverride,
        defaultValue: item.defaultValue ?? 0,
        styleOverride: item.styleOverride
      }))
    };
  });
}

function measurementValuesEqual(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function canonicalMeasurementGroupId(group: Pick<MeasurementGroup, "nodeId" | "terminalId">) {
  return group.terminalId
    ? `measurement-${group.nodeId}-${group.terminalId}`
    : `measurement-${group.nodeId}`;
}

function generatedMeasurementGroupsById(
  nodes: readonly ModelNode[],
  config: PlatformMeasurementConfig
) {
  return new Map(
    nodes.flatMap((node) => createDefaultMeasurementGroupsForNode(node, config))
      .map((group) => [group.id, group] as const)
  );
}

function isManualMeasurementItem(
  item: MeasurementItemBinding,
  group: MeasurementGroup,
  previousGeneratedItemIds: ReadonlySet<string>,
  nextGeneratedItemIds: ReadonlySet<string>
) {
  if (previousGeneratedItemIds.has(item.id) || nextGeneratedItemIds.has(item.id)) {
    return false;
  }
  const prefix = `${group.id}-${item.measurementTypeId}-`;
  if (!item.id.startsWith(prefix)) {
    return true;
  }
  const suffix = item.id.slice(prefix.length);
  return /^[a-z0-9]{6,}-[a-z0-9]{4}$/i.test(suffix);
}

function mergeInheritedMeasurementValue<T>(
  existing: T,
  previousGenerated: T | undefined,
  nextGenerated: T
) {
  if (previousGenerated === undefined) {
    return existing === undefined ? nextGenerated : existing;
  }
  return measurementValuesEqual(existing, previousGenerated) ? nextGenerated : existing;
}

function reconcileGeneratedMeasurementItem(
  existing: MeasurementItemBinding,
  nextGenerated: MeasurementItemBinding,
  previousGenerated?: MeasurementItemBinding
): MeasurementItemBinding {
  return {
    ...existing,
    id: nextGenerated.id,
    measurementTypeId: nextGenerated.measurementTypeId,
    role: nextGenerated.role,
    sourcePoint: nextGenerated.sourcePoint,
    name: mergeInheritedMeasurementValue(existing.name, previousGenerated?.name, nextGenerated.name),
    visible: mergeInheritedMeasurementValue(existing.visible, previousGenerated?.visible, nextGenerated.visible),
    labelOverride: mergeInheritedMeasurementValue(existing.labelOverride, previousGenerated?.labelOverride, nextGenerated.labelOverride),
    unitOverride: mergeInheritedMeasurementValue(existing.unitOverride, previousGenerated?.unitOverride, nextGenerated.unitOverride),
    formatOverride: mergeInheritedMeasurementValue(existing.formatOverride, previousGenerated?.formatOverride, nextGenerated.formatOverride),
    decimalsOverride: mergeInheritedMeasurementValue(existing.decimalsOverride, previousGenerated?.decimalsOverride, nextGenerated.decimalsOverride),
    defaultValue: mergeInheritedMeasurementValue(existing.defaultValue, previousGenerated?.defaultValue, nextGenerated.defaultValue),
    styleOverride: mergeInheritedMeasurementValue(existing.styleOverride, previousGenerated?.styleOverride, nextGenerated.styleOverride)
  };
}

function reconcileGeneratedMeasurementGroup(
  existing: MeasurementGroup,
  nextGenerated: MeasurementGroup,
  previousGenerated: MeasurementGroup | undefined,
  previousConfig: PlatformMeasurementConfig | undefined,
  nextConfig: PlatformMeasurementConfig
): MeasurementGroup {
  const previousItems = new Map((previousGenerated?.items ?? []).map((item) => [item.id, item]));
  const nextItemIds = new Set(nextGenerated.items.map((item) => item.id));
  const previousItemIds = new Set(previousItems.keys());
  const existingItems = new Map(existing.items.map((item) => [item.id, item]));
  const generatedItems = nextGenerated.items.map((item) => {
    const current = existingItems.get(item.id);
    return current ? reconcileGeneratedMeasurementItem(current, item, previousItems.get(item.id)) : item;
  });
  const manualItems = existing.items.filter((item) =>
    !nextItemIds.has(item.id) && isManualMeasurementItem(item, existing, previousItemIds, nextItemIds)
  );
  const previousDefaults = previousConfig?.groupDefaults;
  return {
    ...existing,
    id: nextGenerated.id,
    nodeId: nextGenerated.nodeId,
    terminalId: nextGenerated.terminalId,
    backgroundColor: mergeInheritedMeasurementValue(
      existing.backgroundColor,
      previousGenerated?.backgroundColor ?? previousDefaults?.backgroundColor,
      nextGenerated.backgroundColor ?? nextConfig.groupDefaults.backgroundColor
    ),
    borderColor: mergeInheritedMeasurementValue(
      existing.borderColor,
      previousGenerated?.borderColor ?? previousDefaults?.borderColor,
      nextGenerated.borderColor ?? nextConfig.groupDefaults.borderColor
    ),
    borderStyle: mergeInheritedMeasurementValue(
      existing.borderStyle,
      previousGenerated?.borderStyle ?? previousDefaults?.borderStyle,
      nextGenerated.borderStyle ?? nextConfig.groupDefaults.borderStyle
    ),
    borderWidth: mergeInheritedMeasurementValue(
      existing.borderWidth,
      previousGenerated?.borderWidth ?? previousDefaults?.borderWidth,
      nextGenerated.borderWidth ?? nextConfig.groupDefaults.borderWidth
    ),
    items: [...generatedItems, ...manualItems]
  };
}

export function reconcileProjectMeasurementsWithConfig(
  measurements: ProjectMeasurementConfig,
  nodes: readonly ModelNode[],
  nextConfigInput: PlatformMeasurementConfig,
  previousConfigInput?: PlatformMeasurementConfig
): ProjectMeasurementConfig {
  const normalizedMeasurements = normalizeProjectMeasurements(measurements, nodes);
  const nextConfig = normalizeMeasurementConfig(nextConfigInput);
  const previousConfig = previousConfigInput ? normalizeMeasurementConfig(previousConfigInput) : undefined;
  const nextGeneratedGroups = generatedMeasurementGroupsById(nodes, nextConfig);
  const previousGeneratedGroups = previousConfig
    ? generatedMeasurementGroupsById(nodes, previousConfig)
    : new Map<string, MeasurementGroup>();
  const reconciledGroups: MeasurementGroup[] = [];
  const handledGroupIds = new Set<string>();

  for (const group of normalizedMeasurements.groups) {
    if (group.id !== canonicalMeasurementGroupId(group)) {
      reconciledGroups.push(group);
      continue;
    }
    handledGroupIds.add(group.id);
    const nextGenerated = nextGeneratedGroups.get(group.id);
    const previousGenerated = previousGeneratedGroups.get(group.id);
    if (nextGenerated) {
      reconciledGroups.push(reconcileGeneratedMeasurementGroup(
        group,
        nextGenerated,
        previousGenerated,
        previousConfig,
        nextConfig
      ));
      continue;
    }
    const previousItemIds = new Set((previousGenerated?.items ?? []).map((item) => item.id));
    const manualItems = group.items.filter((item) =>
      isManualMeasurementItem(item, group, previousItemIds, new Set())
    );
    if (manualItems.length > 0) {
      reconciledGroups.push({ ...group, items: manualItems });
    }
  }

  for (const group of nextGeneratedGroups.values()) {
    if (!handledGroupIds.has(group.id)) {
      reconciledGroups.push(group);
    }
  }

  const reconciled: ProjectMeasurementConfig = { version: 1, groups: reconciledGroups };
  return measurementValuesEqual(measurements, reconciled) ? measurements : reconciled;
}

export function resolveMeasurementItemDisplay({
  config,
  node,
  group,
  item
}: {
  config: PlatformMeasurementConfig;
  node: ModelNode;
  group: MeasurementGroup;
  item: MeasurementItemBinding;
}): ResolvedMeasurementDisplay {
  const normalizedConfig = normalizeMeasurementConfig(config);
  const type = normalizedConfig.measurementTypes.find((candidate) => candidate.id === item.measurementTypeId);
  const profileItem = measurementProfileForNode(node, normalizedConfig)
    ?.items.find((candidate) => candidate.measurementTypeId === item.measurementTypeId && (candidate.role ?? "") === (item.role ?? ""));
  const style = {
    ...(profileItem?.styleOverride ?? {}),
    ...(group.groupStyleOverride ?? {}),
    ...(item.styleOverride ?? {})
  };
  return {
    label: item.labelOverride !== undefined
      ? item.labelOverride
      : profileItem?.labelOverride !== undefined
        ? profileItem.labelOverride
        : type?.shortLabel ?? item.measurementTypeId,
    unit: item.unitOverride ?? profileItem?.unitOverride ?? type?.defaultUnit ?? "",
    format: item.formatOverride ?? profileItem?.formatOverride ?? type?.defaultFormat ?? defaultMeasurementDisplayFormat(type?.valueType, type?.defaultDecimals),
    formatOverride: item.formatOverride ?? profileItem?.formatOverride,
    decimals: item.decimalsOverride ?? profileItem?.decimalsOverride ?? type?.defaultDecimals ?? 3,
    color: style.color || type?.defaultColor || DEFAULT_TYPE_VALUES.defaultColor,
    fontFamily: style.fontFamily || type?.defaultFontFamily || DEFAULT_TYPE_VALUES.defaultFontFamily,
    fontSize: style.fontSize ?? type?.defaultFontSize ?? DEFAULT_TYPE_VALUES.defaultFontSize,
    fontWeight: style.fontWeight || type?.defaultFontWeight || DEFAULT_TYPE_VALUES.defaultFontWeight,
    fontStyle: style.fontStyle || "normal",
    textDecoration: style.textDecoration || "none",
    visible: item.visible !== false,
    defaultValue: finiteNumber(item.defaultValue, finiteNumber(profileItem?.defaultValue, type?.defaultValue ?? 0))
  };
}

export function formatMeasurementDisplayValue(
  value: MeasurementRuntimeValue | undefined,
  decimals: number,
  fallbackUnit: string,
  displayFormat?: string
): string {
  const unit = value?.unit ?? fallbackUnit;
  if (!value || value.value === null || value.quality === "missing") {
    return unit ? `-- ${unit}` : "--";
  }
  const rendered = formatMeasurementValue(value.value, displayFormat, decimals);
  return unit ? `${rendered} ${unit}` : rendered;
}

function formatMeasurementValue(
  value: MeasurementRuntimeValue["value"],
  displayFormat: string | undefined,
  decimals: number
): string {
  const format = normalizedMeasurementFormat(displayFormat);
  const match = format?.match(/^%(0)?(\d+)?(?:\.(\d+))?([dfs])$/);
  if (!match) {
    return typeof value === "number"
      ? value.toFixed(clampNumber(decimals, 0, 8))
      : String(value);
  }
  const [, zeroFlag, widthText, precisionText, conversion] = match;
  const width = widthText ? Number(widthText) : 0;
  const precision = precisionText === undefined ? clampNumber(decimals, 0, 8) : Number(precisionText);
  let rendered: string;
  if (conversion === "f") {
    const numeric = Number(value);
    rendered = Number.isFinite(numeric) ? numeric.toFixed(clampNumber(precision, 0, 8)) : String(value);
  } else if (conversion === "d") {
    const numeric = Number(value);
    rendered = Number.isFinite(numeric) ? String(Math.trunc(numeric)) : String(value);
  } else {
    rendered = typeof value === "boolean" ? (value ? "true" : "false") : String(value);
  }
  if (width <= rendered.length) {
    return rendered;
  }
  const padding = width - rendered.length;
  if (zeroFlag && conversion !== "s") {
    if (rendered.startsWith("-")) {
      return `-${"0".repeat(padding)}${rendered.slice(1)}`;
    }
    return `${"0".repeat(padding)}${rendered}`;
  }
  return `${" ".repeat(padding)}${rendered}`;
}
