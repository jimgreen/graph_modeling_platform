// 数据来源：EPRI IEEE 13 Node Test Feeder（OpenDSS IEEE13Nodeckt.dss）
// 16 个母线、12 条线段 + 1 个开关、1 台调压器组 + 1 台配变、15 个负荷点、2 组并联电容器。
// 线型阻抗按三相矩阵对角元均值 × 长度（ft → mile）换算为 Ω；原始矩阵见源文件。
// 母线电压列为线电压，负荷额定电压按相电压（2.4 / 0.277 kV）原样保留。
import type { IeeePreset } from "../types.ts";

export const IEEE13: IeeePreset = {
  id: "ieee13",
  name: "IEEE 13 节点（配网馈线）",
  category: "distribution",
  description:
    "三相不平衡配网标准算例：4.16 kV 主干、2.4 kV 调压段、0.48 kV 单相支线，含调压器、配变、并联电容器与常闭开关。",
  source: "IEEE PES Test Feeder / OpenDSS IEEE13Nodeckt.dss",
  baseMva: 5,
  branchUnit: "ohm",
  buses: [
    { key: "RG60", label: "RG60", voltageKv: 4.16 },
    { key: "632", label: "632", voltageKv: 4.16 },
    { key: "670", label: "670", voltageKv: 4.16 },
    { key: "671", label: "671", voltageKv: 4.16 },
    { key: "680", label: "680", voltageKv: 4.16 },
    { key: "633", label: "633", voltageKv: 4.16 },
    { key: "645", label: "645", voltageKv: 4.16 },
    { key: "646", label: "646", voltageKv: 4.16 },
    { key: "692", label: "692", voltageKv: 4.16 },
    { key: "675", label: "675", voltageKv: 4.16 },
    { key: "684", label: "684", voltageKv: 4.16 },
    { key: "611", label: "611", voltageKv: 4.16 },
    { key: "652", label: "652", voltageKv: 4.16 },
    { key: "650", label: "650", voltageKv: 4.16 },
    { key: "634", label: "634", voltageKv: 0.48 }
  ],
  sources: [
    { bus: "650", label: "变电站电源", p: 0, q: 0, v: 1.0, voltageKv: 115, substation: true }
  ],
  branches: [
    { from: "RG60", to: "632", label: "线段 RG60-632", kind: "line", rOhm: 0.12947, xOhm: 0.391477, lengthFt: 2000, phases: 3 },
    { from: "632", to: "670", label: "线段 632-670", kind: "line", rOhm: 0.043178, xOhm: 0.130558, lengthFt: 667, phases: 3 },
    { from: "670", to: "671", label: "线段 670-671", kind: "line", rOhm: 0.086292, xOhm: 0.26092, lengthFt: 1333, phases: 3 },
    { from: "671", to: "680", label: "线段 671-680", kind: "line", rOhm: 0.064735, xOhm: 0.195739, lengthFt: 1000, phases: 3 },
    { from: "632", to: "633", label: "线段 632-633", kind: "line", rOhm: 0.070824, xOhm: 0.113349, lengthFt: 500, phases: 3 },
    { from: "632", to: "645", label: "线段 632-645", kind: "line", rOhm: 0.125625, xOhm: 0.12803, lengthFt: 500, phases: 2 },
    { from: "645", to: "646", label: "线段 645-646", kind: "line", rOhm: 0.075375, xOhm: 0.076818, lengthFt: 300, phases: 2 },
    { from: "692", to: "675", label: "线段 692-675", kind: "line", rOhm: 0.074656, xOhm: 0.040196, lengthFt: 500, phases: 3 },
    { from: "671", to: "684", label: "线段 671-684", kind: "line", rOhm: 0.075375, xOhm: 0.076818, lengthFt: 300, phases: 2 },
    { from: "684", to: "611", label: "线段 684-611", kind: "line", rOhm: 0.075523, xOhm: 0.076562, lengthFt: 300, phases: 1 },
    { from: "684", to: "652", label: "线段 684-652", kind: "line", rOhm: 0.203409, xOhm: 0.077636, lengthFt: 800, phases: 1 },
    { from: "671", to: "692", label: "开关 671-692", kind: "line", rOhm: 0, xOhm: 0, lengthFt: 0, phases: 3, switch: true },
    { from: "633", to: "634", label: "配变 XFM1", kind: "transformer", fromKv: 4.16, toKv: 0.48, ratingMva: 0.5, xPercent: 2 },
    { from: "650", to: "RG60", label: "调压器组 Reg1-3", kind: "transformer", fromKv: 4.16, toKv: 4.16, ratingMva: 4.998, xPercent: 1 }
  ],
  loads: [
    { bus: "671", label: "671", p: 1.155, q: 0.66, voltageKv: 4.16, phases: 3 },
    { bus: "634", label: "634a", p: 0.16, q: 0.11, voltageKv: 0.277, phases: 1 },
    { bus: "634", label: "634b", p: 0.12, q: 0.09, voltageKv: 0.277, phases: 1 },
    { bus: "634", label: "634c", p: 0.12, q: 0.09, voltageKv: 0.277, phases: 1 },
    { bus: "645", label: "645", p: 0.17, q: 0.125, voltageKv: 2.4, phases: 1 },
    { bus: "646", label: "646", p: 0.23, q: 0.132, voltageKv: 4.16, phases: 1 },
    { bus: "692", label: "692", p: 0.17, q: 0.151, voltageKv: 4.16, phases: 1 },
    { bus: "675", label: "675a", p: 0.485, q: 0.19, voltageKv: 2.4, phases: 1 },
    { bus: "675", label: "675b", p: 0.068, q: 0.06, voltageKv: 2.4, phases: 1 },
    { bus: "675", label: "675c", p: 0.29, q: 0.212, voltageKv: 2.4, phases: 1 },
    { bus: "611", label: "611", p: 0.17, q: 0.08, voltageKv: 2.4, phases: 1 },
    { bus: "652", label: "652", p: 0.128, q: 0.086, voltageKv: 2.4, phases: 1 },
    { bus: "670", label: "670a", p: 0.017, q: 0.01, voltageKv: 2.4, phases: 1 },
    { bus: "670", label: "670b", p: 0.066, q: 0.038, voltageKv: 2.4, phases: 1 },
    { bus: "670", label: "670c", p: 0.117, q: 0.068, voltageKv: 2.4, phases: 1 }
  ],
  shunts: [
    { bus: "675", label: "Cap1", qMvar: 0.6, voltageKv: 4.16 },
    { bus: "611", label: "Cap2", qMvar: 0.1, voltageKv: 2.4 }
  ]
};
