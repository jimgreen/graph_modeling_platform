# mcheck 审查报告：图元 Symbol 导出改为前端本地生成

> 审查日期：2026-12-09 · 工具：`/mcheck`（三路并行：质量与缺陷 / Gerrit 服务端视角 / 精简复用）
> 结论：**GO** —— 无未修复 Must fix；1 项提交说明建议待定。

## 1. 审查范围

| 项 | 值 |
|---|---|
| 目标提交 `HEADSHA` | `cd514edd19eba4bc4f316387560b1ec0b89259a6`（提交说明「默认后端模式」；仅 `platform.config.base.json` 1 行） |
| 父提交 `BASESHA` | `7d48949fe7cca08dc4c2b7800daa6eabcd67a670` |
| 纳入未提交改动 | 是（目标提交即 HEAD） |
| 工作区 | 15 个已跟踪文件 + 1 个 untracked `docs/PLAN-python-backend.md` |
| 用户既有未提交工作（未改、未纳入修复） | `public/user-manual/**`、`scripts/generate-user-manual.mjs`、`scripts/manual/renderManualHtml.mjs`、`src/appExtracted/appTopbar.tsx`、`src/appExtracted/appTopbar.userManual.test.tsx` |
| 本次改动文件 | `src/symbolExportSvg.ts`、`src/appExtracted/appPersistenceLibraryExport.tsx`、`src/appExtracted/appSymbolExportFactories.tsx`、两个对应测试、两份契约文档、`.agents/skills/webgrp-api/SKILL.md`、`docs/PLAN-python-backend.md`（新增） |

## 2. 变更概述

图元 Symbol 导出由「浏览器 POST `/webgrp/symbol-export*`、由 Node 服务端合成」改为**浏览器本地生成**：

- 合成导出：`buildSymbolExportDownload()` → `buildSymbolExportSvg(templates, buildTemplateIconSvg)`。
- 独立导出：`buildStandaloneSymbolDownload()` → `buildStandaloneSymbolExport()`；单文件给裸 `.svg`，多文件用 `fflate.zipSync` 打包，包内附 `schema.json`（E 表名 ↔ svg 文件 ↔ kind ↔ 中文名）。
- 复用链路不变：`src/symbolExportSvg.ts` 是纯 TS 模块，画布渲染、Node 服务端、浏览器导出三家共用同一份合成函数，不存在前后端产出分叉。
- 服务端两条路由仍保留（MCP 仍用 `renderSymbolExportSvg`），只是前端不再调用。

负载假设：单用户本地建模工具，图元库数十到数百个，产物 <10MB。

## 3. A 路 — 质量与缺陷

无功能性缺陷。签名、返回值、被删符号均核对过；`requestBackendSymbolExport`、`requestBackendStandaloneSymbolExport`、`missingKinds` 全仓 grep 零残留。

| # | 发现 | 位置 | 判定 | 处置 |
|---|---|---|---|---|
| A-1 | 注释仍按「服务端两分支」描述（`missingKinds` 已不存在） | `src/appExtracted/appSymbolExportFactories.tsx`（原 112-113 行） | 真实（注释过期） | **已改** |
| A-2 | 接口地图指向已删除的函数与漂移行号 | `docs/FRONTEND-BACKEND-API-MAP.md:180-181` | 真实（文档过期） | **已改** |
| A-3 | 独立导出的「定义异常跳过」分支无测试 | `src/symbolExportSvg.ts` 的 `catch` 分支 | 真实（测试缺口） | **已加用例**（合成导出的跳过分支原本已有 `src/symbolExportSvg.test.ts:250`） |
| A-4 | 契约文档末尾多一个空行，Gerrit whitespace 检查会拦 | `docs/FRONTEND-INTERNAL-API-CONTRACT.md`（原 1648） | 真实 | **已删** |
| A-5 | ZIP 条目同名时静默覆盖（旧 `adm-zip` 数组实现保留重名，`fflate` 用 `Record` 后写覆盖先写） | `src/appExtracted/appPersistenceLibraryExport.tsx` | 真实（数据完整性） | **已加后缀去重并同步改 `schema.symbols`** |
| A-6 | 纯逻辑承载在 `@ts-nocheck` 视图模块 | 同上 | 规范偏差 | 未改（抽模块的改动面大于收益） |
| A-7 | `zipSync` 同步阻塞主线程 | 同上 | 不成立 | 见负载假设 |
| A-8 | ZIP 重名可达性 | — | 需人工确认 | 内置库 175 个 kind 经 `safeSymbolFileStem` 归一后**零撞名**；仅自定义库（如 `ac--bus` 与 `ac-bus`）可达，故 A-5 按防御性修复处理，无直接用例 |

## 4. B 路 — Gerrit 服务端视角（4 条候选，主 agent 逐条裁决）

| # | 服务端候选 | 裁决 | 证据 |
|---|---|---|---|
| B-1 | `platform.config.base.json` 中 `frontend.mode="backend"` 取值可疑、容器语义相反 | **误报** | `server/config.mjs:66`：`frontendModeValue === "frontend" ? "frontend" : "backend"` —— `"backend"` 是受支持取值，且为默认值 |
| B-2 | base 模板可能被用户侧/部署侧配置静默遮蔽 | **误报** | 覆盖链真实存在：`GRAPH_MODEL_FRONTEND_MODE`（env）> `platform.config.json` > 默认值；本机存在未跟踪的 `platform.config.json`，其 `frontend.mode` 同为 `backend`，无行为分叉 |
| B-3 | `mode` 切换后端口托管职责变化、缺测试 | **误报** | `mode` 只被 `vite.config.ts:140`（`__FRONTEND_MODE__`）→ `src/config.ts` → `src/frontendExport.ts:98-99,208,256` 消费；端口由 `frontend.port` / `backend.port` 独立决定，与 `mode` 无关 |
| B-4 | 提交说明只有标题「默认后端模式」 | **真实（仅报告）** | 按 mcheck 规则不得改写 commit message。建议正文补：改的是 `platform.config.base.json` 的默认值模板、影响启动/构建默认口径、env 与 `platform.config.json` 仍可覆盖 |

服务端可见性附注：`.json` **不在** Gerrit 3.13.0 默认扩展名白名单（`.py .java .js .ts .html .css .cs .cpp .c .h .php .rb .swift .kt .r .jl .go .scala .pl .pm .rs .dart .lua .sh .vb .bat`），未放宽扩展名时服务端会整份跳过该文件——B-1~B-3 属本地超集审阅产物，不代表服务端实际评论数。规模阈值（`maxReviewLines=1000`、`maxReviewFileSize=10000`）不构成裁剪。

## 5. C 路 — 精简 / 复用

| # | 项 | 处置 |
|---|---|---|
| C-1 | 三份逐字相同的「kind 列表摘要」：`appPersistenceLibraryExport.tsx` 的 `summarizeExportKinds`、`appSymbolExportFactories.tsx` 的 `summarizeKindList`、`server/symbolExport.mjs:46` 的 `summarizeKinds` | 前端两份合并到 `src/symbolExportSvg.ts` 的 `summarizeKindList`（两侧本来就 import 该纯模块）；server 那份保留（仍在 MCP 链路） |
| C-2 | `SymbolExportDownloadResult` / `StandaloneSymbolDownloadResult` 重抄 build 结果字段 | 改为 `SymbolExportBuildResult & { fileName }` 与 `& Pick<StandaloneSymbolExportResult, "exportedKinds" \| "skippedKinds">` |
| C-3 | `docs/PLAN-python-backend.md` 7 处环境变量名写成 `FRONTEND_MODE`（实际只认 `GRAPH_MODEL_FRONTEND_MODE`） | **已改**。照原文构建会静默落 `backend` 模式，导出按钮打不存在的 `/v1/schemes/model/export` → 404（正是该文档自己风险表里那行） |
| C-4 | `SKILL.md` 把本仓仍注册的 `/webgrp/symbol-export*` 归入「未实现」，会让 skill 产出假缺陷 | 已改为「本仓仍路由、浏览器不再调用、第三方后端 404 属合规，不得报缺陷」 |
| C-5 | `/webgrp/symbol-export-standalone` 已无产品调用方（约 90 行实现 + 350 行测试） | 未删：swagger 公布的公开接口，需产品决策；`server/symbolExport.mjs` 整体不能删（MCP 用 `renderSymbolExportSvg`） |
| C-6 | 说明书文件名中文字面量散落 6 处 | 未改（Nice to have，属用户手册那条在途工作） |
| C-7 | `fflate` 依赖是否冗余 | 不冗余：浏览器侧无现成 zip 能力，`adm-zip` 是 Node 专用；生产仅一处用法，测试用 `unzipSync` 验包 |
| C-8 | `collectExportTemplates` / `buildStandaloneSymbolFiles` 是否多余抽象 | 不多余：前者跨两个工厂共用且需保留模板本体，后者是内部单元且被 `symbolExportSvg.test.ts:289,438` 直接调用 |

## 6. 验证

| 检查项 | 命令 | 结果 |
|---|---|---|
| 受影响单元测试 | `pnpm vitest run src/appSymbolExportFactories.test.ts src/symbolExportSvg.test.ts --exclude "**/.worktrees/**"` | **2 文件 / 74 用例全过**（含新增跳过分支用例） |
| 类型检查 | `pnpm tsc --noEmit` | exit 0，无输出 |
| 空白检查 | `git diff --check` | exit 0 |
| 摘要函数单源 | `git grep "function summarizeK" -- src server` | 仅 `src/symbolExportSvg.ts:533`、`server/symbolExport.mjs:46` |

未执行：全量 `pnpm vitest run`（上次全量已有 5 条与本改动无关的既有失败）；`pnpm build`（本机 esbuild 清理临时目录被拒，环境问题，与改动无关）。

## 7. 汇总

- 真实缺陷修复：**6**（注释 1、文档 2、测试缺口 1、EOF 空白 1、ZIP 丢文件 1）
- 服务端候选误报：**3**（B-1~B-3，均已附证据裁决）
- 待定 / 仅报告：**1**（B-4 提交说明过简，按规则不改写历史）
- 未修复（非阻塞）：A-6 纯逻辑在 `@ts-nocheck` 模块、C-5 死路由下线、C-6 文件名常量
- 结论：**GO**

临时文件：本次审查的 `.git/mcheck-cd514ed…/` 已清理；`.git` 下 2026-11-21 / 2026-12-06 的历史残留（2 个 `mcheck-…` 目录 + 4 个 `.diff`）已删除，其中 3 份旧报告备份至 `docs/mcheck-archive/`。`.git` 下现无 `mcheck*` 残留。
