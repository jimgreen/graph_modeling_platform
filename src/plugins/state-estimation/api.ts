import { parseStateEstimationResponse, type StateEstimationResult } from "./stateEstimation";

const MAX_E_FILE_BYTES = 64 * 1024 * 1024;
export async function runStateEstimation(fetchImpl: typeof fetch, endpoint: string, eFile: Uint8Array, signal?: AbortSignal): Promise<StateEstimationResult> {
  if (eFile.byteLength > MAX_E_FILE_BYTES) throw new Error("E 文件超过 64 MiB 限制");
  let binary = "";
  for (let index = 0; index < eFile.length; index += 0x8000) binary += String.fromCharCode(...eFile.subarray(index, index + 0x8000));
  const response = await fetchImpl(endpoint, { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ algorithm: "se", input_source: { content_base64: btoa(binary), encoding: "gbk" }, options: { mode: "auto" } }) });
  if (!response.ok) throw new Error(`状态估计请求失败：HTTP ${response.status}`);
  return parseStateEstimationResponse(await response.json());
}
