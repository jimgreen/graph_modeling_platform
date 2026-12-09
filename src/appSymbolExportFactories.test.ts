// 【导出图元 Symbol】作用域工厂：导出在浏览器本地生成（不再 POST 后端），方案读写仍走 /symbol-export-schemes。
//
// 导出用真图元库模板跑：合成逻辑是纯函数，桩掉 fetch 反而验不到「产物里到底有没有 symbol、zip 里装了什么」。
//
// 成功提示走「导出完成弹框」（showStandaloneExportCompletion）而非 toast：弹框才有【查看】按钮。
// 落盘桩因此要回调 options.onSaved，弹框才拿得到查看凭据 —— 与真实本机另存为链路同形。
import { afterEach, describe, expect, test, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { DEVICE_LIBRARY, type DeviceTemplate } from "./model";
import { buildDeviceTemplateIconSvg } from "./export/device-template-icon";
import { buildStandaloneSymbolExport } from "./symbolExportSvg";
import {
  buildStandaloneSymbolDownload,
  buildSymbolExportDownload
} from "./appExtracted/appPersistenceLibraryExport";
import {
  createDeleteSymbolExportScheme,
  createExportComponentSymbols,
  createExportComponentSymbolsStandalone,
  createLoadSymbolExportSchemes,
  createSaveSymbolExportScheme
} from "./appExtracted/appSymbolExportFactories";

type StubbedResponse = { status?: number; body: unknown };

/** 桩掉全局 fetch，并记录每次调用的 url / init。 */
function stubFetch(handler: (url: string, init?: RequestInit) => StubbedResponse) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const { status = 200, body } = handler(String(url), init);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body
    };
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 真图元库里的模板：导出是纯函数，用真实模板才验得到产物真的成形。 */
function libraryTemplate(kind: string): DeviceTemplate {
  const found = DEVICE_LIBRARY.find((item) => item.kind === kind);
  if (!found) {
    throw new Error(`DEVICE_LIBRARY 里没有 ${kind}`);
  }
  return found;
}

/** 单状态图元 → 独立导出恰好一份文件（裸 .svg 分支）；多状态图元 → 一状态一文件（zip 分支）。 */
const SINGLE_STATE_KIND = "ac-load";
const MULTI_STATE_KIND = "ac-breaker";

/** 本机另存为成功后后端签发的查看凭据（真值只需 token/filename/path 三样）。 */
const VIEW_FILE = { token: "view-token", filename: "x.svg", path: "C:\\exports\\x.svg" };

/**
 * 落盘桩：记录 options，并像真链路那样回调 onSaved。
 * 成功提示改走导出完成弹框后，「弹框里有没有【查看】」就等于 onSaved 有没有被接住。
 */
function savingTextFileStub(saved: Array<Record<string, unknown>>, viewFile: unknown = VIEW_FILE) {
  return async (payload: Record<string, unknown>) => {
    saved.push(payload);
    (payload.onSaved as ((file: unknown) => void) | undefined)?.(viewFile);
    return true;
  };
}

function savingBlobFileStub(saved: Array<Record<string, unknown>>, viewFile: unknown = VIEW_FILE) {
  return async (payload: Record<string, unknown>) => {
    saved.push(payload);
    (payload.onSaved as ((file: unknown) => void) | undefined)?.(viewFile);
    return true;
  };
}

describe("本地生成（导出不再经过后端）", () => {
  test("夹具自检：ac-load 单状态一份文件，ac-breaker 多状态多份文件", () => {
    expect(
      buildStandaloneSymbolExport([libraryTemplate(SINGLE_STATE_KIND)], buildDeviceTemplateIconSvg).files
    ).toHaveLength(1);
    expect(
      buildStandaloneSymbolExport([libraryTemplate(MULTI_STATE_KIND)], buildDeviceTemplateIconSvg).files.length
    ).toBeGreaterThan(1);
  });

  test("合成导出：产物含 <symbol>，文件名/计数/图元清单来自同一次本地合成", () => {
    const result = buildSymbolExportDownload([libraryTemplate(MULTI_STATE_KIND)]);

    expect(result.svg).toContain("<symbol");
    // 报出去的 symbolCount 必须与正文里实际写进去的 <symbol> 数一致
    expect((result.svg.match(/<symbol\b/gu) ?? []).length).toBe(result.symbolCount);
    expect(result.symbolCount).toBeGreaterThan(1);
    expect(result.exportedKinds).toEqual([MULTI_STATE_KIND]);
    expect(result.fileName).toMatch(/^component-symbols-\d{8}-\d{6}\.svg$/);
  });

  test("合成导出：产不出 symbol 时抛错，不返回半截文件", () => {
    expect(() => buildSymbolExportDownload([])).toThrow(/未能生成任何 symbol/u);
  });

  test("独立导出（多份）：打成 zip，内含 schema.json，条目与文件清单一一对应", async () => {
    const result = buildStandaloneSymbolDownload([libraryTemplate(MULTI_STATE_KIND)]);
    expect(result.kind).toBe("zip");

    const entries = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    const names = Object.keys(entries);
    expect(names).toContain("schema.json");
    const svgNames = names.filter((name) => name.endsWith(".svg"));
    expect(svgNames).toHaveLength(result.fileCount);
    for (const name of svgNames) {
      expect(strFromU8(entries[name])).toMatch(/^<svg/u);
    }
    // schema.json = E 表名 ↔ svg 文件 ↔ kind ↔ 中文名，下游「按 E 文件表名取图」靠它
    const schema = JSON.parse(strFromU8(entries["schema.json"])) as {
      version: number;
      symbols: Array<{ svg: string; kind: string; label: string; eTable: string }>;
    };
    expect(schema.version).toBe(1);
    expect(new Set(schema.symbols.map((entry) => entry.svg))).toEqual(new Set(svgNames));
    expect(schema.symbols.every((entry) => entry.kind === MULTI_STATE_KIND)).toBe(true);
    expect(result.fileName).toMatch(/^component-symbols-\d{8}-\d{6}\.zip$/);
  });

  test("独立导出（单一图元）：直接给 svg，文件名即图元 kind", () => {
    const result = buildStandaloneSymbolDownload([libraryTemplate(SINGLE_STATE_KIND)]);
    expect(result.kind).toBe("svg");
    expect(result.fileName).toBe(`${SINGLE_STATE_KIND}.svg`);
    expect(result.fileCount).toBe(1);
  });
});

describe("createExportComponentSymbols", () => {
  test("合并导出：本地生成并落盘，全程不请求后端", async () => {
    const calls = stubFetch(() => ({ body: {} }));
    const saved: Array<Record<string, unknown>> = [];
    const messages: unknown[][] = [];
    const completions: unknown[][] = [];
    const exportSymbols = createExportComponentSymbols({
      saveTextFile: savingTextFileStub(saved),
      setSymbolExportSchemesStatus: () => undefined,
      showGlobalMessage: (...args: unknown[]) => messages.push(args),
      showStandaloneExportCompletion: (...args: unknown[]) => completions.push(args),
      writeOperationLog: () => undefined
    });

    const ok = await exportSymbols([libraryTemplate("ac-breaker"), null as never]);

    expect(ok).toBe(true);
    // 导出不再打后端：一个请求都不该发
    expect(calls).toHaveLength(0);
    expect(saved).toHaveLength(1);
    expect(saved[0].filename).toMatch(/^component-symbols-\d{8}-\d{6}\.svg$/);
    expect(String(saved[0].text)).toContain("<symbol");
    expect(saved[0].mime).toBe("image/svg+xml");
    // 走本机另存为才有磁盘路径可看
    expect(saved[0].preferNativeDialog).toBe(true);
    // 成功提示走导出完成弹框，并带上 onSaved 交回来的查看凭据
    expect(messages).toHaveLength(0);
    expect(completions).toHaveLength(1);
    expect(completions[0][0]).toBe("图元 Symbol 导出完成");
    expect(String(completions[0][1])).toContain("1 个图元");
    expect(completions[0][3]).toEqual(VIEW_FILE);
  });

  test("一个图元都没选时直接提示，不发请求、不落盘", async () => {
    const calls = stubFetch(() => ({ body: {} }));
    const messages: unknown[][] = [];
    let savedCount = 0;
    const exportSymbols = createExportComponentSymbols({
      saveTextFile: async () => {
        savedCount += 1;
        return true;
      },
      setSymbolExportSchemesStatus: () => undefined,
      showGlobalMessage: (...args: unknown[]) => messages.push(args),
      writeOperationLog: () => undefined
    });

    expect(await exportSymbols([])).toBe(false);
    expect(await exportSymbols(null)).toBe(false);
    expect(calls).toHaveLength(0);
    expect(savedCount).toBe(0);
    expect(String(messages[0][0])).toContain("请至少选择一个");
  });
});

describe("createExportComponentSymbolsStandalone（独立图元 SVG 导出）", () => {
  test("多图元：zip 经 saveBlobFile 落盘，提示里图元数与文件数分开报", async () => {
    const calls = stubFetch(() => ({ body: {} }));
    const saved: Array<Record<string, unknown>> = [];
    const messages: unknown[][] = [];
    const completions: unknown[][] = [];
    const exportStandalone = createExportComponentSymbolsStandalone({
      saveBlobFile: savingBlobFileStub(saved),
      setSymbolExportSchemesStatus: () => undefined,
      showGlobalMessage: (...args: unknown[]) => messages.push(args),
      showStandaloneExportCompletion: (...args: unknown[]) => completions.push(args),
      writeOperationLog: () => undefined
    });

    const ok = await exportStandalone([libraryTemplate(MULTI_STATE_KIND), libraryTemplate(SINGLE_STATE_KIND)]);

    expect(ok).toBe(true);
    expect(calls).toHaveLength(0);
    expect(saved).toHaveLength(1);
    expect(saved[0].filename).toMatch(/^component-symbols-\d{8}-\d{6}\.zip$/);
    expect(saved[0].mime).toBe("application/zip");
    expect(saved[0].extensions).toEqual([".zip"]);
    expect(saved[0].blob).toBeInstanceOf(Blob);
    const blobBytes = new Uint8Array(await (saved[0].blob as Blob).arrayBuffer());
    expect([...blobBytes.slice(0, 2)]).toEqual([0x50, 0x4b]);
    expect(saved[0].preferNativeDialog).toBe(true);
    expect(messages).toHaveLength(0);
    expect(completions).toHaveLength(1);
    expect(completions[0][0]).toBe("独立图元 SVG 导出完成");
    expect(completions[0][3]).toEqual(VIEW_FILE);
    // 文件数可能多于图元数（多状态一状态一文件），故两个数都报
    const expectedFiles = buildStandaloneSymbolExport(
      [libraryTemplate(MULTI_STATE_KIND), libraryTemplate(SINGLE_STATE_KIND)],
      buildDeviceTemplateIconSvg
    ).files.length;
    expect(String(completions[0][1])).toContain("2 个图元");
    expect(String(completions[0][1])).toContain(`${expectedFiles} 个 SVG 文件`);
  });

  test("单图元：直接落 svg（不套 zip），按 image/svg+xml 落盘", async () => {
    const saved: Array<Record<string, unknown>> = [];
    const completions: unknown[][] = [];
    const exportStandalone = createExportComponentSymbolsStandalone({
      saveBlobFile: savingBlobFileStub(saved),
      setSymbolExportSchemesStatus: () => undefined,
      showGlobalMessage: () => undefined,
      showStandaloneExportCompletion: (...args: unknown[]) => completions.push(args),
      writeOperationLog: () => undefined
    });

    expect(await exportStandalone([libraryTemplate(SINGLE_STATE_KIND)])).toBe(true);
    expect(saved[0].filename).toBe(`${SINGLE_STATE_KIND}.svg`);
    expect(saved[0].mime).toBe("image/svg+xml");
    expect(saved[0].extensions).toEqual([".svg"]);
    expect(completions).toHaveLength(1);
    expect(completions[0][0]).toBe("图元 SVG 导出完成");
    expect(String(completions[0][1])).toContain("已独立导出图元 SVG");
  });

  test("空选：提示且不落盘、不弹完成框", async () => {
    const messages: unknown[][] = [];
    const completions: unknown[][] = [];
    let savedCount = 0;
    const exportStandalone = createExportComponentSymbolsStandalone({
      saveBlobFile: async () => {
        savedCount += 1;
        return true;
      },
      setSymbolExportSchemesStatus: () => undefined,
      showGlobalMessage: (...args: unknown[]) => messages.push(args),
      showStandaloneExportCompletion: (...args: unknown[]) => completions.push(args),
      writeOperationLog: () => undefined
    });

    expect(await exportStandalone([])).toBe(false);
    expect(await exportStandalone(null)).toBe(false);
    expect(savedCount).toBe(0);
    expect(String(messages[0][0])).toContain("请至少选择一个");
    expect(String(messages[1][0])).toContain("请至少选择一个");
    expect(completions).toHaveLength(0);
  });
});

describe("方案读写", () => {
  test("保存方案：id 按名称派生，PUT 整个方案集到 /symbol-export-schemes", async () => {
    const calls = stubFetch(() => ({ body: { ok: true } }));
    let schemes: Array<Record<string, unknown>> = [];
    const saveScheme = createSaveSymbolExportScheme({
      symbolExportSchemes: schemes,
      setSymbolExportSchemes: (next: Array<Record<string, unknown>>) => {
        schemes = next;
      },
      setSymbolExportSchemesStatus: () => undefined,
      showGlobalMessage: () => undefined,
      writeOperationLog: () => undefined
    });

    expect(
      await saveScheme({ name: "开关族", templateKinds: ["ac-breaker"], filterKeys: ["stateful"] })
    ).toBe(true);

    expect(schemes).toHaveLength(1);
    // 与后端 normalizeSymbolExportSchemes 的缺省派生同口径：重新打开后仍能按 id 命中
    expect(schemes[0].id).toBe("scheme-开关族");
    expect(calls[0].url).toBe("/webgrp/symbol-export-schemes");
    expect(calls[0].init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[0].init?.body)).schemes[0].name).toBe("开关族");
  });

  test("保存方案：空名称直接拒绝，不发请求", async () => {
    const calls = stubFetch(() => ({ body: { ok: true } }));
    const messages: unknown[][] = [];
    const saveScheme = createSaveSymbolExportScheme({
      symbolExportSchemes: [],
      setSymbolExportSchemes: () => undefined,
      setSymbolExportSchemesStatus: () => undefined,
      showGlobalMessage: (...args: unknown[]) => messages.push(args),
      writeOperationLog: () => undefined
    });

    expect(await saveScheme({ name: "   ", templateKinds: [], filterKeys: [] })).toBe(false);
    expect(calls).toHaveLength(0);
    expect(String(messages[0][0])).toContain("方案名称");
  });

  test("加载方案：把后端返回写进本地状态", async () => {
    stubFetch(() => ({
      body: {
        schemes: [
          { id: "s1", name: "甲", templateKinds: ["ac-breaker"], filterKeys: ["stateful"], updatedAt: "2026-01-01T00:00:00.000Z" }
        ]
      }
    }));
    let schemes: Array<Record<string, unknown>> = [];
    let statusMessage = "";
    const load = createLoadSymbolExportSchemes({
      setSymbolExportSchemes: (next: Array<Record<string, unknown>>) => {
        schemes = next;
      },
      setSymbolExportSchemesStatus: (next: string) => {
        statusMessage = next;
      },
      writeOperationLog: () => undefined
    });

    const result = await load();

    expect(result).toHaveLength(1);
    expect(schemes[0].name).toBe("甲");
    expect(statusMessage).toContain("1");
  });

  test("加载方案：后端读失败时状态必须点明「不是空、是读不到」", async () => {
    stubFetch(() => ({
      body: {
        exists: false,
        schemes: [],
        readError: { code: "EACCES", message: "permission denied" }
      }
    }));
    let statusMessage = "";
    const load = createLoadSymbolExportSchemes({
      setSymbolExportSchemes: () => undefined,
      setSymbolExportSchemesStatus: (next: string) => {
        statusMessage = next;
      },
      writeOperationLog: () => undefined
    });

    expect(await load()).toEqual([]);
    // 关键区别：不能报「后端暂无已保存方案」，那会让用户以为方案从来不存在
    expect(statusMessage).not.toContain("暂无");
    expect(statusMessage).toContain("EACCES");
    expect(statusMessage).toContain("覆盖");
  });

  test("删除方案：本地与后端同步移除", async () => {
    const calls = stubFetch(() => ({ body: { ok: true } }));
    let schemes: Array<Record<string, unknown>> = [
      { id: "scheme-甲", name: "甲", templateKinds: [], filterKeys: [], updatedAt: "" },
      { id: "scheme-乙", name: "乙", templateKinds: [], filterKeys: [], updatedAt: "" }
    ];
    const remove = createDeleteSymbolExportScheme({
      symbolExportSchemes: schemes,
      setSymbolExportSchemes: (next: Array<Record<string, unknown>>) => {
        schemes = next;
      },
      setSymbolExportSchemesStatus: () => undefined,
      writeOperationLog: () => undefined
    });

    expect(await remove("scheme-甲")).toBe(true);
    expect(schemes.map((scheme) => scheme.name)).toEqual(["乙"]);
    expect(calls[0].init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[0].init?.body)).schemes.map((s: { name: string }) => s.name)).toEqual(["乙"]);
  });

  test("删除不存在的方案：不发请求、直接返回 false", async () => {
    const calls = stubFetch(() => ({ body: { ok: true } }));
    const remove = createDeleteSymbolExportScheme({
      symbolExportSchemes: [],
      setSymbolExportSchemes: () => undefined,
      setSymbolExportSchemesStatus: () => undefined,
      writeOperationLog: () => undefined
    });

    expect(await remove("nope")).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
