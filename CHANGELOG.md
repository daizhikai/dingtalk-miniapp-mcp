# Changelog / 更新日志

## 0.3.1 — Unreleased / 待发布

- Added `ding_simulator(update_baseline / wait_update)` and session-local build progress to distinguish SDK events, document changes and verified visible results. Existing 14 tools and default refresh behavior remain. A hot patch event alone cannot confirm rendering or preserve state.
- 新增 `ding_simulator(update_baseline / wait_update)` 和会话内构建进度，分开报告 SDK 事件、文档变化与可见结果验证。保留原有 14 个工具和默认刷新行为，热补丁事件本身不代表页面生效或状态保留。

- Fixed overflow and inset clipping, uncertain masks, cancelled waits consuming baselines, ambiguous build sequences and unrelated frame reloads. Unmatched build streams require a session restart. Clean up simulator helpers and isolate temporary Chrome keychain use on macOS.
- 修复 overflow、inset 和不确定蒙版误判、取消后基线被消耗、构建交错和无关重载误归因。无法配对的构建事件要求重启会话。回收模拟器子进程，隔离 macOS 临时 Chrome 钥匙串访问。

## 0.3.0

### English

Compared with the 0.2.0 source baseline, `dingtalk-miniapp-mcp` keeps all 11 existing tools and adds **ding_network**, **ding_mock** and **ding_scenario**, bringing the total to 14.

#### Simulator changes

1. Distinguish a running process from a ready page. Wait for routes and visible content, navigate and go back, reuse builds, and detect stale snapshot references.
2. Inspect session-scoped requests, correlate network and runtime diagnostics, and simulate latency or offline operation.
3. Configure local dd outcomes, strict mode and storage. Inspect sanitized call metadata and optionally preload a managed helper.
4. Reflow pages across device presets and custom sizes. Use touch gestures, keyboard actions and batch PNG capture with device restoration.
5. Validate and run declarative scenarios with bounded waits, assertions, failure evidence and local HTML/JSON reports.

#### Seven fixes

- Exclude transparent descendants from visible text and snapshots.
- Reject unsupported log assertion keywords instead of treating missing evidence as zero matches. Use retained labels such as `TypeError`.
- Reapply and verify Mock configuration after borrowed-session reloads. Storage marked `reseeded` contains only initial values.
- Preserve JS directive prologues, BOM and line endings on preload and cleanup. Acorn is now a direct runtime dependency.
- Accept exact Mock outcomes including `unsupported` and `unavailable`.
- Block upload with `BRIDGE_CHECK_FAILED` when development helper checks cannot establish whether leftovers exist.
- Allow full-window screenshots before the application frame is ready.

#### Upgrade and limits

Use Node 18+ for the server. For simulation use Node 22+, local Chrome/Chromium and optional `minidev`. Its setup may download assets. Preview and upload need separate credentials and the optional DingTalk SDK or CLI. From a source checkout run `npm ci` and `npm run build`. For a local tarball use `npm install ./dingtalk-miniapp-mcp-0.3.0.tgz` in a separate tools directory. Keep the stdio entry at `dist/index.js`, refresh the companion Skill, restart the client and verify version 0.3.0 and 14 tools.

Refresh refs after layout or page changes. Check scenario `data.passed` and `cleanup`. Redacted diagnostics are bounded and may include background events. Screenshots can expose visible data, including in HTML reports. Use synthetic projects and protect local artifacts. Page actions may send real requests. Borrowed sessions retain app side effects. Validate native permissions, keyboard behavior and device-specific layout on hardware. The simulator was exercised on macOS with Node 26.

### 简体中文

相较 0.2.0 源码基线，`dingtalk-miniapp-mcp` 保留原有 11 个工具，新增 **ding_network**、**ding_mock**、**ding_scenario**，合计 14 个。

#### 模拟器更新

1. 区分进程运行与页面就绪，支持路由和可见内容等待、导航返回、构建复用及快照引用过期检测。
2. 按会话查看请求，关联网络和运行异常，模拟延迟与断网。
3. 配置本地 dd 返回值、严格模式与存储，查看脱敏调用记录，可选择预加载托管脚本。
4. 按预设或自定义尺寸重排页面，支持触摸手势、键盘操作、批量 PNG 截图与设备恢复。
5. 校验并运行声明式场景，支持有时限的等待与断言、失败留证和本地 HTML/JSON 报告。

#### 七项修复

- 可见文本与快照排除透明后代。
- 拒绝不可观测的日志断言关键词，避免将证据不足判为零次。可使用 `TypeError` 等保留类别。
- 借用会话重载后重新应用并核验 Mock 配置。存储状态为 `reseeded` 时仅恢复初始值。
- 预加载和清理保留 JS 指令序言、BOM 与换行。Acorn 成为直接运行依赖。
- 支持精确断言 `unsupported`、`unavailable` 等 Mock 结果。
- 无法确认开发脚本残留时以 `BRIDGE_CHECK_FAILED` 阻止上传。
- 业务页面尚未就绪时也可截取完整窗口。

#### 升级与限制

服务要求 Node 18+。模拟器使用 Node 22+、本机 Chrome/Chromium 和可选依赖 `minidev`，安装时可能下载资源。预览和上传另需凭据及可选钉钉 SDK 或 CLI。源码升级后执行 `npm ci` 和 `npm run build`。使用本地包时，在独立工具目录执行 `npm install ./dingtalk-miniapp-mcp-0.3.0.tgz`。stdio 入口仍为 `dist/index.js`。同步更新 Skill，重启客户端，确认版本为 0.3.0、工具数为 14。

页面或布局变化后重新获取 ref。检查场景的 `data.passed` 和 `cleanup`。脱敏诊断记录有容量限制，可能包含后台事件。截图及内嵌图片的 HTML 报告可能暴露页面数据，请使用合成项目并妥善保存产物。页面操作可能发出真实请求，借用会话无法撤销业务副作用。原生权限、键盘和设备特有布局仍需真机确认。模拟器实操环境为 macOS 和 Node 26。
