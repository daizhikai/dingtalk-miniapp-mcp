# dingtalk-miniapp-mcp Phase 1 设计规范

- **日期**：2026-12-31
- **适用范围**：原生钉钉小程序（AXML / ACSS / JS / JSON）本地开发、诊断、预览与上传闭环
- **形态**：本地 `stdio` MCP Server + 配套研发调试 Skill（“瘦 MCP + 胖 Skill”）
- **状态**：待评审

---

## 1. 背景与目标

### 1.1 背景
钉钉小程序开发者工具已合并入支付宝「小程序开发者工具」，阿里/钉钉官方并未提供类似微信 `miniprogram-automator` 的官方模拟器 UI 自动化接口，且本地研发（`minidev`）与钉钉开放平台发版（`dingtalk-miniapp-opensdk` / `ding`）分属两套工具链与鉴权体系。

### 1.2 Phase 1 目标
构建一套低耦合、可离线验证、可直接接入主流本地 AI 编程助手（Claude Code / Cursor / Antigravity 等）的 `dingtalk-miniapp-mcp` Phase 1 工具链，打通原生钉钉小程序的核心闭环：
1. 环境与项目配置自检（Node / IDE / `minidev` / `dingtalk-miniapp-opensdk` / `ding` / 凭据就绪态）
2. 零外部依赖的原生钉钉小程序静态分析（页面四件套、JSON 合法性、组件引用、分包与体积）
3. 唤起桌面小程序开发者工具打开项目（`dingtalk-biz` 等项目类型）
4. 独立子进程隔离的编译验证（`minidev build`）与热更新开发服务（`minidev dev`）
5. 构建日志 + 运行时日志（显式可撤回的轻量 Log Bridge）统一采集与智能聚类分析
6. 钉钉开放平台真机预览（含真机调试码）与开发版上传（含发版前防误传拦截）
7. 配套“胖 Skill”文档，固化 AI 调用顺序、排错 SOP 与边界约束

### 1.3 明确的非目标（Out of Scope for Phase 1）
- 不实现模拟器 UI 元素快照（`snapshot`）、模拟点击/输入（`tap` / `input`）或屏幕截图（留作 Phase 2 PoC 评估）
- 不提供远程多租户 HTTP/SSE MCP 服务（仅支持本地 `stdio` 传输）
- 不自动篡改业务源码或改写编译产物来无感注入调试脚本
- 不覆盖 H5 微应用或 Taro / uni-app 框架编译编排（原生钉钉小程序优先）

---

## 2. 技术栈与总体架构

### 2.1 技术栈
- **运行时**：Node.js >= 18（ESM）
- **语言**：TypeScript（`strict: true`，`NodeNext` 模块解析）
- **MCP SDK**：`@modelcontextprotocol/sdk`（`McpServer` + `StdioServerTransport`）
- **参数校验**：`zod`
- **测试**：`vitest`
- **外部工具链底座**：
  - `minidev`（本地编译、DevServer、唤起桌面 IDE）— 运行时按需探测与动态加载（可选依赖 / 全局 CLI 探测）
  - `dingtalk-miniapp-opensdk`（钉钉开放平台预览、上传）— 运行时按需探测与动态加载，支持 `ding` CLI 兜底

### 2.2 四层解耦架构

```text
MCP Client (Claude Code / Cursor / Antigravity)
        │  stdio (JSON-RPC 2.0)        ▲ 引导 SOP
        ▼                              │
┌──────────────────────────────────────┴────────────────────────┐
│ 1. Tool Layer (src/tools/*)                                   │
│    8 个聚合 MCP 工具：入参校验、服务编排、统一响应信封          │
└───────────────────────────────┬───────────────────────────────┘
                                │
┌───────────────────────────────▼───────────────────────────────┐
│ 2. Core Services (src/core/*)                                 │
│  - ProjectConfigResolver  (解析项目配置与凭据优先级/脱敏)        │
│  - StaticAnalyzer         (原生小程序文件/配置/组件/分包校验)    │
│  - SessionManager         (管理 DevServer 活跃会话与退出回收)    │
│  - LogStore               (环形缓冲存储 + 错误智能聚类分析)      │
│  - LogCollector           (127.0.0.1 HTTP 日志接收服务)         │
│  - LogBridgeManager       (生成/检测/清理显式 dev 桥接脚本)      │
└───────────────────────────────┬───────────────────────────────┘
                                │
┌───────────────────────────────▼───────────────────────────────┐
│ 3. Isolated Adapters & Workers (src/adapters/*, src/workers/*)│
│  - MinidevAdapter   ──IPC──▶ minidev-worker (build/dev/ide)   │
│  - DingtalkAdapter  ──IPC──▶ dingtalk-worker (preview/upload) │
│  - EnvironmentProbe         (探测 Node/CLI/IDE 安装路径与进程)   │
└───────────────────────────────────────────────────────────────┘

配套层：skills/dingtalk-miniprogram-dev/SKILL.md
```

### 2.3 仓库目录结构

```text
dingtalk-miniapp-mcp/
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── README.md
├── docs/
│   └── superpowers/
│       └── specs/
│           └── 2026-12-31-dingtalk-miniapp-mcp-phase1-design.md
├── src/
│   ├── index.ts                      # 可执行入口：创建 McpServer 并绑定 StdioServerTransport + 信号清理
│   ├── server.ts                     # createServer(deps?) 工厂函数（支持测试依赖注入）
│   ├── types.ts                      # 统一响应信封、错误码、领域模型接口
│   ├── utils/
│   │   ├── ansi.ts                   # ANSI 转义符清理
│   │   ├── redact.ts                 # Token / 敏感字段脱敏工具
│   │   └── response.ts               # ok() / fail() 统一 MCP 响应封装
│   ├── core/
│   │   ├── project-config.ts         # 读取 mini.project.json / ding.config.json / 环境变量凭据
│   │   ├── static-analyzer.ts        # 原生钉钉小程序静态分析器
│   │   ├── log-store.ts              # 环形日志缓冲 + 错误分类聚类分析
│   │   ├── log-collector.ts          # 本地 HTTP 日志接收服务（127.0.0.1 + X-Bridge-Token）
│   │   ├── log-bridge.ts             # .dingtalk-dev-mcp/log-bridge.js 生成、引用检测与清理
│   │   └── session-manager.ts        # DevServer 会话生命周期管理与回收
│   ├── adapters/
│   │   ├── types.ts                  # MinidevAdapter / DingtalkAdapter / EnvironmentProbe 接口定义
│   │   ├── env-probe.ts              # 探测 Node、IDE 路径/进程、minidev / ding / opensdk
│   │   ├── minidev-adapter.ts        # 通过独立子进程调用 minidev-worker
│   │   └── dingtalk-adapter.ts       # 通过独立子进程调用 dingtalk-worker
│   ├── workers/
│   │   ├── protocol.ts               # 父子进程 IPC 消息协议定义
│   │   ├── minidev-worker.ts         # minidev build / dev / ide 隔离执行器
│   │   └── dingtalk-worker.ts        # dingtalk-miniapp-opensdk / ding CLI 隔离执行器
│   └── tools/
│       ├── register-all.ts           # 统一注册 8 个工具
│       ├── env-check.ts              # ding_env_check
│       ├── project-analyze.ts        # ding_project_analyze
│       ├── project-open.ts           # ding_project_open
│       ├── compile.ts                # ding_compile
│       ├── dev-server.ts             # ding_dev_server
│       ├── logs.ts                   # ding_logs
│       ├── log-bridge.ts             # ding_log_bridge
│       └── release.ts                # ding_release
├── skills/
│   └── dingtalk-miniprogram-dev/
│       └── SKILL.md                  # 配套“胖 Skill”
├── fixtures/
│   └── sample-native-miniapp/        # 最小原生钉钉小程序样例
│       ├── app.js
│       ├── app.json
│       ├── app.acss
│       ├── mini.project.json
│       ├── ding.config.example.json
│       ├── components/
│       │   └── greeting-card/
│       │       ├── index.axml
│       │       ├── index.acss
│       │       ├── index.js
│       │       └── index.json
│       └── pages/
│           └── index/
│               ├── index.axml
│               ├── index.acss
│               ├── index.js
│               └── index.json
└── tests/
    ├── unit/
    │   ├── static-analyzer.test.ts
    │   ├── project-config.test.ts
    │   ├── log-store.test.ts
    │   ├── log-collector.test.ts
    │   ├── log-bridge.test.ts
    │   └── redact.test.ts
    ├── adapter/
    │   └── worker-isolation.test.ts
    └── integration/
        ├── mcp-inmemory.test.ts
        └── mcp-stdio-smoke.test.ts
```

---

## 3. 统一响应信封与错误码规范

### 3.1 统一响应信封
所有 MCP 工具均返回单个 `text` 类型内容块，其正文为严格 JSON 字符串：

```ts
export interface ToolEnvelope<T = unknown> {
  ok: boolean;
  data?: T;
  error?: {
    code: ErrorCode;
    message: string;
    remediation?: string;
    details?: unknown;
  };
  meta: {
    tool: string;
    durationMs: number;
  };
}
```

- 当 `ok === false` 时，MCP `CallToolResult` 同时设置 `isError: true`。
- 任何情况下都不允许将原始 `token` 写入 `data`、`error.message`、`error.details` 或 `LogStore`。

### 3.2 标准错误码

| 错误码 | 含义 | 典型 `remediation` |
| :--- | :--- | :--- |
| `INVALID_INPUT` | 工具参数组合不合法（如缺少必填项） | 指明缺失或冲突字段 |
| `INVALID_PROJECT` | 项目路径不存在或不是合法原生钉钉小程序目录 | 检查 `projectPath` 是否包含 `app.json` |
| `DEPENDENCY_MISSING` | 缺少 `minidev`、`dingtalk-miniapp-opensdk`、`ding` 或桌面 IDE | 给出精确安装命令（如 `npm i -g minidev` 或下载地址） |
| `CREDENTIAL_MISSING` | 缺少 `miniAppId` 或 `token` | 提示通过参数、环境变量或 `ding.config.json` 配置 |
| `BUILD_FAILED` | 编译失败 | 附上结构化错误列表，引导调用 `ding_logs(analyze)` |
| `SDK_ERROR` | 底层 SDK / CLI 返回执行异常 | 返回去 ANSI 且脱敏后的摘要与退出码 |
| `TIMEOUT` | Worker 执行超时并已强杀 | 提示检查网络、增大超时或排查死循环 |
| `COLLECTOR_NOT_RUNNING` | 在 Log Collector 未启动时生成桥接文件 | 引导先执行 `ding_log_bridge(action: "start_collector")` |
| `BRIDGE_PRESENT_ON_UPLOAD` | 上传前检测到残留的 Log Bridge 文件或 `app.js` 引用 | 引导先执行 `ding_log_bridge(action: "cleanup")` 并移除引用 |

---

## 4. 8 个聚合 MCP 工具契约

### 4.1 `ding_env_check`
- **入参**：
  - `projectPath?: string`
- **行为**：
  1. 探测 Node.js 版本、操作系统平台。
  2. 探测本机桌面「小程序开发者工具」安装路径（macOS 检查 `/Applications/小程序开发者工具.app` 及支付宝 IDE 常见路径；Windows 检查标准 Program Files / AppData 路径）以及运行中的 IDE 进程状态。
  3. 探测 `minidev`（Node 模块解析 + PATH CLI）、`dingtalk-miniapp-opensdk`（Node 模块解析）、`ding` CLI 可用性与版本号。
  4. 若传入 `projectPath`，解析项目根目录下的 `mini.project.json`、`ding.config.json`、`app.json`，并返回凭据就绪态（`miniAppId` 及脱敏 `token`、来源标注为 `env` / `config` / `missing`）。
- **返回**：结构化环境报告 + `readyFor` 布尔矩阵（`staticAnalyze` / `compile` / `ideOpen` / `preview` / `upload`）+ `remediations: string[]`。

### 4.2 `ding_project_analyze`
- **入参**：
  - `projectPath: string`
- **行为（纯 Node 零外部依赖）**：
  1. 校验根文件：`app.json`（必填，JSON 合法性）、`app.js`（必填）、`mini.project.json`（缺失给 warning）、`ding.config.json`（存在则校验 JSON 合法性）。
  2. 校验主包页面（`app.json.pages`）与分包页面（`app.json.subPackages` / `subpackages`）：
     - 每个页面必须存在 `.axml` 与 `.js`（缺失记 `error`），`.acss` 与 `.json` 缺失记 `warning`（若存在 `.json` 则校验 JSON 合法性）。
     - 校验 `tabBar.items`（支付宝/钉钉规范为 `items`，如误写微信规范 `list` 则给明确 warning 提示）中引用的 `pagePath` 和图标路径是否存在。
  3. 校验 `usingComponents`（覆盖 `app.json` 与所有页面/组件 `.json`）：验证相对路径与根相对路径对应的组件文件存在性，发现悬空引用记 `error`。
  4. 检测常见钉钉/微信混用坑（静态规则扫描 `.axml` / `.js`）：如在 `.axml` 中出现 `wx:if` / `wx:for` / `bindtap` 而非 `a:if` / `a:for` / `onTap`，给出 `warning` 及具体文件行号。
  5. 统计包体积（排除 `node_modules`、`.git`、`.dingtalk-dev-mcp`）：主包超 2MB 或总包超 8MB 给出 `warning`。
  6. 同步检测是否存在残留的 `.dingtalk-dev-mcp/log-bridge.js` 或 `app.js` 桥接引用（记为 `info`/`warning`）。
- **返回**：`summary`（`errorCount`、`warningCount`、页面数、组件数、分包数、估算体积字节数）+ `issues: Array<{ severity, rule, file, line?, message, suggestion }>`。

### 4.3 `ding_project_open`
- **入参**：
  - `projectPath: string`
  - `projectType?: "dingtalk-biz" | "dingtalk-biz-custom" | "dingtalk-biz-isv" | "dingtalk-biz-worktab-plugin" | "dingtalk-personal"`（默认 `"dingtalk-biz"`）
  - `lite?: boolean`（默认 `false`）
  - `appPath?: string`（可选覆盖 IDE 路径）
- **行为**：优先调用 `MinidevAdapter.openIde(...)`，若 `minidev` 不可用且 `ding` CLI 可用则降级调用 `ding dev ide`；若均缺失则返回 `DEPENDENCY_MISSING` 与安装指引。

### 4.4 `ding_compile`
- **入参**：
  - `projectPath: string`
  - `output?: string`
  - `minify?: boolean`（默认 `false`）
  - `timeoutMs?: number`（默认 `120000`）
- **行为**：校验项目有效后，调用 `MinidevAdapter.build(...)` 在独立 Worker 中编译；过程输出实时按行写入 `LogStore`（`source: "build"`）；返回 `success`、`outputPath`、`errors`、`warnings`、`durationMs`。

### 4.5 `ding_dev_server`
- **入参**：
  - `action: "start" | "stop" | "status"`
  - `projectPath?: string`（`start` 时必填；`stop` 未传时停止当前全部会话）
- **行为**：
  - `start`：同一 `projectPath` 若已有活跃会话则幂等返回现有会话信息；否则通过 `SessionManager` 启动常驻 `minidev-worker` (`dev` 模式)，持续将编译/HMR 事件与 stdout/stderr 行写入 `LogStore`。
  - `stop`：优雅发送 `stop` IPC 信号并在 3s 后 `SIGTERM`/`SIGKILL` 兜底，清理会话表。
  - `status`：列出所有活跃会话（`sessionId`、`projectPath`、`startedAt`、`status`、`lastBuildStatus`）。

### 4.6 `ding_logs`
- **入参**：
  - `action: "get" | "analyze" | "clear"`
  - `source?: "all" | "build" | "runtime"`（默认 `"all"`）
  - `level?: "all" | "debug" | "info" | "warn" | "error"`（默认 `"all"`）
  - `keyword?: string`
  - `since?: string`（ISO 时间戳，可选）
  - `limit?: number`（默认 `50`，最大 `500`）
- **行为**：
  - `get`：按条件过滤并返回最新日志条目与缓冲统计信息。
  - `analyze`：对筛选范围内的错误与警告进行规则聚类（分类：`compile_syntax`、`missing_file_or_component`、`js_runtime_exception`、`dd_jsapi_error`、`network_error`、`auth_error`、`other`），返回每类频次、首次/最近时间、代表样本与排查建议。
  - `clear`：按 `source` 清空对应日志缓冲并返回清理条数。

### 4.7 `ding_log_bridge`
- **入参**：
  - `action: "start_collector" | "stop_collector" | "status" | "install_file" | "cleanup"`
  - `projectPath?: string`（`install_file` 与 `cleanup` 必填）
  - `host?: string`（默认 `"127.0.0.1"`；真机局域网调试时可显式传 `"0.0.0.0"`）
  - `port?: number`（默认 `0` 随机空闲端口）
- **行为**：
  - `start_collector`：启动本地 Node `http.Server`（幂等，已启动则返回现有地址与 Token 摘要），暴露 `POST /ingest` 与 `GET /health`。校验 `X-Bridge-Token` 请求头、限制请求体 ≤ 64KB、处理 CORS 预检，将上报事件标准化写入 `LogStore`（`source: "runtime"`）。
  - `stop_collector`：关闭 HTTP 服务并释放端口。
  - `status`：返回运行状态、监听 URL、已接收条数及（若传 `projectPath`）桥接文件安装状态。
  - `install_file`：要求 Collector 已运行（否则返回 `COLLECTOR_NOT_RUNNING`）。在 `<projectPath>/.dingtalk-dev-mcp/log-bridge.js` 写入零依赖 ES5 兼容脚本，封装：
    1. 包装 `console.log` / `info` / `warn` / `error`（保留原始输出）
    2. 包装 `dd.httpRequest`（记录请求方法、脱敏 URL、状态码、耗时、失败信息）
    3. 暴露 `captureError(err)` 供 `App.onError` 调用，并在网络上报失败时静默丢弃、绝不抛出异常影响小程序业务；优先使用 `dd.httpRequest`（若不存在则回退 `my.request`）向 Collector 上报日志（带防递归标记，跳过对 Collector 自身请求的拦截）。
    4. **绝不自动修改 `app.js`**，而是在返回中明确给出两行集成指引（`require('./.dingtalk-dev-mcp/log-bridge')`）和发版前清理提醒。
  - `cleanup`：删除 `<projectPath>/.dingtalk-dev-mcp/log-bridge.js`（目录为空则一并删除），并扫描 `app.js` 检查是否残留 `log-bridge` 引用，若存在则精确返回行号提示用户/AI 移除。

### 4.8 `ding_release`
- **入参**：
  - `action: "preview" | "upload"`
  - `projectPath: string`
  - `debug?: boolean`（仅 `preview` 有效，默认 `false`，为 `true` 生成真机调试二维码）
  - `version?: string`（`upload` 可选）
  - `desc?: string`（`upload` 可选）
  - `miniAppId?: string`（可选，覆盖配置/环境变量）
  - `token?: string`（可选，覆盖配置/环境变量）
  - `allowBridgeOnUpload?: boolean`（默认 `false`）
  - `timeoutMs?: number`（默认 `180000`）
- **行为**：
  1. 解析凭据（显式入参 → 环境变量 `DINGTALK_MINIAPP_ID` / `DINGTALK_TOKEN` → `ding.config.json`），缺失则返回 `CREDENTIAL_MISSING`。
  2. 若 `action === "upload"` 且 `allowBridgeOnUpload !== true`：调用 `LogBridgeManager.detectPresence(projectPath)`，若发现桥接文件或 `app.js` 残留引用，直接返回 `BRIDGE_PRESENT_ON_UPLOAD` 阻断上传。
  3. 调用 `DingtalkAdapter.preview(...)` 或 `DingtalkAdapter.upload(...)` 在独立 Worker 中执行（优先 `dingtalk-miniapp-opensdk`，不可用时降级 `ding` CLI）。
  4. `preview` 返回 `qrCodeUrl`（若有）、`qrCodeAscii`（若有）、`qrCodeImagePath`（若有）、`debug` 标记与耗时；`upload` 返回 `version`、`uploadId`/原始摘要（已脱敏）与耗时。

---

## 5. 核心机制细节

### 5.1 子进程 Worker 隔离与 IPC 协议
MCP `stdio` 协议要求主进程 `stdout` **只能输出合法的 JSON-RPC 消息**，任何进度条、彩色日志或 `console.log` 都会导致客户端断连。

- 所有外部工具执行器均通过 `child_process.fork(workerPath, [], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env })` 启动。
- Worker 的 `stdout` / `stderr` 通过管道由父进程按行读取：去除 ANSI 转义码、执行 Token 脱敏后写入 `LogStore`，绝不转发到主进程 `stdout`。
- 父子进程通过严格类型的 IPC 消息通信：
  - Parent → Worker：`{ id, command, payload }` / `{ type: 'shutdown' }`
  - Worker → Parent：`{ id, type: 'event', level, message, data? }` / `{ id, type: 'result', ok, data?, error? }`
- 主进程在 `index.ts` 注册 `SIGINT`、`SIGTERM` 及 `process.stdin.on('end' | 'close')` 处理器，调用 `SessionManager.shutdownAll()` 与 `LogCollector.stop()`，确保零孤儿进程。

### 5.2 凭据解析与脱敏规则
- **解析优先级**：工具显式入参 > 环境变量（`DINGTALK_MINIAPP_ID`、`DINGTALK_TOKEN`） > `<projectPath>/ding.config.json`（兼容字段 `miniAppId` / `appid`、`token`）。
- **脱敏工具 (`src/utils/redact.ts`)**：
  - 已知 token 字符串精确替换：保留末 4 位，其余替换为 `****`（长度 ≤ 4 全部替换为 `****`）。
  - 通用正则兜底：对日志字符串中形如 `token=xxx`、`--token xxx`、`"token":"xxx"`、`X-Bridge-Token: xxx` 做统一脱敏。

### 5.3 配套“胖 Skill”结构 (`skills/dingtalk-miniprogram-dev/SKILL.md`)
- **触发条件**：原生钉钉小程序开发、静态排查、编译构建、日志分析、真机预览与版本上传。
- **核心 SOP**：
  1. 首次进入项目必调 `ding_env_check(projectPath)` 与 `ding_project_analyze(projectPath)`，先修静态错误再编译。
  2. 修改代码后调 `ding_compile(projectPath)` 验证构建；持续开发调 `ding_dev_server(start)`。
  3. 需要排查页面运行时报错或接口异常时，按需启 `ding_log_bridge(start_collector)` + `install_file`，提示用户在 `app.js` 顶部引入并在模拟器/真机复现，随后调 `ding_logs(analyze)` 定位并修复。
  4. 预览前调用 `ding_release(preview)`；需要真机 Chrome DevTools 调试时加 `debug: true`。
  5. 上传前必须先执行 `ding_log_bridge(cleanup)` 并确认业务代码已移除桥接引用，**且必须在用户明确同意后**才调用 `ding_release(upload)`。
- **边界声明**：明确告知 AI Phase 1 不支持模拟点击/截图，涉及页面视觉确认或原生 `dd.*` 交互时，应生成预览码交由开发者在 IDE 或手机钉钉中验证。

---

## 6. 测试与验收策略

### 6.1 内置原生钉钉小程序 Fixture (`fixtures/sample-native-miniapp/`)
提供标准、最小可运行的原生钉钉小程序结构：
- `app.json`（含 `pages`、`window`；`tabBar.items` 与缺图校验由单元测试临时目录覆盖，保证基础 Fixture 零错误零警告）、`app.js`、`app.acss`
- `mini.project.json`、`ding.config.example.json`
- `pages/index/index.{axml,acss,js,json}`（引用自定义组件 `greeting-card`）
- `components/greeting-card/index.{axml,acss,js,json}`

### 6.2 三层 Vitest 自动化测试套件
1. **核心单元测试 (`tests/unit/`)**：
   - `static-analyzer.test.ts`：覆盖合法 Fixture 零错误、缺失页面文件、非法 JSON、悬空 `usingComponents`、微信语法误用（`wx:if`/`bindtap`/`tabBar.list`）、分包校验、包体积预警与桥接残留检测。
   - `project-config.test.ts`：验证三层凭据优先级、字段别名（`miniAppId`/`appid`）与缺省行为。
   - `log-store.test.ts`：验证环形缓冲上限（溢出淘汰）、多条件过滤与错误聚类规则。
   - `log-collector.test.ts`：验证正常上报、无 Token / 错 Token 返回 `401`、超 64KB 返回 `413`、脱敏存储与关闭释放端口。
   - `log-bridge.test.ts`：验证未启 Collector 报错、文件生成内容有效性（合法 JS + 正确 URL/Token + 防递归逻辑）、`app.js` 引用检测与一键清理。
   - `redact.test.ts`：验证显式 Token 掩码与常见命令行/JSON/URL 模式脱敏。
2. **Worker 隔离测试 (`tests/adapter/worker-isolation.test.ts`)**：
   - 使用测试用伪 Worker 脚本往 `stdout` / `stderr` 疯狂输出带 ANSI 颜色的文本和 Token，验证主进程 IPC 结构化结果不受污染、日志正确剥离 ANSI 并脱敏，以及超时强杀和优雅关闭机制。
3. **MCP 协议端到端测试 (`tests/integration/`)**：
   - `mcp-inmemory.test.ts`：使用 `@modelcontextprotocol/sdk` 的 `Client` + `InMemoryTransport` 连接注入了 Mock Adapter 的 `createServer`，验证 `listTools` 精确返回 8 个工具，且全部 8 个工具的正常路径与关键错误路径（如 `BRIDGE_PRESENT_ON_UPLOAD`、`CREDENTIAL_MISSING`、`DEPENDENCY_MISSING`）均符合统一信封契约。
   - `mcp-stdio-smoke.test.ts`：使用真实 `StdioClientTransport` 启动编译后的 `dist/index.js`，执行 `listTools` + `ding_env_check` + `ding_project_analyze(fixtures/sample-native-miniapp)`，验证真实 `stdio` 零协议污染且退出时干净回收资源。

### 6.3 验收标准
- `npm run build`（TypeScript 编译）零错误通过
- `npm test`（全部单元、隔离、集成与 stdio 冒烟测试）100% 通过
- `skills/dingtalk-miniprogram-dev/SKILL.md` 与 8 个工具名称、参数及错误码完全一致
- 真实项目即插即用：配置 `minidev` / `dingtalk-miniapp-opensdk` 与 `miniAppId`/`token` 后，无需改代码即可直接跑通真实编译、预览与上传
