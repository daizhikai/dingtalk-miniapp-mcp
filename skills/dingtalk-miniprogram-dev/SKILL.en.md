---
name: dingtalk-miniprogram-dev-en
description: English edition of the SOP for native DingTalk Mini Programs (AXML/ACSS/JS/JSON) - static analysis, build, headless Web Simulator UI interaction and screenshots, runtime log debugging, device preview and upload. Load and follow this guide whenever using dingtalk-miniapp-mcp tools to develop or debug a DingTalk Mini Program.
---

# Native DingTalk Mini Program SOP (with `dingtalk-miniapp-mcp`)

Companion to the thin MCP server `dingtalk-miniapp-mcp`: standard call order, parameter cheat sheet, troubleshooting and capability limits. (The Chinese edition `SKILL.md` is canonical; keep both in sync.)

## 1. The 11 tools

| Tool | Responsibility | Common args |
| :--- | :--- | :--- |
| `ding_env_check` | Check Node, desktop IDE, `minidev`, `dingtalk-miniapp-opensdk`/`ding`, credential readiness (redacted) | `projectPath?` |
| `ding_project_analyze` | Zero-dependency static analysis: `app.json`, page file sets, component refs, WeChat-syntax misuse, subpackages, size, bridge/mock leftovers | `projectPath` |
| `ding_project_open` | Open the project in the unified desktop Mini Program IDE | `projectPath`, `projectType?` (default `dingtalk-biz`), `lite?`, `appPath?` |
| `ding_compile` | Run `minidev build` in an isolated worker; structured result | `projectPath`, `output?`, `minify?`, `timeoutMs?` |
| `ding_dev_server` | Manage `minidev dev` HMR sessions and collect build logs | `action: start \| stop \| status`, `projectPath?` |
| `ding_simulator` | Headless Web Simulator (`minidev.devWebSimulator` + Chrome CDP): start/stop/reload/screenshot. Default `clipMode: "phone"` = top nav + page + bottom TabBar; also `"page"` / `"full"` | `action: start \| stop \| status \| reload \| screenshot`, `projectPath?`, `page?`, `pageQuery?`, `clipMode?`, `savePath?` |
| `ding_snapshot` | Semantic snapshot: route, visible text, interactive elements with `ref`, `axTree` | `maxElements?`, `includeAxTree?` |
| `ding_interact` | Real `tap` / `input` / `clear` / `scroll`; returns a fresh snapshot by default | `action`, `ref?` / `selector?` / `text?`, `value?`, `deltaY?`, `waitAfterMs?`, `returnSnapshot?` |
| `ding_logs` | Query, cluster-analyze or clear build and runtime logs | `action: get \| analyze \| clear`, `source?`, `level?`, `keyword?`, `limit?` |
| `ding_log_bridge` | Local `127.0.0.1` log receiver; generate/clean dev-only `.dingtalk-dev-mcp/log-bridge.js` and `dd-mock.js` | `action: start_collector \| stop_collector \| status \| install_file \| install_dd_mock \| cleanup`, `projectPath?` |
| `ding_release` | Open Platform device preview (`preview`, `debug: true` for remote debugging) or `upload` | `action`, `projectPath`, `debug?`, `version?`, `desc?`, `miniAppId?`, credentials |

## 2. Standard workflow

### Phase 1: environment and static checks
1. `ding_env_check({ projectPath })` - confirm `readyFor` and missing items.
2. `ding_project_analyze({ projectPath })` - fix every `error` first (missing `.axml`/`.js`, invalid JSON, dangling `usingComponents`, `tabBar.items` missing pages/icons); then key `warning`s, especially WeChat syntax (`wx:if` → `a:if`, `bindtap` → `onTap`, `tabBar.list` → `tabBar.items`).

### Phase 2: build
1. After each change run `ding_compile({ projectPath })`.
2. On failure: `ding_logs({ action: "analyze", source: "build" })`, then `ding_logs({ action: "get", source: "build", level: "error" })` for exact context.

### Phase 3: headless simulator UI checks
1. If the project uses `dd.*`: the simulator runs on the Alipay kernel (`my=true, dd=false`). Call `ding_log_bridge({ action: "install_dd_mock", projectPath })` and temporarily `require('./.dingtalk-dev-mcp/dd-mock.js')` at the top of `app.js` (clean up before release).
2. `ding_simulator({ action: "start", projectPath, page? })`. Page `console.*` and uncaught exceptions flow into `ding_logs(source: "runtime")`.
3. Loop: `ding_snapshot()` → `ding_interact({ action, ref })` → `ding_simulator({ action: "screenshot" })`. On runtime errors use `ding_logs({ action: "analyze", source: "runtime" })`, fix, then `ding_simulator({ action: "reload" })`.
4. Always finish with `ding_simulator({ action: "stop" })` to release Chrome and the dev server.

### Phase 4: device-only issues (Log Bridge)
If a bug only reproduces in the phone client or desktop IDE: `ding_log_bridge({ action: "start_collector" })` (use `host: "0.0.0.0"` for LAN devices), then `install_file`, have the user explicitly `require` it at the top of `app.js`, reproduce, and run `ding_logs({ action: "analyze", source: "runtime" })`.

### Phase 5: preview and upload (hard gates)
1. **Clean up first:** run `ding_log_bridge({ action: "cleanup", projectPath })` and confirm `remainingAppJsReferenceLines` is empty (otherwise remove the `log-bridge` / `dd-mock` references from `app.js`).
2. **Two channels:**
   * **Apps in the new console (`/fe/ai`) - most common, recommended:** `ding_project_open({ projectPath, projectType: "dingtalk-biz" })` opens the desktop IDE; preview/upload there with the developer's own login. The new console no longer exposes `qyapi_alipay_eapp_base` for `appKey + appSecret`; if `ding_release` returns `subcode=60011`, switch to `ding_project_open` instead of hunting for the permission.
   * **Legacy persistent API token or apps with `qyapi_alipay_eapp_base`:** `ding_release({ action: "preview", projectPath })` (`debug: true` for remote debugging). **`upload` requires explicit user confirmation; never trigger it on your own.**

## 3. Parameters and credentials

`projectType`: `dingtalk-biz` (default, in-house app), `dingtalk-biz-custom`, `dingtalk-biz-isv`, `dingtalk-biz-worktab-plugin`, `dingtalk-personal`.

Credential precedence: tool args > env vars (`DINGTALK_MINIAPP_ID` + `DINGTALK_TOKEN`, or `DINGTALK_APP_KEY` + `DINGTALK_APP_SECRET`) > `ding.config.json`. Never commit a `ding.config.json` containing real secrets; commit only `ding.config.example.json`.

## 4. Error codes

| Code | Meaning | Next step |
| :--- | :--- | :--- |
| `INVALID_INPUT` | Missing/invalid arguments | Fix arguments and retry |
| `INVALID_PROJECT` | Directory missing or no `app.json` | Point `projectPath` at the source root |
| `DEPENDENCY_MISSING` | `minidev` / opensdk / `ding` / IDE missing | Follow `error.remediation` |
| `CHROME_NOT_FOUND` | No Chrome/Chromium | Install Chrome or set `chromePath` / `CHROME_PATH` |
| `SIMULATOR_NOT_RUNNING` | Snapshot/interact/screenshot before start | `ding_simulator({ action: "start", projectPath })` |
| `ELEMENT_NOT_FOUND` | Target not matched | Call `ding_snapshot()` and relocate |
| `CREDENTIAL_MISSING` | No `miniAppId` or credentials | Configure env vars |
| `BUILD_FAILED` | Build error | `ding_logs` analyze + static analysis |
| `SDK_ERROR` | SDK / CLI / CDP error | Read `error.message` and recent logs |
| `TIMEOUT` | Worker or CDP timeout | Check network or raise `timeoutMs` |
| `COLLECTOR_NOT_RUNNING` | `install_file` without collector | `start_collector` first |
| `BRIDGE_PRESENT_ON_UPLOAD` | `log-bridge`/`dd-mock` leftovers at upload | `cleanup` and remove `app.js` references |

## 5. Limits

The headless simulator is good for layout, component rendering, form input, event flow and front-end state. Anything relying on **real DingTalk client capabilities** (real SSO via `dd.getAuthCode`, DingPan preview, native approval/contact pickers, maps/camera) must be verified on a device via `ding_release({ action: "preview" })` or the desktop IDE.
