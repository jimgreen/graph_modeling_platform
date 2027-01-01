# MCP 服务使用与接入文档

本平台内置标准 **Model Context Protocol (MCP)** 服务（基于 `@modelcontextprotocol/sdk 1.32.3`，支持协议 `2025-11-25` 及向后兼容 `2025-06-18` / `2025-03-26` / `2024-11-05`），完整支持 `initialize`、`tools/list`、`tools/call` 以及只读 `resources/list`、`resources/read`，将平台的后端数据/导出/配置能力与前端实时画布控机能力统一开放给外部 AI 客户端调用。

---

## 一、连接方式

### 1. Streamable HTTP（推荐，统一无状态模式）

启动后端（`pnpm dev` 或 `pnpm server`，默认监听 `127.0.0.1:5174`）后，以下三个 Streamable HTTP 端点等价（均走相同的空间隔离、本机 Origin 校验与无状态 JSON 响应）：

| 端点 | 说明 |
| --- | --- |
| `POST http://127.0.0.1:5174/mcp` | 标准根路径（推荐） |
| `POST http://127.0.0.1:5174/api/mcp` | 标准 API 路径别名 |
| `POST http://127.0.0.1:5174/webgrp/mcp` | 平台原有路径（完全兼容） |

> 开发模式经 Vite（`http://127.0.0.1:5173`）访问 `/mcp`、`/api/mcp`、`/webgrp/mcp` 也会自动反向代理到后端 `5174`。  
> 无状态模式仅接受 `POST`（`GET` / `DELETE` 返回 `405` + `Allow: POST`）；带非本机 `Origin` 头的跨站请求会被拦为 `403`。

**AI 客户端配置示例（Streamable HTTP）**：
```json
{
  "mcpServers": {
    "graph-modeling-platform": {
      "type": "http",
      "url": "http://127.0.0.1:5174/mcp",
      "headers": {
        "X-Space": "default"
      }
    }
  }
}
```
也可通过查询参数指定工作空间：`http://127.0.0.1:5174/mcp?space=default`（优先级：`X-Space` 头 > `?space=` > `Cookie: gmp_space` > 首个空间）。

### 2. 标准 `stdio` 启动入口（兼容仅支持命令行启动的本地客户端）

对 Claude Desktop、Cursor、Codex 等通过 `command + args` 拉起的本地 AI 客户端，可直接运行内置 `stdio` 桥接脚本 [server/mcp/stdio.mjs](file:///d:/codex/graph_modeling_platform/server/mcp/stdio.mjs)（`pnpm mcp:stdio`）：

```json
{
  "mcpServers": {
    "graph-modeling-platform": {
      "command": "node",
      "args": [
        "d:/codex/graph_modeling_platform/server/mcp/stdio.mjs",
        "--url",
        "http://127.0.0.1:5174/mcp",
        "--space",
        "default"
      ]
    }
  }
}
```
亦支持通过环境变量 `GMP_MCP_URL` 与 `GMP_SPACE` 配置目标地址与工作空间。

---

## 二、安全分级与命名规范

1. **工具命名**：全部工具统一带 `gmp_` 平台前缀；新增模块统一采用 `gmp_<模块>_<动作>` 命名（如 `gmp_space_*`、`gmp_batch_*`、`gmp_offline_*`、`gmp_global_line_*`、`gmp_config_*`、`gmp_symbol_*`、`gmp_receive_*`、`gmp_canvas_*`）。
2. **安全分级标注**：统一适配层自动在所有工具的 `title`、`description` 与 MCP `annotations`（`readOnlyHint` / `destructiveHint` / `idempotentHint`）中清晰标示风险等级：
   - `[只读]`：纯查询或实时导出，不修改任何磁盘或内存数据。
   - `[写操作]`：修改服务端配置、新建工作空间或离线读写方案/模型（无需前端在线）。
   - `[控机/在线画布]`：经 WebSocket 操控在线浏览器画布（增图元、连线、改属性、组合/解组、撤销/重做、自动整理、切空间/模型等；需前端页面在线）。
   - `[高危/破坏性]` / `[高危/控机]`：永久删除空间/方案/模型/图元/连线、写盘修复拓扑或清空联调记录，执行前应确认目标。
3. **多前端页面 `token` 规则**：涉及在线前端的会话类工具统一接受 `token`（等于浏览器地址栏 `?token=`，可通过 `gmp_list_runtime_clients` 查询）。本空间只有 1 个在线页面时可省略；有 2 个及以上页面时必须显式传入 `token`，否则返回 `token-required` 防误操作。

---

## 三、标准只读 Resources 清单（8 项，`resources/list` & `resources/read`）

| Resource URI | 名称 | 说明 |
| --- | --- | --- |
| `gmp://spaces` | 工作空间列表 | 全部工作空间清单及当前活跃空间 ID |
| `gmp://schemes` | 当前空间方案树 | 当前空间的方案层级与模型数量 |
| `gmp://library` | 当前空间图元库摘要 | 类别库、元件库、内置与自定义模板概览 |
| `gmp://global-lines` | 跨模型全局线路登记表 | 跨模型全局线路列表及挂载端点 |
| `gmp://config/color` | 空间配色配置 | 能量/电压配色表与显示模式 |
| `gmp://config/measurement` | 空间动态量测配置 | 量测类型、默认组样式与设备测点模板 |
| `gmp://config/interface` | 平台界面定制配置 | 顶栏按钮、侧栏模块与图元库显示范围 |
| `gmp://runtime/clients` | 在线前端会话清单 | 当前空间已连接 WebSocket 的页面 `token` |

---

## 四、MCP 工具总表（共 59 个）

### 1. 工作空间管理域（`space`，无需前端在线，5 个）
- `gmp_space_list` `[只读]` — 列出全部工作空间与当前活跃空间
- `gmp_space_create` `[写操作]` — 新建工作空间
- `gmp_space_rename` `[写操作]` — 重命名工作空间
- `gmp_space_delete` `[高危/破坏性]` — 永久删除指定非默认工作空间及其全部数据
- `gmp_space_export_artifacts` `[只读]` — 导出整个空间的 E/SVG 派生制品 ZIP（支持 `per-model` / `merged`）

### 2. 方案与模型只读/导出/转发域（无需前端在线，7 个）
- `gmp_list_schemes` `[只读]` — 列出当前空间方案树
- `gmp_list_scheme_models` `[只读]` — 列出指定方案下的模型清单
- `gmp_get_model_json` `[只读]` — 读取指定已保存模型的完整 JSON
- `gmp_export_model` `[只读]` — 实时导出单个模型为 `svg` / `e` / `cim`
- `gmp_export_scheme_archive` `[只读]` — 导出整个方案为 ZIP 归档
- `gmp_send_model` `[写操作]` — 将模型文件按 `multipart/form-data` 转发到第三方 HTTP URL
- `gmp_batch_export_models` `[只读]` — 按空间/方案/单模型批量导出 JSON/SVG/CIM/E，支持 `includeAssociatedModels` 关联扩展与 `mergeE` 全网合并 E 文件

### 3. 离线方案与模型 CRUD 域（`offline`，无需前端在线，4 个）
- `gmp_offline_upsert_scheme` `[写操作]` — 离线新建或重命名方案目录
- `gmp_offline_delete_scheme` `[高危/破坏性]` — 离线永久删除方案目录及下属模型
- `gmp_offline_save_model` `[写操作]` — 离线新建或覆写保存模型 JSON（自动分配 `idx` 并通知订阅者）
- `gmp_offline_delete_model` `[高危/破坏性]` — 离线永久删除已保存模型

### 4. 全局线路注册表域（`global_line`，无需前端在线，3 个）
- `gmp_global_line_list` `[只读]` — 查询跨模型全局线路列表
- `gmp_global_line_update` `[写操作]` — 更新全局线路元数据与参数
- `gmp_global_line_delete_empty` `[高危/破坏性]` — 删除无挂载端点的空全局线路记录

### 5. 图元库、配置与联调接收域（无需前端在线，10 个）
- `gmp_get_library` `[只读]` — 读取图元库（`summary` / `categories` / `devices` / `measurements`）
- `gmp_symbol_export_svg` `[只读]` — 按 `kinds` 列表批量导出图元 `<symbol>` SVG
- `gmp_config_get_color` / `gmp_config_update_color` — 读取/更新空间配色配置
- `gmp_config_get_measurement` / `gmp_config_update_measurement` — 读取/更新空间动态量测配置
- `gmp_config_get_interface` / `gmp_config_update_interface` — 读取/更新界面定制与图元库显示范围
- `gmp_receive_get_records` / `gmp_receive_clear_records` — 查看/清空内置 `/webgrp/v1/receive` 联调接收记录

### 6. 拓扑诊断与修复域（2 个）
- `gmp_check_topology` `[写操作]` — 检查当前在线页面或已保存模型的拓扑错误与自动修正预览
- `gmp_repair_topology` `[高危/破坏性]` — 自动修复拓扑可修正参数（`saved` 模式会直接写盘）

### 7. 前端运行时态域（需页面在线，10 个）
- `gmp_list_runtime_clients` `[只读]` — 列出当前空间在线页面及其 `token`
- `gmp_get_runtime_model` `[只读]` — 读取当前打开模型摘要
- `gmp_get_runtime_devices` `[只读]` — 读取当前画布图元列表
- `gmp_get_runtime_selection` `[只读]` — 读取当前选中图元/连线
- `gmp_get_runtime_tabs` `[只读]` — 读取运行期标签视图（`model` / `tree` / `graph` / `all`）
- `gmp_capture_runtime_screenshot` `[只读]` — 抓取当前画布 PNG 截图
- `gmp_get_runtime_svg` `[只读]` — 导出当前画布矢量 SVG
- `gmp_get_runtime_e_file` `[只读]` — 导出当前打开模型的 E 文件文本
- `gmp_get_page_dom` `[只读]` — 读取当前前端页面 DOM 结构（`outline` / `html`）
- `gmp_export_device_definition` `[只读]` — 导出当前图元库的 E 元件定义文本

### 8. 前端画布控机域（需页面在线，18 个）
- `gmp_add_device` `[控机/在线画布]` — 在画布新增图元
- `gmp_delete_devices` `[高危/控机]` — 删除画布指定或选中图元
- `gmp_update_device_property` `[控机/在线画布]` — 修改图元图形/模型属性
- `gmp_select_devices` `[控机/在线画布]` — 设置/追加/反选画布选中集
- `gmp_group_selected_devices` `[控机/在线画布]` — 组合当前选中图元
- `gmp_canvas_ungroup_devices` `[控机/在线画布]` — 解散当前选中图元组合
- `gmp_canvas_connect_devices` `[控机/在线画布]` — 在两个图元的指定端子之间创建连接线（含电压继承与路由校验）
- `gmp_canvas_disconnect_edges` `[高危/控机]` — 删除指定或选中的连接线
- `gmp_canvas_undo` / `gmp_canvas_redo` `[控机/在线画布]` — 撤销/重做画布编辑操作
- `gmp_canvas_arrange` `[控机/在线画布]` — 画布一键整理（`autoAlign` 自动对齐 / `autoSpread` 自动散开 / `redrawRoutes` 重绘连线）
- `gmp_create_scheme` / `gmp_create_model` `[控机/在线画布]` — 在前端方案树新建方案/模型
- `gmp_save_model` `[控机/在线画布]` — 将前端当前模型或方案树显式落盘
- `gmp_save_template_from_selection` `[控机/在线画布]` — 将当前选中组合保存为自定义模板
- `gmp_import_device_definition` `[只读]` — 预览 E 元件定义与图元库的匹配结果（不写入）
- `gmp_switch_space` / `gmp_switch_model` `[控机/在线画布]` — 切换前端当前工作空间或打开的模型
