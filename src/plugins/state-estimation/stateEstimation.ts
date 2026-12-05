export type StateEstimationMeter = { id: string; nodeId?: string; field: string; value: number; rawValue?: number; error?: number };
export type StateEstimationResult = { ok: boolean; converged: boolean; meters: StateEstimationMeter[]; error?: string };
export function parseStateEstimationResponse(payload: unknown): StateEstimationResult {
  const root = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const summary = root.summary && typeof root.summary === "object" ? root.summary as Record<string, unknown> : {};
  const raw = Array.isArray(summary.meters_est) ? summary.meters_est : [];
  const seen = new Set<string>();
  const meters: StateEstimationMeter[] = [];
  for (const item of raw) { if (!item || typeof item !== "object") throw new Error("meters_est contains invalid item"); const row = item as Record<string, unknown>; const id = String(row.id ?? row.measurement_id ?? "").trim(); const field = String(row.field ?? row.measurement_field ?? "").trim(); const value = Number(row.estimated_value ?? row.se_value ?? row.value); if (!id || !field || !Number.isFinite(value)) throw new Error("meters_est contains invalid measurement"); if (seen.has(id)) throw new Error(`duplicate estimated measurement: ${id}`); seen.add(id); meters.push({ id, field, value, ...(row.node_id ? { nodeId: String(row.node_id) } : {}), ...(Number.isFinite(Number(row.raw_value)) ? { rawValue: Number(row.raw_value) } : {}), ...(Number.isFinite(Number(row.error)) ? { error: Number(row.error) } : {}) }); }
  return { ok: root.ok !== false, converged: Boolean(summary.converged), meters, ...(root.error ? { error: String(root.error) } : {}) };
}
