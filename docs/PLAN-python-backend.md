# 开发方案：纯前端 + Python API 服务（去 Node.js 后端）

> 状态：方案稿，未实施。
> 目标读者：接手改造的前端 / Python 开发。
> 依据：本仓 `server/`（22.9k 行 .mjs）、`src/frontendExport.ts`、`server/swaggerPage.mjs` 的端点元数据、`vite.config.ts` 代理配置。
> **硬约束：Python 侧不实现任何 WebSocket。**

## 0. 命令速查（开发 / 部署）

### 开发：只起两个进程

```bash
# 1) Python API（默认 5174，与前端约定一致）
cd pyapi && uvicorn app.main:app --host 127.0.0.1 --port 5174 --reload

# 2) 前端（Vite 5173，/webgrp、/export 代理到 5174）
#    必须带 GRAPH_MODEL_FRONTEND_MODE=frontend：否则 isFrontendExportMode() 为 false，
#    导出会去打 /v1/schemes/model/export，而 Python 侧没实现它 → 404
GRAPH_MODEL_FRONTEND_MODE=frontend pnpm dev:frontend
# Windows PowerShell: $env:GRAPH_MODEL_FRONTEND_MODE="frontend"; pnpm dev:frontend
```

`vite.config.ts` 需补 `/export` 代理（现在只代理 `/webgrp`、`/mcp`、`/api/mcp`、`/icon-library`）：

```ts
const backendProxy = {
  // …已有项
  "/export": { target: backendProxyTarget, changeOrigin: true }
};
```

### 部署：dist + nginx + Python

```bash
# 必须带 GRAPH_MODEL_FRONTEND_MODE=frontend：导出走浏览器本地生成（见 §6 范围决策）
GRAPH_MODEL_FRONTEND_MODE=frontend pnpm build            # 产物 dist/，交给 nginx 静态托管
# Windows PowerShell: $env:GRAPH_MODEL_FRONTEND_MODE="frontend"; pnpm build

cd pyapi && uvicorn app.main:app --host 127.0.0.1 --port 8000
```

`GRAPH_MODEL_FRONTEND_MODE` 经 `vite.config.ts:140` 的 `__FRONTEND_MODE__` 注入 `src/config.ts` 的 `FRONTEND_EXPORT_MODE`（默认 `backend`），再决定 `isFrontendExportMode()`；`scope.frontendExportMode` 全仓没有写入点，所以**只有构建期这一个开关**。

```nginx
server {
  listen 80;
  server_name _;
  client_max_body_size 512m;          # 空间 ZIP / 大模型 JSON
  root /srv/gmp/dist;

  location /webgrp/ {
    proxy_pass http://127.0.0.1:8000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 120s;          # 大空间 ZIP / 整树读取；无长连接
    # 不要在这里再开 gzip：后端已按 Accept-Encoding 自行压缩并给 ETag
  }

  location /export/ {                 # 前端导出模式推送端（根路径，不在 /webgrp 下）
    proxy_pass http://127.0.0.1:8000;
    client_max_body_size 512m;
  }

  location /assets/ { expires 7d; }   # Vite 带 hash 的产物
  location / { try_files $uri $uri/ /index.html; }   # SPA 兜底
}
```

## 1. 结论

| 角色 | 开发期 | 部署期 |
|---|---|---|
| 前端 | Vite dev server（5173，HMR） | `dist/` 静态文件 |
| 后端 | Python API（uvicorn，默认 5174） | Python API（uvicorn，127.0.0.1:8000） |
| 静态托管 | Vite | nginx（只托管 `dist/`；`/icon-library`、`/user-manual` 已由 Vite 从 `public/` 拷进 dist，是同一个静态根，不用另配 location） |
| 反向代理 | Vite（`/webgrp`、`/export`） | nginx（`/webgrp`、`/export`） |

四件事定调这个方案能不能成立：

1. **后端没有"业务算法"，只有"文件 + 契约"**。除导出外，Node 后端做的是 JSON 读写、ZIP 打包、路径校验。**这次不实现 WebSocket**，运行时桥接整块下线（后果见 §4.4），剩下的全部可在 Python 用标准库 1:1 重写。
2. **导出（E / SVG / CIM）已经能在浏览器里生成**。`src/frontendExport.ts` 就是为这件事写的：`frontend.mode = "frontend"` 时前端就地生成 E/GBK、SVG、CIM/XML，再 `POST /export/{format}` 推给别人。所以 Python **不移植 157KB 的 `model-eexport.ts`**，这是整个方案最大的省力点。**图元 Symbol 导出同理**改由浏览器本地生成（新增 `fflate` 打 ZIP），Python 侧 0 行，见 §4.6。
3. **数据格式必须逐字节兼容**。`data/` 布局（`spaces.json`、`workspaces/<id>/`、`schemes/files/<方案>/<模型>.json`）是用户已有资产，Python 侧照抄，不做"顺手的格式改良"。
4. **下线 WS 等于下线一套能力，不是少一个接口**：`/v1/runtime/*`、`/v1/control/*`、`/v1/topology?target=current`、MCP 写工具、AI 画布工具全部随之消失。这条必须在立项时对使用方讲清（§9）。

## 2. 为什么不能直接翻译 Node 后端

| Node 侧能力 | 现状 | 本方案处置 |
|---|---|---|
| REST / v1 读写、空间、图元库、全局线路 | `server.mjs` 3408 行 + `apiV1*.mjs` | **移植为 Python**（P0/P1，见 §6） |
| E / SVG / CIM 生成 | Node 直载 `src/export/*.ts`、`src/model-eexport.ts` | **不移植**：改由浏览器生成（已有 `src/frontendExport.ts`） |
| 图元 Symbol 导出（`/webgrp/symbol-export`、`-standalone`） | `server/symbolExport.mjs` 读磁盘图元库 → `src/symbolExportSvg.ts` 合成 SVG/ZIP | **不移植**：改由浏览器本地生成（方案 A，新增 `fflate`），见 §4.6；Python 侧两条路由回 404 |
| 方案 ZIP / 空间 ZIP | 打包时实时生成派生 `.e`/`.svg` 再入包 | **只打 JSON**（`data/schemes/files/**` 本就只允许 `.json`），派生格式不进包 |
| 本机"另存为"对话框、`open-file` | `server/exports/native/*` 调 Windows 对话框 | **直接返回 501**；前端 `canUseNativeExportDialog()` 遇非 localhost 或 501 自动降级为浏览器下载，无需改前端 |
| 运行时态 WS 桥接 | `runtimeWs.mjs` + `runtimeRegistry.mjs` + `sessionSpaceFilter.mjs` | **不实现**（明确决策）。连带下线 `/v1/runtime/*`、`/v1/control/*`、`/v1/subscriptions/ws`、RT-WS 指示灯，见 §4.4 |
| 拓扑操作 `/v1/topology` | Node 直载 `src/topology-operation.ts`；`target=current` 还要经 WS 下发 | **不实现**：算法在 TS 里，Python 无法直载；`target=saved` 同样要先移植算法，见 §9 |
| MCP（`/webgrp/mcp`，29 工具） | `server/mcp/*`：读工具转 v1，写工具经 WS 下发 | **P3 可选**，先停用；即便重做，写工具也因无 WS 不可用 |
| AI 助手（`/webgrp/ai/*`） | `server/ai/*` 约 1200 行，流式透传 DeepSeek；工具集大量调用 v1/WS | **P3 可选**，先关开关；工具集要重裁 |

"不实现服务端派生格式"不是砍功能，而是把生成位置从服务端挪到浏览器（§4.6、§6）：前端照旧能导出 E/SVG/CIM，只是由 `FRONTEND_EXPORT_MODE=frontend` 的构建在本地生成后 POST 到 `/export/{format}`。代价是 `/v1/schemes/model/export`、`/v1/schemes/model/send`、`/v1/models/export` 这些**第三方拉取**端点永久 404——外部系统若依赖，只有两条路：改成接收前端推送的 `/export/{format}`，或在 Python 里按格式移植（`model-eexport.ts` 157KB + `cim-*` 全家，别塞进这次改造）。

## 3. 目标架构

```
开发期
  ┌──────────────┐  /webgrp, /export    ┌────────────────────┐
  │ Vite :5173   │ ───── proxy ───────► │ uvicorn :5174      │
  │ React 前端    │                      │ FastAPI + 文件存储   │
  └──────────────┘                      └─────────┬──────────┘
                                                  │
                                         data/ (spaces.json, workspaces/…)

部署期
  ┌──────────────┐   静态      ┌────────────┐
  │ 浏览器        │ ─────────► │ nginx :80  │ ── /webgrp, /export ──┐
  └──────────────┘             │  dist/     │                       │
                               └────────────┘             ┌─────────▼──────────────┐
                                                          │ uvicorn 127.0.0.1:8000 │
                                                          │ FastAPI（纯 HTTP）      │
                                                          └─────────┬──────────────┘
                                                                    │
                                                              data/（同一份）
```

要点：

- **开发期端口仍用 5174**。`vite.config.ts` 的代理目标读 `server/config.mjs` 的 5174。Python 默认监听 5174 → Vite 现状零改动，**只补 `/export` 代理**（§10.1）。
- **生产期同源**。不要给 API 换独立域名，否则 `gmp_space` Cookie 与 CORS 全要重配。
- **没有 WS，nginx 不需要 `Upgrade`/`Connection` 头**，也不需要为长连接调大 `proxy_read_timeout`。
- **`/export/{format}` 在根路径**，不在 `/webgrp` 下（`frontendExport.ts` 拼的是 `${origin}/export/${format}`），nginx 与 Vite 代理都要放行。

## 4. 必须冻结的契约

这些不是实现细节，是前后端与外部系统的接口。Python 侧照抄，不"优化"。

### 4.1 URL 与响应

- 前缀 `/webgrp`（可配 `GRAPH_MODEL_API_PREFIX`），挂载在根。
- **v1 信封**：成功 `{"ok":true,"data":…}`；失败 `{"ok":false,"error":{"code","message"}}`。
- **错误码 → HTTP**：`bad-request` 400、`payload-too-large` 413、`not-found` 404、`internal` 500（未列出的码按 500）；`no-active-model`/`no-selection` 404；`SPACE_NOT_INITIALIZED` 409、`SPACE_NAME_DUPLICATE` 409（冲突响应带 `name`、`conflictId`——前端初始化流程依赖这两个 409，缺了会被误判成空数据）；`no-online-client`/`ws-timeout` 保留 503 映射仅为兼容码位，本服务不会产生。
- **缓存语义**：v1 可缓存响应带 `ETag`（sha1-base64）+ `cache-control: no-cache`，命中 `If-None-Match` 回 304；`Content-Encoding: gzip` 仅当 `Accept-Encoding` 里 `gzip`/`x-gzip` 的 q>0 且体积 ≥1024。**ETag 是第三方替代 WS 推送的唯一手段**（轮询 + 304），务必实现。
- **内部 `/webgrp/*`（前端用）不是信封**：直接返回业务对象（如 `{schemes:[…]}`），失败返回非 2xx + `{error}` 文案。两套形状**不要合并**，否则前端全线回归。
- **CORS**：单一来源（`server/cors.mjs`，`access-control-*`），Python 只保留一处配置。

### 4.2 空间解析链（决定数据落哪个目录）

`X-Space` 头 > `?space=` > `Cookie: gmp_space` > 回退 `spaces[0]`（回退时响应加 `X-Space-Fallback`）。

- 前端只发 Cookie，不设头、不带 query。
- 空间名唯一由存储层在锁内判重，冲突回 409 `SPACE_NAME_DUPLICATE`（带 `name`、`conflictId`）。
- 单进程假设见 §7.3。

### 4.3 磁盘布局（逐字节兼容）

```
data/
├── spaces.json                 {schemaVersion:1, spaces:[{id,name,pinned,createdAt,lastAccessAt,owner?}]}
├── schemes/files/<方案>/<模型>.json    ← 只有 .json，scheme.json 是方案元数据，不算模型
├── schemes/trash/              归档
├── settings/{color,measurement}-config.json, symbol-export-schemes.json
├── device-library/library.json
├── images/{manifest.json, folders.json, <文件>}
└── workspaces/<spaceId>/…      非 default 空间，结构同上
```

- default 空间的根**就是**数据根（不搬进 `workspaces/default/`）。
- 建目录、写文件都要过"空间未退休"断言，否则删空间时在飞请求会把目录重建出来。
- 原子写：同目录 tmp → `os.replace` → 失败清理 tmp。写一半断电留下半截 JSON 会被空间 ZIP 打进备份包。

### 4.4 不做 WebSocket 的后果（必须一并处理）

Python 侧**不实现** `/webgrp/ws` 与 `/webgrp/v1/subscriptions/ws`。连带影响要显式处理，不能默认"少几个接口而已"：

| 消失的能力 | 原因 | 处置 |
|---|---|---|
| `/v1/runtime/*` 全部 | 模型/设备/选择/标签页/截图/SVG/DOM 都是向在线页面取值 | 不实现；路由直接 404 + 信封 `not-found` |
| `/v1/control/*` 全部（20 条） | 远程驱动页面建模、保存、空间/模型切换 | 不实现 |
| `/v1/topology?target=current` | 需下发 `topology.check` 到页面 | 不实现；`target=saved` 也需移植 TS 算法（§9） |
| MCP 写工具、AI 画布工具 | 底层是 WS 指令 | 随 P3 一起停用 |
| `/v1/subscriptions/ws` | 模型变更推送 | 第三方改"带 ETag 轮询 `/v1/schemes`"，成本很低 |
| `clientId` / `?token=` / RT-WS 指示灯 | 页面身份只对 WS 有意义 | 前端按下面改；**不改也不会崩**，只是红灯常亮 + 周期重连 |

前端要的改动（2 处；`getStatus()` 要扩一个 `"disabled"` 状态，指示灯消费方同步处理——不是「10 行」那么轻，但不碰业务逻辑；`runtimeWsClient.ts` 目前**没有**关闭开关）：

1. 给 `RuntimeWsClientOptions` 加 `enabled?: boolean`；为 `false` 时 `connect()` 直接返回，`getStatus()` 固定返回 `"disabled"`，`stop()` 空实现。`App.tsx:2173` 的 `createRuntimeWsClient(...)` 按平台配置传入。
2. `src/interfaceCustomization.ts:36` 的 `topbar.runtimeWs` 改 `defaultVisible: false`（用户已保存的自定义配置可能仍开着，属可接受残留）。

不改前端也能上线，代价仅此：控制台每隔 `RECONNECT_DELAY_MS`（3s）一条重连日志、RT-WS 灯常红——没有任何 UI 依赖 WS 数据（指示灯通过 `runtimeWsIndicatorStore` 独立订阅）。但它会一直去连不存在的 `/webgrp/ws`，部署前建议把上面两条改完。

### 4.5 契约真值从哪来（别手抄字段）

`server/swaggerPage.mjs` 的 `SWIGGER_ENDPOINTS`（87 条）带 `method/path/query/response/examples`，`swigger.examples.test.mjs` 逐条真实调用。用它生成 Python 侧契约夹具：

1. 起旧 Node 服务，按 `examples` 逐条回放，落盘 `tests/contract/golden/<slug>.json`：状态码、关键响应头、响应体。
2. Python 测试逐条断言"同输入 → 同输出"（JSON 比结构，不比字段顺序；ZIP 比条目名清单）。
3. **排除依赖在线页面的示例**（`/v1/runtime/*`、`/v1/control/*`、`/v1/topology`）——它们的示例本来就需要一个连着的 WebSocket 页面，Python 侧没有对应实现，收进 golden 只会制造假红。
4. 这份 golden 是唯一真值，**文档不重复抄字段**——抄一份就会分叉。

### 4.6 已定案：图元 Symbol 导出改由前端本地生成（方案 A）

`POST /webgrp/symbol-export` 与 `POST /webgrp/symbol-export-standalone` **不移植到 Python**，改由浏览器就地生成并直接下载。理由：`/export/{format}` 之所以是 POST，是因为接收方是**外部系统**；Symbol 导出的接收方就是用户自己的浏览器下载，再 POST 回后端只是把同样的字节多传一趟。

| 项 | 定案 |
|---|---|
| 合成逻辑 | 复用纯函数 `src/symbolExportSvg.ts`（`buildSymbolExportSvg` / `buildStandaloneSymbolExport`，文件头注明"不依赖 React / DOM"），零移植 |
| 输入来源 | **内存库**：对话框传进来的「已选模板」本身就是 `buildEffectiveLibraryTemplates(customDeviceTemplates, deviceDefinitionOverrides)` 的结果，按 kind 去重后直接喂纯函数（不必再读一遍库） |
| ZIP | 新增前端依赖 **`fflate`**（`zipSync`）；不用 `adm-zip`（Node 专用） |
| 计数信息 | 原靠 `x-symbol-export-*` 响应头回传，现直接取函数返回值；`missingKinds` 概念随之删除（选中即存在） |
| 单图元分支 | 仍返回裸 `.svg`（不套 ZIP），与现状一致 |
| Python 侧 | 两条路由**不实现**，回 404（内部端点形状：非 2xx + `{error}`） |

前端改动（**已落地**，净增约 60 行 + 一个依赖）：

- `appPersistenceLibraryExport.tsx`：删掉 `requestBackendSymbolExport` / `requestBackendStandaloneSymbolExport` 与响应头解析（`headerKindList` / `fileNameFromDisposition`），改为两个同步函数 `buildSymbolExportDownload(templates)` / `buildStandaloneSymbolDownload(templates)`，返回形状与旧响应体一致（`svg` / `kind` / `blob` / `fileCount` / `exportedKinds` / `skippedKinds` / `fileName`）。
- `appSymbolExportFactories.tsx`：`collectExportKinds` → `collectExportTemplates`（按 kind 去重模板本身），两个工厂改为本地调用；`buildExportResultNotes` 只留「跳过（定义异常）」。
- `appSymbolExportFactories.test.ts`：导出段从「桩 fetch 断言发了什么请求」改为「真图元库模板 → 断言产物」（zip 用 `fflate.unzipSync` 解包验 `schema.json` 与 svg 条目）。
- `package.json` 加 `fflate`。

⚠️ **语义变化（需确认）**：现在服务端读**磁盘库**（`server/symbolExport.mjs:9-10` 注释：「后端磁盘库才是权威；前端未保存的库编辑不应影响已保存工程的导出结果」）。改内存库后：用户刚改但未保存的图元也会被导出（更顺直觉），且「所选图元在后端图元库中均不存在…请先保存图元库后重试」这个报错消失。若要保留磁盘权威，生成前 `await GET /webgrp/device-library` 取一份再传给纯函数即可——多一次往返，其余代码不变。

### 4.7 契约文档补遗

`docs/FRONTEND-INTERNAL-API-CONTRACT.md` 覆盖主体，但漏了 7 条前端真实调用的端点（其中 3 条本次决定不实现）。字段定义直接取 `server/swaggerPage.mjs:118-155`（已有 method / path / body / response / examples），别手抄：

| 端点 | Python 侧 | 备注 |
|---|---|---|
| `POST /webgrp/symbol-export` | 不实现（404） | 由 §4.6 前端本地生成取代 |
| `POST /webgrp/symbol-export-standalone` | 不实现（404） | 同上 |
| `GET/PUT /webgrp/interface-customization` | P0 实现 | 读写 `ui-customization.config.json`（全局 + 项目两级）；已在 §6 P0 表 |
| `PUT/DELETE /webgrp/global-lines/record` | **P0 实现** | 契约只写了 GET；前端 DELETE 的 body 是 `{id}`，`swaggerPage.mjs:135-138` 写的是 `{lineId}`，两个都收 |
| `/v1/schemes/model/export?format=*`、`/v1/schemes/model/send` | 不实现（404） | 契约 §1 本来就排除了 v1；本次决定也不做（§6 范围决策） |
| `/webgrp/ai/*`（6 条） | 可选（404） | chat / config / test / approvals / steer / sessions-clear；助手面板不可用，不影响主流程 |
| `GET /webgrp/user-manual/download` | **不需要** | 前端不走它，直接开静态文件 `frontendPath("/user-manual/…")`；Node 侧这条是旧实现的旁路 |

`.agents/skills/webgrp-api/scripts/check-api.mjs`（`scripts/` 下没有这个文件）可当运行期哨兵（`--base-url` 指向 Python 即可），但它只是契约的**子集**、写操作只验 4xx，不能当清单用。

## 5. Python 服务工程结构

```
pyapi/
├── app/
│   ├── main.py                FastAPI 装配：中间件、路由注册、启动自检
│   ├── config.py              host/port/prefix/dataDir/前端口径，读 env + platform.config.json
│   ├── envelope.py            信封、错误码→HTTP、gzip/ETag/304（一处实现）
│   ├── paths.py               空间解析链 + SpacePaths + 越界断言 + 原子写
│   ├── storage/
│   │   ├── spaces.py          注册表（读-改-写串行化）
│   │   ├── schemes.py         方案/模型树、模型 idx 分配、导入导出、ZIP
│   │   ├── images.py          manifest / folders / 上传 / 按 id 取图
│   │   ├── device_library.py  图元库 + 归一化（对齐 deviceLibraryNormalization.mjs）
│   │   └── settings.py        color/measurement/interface-customization/symbol-export-schemes
│   ├── api/
│   │   ├── images.py  spaces.py  schemes.py  config.py  global_lines.py
│   │   ├── v1_schemes.py  v1_library.py          （只读，直读盘）
│   │   ├── export_receiver.py  POST /export/{format}
│   │   └── native.py          /exports/native/* → 501（显式不支持）
│   └── domain/                纯函数：归一化、路径名校验、idx 扫描、ZIP 条目枚举
└── tests/
    ├── contract/              对 golden 的端点级断言
    ├── unit/                  纯函数
    └── e2e/test_frontend_flows.py  真起 uvicorn + httpx 走一遍保存/读回
```

**环境变量沿用 Node 侧命名，不另造名**：`GRAPH_MODEL_DATA_DIR`（数据根）、`IMAGE_SERVER_PORT`（端口）、`GRAPH_MODEL_FRONTEND_MODE`（构建口径）与旧服务同名同义；只有 Python 新增的配置才用新名（如 `GRAPH_MODEL_API_PREFIX`）。改名会让既有部署脚本静默失效——Python 落到默认数据目录，表现为「数据全丢了」。

技术栈（够用即可，不加不必要依赖）：

| 用途 | 选择 | 理由 |
|---|---|---|
| Web 框架 | FastAPI + uvicorn | JSON 校验、multipart、依赖注入；仓库已有 FastAPI 先例。**不用 WebSocket 特性** |
| JSON | `orjson`（可选） | 大模型 JSON 序列化明显快；只用标准库也能跑 |
| 文件/HTTP | `pathlib`、`shutil`、`zipfile` | ZIP 只打 JSON，标准库够 |
| GBK | `codecs` | E 文件已改由前端生成，Python 只在读旧 `.e` 时才需要 |
| 锁 | `asyncio.Lock`（按空间 id 的字典） | 单进程内存锁足够；多 worker 见 §7.3 |
| 测试 | pytest + httpx + pytest-asyncio | |

以上代码骨架（照抄即可，别自己发明分层）：

```python
# envelope.py —— 信封与缓存语义的唯一实现
ERROR_STATUS = {"bad-request": 400, "payload-too-large": 413,
                "not-found": 404, "internal": 500}

class ApiError(Exception):
    def __init__(self, code: str, message: str, status: int | None = None):
        self.code, self.message = code, message
        self.status = status or ERROR_STATUS.get(code, 500)

def envelope_error(code: str, message: str) -> JSONResponse: ...  # {ok:false,error:{code,message}}
def envelope_ok(request: Request, data) -> Response: ...         # ETag + 304 + gzip(>=1024, q>0)
```

```python
# paths.py —— 原子写 + 越界断言
def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)      # 必须先过 assert_not_retired(path)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp")
    try:
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(text); f.flush(); os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
```

## 6. API 清单与分批

批次含义：**P0** 不做前端就跑不起来；**P1** 第三方只读（纯 HTTP 直读盘）；**P2** 已取消（原计划的控制/运行时全部依赖 WS）；**P3** 可选能力，默认关闭。

### 范围决策（已定，2026-12-09）

| 接口 | 决定 | 影响 / 前提 |
|---|---|---|
| `/v1/schemes/model/export?format=cim\|json\|svg\|e-file` | **不实现**（404） | 前端只在 `GRAPH_MODEL_FRONTEND_MODE=backend` 下才调它；dist 必须按 `frontend` 模式构建，导出才切到浏览器生成 |
| `/v1/schemes/model/send` | **不实现**（404） | 「发送模型」按钮在该部署下不可用 |
| `/webgrp/ws` | **不实现** | 前端 3 处改动见 §4.4 |
| `/webgrp/ai/**` | **可选**（默认不实现，404） | 助手面板不可用，其余功能不受影响 |
| `/webgrp/global-lines/record` | **必须实现** | 全网拓扑对话框删线路、改线路依赖它 |

### P0 前端必需（约 33 个，全部 HTTP）

| 方法 | 路径 | 职责 / 要点 |
|---|---|---|
| GET | `/webgrp/images` | 图片清单，支持 `?folderId=`；响应是数组（非信封） |
| POST | `/webgrp/images` | 上传图片，登记 `images/manifest.json` |
| GET | `/webgrp/images/{id}` | 按 id 出图，带 mime 与缓存头；防路径穿越 |
| DELETE | `/webgrp/images/{id}` | 删除资产 + manifest 条目 |
| GET/POST | `/webgrp/image-folders` | 文件夹列表 / 新建 |
| PUT/DELETE | `/webgrp/image-folders/{id}` | 改名 / 删除（级联处理资产） |
| POST | `/webgrp/icon-library/import` | 从文档抽图入图元库 |
| POST | `/webgrp/image-library/import` | 导回图片库（含 folders + dataUrl 归一） |
| GET | `/webgrp/spaces` | 空间列表；未初始化时带 `setupRequired` |
| POST | `/webgrp/spaces/initialize` | 建 `id=default`；已初始化回 409 |
| POST/PUT/DELETE | `/webgrp/spaces` | 新建 / 改名 / 删除（409 名冲突；删除后切剩余空间） |
| GET | `/webgrp/spaces/export` | 空间 ZIP（**只含 JSON**） |
| POST | `/webgrp/spaces/import` | 导入 ZIP；`?mode=overwrite\|rename`，防 zip-slip |
| GET | `/webgrp/schemes` | 方案树；`?includeProjects=1` 时含完整 project |
| PUT | `/webgrp/schemes` | 保存整棵树（前端全量覆盖语义） |
| GET/PUT/DELETE | `/webgrp/schemes/project` | 单模型读 / 写 / 删（`schemePath` + `name` 定位） |
| PUT/DELETE | `/webgrp/schemes/scheme` | 方案改名 / 删除 |
| GET | `/webgrp/schemes/export` | 单方案 ZIP |
| POST | `/webgrp/schemes/import` | 方案 ZIP 导入（`?name=` 重名处理） |
| GET/PUT | `/webgrp/color-config` | 配色配置 |
| GET/PUT | `/webgrp/measurement-config` | 量测配置（含归一化） |
| GET/PUT | `/webgrp/device-library` | 图元库（含 `deviceLibraryNormalization` 等价逻辑） |
| GET/PUT | `/webgrp/interface-customization` | 界面自定义 |
| GET | `/webgrp/global-lines` | 全局线路列表 |
| PUT/DELETE | `/webgrp/global-lines/record` | **必须实现**。前端实际只发 DELETE，body 是 `{id:...}`（`swaggerPage.mjs` 写的 `{lineId}` 与代码不一致，两个字段都收）；PUT 走改名 / 参数更新，同一套 409 校验 |
| POST | `/export/cim`、`/export/e`、`/export/svg` | **必须实现**（前端生成模式的推送端）。真实 URL 是 `{origin}/export/{format}`，**没有** `/webgrp` 前缀（`src/frontendExport.ts:195`，与契约 §6.9 的写法不符）；建议 `/webgrp/export/*` 也注册一份 |
| GET/PUT | `/webgrp/symbol-export-schemes` | 符号导出方案 |
| POST | `/webgrp/exports/native/*` | **回 501**，前端自动降级浏览器下载（`src/fileIO.ts:100-103`，4 条路径） |

`POST /webgrp/symbol-export`、`/webgrp/symbol-export-standalone` **不在本表**：改前端本地生成（§4.6），Python 侧回 404。

说明书不需要 API：前端直接开静态文件 `frontendPath("/user-manual/…")`（`appTopbar.tsx:916-950`），由 nginx 托管 `dist/user-manual/`。

前端还有一条隐式依赖：`/webgrp/ws` 会连但连不上（§4.4），**不属于本次实现范围**。

全局线路的真正难点不在 `record`：**新建与挂接是 `PUT /webgrp/schemes` 保存模型时的副作用**（`globalLineRegistry` 的 reconcile），其中包括「一条线路两端」「同一模型同一线路只能一条」「再挂第三个模型 409」等校验。`record` 只是删除 / 改名 / 改参数的入口，别把它当成全局线路的全部。

### P1 第三方只读 v1（只剩直读盘的部分）

`GET /webgrp/v1/schemes`、`GET /webgrp/v1/library`、`GET /webgrp/v1/spaces/export-artifacts`、`POST /webgrp/v1/receive`（联调接收端，纯 HTTP，内存留最近 5 次）。

明确不做（**含本次已定案的两条**）：`/v1/runtime/*`、`/v1/control/*`、`/v1/topology`、`/v1/subscriptions/ws`、**`/v1/schemes/model/export?format=*`**、**`/v1/schemes/model/send`**、`/v1/schemes/export`、`/v1/models/export`。对不存在的路由返回 404 + 信封 `{ok:false,error:{code:"not-found",message:...}}`，**别用 501 伪装"以后会做"**。

代价（写进发布说明，不要静默）：

- 「发送模型」按钮不可用（`/v1/schemes/model/send` 回 404）。
- 导出按钮**可用**，前提是 dist 按 `GRAPH_MODEL_FRONTEND_MODE=frontend` 构建：此时浏览器本地生成后 POST `/export/{cim,e,svg}`（P0 那条）。误用默认 `backend` 模式构建就会打 404。
- `/v1/spaces/export-artifacts`：ZIP 内只有 JSON，没有派生 `.e` / `.svg`。

### P2 取消

原计划的 20 条 `/v1/control/*` 与 `/v1/subscriptions/ws` 全部作废——每条都要经 WS 下发指令并等页面回执，没有 WS 就没有实现基础。想恢复只有一条路：先恢复 WS 桥接，再谈这批端点。

### P3 可选（默认关闭）

`/webgrp/mcp`、`/webgrp/ai/*`。要真做，先把工具清单里依赖 WS 的部分删掉再算工作量——29 个 MCP 工具里写画布的那批，现在一个也用不了。

## 7. 实现规范

### 7.1 编码

- 路由层薄：解析参数 → 调 `storage`/`domain` → 出信封。业务判断不进 handler。
- 每个"什么算模型文件 / 什么算方案目录"的判据只写**一处**（对齐 `server/schemeFiles.mjs` 的用意）。
- 读盘 catch 只允许 `FileNotFoundError` 降级，其余 IO 异常上抛——把 EACCES 当"不存在"会让模型凭空 404 或被重新分配 idx。
- 归一化两份实现（前后端各一份）必须口径一致：`normalizeProjectForStorage` ↔ 前端 `normalizeSavedProjectIndexes`。Python 侧对着 `server/test/exportRobustness.test.mjs` 的 35 条畸形载荷抄用例。
- 时间、id、文件名：沿用现有格式（ISO8601 字符串、`schemeId` 生成规则），不要换 uuid4。
- 旧后端有 4 处 Node 直载 `src/**/*.ts`（`model.ts`、`gbk.ts`、`interfaceCustomization.ts`、`topology-operation.ts`）。前三者的逻辑很小、照抄即可；`topology-operation.ts` 是算法，**不要硬移植**，先不做。

### 7.2 安全（部署后与 localhost 不是同一威胁模型）

- API 只 bind `127.0.0.1`，由 nginx 对外；或在反代层做 IP/Token 白名单。
- 没有 WS 等于少了一条"任意网页反控页面"的入口，风险面变小；但 `/images`、`/spaces`、`/schemes` 仍能读写整个空间数据——没有鉴权就只在内网/单用户环境暴露，并在部署文档写明这条前提。
- 路径安全：`schemePath`、空间 id、ZIP 条目名一律过 `sanitize`（拒 `.`/`..`/分隔符/Windows 保留名），ZIP 解压做 zip-slip 检查。
- 请求体上限（模型 JSON、空间 ZIP）与 `client_max_body_size` 对齐。

### 7.3 并发与进程模型

- 单 worker（`uvicorn --workers 1`）。空间注册表缓存与"模型 idx 分配"是进程内串行语义，多 worker 会让两个请求各自算出同一个 idx 或读到对方未提交的注册表。**去掉 WS 并不能解锁多 worker**。
- 锁：`asyncio.Lock` 按空间 id 字典化，只保护"读-改-写"临界区；单文件原子写靠 `os.replace`。
- `ponytail:` 单进程 + 单锁是已知天花板：要横向扩展得先搬注册表，并接受"模型 idx 由外部生成"这一改动，不要先做。

- **重 I/O 不放事件循环**：`zipfile`、大模型 JSON 写盘、GBK 编解码都是同步调用。业务端点用 `def`（FastAPI 自动丢线程池）或显式 `run_in_threadpool`，`async def` 只留给纯内存逻辑——单 worker 下漏这一步，一次空间 ZIP 会把整个前端 API 挂住。

### 7.4 观测与错误

- 日志：请求行（方法/路径/空间/耗时/状态）+ 慢请求（>1s）WARN；不要打完整模型 JSON。
- 未捕获异常统一进 `internal` 500 并记 traceback；**响应里不回栈**。响应头已发出后再出错只记日志。
- 启动自检：数据根可写、`spaces.json` 可读、端口未占用，失败直接退出并打印原因。

### 7.5 测试（最少但够用）

1. 契约测试：对 §4.5 的 golden 逐条断言（HTTP 可跑的 v1 示例 + P0 内部端点；依赖在线页面的示例已排除）。
2. 纯函数单测：路径校验、idx 分配、归一化、ZIP 条目枚举。
3. 一条端到端：起 uvicorn → 建空间 → 存模型 → 读回 → 空间 ZIP 导出再导入，解压后逐个 JSON **字节一致**、条目集合一致。ZIP 本身不比字节：Python `zipfile` 与 Node 压缩器的条目顺序、时间戳、压缩实现都不同，字节级永远不可能相等。
4. 畸形载荷回归：把 `exportRobustness.test.mjs` 的 35 条搬成 pytest 参数化。
5. 前端联调冒烟：`pnpm dev:frontend` + Python，走"打开→改→保存→刷新读回"。

## 8. 里程碑

| 阶段 | 内容 | 验收 |
|---|---|---|
| M0 契约固化 | `tests/contract/seed/` 种子数据（1 方案 + 2 模型 + 1 图元库——`data/` 整目录被 `.gitignore` 忽略，golden 必须由种子生成才可复现）、导出 golden（排除在线页面示例）、`pyapi/` 骨架 + 信封 + 路径/原子写 | golden 测试可跑（红） |
| M1 数据层 | spaces / schemes / images / settings / device-library 的读 + 原子写 | P0 存储端点 golden 全绿 |
| M2 前端可跑 | P0 剩余端点；前端改动：关掉 WS 客户端（§4.4 两处）、Symbol 导出改本地生成（§4.6）；`pnpm dev:frontend` 只用 Python | 打开→建模→保存→刷新读回；无重连日志刷屏；E/SVG/CIM 浏览器导出成功；**图元导出（合并 / 独立 ZIP）本地生成、ZIP 可解压** |
| M3 第三方只读 | P1 全量 + 降级项显式报错 | `/v1/*` golden 全绿；404 文案与文档一致 |
| M4 部署 | nginx + systemd/服务脚本；平台 `frontend.mode` 切换演练；发布说明写明 runtime/control 已下线 | 部署演练 + 外部调用方回归 |

**验收方法（贯穿 M1–M4）**：旧 Node 与 Python 跑**同一份 data/**，对每条 HTTP 端点双跑比状态码 + 响应体（JSON 结构比对，key 顺序无关；ZIP 比条目清单；导出用浏览器真跑一遍比字节）。WS 相关端点不参与比对。差异为 0 才算过。

## 9. 待决策与风险

| 项 | 影响 | 建议 |
|---|---|---|
| 第三方是否依赖 `/v1/runtime/*` 或 `/v1/control/*` | 这两个域整体消失，且无法用 HTTP 等价实现（数据只存在于浏览器里） | **立项前必须确认调用方**。若依赖，实际是在推翻"不要 WS"这个前提，先回去谈 |
| 第三方是否依赖服务端 E/SVG | **已定案不实现** `/v1/schemes/model/export`、`/v1/schemes/model/send`，外部调用方会拿到 404 | 发布说明写明；确有调用方就让它改成接收 `/export/{format}` 推送，或另起一个 Node 小进程只做派生格式 |
| 前端构建模式漏配 | 用默认 `backend` 模式构建 dist，导出按钮会去打已不存在的 `/v1/schemes/model/export` → 404 | 构建脚本里写死 `GRAPH_MODEL_FRONTEND_MODE=frontend`；发布前手工点一次导出验证 |
| `/v1/topology` 算法在 `src/topology-operation.ts` | Python 无法直载 TS；`target=saved` 也要配合 `src/model.ts` 逻辑 | 需要时用一个独立 Node 小进程只跑这一个端点，或移植算法；先不做 |
| MCP / AI 助手 | 功能缺失；写工具即便重做也无 WS 可用 | 先停用并在发布说明写清；P3 再评估，先裁工具集 |
| 本机"另存为" | 部署形态下本来就不成立（浏览器拿不到绝对路径） | 保持 501，前端已自动降级 |
| 单 worker | 吞吐上限 | 写进部署文档；扩容前先搬注册表 |
| 鉴权 | 对外暴露即高风险 | 没有鉴权前只部署在内网/单用户 |
| 数据迁移 | `data/` 已有资产 | **不动格式**；Python 首次启动做只读校验（能列出所有空间与模型） |

## 10. 附录

### 10.1 关键对照

| 旧实现 | Python 侧等价物 |
|---|---|
| `server/config.mjs` | `app/config.py`（env > `platform.config.json` > 默认值；端口归一规则照抄） |
| `server/v1Response.mjs` | `app/envelope.py` |
| `server/spaceStore.mjs` + `spaceId.mjs` | `app/paths.py` + `app/storage/spaces.py` |
| `server/schemeFiles.mjs`（`isModelJsonFile`） | `app/domain/scheme_files.py` |
| `shared/atomicWrite.mjs` | `paths.atomic_write_text` |
| `server/globalLineRegistry.mjs`（1102 行） | `app/storage/global_lines.py`（跨模型扫描 + 收敛写回） |
| `server/projectStorageNormalization.mjs`（1211 行） | `app/domain/project_normalization.py`（**最容易漏的一块**，必须有对应用例） |
| `server/interfaceCustomization.mjs` → `src/interfaceCustomization.ts` | `app/domain/interface_customization.py`（默认项照抄，含 `topbar.runtimeWs`） |
| `server/runtimeWs.mjs` + `runtimeRegistry.mjs` | **无**（明确不实现，见 §4.4） |
| `server/symbolExport.mjs` + `src/symbolExportSvg.ts` | **无**：纯函数原样留在前端，ZIP 用 `fflate`（见 §4.6） |
