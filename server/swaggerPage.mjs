// /swigger 页面：Swagger 风格的接口文档 + 在线测试（接口前缀按 platform.config.json 配置）。
import { apiPath, apiPrefix, backendPort } from "./config.mjs";
// 空间 Cookie 名录自 spaceStore（单源），页内下拉与说明都引用它，不另写字面量。
import { SPACE_COOKIE_NAME } from "./spaceStore.mjs";
// 自包含 HTML（无外部依赖），内嵌接口元数据，前端 JS 渲染分组卡片 + Try-it。

// 接口元数据。method/path/desc/group/query/body/response 用于文档展示。
// scope: space（随空间隔离）| session（经 WS 打前端，?space= 只筛目标客户端）| global（全局）| host（本机）。
// path 中的 {param} 为路径参数；query 为查询参数数组；body 为请求体示例 JSON。
// examples: [{ label, params: { <pathParamName>: <v>, "q_<queryName>": <v>, "__body__": <obj|str> } }]
//   每个接口至少 1 个示例，Try-it 下拉切换示例自动填充输入框。
//   真实数据取自 data/schemes：方案「默认方案」(子「1-1」)，模型如「未命名模型」「线路」等。
//   注意：示例值存原始值（未编码），buildUrl 统一负责 encodeURIComponent，避免双重编码。
const SP_DEFAULT = JSON.stringify(["默认方案"]);
const SP_SUB = JSON.stringify(["默认方案", "1-1"]);
const DEMO_SCHEME_ID = 987654321;
const PNG_1X1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
// 联调接收端地址：「发送模型」示例的目标 URL 指向它，即可在 /swigger 里自测整条发送链路。
// 按后端默认端口拼（改过 platform.config.json 的 backend.port 时按实际填写）。
const RECEIVE_URL = `http://127.0.0.1:${backendPort}${apiPath("/v1/receive")}`;

// /webgrp/exports/native/*（本机端点，scope: "host"）刻意不收进本列表：
// swigger.examples.test.mjs 会遍历本列表逐个真实调用，那三条会弹 Windows「另存为」对话框、
// 或真的拉起本机默认程序打开文件，都会挂住/污染测试。
// 它们与空间无关（派发层 isSpaceAgnostic 短路），只在页首说明里提及。
const ENDPOINTS = [
  // ---- 图片域 ----
  { scope: "space", group: "图片资源", method: "GET", path: "/webgrp/images", desc: "图片清单（支持按文件夹过滤）", query: [{ name: "folderId", desc: "文件夹 id，不传返回全部" }], response: "[{id,name,folderId,mimeType,...}]", examples: [
    { label: "全部图片", params: {} },
    { label: "按文件夹过滤", params: { q_folderId: "root" } }
  ]},
  { scope: "space", group: "图片资源", method: "POST", path: "/webgrp/images", desc: "上传图片（dataUrl）", body: { dataUrl: PNG_1X1, name: "示例.png" }, response: "{id,name,folderId,mimeType,...}", examples: [
    { label: "上传 1×1 PNG", params: { __body__: { dataUrl: PNG_1X1, name: "示例.png" } } }
  ]},
  { scope: "space", group: "图片资源", method: "GET", path: "/webgrp/image-folders", desc: "图片文件夹列表（含图片计数）", response: "[{id,name,imageCount}]", examples: [
    { label: "全部文件夹", params: {} }
  ]},
  { scope: "space", group: "图片资源", method: "POST", path: "/webgrp/image-folders", desc: "新建图片文件夹", body: { name: "新建文件夹" }, response: "{id,name}", examples: [
    { label: "新建「测试文件夹」", params: { __body__: { name: "测试文件夹" } } }
  ]},
  { scope: "space", group: "图片资源", method: "PUT", path: "/webgrp/image-folders/{folderId}", desc: "重命名图片文件夹", pathParams: [{ name: "folderId", desc: "文件夹 id" }], body: { name: "新名称" }, response: "{id,name}", examples: [
    { label: "重命名 root", params: { folderId: "root", __body__: { name: "根目录" } } }
  ]},
  { scope: "space", group: "图片资源", method: "DELETE", path: "/webgrp/image-folders/{folderId}", desc: "删除图片文件夹（默认文件夹不可删）", pathParams: [{ name: "folderId", desc: "文件夹 id" }], response: "{ok:true}", examples: [
    { label: "删除（root 会 400）", params: { folderId: "root" } }
  ]},
  { scope: "space", group: "图片资源", method: "GET", path: "/webgrp/images/{id}", desc: "下载图片二进制", pathParams: [{ name: "id", desc: "图片 id" }], response: "<二进制，content-type 按 mime>", examples: [
    { label: "先 GET /webgrp/images 取 id 再填入", params: { id: "" } }
  ]},
  { scope: "space", group: "图片资源", method: "DELETE", path: "/webgrp/images/{id}", desc: "删除图片（从清单摘除并删磁盘文件）", pathParams: [{ name: "id", desc: "图片 id" }], response: "{ok:true}", examples: [
    { label: "填一个不存在的 id（404）", params: { id: "no-such-image" } }
  ]},
  { scope: "space", group: "图片资源", method: "POST", path: "/webgrp/icon-library/import", desc: "从文档文件（DOCX/PPTX/XLSX/VSDX/WPS/DPS/ZIP）中提取图片素材，写入当前空间图片库", body: { dataUrl: "data:application/zip;base64,<文档压缩包>", name: "素材.docx", folderId: "root" }, response: "{ok:true,assets:[...],skippedCount}", examples: [
    { label: "空 body 会 400（缺少文档数据）", params: { __body__: {} } }
  ]},
  { scope: "space", group: "图片资源", method: "POST", path: "/webgrp/image-library/import", desc: "导入图标库打包文件（folders + assets 两个数组，按 id 覆盖同名项），落到当前空间图片库", body: { folders: [], assets: [] }, response: "{ok:true,importedCount,skippedCount,folders,assets}", examples: [
    { label: "空包会 400（无可恢复资源）", params: { __body__: { folders: [], assets: [] } } }
  ]},

  // ---- 方案域（内部读写）----
  { scope: "space", group: "方案（内部）", method: "GET", path: "/webgrp/schemes", desc: "方案树（每个方案节点含当前空间内唯一的 schemeId）", query: [{ name: "includeProjects", desc: "1 时含完整 project 数据" }], response: "{schemes:[{schemeId,name,updatedAt,projects,children}]}", examples: [
    { label: "方案树摘要", params: {} },
    { label: "含完整 project", params: { q_includeProjects: "1" } }
  ]},
  { scope: "space", group: "方案（内部）", method: "GET", path: "/webgrp/schemes/export", desc: "导出方案 ZIP；可用 schemeId 或 schemePath 定位；指定 template 时只导出该模板对应类型的模型", query: [{ name: "schemeId", desc: "方案编号；可单独或与 schemePath 同时提供，同时提供时必须一致" }, { name: "schemePath", desc: "encodeURIComponent(JSON.stringify(['方案A','子方案']))；可单独或与 schemeId 同时提供，同时必须一致" }, { name: "template", desc: "可选：国网E格式|主网实时库|配网实时库|台区实时库" }], response: "<application/zip 二进制>", examples: [
    { label: "导出「默认方案」", params: { q_schemePath: SP_DEFAULT } },
    { label: "导出子方案「1-1」", params: { q_schemePath: SP_SUB } },
    { label: "按 schemeId 导出「默认方案」", params: { q_schemeId: DEMO_SCHEME_ID } }
  ]},
  { scope: "space", group: "方案（内部）", method: "POST", path: "/webgrp/schemes/import", desc: "导入方案 ZIP（body 为二进制；导入的方案及子方案分配新编号）", query: [{ name: "parentPath", desc: "父方案路径；可单独或与 parentSchemeId 同时提供，同时提供时必须一致" }, { name: "parentSchemeId", desc: "父方案编号；可单独或与 parentPath 同时提供，同时提供时必须一致" }, { name: "fileName", desc: "文件名" }, { name: "mode", desc: "overwrite|check（默认 check）" }, { name: "targetName", desc: "目标方案名" }], body: "<binary zip>", response: "{ok,schemes,importedName,importedPath,schemeId,...}", examples: [
    { label: "check 模式预检（需上传 zip）", params: { q_parentPath: SP_DEFAULT, q_fileName: "导入方案.zip", q_mode: "check", q_targetName: "导入的方案", __body__: "<binary zip>" } },
    { label: "按父方案编号预检（需上传 zip）", params: { q_parentSchemeId: DEMO_SCHEME_ID, q_fileName: "导入方案.zip", q_mode: "check", q_targetName: "导入的方案", __body__: "<binary zip>" } }
  ]},
  { scope: "space", group: "方案（内部）", method: "PUT", path: "/webgrp/schemes", desc: "保存方案树", body: { schemes: [] }, response: "{ok:true,schemes,savedAt}", examples: [
    { label: "保存空方案树（会清空，慎用）", params: { __body__: { schemes: [] } } }
  ]},
  { scope: "space", group: "方案（内部）", method: "GET", path: "/webgrp/schemes/project", desc: "读取单个模型", query: [{ name: "schemePath", desc: "方案路径；可单独或与 schemeId 同时提供，同时提供时必须一致" }, { name: "schemeId", desc: "方案编号；可单独或与 schemePath 同时提供，同时提供时必须一致" }, { name: "name", desc: "模型名（或 projectName）" }], response: "{ok:true,project}", examples: [
    { label: "读「图元连接」", params: { q_schemePath: SP_DEFAULT, q_name: "图元连接" } },
    { label: "读「线路」", params: { q_schemePath: SP_DEFAULT, q_name: "线路" } },
    { label: "按 schemeId 读「线路」", params: { q_schemeId: DEMO_SCHEME_ID, q_name: "线路" } }
  ]},
  { scope: "space", group: "方案（内部）", method: "PUT", path: "/webgrp/schemes/project", desc: "保存模型；至少提供一个 schemePath 或 schemeId；同时提供时必须一致", body: { schemePath: ["默认方案"], schemeId: DEMO_SCHEME_ID, name: "模型1", project: {} }, response: "{ok:true,project,savedAt}", examples: [
    { label: "保存空模型到「默认方案/新模型」", params: { __body__: { schemePath: ["默认方案"], name: "新模型", project: { canvasWidth: 1920, canvasHeight: 1024, nodes: [], edges: [] } } } },
    { label: "按 schemeId 保存模型", params: { __body__: { schemeId: DEMO_SCHEME_ID, name: "编号示例模型", project: { canvasWidth: 1920, canvasHeight: 1024, nodes: [], edges: [] } } } }
  ]},
  { scope: "space", group: "方案（内部）", method: "DELETE", path: "/webgrp/schemes/project", desc: "删除模型；至少提供一个 schemePath 或 schemeId；同时提供时必须一致", body: { schemePath: ["默认方案"], schemeId: DEMO_SCHEME_ID, name: "模型1" }, response: "{ok:true,savedAt}", examples: [
    { label: "删除「未命名模型」", params: { __body__: { schemePath: ["默认方案"], name: "未命名模型" } } },
    { label: "按 schemeId 删除「线路」", params: { __body__: { schemeId: DEMO_SCHEME_ID, name: "线路" } } }
  ]},
  { scope: "space", group: "方案（内部）", method: "PUT", path: "/webgrp/schemes/scheme", desc: "保存方案目录；新建时仅需 schemePath，重命名或移动时用 schemeId 标识来源、schemePath 表示目标位置", body: { schemePath: ["默认方案"], schemeId: DEMO_SCHEME_ID, previousSchemePath: ["默认方案"] }, response: "{ok:true,schemeId,savedAt}", examples: [
    { label: "保存方案目录「默认方案」", params: { __body__: { schemePath: ["默认方案"] } } },
    { label: "按 schemeId 更新方案目录", params: { __body__: { schemeId: DEMO_SCHEME_ID, schemePath: ["默认方案"], previousSchemePath: ["默认方案"] } } }
  ]},
  { scope: "space", group: "方案（内部）", method: "DELETE", path: "/webgrp/schemes/scheme", desc: "删除方案目录，支持 schemeId 或 schemePath", body: { schemePath: ["方案A"], schemeId: DEMO_SCHEME_ID }, response: "{ok:true,savedAt}", examples: [
    { label: "删除子方案「1-1」", params: { __body__: { schemePath: ["默认方案", "1-1"] } } },
    { label: "按 schemeId 删除方案", params: { __body__: { schemeId: DEMO_SCHEME_ID } } }
  ]},

  // ---- 配置域 ----
  { scope: "space", group: "配置", method: "GET", path: "/webgrp/color-config", desc: "颜色配置", response: "{ok:true,...colorConfig}", examples: [
    { label: "当前颜色配置", params: {} }
  ]},
  { scope: "space", group: "配置", method: "PUT", path: "/webgrp/color-config", desc: "保存颜色配置与画布主题", body: { colorDisplayMode: "energy", colorPalette: {}, canvasThemeMode: "custom", customTheme: { background: "#192586", colorPalette: {} } }, response: "{ok:true,...colorConfig}", examples: [
    { label: "设为默认配色", params: { __body__: { colorDisplayMode: "energy", colorPalette: {}, canvasThemeMode: "light", customTheme: { background: "#192586", colorPalette: {} } } } }
  ]},
  { scope: "space", group: "配置", method: "GET", path: "/webgrp/measurement-config", desc: "量测配置", response: "{ok:true,groupDefaults,measurementTypes,deviceProfiles}", examples: [
    { label: "当前量测配置", params: {} }
  ]},
  { scope: "space", group: "配置", method: "PUT", path: "/webgrp/measurement-config", desc: "保存量测配置", body: { groupDefaults: { backgroundColor: "transparent", borderColor: "#64748b", borderStyle: "none", borderWidth: 0 }, measurementTypes: [], deviceProfiles: [] }, response: "{ok:true,...measurementConfig}", examples: [
    { label: "清空量测配置", params: { __body__: { groupDefaults: { backgroundColor: "transparent", borderColor: "#64748b", borderStyle: "none", borderWidth: 0 }, measurementTypes: [], deviceProfiles: [] } } }
  ]},
  { scope: "space", group: "配置", method: "GET", path: "/webgrp/device-library", desc: "图元库配置", response: "{ok:true,...deviceLibrary}", examples: [
    { label: "当前图元库配置", params: {} }
  ]},
  { scope: "space", group: "配置", method: "PUT", path: "/webgrp/device-library", desc: "保存图元库配置", body: { customComponentLibraries: [], customCategoryLibraries: [] }, response: "{ok:true,...deviceLibrary}", examples: [
    { label: "清空自定义图元", params: { __body__: { customComponentLibraries: [], customCategoryLibraries: [], customDeviceTemplates: [], customGraphTemplates: [], customGraphTemplateTypes: [], deviceDefinitionOverrides: {} } } }
  ]},
  { scope: "global", group: "平台配置", method: "GET", path: "/webgrp/interface-customization", desc: "读取界面定制配置（先加载根目录 ui-customization.config.base.json，再加载当前全局或项目 ui-customization.config.json）", response: "{exists,schemaVersion,buttons,modules,deviceLibrary}", examples: [
    { label: "当前界面定制配置", params: {} }
  ]},
  { scope: "global", group: "平台配置", method: "PUT", path: "/webgrp/interface-customization", desc: "保存当前全局或项目界面定制配置", body: { schemaVersion: 1, buttons: {}, modules: {}, deviceLibrary: {} }, response: "{ok:true,schemaVersion,buttons,modules,deviceLibrary,savedAt}", examples: [
    { label: "恢复全显示", params: { __body__: { schemaVersion: 1, buttons: {}, modules: {} } } }
  ]},
  // ---- 全局线路域 ----
  // 错误形状与其余端点不同：这里是 {error: "中文串"}，不是 v1 的 {error:{code,message}}。
  { scope: "space", group: "全局线路", method: "GET", path: "/webgrp/global-lines", desc: "全局线路登记表（跨模型共享的线路身份与落点）", response: "{ok:true,records:[...]}", examples: [
    { label: "当前空间的全局线路列表", params: {} }
  ]},
  { scope: "space", group: "全局线路", method: "POST", path: "/webgrp/global-lines/attach", desc: "把一条线路登记为全局线路（仅交流/直流线路设备）", body: { lineId: "", nodeId: "", modelType: "厂站" }, response: "{ok:true,record:{...}}", examples: [
    { label: "空 body → 400（仅支持交流或直流线路进入全局线路表）", params: { __body__: {} } }
  ]},
  { scope: "space", group: "全局线路", method: "POST", path: "/webgrp/global-lines/detach", desc: "解除一条线路的全局登记", body: { lineId: "" }, response: "{ok:true,record:{...}}", examples: [
    { label: "不存在的 lineId → 404", params: { __body__: { lineId: "no-such-line" } } }
  ]},
  { scope: "space", group: "全局线路", method: "PUT", path: "/webgrp/global-lines/record", desc: "更新全局线路登记（如落点变化）", body: { lineId: "" }, response: "{ok:true,record:{...}}", examples: [
    { label: "不存在的 lineId → 404", params: { __body__: { lineId: "no-such-line" } } }
  ]},
  { scope: "space", group: "全局线路", method: "DELETE", path: "/webgrp/global-lines/record", desc: "删除已无端点引用的全局线路登记", body: { lineId: "" }, response: "{ok:true,record:{...}}", examples: [
    { label: "不存在的 lineId → 404", params: { __body__: { lineId: "no-such-line" } } }
  ]},
  { scope: "space", group: "全局线路", method: "POST", path: "/webgrp/global-lines/sync-project", desc: "按模型全量重建该空间的全局线路登记表（以模型拓扑为准）", body: { project: { nodes: [], edges: [] } }, response: "{ok:true,project,storageProject,nodes,assignments,records}", examples: [
    { label: "空模型 → 登记表清空并回显", params: { __body__: { project: { nodes: [], edges: [] } } } }
  ]},
  // ---- 图元 Symbol 导出域 ----
  // 错误形状：{error:{code,message}}，code ∈ invalid-request / template-not-found / empty-symbol。
  { scope: "space", group: "图元导出", method: "GET", path: "/webgrp/symbol-export-schemes", desc: "读取图元导出方案（分组/编号/视图框等预设）", response: "{exists,schemaVersion,schemes:[...]}", examples: [
    { label: "未配置过时 exists=false", params: {} }
  ]},
  { scope: "space", group: "图元导出", method: "PUT", path: "/webgrp/symbol-export-schemes", desc: "保存图元导出方案", body: { schemaVersion: 1, schemes: [] }, response: "{ok:true,schemaVersion,schemes}", examples: [
    { label: "写成空方案列表", params: { __body__: { schemaVersion: 1, schemes: [] } } }
  ]},
  { scope: "space", group: "图元导出", method: "POST", path: "/webgrp/symbol-export", desc: "导出选中图元为「合并集合件」SVG（只含 style 与 defs/symbol）", body: { kinds: [] }, response: "{ok:true,svg,symbolCount,exportedKinds,skippedKinds,missingKinds,fileName}", examples: [
    { label: "空 kinds → 400 invalid-request（至少选一个）", params: { __body__: { kinds: [] } } }
  ]},
  { scope: "space", group: "图元导出", method: "POST", path: "/webgrp/symbol-export-standalone", desc: "导出选中图元为「每图元一个自包含 SVG」的 ZIP", body: { kinds: [] }, response: "<application/zip>，响应头 x-symbol-export-file-count 为文件数", examples: [
    { label: "空 kinds → 400 invalid-request（至少选一个）", params: { __body__: { kinds: [] } } }
  ]},

  // ---- v1 方案域（第三方只读）----
  { scope: "space", group: "v1 方案域", method: "GET", path: "/webgrp/v1/schemes", desc: "统一方案读取入口；view=summary|hierarchy|models，默认 summary", query: [{ name: "view", desc: "可选：summary（默认）| hierarchy | models" }, { name: "includeProjects", desc: "仅 view=summary：1 时含完整 project" }, { name: "schemePath", desc: "仅 view=models：方案路径" }, { name: "schemeId", desc: "仅 view=models：方案编号" }], response: "按 view 返回方案摘要、层级树或模型列表", examples: [
    { label: "方案树摘要", params: {} },
    { label: "含完整 project", params: { q_includeProjects: "1" } },
    { label: "层级树", params: { q_view: "hierarchy" } },
    { label: "「默认方案」下模型", params: { q_view: "models", q_schemePath: SP_DEFAULT } },
    { label: "子方案「1-1」下模型", params: { q_view: "models", q_schemePath: SP_SUB } },
    { label: "按 schemeId 列「默认方案」下模型", params: { q_view: "models", q_schemeId: DEMO_SCHEME_ID } }
  ]},  { scope: "space", group: "v1 方案域", method: "GET", path: "/webgrp/v1/schemes/export", desc: "导出方案 ZIP；可用 schemeId 或 schemePath 定位；指定 template 时只导出该模板对应类型的模型", query: [{ name: "schemePath", desc: "方案路径；可单独或与 schemeId 同时提供，同时提供时必须一致" }, { name: "schemeId", desc: "当前空间内唯一的方案编号；可单独或与 schemePath 同时提供，同时提供时必须一致" }, { name: "template", desc: "可选：国网E格式|主网实时库|配网实时库|台区实时库" }], response: "<application/zip 二进制>", examples: [
    { label: "导出「默认方案」", params: { q_schemePath: SP_DEFAULT } },
    { label: "按 schemeId 导出「默认方案」", params: { q_schemeId: DEMO_SCHEME_ID } }
  ]},
  { scope: "space", group: "v1 空间派生导出", method: "GET", path: "/webgrp/v1/spaces/export-artifacts", desc: "导出当前空间全部模型的 E/SVG ZIP；eMode=per-model 时每模型一个 E，merged 时根目录额外生成 space.e", query: [
    { name: "eMode", desc: "可选，per-model（默认）| merged" },
    { name: "template", desc: "可选：国网E格式|主网实时库|配网实时库|台区实时库；同时按类型筛选模型" }
  ], response: "<application/zip 二进制>", examples: [
    { label: "每模型 E + SVG", params: { q_eMode: "per-model" } },
    { label: "合并 space.e + 每模型 SVG", params: { q_eMode: "merged" } }
  ]},
  { scope: "space", group: "v1 方案域", method: "GET", path: "/webgrp/v1/schemes/model/export", desc: "兼容单模型原始导出；新调用推荐 /webgrp/v1/models/export", query: [{ name: "format", desc: "json|svg|e-file|cim-xml" }, { name: "schemePath", desc: "方案路径" }, { name: "schemeId", desc: "方案编号" }, { name: "name", desc: "模型名" }, { name: "colorMode", desc: "仅作用于 SVG：energy（默认）|voltage" }, { name: "labelsVisible", desc: "仅作用于 SVG：全局设备标识显隐（1/0，默认 1）" }, { name: "measurementsVisible", desc: "仅作用于 SVG：全局设备量测显隐（1/0，默认 1）" }, { name: "themeMode", desc: "仅作用于 SVG：light（默认）|dark|custom" }, { name: "encoding", desc: "SVG/E 文件编码" }], response: "按 format 返回原始 JSON/SVG/E/CIM 响应", examples: [
    { label: "兼容读取模型 JSON", params: { q_format: "json", q_schemePath: SP_DEFAULT, q_name: "线路" } },
    { label: "兼容读取模型 SVG", params: { q_format: "svg", q_schemePath: SP_DEFAULT, q_name: "线路" } },
    { label: "兼容读取模型 E", params: { q_format: "e-file", q_schemePath: SP_DEFAULT, q_name: "线路" } },
    { label: "兼容读取模型 CIM/XML", params: { q_format: "cim-xml", q_schemePath: SP_DEFAULT, q_name: "线路" } }
  ]},
  { scope: "space", group: "v1 方案域", method: "GET", path: "/webgrp/v1/models/export", desc: "按空间、方案或模型范围批量返回 JSON/SVG/CIM/E 文件；产物以请求编码编码后 Base64 返回，支持模板筛选、按 modelType 合并 E 和关联模型扩展", query: [
    { name: "scope", desc: "可选：space（默认）| scheme | model" },
    { name: "schemePath", desc: "scope=scheme/model 时的方案路径 JSON 字符串" },
    { name: "schemeId", desc: "scope=scheme/model 时的正整数方案编号" },
    { name: "modelId", desc: "scope=model 时的正整数模型 idx" },
    { name: "name", desc: "scope=model 且使用方案选择器时的模型名" },
    { name: "includeDescendants", desc: "scope=scheme 是否包含子方案，默认 true" },
    { name: "formats", desc: "逗号分隔：json,svg,cim,e；默认全部" },
    { name: "encoding", desc: "utf-8 或 gbk，默认 utf-8；产物字节按此编码，外层 JSON 仍为 UTF-8" },
    { name: "template", desc: "仅作用于 E：国网E格式|主网实时库|配网实时库|台区实时库" },
    { name: "mergeE", desc: "true 时按 modelType 返回独立合并 E 产物" },
    { name: "includeAssociatedModels", desc: "true 时递归导出 model_id 和全局线路关联模型" },
    { name: "colorMode", desc: "仅作用于 SVG：energy|voltage" },
    { name: "strict", desc: "仅作用于 CIM：true 时严格检查关键参数" }
  ], response: "{ok:true,data:{selectedModelCount,expandedModelCount,modelCount,models,mergedE,warnings}}，输入模型累计超过 512MB 或原始产物累计超过 256MB 返回 413 payload-too-large", examples: [
    { label: "空间范围 JSON", params: { q_scope: "space", q_formats: "json" } },
    { label: "方案范围（含子方案）", params: { q_scope: "scheme", q_schemePath: SP_DEFAULT, q_formats: "json" } },
    { label: "模型范围全部格式", params: { q_scope: "model", q_modelId: 1, q_formats: "json,svg,cim,e" } },
    { label: "模型范围 GBK JSON", params: { q_scope: "model", q_modelId: 1, q_formats: "json", q_encoding: "gbk" } },
    { label: "模型范围配网模板 E", params: { q_scope: "model", q_modelId: 1, q_formats: "e", q_template: "配网实时库" } },
    { label: "空间范围按类型合并 E", params: { q_scope: "space", q_formats: "e", q_mergeE: "true" } },
    { label: "模型范围同步关联模型", params: { q_scope: "model", q_modelId: 1, q_formats: "json", q_includeAssociatedModels: "true" } }
  ]},
  { scope: "space", group: "v1 方案域", method: "POST", path: "/webgrp/v1/schemes/model/export", desc: "统一已保存模型 E 文件自定义模板入口；固定 format=e-file，模板文本放在请求体", query: [{ name: "format", desc: "必填且只能是 e-file" }, { name: "schemePath", desc: "方案路径；可单独或与 schemeId 同时提供，同时提供时必须一致" }, { name: "schemeId", desc: "当前空间内唯一的方案编号；可单独或与 schemePath 同时提供，同时提供时必须一致" }, { name: "name", desc: "模型名" }, { name: "encoding", desc: "可选，gbk（默认）|utf-8" }], body: { templateText: "<ACLoad>\ndev_type=ACLoad\nname=名称\n</ACLoad>" }, response: "<text/plain GBK 二进制>", examples: [
    { label: "按自定义模板文本生成", params: { q_format: "e-file", q_schemePath: SP_DEFAULT, q_name: "线路", __body__: { templateText: "<ACLoad>\ndev_type=ACLoad\nname=名称\n</ACLoad>" } } }
  ]},
  { scope: "space", group: "v1 方案域", method: "POST", path: "/webgrp/v1/schemes/model/send", desc: "把已保存模型按所选格式 POST 到目标 URL（后端代理转发，multipart/form-data）；可用 modelId，或 schemeId/schemePath + name；可选 templateName 指定 E 文件模板。⚠ 空间读 + 对外副作用：读侧按空间解析，但出站目标是调用方给定的 url，不受空间约束。它虽归 scope: space，却是全仓唯一能把空间内数据主动推送到任意外部 URL 的端点 —— 无来源时按既定策略回退 default，一次忘带空间标识的调用会把默认空间的模型发出去，且不可撤回。", query: [{ name: "modelId", desc: "模型稳定序号 idx（推荐，与方案选择器解耦）" }, { name: "schemePath", desc: "方案路径；可单独或与 schemeId 同时提供，同时提供时必须一致" }, { name: "schemeId", desc: "当前空间内唯一的方案编号；可单独或与 schemePath 同时提供，同时提供时必须一致" }, { name: "name", desc: "模型名（modelId 或方案选择器的替代定位参数）" }], body: { url: RECEIVE_URL, files: [{ kind: "e", encoding: "gbk" }, { kind: "json", encoding: "utf-8" }], templateName: "国网E格式（可选，仅作用于 E 文件）" }, response: "{ok:true,data:{url,status,elapsedMs,templateName,files:[{kind,field,filename,encoding,bytes}]}}", examples: [
    { label: "按 modelId 发送 E + JSON 到本服务接收端（kind: e|json|svg|cim，encoding: gbk|utf-8）", params: { q_modelId: 1, __body__: { url: RECEIVE_URL, files: [{ kind: "e", encoding: "gbk" }, { kind: "json", encoding: "utf-8" }] } } },
    { label: "指定 E 文件模板（配网实时库 —— 「线路」是馈线模型；国网E格式/主网实时库限厂站、台区实时库限台区）", params: { q_modelId: 1, __body__: { url: RECEIVE_URL, files: [{ kind: "e", encoding: "gbk" }], templateName: "配网实时库" } } },
    { label: "按 schemePath + name 发送（兼容旧调用）", params: { q_schemePath: SP_DEFAULT, q_name: "线路", __body__: { url: RECEIVE_URL, files: [{ kind: "e", encoding: "gbk" }, { kind: "json", encoding: "utf-8" }] } } },
    { label: "按 schemeId + name 发送", params: { q_schemeId: DEMO_SCHEME_ID, q_name: "线路", __body__: { url: RECEIVE_URL, files: [{ kind: "json", encoding: "utf-8" }] } } }
  ]},
  // 联调接收端：把「发送模型」的 url 指向这里即可自测发送闭环，再 GET 回看收到的内容
  { scope: "global", group: "v1 方案域", method: "POST", path: "/webgrp/v1/receive", desc: `联调接收端：把「发送模型」的目标 URL 填 ${RECEIVE_URL}，发送后 GET 本端点即可看到收到的字段/文件名/字节数与内容回显（multipart/form-data 与原始 body 都收，内存留最近 5 次，不落盘）`, body: { model_id: "7", model_name: "厂站模型", note: "任意字段" }, response: "{ok:true,data:{received:{receivedAt,contentType,totalBytes,fields:[{name,kind,filename,contentType,bytes,text|preview}]},kept}}", examples: [
    { label: "收一次 JSON（multipart/form-data 同理）", params: { __body__: { model_id: "7", model_name: "厂站模型" } } }
  ]},
  { scope: "global", group: "v1 方案域", method: "GET", path: "/webgrp/v1/receive", desc: "回看最近一次接收结果（无记录时 latest 为 null）", response: "{ok:true,data:{latest,count,receivedAtList}}", examples: [
    { label: "最近一次", params: {} }
  ]},
  { scope: "global", group: "v1 方案域", method: "DELETE", path: "/webgrp/v1/receive", desc: "清空接收记录（便于重复联调）", response: "{ok:true,data:{cleared}}", examples: [
    { label: "清空", params: {} }
  ]},

  // ---- v1 图元库域（第三方只读）----
  { scope: "space", group: "v1 图元库域", method: "GET", path: "/webgrp/v1/library", desc: "统一图元库入口；part=all 返回聚合，或按 part 读取单个分片", query: [{ name: "part", desc: "可选：all|categories|devices|measurements|device-definitions|templates" }], response: "按 part 返回图元库聚合或分片", examples: [
    { label: "聚合全量", params: {} },
    { label: "分类树", params: { q_part: "categories" } },
    { label: "图元信息", params: { q_part: "devices" } },
    { label: "量测定义", params: { q_part: "measurements" } },
    { label: "图元定义", params: { q_part: "device-definitions" } },
    { label: "模板库", params: { q_part: "templates" } }
  ]},

  // ---- v1 运行时态域（经 WS 拉前端，需前端在线）----
  { scope: "session", group: "v1 运行时态", method: "GET", path: "/webgrp/v1/runtime/clients", desc: "在线客户端列表（server 直返；条目带 workspaceId，标明该客户端注册时所属空间）", response: "{ok:true,data:{clients:[{clientId,role,lastActiveAt,workspaceId}]}}", examples: [
    { label: "在线客户端（无前端在线时为空）", params: {} }
  ]},
  { scope: "session", group: "v1 运行时态", method: "GET", path: "/webgrp/v1/runtime/model", desc: "当前打开模型定位（含统一数字 schemeId）", query: [{ name: "clientId", desc: "可选，不传取最近活跃" }], response: "{ok:true,data:{modelName,modelId,schemeId,schemePath,updatedAt}}", examples: [
    { label: "默认客户端（需前端在线）", params: {} }
  ]},
  { scope: "session", group: "v1 运行时态", method: "GET", path: "/webgrp/v1/runtime/devices", desc: "当前模型设备清单", query: [{ name: "clientId", desc: "可选" }], response: "{ok:true,data:{nodes,edges}}", examples: [
    { label: "默认客户端设备清单", params: {} }
  ]},
  { scope: "session", group: "v1 运行时态", method: "GET", path: "/webgrp/v1/runtime/selection", desc: "当前选中设备", query: [{ name: "clientId", desc: "可选" }], response: "{ok:true,data:{selectedNodeIds,selectedNode}}", examples: [
    { label: "当前选中", params: {} }
  ]},
  { scope: "session", group: "v1 运行时态", method: "GET", path: "/webgrp/v1/runtime/tabs", desc: "三 tab 聚合（snapshot）", query: [{ name: "clientId", desc: "可选" }], response: "{ok:true,data:{model,devices,selection,tabs}}", examples: [
    { label: "三 tab 聚合", params: {} }
  ]},
  { scope: "session", group: "v1 运行时态", method: "GET", path: "/webgrp/v1/runtime/tabs/{tab}", desc: "单 tab 内容", pathParams: [{ name: "tab", desc: "model|tree|graph" }], query: [{ name: "clientId", desc: "可选" }], response: "{ok:true,data:{tab,title,rows?,tree?,subView?,deviceParams?}}", examples: [
    { label: "基础 tab (model)", params: { tab: "model" } },
    { label: "图元树 tab (tree)", params: { tab: "tree" } },
    { label: "图元 tab (graph)", params: { tab: "graph" } }
  ]},
  { scope: "session", group: "v1 运行时态", method: "GET", path: "/webgrp/v1/runtime/screenshot", desc: "画布 PNG 截图", query: [{ name: "width", desc: "可选，正数" }, { name: "height", desc: "可选，正数" }, { name: "clientId", desc: "可选" }], response: "<image/png 二进制>", examples: [
    { label: "默认尺寸截图", params: {} },
    { label: "800×600 截图", params: { q_width: "800", q_height: "600" } }
  ]},
  { scope: "session", group: "v1 运行时态", method: "GET", path: "/webgrp/v1/runtime/export", desc: "统一运行时导出入口；format=svg|e-file，纯后台计算不改变前端状态", query: [{ name: "format", desc: "必填，svg|e-file" }, { name: "template", desc: "仅 format=e-file：可选预定义模板名" }, { name: "clientId", desc: "可选" }], response: "按 format 返回 SVG 或 E 文件（attachment）", examples: [
    { label: "画布 SVG", params: { q_format: "svg" } },
    { label: "E 文件（前端当前模板状态）", params: { q_format: "e-file" } },
    { label: "E 文件（按「配网实时库」模板生成）", params: { q_format: "e-file", q_template: "配网实时库" } }
  ]},
  { scope: "session", group: "v1 运行时态", method: "POST", path: "/webgrp/v1/runtime/export", desc: "统一运行时 E 文件自定义模板入口；固定 format=e-file，模板文本放在请求体", query: [{ name: "format", desc: "必填且只能是 e-file" }, { name: "clientId", desc: "可选" }], body: { templateText: "<ACLoad>...</ACLoad>", templateName: "自定义模板A" }, response: "<text/plain，attachment>", examples: [
    { label: "按自定义模板文本生成", params: { q_format: "e-file", __body__: { templateText: "<ACLoad>\ndev_type=ACLoad\nname=名称\n</ACLoad>", templateName: "" } } }
  ]},

  { scope: "session", group: "v1 运行时态", method: "GET", path: "/webgrp/v1/runtime/dom", desc: "当前前端页面的整体 DOM 结构（format=outline 元素树 / html 整页标记）", query: [{ name: "format", desc: "可选，outline（默认，元素树）| html（整页 outerHTML）" }, { name: "maxDepth", desc: "可选，outline 深度上限（默认 6）" }, { name: "maxNodes", desc: "可选，outline 节点数上限（默认 800）" }, { name: "maxChars", desc: "可选，html 字符上限（默认 200000）" }, { name: "clientId", desc: "可选" }], response: "{ok:true,data:{format,title,url,root|html,nodeCount,truncated}}", examples: [
    { label: "元素树（默认 outline）", params: {} },
    { label: "整页 HTML（截断到 20000 字符）", params: { q_format: "html", q_maxChars: "20000" } }
  ]},

  // ---- v1 拓扑检查与修复 ----
  { scope: "space", group: "v1 拓扑操作", method: "POST", path: "/webgrp/v1/topology", desc: "统一拓扑入口；请求体 action=check|repair，target=current 检查在线页面，target=saved 检查或修复已保存模型；可能触发该空间全局线路登记表首次初始化与存量迁移", query: [{ name: "clientId", desc: "可选，仅 target=current 时指定目标页面" }], body: { action: "check", target: "saved", schemePath: ["默认方案"], name: "__不存在的模型__" }, response: "{ok:true,data:{target,status,errors,warnings,corrections,modified,saved}}", examples: [
    { label: "检查不存在模型（404）", params: { __body__: { action: "check", target: "saved", schemePath: ["默认方案"], name: "__不存在的模型__" } } },
    { label: "按 schemeId 检查不存在模型（404）", params: { __body__: { action: "check", target: "saved", schemeId: DEMO_SCHEME_ID, name: "__不存在的模型__" } } },
    { label: "检查当前页面（需页面在线）", params: { q_clientId: "swigger-test-client", __body__: { action: "check", target: "current" } } },
    { label: "修复不存在模型（404，不写入）", params: { __body__: { action: "repair", target: "saved", schemePath: ["默认方案"], name: "__不存在的模型__" } } },
    { label: "按 schemeId 修复不存在模型（404，不写入）", params: { __body__: { action: "repair", target: "saved", schemeId: DEMO_SCHEME_ID, name: "__不存在的模型__" } } }
  ]},

  // ---- v1 控制台域（经 WS 下发前端 __appScope，写操作 no-store）----
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/device/add", desc: "新增图元（经 WS 到前端，压 undo 栈不自动落盘）", query: [{ name: "clientId", desc: "可选" }], body: { kind: "busbar", x: 100, y: 200, attrs: { name: "母线1" } }, response: "{ok:true,data:{id}}", examples: [
    { label: "新增母排", params: { __body__: { kind: "busbar", x: 100, y: 200 } } },
    { label: "新增带 attrs override", params: { __body__: { kind: "busbar", x: 0, y: 0, attrs: { name: "自定义母线", rotation: 45 } } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/scheme/create", desc: "新建方案（经 WS 到前端，不压栈不落盘；parentSchemeId 使用数字方案 ID）", query: [{ name: "clientId", desc: "可选" }], body: { name: "新方案", parentSchemeId: DEMO_SCHEME_ID }, response: "{ok:true,data:{id,schemeId,name,path}}", examples: [
    { label: "新建顶级方案", params: { __body__: { name: "新方案" } } },
    { label: "新建子方案", params: { __body__: { name: "子方案", parentSchemeId: DEMO_SCHEME_ID } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/model/create", desc: "新建模型并立即落盘，由后台分配永久全局 idx；使用数字 schemeId 定位方案", query: [{ name: "clientId", desc: "可选" }], body: { name: "新模型", modelType: "厂站", schemeId: DEMO_SCHEME_ID }, response: "{ok:true,data:{id,name,schemeId,modelType,idx}}", examples: [
    { label: "新建到默认方案", params: { __body__: { name: "新模型", modelType: "厂站" } } },
    { label: "按 schemeId 新建到「默认方案」", params: { __body__: { name: "编号示例模型", modelType: "厂站", schemeId: DEMO_SCHEME_ID } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/devices/select", desc: "选中图元（set/add/toggle 三模式，自动过滤不存在的 id）", query: [{ name: "clientId", desc: "可选" }], body: { ids: ["n1", "n2"], mode: "set" }, response: "{ok:true,data:{selectedIds,validIds,invalidIds}}", examples: [
    { label: "替换选中", params: { __body__: { ids: ["n1", "n2"], mode: "set" } } },
    { label: "追加选中", params: { __body__: { ids: ["n3"], mode: "add" } } },
    { label: "切换选中", params: { __body__: { ids: ["n1"], mode: "toggle" } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/devices/group", desc: "组合当前选中图元（至少 2 个，压 undo 栈）", query: [{ name: "clientId", desc: "可选" }], body: {}, response: "{ok:true,data:{groupId,name}}", examples: [
    { label: "组合当前选中", params: { __body__: {} } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/device/delete", desc: "删除图元（ids 缺省取当前选中，压 undo 栈）", query: [{ name: "clientId", desc: "可选" }], body: { ids: ["n1"] }, response: "{ok:true,data:{deletedIds}}", examples: [
    { label: "删除指定图元", params: { __body__: { ids: ["n1", "n2"] } } },
    { label: "删除当前选中", params: { __body__: {} } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/device/property/update", desc: "修改图元属性（graphic/model 合并，measurement 暂未实现，压 undo 栈）", query: [{ name: "clientId", desc: "可选" }], body: { id: "n1", category: "graphic", patch: { rotation: 90 } }, response: "{ok:true,data:{id,category,patched}}", examples: [
    { label: "修改图形属性", params: { __body__: { id: "n1", category: "graphic", patch: { rotation: 90, x: 200 } } } },
    { label: "修改模型参数", params: { __body__: { id: "n1", category: "model", patch: { params: { rating: 100 } } } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/save", desc: "显式落盘（currentModel 保存当前模型，schemeTree 保存方案树，不压栈）", query: [{ name: "clientId", desc: "可选" }], body: { scope: "currentModel" }, response: "{ok:true,data:{saved:true,scope}}", examples: [
    { label: "保存当前模型", params: { __body__: { scope: "currentModel" } } },
    { label: "保存方案树", params: { __body__: { scope: "schemeTree" } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/template/saveFromSelection", desc: "从选中组合保存为模板（自动推导端子+图标，不经草稿对话框）", query: [{ name: "clientId", desc: "可选" }], body: { name: "新模板", componentLibrary: "custom_device" }, response: "{ok:true,data:{templateKind}}", examples: [
    { label: "保存选中组合为模板", params: { __body__: { name: "组合模板", componentLibrary: "combined_device" } } },
    { label: "指定类别库", params: { __body__: { name: "直流模板", componentLibrary: "dc_device", categoryLibraryName: "直流设备" } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/e-device-definition/export", desc: "导出图元 E 文件定义文本（按类分组，含内置+自定义元件）", query: [{ name: "clientId", desc: "可选" }], body: {}, response: "{ok:true,data:{filename,text,mime}}", examples: [
    { label: "导出 E 文件定义", params: { __body__: {} } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/e-device-definition/import", desc: "导入 E 文件定义（校验匹配，不实际写入；返回 matched/skipped）", query: [{ name: "clientId", desc: "可选" }], body: { text: "<ACLoad ...>...</ACLoad>" }, response: "{ok:true,data:{matched,skipped,matchedCount,skippedCount}}", examples: [
    { label: "导入 E 文件定义（校验匹配）", params: { __body__: { text: "<ACLoad 中文名=\"交流负荷\" 类别库=\"交流设备\">\n@idx name\n//序号 名称\n</ACLoad>" } } }
  ]},
  // 切空间 / 切模型：改「当前打开的是哪个工作空间 / 模型」。
  // 两条都要求「无未保存修改」（有则 400，不弹模态框）。切空间会硬重载页面，
  // 故回执 scheduled=true 只表示「已排期」。
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/space/switch", desc: "切换工作空间（前端随后 clear caches → 写 Cookie → 硬重载；回执 scheduled=true 表示已排期）", query: [{ name: "clientId", desc: "可选" }], body: { spaceId: "default" }, response: "{ok:true,data:{scheduled,spaceId,spaceName}}", examples: [
    { label: "切到默认空间", params: { __body__: { spaceId: "default" } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/model/switch", desc: "切换当前打开的模型（支持 modelId、modelKey、schemeId+name、schemePath+name；无未保存修改才放行）", query: [{ name: "clientId", desc: "可选" }], body: { modelId: 1 }, response: "{ok:true,data:{alreadyOpen,modelId,name,schemeId,schemePath}}", examples: [
    { label: "按稳定序号 idx 切换", params: { __body__: { modelId: 1 } } },
    { label: "按方案路径 + 模型名切换", params: { __body__: { schemePath: ["默认方案"], name: "未命名模型" } } },
    { label: "按 schemeId + 模型名切换", params: { __body__: { schemeId: DEMO_SCHEME_ID, name: "线路" } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/edge/connect", desc: "在画布上连接两个图元的指定端子（含电压继承与正交路由校验，压 undo 栈）", query: [{ name: "clientId", desc: "可选" }], body: { sourceId: "n1", targetId: "n2", sourceTerminalId: "t1", targetTerminalId: "t1" }, response: "{ok:true,data:{edgeId,sourceId,sourceTerminalId,targetId,targetTerminalId}}", examples: [
    { label: "连接两台图元", params: { __body__: { sourceId: "n1", targetId: "n2", sourceTerminalId: "t1", targetTerminalId: "t1" } } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/edge/disconnect", desc: "删除画布上指定（或当前选中）的连接线（压 undo 栈）", query: [{ name: "clientId", desc: "可选" }], body: { ids: ["e1"] }, response: "{ok:true,data:{deletedEdgeIds}}", examples: [
    { label: "删除指定连接线", params: { __body__: { ids: ["e1"] } } },
    { label: "删除当前选中连接线", params: { __body__: {} } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/devices/ungroup", desc: "解散当前选中图元/连线所属的组合（压 undo 栈）", query: [{ name: "clientId", desc: "可选" }], body: {}, response: "{ok:true,data:{removedGroupIds}}", examples: [
    { label: "解散当前选中组合", params: { __body__: {} } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/history/undo", desc: "撤销画布上一步操作", query: [{ name: "clientId", desc: "可选" }], body: {}, response: "{ok:true,data:{performed,remainingUndoCount,remainingRedoCount}}", examples: [
    { label: "撤销一步", params: { __body__: {} } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/history/redo", desc: "重做画布上一步已撤销操作", query: [{ name: "clientId", desc: "可选" }], body: {}, response: "{ok:true,data:{performed,remainingUndoCount,remainingRedoCount}}", examples: [
    { label: "重做一步", params: { __body__: {} } }
  ]},
  { scope: "session", group: "控制台", method: "POST", path: "/webgrp/v1/control/canvas/arrange", desc: "整理画布图形与连线（autoAlign 自动对齐 / autoSpread 自动散开 / redrawRoutes 重绘连接线）", query: [{ name: "clientId", desc: "可选" }], body: { action: "redrawRoutes", scope: "all" }, response: "{ok:true,data:{action,scope,performed}}", examples: [
    { label: "自动对齐", params: { __body__: { action: "autoAlign" } } },
    { label: "自动散开", params: { __body__: { action: "autoSpread" } } },
    { label: "重绘全部连接线", params: { __body__: { action: "redrawRoutes", scope: "all" } } }
  ]},

  // ---- 平台管理（本机数据根迁移）----
  { scope: "host", group: "平台管理", method: "POST", path: "/webgrp/platform/data-dir", desc: "把当前数据根迁移到已存在且为空的新目录；复制校验、旧目录归档、配置更新和运行时切换全部成功后才返回 200，失败会回滚", body: { path: "D:/graph-modeling-data" }, response: "{ok:true,dataRoot,archivePath,savedAt}", examples: [
    { label: "目标不存在（400）", params: { __body__: { path: "__swigger_missing_data_dir__" } } }
  ]},

  // ---- 平台管理（本机数据根迁移）----
  { scope: "host", group: "平台管理", method: "POST", path: "/webgrp/platform/data-dir", desc: "把当前数据根迁移到已存在且为空的新目录；复制校验、旧目录归档、配置更新和运行时切换全部成功后才返回 200，失败会回滚", body: { path: "D:/graph-modeling-data" }, response: "{ok:true,dataRoot,archivePath,savedAt}", examples: [
    { label: "目标不存在（400）", params: { __body__: { path: "__swigger_missing_data_dir__" } } }
  ]},

  // ---- 空间管理（管理面，与「某一空间的数据」无关：派发层对 /spaces 短路，不注入空间上下文）----
  // 返回 /webgrp/* 内部域形态（非 /v1 信封）。示例刻意不依赖其它用例的前置状态：
  // PUT 指向尚未建出的空间（400），DELETE 指向 default（pinned，400）。
  { scope: "global", group: "空间管理", method: "GET", path: "/webgrp/spaces", desc: "空间列表与当前生效空间；首次初始化前返回 setupRequired=true 且不刷新 lastAccessAt", response: "{spaces:[{id,name,pinned,createdAt,lastAccessAt}],current,setupRequired?}", examples: [
    { label: "全部空间", params: {} }
  ]},
  { scope: "global", group: "空间管理", method: "POST", path: "/webgrp/spaces/initialize", desc: "首次启动初始化固定 id=default 的空间；名称默认「默认空间」、允许改名，可选 owner；重复调用幂等返回现有 default", body: { name: "默认空间", owner: "可选的 qiankun 用户名" }, response: "{id:\"default\",name,pinned:true,createdAt,owner?}", examples: [
    { label: "初始化或读取 default", params: { __body__: { name: "默认空间" } } }
  ]},
  { scope: "global", group: "空间管理", method: "POST", path: "/webgrp/spaces", desc: "新建普通空间（名称 → id；首次初始化前返回 409 SPACE_NOT_INITIALIZED；名称重复返回 409 SPACE_NAME_DUPLICATE + 冲突者 name/conflictId）", body: { name: "示例空间" }, response: "{id,name,pinned,createdAt}", examples: [
    { label: "新建「示例空间」", params: { __body__: { name: "示例空间" } } }
  ]},
  { scope: "global", group: "空间管理", method: "PUT", path: "/webgrp/spaces", desc: "空间改名（只改显示名，绝不 rename 目录；id 不是 name，须填空间 id；default 允许改名；撞上别的空间名 → 409）", body: { id: "示例空间", name: "新名" }, response: "{ok:true}", examples: [
    { label: "改名不存在的空间（400）", params: { __body__: { id: "示例空间", name: "新名" } } }
  ]},
  { scope: "global", group: "空间管理", method: "DELETE", path: "/webgrp/spaces", desc: "删除空间（登记退休 → 驱逐在线客户端 → 目录移入 trash-spaces；default 不可删）", body: { id: "default" }, response: "{ok:true}", examples: [
    { label: "删除 default（400 pinned）", params: { __body__: { id: "default" } } }
  ]},
  // 这两个与上面四条不同：**不**在派发层短路，走正常空间解析（带未知空间标识会被 400 拦下），
  // 故 scope 记 "space" 而不是 "global"（global 的含义里明确含「不因空间标识未知被拒」）。
  { scope: "space", group: "空间管理", method: "GET", path: "/webgrp/spaces/export", desc: "导出当前空间为 ZIP（原样打包，不含 schemes/trash；顶层目录名 = 空间名，含 space.json 元信息）", response: "<application/zip 二进制>", examples: [
    { label: "导出当前空间", params: {} }
  ]},
  { scope: "space", group: "空间管理", method: "POST", path: "/webgrp/spaces/import", desc: "导入空间 ZIP（body 为二进制；**一律新建空间**、不落在当前空间；包内名撞车 → 409 + 冲突者 name/conflictId，再由调用方带 mode 重发；解包失败回滚不落半成品）", query: [
    { name: "mode", desc: "缺省 = 仅新建（撞车即 409）；overwrite = 先删同名空间（目录进 trash-spaces）再建；rename = 以 name 作空间名建" },
    { name: "name", desc: "mode=rename 时的空间名，须过与 POST /webgrp/spaces 同一条名字规则" }
  ], body: "<binary zip>", response: "{ok,space:{id,name},spaces,savedAt}", examples: [
    { label: "导入空间压缩包（需上传 zip）", params: { __body__: "<binary zip>" } }
  ]}
];

// 导出供测试复用（swigger.examples.test.mjs 遍历验证）
export const SWIGGER_ENDPOINTS = ENDPOINTS;

// ENDPOINTS 内路径以 /webgrp 为基，运行时按配置 apiPrefix 重写（默认 /webgrp 时为空操作）
for (const ep of ENDPOINTS) {
  if (typeof ep.path === "string" && ep.path.startsWith("/webgrp")) {
    ep.path = apiPrefix + ep.path.slice("/webgrp".length);
  }
}

const METHOD_COLORS = {
  GET: "#61affe",
  POST: "#49cc90",
  PUT: "#fca130",
  DELETE: "#f93e3e"
};

// scope 徽标：与页首说明里的四类一一对应
const SCOPE_COLORS = {
  space: "#0ea5e9",
  session: "#8b5cf6",
  global: "#64748b",
  host: "#f59e0b"
};
const SCOPE_LABELS = {
  space: "空间",
  session: "会话",
  global: "全局",
  host: "本机"
};
const SCOPE_TITLES = {
  space: "随空间隔离：数据落在请求解析出的空间下；带未知空间标识会被 400 拦下",
  session: "会话类：可带 ?space= 筛目标客户端（clients 为 server 直返，其余经 WS 打前端）；数据不按空间切分",
  global: "全局：数据进程内共享或属管理面，不按空间隔离，请求不因空间标识缺失/未知被拒",
  host: "本机端点：操作本机文件系统，与空间无关"
};

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

function escapeJs(str) {
  return String(str).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

// 把接口按 group 分组
function groupEndpoints() {
  const map = new Map();
  for (const ep of ENDPOINTS) {
    if (!map.has(ep.group)) map.set(ep.group, []);
    map.get(ep.group).push(ep);
  }
  return Array.from(map.entries());
}

export function renderSwaggerHtml() {
  const endpointsJson = JSON.stringify(ENDPOINTS);
  // 打全局索引，供前端 onclick 引用 ENDPOINTS[idx]
  ENDPOINTS.forEach((ep, i) => { ep._idx = i; });
  const groups = groupEndpoints();

  // 页首空间说明。以下四条是第三方直接可感、却只看接口形状推不出来的差异
  // （分别由空间解析、clientId 校验、运行时态、派发层校验暴露），必须显式写出。
  const spacesApi = apiPath("/spaces");
  const modelUpdateWsPath = apiPath("/v1/subscriptions/ws");
  const spaceNoteHtml = `除空间管理面 <code>${escapeHtml(spacesApi)}</code>、本机端点 <code>${escapeHtml(apiPath("/exports"))}/*</code> 与联调接收端 <code>${escapeHtml(apiPath("/v1/receive"))}</code> 外，本页端点默认作用于「当前空间」（Cookie <code>${escapeHtml(SPACE_COOKIE_NAME)}</code> 决定，右上角下拉可切换）。
    脚本调用可用 <code>X-Space: &lt;id&gt;</code> 头或 <code>?space=&lt;id&gt;</code> 覆盖；跨源浏览器调用只能用 <code>?space=</code>（<code>allow-origin: *</code> 与携带 Cookie 的跨源请求互斥，浏览器会丢弃 Cookie）。
    <ol>
      <li><b>非 ASCII 空间名须由调用方编码</b>：<code>X-Space</code> 头与 Cookie 的值都受限为 ByteString，服务端对二者各解码一次 —— 请自行 <code>encodeURIComponent</code>，<code>curl -H "X-Space: 张三"</code> 不可行，须写 <code>X-Space: %E5%BC%A0%E4%B8%89</code>。<code>?space=</code> 由 URL 层解码，不要再手工编码两次。</li>
      <li><b><code>?clientId=</code> 同时校验空间</b>：指名一个属于其它空间的 clientId 时必须带上 <code>?space=&lt;该空间&gt;</code>，否则返回 <code>503 no-online-client</code>（复用既有错误码，不是 404）。不带 <code>clientId</code> 时，目标客户端按调用方自身解析出的空间筛选，不再取「任意最近活跃」。</li>
      <li><b><code>${escapeHtml(apiPath("/v1/runtime/clients"))}</code> 的响应条目新增 <code>workspaceId</code></b>：标明该客户端注册时所属空间。</li>
      <li><b>空间校验失败的 400 <u>没有</u> <code>ok:false</code></b>：形如 <code>{"error":{"code":"SPACE_UNKNOWN","message":"未知空间：x"}}</code>，与 v1 域其它错误的 <code>{"ok":false,"error":{…}}</code> 不同形（校验发生在请求将落到哪个分支之前）。按 <code>body.ok === false</code> 判错的客户端会看空。</li>
      <li><b>首次空间初始化</b>：新数据根通过 <code>${escapeHtml(apiPath("/spaces/initialize"))}</code> 创建固定 id <code>default</code>；在完成前，空间数据 API 返回 409 <code>SPACE_NOT_INITIALIZED</code>。</li>
    </ol>
    scope 徽标：空间 = 随空间隔离（带未知空间标识会 400）；会话 = 可带 <code>?space=</code> 筛目标客户端；全局 = 数据全局共享或管理面，不因空间标识被拒；本机 = 操作本机文件系统，与空间无关。`;

  const groupNavHtml = groups.map(([name, list]) =>
    `<a href="#group-${encodeURIComponent(name)}" class="nav-item">${escapeHtml(name)} <span class="nav-count">${list.length}</span></a>`
  ).join("");

  const groupCardsHtml = groups.map(([name, list]) => {
    const cards = list.map((ep) => renderCard(ep, ep._idx)).join("");
    return `<section class="group" id="group-${encodeURIComponent(name)}">
      <h2>${escapeHtml(name)}</h2>
      ${cards}
    </section>`;
  }).join("");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>API Swigger — /webgrp/ 接口文档</title>
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/atom-one-dark.min.css">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; background: #f5f7fa; color: #2b3a42; }
  header { background: #1a2233; color: #fff; padding: 14px 24px; display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  header h1 { font-size: 18px; margin: 0; font-weight: 600; }
  header .sub { opacity: 0.6; font-size: 13px; }
  .space-pick { margin-left: auto; font-size: 13px; opacity: 0.85; display: flex; align-items: center; gap: 6px; }
  .space-pick select { padding: 4px 8px; border-radius: 4px; border: 1px solid #475569; background: #24304a; color: #fff; font-size: 13px; }
  .space-note { flex-basis: 100%; font-size: 12px; line-height: 1.75; opacity: 0.85; border-top: 1px solid rgba(255,255,255,0.12); padding-top: 8px; }
  .space-note ol { margin: 6px 0 0; padding-left: 20px; }
  .space-note code { background: rgba(255,255,255,0.14); padding: 0 4px; border-radius: 3px; font-family: Consolas, monospace; }
  .layout { display: flex; min-height: calc(100vh - 52px); }
  nav { width: 220px; background: #fff; border-right: 1px solid #e4e8eb; padding: 16px 0; overflow-y: auto; }
  .nav-item { display: flex; justify-content: space-between; align-items: center; padding: 8px 18px; color: #345; text-decoration: none; font-size: 13px; border-left: 3px solid transparent; }
  .nav-item:hover { background: #f0f4f7; border-left-color: #61affe; }
  .nav-count { background: #eef2f5; color: #6b7d8a; border-radius: 10px; padding: 1px 8px; font-size: 11px; }
  main { flex: 1; padding: 20px 28px; overflow-y: auto; }
  .group { margin-bottom: 28px; }
  .group h2 { font-size: 16px; border-bottom: 2px solid #dfe6ea; padding-bottom: 8px; margin: 0 0 14px; }
  .card { background: #fff; border: 1px solid #e4e8eb; border-radius: 6px; margin-bottom: 12px; overflow: hidden; }
  .card-head { display: flex; align-items: center; gap: 10px; padding: 10px 14px; cursor: pointer; }
  .card-head:hover { background: #fafbfc; }
  .method { display: inline-block; min-width: 64px; text-align: center; padding: 3px 8px; border-radius: 3px; color: #fff; font-size: 12px; font-weight: 700; letter-spacing: 0.5px; }
  .scope { display: inline-block; padding: 2px 7px; border-radius: 10px; color: #fff; font-size: 11px; font-weight: 600; white-space: nowrap; cursor: help; }
  .path { font-family: "SFMono-Regular", Consolas, monospace; font-size: 14px; flex: 1; }
  .desc { color: #6b7d8a; font-size: 13px; }
  .card-body { padding: 0 14px 14px; display: none; }
  .card.open .card-body { display: block; }
  .card.open .card-head { border-bottom: 1px solid #eef2f5; }
  .field { margin: 10px 0; }
  .field-label { font-size: 12px; color: #6b7d8a; font-weight: 600; margin-bottom: 4px; text-transform: uppercase; letter-spacing: 0.5px; }
  .param-table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .param-table th, .param-table td { text-align: left; padding: 5px 8px; border-bottom: 1px solid #eef2f5; }
  .param-table th { color: #6b7d8a; font-weight: 600; }
  .param-name { font-family: Consolas, monospace; color: #2b6cb0; }
  pre { background: #1e293b; color: #e2e8f0; padding: 10px 12px; border-radius: 4px; font-size: 12px; overflow-x: auto; margin: 0; font-family: Consolas, monospace; }
  pre code.hljs { background: transparent; padding: 0; font-family: Consolas, monospace; }
  /* 可折叠 JSON 树 */
  .json-tree { font-family: Consolas, monospace; font-size: 12px; background: #1e293b; color: #e2e8f0; padding: 10px 12px; border-radius: 4px; overflow-x: auto; line-height: 1.6; white-space: pre-wrap; word-break: break-all; }
  .json-tree .jt-row { display: block; }
  .json-tree .jt-toggle { cursor: pointer; user-select: none; color: #8fb3d9; margin-right: 4px; display: inline-block; min-width: 12px; }
  .json-tree .jt-toggle:hover { color: #fff; }
  .json-tree .jt-key { color: #79c0ff; }
  .json-tree .jt-str { color: #a5d6a7; }
  .json-tree .jt-num { color: #f6c177; }
  .json-tree .jt-bool { color: #f0883e; }
  .json-tree .jt-null { color: #98a2b3; }
  .json-tree .jt-punct { color: #cbd5e0; }
  .json-tree .jt-count { color: #6b7d8a; font-size: 11px; margin-left: 4px; }
  .json-tree .jt-children.collapsed { display: none; }
  .jt-toolbar { margin-bottom: 4px; }
  .jt-toolbar button { background: #2b3a42; color: #cbd5e0; border: 1px solid #475569; border-radius: 3px; padding: 2px 8px; font-size: 11px; cursor: pointer; margin-right: 4px; }
  .jt-toolbar button:hover { background: #3a4a52; }
  .try-row { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; margin-top: 8px; }
  .try-row input, .try-row textarea { padding: 6px 8px; border: 1px solid #cbd5e0; border-radius: 4px; font-size: 13px; font-family: Consolas, monospace; }
  .try-row input { min-width: 140px; }
  .try-row textarea { width: 100%; min-height: 60px; }
  button.send { background: #2b6cb0; color: #fff; border: 0; padding: 7px 16px; border-radius: 4px; font-size: 13px; cursor: pointer; }
  button.send:hover { background: #2c5282; }
  button.send:disabled { background: #a0aec0; cursor: not-allowed; }
  .result { margin-top: 10px; }
  .result-section { margin-bottom: 12px; }
  .result-label { font-size: 12px; color: #2b6cb0; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px; display: flex; align-items: center; gap: 8px; }
  .copy-btn { font-size: 11px; font-weight: 600; color: #2b6cb0; background: #eef4fb; border: 1px solid #c3d6ee; border-radius: 3px; padding: 1px 8px; cursor: pointer; text-transform: none; letter-spacing: 0; }
  .copy-btn:hover { background: #dce8f7; }
  .copy-btn.copied { color: #fff; background: #22c55e; border-color: #22c55e; }
  .req-meta { font-size: 12px; color: #6b7d8a; margin-bottom: 4px; white-space: pre-wrap; word-break: break-all; font-family: Consolas, monospace; }
  pre.req-body:empty { display: none; }
  pre.req-body { margin-top: 4px; }
  .result-meta { font-size: 12px; color: #6b7d8a; margin-bottom: 4px; }
  .result-body { max-height: 500px; overflow-y: auto; }
  .img-preview { max-width: 100%; max-height: 320px; border: 1px solid #e4e8eb; border-radius: 4px; margin-top: 6px; }
  .arrow { color: #cbd5e0; transition: transform 0.2s; }
  .card.open .arrow { transform: rotate(90deg); }
</style>
</head>
<body>
<header>
  <h1>API Swigger</h1>
  <span class="sub">/webgrp/ 接口文档与在线测试</span>
  <label class="space-pick">空间
    <select id="space-switcher" onchange="switchSpace(this.value)" title="当前空间（写入 Cookie）"></select>
  </label>
  <div class="space-note">${spaceNoteHtml}</div>
</header>
<div class="layout">
  <nav>${groupNavHtml}</nav>
  <main>
    ${groupCardsHtml}
    <section class="group" id="model-update-websocket">
      <h2>模型更新 WebSocket 订阅</h2>
      <p>连接当前服务器的同一端口：<code>ws(s)://&lt;host&gt;:${backendPort}${escapeHtml(modelUpdateWsPath)}?space=&lt;spaceId&gt;</code>。浏览器客户端可使用任意 HTTP(S) Origin；原生客户端可不发送 Origin。显式空间不存在时握手返回 404。</p>
      <p>每条连接可创建多项订阅。<code>space</code> 匹配空间全部模型，<code>scheme</code> 匹配方案及其子方案，<code>model</code> 使用稳定的正整数 <code>modelId</code>。文件类型支持 <code>json</code>、<code>xml</code>、<code>e</code>；编码只有明确指定 <code>gbk</code> 才使用 GBK，其余情况使用 UTF-8。</p>
      <div class="field-label">连接、订阅与取消</div>
      <pre><code>const socketPath = ${JSON.stringify(`${modelUpdateWsPath}?space=default`)};
const protocol = location.protocol === "https:" ? "wss:" : "ws:";
const socket = new WebSocket(protocol + "//" + location.host + socketPath);
socket.addEventListener("open", () =&gt; {
  socket.send(JSON.stringify({
    type: "subscribe",
    scope: { type: "scheme", schemePath: ["默认方案"] },
    files: [
      { kind: "json" },
      { kind: "xml" },
      { kind: "e", encoding: "gbk" }
    ]
  }));
});
socket.addEventListener("message", (event) =&gt; {
  const message = JSON.parse(event.data);
  if (message.type === "subscribed") {
    socket.send(JSON.stringify({ type: "unsubscribe", subscriptionId: message.data.subscriptionId }));
  }
});</code></pre>
      <div class="field-label">更新帧</div>
      <pre><code>{
  "type": "model.updated",
  "data": {
    "model_id": "12",
    "model_name": "线路",
    "template_name": "",
    "scheme_path": "[\"默认方案\"]",
    "sent_at": "2026-11-21T10:00:00.000Z",
    "files": [{
      "kind": "json",
      "field": "json_file",
      "filename": "线路.json",
      "contentType": "application/json; charset=utf-8",
      "encoding": "utf-8",
      "bytes": 123,
      "contentBase64": "eyJ2ZXJzaW9uIjoxLCJuYW1lIjoi6Lev5b6EIn0="
    }]
  }
}</code></pre>
      <p>文件项复用 <code>/webgrp/v1/schemes/model/send</code> 的 multipart 字段与文件名约定；<code>contentBase64</code> 解码后是完整文件字节。成功订阅返回 <code>subscribed</code>，更新帧为 <code>model.updated</code>，导出失败返回订阅级 <code>error</code>。订阅只在连接期间有效；断线不补发历史消息。</p>
    </section>
  </main>
</div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js"></script>
<script>
  const ENDPOINTS = ${endpointsJson};
  const METHOD_COLORS = ${JSON.stringify(METHOD_COLORS)};
  const SPACES_API = ${JSON.stringify(spacesApi)};
  const SPACE_COOKIE = ${JSON.stringify(SPACE_COOKIE_NAME)};
  // 代码高亮：highlight.js
  function highlightCode(codeEl, text, lang) {
    codeEl.textContent = text;
    codeEl.className = "hljs" + (lang ? " language-" + lang : "");
    try { if (window.hljs) window.hljs.highlightElement(codeEl); } catch {}
  }

  // 可折叠 JSON 树：深层级默认折叠，配「折叠全部/展开全部」
  function renderJsonTree(container, value, label) {
    const toolbar = document.createElement("div");
    toolbar.className = "jt-toolbar";
    const collapseAll = document.createElement("button"); collapseAll.type = "button"; collapseAll.textContent = "折叠全部";
    const expandAll = document.createElement("button"); expandAll.type = "button"; expandAll.textContent = "展开全部";
    toolbar.appendChild(collapseAll); toolbar.appendChild(expandAll);
    if (label) { const lab = document.createElement("span"); lab.style.cssText = "font-size:12px;color:#6b7d8a;margin-left:4px;"; lab.textContent = label; toolbar.appendChild(lab); }
    container.innerHTML = "";
    container.appendChild(toolbar);

    const tree = document.createElement("div"); tree.className = "json-tree";
    tree.appendChild(buildJsonNode(value, "", 0));
    container.appendChild(tree);

    collapseAll.onclick = () => tree.querySelectorAll(".jt-children").forEach((c) => c.classList.add("collapsed"));
    expandAll.onclick = () => tree.querySelectorAll(".jt-children").forEach((c) => c.classList.remove("collapsed"));
  }

  function buildJsonNode(value, key, depth) {
    const row = document.createElement("div"); row.className = "jt-row";
    row.style.paddingLeft = (depth * 16) + "px";

    if (value === null) {
      if (key) { const k = document.createElement("span"); k.className = "jt-key"; k.textContent = '"' + key + '": '; row.appendChild(k); }
      const v = document.createElement("span"); v.className = "jt-null"; v.textContent = "null"; row.appendChild(v);
      return row;
    }
    const isArr = Array.isArray(value);
    const isObj = typeof value === "object";
    if (!isObj) {
      if (key) { const k = document.createElement("span"); k.className = "jt-key"; k.textContent = '"' + key + '": '; row.appendChild(k); }
      const v = document.createElement("span");
      if (typeof value === "string") { v.className = "jt-str"; v.textContent = '"' + value + '"'; }
      else if (typeof value === "number") { v.className = "jt-num"; v.textContent = String(value); }
      else if (typeof value === "boolean") { v.className = "jt-bool"; v.textContent = String(value); }
      else { v.textContent = String(value); }
      row.appendChild(v);
      return row;
    }

    const childCount = Object.keys(value).length;
    const open = document.createElement("span"); open.className = "jt-toggle"; open.textContent = "▼";
    if (key) { const k = document.createElement("span"); k.className = "jt-key"; k.textContent = '"' + key + '": '; row.appendChild(k); }
    const openBrace = document.createElement("span"); openBrace.className = "jt-punct"; openBrace.textContent = isArr ? "[" : "{"; row.appendChild(open); row.appendChild(openBrace);
    const count = document.createElement("span"); count.className = "jt-count"; count.textContent = childCount + " 项"; row.appendChild(count);

    const children = document.createElement("div"); children.className = "jt-children";
    // 深度 ≥2 默认折叠（顶层与第一层展开，深层收起，避免长响应刷屏）
    if (depth >= 2) children.classList.add("collapsed");
    Object.keys(value).forEach((k) => { children.appendChild(buildJsonNode(value[k], isArr ? "" : k, depth + 1)); });

    const closeRow = document.createElement("div"); closeRow.className = "jt-row";
    closeRow.style.paddingLeft = (depth * 16) + "px";
    const closeBrace = document.createElement("span"); closeBrace.className = "jt-punct"; closeBrace.textContent = isArr ? "]" : "}"; closeRow.appendChild(closeBrace);

    const wrap = document.createElement("span");
    open.onclick = () => {
      const collapsed = children.classList.toggle("collapsed");
      open.textContent = collapsed ? "▶" : "▼";
    };

    const frag = document.createDocumentFragment();
    frag.appendChild(row); frag.appendChild(children); frag.appendChild(closeRow);
    return frag;
  }

  // 折叠/展开
  document.querySelectorAll(".card-head").forEach((head) => {
    head.addEventListener("click", () => head.parentElement.classList.toggle("open"));
  });

  function buildUrl(ep, params) {
    let path = ep.path;
    (ep.pathParams || []).forEach((p) => {
      const v = params[p.name] || "";
      path = path.replace("{" + p.name + "}", encodeURIComponent(v));
    });
    const qs = (ep.query || []).map((q) => {
      const v = params["q_" + q.name];
      if (v === undefined || v === "") return "";
      return encodeURIComponent(q.name) + "=" + encodeURIComponent(v);
    }).filter(Boolean).join("&");
    return path + (qs ? "?" + qs : "");
  }

  // ---- 空间下拉：Try-it 是同源 fetch，切 Cookie 即切空间，send() 无需改动 ----
  // 读当前空间：与后端 parseSpaceCookie 同一套切分/解码语义
  function currentSpaceId() {
    const prefix = SPACE_COOKIE + "=";
    for (const part of document.cookie.split(";")) {
      const text = part.trim();
      if (text.indexOf(prefix) !== 0) continue;
      try { return decodeURIComponent(text.slice(prefix.length)); } catch { return ""; }
    }
    return "";
  }

  // 切空间：写 Cookie 后整页重载
  function switchSpace(id) {
    if (!id) return;
    document.cookie = SPACE_COOKIE + "=" + encodeURIComponent(id) + "; Path=/; Max-Age=31536000; SameSite=Lax";
    location.reload();
  }

  // 选项来自后端空间列表；current 由后端按与派发层同一套规则算出，避免前后端判断不一致
  async function fillSpaceSwitcher() {
    const sel = document.getElementById("space-switcher");
    if (!sel) return;
    try {
      const data = await (await fetch(SPACES_API)).json();
      const current = data.current || currentSpaceId();
      sel.innerHTML = "";
      for (const space of data.spaces || []) {
        const option = document.createElement("option");
        option.value = space.id;
        option.textContent = space.id === space.name ? space.id : space.name + "（" + space.id + "）";
        if (space.id === current) option.selected = true;
        sel.appendChild(option);
      }
    } catch {
      sel.innerHTML = "<option value=''>空间列表不可用</option>";
    }
  }
  fillSpaceSwitcher();

  async function send(btn, ep) {
    const card = btn.closest(".card");
    const inputs = card.querySelectorAll("input[data-key], textarea[data-key]");
    const params = {};
    // path/query 参数：trim + 去掉首尾引号（避免从响应里连引号复制粘贴导致编码异常）
    inputs.forEach((i) => {
      const key = i.dataset.key;
      if (key === "__body__") {
        params[key] = i.value;
        return;
      }
      let v = i.value.trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1).trim();
      }
      params[key] = v;
    });
    const url = buildUrl(ep, params);
    const reqMeta = card.querySelector(".req-meta");
    const reqBody = card.querySelector(".req-body");
    const metaDiv = card.querySelector(".result-meta");
    const bodyDiv = card.querySelector(".result-body");
    btn.disabled = true;
    btn.textContent = "请求中...";
    try {
      const opts = { method: ep.method };
      let reqBodyText = "";
      if (ep.body && (ep.method === "POST" || ep.method === "PUT" || ep.method === "DELETE")) {
        reqBodyText = params["__body__"] || "";
        if (reqBodyText) {
          // 判断是否 JSON
          if (reqBodyText.trim().startsWith("{") || reqBodyText.trim().startsWith("[")) {
            opts.headers = { "content-type": "application/json" };
            opts.body = reqBodyText;
          } else {
            opts.body = reqBodyText; // 原始（如二进制占位）
          }
        }
      }
      // 渲染 Request：请求行 + headers + 参数列表（path/query 可读展示）
      const headerLines = Object.entries(opts.headers || {}).map(([k, v]) => k + ": " + v).join("\\n");
      const pathLines = (ep.pathParams || []).map((p) => "  " + p.name + " = " + (params[p.name] || "") + "  (path)").join("\\n");
      const queryLines = (ep.query || []).map((q) => "  " + q.name + " = " + (params["q_" + q.name] || "") + "  (query)").join("\\n");
      let reqText = ep.method + " " + url;
      if (headerLines) reqText += "\\n" + headerLines;
      if (pathLines || queryLines) {
        reqText += "\\n\\n参数:";
        if (pathLines) reqText += "\\n" + pathLines;
        if (queryLines) reqText += "\\n" + queryLines;
      }
      reqMeta.textContent = reqText;
      // body：JSON 高亮展示（非 JSON 原样高亮）
      reqBody.innerHTML = "";
      if (reqBodyText) {
        const code = document.createElement("code");
        try {
          const parsed = JSON.parse(reqBodyText);
          highlightCode(code, JSON.stringify(parsed, null, 2), "json");
        } catch {
          highlightCode(code, reqBodyText, "");
        }
        reqBody.appendChild(code);
      }
      // 清空上次 Response
      metaDiv.textContent = "";
      bodyDiv.innerHTML = "";
      bodyDiv.removeAttribute("data-raw-text");
      const res = await fetch(url, opts);
      metaDiv.textContent = "HTTP " + res.status + " · " + (res.headers.get("content-type") || "");
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("image/png") || ct.includes("image/jpeg") || ct.includes("image/webp") || ct.includes("image/gif")) {
        const blob = await res.blob();
        const u = URL.createObjectURL(blob);
        bodyDiv.innerHTML = '<img class="img-preview" src="' + u + '">';
      } else if (ct.includes("image/svg") || ct.includes("text/plain") || ct.includes("text/html")) {
        const text = await res.text();
        bodyDiv.dataset.rawText = text;
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        const lang = ct.includes("image/svg") ? "xml" : (ct.includes("text/html") ? "html" : "plaintext");
        highlightCode(code, text, lang);
        pre.appendChild(code);
        bodyDiv.innerHTML = ""; bodyDiv.appendChild(pre);
      } else if (ct.includes("application/zip")) {
        const blob = await res.blob();
        bodyDiv.innerHTML = '<a href="' + URL.createObjectURL(blob) + '" download="export.zip">下载 ZIP (' + Math.round(blob.size / 1024) + ' KB)</a>';
      } else {
        const text = await res.text();
        bodyDiv.innerHTML = "";
        try {
          const parsed = JSON.parse(text);
          // JSON 响应渲染为可折叠树；原始格式化文本存 dataset 供复制
          bodyDiv.dataset.rawText = JSON.stringify(parsed, null, 2);
          renderJsonTree(bodyDiv, parsed);
        } catch {
          bodyDiv.dataset.rawText = text;
          const pre = document.createElement("pre");
          const code = document.createElement("code");
          highlightCode(code, text, "plaintext");
          pre.appendChild(code);
          bodyDiv.appendChild(pre);
        }
      }
    } catch (e) {
      metaDiv.textContent = "请求失败";
      bodyDiv.innerHTML = "<pre>" + escapeHtmlJs(String(e)) + "</pre>";
    } finally {
      btn.disabled = false;
      btn.textContent = "发送请求";
    }
  }

  function escapeHtmlJs(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  }

  // 复制 Response 内容到剪贴板：优先 dataset.rawText（原始响应文本），回退 innerText。
  async function copyResponse(btn) {
    const section = btn.closest(".result-section");
    const bodyDiv = section.querySelector(".result-body");
    let text = bodyDiv?.dataset?.rawText || bodyDiv?.innerText || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // 回退 execCommand
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      } catch { return; }
    }
    const orig = btn.textContent;
    btn.textContent = "已复制";
    btn.classList.add("copied");
    setTimeout(() => { btn.textContent = orig; btn.classList.remove("copied"); }, 1500);
  }

  // 示例下拉：选中示例 → 填充该卡片所有输入框（path/query/body）
  function applyExample(sel, ep) {
    const idx = Number(sel.value);
    if (Number.isNaN(idx) || !ep.examples || !ep.examples[idx]) return;
    const ex = ep.examples[idx];
    const card = sel.closest(".card");
    card.querySelectorAll("input[data-key], textarea[data-key]").forEach((i) => {
      const key = i.dataset.key;
      if (Object.prototype.hasOwnProperty.call(ex.params, key)) {
        const v = ex.params[key];
        i.value = (typeof v === "string") ? v : JSON.stringify(v, null, 2);
      } else {
        i.value = "";
      }
    });
  }

  window.sendRequest = send;
  window.applyExample = applyExample;
  window.copyResponse = copyResponse;
</script>
</body>
</html>`;
}

function renderCard(ep, idx) {
  const color = METHOD_COLORS[ep.method] || "#888";
  const scopeBadge = ep.scope
    ? `<span class="scope" style="background:${SCOPE_COLORS[ep.scope] || "#888"}" title="${escapeHtml(SCOPE_TITLES[ep.scope] || "")}">${escapeHtml(SCOPE_LABELS[ep.scope] || ep.scope)}</span>`
    : "";
  const pathParamsRows = (ep.pathParams || []).map((p) =>
    `<tr><td class="param-name">{${escapeHtml(p.name)}}</td><td>path</td><td>${escapeHtml(p.desc || "")}</td></tr>`
  ).join("");
  const queryRows = (ep.query || []).map((q) =>
    `<tr><td class="param-name">${escapeHtml(q.name)}</td><td>query</td><td>${escapeHtml(q.desc || "")}</td></tr>`
  ).join("");
  const paramTable = (pathParamsRows || queryRows)
    ? `<div class="field"><div class="field-label">参数</div><table class="param-table"><tr><th>名称</th><th>位置</th><th>说明</th></tr>${pathParamsRows}${queryRows}</table></div>`
    : "";

  // Try-it 输入
  const pathParamInputs = (ep.pathParams || []).map((p) =>
    `<label style="display:flex;flex-direction:column;gap:2px;font-size:12px;color:#6b7d8a;">${escapeHtml(p.name)}<input data-key="${escapeHtml(p.name)}" placeholder="${escapeHtml(p.name)}"></label>`
  ).join("");
  const queryInputs = (ep.query || []).map((q) =>
    `<label style="display:flex;flex-direction:column;gap:2px;font-size:12px;color:#6b7d8a;">${escapeHtml(q.name)}<input data-key="q_${escapeHtml(q.name)}" placeholder="${escapeHtml(q.name)}"></label>`
  ).join("");
  const bodyInput = ep.body
    ? `<div style="flex:1 1 100%;"><div class="field-label" style="margin-top:8px;">请求体 (JSON)</div><textarea data-key="__body__" placeholder='${escapeHtml(JSON.stringify(ep.body, null, 2))}'>${escapeHtml(JSON.stringify(ep.body, null, 2))}</textarea></div>`
    : "";

  // 示例下拉：选中即填充输入框
  const examples = Array.isArray(ep.examples) ? ep.examples : [];
  const exampleSelect = examples.length
    ? `<div class="try-row" style="align-items:center;"><label style="font-size:12px;color:#6b7d8a;">示例</label><select onchange="applyExample(this, ENDPOINTS[${idx}])" style="padding:6px 8px;border:1px solid #cbd5e0;border-radius:4px;font-size:13px;"><option value="">-- 选择示例 --</option>${examples.map((ex, i) => `<option value="${i}">${escapeHtml(ex.label)}</option>`).join("")}</select></div>`
    : "";

  const responseBlock = ep.response
    ? `<div class="field"><div class="field-label">响应</div><pre>${escapeHtml(ep.response)}</pre></div>`
    : "";

  return `<div class="card">
    <div class="card-head">
      <span class="method" style="background:${color}">${escapeHtml(ep.method)}</span>
      ${scopeBadge}
      <span class="path">${escapeHtml(ep.path)}</span>
      <span class="desc">${escapeHtml(ep.desc || "")}</span>
      <span class="arrow">▶</span>
    </div>
    <div class="card-body">
      ${paramTable}
      ${responseBlock}
      <div class="field"><div class="field-label">试一下</div>
        ${exampleSelect}
        <div class="try-row">${pathParamInputs}${queryInputs}${bodyInput}</div>
        <div class="try-row"><button class="send" onclick="sendRequest(this, ENDPOINTS[${idx}])">发送请求</button></div>
      </div>
      <div class="result">
        <div class="result-section"><div class="result-label">Request</div>
          <div class="req-meta"></div>
          <pre class="req-body"></pre>
        </div>
        <div class="result-section"><div class="result-label">Response <button type="button" class="copy-btn" onclick="copyResponse(this)" title="复制响应内容到剪贴板">复制</button></div>
          <div class="result-meta"></div>
          <div class="result-body"></div>
        </div>
      </div>
    </div>
  </div>`;
}
