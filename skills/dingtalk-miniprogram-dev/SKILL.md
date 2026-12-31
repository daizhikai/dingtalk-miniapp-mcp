---
name: dingtalk-miniprogram-dev
description: 原生钉钉小程序（AXML/ACSS/JS/JSON）本地开发、静态诊断、编译构建、无头 Web 模拟器 UI 交互与截屏验收、运行时日志排错、真机预览与代码上传 SOP。在使用 dingtalk-miniapp-mcp 工具开发或调试钉钉小程序时必须加载并遵循本指南。
---

# 原生钉钉小程序开发与调试 SOP（配合 `dingtalk-miniapp-mcp`）

本 Skill 与 `dingtalk-miniapp-mcp`（瘦 MCP Server）配套使用，固化标准调用顺序、参数速查、排错策略与能力边界。

---

## 一、11 个聚合 MCP 工具速查

| 工具名 | 职责 | 常用入参 |
| :--- | :--- | :--- |
| `ding_env_check` | 检查 Node、桌面 IDE、`minidev`、`dingtalk-miniapp-opensdk`/`ding` 与项目凭据就绪态（脱敏） | `projectPath?` |
| `ding_project_analyze` | **零外部依赖**静态分析：`app.json`、页面四件套、组件引用、微信语法误用、分包、体积、Bridge/Mock 残留 | `projectPath` |
| `ding_project_open` | 唤起统一版「小程序开发者工具」打开项目 | `projectPath`, `projectType?` (默认 `dingtalk-biz`), `lite?`, `appPath?` |
| `ding_compile` | 隔离子进程执行 `minidev build`，返回结构化构建结果 | `projectPath`, `output?`, `minify?`, `timeoutMs?` |
| `ding_dev_server` | 管理 `minidev dev` 热更新会话并持续采集构建日志 | `action: start \| stop \| status`, `projectPath?` |
| `ding_simulator` | 管理无头 Web 模拟器（`minidev.devWebSimulator` + Chrome CDP），支持启停、刷新与截屏（默认 `clipMode: "phone"` 含顶栏导航+页面+底栏 TabBar，支持 `"page"` / `"full"`） | `action: start \| stop \| status \| reload \| screenshot`, `projectPath?`, `page?`, `pageQuery?`, `clipMode?`, `savePath?` |
| `ding_snapshot` | 提取当前 Web 模拟器小程序页面的语义快照（路由、可见文本、带 `ref` 编号的可交互元素、`axTree`） | `maxElements?`, `includeAxTree?` |
| `ding_interact` | 在 Web 模拟器中执行真实触控点击（`tap`）、输入（`input`）、清空（`clear`）与滚动（`scroll`），默认返回最新快照 | `action: tap \| input \| clear \| scroll`, `ref?` / `selector?` / `text?`, `value?`, `deltaY?`, `waitAfterMs?`, `returnSnapshot?` |
| `ding_logs` | 查询、智能聚类分析或清空构建日志（`build`）与运行时日志（`runtime`，含模拟器自动采集的控制台/异常） | `action: get \| analyze \| clear`, `source?`, `level?`, `keyword?`, `limit?` |
| `ding_log_bridge` | 启停 `127.0.0.1` 日志接收器，生成/清理 dev 态 `.dingtalk-dev-mcp/log-bridge.js` 与 `.dingtalk-dev-mcp/dd-mock.js` | `action: start_collector \| stop_collector \| status \| install_file \| install_dd_mock \| cleanup`, `projectPath?`, `authCode?`, `corpId?` |
| `ding_release` | 执行钉钉开放平台真机预览（`preview`，支持 `debug: true` 真机调试码）或上传（`upload`） | `action: preview \| upload`, `projectPath`, `debug?`, `version?`, `desc?`, `miniAppId?`, `token?`, `appKey?`, `appSecret?` |

---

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
1. **如项目强依赖 `dd.*` API**：Web 模拟器底层运行在支付宝内核（`my=true, dd=false`）。可先调用 `ding_log_bridge({ action: "install_dd_mock", projectPath })` 生成 dev 态 `dd-mock.js`，并在 `app.js` 顶部临时引入（发版前务必清理）。
2. 启动模拟器：`ding_simulator({ action: "start", projectPath, page? })`。启动期间页面 `console.*` 与未捕获异常会自动流入 `ding_logs(source: "runtime")`。
3. 语义定位与交互回归：
   * 调用 `ding_snapshot()` 获取元素 `ref`（`e1`, `e2`...）与可见文本。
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
