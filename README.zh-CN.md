# dingtalk-miniapp-mcp

[English](README.md) | **简体中文**

面向**原生钉钉小程序（AXML / ACSS / JS / JSON）**的本地 `stdio` MCP Server 与配套研发调试 Skill（完整覆盖 Phase 1 工程闭环 + Phase 2 无头 Web 模拟器 UI 自动化）。

采用 **“瘦 MCP + 胖 Skill”** 与 **双底座子进程隔离** 架构：
- **瘦 MCP（11 个聚合工具）**：所有外部构建器、开放平台 SDK 与无头 Chrome CDP 均运行在独立子进程 Worker 中，彻底隔离 stdout 进度条与彩色输出，避免污染 MCP `stdio` JSON-RPC 通道。
- **三层能力融合**：
  - **零依赖核心**：原生钉钉小程序静态分析器（页面四件套、组件引用、微信语法误用、分包与体积检查）与显式可撤回的本地运行时 `log-bridge.js` / `dd-mock.js`。
  - **本地研发与无头模拟器（`minidev` + 原生 Chrome CDP）**：编译验证、热更新 DevServer、唤起桌面 IDE，以及无头 Web 模拟器渲染、语义快照（AXTree + `ref` 编号）、真实触控点击/输入/滚动、纯手机视口截屏与自动运行时日志采集。
  - **钉钉开放平台（`dingtalk-miniapp-opensdk` / `ding` CLI 兜底）**：支持 `accessToken` 与 `appKey + appSecret` 双鉴权，执行真机预览（含 `debug: true` 远程调试码）与代码上传（内置 dev 脚本防误传拦截）。
- **胖 Skill**：配套 [skills/dingtalk-miniprogram-dev/SKILL.md](skills/dingtalk-miniprogram-dev/SKILL.md)，固化 AI 全链路研发排错 SOP 与安全门禁。

---

## 快速开始

### 1. 安装与构建

```bash
npm install
npm run build
```

> `minidev` 与 `dingtalk-miniapp-opensdk` 已声明为 `optionalDependencies`，安装时会自动拉取；无头模拟器直接复用本机已安装的 Google Chrome / Chromium（也可通过环境变量 `CHROME_PATH` 指定）。

### 2. 接入 MCP 客户端（Claude Code / Cursor / Antigravity 等）

在客户端的 MCP 配置文件（如 `~/.gemini/config/mcp_config.json`）中添加：

```json
{
  "mcpServers": {
    "dingtalk-miniapp-mcp": {
      "command": "node",
      "args": ["/绝对路径/dingtalk-miniapp-mcp/dist/index.js"],
      "env": {
        "DINGTALK_MINIAPP_ID": "你的钉钉MiniAppId",
        "DINGTALK_TOKEN": "你的钉钉开放平台Token"
      }
    }
  }
}
```

同时将配套 Skill 目录 `skills/dingtalk-miniprogram-dev/` 接入你的 AI 助手（如 `~/.gemini/config/skills/dingtalk-miniprogram-dev/SKILL.md`）。

---

## 11 个聚合 MCP 工具

| 工具 | 用途 |
| :--- | :--- |
| `ding_env_check` | 探测 Node、桌面 IDE、`minidev`、`dingtalk-miniapp-opensdk`/`ding` 与项目凭据就绪态（脱敏） |
| `ding_project_analyze` | 零依赖静态校验 `app.json`、页面四件套、`usingComponents`、微信语法误用、分包、体积与 dev 脚本残留 |
| `ding_project_open` | 通过 `minidev ide`（或 `ding dev ide`）唤起统一版小程序开发者工具打开项目 |
| `ding_compile` | 在隔离子进程中运行 `minidev build`，返回结构化构建结果与产物路径 |
| `ding_dev_server` | 管理 `minidev dev` 热更新会话（`start` / `stop` / `status`），自动采集构建/HMR 日志 |
| `ding_simulator` | 启停/刷新无头 Web 模拟器，并支持纯手机视口裁切截屏（同步返回 PNG 图像块与保存路径） |
| `ding_snapshot` | 提取当前模拟器小程序页面的语义快照（路由、可见文本、带 `ref` 编号的可交互元素、`axTree`） |
| `ding_interact` | 在模拟器中按 `ref` / `selector` / `text` 执行真实触控 `tap`、`input`、`clear`、`scroll`，默认附带操作后最新快照 |
| `ding_logs` | 查询、智能聚类分析或清空构建日志（`build`）与运行时日志（`runtime`） |
| `ding_log_bridge` | 启停本地 `127.0.0.1` 日志接收器，生成与一键清理 `log-bridge.js` / `dd-mock.js` |
| `ding_release` | 执行钉钉开放平台真机预览（`preview`，支持 `debug` 真机调试码）与代码上传（`upload`，内置 dev 残留拦截） |

---

## 凭据配置优先级与新版后台说明

`工具显式入参` > `环境变量 (DINGTALK_MINIAPP_ID + DINGTALK_TOKEN，或 DINGTALK_APP_KEY + DINGTALK_APP_SECRET)` > `项目根目录 ding.config.json`

`ding.config.json` 参考样例见 [fixtures/sample-native-miniapp/ding.config.example.json](fixtures/sample-native-miniapp/ding.config.example.json)。所有工具返回与日志均会对 `token` / `appSecret` 自动脱敏。

> **新版钉钉后台（`/fe/ai`）提示**：日常静态体检、编译、无头 Web 模拟器 UI 交互与含顶栏/底栏截屏（`ding_simulator` / `ding_snapshot` / `ding_interact`）完全无需开放平台凭据。若项目位于新版 `/fe/ai` 后台且未暴露旧版 `qyapi_alipay_eapp_base` 权限，真机预览与上传推荐直接使用 `ding_project_open` 一键唤起桌面「小程序开发者工具」以开发者登录态操作。

---

## 使用无头模拟器的注意事项

- 模拟器底层是支付宝内核（`my=true, dd=false`）。项目若调用 `dd.*`，需先 `ding_log_bridge({ action: "install_dd_mock" })`，并在 `app.js` 顶部临时 `require('./.dingtalk-dev-mcp/dd-mock.js')`；用完执行 `cleanup` 并移除该引用。
- 模拟器无法替代真机：原生组件、真实鉴权（`dd.getAuthCode` 等）、权限弹窗仍需真机或桌面 IDE 验证。
- 桌面「小程序开发者工具」不开放调试端口，本项目只用它做预览与上传（`ding_project_open`），不对其做自动化。
- 工具在子进程中读写你的项目目录；`ding_release(upload)` 会真实上传，请先确认。

## 已知限制

- 目前仅在 macOS + Node 18+ 上验证过。
- `minidev` 为第三方 SDK，其版本升级可能影响 Worker 适配（见 `src/workers/`）。
- 本项目为非官方社区项目，与钉钉 / 阿里巴巴无隶属关系。

## 测试与验证

```bash
# 离线全量验证（类型检查 + 编译 + 单元测试 + Worker 隔离 + 11 工具 MCP 协议/stdio 集成测试）
npm run typecheck
npm run build
npm test

# 真实无头 Chrome + minidev Web 模拟器端到端验收（渲染 + 快照 + 点击变 Clicked! + 裁切截屏）
npm run test:e2e:simulator
```

## 文档

- Phase 1 设计规范：[docs/design/2026-12-31-dingtalk-miniapp-mcp-phase1-design.md](docs/design/2026-12-31-dingtalk-miniapp-mcp-phase1-design.md)
- Phase 2 设计规范：[docs/design/2026-12-31-dingtalk-miniapp-mcp-phase2-design.md](docs/design/2026-12-31-dingtalk-miniapp-mcp-phase2-design.md)
- 配套 Skill：[SKILL.md](skills/dingtalk-miniprogram-dev/SKILL.md) / [英文版 SKILL.en.md](skills/dingtalk-miniprogram-dev/SKILL.en.md)
- 架构概览（英文）：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 实现计划（历史记录）：[docs/plans/](docs/plans/)

## 参与贡献与许可

见 [CONTRIBUTING.md](CONTRIBUTING.md)（中英双语）。本项目以 [MIT](LICENSE) 协议开源。
