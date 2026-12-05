// 一次性生成器：把 MATPOWER / OpenDSS 的 IEEE 算例转成插件里的预设数据。
// 用法：node scripts/generate-ieee-presets.mjs
// 原始文件放在 .tmp-ieee/（不入库），输出到 src/plugins/ieee-presets/presets/。
//
// 数据来源：
//   IEEE 39/118/300  https://github.com/matpower/matpower  data/caseNNN.m
//   IEEE 13/34/123/8500  https://github.com/tshort/OpenDSS  Distrib/IEEETestCases/
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = ".tmp-ieee";
const OUT = "src/plugins/ieee-presets/presets";

const read = (name) => readFileSync(join(DIR, name), "utf8");
const num = (value, fallback = 0) => {
  const n = Number(String(value ?? "").replace(/[^\d.eE+-]/g, ""));
  return Number.isFinite(n) ? n : fallback;
};
const round = (value, digits = 6) => Number(value.toFixed(digits));

// ---------------------------------------------------------------- MATPOWER
function parseMatpower(text) {
  const matrix = (name) => {
    const match = new RegExp(`${name}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*;`).exec(text);
    if (!match) return [];
    return match[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/%.*$/, "").trim())
      .filter(Boolean)
      .map((line) => line.split(/[\s,;]+/).filter(Boolean).map(Number));
  };
  return { bus: matrix("mpc.bus"), branch: matrix("mpc.branch"), gen: matrix("mpc.gen") };
}

function matpowerPreset({ id, name, description, source, file, baseMva }) {
  const { bus, branch, gen } = parseMatpower(read(file));
  const buses = bus.map((row) => {
    const [i, , pd, qd, , , , , baseKv] = row;
    return {
      key: String(i),
      label: `Bus ${i}`,
      voltageKv: round(baseKv, 3),
      ...(pd > 0 ? { loadP: round(pd, 3) } : {}),
      ...(qd > 0 ? { loadQ: round(qd, 3) } : {})
    };
  });
  // MATPOWER 的并联电纳记在母线 Bs 上，单独列成电容器/电抗器。
  const shunts = bus
    .map((row) => ({ i: row[0], bs: row[5], baseKv: row[8] }))
    .filter((item) => Math.abs(item.bs) > 1e-6)
    .map((item) => ({
      bus: String(item.i),
      label: `Bus ${item.i} 并联`,
      qMvar: round(item.bs * baseMva, 3),
      voltageKv: round(item.baseKv, 3)
    }));
  const branches = branch.map((row, index) => {
    const [f, t, r, x, b, rateA, , , ratio, , status] = row;
    const isTransformer = Math.abs(ratio) > 1e-9 && Math.abs(ratio - 1) > 1e-6;
    return {
      from: String(f),
      to: String(t),
      label: `L${index + 1}`,
      kind: isTransformer ? "transformer" : "line",
      r: round(r, 6),
      x: round(x, 6),
      ...(Math.abs(b) > 1e-9 ? { b: round(b, 6) } : {}),
      ...(rateA > 0 ? { ratingMva: round(rateA, 3) } : {}),
      ...(isTransformer ? { tap: round(ratio, 6) } : {}),
      ...(status === 0 ? { switch: true } : {})
    };
  });
  const sources = gen.map((row, index) => {
    const [busId, pg, qg, qmax, qmin, vg, , status, pmax] = row;
    return {
      bus: String(busId),
      label: `G${index + 1}`,
      p: round(pg, 3),
      q: round(qg, 3),
      v: round(vg, 4),
      ...(pmax > 0 ? { pMax: round(pmax, 3) } : {}),
      qMax: round(qmax, 3),
      qMin: round(qmin, 3),
      ...(status === 0 ? {} : {})
    };
  });
  return {
    id,
    name,
    category: "transmission",
    description,
    source,
    baseMva,
    branchUnit: "pu",
    buses,
    sources,
    branches,
    ...(shunts.length > 0 ? { shunts } : {})
  };
}

// ---------------------------------------------------------------- OpenDSS
function logicalCommands(text) {
  const commands = [];
  let buffer = "";
  for (const raw of text.split(/\r?\n/)) {
    const stripped = raw.split("!")[0].trim();
    if (!stripped) continue;
    if (stripped.startsWith("~")) {
      buffer += ` ${stripped.slice(1).trim()}`;
      continue;
    }
    if (buffer) commands.push(buffer);
    buffer = stripped;
  }
  if (buffer) commands.push(buffer);
  return commands;
}

function tokenizeProps(text) {
  const tokens = [];
  let current = "";
  let depth = 0;
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (/\s/u.test(ch) && depth === 0) {
      if (current) tokens.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function parseCommand(command) {
  const match = /^new\s+([A-Za-z]+)\.([^\s]+)\s*([\s\S]*)$/i.exec(command);
  if (!match) return null;
  const props = {};
  for (const token of tokenizeProps(match[3])) {
    const at = token.indexOf("=");
    if (at <= 0) continue;
    props[token.slice(0, at).toLowerCase()] = token.slice(at + 1);
  }
  return { type: match[1].toLowerCase(), name: match[2], props, raw: match[3] };
}

const listValue = (raw) =>
  raw === undefined
    ? []
    : raw
        .replace(/^[[(]|[)\]]$/gu, "")
        .split(/[\s,]+/u)
        .map((item) => item.trim())
        .filter(Boolean);

/** 母线名去掉节点号：M1009763.2 -> M1009763；150r.1.2.3 -> 150r。 */
const busName = (raw) => String(raw ?? "").split(".")[0].trim();

function parseCoords(text, csv = false) {
  const coords = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("//")[0].trim();
    if (!line || /^[A-Za-z_]+\s*,/.test(line) && /^[A-Za-z]+\s*,\s*-?\d/.test(line) === false) continue;
    const parts = csv ? line.split(",") : line.split(/[\s,]+/u);
    if (parts.length < 3) continue;
    const [name, x, y] = parts;
    if (!/^[A-Za-z0-9_\-]+$/u.test(name.trim())) continue;
    const px = Number(x);
    const py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
    coords.set(name.trim(), { x: px, y: py });
  }
  return coords;
}

function parseLineCode(props) {
  const code = { name: props.name };
  if (props.r1 !== undefined) {
    code.r1 = num(props.r1);
    code.x1 = num(props.x1);
    code.units = (props.units ?? "km").toLowerCase();
    return code;
  }
  const parseMatrix = (raw) => {
    if (!raw) return null;
    const rows = raw
      .replace(/^[[(]|[)\]]$/gu, "")
      .split("|")
      .map((row) => row.trim().split(/[\s,]+/u).filter(Boolean).map(Number));
    return rows;
  };
  const r = parseMatrix(props.rmatrix);
  const x = parseMatrix(props.xmatrix);
  if (r && x) {
    code.rMatrix = r;
    code.xMatrix = x;
    code.units = (props.units ?? "kft").toLowerCase();
  }
  return code;
}

const LENGTH_TO_KM = { km: 1, m: 0.001, mile: 1.609344, mi: 1.609344, kft: 0.3048, ft: 0.0003048 };

function zFromMatrix(code, units) {
  const r = code.rMatrix;
  const x = code.xMatrix;
  if (!r || !x) return null;
  const r1 = r[0][0] - (r[0][1] ?? 0);
  const x1 = x[0][0] - (x[0][1] ?? 0);
  const scale = LENGTH_TO_KM[units] ?? 1;
  return { rPerKm: r1 / scale, xPerKm: x1 / scale };
}

function parseDss(files) {
  const lineCodes = new Map();
  const lines = [];
  const transformers = [];
  const loads = [];
  const capacitors = [];
  let circuit = { name: "", baseKv: 12.47, bus: "" };
  for (const file of files) {
    for (const command of logicalCommands(read(file))) {
      if (/^clear$/iu.test(command)) continue;
      if (/^new\s+object\s*=\s*circuit/iu.test(command)) {
        const props = {};
        for (const token of tokenizeProps(command.replace(/^new\s+object\s*=\s*circuit\.[^\s]*/iu, ""))) {
          const at = token.indexOf("=");
          if (at > 0) props[token.slice(0, at).toLowerCase()] = token.slice(at + 1);
        }
        circuit = {
          name: (/circuit\.([^\s]+)/iu.exec(command) ?? [])[1] ?? "",
          baseKv: num(props.basekv, 12.47),
          bus: busName(props.bus1 ?? "")
        };
        continue;
      }
      const parsed = parseCommand(command);
      if (!parsed) continue;
      if (parsed.type === "linecode") {
        const code = parseLineCode({ ...parsed.props, name: parsed.name });
        lineCodes.set(parsed.name.toLowerCase(), code);
      } else if (parsed.type === "line") {
        lines.push({ name: parsed.name, props: parsed.props });
      } else if (parsed.type === "transformer") {
        transformers.push({ name: parsed.name, props: parsed.props, raw: parsed.raw });
      } else if (parsed.type === "load") {
        loads.push({ name: parsed.name, props: parsed.props });
      } else if (parsed.type === "capacitor") {
        capacitors.push({ name: parsed.name, props: parsed.props });
      }
    }
  }
  return { lineCodes, lines, transformers, loads, capacitors, circuit };
}

function transformerWindings(props, raw = "") {
  const buses = listValue(props.buses);
  if (buses.length >= 2) {
    return {
      from: busName(buses[0]),
      to: busName(buses[1]),
      fromKv: num(listValue(props.kvs)[0], 0),
      toKv: num(listValue(props.kvs)[1], 0),
      ratingMva: round(num(listValue(props.kvas)[0], 0) / 1000, 4),
      phases: num(props.phases, 3)
    };
  }
  // 逐绕组写法（wdg=1 bus=.. kv=.. kva=..）必须按原始串切分，props 对象会把重复键折叠。
  const text = raw;
  const windings = [];
  for (const piece of text.split(/\bwdg\s*=\s*\d+/iu)) {
    const bus = /\bbus\s*=\s*([^\s]+)/iu.exec(piece);
    if (!bus) continue;
    windings.push({
      bus: busName(bus[1]),
      kv: num((/\bkv\s*=\s*([\d.+-]+)/iu.exec(piece) ?? [])[1], 0),
      kva: num((/\bkva\s*=\s*([\d.+-]+)/iu.exec(piece) ?? [])[1], 0)
    });
  }
  if (windings.length < 2) return null;
  return {
    from: windings[0].bus,
    to: windings[1].bus,
    fromKv: windings[0].kv,
    toKv: windings[1].kv,
    ratingMva: round(windings[0].kva / 1000, 4),
    phases: num(props.phases, 1)
  };
}

function buildFromDss({ id, name, description, source, files, coordsFile, coordsCsv, baseKv, baseMva }) {
  const parsed = parseDss(files);
  const coords = coordsFile ? parseCoords(read(coordsFile), Boolean(coordsCsv)) : new Map();
  const busKv = new Map();
  const branches = [];
  const loads = [];
  const shunts = [];
  const sourceBuses = new Set();

  const setBusKv = (bus, kv) => {
    if (!bus) return;
    if (!busKv.has(bus) || (kv > 0 && busKv.get(bus) <= 0)) busKv.set(bus, kv);
  };
  const circuitKv = baseKv ?? parsed.circuit.baseKv ?? 12.47;
  if (parsed.circuit.bus) {
    setBusKv(parsed.circuit.bus, circuitKv);
    sourceBuses.add(parsed.circuit.bus);
  }

  for (const item of parsed.lines) {
    const from = busName(item.props.bus1);
    const to = busName(item.props.bus2);
    if (!from || !to || from === to) continue;
    const lengthUnit = (item.props.units ?? "kft").toLowerCase();
    const length = num(item.props.length, 0);
    const lengthKm = length * (LENGTH_TO_KM[lengthUnit] ?? 0);
    const lengthKft = lengthKm / LENGTH_TO_KM.kft;
    const code = parsed.lineCodes.get((item.props.linecode ?? "").toLowerCase());
    let rPerKm;
    let xPerKm;
    if (item.props.r1 !== undefined) {
      rPerKm = num(item.props.r1);
      xPerKm = num(item.props.x1);
      const own = (item.props.units ?? "km").toLowerCase();
      const scale = LENGTH_TO_KM[own] ?? 1;
      if (scale !== 1) {
        rPerKm /= scale;
        xPerKm /= scale;
      }
    } else if (code?.r1 !== undefined) {
      rPerKm = code.r1;
      xPerKm = code.x1;
      const scale = LENGTH_TO_KM[code.units ?? "km"] ?? 1;
      if (scale !== 1) {
        rPerKm /= scale;
        xPerKm /= scale;
      }
    } else if (code) {
      const z = zFromMatrix(code, lengthUnit);
      if (z) {
        rPerKm = z.rPerKm / (LENGTH_TO_KM[lengthUnit] ?? 1) * (LENGTH_TO_KM.km ?? 1);
        // 上式仅用于消歧；直接用矩阵单值乘以长度单位换算。
        rPerKm = z.rPerKm;
        xPerKm = z.xPerKm;
      }
    }
    const rOhm = round((rPerKm ?? 0.2) * lengthKm, 6);
    const xOhm = round((xPerKm ?? 0.4) * lengthKm, 6);
    branches.push({
      from,
      to,
      label: item.name,
      kind: "line",
      rOhm,
      xOhm,
      lengthFt: round(lengthKft * 1000, 2),
      phases: num(item.props.phases, 3)
    });
    if (!busKv.has(to)) busKv.set(to, busKv.get(from) ?? circuitKv);
    if (!busKv.has(from)) busKv.set(from, busKv.get(to) ?? circuitKv);
  }

  for (const item of parsed.transformers) {
    const winding = transformerWindings(item.props, item.raw);
    if (!winding) continue;
    const xPercent = num(item.props.xhl, 0) > 0 ? num(item.props.xhl, 0) : num(item.props.x, 0);
    branches.push({
      from: winding.from,
      to: winding.to,
      label: item.name,
      kind: "transformer",
      tap: num(item.props.tap ?? listValue(item.props.taps)[0], 1) || 1,
      fromKv: winding.fromKv,
      toKv: winding.toKv,
      ratingMva: winding.ratingMva || undefined,
      phases: winding.phases,
      ...(xPercent > 0 ? { xPercent: round(xPercent, 4) } : {})
    });
    if (winding.fromKv > 0) setBusKv(winding.from, winding.fromKv);
    if (winding.toKv > 0) setBusKv(winding.to, winding.toKv);
  }

  for (const item of parsed.loads) {
    const bus = busName(item.props.bus1);
    if (!bus) continue;
    const kw = num(item.props.kw, 0);
    const pf = num(item.props.pf, 0);
    const kvar = item.props.kvar !== undefined ? num(item.props.kvar, 0) : pf > 0 ? kw * Math.tan(Math.acos(pf)) : 0;
    loads.push({
      bus,
      label: item.name,
      p: round(kw / 1000, 6),
      q: round(kvar / 1000, 6),
      voltageKv: round(num(item.props.kv, 0), 4),
      phases: num(item.props.phases, 1)
    });
    if (!busKv.has(bus)) setBusKv(bus, num(item.props.kv, circuitKv * 0.24));
  }

  for (const item of parsed.capacitors) {
    const bus = busName(item.props.bus1);
    if (!bus) continue;
    shunts.push({
      bus,
      label: item.name,
      qMvar: round(num(item.props.kvar ?? item.props.kvar_ ?? 0, 0) / 1000, 6),
      voltageKv: round(num(item.props.kv, 0), 4)
    });
    if (!busKv.has(bus)) setBusKv(bus, num(item.props.kv, circuitKv));
  }

  // 未标定电压的母线：沿支路 BFS 继承上游电压。
  const adjacency = new Map();
  for (const branch of branches) {
    if (!adjacency.has(branch.from)) adjacency.set(branch.from, []);
    if (!adjacency.has(branch.to)) adjacency.set(branch.to, []);
    adjacency.get(branch.from).push(branch.to);
    adjacency.get(branch.to).push(branch.from);
  }
  const queue = [...busKv.keys()];
  while (queue.length > 0) {
    const bus = queue.shift();
    for (const next of adjacency.get(bus) ?? []) {
      if (!busKv.has(next)) {
        busKv.set(next, busKv.get(bus));
        queue.push(next);
      }
    }
  }

  const sources = [];
  if (sourceBuses.size === 0) {
    const declared = [...busKv.keys()].find((bus) => /^sourcebus$/iu.test(bus));
    if (declared) sourceBuses.add(declared);
    else if (branches.length > 0) sourceBuses.add(branches[0].from);
  }
  for (const bus of sourceBuses) {
    sources.push({
      bus,
      label: "变电站电源",
      p: 0,
      q: 0,
      v: 1,
      voltageKv: round(busKv.get(bus) ?? circuitKv, 4),
      substation: true
    });
  }

  // 坐标：先用文件里的坐标，缺的沿树向外推开。
  const allBuses = new Set([...busKv.keys()]);
  for (const branch of branches) {
    allBuses.add(branch.from);
    allBuses.add(branch.to);
  }
  for (const load of loads) allBuses.add(load.bus);
  for (const shunt of shunts) allBuses.add(shunt.bus);
  for (const source of sources) allBuses.add(source.bus);

  const placed = new Map();
  for (const bus of allBuses) if (coords.has(bus)) placed.set(bus, { ...coords.get(bus) });
  // 外推步长用「两端都有坐标的支路」的中位长度，保证补出来的点与真实坐标同一量纲；
  // 否则合成点会落到原点附近，与投影坐标（百万级英尺）差出整个画布。
  const knownLengths = branches
    .filter((branch) => coords.has(branch.from) && coords.has(branch.to))
    .map((branch) => {
      const from = coords.get(branch.from);
      const to = coords.get(branch.to);
      return Math.hypot(to.x - from.x, to.y - from.y);
    })
    .filter((length) => Number.isFinite(length) && length > 0)
    .sort((first, second) => first - second);
  const step = knownLengths.length > 0 ? knownLengths[Math.floor(knownLengths.length / 2)] : 40;
  const pending = [...allBuses].filter((bus) => !placed.has(bus));
  for (const source of sources) {
    if (placed.has(source.bus)) continue;
    const neighbour = (adjacency.get(source.bus) ?? []).find((next) => placed.has(next));
    if (neighbour) {
      const base = placed.get(neighbour);
      placed.set(source.bus, { x: base.x - step, y: base.y });
    }
  }
  let guard = pending.length * 4;
  while (pending.length > 0 && guard > 0) {
    guard -= 1;
    for (let index = pending.length - 1; index >= 0; index -= 1) {
      const bus = pending[index];
      const neighbours = (adjacency.get(bus) ?? []).filter((next) => placed.has(next));
      if (neighbours.length === 0) continue;
      const base = placed.get(neighbours[0]);
      const angle = (index * 2.399963) % (Math.PI * 2);
      const distance = step * (0.9 + (index % 5) * 0.08);
      placed.set(bus, {
        x: base.x + Math.cos(angle) * distance,
        y: base.y + Math.sin(angle) * distance
      });
      pending.splice(index, 1);
    }
  }
  for (const bus of pending) {
    const neighbour = (adjacency.get(bus) ?? []).find((next) => placed.has(next));
    const base = neighbour ? placed.get(neighbour) : { x: 0, y: 0 };
    placed.set(bus, { x: base.x + step, y: base.y });
  }

  const buses = [...allBuses].map((bus) => {
    const loadsHere = loads.filter((load) => load.bus === bus);
    const p = loadsHere.reduce((sum, load) => sum + load.p, 0);
    const q = loadsHere.reduce((sum, load) => sum + load.q, 0);
    const coord = placed.get(bus) ?? { x: 0, y: 0 };
    return {
      key: bus,
      label: bus,
      voltageKv: round(busKv.get(bus) ?? circuitKv, 4),
      x: round(coord.x, 3),
      y: round(-coord.y, 3),
      ...(p > 0 ? { loadP: round(p, 6) } : {}),
      ...(q > 0 ? { loadQ: round(q, 6) } : {})
    };
  });

  return {
    id,
    name,
    category: "distribution",
    description,
    source,
    baseMva,
    branchUnit: "ohm",
    buses,
    sources,
    branches,
    ...(loads.length > 0 ? { loads } : {}),
    ...(shunts.length > 0 ? { shunts } : {})
  };
}

// ---------------------------------------------------------------- emit
const numberList = (value) => JSON.stringify(value).replace(/"/gu, "");

function emitTs(preset) {
  const lines = [];
  const push = (line) => lines.push(line);
  push(`import type { IeeePreset } from "../types.ts";`);
  push("");
  push(`// 由 scripts/generate-ieee-presets.mjs 生成，请勿手工编辑。`);
  push(`// 数据来源：${preset.source}`);
  push(`export const ${preset.id.toUpperCase().replace(/-/gu, "_")}: IeeePreset = {`);
  push(`  id: ${JSON.stringify(preset.id)},`);
  push(`  name: ${JSON.stringify(preset.name)},`);
  push(`  category: ${JSON.stringify(preset.category)},`);
  push(`  description: ${JSON.stringify(preset.description)},`);
  push(`  source: ${JSON.stringify(preset.source)},`);
  push(`  baseMva: ${preset.baseMva},`);
  push(`  branchUnit: ${JSON.stringify(preset.branchUnit)},`);
  push(`  buses: [`);
  for (const bus of preset.buses) {
    const fields = [`key: ${JSON.stringify(bus.key)}`, `label: ${JSON.stringify(bus.label)}`, `voltageKv: ${bus.voltageKv}`];
    if (bus.x !== undefined) fields.push(`x: ${bus.x}`);
    if (bus.y !== undefined) fields.push(`y: ${bus.y}`);
    if (bus.loadP !== undefined) fields.push(`loadP: ${bus.loadP}`);
    if (bus.loadQ !== undefined) fields.push(`loadQ: ${bus.loadQ}`);
    push(`    { ${fields.join(", ")} },`);
  }
  push(`  ],`);
  push(`  sources: [`);
  for (const source of preset.sources) push(`    ${JSON.stringify(source)},`);
  push(`  ],`);
  push(`  branches: [`);
  for (const branch of preset.branches) push(`    ${JSON.stringify(branch)},`);
  push(`  ],`);
  if (preset.loads) {
    push(`  loads: [`);
    for (const load of preset.loads) push(`    ${JSON.stringify(load)},`);
    push(`  ],`);
  }
  if (preset.shunts) {
    push(`  shunts: [`);
    for (const shunt of preset.shunts) push(`    ${JSON.stringify(shunt)},`);
    push(`  ],`);
  }
  push(`};`);
  push("");
  return lines.join("\n");
}

const presets = [
  {
    preset: matpowerPreset({
      id: "ieee118",
      name: "IEEE 118 节点（主网）",
      description: "118 母线 186 支路 54 台机组，1970 年代美国中西部电网等值系统。",
      source: "MATPOWER case118 (https://github.com/matpower/matpower)",
      file: "case118.m",
      baseMva: 100
    }),
    file: "ieee118.ts"
  },
  {
    preset: matpowerPreset({
      id: "ieee300",
      name: "IEEE 300 节点（主网）",
      description: "300 母线 411 支路 69 台机组，含并联电纳与变压器分接头的大规模算例。",
      source: "MATPOWER case300 (https://github.com/matpower/matpower)",
      file: "case300.m",
      baseMva: 100
    }),
    file: "ieee300.ts"
  },
  {
    preset: buildFromDss({
      id: "ieee34",
      name: "IEEE 34 节点（配网）",
      description: "24.9 kV 长馈线，含单相分支、两台调压变压器与并联电容器。",
      source: "OpenDSS 34Bus/ieee34Mod1.dss (https://github.com/tshort/OpenDSS)",
      files: ["34Bus_ieee34Mod1.dss", "34Bus_IEEELineCodes.DSS"],
      coordsFile: "34Bus_IEEE34_BusXY.csv",
      coordsCsv: true,
      baseMva: 1
    }),
    file: "ieee34.ts"
  },
  {
    preset: buildFromDss({
      id: "ieee123",
      name: "IEEE 123 节点（配网）",
      description: "4.16 kV 三相不平衡馈线，含四组调压器、多台单相负荷与电容器。",
      source: "OpenDSS 123Bus/IEEE123Master.dss (https://github.com/tshort/OpenDSS)",
      files: ["123Bus_IEEE123Master.dss", "123Bus_IEEELineCodes.DSS", "123Bus_IEEE123Loads.DSS", "123Bus_IEEE123Regulators.DSS"],
      coordsFile: "123Bus_BusCoords.dat",
      baseMva: 1
    }),
    file: "ieee123.ts"
  }
];

for (const { preset, file } of presets) {
  writeFileSync(join(OUT, file), emitTs(preset), "utf8");
  console.log(`${file}: ${preset.buses.length} buses / ${preset.branches.length} branches / ${preset.sources.length} sources / ${preset.loads?.length ?? 0} loads / ${preset.shunts?.length ?? 0} shunts`);
}

// 8500 节点算例体积大，用索引形式存 JSON，运行时再展开。
{
  const preset = buildFromDss({
    id: "ieee8500",
    name: "IEEE 8500 节点（配网大算例）",
    description: "12.47 kV 馈线全量算例，含 1177 台服务变压器、三相与单相分支、调压器与电容器。",
    source: "OpenDSS 8500-Node/Master.dss (https://github.com/tshort/OpenDSS)",
    files: [
      "8500-Node_Master.dss",
      "8500-Node_Lines.dss",
      "8500-Node_Triplex_Lines.DSS",
      "8500-Node_Transformers.dss",
      "8500-Node_LoadXfmrs.dss",
      "8500-Node_Regulators.dss",
      "8500-Node_Capacitors.dss",
      "8500-Node_Loads.dss",
      "8500-Node_LineCodes.dss",
      "8500-Node_LineCodes2.DSS",
      "8500-Node_Triplex_Linecodes.dss"
    ],
    coordsFile: "8500-Node_Buscoords.dss",
    baseMva: 1
  });
  const index = new Map(preset.buses.map((bus, position) => [bus.key, position]));
  const buses = preset.buses.map((bus) => [bus.key, bus.voltageKv, bus.x ?? 0, bus.y ?? 0]);
  const branches = preset.branches.map((branch) => {
    const row = [index.get(branch.from), index.get(branch.to), branch.kind === "transformer" ? 1 : 0];
    row.push(branch.r, branch.x, branch.rOhm ?? 0, branch.xOhm ?? 0, branch.ratingMva ?? 0);
    return row;
  });
  const loads = (preset.loads ?? []).map((load) => [index.get(load.bus), load.p, load.q]);
  const shunts = (preset.shunts ?? []).map((shunt) => [index.get(shunt.bus), shunt.qMvar]);
  const compact = {
    id: preset.id,
    name: preset.name,
    description: preset.description,
    source: preset.source,
    buses,
    branches,
    loads,
    shunts
  };
  writeFileSync(join(OUT, "ieee8500.json"), JSON.stringify(compact), "utf8");
  console.log(`ieee8500.json: ${buses.length} buses / ${branches.length} branches / ${loads.length} loads / ${shunts.length} shunts`);
}

void numberList;
