# dingtalk-dev-mcp

面向**原生钉钉小程序（AXML / ACSS / JS / JSON）**的本地 `stdio` MCP Server 与配套研发调试 Skill（Phase 1）。

采用 **“瘦 MCP + 胖 Skill”** 与 **双底座子进程隔离** 架构：
- **瘦 MCP**：仅暴露 8 个高内聚聚合工具，所有外部工具均运行在独立子进程 Worker 中，彻底隔离 stdout 进度条与彩色输出，避免污染 MCP `stdio` JSON-RPC 通道。
- **双底座分工**：
  - 本地研发层（`minidev`）：编译验证、热更新 DevServer、唤起统一版「小程序开发者工具」（`dingtalk-biz` 等项目类型）。
  - 钉钉平台层（`dingtalk-miniapp-opensdk` / `ding` CLI 兜底）：走钉钉开放平台 `miniAppId` + `token` 鉴权，执行真机预览（含 `--debug` 真机调试码）与代码上传。
  - 零外部依赖核心：内置原生钉钉小程序静态分析器（页面四件套、组件引用、微信语法误用、分包与体积检查）和显式可撤回的本地运行时 Log Bridge。
- **胖 Skill**：配套 [skills/dingtalk-miniprogram-dev/SKILL.md](skills/dingtalk-miniprogram-dev/SKILL.md)，固化 AI 研发排错 SOP 与安全门禁。

---

## 快速开始

### 1. 安装与构建

```bash
npm install
npm run build
```

### 2. 安装可选运行时底座（按需）

核心静态分析、Log Bridge 与 MCP 协议服务无需外部底座即可运行。若需在真实钉钉小程序项目上执行编译、唤起 IDE、预览与上传，请安装：

```bash
# 本地编译、DevServer 与唤起桌面 IDE
npm i -g minidev --registry=https://registry.npmmirror.com

# 钉钉开放平台真机预览与代码上传（任选其一）
npm i dingtalk-miniapp-opensdk
# 或全局安装钉钉 CLI
npm i -g dingtalk-design-cli --registry=https://registry.npmmirror.com
```

### 3. 接入 MCP 客户端（Claude Code / Cursor / Antigravity 等）

在客户端的 MCP 配置文件中添加：

```json
{
  "mcpServers": {
    "dingtalk-dev-mcp": {
      "command": "node",
      "args": ["/绝对路径/dingtalk-dev-mcp/dist/index.js"],
      "env": {
        "DINGTALK_MINIAPP_ID": "你的钉钉MiniAppId",
        "DINGTALK_TOKEN": "你的钉钉开放平台Token"
      }
    }
  }
}
```

也可将配套 Skill 目录 `skills/dingtalk-miniprogram-dev/` 接入你的 AI 助手，获得完整的 SOP 引导。

---

## 8 个聚合 MCP 工具

| 工具 | 用途 |
| :--- | :--- |
| `ding_env_check` | 探测 Node、桌面 IDE、`minidev`、`dingtalk-miniapp-opensdk`/`ding` 与项目凭据就绪态（脱敏） |
| `ding_project_analyze` | 零依赖静态校验 `app.json`、页面四件套、`usingComponents`、微信语法误用、分包、体积与 Bridge 残留 |
| `ding_project_open` | 通过 `minidev ide`（或 `ding dev ide`）唤起统一版小程序开发者工具打开项目 |
| `ding_compile` | 在隔离子进程中运行 `minidev build`，返回结构化构建结果与产物路径 |
| `ding_dev_server` | 管理 `minidev dev` 热更新会话（`start` / `stop` / `status`），自动采集构建/HMR 日志 |
| `ding_logs` | 查询、智能聚类分析或清空构建日志（`build`）与运行时日志（`runtime`） |
| `ding_log_bridge` | 启停本地 `127.0.0.1` HTTP 日志接收器（带 `X-Bridge-Token`），生成与一键清理 dev 态 `.dingtalk-dev-mcp/log-bridge.js` |
| `ding_release` | 执行钉钉开放平台真机预览（`preview`，支持 `debug` 真机调试码）与代码上传（`upload`，内置 Bridge 残留拦截） |

---

## 凭据配置优先级

`工具显式入参` > `环境变量 (DINGTALK_MINIAPP_ID + DINGTALK_TOKEN，或 DINGTALK_APP_KEY + DINGTALK_APP_SECRET)` > `项目根目录 ding.config.json`

`ding.config.json` 参考样例见 [fixtures/sample-native-miniapp/ding.config.example.json](fixtures/sample-native-miniapp/ding.config.example.json)。所有工具返回与日志均会对 `token` / `appSecret` 自动脱敏。

---

## 测试与验证

仓库内置最小原生钉钉小程序样例（`fixtures/sample-native-miniapp/`）与三层 Vitest 测试套件（核心单测、Worker 隔离测试、MCP 内存与真实 `stdio` 集成测试）：

```bash
npm run typecheck
npm run build
npm test
```

## 文档

- Phase 1 设计规范：[docs/superpowers/specs/2026-12-31-dingtalk-dev-mcp-phase1-design.md](docs/superpowers/specs/2026-12-31-dingtalk-dev-mcp-phase1-design.md)
- Phase 1 实施计划：[docs/superpowers/plans/2026-12-31-dingtalk-dev-mcp-phase1.md](docs/superpowers/plans/2026-12-31-dingtalk-dev-mcp-phase1.md)
- 配套 Skill：[skills/dingtalk-miniprogram-dev/SKILL.md](skills/dingtalk-miniprogram-dev/SKILL.md)
