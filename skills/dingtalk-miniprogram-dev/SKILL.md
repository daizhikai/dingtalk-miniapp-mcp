---
name: dingtalk-miniprogram-dev
description: 原生钉钉小程序（AXML/ACSS/JS/JSON）本地开发、静态诊断、编译构建、运行时日志排错、真机预览与代码上传 SOP。在使用 dingtalk-dev-mcp 工具开发或调试钉钉小程序时必须加载并遵循本指南。
---

# 原生钉钉小程序开发与调试 SOP（配合 `dingtalk-dev-mcp`）

本 Skill 与 `dingtalk-dev-mcp`（瘦 MCP Server）配套使用，固化标准调用顺序、参数速查、排错策略与 Phase 1 能力边界。

---

## 一、8 个聚合 MCP 工具速查

| 工具名 | 职责 | 常用入参 |
| :--- | :--- | :--- |
| `ding_env_check` | 检查 Node、桌面 IDE、`minidev`、`dingtalk-miniapp-opensdk`/`ding` 与项目凭据就绪态（脱敏） | `projectPath?` |
| `ding_project_analyze` | **零外部依赖**静态分析：`app.json`、页面四件套、组件引用、微信语法误用、分包、体积、Bridge 残留 | `projectPath` |
| `ding_project_open` | 唤起统一版「小程序开发者工具」打开项目 | `projectPath`, `projectType?` (默认 `dingtalk-biz`), `lite?`, `appPath?` |
| `ding_compile` | 隔离子进程执行 `minidev build`，返回结构化构建结果 | `projectPath`, `output?`, `minify?`, `timeoutMs?` |
| `ding_dev_server` | 管理 `minidev dev` 热更新会话并持续采集构建日志 | `action: start \| stop \| status`, `projectPath?` |
| `ding_logs` | 查询、智能聚类分析或清空构建日志（`build`）与运行时日志（`runtime`） | `action: get \| analyze \| clear`, `source?`, `level?`, `keyword?`, `limit?` |
| `ding_log_bridge` | 启停 `127.0.0.1` 日志接收器，生成/清理显式 dev 态 `.dingtalk-dev-mcp/log-bridge.js` | `action: start_collector \| stop_collector \| status \| install_file \| cleanup`, `projectPath?`, `host?`, `port?` |
| `ding_release` | 执行钉钉开放平台真机预览（`preview`，支持 `debug: true` 真机调试码）或上传（`upload`） | `action: preview \| upload`, `projectPath`, `debug?`, `version?`, `desc?`, `miniAppId?`, `token?` |

---

## 二、标准执行顺序（SOP）

每次接手或修改原生钉钉小程序项目，严格按以下阶段推进：

### 阶段 1：环境与静态自检（零成本前置排错）
1. 调用 `ding_env_check({ projectPath })` 确认当前环境能力矩阵（`readyFor`）与缺失项修复命令。
2. 调用 `ding_project_analyze({ projectPath })`：
   * 优先修复所有 `severity === "error"`（缺 `.axml`/`.js`、非法 JSON、悬空 `usingComponents`、`tabBar.items` 缺页/缺图）。
   * 处理关键 `warning`（特别是微信语法误用：`wx:if` → `a:if`、`bindtap` → `onTap`、`tabBar.list` → `tabBar.items`）。

### 阶段 2：编译验证与持续开发
1. 单次改完代码后，先调用 `ding_compile({ projectPath })` 验证构建。
2. 若编译失败，立刻调用 `ding_logs({ action: "analyze", source: "build" })` 获取错误聚类，再视需要用 `ding_logs({ action: "get", source: "build", level: "error" })` 查看精确上下文。
3. 需要高频改代码并在桌面 IDE 实时热更新时：
   * 调用 `ding_dev_server({ action: "start", projectPath })`
   * 如本机已安装桌面 IDE，可调用 `ding_project_open({ projectPath, projectType: "dingtalk-biz" })`

### 阶段 3：运行时日志与接口异常定位（按需启用 Log Bridge）
当编译通过但页面运行报错、白屏或 `dd.httpRequest` 失败时：
1. 调用 `ding_log_bridge({ action: "start_collector" })`（若手机真机需通过局域网访问本机，显式传 `host: "0.0.0.0"`）。
2. 调用 `ding_log_bridge({ action: "install_file", projectPath })` 生成独立的 `.dingtalk-dev-mcp/log-bridge.js`。
3. 工具**不会静默篡改业务代码**；向用户展示返回的引入指引（在 `app.js` 顶部显式 `require('./.dingtalk-dev-mcp/log-bridge')`，可选在 `App.onError` 中调用 `captureError(err)`）。
4. 请用户在 IDE 模拟器或手机钉钉中复现问题后，调用 `ding_logs({ action: "analyze", source: "runtime" })` 与 `ding_logs({ action: "get", source: "runtime" })` 定位根因并修复。

### 阶段 4：真机预览与安全上传（强门禁）
1. **真机预览**：调用 `ding_release({ action: "preview", projectPath })` 生成预览二维码；需要手机连 Chrome DevTools 调试时加 `debug: true`。
2. **清理调试桥**：在准备上传前，**必须**执行 `ding_log_bridge({ action: "cleanup", projectPath })`，并确认 `remainingAppJsReferenceLines` 为空（若非空，先移除 `app.js` 中的引用）。
3. **人工确认门禁**：`ding_release({ action: "upload", ... })` 会向钉钉开放平台提交新开发版本，**必须在得到用户明确确认后才可执行**，不要私自触发上传。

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
* 切勿将包含真实 `token` / `appSecret` 的 `ding.config.json` 提交到 Git 仓库（建议将其加入 `.gitignore`，仅提交 `ding.config.example.json`）。
* 所有 MCP 响应与日志会自动脱敏 `token` / `appSecret`，排查时切勿要求用户把明文凭据写入源码文件。

---

## 四、标准错误码与应对策略

| 错误码 | 含义 | 下一步动作 |
| :--- | :--- | :--- |
| `INVALID_INPUT` | 参数缺失或组合不合法 | 补齐必填字段后重试 |
| `INVALID_PROJECT` | 目录不存在或缺少 `app.json` | 确认 `projectPath` 指向小程序源码根目录（而非父目录） |
| `DEPENDENCY_MISSING` | 缺少 `minidev` / `dingtalk-miniapp-opensdk` / `ding` / IDE | 按 `error.remediation` 提示安装依赖；静态分析仍可直接执行 |
| `CREDENTIAL_MISSING` | 缺少 `miniAppId` 或 `token` | 引导用户设置 `DINGTALK_MINIAPP_ID` 与 `DINGTALK_TOKEN` 环境变量或 `ding.config.json` |
| `BUILD_FAILED` | 编译报错 | 调 `ding_logs({ action: "analyze", source: "build" })` 结合静态分析定位修复 |
| `SDK_ERROR` | 底层 SDK / CLI 返回错误 | 查看 `error.message` 与最近构建日志排查 |
| `TIMEOUT` | 子进程执行超时并已回收 | 检查网络代理/开放平台连通性或调大 `timeoutMs` |
| `COLLECTOR_NOT_RUNNING` | 未启 Collector 即调用 `install_file` | 先调用 `ding_log_bridge({ action: "start_collector" })` |
| `BRIDGE_PRESENT_ON_UPLOAD` | 上传前检测到 Log Bridge 残留 | 先调用 `ding_log_bridge({ action: "cleanup", projectPath })` 并移除 `app.js` 引用 |

---

## 五、Phase 1 能力边界声明（避免幻觉）

* Phase 1 **不支持**自动化操控小程序 IDE 模拟器 UI（无元素语义快照、无自动点击/输入、无自动截屏）。
* 凡涉及页面视觉验收、真实钉钉免登（`dd.getAuthCode`）、选人/审批/钉盘等原生 `dd.*` 交互验证，应通过 `ding_project_open` 或 `ding_release({ action: "preview" })` 交由开发者在 IDE 模拟器或手机钉钉中确认，切勿编造未验证的页面渲染结果。
