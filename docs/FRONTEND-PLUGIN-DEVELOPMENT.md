# 通用前端插件制作规范

## 目标

插件是随主应用构建的内部受信 TypeScript 模块。插件通过宿主 `PluginHost` 扩展界面和能力，不直接操作应用内部实现。

## 基本契约

```ts
export const plugin = {
  manifest: {
    id: "team.feature",
    version: "1.0.0",
    name: "示例插件",
    permissions: [],
    toolbar: { label: "示例", icon: "■", order: 100 }, // 右侧悬浮工具栏入口
    panel: true                                        // 拥有独立弹出面板
  },
  setup(host) {
    return () => { /* 清理资源 */ };
  },
  renderPanel(props) {
    return <div>插件自己的配置和操作都在这里</div>;
  }
};
```

`id` 必须稳定且全局唯一，版本使用语义化版本。每次注册都保存并执行 `dispose()`；事件、请求、DOM 观察器和定时器不能在插件卸载后残留。

## 目录与界面形态

每个业务插件独占 `src/plugins/<plugin>/`，共享基础设施留在 `src/plugins` 根目录。目录至少包含 `manifest.ts`（单一来源）、`plugin.tsx`、`Panel.tsx`；面板以外不再向顶栏等宿主位置注册操作。

只有已加载（setup 成功）的插件出现在右侧悬浮工具栏，图标即入口，名称走 tooltip。点击后在独立弹出面板中展示该插件的全部配置与操作。插件面板容器不遮挡画布（`mask={false}` + `wrapClassName="plugin-panel-modal"`），因此面板内可以发起拖拽落图；不要在 `dragstart` 时关闭面板，否则拖拽源消失会导致拖拽中断，应在落图成功后由插件关闭面板。

## 能力范围

允许使用：

- 宿主 UI 扩展点：顶栏、左右面板、画布 overlay、右键菜单、设置和路由出口；
- 受控命令和事件；
- `appFetch` 请求/响应 middleware；
- runtime 只读快照和白名单 getter；
- 宿主声明的 DOM mount/observe 点。

禁止：

- 直接持有完整 `__appScope`；
- 任意 `document.querySelector` 或修改宿主私有 DOM；
- 全局 fetch 猴子补丁；
- 直接操作 runtime WebSocket；
- 直接 mutate 模型对象；
- 输出模型内容、凭据或接口响应中的敏感信息到日志。

## HTTP 规范

请求 middleware 按 priority 从小到大执行，响应 middleware 从大到小执行。响应修改返回新的 `Response`。必须传递 `AbortSignal`，异常回退原请求/响应；短路响应需要 `http.shortCircuit` 权限，并且必须校验响应结构。

## 模型修改规范

通过宿主 command/state setter 修改模型，复用模型归一化、撤销/重做和 dirty 状态。异步回调必须读取最新 scope，不捕获挂载时快照。状态估计等外部计算必须先校验模型标识、结果版本、量测标识和值类型，再批量写回。

批量导入预设模型走已有装配入口，不要逐条调 `programmaticAddDevice`（每次都会推一次撤销快照）：

- 新建为方案下的模型：`programmaticCreateBlankProject(name, schemeId, modelType, { nodes, edges, canvasWidth, canvasHeight })`，`schemeId` 用方案树里的数值 `schemeId`（没有时回退 `Number(id)`），`modelType` 取值限 `MODEL_TYPES`；
- 作为模板落到当前画布：`dropGraphTemplate(template, svgPoint, { keepNames: true })`，`template.clipboard.edges` 必须是 `CanvasClipboardEdge[]`（`{ edge, routePoints }`）。

拖到画布前用 `screenToSvgPoint(svgRef.current, event.clientX, event.clientY)` 换算坐标，并先判断落点在画布矩形内。

画布在「路由未就绪」阶段直接按 `edge.routePoints` 画线（`routeEdgesForSavedPathRendering`）：程序化生成的边如果只有 `sourcePoint`/`targetPoint`，会画成两端直连的斜线。生成后调 `routeEdgesForStoredRendering(nodes, edges, { width, height })`，把返回的 `points` 写进 `edge.routePoints`，连线才是正交折线。

母线端子 id 由 `synchronizeBusTerminalsWithEdges` 按**边数组顺序**分配，锚点默认套固定表，与几何无关。生成预设/模板时先用 `synchronizeBusTerminalsWithEdges(nodes, edges)` 拿到端子，再把每个端子的 `anchor` 改成朝向它所连设备的一侧（`anchor` 是相对尺寸的比例，±0.5 为边界），否则连线会从母线背面绕出来，看起来就是「横穿母线」。

注意母线在画面上只是一条厚度 `max(8, height/3)` 的横条（`staticRenderUtils.renderBusGlyphRect`），不是整个节点外框。锚点落在 `±0.5` 的上下边时，线路端点会离看得见的母排 6~12 px，看起来就是「线在母线附近断开了」。母排上的锚点要压在厚度带内：横向出线 `y ∈ ±(max(8, height/3)/2)/height`，纵向出线同理落在母排的上/下表面；宿主加载时也会把已存端点和端子夹回这条带，直接用固定锚点表会重新踩到同一个坑。

支路设备要按两端母线的相对方向摆正：纵向连接时 `rotation: 90 | 270`，横向连接时 `rotation: 0` 加上 `scaleX: -1` 镜像，让 `t1` 始终朝向起点母线。设备横着躺在纵向连线上时，走线只能「竖走 → 横穿设备 → 再竖走」，看着就是一团折返。摆正后还要检查两件事：`nodeRect` 之类包围盒必须按旋转交换宽高（否则重叠检测与铺开都会算错），以及路由出来的折线是否横穿同一条带里的其它图元——路由只认端子朝向，遇到并排设备会直接穿过去，需要在生成阶段换一条仍正交的绕行路径。

算例自带地理坐标（MATPOWER / OpenDSS 的母线坐标）时直接按坐标铺开，不要跑分层布局：分层会把电网里成片的厂站和馈线打散。坐标要先用「相邻母线中位距离」换算成像素并钳制总跨度，否则几百万英尺的原始坐标会得到一张不可操作的画布。宿主路由 `routeEdgesForStoredRendering` 实测约 10 ms/条，几百条边就要几十秒，所以只在小算例（≤160 条边）上用它；更大的算例生成直角折线（必要时在有向候选里挑一条压到图元最少的），保证「路由未就绪」阶段也不会出现斜线。


## 测试要求

插件必须覆盖 manifest 校验、权限、UI 渲染、请求顺序、异常隔离、取消、dispose 和业务数据映射。测试不能依赖未跟踪的本机 `data/` 样本；使用合成模型或仓库 fixture。

## 构建、启用和部署

插件加入 `src/plugins/builtinPlugins.ts`，随主应用一起构建，执行 `pnpm tsc --noEmit`、对应 Vitest 测试和 `pnpm build`。启用状态按插件 ID 持久化。支持热卸载的插件可立即关闭；不支持热启用/热关闭的插件必须显示“需要重启应用/服务”，切换状态标记为待生效，不得伪造运行中状态。

发布前检查：ID/版本有效、权限最小化、错误边界存在、所有资源可清理、无敏感日志、契约测试通过、文档同步。
