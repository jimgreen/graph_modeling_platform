// /webgrp/v1 控制台写操作域 handler：经 WS 双向指令通道下发到前端 __appScope 程序化方法。
// 依赖 runtimeWs 挂载后注入的 { sendCommandToClient }。
// 所有接口 POST + JSON body，query 可带 clientId（不指定则按调用方所在空间取该空间最近活跃客户端，
// 见 createV1ControlRoutes）。
// 写操作实时执行：no-store 信封。
//
// sendCommandToClient 语义：成功 resolve(裸 data)；失败 reject(Error 带 code)。
//   - NoOnlineClientError   → code "no-online-client" → 503
//   - CommandTimeoutError   → code "ws-timeout"        → 503
//   - 前端透传错误          → error.code（如 bad-request/control-failed/internal）→ 按 v1Response 映射

import { sendV1JsonNoStore, sendV1Error, sendV1PayloadTooLarge } from "./v1Response.mjs";
import { NoOnlineClientError, CommandTimeoutError } from "./runtimeRegistry.mjs";
// JSON body 读取单源（原先 control/runtime/e-file 各有一份，只差上限常量）。
// 这里用默认上限 1MB（审查 B-P0-2）：控制指令均为小 JSON，超限直接 413，防恶意大 body 打爆内存。
import { readJsonBody } from "./readJsonBody.mjs";

// 取 query clientId（trim），空串视为未指定
function readClientId(url) {
  const raw = url.searchParams.get("clientId") ?? "";
  return raw.trim() || null;
}

function parseSchemeId(value) {
  if (value === undefined || value === null) return { value: null };
  const numeric = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim()
      ? Number(value.trim())
      : NaN;
  if (!Number.isSafeInteger(numeric) || numeric <= 0) {
    return { error: "schemeId 必须是正安全整数。" };
  }
  return { value: numeric };
}

// 统一处理 sendCommandToClient reject → v1 错误响应
function handleCommandError(response, error) {
  if (error instanceof NoOnlineClientError) {
    sendV1Error(response, "no-online-client", error.message);
    return;
  }
  if (error instanceof CommandTimeoutError) {
    sendV1Error(response, "ws-timeout", error.message);
    return;
  }
  const code = error?.code ?? "control-failed";
  const message = error instanceof Error ? error.message : "前端指令执行失败。";
  sendV1Error(response, code, message);
}

// 通用指令下发：sendCommandToClient 成功→裸 data→no-store 信封；失败→错误码映射
async function relayCommand(response, commandPromise) {
  try {
    const data = await commandPromise;
    await sendV1JsonNoStore(response, data);
  } catch (error) {
    handleCommandError(response, error);
  }
}

// /webgrp/v1/control/device/add —— 新增图元
// body: { kind, x?, y?, attrs? } → 回执 { id }
export async function handleControlDeviceAdd({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
}
  const { kind, x, y, attrs } = payload ?? {};
  if (!kind || typeof kind !== "string") {
    sendV1Error(response, "bad-request", "kind 必填。");
    return;
  }
  const params = { kind };
  // 坐标必须是有限数。Number("abc") 是 NaN，无校验就经 WS 下发，
  // 前端把 NaN 写进节点坐标 → 画布上节点消失，保存后文件带 NaN。
  // 转换不成即 400，不下发。
  if (x !== undefined) {
    const numericX = Number(x);
    if (!Number.isFinite(numericX)) {
      sendV1Error(response, "bad-request", "x 必须是数值。");
      return;
    }
    params.x = numericX;
  }
  if (y !== undefined) {
    const numericY = Number(y);
    if (!Number.isFinite(numericY)) {
      sendV1Error(response, "bad-request", "y 必须是数值。");
      return;
    }
    params.y = numericY;
  }
  if (attrs !== undefined) {
    params.attrs = attrs;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.device.add", params));
}

// /webgrp/v1/control/scheme/create —— 新建方案
// body: { name, parentSchemeId? } → 回执 { id, name, path }
export async function handleControlSchemeCreate({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
}
  const { name, parentSchemeId: rawParentSchemeId } = payload ?? {};
  const parentSchemeId = parseSchemeId(rawParentSchemeId);
  if (parentSchemeId.error) {
    sendV1Error(response, "bad-request", parentSchemeId.error);
    return;
  }
  if (!name || typeof name !== "string" || !name.trim()) {
    sendV1Error(response, "bad-request", "name 必填。");
    return;
  }
  const params = { name };
  if (parentSchemeId.value !== null) {
    params.parentSchemeId = parentSchemeId.value;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.scheme.create", params));
}

// /webgrp/v1/control/model/create —— 新建模型
// body: { name, modelType, schemeId? } → 回执 { id, name, schemeId, modelType, idx }
export async function handleControlModelCreate({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
}
  const { name, schemeId: rawSchemeId, modelType } = payload ?? {};
  const parsedSchemeId = parseSchemeId(rawSchemeId);
  if (parsedSchemeId.error) {
    sendV1Error(response, "bad-request", parsedSchemeId.error);
    return;
  }
  if (!name || typeof name !== "string" || !name.trim()) {
    sendV1Error(response, "bad-request", "name 必填。");
    return;
  }
  if (!["微网", "厂站", "馈线", "台区", "其他"].includes(modelType)) {
    sendV1Error(response, "bad-request", "modelType 须为微网、厂站、馈线、台区或其他。");
    return;
  }
  const params = { name, modelType };
  if (parsedSchemeId.value !== null) {
    params.schemeId = parsedSchemeId.value;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.model.create", params));
}

// /webgrp/v1/control/devices/select —— 选中图元
// body: { ids: string[], mode?: "set" | "add" | "toggle" } → 回执 { selectedIds }
export async function handleControlDevicesSelect({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
}
  const { ids, mode } = payload ?? {};
  if (!Array.isArray(ids)) {
    sendV1Error(response, "bad-request", "ids 须为字符串数组。");
    return;
  }
  const params = { ids };
  // 缺省（mode === undefined）仍合法且不下发该字段；只有给了才校验取值域，
  // 判据是 `mode !== undefined` 而非真值 —— 否则「不传」会被误判成非法。
  if (mode !== undefined) {
    if (!["set", "add", "toggle"].includes(mode)) {
      sendV1Error(response, "bad-request", "mode 须为 set、add 或 toggle。");
      return;
    }
    params.mode = mode;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.devices.select", params));
}

// /webgrp/v1/control/devices/group —— 将当前选中图元组合
// 无 body → 回执 { groupId, name }
export async function handleControlDevicesGroup({ url, response }, ctx) {
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.devices.group", {}));
}

// /webgrp/v1/control/device/delete —— 删除图元
// body: { ids?: string[] } → 回执 { deletedIds }；ids 缺省取当前选中
export async function handleControlDeviceDelete({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
}
  const { ids } = payload ?? {};
  const params = {};
  if (ids !== undefined) {
    if (!Array.isArray(ids)) {
      sendV1Error(response, "bad-request", "ids 须为字符串数组。");
      return;
    }
    params.ids = ids;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.device.delete", params));
}

// /webgrp/v1/control/device/property/update —— 修改图元属性
// body: { id, category: "graphic"|"model"|"measurement", patch } → 回执 { id, category, patched }
export async function handleControlDevicePropertyUpdate({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
}
  const { id, category, patch } = payload ?? {};
  if (!id || typeof id !== "string") {
    sendV1Error(response, "bad-request", "id 必填。");
    return;
  }
  if (!category || typeof category !== "string") {
    sendV1Error(response, "bad-request", "category 必填。");
    return;
  }
  if (!["graphic", "model", "measurement"].includes(category)) {
    sendV1Error(response, "bad-request", "category 须为 graphic、model 或 measurement。");
    return;
  }
  if (!patch || typeof patch !== "object") {
    sendV1Error(response, "bad-request", "patch 须为对象。");
    return;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.device.property.update", { id, category, patch }));
}

// /webgrp/v1/control/save —— 显式落盘
// body: { scope: "currentModel"|"schemeTree" } → 回执 { saved: true, scope }
export async function handleControlSave({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
}
  const { scope } = payload ?? {};
  if (scope !== "currentModel" && scope !== "schemeTree") {
    sendV1Error(response, "bad-request", "scope 须为 currentModel 或 schemeTree。");
    return;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.save", { scope }));
}

// /webgrp/v1/control/template/saveFromSelection —— 从选中组合保存为模板
// body: { name, componentLibrary, categoryLibraryName? } → 回执 { templateKind }
export async function handleControlTemplateSaveFromSelection({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
}
  const { name } = payload ?? {};
  const componentLibrary = payload?.componentLibrary ?? payload?.componentType;
  const categoryLibraryName = payload?.categoryLibraryName ?? payload?.attributeLibraryName;
  if (!name || typeof name !== "string" || !name.trim()) {
    sendV1Error(response, "bad-request", "name 必填。");
    return;
  }
  if (!componentLibrary || typeof componentLibrary !== "string" || !componentLibrary.trim()) {
    sendV1Error(response, "bad-request", "componentLibrary 必填。");
    return;
  }
  const params = { name, componentLibrary };
  if (categoryLibraryName !== undefined) {
    params.categoryLibraryName = categoryLibraryName;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.template.saveFromSelection", params));
}

// /webgrp/v1/control/e-device-definition/export -- 导出 E 文件定义文本
// body: {} -> 回执 { filename, text, mime }
export async function handleControlExportEDeviceDefinition({ url, response }, ctx) {
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.e-device-definition.export", {}));
}

// /webgrp/v1/control/e-device-definition/import -- 导入 E 文件定义（返回匹配结果，不实际写入）
// body: { text } -> 回执 { matched, skipped, matchedCount, skippedCount }
export async function handleControlImportEDeviceDefinition({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
}
  const text = payload?.text;
  if (typeof text !== "string" || !text.trim()) {
    sendV1Error(response, "bad-request", "text 必填（E 文件文本）。");
    return;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.e-device-definition.import", { text }));
}

// /webgrp/v1/control/space/switch —— 切换工作空间
// body: { spaceId } → 回执 { scheduled, spaceId, spaceName }
//
// **异步语义**：前端会先回执、再在下一个宏任务里 clear caches → 写 Cookie → location.reload()。
// 页面一重载 WS 就断，故回执里的 scheduled=true 表示「已排期」，不表示「已切完」。
// clientId 是切换的发起方 —— 目标前端不需要在目标空间里（它正是要切过去的那个）。
export async function handleControlSpaceSwitch({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
  }
  const spaceId = typeof payload?.spaceId === "string" ? payload.spaceId.trim() : "";
  if (!spaceId) {
    sendV1Error(response, "bad-request", "spaceId 必填。");
    return;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.space.switch", { spaceId }));
}

// /webgrp/v1/control/model/switch —— 切换当前打开的模型
// body: { modelId? , modelKey? , schemePath? , schemeId? , name? } → 回执 { alreadyOpen, modelId, name, schemeId, schemePath }
// 定位优先级：modelId（后端稳定序号 idx）> modelKey > schemePath + name / schemeId + name。
// 无未保存修改才放行（前端侧校验，有则回 bad-request）。
export async function handleControlModelSwitch({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
  }
  const params = {};
  const parsedSchemeId = parseSchemeId(payload?.schemeId);
  if (parsedSchemeId.error) {
    sendV1Error(response, "bad-request", parsedSchemeId.error);
    return;
  }
  if (parsedSchemeId.value !== null) {
    params.schemeId = parsedSchemeId.value;
  }
  const rawModelId = payload?.modelId;
  if (rawModelId !== undefined && rawModelId !== null && String(rawModelId).trim() !== "") {
    const numeric = Number(rawModelId);
    // 稳定序号必须是正整数：把 "abc" / 0 / 负数就地拒掉，不下发到前端
    if (!Number.isSafeInteger(numeric) || numeric <= 0) {
      sendV1Error(response, "bad-request", "modelId 必须是正整数。");
      return;
    }
    params.modelId = numeric;
  }
  const modelKey = typeof payload?.modelKey === "string" ? payload.modelKey.trim() : "";
  if (modelKey) {
    params.modelKey = modelKey;
  }
  if (payload?.schemePath !== undefined && payload.schemePath !== null) {
    if (!Array.isArray(payload.schemePath) || payload.schemePath.length === 0 ||
      payload.schemePath.some((part) => typeof part !== "string" || !part.trim() || part.trim() === "." || part.trim() === "..")) {
      sendV1Error(response, "bad-request", "schemePath 须为非空字符串数组。");
      return;
    }
    params.schemePath = payload.schemePath.map((part) => part.trim());
  }
  const name = typeof payload?.name === "string" ? payload.name.trim() : "";
  if (name) {
    params.name = name;
  }
  if (params.modelId === undefined && !params.modelKey && !(params.schemePath && params.name) && !(params.schemeId !== undefined && params.name)) {
    sendV1Error(response, "bad-request", "请用 modelId、modelKey、schemePath + name 或 schemeId + name 指定要切换的模型。");
    return;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.model.switch", params));
}

// /webgrp/v1/control/edge/connect —— 在画布上连接两个图元的端子
// body: { sourceId, targetId, sourceTerminalId?, targetTerminalId? } → 回执 { edgeId, sourceId, sourceTerminalId, targetId, targetTerminalId }
export async function handleControlEdgeConnect({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
  }
  const sourceId = typeof payload?.sourceId === "string" ? payload.sourceId.trim() : "";
  const targetId = typeof payload?.targetId === "string" ? payload.targetId.trim() : "";
  if (!sourceId || !targetId) {
    sendV1Error(response, "bad-request", "sourceId 与 targetId 均为必填项。");
    return;
  }
  if (sourceId === targetId) {
    sendV1Error(response, "bad-request", "不能将图元连接到自身。");
    return;
  }
  const params = { sourceId, targetId };
  if (typeof payload?.sourceTerminalId === "string" && payload.sourceTerminalId.trim()) {
    params.sourceTerminalId = payload.sourceTerminalId.trim();
  }
  if (typeof payload?.targetTerminalId === "string" && payload.targetTerminalId.trim()) {
    params.targetTerminalId = payload.targetTerminalId.trim();
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.edge.connect", params));
}

// /webgrp/v1/control/edge/disconnect —— 删除画布上指定（或当前选中）的连接线
// body: { ids?: string[] } → 回执 { deletedEdgeIds }
export async function handleControlEdgeDisconnect({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
  }
  const params = {};
  if (payload?.ids !== undefined) {
    if (!Array.isArray(payload.ids)) {
      sendV1Error(response, "bad-request", "ids 须为字符串数组。");
      return;
    }
    params.ids = payload.ids;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.edge.disconnect", params));
}

// /webgrp/v1/control/devices/ungroup —— 解散当前选中图元/连线所属的组合
// 无 body → 回执 { removedGroupIds }
export async function handleControlDevicesUngroup({ url, response }, ctx) {
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.devices.ungroup", {}));
}

// /webgrp/v1/control/history/undo —— 撤销画布上一步操作
// 无 body → 回执 { performed, remainingUndoCount, remainingRedoCount }
export async function handleControlHistoryUndo({ url, response }, ctx) {
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.history.undo", {}));
}

// /webgrp/v1/control/history/redo —— 重做画布上一步操作
// 无 body → 回执 { performed, remainingUndoCount, remainingRedoCount }
export async function handleControlHistoryRedo({ url, response }, ctx) {
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.history.redo", {}));
}

// /webgrp/v1/control/canvas/arrange —— 整理画布图形与连线（autoAlign / autoSpread / redrawRoutes）
// body: { action, scope? } → 回执 { action, scope?, performed }
export async function handleControlCanvasArrange({ request, url, response }, ctx) {
  let payload;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    if (sendV1PayloadTooLarge(response, error)) return;
    sendV1Error(response, "bad-request", "请求体须为合法 JSON。");
    return;
  }
  const action = typeof payload?.action === "string" ? payload.action.trim() : "";
  if (!["autoAlign", "autoSpread", "redrawRoutes"].includes(action)) {
    sendV1Error(response, "bad-request", "action 须为 autoAlign、autoSpread 或 redrawRoutes。");
    return;
  }
  const params = { action };
  if (payload?.scope !== undefined) {
    const scope = typeof payload.scope === "string" ? payload.scope.trim() : "";
    if (!["selected", "viewport", "all"].includes(scope)) {
      sendV1Error(response, "bad-request", "scope 须为 selected、viewport 或 all。");
      return;
    }
    params.scope = scope;
  }
  await relayCommand(response, ctx.sendCommandToClient(readClientId(url), "control.canvas.arrange", params));
}

import { apiPattern } from "./config.mjs";
// 构造 v1 控制台路由表。ctx = { sendCommandToClient }
// handle 签名：({ request, response, url, match, spaceId }, ctx) => Promise<void>
// spaceId 由派发层注入（server.mjs 的 ...spaceCtx）：会话类端点不切数据，
// 但无 clientId 时要按调用方所在空间筛出目标前端，否则多空间下会打到别人的会话。
export function createV1ControlRoutes(ctx) {
  // rest 透传：派发层将来给 handler 多传字段（如 match）不会被这里静默吞掉
  const wrap = (handler) => ({ spaceId, ...route }) => {
    if (!spaceId) {
      // 接线 bug：派发层对这两个域的 v1 路由恒注入 spaceId，缺失即说明有人绕过了它。
      // 缺空间时 runtimeRegistry 的 wanted 为空串、空间校验整段短路（fail-open），
      // 会静默退回「全局取活跃者」——多空间下打到别人的会话。故在此直接拒绝。
      throw new Error("缺少 spaceId：v1 会话类 handler 必须由派发层注入空间。");
    }
    // 统一在这里注入空间，handler 不必逐个记得传：漏传即静默退回「全局取活跃者」
    const requestCtx = {
      ...ctx,
      sendCommandToClient: (clientId, name, params) => ctx.sendCommandToClient(clientId, name, params, spaceId)
    };
    return handler(route, requestCtx);
  };
  return [
    { method: "POST", pattern: apiPattern("/v1/control/device/add", "/?$"), handle: wrap(handleControlDeviceAdd) },
    { method: "POST", pattern: apiPattern("/v1/control/scheme/create", "/?$"), handle: wrap(handleControlSchemeCreate) },
    { method: "POST", pattern: apiPattern("/v1/control/model/create", "/?$"), handle: wrap(handleControlModelCreate) },
    { method: "POST", pattern: apiPattern("/v1/control/devices/select", "/?$"), handle: wrap(handleControlDevicesSelect) },
    { method: "POST", pattern: apiPattern("/v1/control/devices/group", "/?$"), handle: wrap(handleControlDevicesGroup) },
    { method: "POST", pattern: apiPattern("/v1/control/device/delete", "/?$"), handle: wrap(handleControlDeviceDelete) },
    { method: "POST", pattern: apiPattern("/v1/control/device/property/update", "/?$"), handle: wrap(handleControlDevicePropertyUpdate) },
    { method: "POST", pattern: apiPattern("/v1/control/save", "/?$"), handle: wrap(handleControlSave) },
    { method: "POST", pattern: apiPattern("/v1/control/template/saveFromSelection", "/?$"), handle: wrap(handleControlTemplateSaveFromSelection) },
    { method: "POST", pattern: apiPattern("/v1/control/e-device-definition/export", "/?$"), handle: wrap(handleControlExportEDeviceDefinition) },
    { method: "POST", pattern: apiPattern("/v1/control/e-device-definition/import", "/?$"), handle: wrap(handleControlImportEDeviceDefinition) },
    { method: "POST", pattern: apiPattern("/v1/control/space/switch", "/?$"), handle: wrap(handleControlSpaceSwitch) },
    { method: "POST", pattern: apiPattern("/v1/control/model/switch", "/?$"), handle: wrap(handleControlModelSwitch) },
    { method: "POST", pattern: apiPattern("/v1/control/edge/connect", "/?$"), handle: wrap(handleControlEdgeConnect) },
    { method: "POST", pattern: apiPattern("/v1/control/edge/disconnect", "/?$"), handle: wrap(handleControlEdgeDisconnect) },
    { method: "POST", pattern: apiPattern("/v1/control/devices/ungroup", "/?$"), handle: wrap(handleControlDevicesUngroup) },
    { method: "POST", pattern: apiPattern("/v1/control/history/undo", "/?$"), handle: wrap(handleControlHistoryUndo) },
    { method: "POST", pattern: apiPattern("/v1/control/history/redo", "/?$"), handle: wrap(handleControlHistoryRedo) },
    { method: "POST", pattern: apiPattern("/v1/control/canvas/arrange", "/?$"), handle: wrap(handleControlCanvasArrange) }
  ];
}
