# dingtalk-miniapp-mcp Phase 2 设计规范（Web 模拟器 UI 自动化与 `dd.*` Mock）

- **日期**：2026-12-31
- **前置依赖**：Phase 1（[2026-12-31-dingtalk-miniapp-mcp-phase1-design.md](./2026-12-31-dingtalk-miniapp-mcp-phase1-design.md)）
- **决策依据**：本机 PoC 实测结论（路线 A `minidev.devWebSimulator` + 无头 Chrome CDP 全项通过；路线 B 桌面 Electron IDE 强改调试端口且强依赖登录弹窗，已放弃）

---

## 1. 目标与范围

在 Phase 1 已有 8 个工具的基础上，补齐无头模拟器 UI 诊断与交互闭环：
1. **零重型依赖 CDP 驱动**：复用本机已安装的 Google Chrome / Chromium（`--headless=new --remote-debugging-port=0`）+ Node 原生 `WebSocket`，不引入数百 MB 的 Playwright 浏览器包。
2. **新增 3 个高内聚 MCP 工具（总计 11 个）**：
   - `ding_simulator`：模拟器生命周期管理（`start` / `stop` / `status` / `reload` / `screenshot`），`screenshot` 默认裁切纯手机视口 PNG 并同时返回 MCP `image` 内容块与文件路径。
   - `ding_snapshot`：提取当前活跃小程序同源子帧（`/pages/...`）的语义快照（Accessibility Tree + 编号可交互元素列表 `e1, e2, ...` + 可见文本）。
   - `ding_interact`：按 `ref` / `selector` / `text` 执行真实触控 `tap`、`input`、`clear`、`scroll`，默认附带操作后的最新快照。
3. **自动运行时日志转发**：模拟器运行期间自动通过 CDP `Runtime.consoleAPICalled` / `Runtime.exceptionThrown` 采集页面控制台与异常，实时写入 `LogStore(source: "runtime")`。
4. **显式可撤回 `dd.*` Mock 兼容桥**：在 `ding_log_bridge` 扩展 `action: "install_dd_mock"` 生成 `.dingtalk-dev-mcp/dd-mock.js`（将通用 API 代理至 `my.*`，为 `dd.getAuthCode` 等钉钉专属 API 提供可配置 Mock），复用 `cleanup` 与上传前 `BRIDGE_PRESENT_ON_UPLOAD` 拦截。

---

## 2. 架构与关键文件

```text
MCP Tools (3 new + 1 extended)
  ├── src/tools/simulator.ts       (ding_simulator)
  ├── src/tools/snapshot.ts        (ding_snapshot)
  ├── src/tools/interact.ts        (ding_interact)
  └── src/tools/log-bridge.ts      (+ install_dd_mock)
        │
        ▼
Adapter & Core Services
  ├── src/core/cdp-client.ts       (轻量 CDP WebSocket 客户端)
  ├── src/core/chrome-finder.ts    (跨平台探测本机 Chrome / Chromium 路径)
  ├── src/core/log-bridge.ts       (+ dd-mock.js 生成、检测与清理)
  └── src/adapters/simulator-adapter.ts (托管持久化 simulator-worker IPC)
        │  child_process.fork (stdio: ['ignore', 'pipe', 'pipe', 'ipc'])
        ▼
Isolated Worker
  └── src/workers/simulator-worker.ts
        ├── minidev.dev({ project, hmr: true })
        ├── minidev.devWebSimulator({ autoOpen: false, clientType: 'alipay' })
        ├── Headless Chrome (--headless=new --remote-debugging-port=0, loads sim.bundled)
        └── CdpClient attached to page + /pages/... same-origin iframe tracking
```

### 关键工程约束（源自 PoC 实测）
1. **必须加载 `sim.bundled`**：`separated.simulator` 缺少 Lyra/DevTools 握手导致 `node-worker` 不启动；加载 `sim.bundled` 后，截图按 `/pages/...` iframe `getBoundingClientRect()` 裁切即可得到纯手机视口图像。
2. **必须用触控事件触发 `onTap`**：小程序框架（`af-appx-ng`）在自定义组件与 `<view onTap>` 上监听触控序列，须开启 `Emulation.setTouchEmulationEnabled(true)` 并派发 `Input.dispatchTouchEvent`（`touchStart` + `touchEnd`）。
3. **强制干净回收进程**：`minidev.dev()` 退出时存在未关闭句柄；`simulator-worker` 在收到 `shutdown` IPC 后先 `SIGKILL` Chrome、停 `devServer`、删除临时 Chrome Profile 目录，再调用 `process.exit(0)`，主进程 `shutdown()` 同步负责调用 `simulator.stop()`。

---

## 3. 新增错误码

在 `src/types.ts` 的 `ErrorCode` 联合类型中新增：
- `SIMULATOR_NOT_RUNNING`：在未启动模拟器时调用 `ding_snapshot` / `ding_interact` / `ding_simulator(screenshot|reload)`
- `ELEMENT_NOT_FOUND`：`ding_interact` 按 `ref` / `selector` / `text` 未匹配到任何可见元素
- `CHROME_NOT_FOUND`：本机未找到 Chrome / Chromium 可执行文件（`remediation` 提示安装 Chrome 或通过 `CHROME_PATH` / `chromePath` 指定）

---

## 4. 新增工具契约

### 4.1 `ding_simulator`
- **入参**：
  - `action: "start" | "stop" | "status" | "reload" | "screenshot"`
  - `projectPath?: string`（`start` 必填）
  - `page?: string`（可选：指定启动入口页，如 `pages/index/index`）
  - `pageQuery?: string`（可选：页面参数）
  - `chromePath?: string`（可选：显式指定 Chrome 可执行文件路径）
  - `fullFrame?: boolean`（仅 `screenshot` 有效，默认 `false` 仅裁切手机视口）
  - `savePath?: string`（仅 `screenshot` 有效，可选保存到指定路径；未传时保存到系统临时目录）
- **返回**：
  - `screenshot`：返回统一 JSON 信封（含 `filePath`、`bytes`、`width`、`height`、`clipped`）**以及**第二个 MCP `image` 内容块（`mimeType: "image/png"`, `data: base64`），让支持视觉的 AI 客户端直接看图。

### 4.2 `ding_snapshot`
- **入参**：
  - `maxElements?: number`（默认 `80`，上限 `300`）
  - `includeAxTree?: boolean`（默认 `true`）
- **返回**：
  - `pageRoute: string`（当前活跃页面路由，如 `/pages/index/index`）
  - `textContent: string`（页面可见文本摘要）
  - `elements: Array<{ ref, role, tag, text?, placeholder?, value?, id?, className?, selector, rect: { x, y, width, height } }>`
  - `axTree?: Array<{ role, name }>`

### 4.3 `ding_interact`
- **入参**：
  - `action: "tap" | "input" | "clear" | "scroll"`
  - `ref?: string`（来自最近一次 `ding_snapshot`，如 `"e2"`）
  - `selector?: string`（CSS 选择器，如 `".card"` 或 `"#name-input"`）
  - `text?: string`（元素可见文本或 placeholder 精确/包含匹配）
  - `value?: string`（`input` 时必填）
  - `deltaY?: number`（`scroll` 时默认 `300`）
  - `waitAfterMs?: number`（操作后等待渲染毫秒数，默认 `400`，范围 `0..5000`）
  - `returnSnapshot?: boolean`（默认 `true`，返回操作后的最新快照）
- **返回**：`{ action, target, matchedElement, snapshot? }`。

### 4.4 `ding_log_bridge` 扩展（`install_dd_mock`）
- 新增 `action: "install_dd_mock"`，可选 `mockConfig?: Record<string, unknown>`（允许自定义 `authCode`、`corpId`、`userInfo` 等默认值）。
- 生成 `<projectPath>/.dingtalk-dev-mcp/dd-mock.js`，当 `typeof globalThis.dd === 'undefined'` 时注入兼容代理对象：
  - 通用 UI/网络/存储/路由方法透传至 `my.*`（如 `dd.httpRequest` → `my.request` / `my.httpRequest`、`dd.showToast` → `my.showToast`、`dd.navigateTo` → `my.navigateTo`、`dd.getStorageSync` → `my.getStorageSync`）。
  - 钉钉专属 API（`dd.getAuthCode`、`dd.complexChoose`、`dd.getCorpId`、`dd.setNavigationBar`）返回可配置 Mock 成功回调，避免在 Web 模拟器中直接抛 `ReferenceError: dd is not defined`。
- `detectPresence` 与 `cleanup` 同步覆盖 `dd-mock.js` 及 `app.js` 中的 `dd-mock` 引用，自动纳入 `ding_release(upload)` 拦截保护。

---

## 5. 测试与验收标准

1. **离线 Vitest 套件（`npm test`）**：
   - `tests/unit/cdp-client.test.ts`：覆盖请求/响应匹配、错误透传、事件订阅与连接关闭清理。
   - `tests/unit/log-bridge.test.ts`：补充 `dd-mock.js` VM 沙箱执行验证（验证 `dd.httpRequest` 代理到 `my.request`、`dd.getAuthCode` 返回自定义 `authCode`、`cleanup` 删除双文件）。
   - `tests/integration/mcp-inmemory.test.ts`：验证全量 **11 个工具**注册、`ding_simulator`（含 `image` 内容块返回）、`ding_snapshot`、`ding_interact`（含 `SIMULATOR_NOT_RUNNING` / `ELEMENT_NOT_FOUND`）及 `dd-mock` 上传前拦截。
   - `tests/integration/mcp-stdio-smoke.test.ts`：验证真实 `dist/index.js` 通过 `stdio` 暴露 11 个工具且零协议污染。
2. **真实无头 Chrome 端到端测试（`npm run test:e2e:simulator`）**：
   - 启动编译后的 `dist/index.js`，对内置原生钉钉小程序样例真实运行：`ding_simulator(start)` → `ding_snapshot` → `ding_interact(tap, selector: ".card")` 验证页面变为 `"Clicked!"` → `ding_simulator(screenshot)` 验证生成有效 PNG → `ding_simulator(stop)` 验证进程干净回收。
