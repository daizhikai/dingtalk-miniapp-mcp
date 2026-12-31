---
name: dingtalk-miniprogram-dev
description: 原生钉钉小程序（AXML/ACSS/JS/JSON）本地开发、静态诊断、编译构建、无头 Web 模拟器 UI 交互与截屏验收、运行时日志排错、真机预览与代码上传 SOP。在使用 dingtalk-miniapp-mcp 工具开发或调试钉钉小程序时必须加载并遵循本指南。
---

# 原生钉钉小程序开发与调试 SOP（配合 `dingtalk-miniapp-mcp`）

配套服务版本为 v0.3.1。升级后请确认 MCP 初始化返回 0.3.1，工具清单共 14 项。模拟器操作使用 Node 22+ 和本机 Chrome 或 Chromium。

本 Skill 与 `dingtalk-miniapp-mcp`（瘦 MCP Server）配套使用，固化标准调用顺序、参数速查、排错策略与能力边界。

---

## 一、14 个聚合 MCP 工具速查

| 工具名 | 职责 | 常用入参 |
| :--- | :--- | :--- |
| `ding_env_check` | 检查 Node、桌面 IDE、`minidev`、`dingtalk-miniapp-opensdk`/`ding` 与项目凭据就绪态（脱敏） | `projectPath?` |
| `ding_project_analyze` | **零外部依赖**静态分析：`app.json`、页面四件套、组件引用、微信语法误用、分包、体积、Bridge/Mock 残留 | `projectPath` |
| `ding_project_open` | 唤起统一版「小程序开发者工具」打开项目 | `projectPath`, `projectType?` (默认 `dingtalk-biz`), `lite?`, `appPath?` |
| `ding_compile` | 隔离子进程执行 `minidev build`，返回结构化构建结果 | `projectPath`, `output?`, `minify?`, `timeoutMs?` |
| `ding_dev_server` | 管理 `minidev dev` 热更新会话并持续采集构建日志 | `action: start \| stop \| status`, `projectPath?` |
| `ding_simulator` | 管理无头 Web 模拟器（`minidev.devWebSimulator` + Chrome CDP），支持启停、刷新与截屏（默认 `clipMode: "phone"` 含顶栏导航+页面+底栏 TabBar，支持 `"page"` / `"full"`） | `action: start \| stop \| status \| reload \| screenshot \| navigate \| back \| get_route \| get_pages \| update_baseline \| wait_update \| wait_for \| wait_hidden \| get_device \| set_device \| reset_device \| batch_screenshot`, `projectPath?`, `page?`, `pageQuery?`, `clipMode?`, `savePath?` |
| `ding_snapshot` | 提取当前 Web 模拟器小程序页面的语义快照（路由、可见文本、带 `ref` 编号的可交互元素、`axTree`） | `maxElements?`, `includeAxTree?` |
| `ding_interact` | 在 Web 模拟器中执行真实触控点击（`tap`）、输入（`input`）、清空（`clear`）与滚动（`scroll`），默认返回最新快照 | `action: tap \| input \| clear \| scroll \| long_press \| swipe \| drag \| pull_refresh \| load_more \| key \| hide_keyboard`, `ref?` / `selector?` / `text?`, `value?`, `deltaY?`, `waitAfterMs?`, `returnSnapshot?` |
| `ding_scenario` | 校验并执行多步本地场景，等待断言并生成 HTML/JSON 报告 | `action: validate \| run`, `steps`, `projectPath?`, `sessionId?`, `screenshots?` |
| `ding_mock` | 本地 dd 场景配置、调用记录及清理 | `action`, `sessionId?`, `api?`, `outcome?`, `result?`, `error?`, `strict?`, `storage?`, `projectPath?` |
| `ding_network` | 请求元数据、弱网、离线和恢复 | `action`, `sessionId?`, `requestId?`, `latencyMs?` |
| `ding_logs` | 查询、智能聚类分析或清空构建日志（`build`）与运行时日志（`runtime`，含模拟器自动采集的控制台/异常） | `action: get \| analyze \| clear \| correlate`, `sessionId?`, `requestId?`, `source?`, `level?`, `keyword?`, `limit?` |
| `ding_log_bridge` | 启停 `127.0.0.1` 日志接收器，生成/清理 dev 态 `.dingtalk-dev-mcp/log-bridge.js` 与 `.dingtalk-dev-mcp/dd-mock.js` | `action: start_collector \| stop_collector \| status \| install_file \| install_dd_mock \| cleanup`, `projectPath?`, `authCode?`, `corpId?` |
| `ding_release` | 执行钉钉开放平台真机预览（`preview`，支持 `debug: true` 真机调试码）或上传（`upload`） | `action: preview \| upload`, `projectPath`, `debug?`, `version?`, `desc?`, `miniAppId?`, `token?`, `appKey?`, `appSecret?` |

---

## 可复用模拟器场景

从仓库根目录运行下面的示例，可先校验全部步骤，再用随仓库提供的样例实操。调用参数可保存为 JSON 重用。MCP 服务从其他目录启动时，请填写项目绝对路径。

```js
const steps = [
  { type: "wait", wait: { text: "Hello DingTalk MiniApp" } },
  { type: "interact", args: { action: "tap", selector: ".card" } },
  { type: "assert", expect: { kind: "text", text: "Clicked!" } },
  { type: "snapshot" }
]
ding_scenario({ action: "validate", steps })
ding_scenario({ action: "run", projectPath: "./fixtures/sample-native-miniapp", steps })
```

- `validate` 检查步骤结构和参数组合，不启动或操作会话。CSS 选择器及项目可用性在执行时确认。传 `projectPath` 要求模拟器空闲，结束后自动停止本次新会话。省略路径则借用当前会话，可用 `sessionId` 锁定。场景会尝试恢复步骤改动的设备、网络及 Mock 配置，请检查 `cleanup`。导航、输入、请求等业务副作用会保留。重载或断连可能丢失运行时存储。仅使用可信本地项目和合成数据，页面操作仍可能触发真实请求。
- 支持 1–100 步。还可用 `{type:"navigate",page:"pages/detail/index",pageQuery:"id=1"}`、`back`、`reload`、`{type:"device",device:{preset:"iphone_se"}}`、`{type:"network",profile:"offline"}`（也可用 normal、weak）和 `{type:"mock",api:"scan",outcome:"cancel"}`。输入、手势和键盘参数沿用 `ding_interact`，放在 `interact.args`，跨步骤优先用选择器。场景不提供任意脚本、上传发布、安装辅助脚本或编辑源码入口。
- `assert.expect` 示例有 `{kind:"route",route:"pages/detail/index"}`、`{kind:"text",text:"Loading",hidden:true}`、`{kind:"element",selector:".row",count:2}`、`{kind:"element",selector:".field",value:"Demo"}`、`{kind:"network",path:"/notes",failure:"offline"}`、`{kind:"logs",level:"error",count:0}`、`{kind:"mock",api:"scan",outcome:"cancel",count:1}`。值断言要求唯一元素的输入值或渲染文本相等。省略数量时默认至少一项，精确数量及消失需短暂稳定，最长 250 毫秒。网络和日志各取最近 500 条，Mock 取最近 200 条，仅统计本次运行、同一会话的记录。后台事件也可能计入，零次只代表观测时段。
- 请检查 `data.passed`、`counts`、`steps`、`htmlPath` 和 `jsonPath`。场景失败也会返回有效报告。整体 `timeoutMs` 默认 120000，含启动。单步 `stepTimeoutMs` 默认 10000，可在步骤中用 `timeoutMs` 单独设置。默认失败后跳过余下步骤，单步可设 `continueOnFailure:true`。已派发命令、留证和清理可能在截止时间后结束。
- 报告在项目外的 `outputDir`（默认系统临时目录）下新建独立目录，HTML 内嵌 PNG。报告省略原始参数、消息正文、业务路径和字段内容。默认不自动截图，可设置 `screenshots:"failure"` 或 `"all"`，也可显式加入 `{type:"screenshot"}` 步骤。显式 `"off"` 会拒绝截图步骤。图片可能暴露全部可见信息，分享前请检查。

### 断言与恢复边界

- 快照文本、定位、等待和断言均排除隐藏或完全透明祖先下的文字，文字、元素及计算样式检查排除被视口或 overflow 容器完全裁掉的内容，部分相交仍算可见，支持像素和百分比矩形 `clip-path: inset()`。快照用 `uncertainClip:true` 标注浏览器命中但裁剪范围不确定的候选，点击前复核中心命中。目标本身的裁剪无法判定时，出现和消失验证均可能返回 `uncertain_clip`，其他明确可见的文字仍可匹配。遮挡判断仍有局限。Chrome 已连接但页面尚未出现时，可用 `ding_simulator({action:"screenshot",clipMode:"full"})` 或 `fullFrame:true` 诊断，手机与页面裁切仍要求活动页面。
- 日志断言的 `keyword` 只能精确匹配保留的诊断类别，如 `TypeError`。任意业务原文即使指定 `count:0` 也会被拒绝。省略关键词可统计该级别全部记录。Mock 断言支持 `success`、`failure`、`denied`、`cancel`、`forwarded`、`unsupported` 和 `unavailable`，例如用 `{kind:"mock",api:"request",outcome:"unsupported",count:1}` 确认严格模式阻断。
- 借用会话改动 Mock 后，分别核对配置清理和 `mock storage`。`restored` 表示恢复了运行时检查点，`reseeded` 表示上下文丢失后仅恢复配置中的初始值，`detached` 表示移除了临时注入。预加载将引用插入 JS 指令序言之后，无法安全识别时拒写。若无法检查残留，即使显式允许残留也会以 `BRIDGE_CHECK_FAILED` 阻止上传，请先核对文件类型和读取权限。

## 设备、手势与批量截图

可指定预设，也可设置每边 240–1440 CSS 像素及 1–4 倍 DPR。预设按近似竖屏宽度分为 `iphone_se`（320）、`android_compact`（360）、`iphone_8`（375）、`iphone_14`（390，默认）、`android_pixel`（412）和 `iphone_max`（430）。请按项目替换路径、选择器和等待文本。

```js
ding_simulator({ action: "start", projectPath: "/path/to/app", device: { preset: "android_compact" } })
ding_simulator({ action: "set_device", device: { width: 400, height: 700, dpr: 1.5, orientation: "landscape", safeArea: { top: 12, bottom: 8, left: 15, right: 16 } } })
ding_simulator({ action: "get_device" })
ding_simulator({ action: "set_device", device: { orientation: "portrait" } })
ding_simulator({ action: "batch_screenshot", devices: [{ preset: "iphone_se" }, { preset: "iphone_max" }, { width: 360, height: 720, dpr: 2 }], wait: { selector: ".card", timeoutMs: 5000 } })
ding_simulator({ action: "reset_device" })
ding_interact({ action: "long_press", selector: ".pad", durationMs: 900 })
ding_interact({ action: "swipe", direction: "left", distance: 100, durationMs: 300 })
ding_interact({ action: "drag", x: 100, y: 240, toX: 220, toY: 320 })
ding_interact({ action: "scroll", selector: ".list", deltaY: 80 })
ding_interact({ action: "pull_refresh", selector: ".list", distance: 90 })
ding_interact({ action: "load_more", selector: ".list", distance: 90, wait: { text: "Item 21" } })
ding_interact({ action: "input", selector: ".field", value: "Demo" })
ding_interact({ action: "key", key: "Backspace" })
ding_interact({ action: "hide_keyboard" })
```

- 切换后请重新获取 ref。`device.viewport` 为实测页面区域。坐标沿用快照的手机 CSS 像素，包含导航栏偏移，PNG 尺寸为物理像素。定位条件和 x/y 二选一，起终点均须落在页面内。滑动方向支持 up/down/left/right，时长 50–5000 毫秒。
- `scroll` 在目标上派发滚轮事件。下拉刷新和上拉加载分别模拟向下和向上触摸，请先将列表移到对应边界。`dispatched` 仅表示事件已派发，业务结果请看快照或用 `wait` 确认。按键作用于当前焦点，收起键盘会令控件失焦。原生键盘占位、系统手势和硬件行为仍需真机确认。
- 安全区按最终方向填写四边内缩量，仅切换方向时采用预设内缩量。CSS 可读 `var(--safe-area-inset-bottom)` 及对应 top/left/right 变量，原生 env() 与物理刘海可能不同。页面就绪后 dd 模拟系统和屏幕信息默认跟随实测设备，显式 Mock 结果优先，启动早期调用可能读取兜底值。
- 批量操作在当前路由逐项截取 1–10 张手机 PNG，在 `outputDir`（默认系统临时目录）中新建独立子目录。检查各项 `ok`、`filePath`、`pixelWidth`、`pixelHeight` 或 `error`，再核对 `restored` 和 `restoreError`。失败也会尝试恢复设备，应用自身的尺寸变化回调可能改变页面状态。请为多次等待预留客户端超时，截图会包含页面可见数据。

## 本地 dd 场景模拟

先启动模拟器，再用 `ding_mock` 配置当前会话，无需修改项目。可带 `sessionId` 防止操作到重启后的新会话。用合成数据，勿传真实凭据或个人信息。配置后在页面触发相应动作，再查调用记录。

```js
ding_mock({ action: "configure", strict: true, storage: { theme: "demo" } })
ding_mock({ action: "configure", api: "getAuthCode", outcome: "denied" })
ding_mock({ action: "configure", api: "chooseContact", outcome: "cancel" })
ding_mock({ action: "configure", api: "scan", result: { code: "DEMO-42" } })
ding_mock({ action: "configure", api: "uploadFile", outcome: "failure", error: { error: 503, errorMessage: "demo" } })
ding_mock({ action: "status" })
ding_mock({ action: "calls", limit: 20 })
ding_mock({ action: "clear_calls" })
ding_mock({ action: "reset", api: "scan" })
ding_mock({ action: "reset" })
```

支持以下模拟方法，括号内为工具提供的别名，共用同一条规则。最后一组均支持 `Sync` 后缀。

- `getAuthCode` (`requestAuthCode`), `getCorpId`, `getCorpInfo`, `getUserInfo` (`getAuthUserInfo`)
- `complexChoose`, `chooseContact` (`chooseUser`, `chooseUsers`), `chooseDepartments` (`chooseDepartment`)
- `getLocation`, `scan` (`scanCode`), `chooseImage` (`takePhoto`, `chooseAlbum`), `chooseFile` (`chooseFiles`), `uploadFile`
- `showToast`, `hideToast`, `confirm` (`showConfirm`), `showModal`, `actionSheet` (`showActionSheet`)
- `getNetworkType`, `getSystemInfo`, `getSystemInfoSync`, `getScreenInfo`, `getScreenInfoSync`
- `setStorage`, `getStorage`, `removeStorage`, `clearStorage`, `getStorageInfo`

- `success` 为默认成功，`result` 替换整个成功对象。`denied`、`failure` 和一般的 `cancel` 走 fail，可用 `error` 覆盖错误字段。确认框取消以成功返回 `confirm: false`，操作表取消返回 `index: -1`。回调按 success 或 fail 再 complete 的顺序同步执行。无回调时返回 Promise，Sync 方法直接返回或抛错。存储使用 `{key, data}`，读取缺失键得到 `{data:null}`。
- 默认非严格模式允许转发 `httpRequest/request`、`navigateTo/redirectTo/navigateBack/switchTab/reLaunch` 和 `setNavigationBar/setNavigationBarTitle` 到可用的 my 接口，可能发出真实请求。严格模式关闭这些转发，未知方法两种模式都记录并失败。严格模式下无回调的未知调用直接抛错。严格模式不限制业务直接调用 my。
- 非严格模式下未配置 showToast 规则时，`dd.showToast` 原样传参给可用的 `my.showToast` 并返回其结果。严格模式、显式配置如 `ding_mock({action:"configure",api:"showToast",outcome:"success"})` 或平台方法不可用时均在本地模拟。
- 本地模拟仅返回合成结果，文件路径使用 `mock://`，不调起真实设备、上传、登录或显示原生弹窗。显式模拟值不会改变视口。默认网络状态跟随模拟器离线模式。仅保存最近 200 条调用元数据，省略参数与结果。单项 reset 删除对应规则，全量 reset 恢复默认非严格模拟并清空存储及调用，stop 结束会话。
- 刷新或热更新后查看 `active/applied/strict/configured/bridgeState`。逻辑上下文重建时重新应用规则和存储初值，运行时写入不会持久化。重新挂接前的启动调用可能早于规则生效。
- 若启动即依赖 dd，在启动前显式执行 `ding_mock({action:"install", projectPath})` 写入默认脚本及 app.js 托管引用，再启动并配置。已有 `ding_log_bridge(install_dd_mock)` 仍可手动引入。先加载 mock 再加载日志桥，检查 `files.loadOrder` 和 `bridgeState`。不会覆盖其他 dd 实现。
- 停止后执行 `ding_mock({action:"cleanup", projectPath})` 仅清理模拟脚本及托管引用，或用 `ding_log_bridge(cleanup)` 同时清理桥。检查 `remainingScripts` 和 `remainingAppJsReferenceLines`，旧版无校验标记、编辑过的文件及手工引用需自行核对。上传默认拦截残留。真实鉴权、权限和硬件仍需真机验证。

## 网络与日志诊断

启动模拟器后从 `status` 取 `sessionId`。先复现问题，从 `list` 复制 `requestId`，再查询详情及日志。模拟异常后务必 `reset`。

```js
ding_network({ action: "status" })
ding_network({ action: "list", sessionId, method: "GET", path: "/orders", status: 503 })
ding_network({ action: "detail", requestId })
ding_logs({ action: "correlate", requestId, windowMs: 1500 })
ding_logs({ action: "analyze", sessionId, source: "runtime" })
ding_network({ action: "weak", sessionId, latencyMs: 1200 })
ding_network({ action: "offline", sessionId })
ding_network({ action: "reset", sessionId })
ding_network({ action: "clear", sessionId })
```

- `cdp` 自动记录小程序页面可见的跨模拟器源 XHR、Fetch、图片及媒体，排除模拟器本身和采集器。`logic` 在本次 minidev 逻辑进程内临时包装 `my.request`、`my.httpRequest`，无需改项目。检查 `chrome` 和 `logicAPIs`，未挂接的 API、挂接前的启动请求、热重载切换窗口、原生流量和 WebSocket 可能不可见。
- 已有 dd 模拟脚本转发给 my 的请求可见于 `logic`。显式安装并引入日志桥后，`dd.httpRequest` 还可上报到独立采集会话 `bridge`。使用 `ding_log_bridge(status)` 的 `collector.sessionId` 查询。不同来源可能观察到同一次请求，不能直接相加。真机覆盖仍需真机确认。
- 可按 `sessionId/path/method/status/source/failure/slow/since/limit` 筛选。耗时 ≥1000 ms 标记为慢。失败分类为 `http/offline/timeout/cors/dns/refused/cancelled/transport`，缺少依据时仅记 transport。日志支持 `sessionId/requestId/since/until`，关联依据 `requestId` 为同一请求，`same_session_time_window` 仅表示同时段，不代表因果。
- 弱网为额外延迟（100–10000 ms，默认 800），页面请求延迟发送，逻辑请求延迟回调或 Promise 结算。离线拦截新请求，不取消在途请求。仅影响当前模拟器已覆盖的调用，不影响系统网络、独立日志桥或真机。重启恢复正常。
- 请求记录仅存内存，最多 500 条、15 分钟，停止后仍可按会话查阅。清空不传会话会清除全部请求及关联网络异常日志。日志独立保留最多 2000 条。只记录脱敏路径和元数据，不采集查询值、请求头或正文。控制台及桥接日志仅保留级别和已知错误类别；不要把凭据放在路径中。

## 模拟器页面控制

建议用 Node 22+ 和本机 Chrome。先启动模拟器，读取 `running`（会话存活）和 `ready`（当前页面已有文本或元素）。`status` / `get_route` 实时读取当前可见页面，`get_pages` 返回逻辑层页面栈。以下调用按项目替换路径与选择器。

```js
ding_simulator({ action: "start", projectPath, wait: { selector: ".list", timeoutMs: 20000 } })
ding_simulator({ action: "wait_hidden", text: "加载中" })
ding_interact({ action: "tap", parent: "#one", selector: ".item", attributes: { "data-id": "42" }, wait: { route: "pages/detail/index", text: "详情" } })
ding_simulator({ action: "back", wait: { selector: ".list" } })
ding_simulator({ action: "navigate", page: "pages/detail/index", pageQuery: "id=77" })
ding_simulator({ action: "wait_for", text: "已保存", timeoutMs: 5000 })
ding_simulator({ action: "stop" })
```

- `start`、`reload`、`navigate`、`back` 和交互可传 `wait`。路由按完整路径匹配，忽略开头斜杠。选择器和文本同时指定时必须匹配同一元素。`hidden: true` 等待目标消失，只有路由时表示离开该页。页面等待默认 10 秒（首次启动 15 秒），最多 60 秒。超时查看 `error.details.pageRoute` 和末次可用的 `snapshot`。启动总超时由外层 `timeoutMs` 控制。
- 原样使用最新快照的版本化 `ref`。遇到 `STALE_REF` 重新取快照，`AMBIGUOUS_ELEMENT` 时用候选的父容器或实际 DOM 属性缩小范围，`NOT_ACTIONABLE` 时检查遮挡与禁用状态。属性值精确匹配，类名建议用 CSS。定位会自动滚动。
- 同项目无额外入口或浏览器参数的重复启动复用会话。`ding_dev_server(start)` 也可复用模拟器构建，所有者为模拟器，由 `ding_simulator(stop)` 释放。若已启动独立开发服务，跨进程无法直接移交构建对象，需要显式停止独立服务后再启动模拟器。
- 查看 `buildPhase`、`compiledAt`、`rebuiltAt` 和 `hmrAt`，最后一项仅在 SDK 报告 hmr-done 时出现。用页面条件确认新内容。导航和页面栈读取依赖 minidev 的本地 rw_host 调试接口，版本不支持时可通过页面点击导航。Chrome/CDP 断开后重新调用 start，页面状态不会恢复。

### 验证下一轮保存（0.3.1 本地待发布）

在目标页面先记录尚未满足的预期，再保存文件。第二次调用传入第一次返回的 `data.baseline`。

```js
const before = await ding_simulator({action:"update_baseline", verify:{text:"Version B"}})
// 现在保存 AXML，将文字改为 Version B
await ding_simulator({action:"wait_update", baseline:before.data.baseline, timeoutMs:10000})
```

- `status.update` 按会话提供构建序号、阶段、模式、毫秒时间及文档变化。独立 `ding_dev_server(status)` 的 `sessions[].update` 只反映构建。SDK 可能合并保存，序号按观测到的构建轮次递增。没有事件时不能判断是否写盘。`patch` 和 `hmrAt` 都不能证明页面生效或状态保留。
- `verify` 可指定同一可见元素的 `selector`、`text` 或加 `hidden:true` 检查消失。唯一选择器可配 `value`（输入值或渲染文字），或 `style:{property:"background-color",equals:"rgb(34, 68, 102)"}`。JS 变更可先等无预期基线完成，再点击并用保存前另取的结果基线检查。只用合成非敏感值。
- 等待默认 10 秒，上限 60 秒。只有等待结果 `contentVerified:true` 表示本轮后两次匹配新预期，不能证明因果。省略预期只等构建和页面观测，返回 `not_checked`。普通重编译须见新文档，热补丁允许同文档。错误看 `error.details.reason`，包括无更新、原已满足、更新被覆盖及预期未达。等待成功后基线即失效，每会话最多 32 个基线、有效 5 分钟，导航、重载、重启或新一轮覆盖后重新取基线。更新后重取快照。
- 取消进行中的 MCP 等待会释放该请求。若其他等待未成功，原基线在有效期内可重试。重建来源不明（`unrelated_document`）时重新取基线。minidev 无构建 ID，仅同一构建子进程的 `STARTING` 和 `COMPILING` 配对时才合并重复通知（`sdk-pair`）。事件交错、重复开始缺少配对证据或多余终态导致 `restartRequired:true`（`restart_required`）时，先对构建所属的模拟器或独立开发服务执行 `stop` 和 `start`，再取新基线。仅重载或重取基线不能恢复。普通重编译验证要求短时间内观察到 Lyra 销毁引擎和新建页面帧。编译失败后先用无预期基线检查恢复。模拟器自建的 macOS Chrome 使用临时目录和 `--use-mock-keychain`，停止时一并回收自建 Lyra。


## 二、标准执行顺序（SOP）

每次接手或修改原生钉钉小程序项目，严格按以下阶段推进：

### 阶段 1：环境与静态自检（零成本前置排错）
1. 调用 `ding_env_check({ projectPath })` 确认当前环境能力矩阵（`readyFor`）与缺失项修复命令。
2. 调用 `ding_project_analyze({ projectPath })`：
   * 优先修复所有 `severity === "error"`（缺 `.axml`/`.js`、非法 JSON、悬空 `usingComponents`、`tabBar.items` 缺页/缺图）。
   * 处理关键 `warning`（特别是微信语法误用：`wx:if` → `a:if`、`bindtap` → `onTap`、`tabBar.list` → `tabBar.items`）。

### 阶段 2：编译验证
1. 单次改完代码后，先调用 `ding_compile({ projectPath })` 验证构建。
2. 若编译失败，立刻调用 `ding_logs({ action: "analyze", source: "build" })` 获取错误聚类，再视需要用 `ding_logs({ action: "get", source: "build", level: "error" })` 查看精确上下文。

### 阶段 3：无头 Web 模拟器 UI 交互与视觉自验（Phase 2）
1. 依赖 dd 的启动逻辑使用 `ding_mock(install)` 预加载，普通交互可在启动后使用 `ding_mock(configure)`。
2. 启动模拟器：`ding_simulator({ action: "start", projectPath, page? })`。启动期间页面 `console.*` 与未捕获异常会自动流入 `ding_logs(source: "runtime")`。
3. 语义定位与交互回归：
   * 调用 `ding_snapshot()` 获取元素 `ref`（含版本）与可见文本。
   * 调用 `ding_interact({ action: "tap" | "input" | "clear" | "scroll", ref | selector | text, value? })`，通过返回的最新快照确认交互生效。
   * 需要视觉检查布局时，调用 `ding_simulator({ action: "screenshot" })` 获取裁切后的纯手机视口截图。
   * 如遇运行时报错，调用 `ding_logs({ action: "analyze", source: "runtime" })` 定位修复后 `ding_simulator({ action: "reload" })` 复验。
4. 验收结束务必调用 `ding_simulator({ action: "stop" })` 释放无头 Chrome 与 DevServer。

### 阶段 4：真机日志排错（仅在真机专属问题时启用 Log Bridge）
若问题仅在手机钉钉或桌面 IDE 中复现：
1. 调用 `ding_log_bridge({ action: "start_collector" })`（手机局域网调试可传 `host: "0.0.0.0"`）。
2. 调用 `ding_log_bridge({ action: "install_file", projectPath })` 生成 `.dingtalk-dev-mcp/log-bridge.js`，引导用户在 `app.js` 顶部显式引入后复现，再调用 `ding_logs({ action: "analyze", source: "runtime" })`。

### 阶段 5：真机预览与安全上传（强门禁）
1. **清理 dev 态文件**：准备真机预览或上传前，**必须**执行 `ding_log_bridge({ action: "cleanup", projectPath })`，并确认 `remainingAppJsReferenceLines` 为空（如非空，先移除 `app.js` 中的 `log-bridge` / `dd-mock` 引用）。
2. **真机预览与上传（双通道策略）**：
   * **新版钉钉后台（`/fe/ai`）应用（最常见，推荐路径）**：调用 `ding_project_open({ projectPath, projectType: "dingtalk-biz" })` 一键拉起桌面「小程序开发者工具」，直接复用开发者个人登录态点击真机预览或上传。（新版 `/fe/ai` 后台已不再对 `appKey + appSecret` 开放 `qyapi_alipay_eapp_base` 权限，若 `ding_release` 报 `subcode=60011` 请勿在权限管理中反复查找，直接切换 `ding_project_open` 即可。）
   * **持有旧版持久 API Token 或已开通 `qyapi_alipay_eapp_base` 的应用**：可调用 `ding_release({ action: "preview", projectPath })`（真机远程调试加 `debug: true`）；**`ding_release({ action: "upload", ... })` 必须在得到用户明确确认后才可执行**，绝不私自触发上传。

---

## 三、参数与凭据速查

### 钉钉项目类型（`projectType`）
* `dingtalk-biz`：钉钉企业内部应用（**最常用，默认值**）
* `dingtalk-biz-custom`：钉钉企业定制应用
* `dingtalk-biz-isv`：钉钉第三方企业应用
* `dingtalk-biz-worktab-plugin`：钉钉工作台组件
* `dingtalk-personal`：钉钉第三方个人应用

### 凭据优先级与安全要求
优先级：**工具入参 > 环境变量（`DINGTALK_MINIAPP_ID` + `DINGTALK_TOKEN` 或 `DINGTALK_APP_KEY` + `DINGTALK_APP_SECRET`）> 项目根目录 `ding.config.json`**。
* `dingtalk-miniapp-opensdk` 同时支持 `accessToken`（`token`）与 `appKey + appSecret` 两种钉钉开放平台鉴权模式。
* 切勿将包含真实 `token` / `appSecret` 的 `ding.config.json` 提交到 Git 仓库（建议加入 `.gitignore`，仅提交 `ding.config.example.json`）。

---

## 四、标准错误码与应对策略

| 错误码 | 含义 | 下一步动作 |
| :--- | :--- | :--- |
| `INVALID_INPUT` | 参数缺失或组合不合法 | 补齐必填字段后重试 |
| `INVALID_PROJECT` | 目录不存在或缺少 `app.json` | 确认 `projectPath` 指向小程序源码根目录 |
| `DEPENDENCY_MISSING` | 缺少 `minidev` / `dingtalk-miniapp-opensdk` / `ding` / IDE | 按 `error.remediation` 提示安装依赖 |
| `CHROME_NOT_FOUND` | 本机未找到 Chrome / Chromium 可执行文件 | 安装 Google Chrome 或通过 `chromePath` / `CHROME_PATH` 指定路径 |
| `SIMULATOR_NOT_RUNNING` | 未启动模拟器即调用快照/交互/截屏 | 先调用 `ding_simulator({ action: "start", projectPath })` |
| `ELEMENT_NOT_FOUND` | `ding_interact` 未匹配到目标元素 | 先调用 `ding_snapshot()` 刷新元素列表后再定位 |
| `CREDENTIAL_MISSING` | 缺少 `miniAppId` 或鉴权凭据 | 配置 `DINGTALK_MINIAPP_ID` 与 `DINGTALK_TOKEN`（或 `DINGTALK_APP_KEY` + `DINGTALK_APP_SECRET`） |
| `BUILD_FAILED` | 编译报错 | 调 `ding_logs({ action: "analyze", source: "build" })` 结合静态分析修复 |
| `SDK_ERROR` | 底层 SDK / CLI / CDP 返回错误 | 查看 `error.message` 与最近日志排查 |
| `TIMEOUT` | 子进程或 CDP 超时 | 检查网络连通性或适当增大 `timeoutMs` |
| `COLLECTOR_NOT_RUNNING` | 未启 Collector 即调用 `install_file` | 先调用 `ding_log_bridge({ action: "start_collector" })` |
| `BRIDGE_PRESENT_ON_UPLOAD` | 上传前检测到 `log-bridge` 或 `dd-mock` 残留 | 先调用 `ding_log_bridge({ action: "cleanup", projectPath })` 并移除 `app.js` 引用 |

---

## 五、能力边界声明

* 无头 Web 模拟器适合验证页面布局、组件渲染、表单输入、事件流转与前端状态逻辑；凡涉及**真实钉钉客户端原生能力**（真实企业免登 `dd.getAuthCode`、钉盘预览、原生审批/选人弹窗、系统地图/相机等），仍须通过 `ding_release({ action: "preview" })` 交由手机钉钉真机验收。
