# Gerrit ai-code-review 服务端视角模拟 —— 候选评论（route B）

- **BASESHA**: `fda0cf08cec646b26026b22a363c32f523247d93`
- **HEADSHA**: `551df47ce2116f9db98a010dd44c8182a7ee591b`
- 范围：单提交（`git rev-parse 551df47^` = BASESHA），93 文件，+6643/−1495
- 模式：read_only / source=committed / WORKSPACE=false / scope_confirmed=true
- 模拟基线：Gerrit 3.13.0 ai-code-review 服务端（`maxReviewLines=1000`、`maxReviewFileSize=10000`、扩展名白名单 `.ts/.js/.css/.mjs` 不在白名单等），仅可见 diff hunk + 少量上下文，无调用图、无运行能力、无历史。

## 服务器模拟状态

**SERVER_SIMULATION_COMPLETE**（候选生成完成；未做裁决，未提修复方案，未做清理）。

说明：本报告只记录「服务端会说出什么」，包括明显会因为看不到全局而判错的候选（已在 reply 中保留原样措辞，不修正）。

score 列：服务端对本地仓库无置信度信息，按 skill 约定写 `unknown`；relevance 列为按 patch 文本估算的 0–1 值（服务端自评，可能偏）。

---

## 候选评论

### 1

- filename: `.gitignore`
- lineNumber: 56
- codeSnippet: `+/docs/superpowers`
- reply: `第 44 行已经有 docs/superpowers，这里又加了一条 /docs/superpowers，属于重复规则。另外本次提交同时删除了 docs/superpowers 下 6 个已跟踪文件（plans/specs），一边忽略一边删除跟踪文件，建议确认是否想把这些设计文档一并移出版本库。`
- side: REVISION
- score: unknown
- relevance: 0.72

### 2

- filename: `.superpowers/sdd/2026-12-03-plugin-directory-toolbar/progress.md`
- lineNumber: 1
- codeSnippet: `+# SDD ledger — plan: docs/superpowers/plans/2026-12-03-plugin-directory-toolbar.md`
- reply: `.gitignore 第 43 行已忽略 .superpowers/，本文件仍被提交入库，看起来是强制 add 的结果。这类本地过程台账是否应该进版本库？`
- side: REVISION
- score: unknown
- relevance: 0.66

### 3

- filename: `.superpowers/sdd/2026-12-03-plugin-directory-toolbar/progress.md`
- lineNumber: 7
- codeSnippet: `+Task 5: complete (… full Vitest 630 files passed, 6 failed, 7 skipped / 13,883 passed, 6 failed, 37 skipped. Six failures are pre-existing repository contracts: apiPath `/export/${format}`, spaceCache whitelist null, routable-line context guard, frontend export `/webgrp` URL expectation, frontend export POST call map …)`
- reply: `台账明确记录全量测试有 6 个失败用例（apiPath 导出路径、spaceCache 白名单、frontend export URL 期望等）。这些失败的期望恰好就是本次 diff 改动的位置（frontendExport.ts、spaceCache.ts），把它们当作 pre-existing 并在同一提交里改掉，需要确认这 6 条断言是跟着实现改了还是被放宽了。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 4

- filename: `src/httpPipeline.ts`
- lineNumber: 6
- codeSnippet: `const context = { signal: signal ?? init?.signal ?? new AbortController().signal, pipelined: true };`
- reply: ``new AbortController().signal` 每次调用都新建一个永远不会被 abort 的 controller，等于在没有传入 signal 时静默丢弃取消能力。建议没有 signal 时直接不传，或复用调用方的 controller。`
- side: REVISION
- score: unknown
- relevance: 0.78

### 5

- filename: `src/httpPipeline.ts`
- lineNumber: 6
- codeSnippet: `} catch { /* plugin failure falls back */ }`
- reply: `请求 middleware 抛错被空 catch 完全吞掉，既不记日志也不写 diagnostics，插件写错 middleware 后行为不可观测。至少应把异常交给宿主的诊断通道。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 6

- filename: `src/httpPipeline.ts`
- lineNumber: 3
- codeSnippet: `export function createHttpPipeline(fetchImpl: typeof fetch = fetch) {`
- reply: `这个管线在 src 下除自身测试外没有任何调用点，但 docs/ARCHITECTURE.md 把它列为「HTTP 请求/响应管线」这一系统能力，插件开发规范也把它写成受控能力。功能未接线却先写进架构索引，容易让人以为已经生效。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 7

- filename: `src/plugins/pluginPreferences.ts`
- lineNumber: 3
- codeSnippet: `export function readPluginPreferences(storage: Storage = localStorage): Record<string, boolean> {`
- reply: `默认参数直接求值 `localStorage`：在 Node/SSR 或浏览器禁用存储的环境下，调用即抛 ReferenceError，而调用点在 App 的 useState 初始化里，会直接白屏。第 4 行 `writePluginPreference` 也没有 try/catch，配额溢出会把异常抛给点击事件。`
- side: REVISION
- score: unknown
- relevance: 0.75

### 8

- filename: `src/plugins/pluginManager.ts`
- lineNumber: 57
- codeSnippet: `if (visiting.has(id)) { diagnostics.set(id, { id, status: "failed", error: new Error(\`cyclic plugin dependency: ${id}\`) }); return; }`
- reply: `检测到环只是写了 failed 诊断就 return，随后第 63 行仍然 `visited.add(id); ordered.push(plugin)`，也就是说被判为 failed 的环形插件照样会被 `load()` 执行。诊断与实际状态自相矛盾。`
- side: REVISION
- score: unknown
- relevance: 0.85

### 9

- filename: `src/plugins/pluginManager.ts`
- lineNumber: 21
- codeSnippet: `if (loaded.has(id) || diagnostics.get(id)?.status === "loaded") throw new Error(\`duplicate plugin: ${id}\`);`
- reply: ``load()` 对重复插件直接 throw，而 `loadAll()` 第 66 行 `ordered.map(load)` 没有任何 try/catch。内置清单里出现一个重复 id，会让整批插件全部加载失败，而不是只跳过那一个。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 10

- filename: `src/plugins/pluginManager.ts`
- lineNumber: 74
- codeSnippet: `const execute = (name: string, params: Record<string, unknown> = {}) => { const entry = commands.get(name); if (!entry) throw new Error(\`unknown-command: ${name}\`); return entry.command.execute(params, scope()); };`
- reply: ``emit()` 对每个 handler 做了 try/catch 隔离，`execute()` 却把插件命令的异常原样抛给宿主调用方，隔离口径不一致。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 11

- filename: `src/plugins/pluginManager.ts`
- lineNumber: 14
- codeSnippet: `if (new Set(manifest.permissions ?? []).size !== (manifest.permissions ?? []).length) throw new Error(\`duplicate plugin permissions: ${manifest.id}\`);`
- reply: `manifest 里只校验了 permissions 是否重复，`PluginPermission` 声明的 `http.shortCircuit` / `dom.mount` / `commands.register` 在 manager 中没有任何检查点。插件不声明权限也能 mount DOM、注册命令、短路响应，权限模型目前只是类型装饰。`
- side: REVISION
- score: unknown
- relevance: 0.82

### 12

- filename: `src/plugins/pluginManager.ts`
- lineNumber: 32
- codeSnippet: `mount: (mountPoint, content) => { const node = content.cloneNode(true); node instanceof Element && node.setAttribute("data-plugin-id", id); … }`
- reply: `当传入的 content 是 DocumentFragment 时 `node instanceof Element` 为 false，克隆出来的节点不会带 `data-plugin-id`，卸载清理和样式归属都会失效。`
- side: REVISION
- score: unknown
- relevance: 0.62

### 13

- filename: `src/plugins/extensionRegistry.ts`
- lineNumber: 14
- codeSnippet: `throw new Error(\`duplicate UI extension: ${extension.pluginId}:${extension.id}\`);`
- reply: `重复注册直接抛错。若插件在 setup 里注册后又被重新 load（例如切换启用状态），前一次未 dispose 干净就会把整个 load 打断。建议重复注册改为幂等覆盖或只记诊断。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 14

- filename: `src/plugins/topology-validation/rules.ts`
- lineNumber: 6
- codeSnippet: `export function mergeValidationResults<T extends { id: string }>(base: readonly T[], custom: readonly CustomValidationResult[]) { return [...base, ...custom]; }`
- reply: `这个导出函数在全仓没有调用点（调用方都是自己拼数组），而且实现只是数组拼接，既不去重也不按 id 合并。要么删掉，要么调用方统一走它。`
- side: REVISION
- score: unknown
- relevance: 0.55

### 15

- filename: `src/plugins/topology-validation/rules.ts`
- lineNumber: 5
- codeSnippet: `return [{ id: \`${rule.id}:failed\`, ruleId: rule.id, severity: "error" as const, message: \`自定义校验规则“${rule.name}”执行失败：…\` }];`
- reply: `规则失败结果用 `${rule.id}:failed` 作 id，但没有任何地方保证这个 id 与规则自己返回的 id 不冲突；同一条规则同时返回 id 与抛错时会产出两条不同语义的结果，调用方按 id 去重会把其中一条吞掉。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 16

- filename: `src/plugins/pluginPanel.ts`
- lineNumber: 3
- codeSnippet: `export function pluginScope(host: PluginHost): Record<string, unknown> {`
- reply: ``pluginScope` 全仓无调用点，面板都是自己 `host.runtime.getSnapshot()`。这个文件只为了 re-export 一个类型而存在。`
- side: REVISION
- score: unknown
- relevance: 0.5

### 17

- filename: `src/plugins/customTopologyValidation.ts`
- lineNumber: 1
- codeSnippet: `export * from "./topology-validation/rules";`
- reply: `新增了 `topology-validation/rules.ts`，同时又保留一个只做 re-export 的 `customTopologyValidation.ts`（`stateEstimation.ts` 同理）。同一个模块有两条 import 路径，后续改动容易只改一侧。`
- side: REVISION
- score: unknown
- relevance: 0.55

### 18

- filename: `src/plugins/ieee-presets/presets/index.ts`
- lineNumber: 31
- codeSnippet: `const busByIndex = (index: number) => buses[index]?.key ?? buses[0].key;`
- reply: `越界索引静默回落到 0 号母线：8500 节点的压缩 JSON 里只要有一个负荷/并联的母线下标写错，它就会被悄悄接到 0 号母线上，画面上多一条看不出问题的接线，而不是报错。`buses[0]` 在空数组上还会 TypeError。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 19

- filename: `src/plugins/ieee-presets/presets/index.ts`
- lineNumber: 58
- codeSnippet: `const substation = buses.reduce((best, bus) => (bus.voltageKv > best.voltageKv ? bus : best), buses[0]);`
- reply: `reduce 没有显式初值，用的是 `buses[0]`；JSON 数据里 buses 为空时这里会直接 TypeError，而 450KB 的 JSON 是运行时数据，建议加空数组守卫。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 20

- filename: `src/plugins/ieee-presets/presets/index.ts`
- lineNumber: 65
- codeSnippet: `baseMva: 10,` / `branchUnit: "ohm",`
- reply: `8500 节点算例的 `baseMva` 与 `branchUnit` 在这里写死成 10 / ohm，没有从 JSON 的 `raw.baseMva` / `raw.branchUnit` 读。生成脚本改了基准容量后这里不会跟着变。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 21

- filename: `src/plugins/ieee-presets/presets/index.ts`
- lineNumber: 35
- codeSnippet: `if (!fromBus || !toBus) return [];`
- reply: `支路端点解析失败时直接 `return []` 丢掉这条支路，用户看到的是一个少了线路、但校验也不会报错的电网。建议至少累积一条 warning。`
- side: REVISION
- score: unknown
- relevance: 0.75

### 22

- filename: `src/plugins/ieee-presets/presets/index.ts`
- lineNumber: 8
- codeSnippet: `import rawIeee8500 from "./ieee8500.json";`
- reply: `450KB 的 JSON 通过静态 import 进入模块图，`presets/index.ts` 又被 `plugin.tsx` → `builtinPlugins.ts` → `App.tsx` 静态引用，等于首屏 bundle 无条件多 450KB，即使这个插件在偏好里被禁用。建议按需动态 import。`
- side: REVISION
- score: unknown
- relevance: 0.85

### 23

- filename: `src/plugins/ieee-presets/Panel.tsx`
- lineNumber: 62
- codeSnippet: `const [schemeId, setSchemeId] = useState<number | undefined>(() => { const active = schemeOptions.find(...); return (active ?? schemeOptions[0])?.value; });`
- reply: `只用了惰性初始化，`schemeOptions` 是每次渲染重算的，方案列表异步到达或用户在别处新建方案后，Select 的值不会跟随，会一直停在第 0 帧的快照上。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 24

- filename: `src/plugins/ieee-presets/Panel.tsx`
- lineNumber: 81
- codeSnippet: `const created = await scope.programmaticCreateBlankProject(name, schemeId, preset.category === "transmission" ? "厂站" : "馈线", {...});`
- reply: ``schemeId` 可能是 undefined（没有方案或初始化为空），宿主实现会静默回退到 `schemes[0]`，模型就被建到了用户没选中的方案里。建议在这里显式拦一下。`
- side: REVISION
- score: unknown
- relevance: 0.72

### 25

- filename: `src/plugins/ieee-presets/Panel.tsx`
- lineNumber: 173
- codeSnippet: `<Alert type="error" showIcon title={status.text} />`
- reply: `Alert 的正文属性是 `message`，`title` 不是合法属性，状态文案不会显示出来。`
- side: REVISION
- score: unknown
- relevance: 0.55

### 26

- filename: `src/plugins/ieee-presets/Panel.tsx`
- lineNumber: 85
- codeSnippet: `{ nodes: graph.nodes, edges: graph.edges, canvasWidth: graph.width, canvasHeight: graph.height }`
- reply: `直接把 `buildPresetGraph` 的结果交给新建模型入口，但 edges 只有 `sourcePoint`/`targetPoint`，没有 `routePoints`。按插件规范第 70 行，程序化生成的边若不写 `routePoints`，路由就绪前会画成两端直连的斜线。`
- side: REVISION
- score: unknown
- relevance: 0.85

### 27

- filename: `src/plugins/ieee-presets/plugin.tsx`
- lineNumber: 75
- codeSnippet: `window.addEventListener("dragover", onDragOver);`
- reply: `在 window 上挂全局 dragover/drop 监听，整个应用生命周期内所有拖放都会进这个 handler（只靠 `getData(DRAG_TYPE)` 过滤）。这会和画布自己的拖放、文件拖入、以及其它插件的拖放抢事件。建议挂到画布容器上。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 28

- filename: `src/plugins/ieee-presets/plugin.tsx`
- lineNumber: 59
- codeSnippet: `if (event.dataTransfer?.types.includes(DRAG_TYPE)) {`
- reply: `dragover 阶段 `types` 里自定义 MIME 的大小写/规范化行为在各浏览器不一致，`includes` 严格比较可能匹配不到，导致 dropEffect 不生效。建议统一小写比较。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 29

- filename: `src/plugins/ieee-presets/plugin.tsx`
- lineNumber: 7
- codeSnippet: `import { findIeeePreset, IEEE_PRESETS } from "./presets/index.ts";`
- reply: `同目录其它 import 都没带扩展名，这里带 `.ts`。若 tsconfig 未开启 allowImportingTsExtensions，构建会失败；即便开启，也和全仓风格不一致。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 30

- filename: `src/plugins/ieee-presets/plugin.tsx`
- lineNumber: 70
- codeSnippet: `scope.setActivePluginId?.(null);`
- reply: `落图成功后关闭插件面板，但插件规范第 34 行要求「不要在 dragstart 时关闭面板，应在落图成功后由插件关闭面板」——这里是在 drop 之后关，时机没错，但如果 drop 之后还要继续拖第二张卡片，面板已经没了。确认是预期交互。`
- side: REVISION
- score: unknown
- relevance: 0.5

### 31

- filename: `src/plugins/ieee-presets/manifest.ts`
- lineNumber: 7
- codeSnippet: `description: "内置 IEEE 39 节点输电网与 IEEE 13 节点配网算例，可新建为模型或拖入当前画布。"`
- reply: `描述只提 39/13 两个算例，实际清单里有 7 个（39/118/300/13/34/123/8500），用户在插件管理窗口看到的说明是过期的。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 32

- filename: `src/plugins/ieee-presets/types.ts`
- lineNumber: 2
- codeSnippet: `// 插件预设数据的公共类型。两个预设（IEEE 39 / IEEE 13）都用对象形式描述，`
- reply: `注释仍写「两个预设」，与 7 个预设的实际清单不符。`
- side: REVISION
- score: unknown
- relevance: 0.5

### 33

- filename: `src/plugins/ieee-presets/build.ts`
- lineNumber: 443
- codeSnippet: `for (const vertical of [true]) {`
- reply: `这个循环只迭代一次，等于把「两种朝向取交叉最少者」的择优逻辑写没了，只算纵向。要么补上横向候选，要么去掉这层假循环。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 34

- filename: `src/plugins/ieee-presets/build.ts`
- lineNumber: 456
- codeSnippet: `return { positions: best!.positions, vertical: best!.vertical };`
- reply: ``best!` 非空断言：`preset` 没有母线（或 layers 为空）时 `best` 仍为 null，这里会抛 TypeError，而调用方 `buildPresetGraph` 没有兜底。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 35

- filename: `src/plugins/ieee-presets/build.ts`
- lineNumber: 430
- codeSnippet: `const rect = { left: center.x - 85, right: center.x + 85, top: center.y - 28, bottom: center.y + 28 };`
- reply: `母线包围盒在这里写死 ±85/±28，而宿主侧（model-routing 的 `busBarHalfThickness`）是按 `max(8, height/3)` 算的。两套尺寸不一致时重叠检测会把线路判成不撞、实际撞上。`
- side: REVISION
- score: unknown
- relevance: 0.65

### 36

- filename: `src/plugins/ieee-presets/build.ts`
- lineNumber: 879
- codeSnippet: `if (terminal) terminal.anchor = anchor;`
- reply: `在 `synced.edges.map(...)` 里就地改 `terminal.anchor`，副作用写在 map 回调里，同一个母线端子被多条边命中时最终值取决于遍历顺序。建议先收集 anchors 再统一写回。`
- side: REVISION
- score: unknown
- relevance: 0.75

### 37

- filename: `src/plugins/ieee-presets/build.ts`
- lineNumber: 569
- codeSnippet: `params.x = String(branch.x ?? (branch.xPercent ?? 0) / 100);`
- reply: `运算符优先级看起来不对：`String(branch.x ?? (branch.xPercent ?? 0) / 100)`，`branch.x` 有值时直接 String，没有时用 xPercent/100。若意图是「有 x 就除以 100」，这里写错了。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 38

- filename: `src/plugins/ieee-presets/build.ts`
- lineNumber: 704
- codeSnippet: `const coarse = preset.buses.length + preset.branches.length > COARSE_GRAPH_LIMIT;`
- reply: `超过 1200 个图元就整条跳过 polish（重叠/碰撞检测与偏移试算），8500 节点算例必然走粗布局。用户拿到的 8500 模型与 39 模型的排版质量不是一个量级，建议在面板上标注。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 39

- filename: `scripts/generate-ieee-presets.mjs`
- lineNumber: 84
- codeSnippet: `...(status === 0 ? {} : {}),`
- reply: `条件两边都是空对象，这个展开没有任何作用，要么是漏写了停运机组的处理，要么是残留。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 40

- filename: `scripts/generate-ieee-presets.mjs`
- lineNumber: 15
- codeSnippet: `const num = (value, fallback = 0) => {`
- reply: `实现里用 `replace(/[^\d.eE+-]/g, "")` 清洗再转数字：`1/0` 会变成 `10`，单独一个 `-` 会变成空串再回落 0。解析 MATPOWER 的 `0.0`、`1e-4` 没问题，但遇到 `1/0`（无穷阻抗）会静默变成 10，属于数据错误而不是格式错误。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 41

- filename: `src/plugins/state-estimation/api.ts`
- lineNumber: 7
- codeSnippet: `for (let index = 0; index < eFile.length; index += 0x8000) binary += String.fromCharCode(...eFile.subarray(index, index + 0x8000));`
- reply: `每 32KB 展开一次 `String.fromCharCode` 还可以，但上限是 64 MiB，等于要拼一个 64MB 的 JS 字符串再做 base64，峰值内存约 200MB+，而且全程同步阻塞主线程。建议用 `Blob`/`FileReader` 或后端直传。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 42

- filename: `src/plugins/state-estimation/api.ts`
- lineNumber: 8
- codeSnippet: `body: JSON.stringify({ algorithm: "se", input_source: { content_base64: btoa(binary), encoding: "gbk" }, options: { mode: "auto" } })`
- reply: `content_base64 里装的是 GBK 原始字节的 base64，同时声明 `encoding: "gbk"`。若服务端先按 UTF-8 解码再按 gbk 转，会得到乱码。建议把「字节级 base64 + 编码标记」的契约在文档里写清楚。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 43

- filename: `src/plugins/state-estimation/Panel.tsx`
- lineNumber: 13
- codeSnippet: `await runStateEstimation(fetch, scope.stateEstimationEndpoint ?? "http://127.0.0.1:8000/api/analyze", await scope.generateStateEstimationEFile(), host.signal)`
- reply: `端点默认值写死 `http://127.0.0.1:8000/api/analyze`：生产环境走 HTTPS 时这是混合内容，浏览器会直接拦掉；而且 `stateEstimationEndpoint` 在宿主侧没有任何赋值点（全仓只有这一处引用），等于端点不可配置。`
- side: REVISION
- score: unknown
- relevance: 0.85

### 44

- filename: `src/plugins/state-estimation/Panel.tsx`
- lineNumber: 13
- codeSnippet: `await runStateEstimation(fetch, …)`
- reply: `这里传的是全局 `fetch`，不是本次新增的 `httpPipeline.appFetch`。插件规范第 57 行要求请求必须走 middleware 管线并透传 AbortSignal，内置插件自己先绕过了。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 45

- filename: `src/plugins/state-estimation/Panel.tsx`
- lineNumber: 14
- codeSnippet: `scope.applyStateEstimation?.(result.meters.map(({ id, value }) => ({ id, value })));`
- reply: `没有检查 `result.converged` 和 `result.ok` 就把估计值批量写回量测。不收敛的结果也会覆盖现场量测，建议先判收敛再落值，至少给用户一次确认。`
- side: REVISION
- score: unknown
- relevance: 0.78

### 46

- filename: `src/plugins/state-estimation/stateEstimation.ts`
- lineNumber: 9
- codeSnippet: `if (seen.has(id)) throw new Error(\`duplicate estimated measurement: ${id}\`);`
- reply: `响应里只要有一条重复 id 就整批抛错，前 999 条合法结果一起丢弃。解析外部服务响应时建议按 id 取最后一条并记 warning。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 47

- filename: `src/plugins/state-estimation/stateEstimation.ts`
- lineNumber: 10
- codeSnippet: `return { ok: root.ok !== false, converged: Boolean(summary.converged), meters, … }`
- reply: ``ok: root.ok !== false` 把「没有 ok 字段」当成成功。响应结构变化时会把错误响应当成功结果落盘。`
- side: REVISION
- score: unknown
- relevance: 0.65

### 48

- filename: `src/measurements.ts`
- lineNumber: 1255
- codeSnippet: `export function updateMeasurementValuesById(measurements: ProjectMeasurementConfig, updates: readonly { id: string; value: number }[]): ProjectMeasurementConfig {`
- reply: `按 `item.id` 在所有 group 里全局匹配，没有校验 nodeId。量测 item id 若在不同节点间重复（模板/复制粘贴容易产生），一条估计值会同时写到多个节点的量测上。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 49

- filename: `src/measurements.ts`
- lineNumber: 1257
- codeSnippet: `return { version: 1, groups: measurements.groups.map(…) };`
- reply: `硬编码 `version: 1`，没有沿用 `measurements.version`。若配置版本升级，这里会把版本号打回 1。另外新增函数与下一个函数之间多了一个空行（双空行）。`
- side: REVISION
- score: unknown
- relevance: 0.5

### 50

- filename: `src/frontendExport.ts`
- lineNumber: 195
- codeSnippet: `return \`${origin.replace(/\/$/u, "")}/export/${format}\`;`
- reply: `这里去掉了 `apiPath()`，导出地址从 `/webgrp/export/...` 变成 `/export/...`。后端所有 v1 端点都挂在 API_PREFIX 下，代理也只转发 `/api`、`/webgrp`，这个请求会 404。另外第 191 行已经把尾部斜杠全去掉了，这里的 `replace(/\/$/u, "")` 是多余的。`
- side: REVISION
- score: unknown
- relevance: 0.85

### 51

- filename: `src/spaceCache.ts`
- lineNumber: 101
- codeSnippet: `-  "power-system-canvas-theme",`
- reply: `从 `SPACE_SCOPED_LOCAL_STORAGE_KEYS` 删掉 `power-system-canvas-theme`，但 `KEPT_LOCAL_STORAGE_KEYS`（第 240 行）里还留着同名的「本机 UI 偏好」条目。现在这个 key 既不在清理清单也不在「保留」清单的语义里，切换空间时它的归属说不清。`
- side: PARENT
- score: unknown
- relevance: 0.7

### 52

- filename: `src/DeviceGlyph.ts`
- lineNumber: 1450
- codeSnippet: `const windingScale = miniature ? 0.75 : 1; const windingCenterX = 14 * windingScale; const windingRadius = 18 * windingScale;`
- reply: `缩略图绕组从原来的 `r: 11, cx: ±14` 变成 `r: 13.5, cx: ±10.5`，半径变大了而圆心间距变小，两个绕组会比以前更靠近、更容易叠在一起。注释写「与画布保持一致」，但画布仍是 18/±14，实际并未一致。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 53

- filename: `src/model-routing.ts`
- lineNumber: 3093
- codeSnippet: `const repairedEdges = locked.edges; for (const edge of repairedEdges) { alignBusTerminalsWithLandingPoints(edge, nodeById); }`
- reply: ``repairedEdges` 就是 `locked.edges` 本身，循环里 `alignBusTerminalsWithLandingPoints` 就地改写 `terminal.anchor` 与 `edge.routePoints`。`lockProjectEdgeTerminals` 每次打开模型都会跑，等于对同一批对象反复 mutate，且 `nodeById` 来自 `nodes` 而不是 `locked.nodes`，两边节点对象不一致时锚点会算错。`
- side: REVISION
- score: unknown
- relevance: 0.75

### 54

- filename: `src/routing/routeGeometryPrimitives.ts`
- lineNumber: 1548
- codeSnippet: `if (expectedTerminals.length === 0) { return normalizedNode; }`
- reply: `模板不声明端子时直接 return，节点端子上的 type/label/vbase 归一化整段被跳过，后面第 1567 行的 vbase 修复也一并失效。注释只说「不能清空」，但实现把整个归一化都跳过了。`
- side: REVISION
- score: unknown
- relevance: 0.72

### 55

- filename: `src/routing/routeGeometryPrimitives.ts`
- lineNumber: 1587
- codeSnippet: `const keepLayoutAnchor = isBusNode(normalizedNode) && (Math.abs(nextTerminal.anchor.x) >= 0.5 - 1e-3 || Math.abs(nextTerminal.anchor.y) >= 0.5 - 1e-3);`
- reply: `注释说「模板锚点只补不可用的默认值」，但判据是「锚点正好落在 ±0.5 边界才保留、其余一律覆盖」，正好相反：正常布局出来的母线锚点大多不在边界上，会被模板锚点覆盖。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 56

- filename: `src/App.tsx`
- lineNumber: 796
- codeSnippet: `if (!pluginManagerRef.current) pluginManagerRef.current = createPluginManager(() => __appScopeRef.current);`
- reply: `在渲染函数体里写 ref（渲染期副作用）。React 19 的并发渲染下，被丢弃的那次渲染也会创建并「提交」一个 manager 实例，StrictMode 双渲染时更是会建两个。建议放到 useState 惰性初始化或 useRef + useEffect。`
- side: REVISION
- score: unknown
- relevance: 0.75

### 57

- filename: `src/App.tsx`
- lineNumber: 797
- codeSnippet: `useEffect(() => { const manager = pluginManagerRef.current!; const enabled = { ...pluginEnabled }; const active = builtinPlugins.filter(…); manager.loadAll(active); setPluginLoaded(manager.listLoadedPlugins()); return () => { manager.dispose(); setPluginLoaded([]); }; }, []);`
- reply: `依赖数组为空但读了 `pluginEnabled`，闭包冻结在首帧。用户在插件管理窗口里切换开关只会写 localStorage 与 state，不会重新 load/unload，界面上的「运行中」与实际的工具栏按钮会不一致，必须刷新页面才生效。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 58

- filename: `src/App.tsx`
- lineNumber: 793
- codeSnippet: `const [pluginEnabled, setPluginEnabled] = useState<Record<string, boolean>>(() => readPluginPreferences());`
- reply: `首帧渲染就调用 `readPluginPreferences()`，其默认参数求值 `localStorage`。浏览器禁用站点存储（或 iframe 无同源权限）时会抛 ReferenceError，整个 App 挂载失败、白屏。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 59

- filename: `src/App.tsx`
- lineNumber: 820
- codeSnippet: `Object.assign(__appScope, { …, pluginDiagnostics: pluginManager.diagnostics(), … });`
- reply: `每次渲染都调用 `diagnostics()` 生成新数组并写进 `__appScope`，而 `__appScope` 每帧重建、下游有依赖它的 memo，会造成无意义的重算。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 60

- filename: `src/App.tsx`
- lineNumber: 2235
- codeSnippet: `       diagnostics={pluginManagerRef.current?.diagnostics() ?? []}`
- reply: `这几行缩进比同级属性多两个空格，与文件其它地方的 6 空格对齐不一致。`
- side: REVISION
- score: unknown
- relevance: 0.4

### 61

- filename: `src/appExtracted/appView.tsx`
- lineNumber: 631
- codeSnippet: `function PluginExtensionSlot({ point, scope }: { point: import("../plugins/extensionRegistry").UiExtensionPoint; scope: Record<string, any> }) {`
- reply: `新加的 `PluginExtensionSlot` 在全仓没有调用点（顶栏用的是 `appTopbar.tsx` 里的 `PluginTopbarExtensions`）。这段是死代码。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 62

- filename: `src/appExtracted/appView.tsx`
- lineNumber: 2914
- codeSnippet: `<PluginPanelModal plugin={pluginLoaded.find(…)} open={Boolean(activePluginId)} scope={__appScope} onClose={() => setActivePluginId(null)} />`
- reply: `把整个 `__appScope` 作为 `scope` 传给插件面板，等于把宿主全部内部状态交给插件。插件规范第 48 行明确禁止「直接持有完整 __appScope」，宿主自己先破了例。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 63

- filename: `src/appExtracted/appTopbar.tsx`
- lineNumber: 769
- codeSnippet: `<div className="topbar-button-group"><PluginTopbarExtensions scope={scope} /></div>`
- reply: `这个 button-group 无条件渲染，没有插件注册扩展点时里面是空的，但外层 div 的间距/分隔线还在，顶栏左侧会多出一块空白。建议无扩展时不渲染外层容器。`
- side: REVISION
- score: unknown
- relevance: 0.65

### 64

- filename: `src/appExtracted/appCanvasLayoutFactories.tsx`
- lineNumber: 1002
- codeSnippet: `      showGlobalMessage(message);`
- reply: ``createLoadSavedProjectRecord` 开头的解构（第 851 行）里没有 `showGlobalMessage`，这里调用的是模块作用域里的自由变量，运行时会 ReferenceError。新加的 catch 块本来就是为了兜住加载失败，结果自己会先炸。`
- side: REVISION
- score: unknown
- relevance: 0.9

### 65

- filename: `src/appExtracted/appCanvasLayoutFactories.tsx`
- lineNumber: 1183
- codeSnippet: `const iterator = prepareSavedProjectSteps(__appScope, project, resolvedSchemeId); let step = iterator.next(); while (!step.done) step = iterator.next(); commit(step.value);`
- reply: ``createLoadSavedProject` 把生成器一次性跑完再提交，`yield` 完全不起作用，仍然是同步阻塞。只有新加的 `loadSavedProjectCooperatively` 才会分片，旧入口保留原行为但注释里写的「分片让出」在这里不成立。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 66

- filename: `src/appExtracted/appCanvasLayoutFactories.tsx`
- lineNumber: 1148
- codeSnippet: `if (loadingTools.loadingModel && typeof loadingTools.setLoadingModel === "function") { loadingTools.setLoadingModel({ …loadingTools.loadingModel, progress: 100, phase: "commit" }); … }`
- reply: `只有在 `loadingModel` 已经有值时才切到 commit 阶段。走 `loadSavedProjectCooperatively` 但宿主没先 setLoadingModel 的路径（例如恢复加载）会跳过这一步，遮罩永远停在准备阶段的文案。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 67

- filename: `src/appExtracted/appCanvasLayoutFactories.tsx`
- lineNumber: 1030
- codeSnippet: `} catch (error) { if (!isCurrentLoad()) { return false; } const message = error instanceof Error ? error.message : \`读取模型失败：${project.name}\`; …`
- reply: `新增的 catch 把整个加载流程（含 fetch、归一化、提交）包在一起，所有异常都被压成一句「读取模型失败」+ 模型名，栈信息丢失。提交阶段写到一半的状态由 finally 里的回滚逻辑处理，但回滚本身抛错时没有第二层兜底。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 68

- filename: `src/appExtracted/appCanvasLayoutFactories.tsx`
- lineNumber: 1204
- codeSnippet: `+`（文件末尾新增 10 个空行）
- reply: `文件末尾新增了 10 个连续空行，建议清理。`
- side: REVISION
- score: unknown
- relevance: 0.4

### 69

- filename: `src/appExtracted/ModelLoadingOverlay.tsx`
- lineNumber: 52
- codeSnippet: `<i style={{ width: \`${Math.max(progress, 4)}%\` }} />`
- reply: `进度 0 时也画 4% 的进度条，用户看到的是一个「已经开始但卡住」的假进度。要么 0 时用 indeterminate 样式，要么老实显示 0。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 70

- filename: `src/appExtracted/ModelLoadingOverlay.tsx`
- lineNumber: 31
- codeSnippet: `const finished = !committing && progress >= 100;`
- reply: `加载完成后 `finished` 为真，遮罩会先闪一帧「模型已加载」再被 180ms 后的 setTimeout 清掉。用户看到的是一个只出现一瞬的成功文案，视觉上像闪屏。`
- side: REVISION
- score: unknown
- relevance: 0.5

### 71

- filename: `src/plugins/PluginPanelModal.tsx`
- lineNumber: 5
- codeSnippet: `renderPanel?: PluginPanelProps extends never ? never : (props: PluginPanelProps) => ReactNode`
- reply: ``PluginPanelProps extends never` 恒为 false，条件类型永远走 else 分支，等于什么都没做。直接写 `(props: PluginPanelProps) => ReactNode` 就行。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 72

- filename: `src/plugins/PluginPanelModal.tsx`
- lineNumber: 9
- codeSnippet: `componentDidCatch(_error: Error, _info: ErrorInfo) {}`
- reply: `错误边界把异常整个吞掉，既不上报也不写 diagnostics，插件面板崩了在控制台以外完全查不到原因。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 73

- filename: `src/plugins/PluginPanelModal.tsx`
- lineNumber: 14
- codeSnippet: `<PanelErrorBoundary>{Panel ? <Panel host={plugin.host} close={onClose} scope={scope} /> : …}</PanelErrorBoundary>`
- reply: ``PanelErrorBoundary` 没有 `key`，`getDerivedStateFromError` 存下的 error 在切换到另一个插件时不会重置，第二个插件面板会直接显示上一个插件的报错。建议加 `key={plugin.manifest.id}`。`
- side: REVISION
- score: unknown
- relevance: 0.65

### 74

- filename: `src/plugins/PluginFloatingToolbar.tsx`
- lineNumber: 46
- codeSnippet: `positionRef.current = position;`
- reply: `在渲染期给 ref 赋值。并发渲染下被丢弃的那次渲染也会写 ref，pointerup 时读到的是被丢弃那帧的位置。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 75

- filename: `src/plugins/PluginFloatingToolbar.tsx`
- lineNumber: 52
- codeSnippet: `const shell = document.querySelector(".app-shell"); if (!shell) return;`
- reply: `依赖数组为 `[]`，effect 只跑一次；若此时 `.app-shell` 还没挂载（例如插件在首帧就加载完），直接 return，之后永远不再测量，工具栏会一直贴在默认位置。`
- side: REVISION
- score: unknown
- relevance: 0.65

### 76

- filename: `src/plugins/PluginManagerDialog.tsx`
- lineNumber: 6
- codeSnippet: `diagnostic?.status === "loaded" ? "运行中" : "failed" ? "加载失败" : "unloaded" ? "已卸载" : (plugin.hotUnload ? "可运行时切换" : "需重启生效")`
- reply: `嵌套三元没有括号，可读性差；更要紧的是：`hotUnload: false` 的插件在打开开关后标签变成「需重启生效」，但开关本身仍是打开状态，界面上看起来像已经生效。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 77

- filename: `src/appExtracted/appControlFactories.tsx`
- lineNumber: 258
- codeSnippet: `nodes: content?.nodes ?? [], edges: content?.edges ?? []`
- reply: `插件传进来的 `content.nodes/edges` 原样落盘，没有经过任何形状归一。项目里其它入口（保存方案、导入）都会走 `normalizeProjectForStorage`/`normalizeSavedProjectIndexes`，这里绕过了存储边界，畸形节点会一路带到导出链。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 78

- filename: `src/appExtracted/appExportImportFactories.tsx`
- lineNumber: 807
- codeSnippet: `const generated = await fetchBackendModelEFile(__appScope, "gbk", "状态估计 E 文件生成失败。"); return encodeGbk(generated.text);`
- reply: ``fetchBackendModelEFile` 已经按 gbk 解码成 JS 字符串了，这里再 `encodeGbk` 编回去。GBK 里没有对应字符的字节在解码时会被替换成 U+FFFD，再编码就变成 `?`，往返有损。应当直接复用后端返回的原始 bytes。`
- side: REVISION
- score: unknown
- relevance: 0.75

### 79

- filename: `src/appExtracted/appProjectCanvasFactories.tsx`
- lineNumber: 1520
- codeSnippet: `if (result.errors.length === 0) {`
- reply: ``displayedErrors` 把 `customErrors` 拼进去了，但成功分支仍然只看 `result.errors.length`，也就是说插件校验报的 error 既不会阻断、也不会改变状态文案（第 1544 行同样只用 `result.errors.length` 计数）。`
- side: REVISION
- score: unknown
- relevance: 0.8

### 80

- filename: `src/appExtracted/appSelectionDragFactories.tsx`
- lineNumber: 2500
- codeSnippet: `const previewNodes = nodeById.size <= DRAG_PREVIEW_ROUTE_REPAIR_NODE_LIMIT ? … : [];`
- reply: `超过 1200 个节点时静默跳过避障重算，拖动预览的连线会直接穿过其它图元。阈值本身没问题，但没有任何提示，用户会以为是渲染 bug。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 81

- filename: `src/appExtracted/appStaticDrawingFactories.tsx`
- lineNumber: 990
- codeSnippet: `currentDelta: effectiveBoundedDelta,`
- reply: `单节点拖动现在也把吸附后的 delta 写进 `currentDelta`（原来是 `boundedDelta`），意味着吸附会改变最终落点，不只是预览。多节点本来就这样，但单节点是从「只预览」改成「会吸附」，属于行为变更，建议补一条用例。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 82

- filename: `src/appExtracted/appToolbarHookFactories.tsx`
- lineNumber: 4610
- codeSnippet: `const glyphTerminalMarkup = buildSvgTerminalMarkup(node, colorDisplayMode, colorPalette);`
- reply: `同一函数里第 4599 行已经为 custom terminal 生成过 `terminalMarkup`，这里又在非 custom 分支生成 `glyphTerminalMarkup` 并拼进 `lod-terminal-layer`。两条路径若同时命中，端子会被画两遍。`
- side: REVISION
- score: unknown
- relevance: 0.65

### 83

- filename: `src/styles.css`
- lineNumber: 20909
- codeSnippet: `background: rgba(255, 255, 255, 0.74);`
- reply: `加载遮罩的底色写死成白色半透明，深色主题下会在画布上盖一层白雾。文件里其它面板都走主题变量，这里没有。`
- side: REVISION
- score: unknown
- relevance: 0.7

### 84

- filename: `src/appExtracted/runtimeBugGuards.test.ts`
- lineNumber: 40
- codeSnippet: `expect(rule).not.toMatch(/(^|[;{\s])width\s*:/);`
- reply: `守卫只截取 `.ant-select-dropdown {` 到下一个 `}` 之间的文本，正则也会命中注释或嵌套规则里的 `width:`；而且它拦不住 `width : 10px`（冒号前有空格）之外的写法。这类文本级守卫很脆，建议改成按声明解析。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 85

- filename: `src/plugins/pluginDirectoryContract.test.ts`
- lineNumber: 6
- codeSnippet: `expect(builtinPlugins.map((plugin) => plugin.manifest.id)).toEqual([ "state-estimation", "topology-validation", "ieee-presets" ]);`
- reply: `断言的是精确顺序数组，新增或重排一个内置插件这条用例就红，但它验证的其实是「每个业务插件都在自己目录里」。建议改成集合断言。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 86

- filename: `src/plugins/pluginManager.test.ts`
- lineNumber: 57
- codeSnippet: `expect(manager.diagnostics().find((item) => item.id === "cycle-a")?.status).toBe("failed");`
- reply: `环依赖用例只断言了诊断状态，没有断言这两个插件是否真的没被加载（实际上实现里它们仍会被 push 进 ordered 并 load）。用例把「诊断 failed」当成了「未加载」。`
- side: REVISION
- score: unknown
- relevance: 0.55

### 87

- filename: `vite.config.ts`
- lineNumber: 104
- codeSnippet: `const insideWorktree = process.cwd().includes(".worktrees");`
- reply: `用路径子串判断是否在 worktree 内，目录名里恰好含 `.worktrees`（比如 `my.worktrees2`）也会命中，导致主检出不再忽略 `**/.worktrees/**`，watch 会把整个 worktree 目录也纳入。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 88

- filename: `docs/ARCHITECTURE.md`
- lineNumber: 177
- codeSnippet: `- HTTP 请求/响应管线：\`src/httpPipeline.ts\``
- reply: `架构索引把 HTTP 管线列为已具备的能力，但该模块在全仓没有任何生产调用点（只有自己的测试）。索引与实际能力不符，后续维护者会以为请求已经过管线。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 89

- filename: `src/plugins/builtinPlugins.ts`
- lineNumber: 10
- codeSnippet: `\ No newline at end of file`
- reply: `文件末尾缺少换行符。`
- side: REVISION
- score: unknown
- relevance: 0.35

### 90

- filename: `src/appExtracted/appCanvasArea.tsx`
- lineNumber: 1
- codeSnippet: `<ModelLoadingOverlay scope={scope}/>`（空状态分支与正常分支各一处）
- reply: `两个分支各渲染了一次遮罩。虽然两个分支互斥，但同一条 JSX 里重复组件容易在后续改动时变成同时渲染。建议提到共同父级。`
- side: REVISION
- score: unknown
- relevance: 0.4

### 91

- filename: `src/plugins/ieee-presets/build.ts`
- lineNumber: 857
- codeSnippet: `sourceTerminalId: link.reversed ? link.terminal : "t1", targetTerminalId: link.reversed ? "t1" : link.terminal`
- reply: `端子 id 写死成 `"t1"`。宿主是按边顺序重新分配端子 id 的（`synchronizeBusTerminalsWithEdges`），分支设备的 t1 不一定是设备侧端点；一旦分配顺序变了，端点会挂到别的锚点上。`
- side: REVISION
- score: unknown
- relevance: 0.6

### 92

- filename: `src/plugins/ieee-presets/Panel.tsx`
- lineNumber: 59
- codeSnippet: `const scope = host.runtime.getSnapshot() as IeeePresetsScope;`
- reply: `面板在渲染期取一次快照，之后 `scope.schemes` 变化不会触发面板重渲染（没有订阅事件）。用户在别处新建方案后，本面板的方案下拉仍是旧列表。`
- side: REVISION
- score: unknown
- relevance: 0.7

---

## 覆盖记录

### 实际检查的路径

按文件切分后的 diff（`per/001..093.diff`）与 HEAD blob 都读取过下列范围；行号以 HEAD blob 为准。

**逐字读完完整 diff（全部 hunk）**

- `.gitignore`（diff 全部 11 行）
- `.superpowers/sdd/2026-12-03-plugin-directory-toolbar/progress.md`（新增 11 行全文）
- `docs/ARCHITECTURE.md`（diff 全部，含新增「内部插件系统」小节）
- `docs/FRONTEND-PLUGIN-DEVELOPMENT.md`（新增 89 行全文）
- `src/httpPipeline.ts`（8 行全文）+ `src/httpPipeline.test.ts`（31 行全文）
- `src/plugins/pluginPreferences.ts`（4 行全文）
- `src/plugins/pluginManager.ts`（77 行全文）
- `src/plugins/pluginManager.test.ts`（59 行全文）
- `src/plugins/extensionRegistry.ts`（26 行全文）+ `extensionRegistry.test.ts`（15 行全文）
- `src/plugins/pluginPanel.ts`（6 行全文）
- `src/plugins/customTopologyValidation.ts`（1 行全文）+ `customTopologyValidation.test.ts`（9 行全文）
- `src/plugins/stateEstimation.ts`（1 行全文）+ `stateEstimation.test.ts`（9 行全文）
- `src/plugins/pluginDirectoryContract.test.ts`（17 行全文）
- `src/plugins/types.ts`（25 行全文）
- `src/plugins/builtinPlugins.ts`（10 行全文）
- `src/plugins/topology-validation/{manifest.ts,rules.ts,plugin.tsx,Panel.tsx}`（全文）
- `src/plugins/state-estimation/{manifest.ts,stateEstimation.ts,api.ts,plugin.tsx,Panel.tsx}`（全文）
- `src/plugins/ieee-presets/{manifest.ts,dragType.ts,types.ts,plugin.tsx,Panel.tsx}`（全文）
- `src/plugins/ieee-presets/presets/index.ts`（92 行全文）
- `src/plugins/PluginPanelModal.tsx`（15 行全文）
- `src/plugins/PluginFloatingToolbar.tsx`（99 行全文）
- `src/plugins/PluginManagerDialog.tsx`（diff 全部）
- `src/appExtracted/ModelLoadingOverlay.tsx`（68 行全文）
- `src/appExtracted/ModelLoadingOverlay.test.tsx`（diff 全部）
- `src/measurements.stateEstimation.test.ts`（10 行全文）
- `src/measurements.ts` 行 1245–1280
- `src/selectionActions.ts` 行 676–714
- `src/frontendExport.ts` 行 178–218
- `src/spaceCache.ts` 行 81–108、228–273
- `src/config.ts` 行 1–33（用于核对 `apiPath`）
- `src/globalMessage.ts` 行 37、162–163
- `src/appExtracted/appCanvasLayoutFactories.tsx` 行 540–1010、1170–1240（diff 全部 hunk）
- `src/appExtracted/appCanvasArea.tsx`（diff 全部）
- `src/appExtracted/appTopbar.tsx` 行 700–770 + diff 全部
- `src/appExtracted/appView.tsx` 行 631、2913–2914 + diff 全部
- `src/appExtracted/appControlFactories.tsx` 行 200–270
- `src/appExtracted/appExportImportFactories.tsx` 行 466–488、805–807
- `src/appExtracted/appProjectCanvasFactories.tsx` 行 1515–1547
- `src/appExtracted/appSelectionDragFactories.tsx` 行 46、2500
- `src/appExtracted/appStaticDrawingFactories.tsx` 行 689、915、941–990、1660、1699、1770
- `src/appExtracted/appToolbarHookFactories.tsx` 行 4543、4599、4610
- `src/appExtracted/appRenderBatch.tsx` 行 203、2228、2232、2356、3672–3677
- `src/appExtracted/runtimeBugGuards.test.ts`（新增用例全文）
- `src/DeviceGlyph.ts` 行 329–350、1409–1456
- `src/model-routing.ts` 行 2975–2981、3019、3093–3103
- `src/routing/routeGeometryPrimitives.ts` 行 1544–1595
- `src/AllNetworkTopologyDialog.tsx` 行 857–882
- `src/styles.css` 行 60–75、20890–20912
- `vite.config.ts` 行 100–120
- `src/plugins/ieee-presets/build.ts` 行 24–30、358–359、430、443–460、483–500、569–587、614、704、855–895（其余 900 行只做了 grep 定位，未逐行读）
- `scripts/generate-ieee-presets.mjs` 行 15、84、162、296（其余 680 行未逐行读）
- `src/canvasLod.test.ts` 行 1–30
- `package.json`（antd 版本）、`node_modules/antd/es/alert/Alert.d.ts`（核对 Alert 的 `title`/`message` 属性）
- 交叉检索：`createHttpPipeline`、`PluginExtensionSlot`、`mergeValidationResults`、`pluginScope`、`stateEstimationEndpoint`、`showGlobalMessage`（限 appCanvasLayoutFactories.tsx 与 App.tsx）、`apiPath`

### 未检查（或只看了体积/文件名）

- `src/plugins/ieee-presets/presets/ieee13.ts`（73 行）、`ieee34.ts`（171 行）、`ieee39.ts`（116 行）、`ieee118.ts`（393 行）、`ieee123.ts`（385 行）、`ieee300.ts`（815 行）：只看了 numstat 与 blob 体积，未读内容，因此不对这些文件的数据正确性发表候选。
- `src/plugins/ieee-presets/presets/ieee8500.json`（450726 字节，单行）：只看了体积与 `decodeIeee8500` 的消费方式，未读数据本体。
- `src/plugins/ieee-presets/build.ts` 剩余约 900 行、`scripts/generate-ieee-presets.mjs` 剩余约 680 行：仅 grep 命中行。
- `src/appExtracted/appRenderBatch.tsx` 全量 diff（45204 字节，+23/−7）：只看了 grep 命中的 6 处，未逐行读。
- `src/appExtracted/appProjectCanvasFactories.test.ts`（+244/−5）、`src/model-routing.test.ts`（+61）、`src/DeviceGlyph.test.ts`/`DeviceGlyph.test.tsx`、`src/appPersistenceLibraryExport.tokensAndChunks.test.ts`、`src/canvasLod.test.ts` 第 30 行之后、`src/plugins/pluginPanels.test.tsx`、`src/plugins/PluginFloatingToolbar.test.tsx`：未读或只读了开头。
- `src/appExtracted/appPersistenceLibraryExport.tsx`（+80/−11）：只看了 b4 摘要中的 `stableSvgMarkupChunks` 改动要点，未逐行核对新增缓存逻辑。
- `docs/superpowers/plans/*.md`、`docs/superpowers/specs/*.md`（本次删除的 6 个文件）：只确认了删除状态与行数，未读内容（PARENT 侧）。
- `src/appExtracted/appTransformDragFactories.tsx`、`appRenderPanels.tsx`、`appCanvasArea.tsx` 之外的小改动文件：读了 diff，未产出候选（改动本身没有可评论点）。
- 未运行任何命令（无 tsc、无 vitest、无 build），未验证任何候选的实际运行时行为；本报告不做真伪裁决。
