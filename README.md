# dingtalk-miniapp-mcp

**English** | [简体中文](README.zh-CN.md)

A local `stdio` MCP Server plus a companion Skill for developing **native DingTalk Mini Programs (AXML / ACSS / JS / JSON)** with AI agents. Unofficial community project, not affiliated with DingTalk / Alibaba.

Design: **thin MCP + fat Skill**, with subprocess isolation.
- **Thin MCP (14 aggregated tools).** External builders, the Open Platform SDK and headless Chrome CDP all run in isolated worker subprocesses, so progress bars and ANSI output never corrupt the MCP `stdio` JSON-RPC channel.
- **Three capability layers**
  - **Core without optional SDKs:** static analyzer (page file sets, component references, WeChat-syntax misuse, subpackages, size checks) and revocable dev-only runtime helpers `log-bridge.js` / `dd-mock.js`.
  - **Local dev + headless simulator (`minidev` + Chrome CDP):** build, HMR dev server, open the desktop IDE, render in a headless Web Simulator, semantic snapshots (AXTree + `ref` ids), real tap/input/scroll, phone-frame screenshots (top nav bar and bottom TabBar included), runtime log capture.
  - **DingTalk Open Platform (`dingtalk-miniapp-opensdk` / `ding` CLI fallback):** `accessToken` or `appKey + appSecret`; device preview (with `debug: true` remote-debug code) and upload (guarded against dev-script leftovers).
- **Fat Skill:** [skills/dingtalk-miniprogram-dev/SKILL.md](skills/dingtalk-miniprogram-dev/SKILL.md) encodes the debugging SOP and safety gates ([English edition](skills/dingtalk-miniprogram-dev/SKILL.en.md)).

---

See [v0.3.1 changes and upgrade notes](CHANGELOG.md). The server requires Node 18+ and simulator automation requires Node 22+ with local Chrome or Chromium.

## Quick start

### 1. Install and build

```bash
npm install
npm run build
```

> `minidev` and `dingtalk-miniapp-opensdk` are `optionalDependencies`. The headless simulator reuses your local Google Chrome / Chromium (override with `CHROME_PATH`).

### 2. Register with an MCP client (Claude Code / Cursor / Antigravity, etc.)

```json
{
  "mcpServers": {
    "dingtalk-miniapp-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/dingtalk-miniapp-mcp/dist/index.js"],
      "env": {
        "DINGTALK_MINIAPP_ID": "your MiniApp id",
        "DINGTALK_TOKEN": "your Open Platform token"
      }
    }
  }
}
```

Credentials are only needed for preview/upload. Also install the Skill directory `skills/dingtalk-miniprogram-dev/` into your agent.

---

## The 14 tools

| Tool | Purpose |
| :--- | :--- |
| `ding_env_check` | Detect Node, desktop IDE, `minidev`, `dingtalk-miniapp-opensdk`/`ding`, and credential readiness (redacted) |
| `ding_project_analyze` | Static checks: `app.json`, page file sets, `usingComponents`, WeChat-syntax misuse, subpackages, size, dev-script leftovers |
| `ding_project_open` | Open the project in the desktop Mini Program IDE via `minidev ide` (or `ding dev ide`) |
| `ding_compile` | Run `minidev build` in a worker; structured result and artifact path |
| `ding_dev_server` | Manage `minidev dev` HMR sessions (`start` / `stop` / `status`) |
| `ding_simulator` | Start/stop/refresh the headless Web Simulator; phone-frame screenshots (PNG block + saved path) |
| `ding_snapshot` | Semantic snapshot of the current page: route, visible text, interactive elements with `ref`, `axTree` |
| `ding_interact` | `tap` / `input` / `clear` / `scroll` by `ref` / `selector` / `text`, optionally returning a fresh snapshot |
| `ding_scenario` | Validate and run local scenarios with assertions and HTML/JSON evidence |
| `ding_mock` | Local dd scenarios, call history and cleanup |
| `ding_network` | Request metadata, added latency, offline and reset |
| `ding_logs` | Query, cluster-analyze or clear build and runtime logs |
| `ding_log_bridge` | Local `127.0.0.1` log receiver; generate and cleanly remove `log-bridge.js` / `dd-mock.js` |
| `ding_release` | Device preview (`preview`) and upload (`upload`, with dev-leftover guard) via the Open Platform |

---

## Reusable simulator scenarios

From the repository root, validate the full step list before running the bundled fixture. Save the arguments as JSON to reuse them. Use an absolute project path when the MCP server starts elsewhere.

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

- `validate` checks step shapes and parameter combinations without touching a session. DOM selectors and project availability are checked during execution. A run with `projectPath` requires an idle simulator and stops its own session. Omit the path to borrow the running session, optionally pinned by `sessionId`. Device, network and Mock settings changed by steps are restored when possible. Check `cleanup`. App navigation, inputs, requests and other side effects persist. Reload or disconnection can destroy runtime storage. Use trusted local projects and synthetic data. A page action can still trigger real requests.
- Use 1–100 steps. Other types include `{type:"navigate",page:"pages/detail/index",pageQuery:"id=1"}`, `back`, `reload`, `{type:"device",device:{preset:"iphone_se"}}`, `{type:"network",profile:"offline"}` (also normal/weak), and `{type:"mock",api:"scan",outcome:"cancel"}`. Pass existing input, gesture and keyboard arguments in `interact.args`. Use selectors across steps. No arbitrary evaluation, release, helper installation or source edits are exposed.
- Examples for `assert.expect` include `{kind:"route",route:"pages/detail/index"}`, `{kind:"text",text:"Loading",hidden:true}`, `{kind:"element",selector:".row",count:2}`, `{kind:"element",selector:".field",value:"Demo"}`, `{kind:"network",path:"/notes",failure:"offline"}`, `{kind:"logs",level:"error",count:0}` and `{kind:"mock",api:"scan",outcome:"cancel",count:1}`. Value compares one field or rendered text. Counts are exact, otherwise expect at least one. Absence and exact counts must settle briefly (up to 250 ms). Network and log observations (last 500 each) and Mock calls (last 200) are scoped to this run and session. Background events can contribute. A zero count describes the observation window only.
- Inspect `data.passed`, `counts`, `steps`, `htmlPath` and `jsonPath`. The tool can return a valid report for a failed scenario. Default `timeoutMs` is 120000 including startup. Default `stepTimeoutMs` is 10000. A step may set `timeoutMs` and `continueOnFailure:true`. Otherwise remaining steps are skipped. In-flight commands, evidence and cleanup may finish after the deadline.
- Reports use a new directory under `outputDir` outside the app (default OS temp). HTML embeds PNGs. The report omits raw arguments, messages, paths and field contents. Automatic screenshots default to disabled. Opt in with `screenshots:"failure"` or `"all"`, or add an explicit `{type:"screenshot"}` step. Explicit `"off"` rejects screenshot steps. Images can expose everything visible. Review before sharing.

### Assertion and recovery boundaries

- Snapshot text, locators, waits and assertions exclude text under hidden or fully transparent ancestors. Text, elements and computed-style checks exclude fully clipped rectangles in the viewport and overflow containers. Partial intersections count. Rectangular `clip-path: inset()` supports px and percentages. A snapshot may list a browser-hit candidate with `uncertainClip:true`. Taps recheck the target at its center. Unresolved clipping of the target can return `uncertain_clip` for both presence and absence without blocking a definite text match elsewhere. Occlusion remains approximate. If Chrome is connected before a page appears, use `ding_simulator({action:"screenshot",clipMode:"full"})` or `fullFrame:true`. Phone and page crops require an active frame.
- A log assertion's `keyword` must be an exact retained diagnostic category such as `TypeError`. Arbitrary business messages are rejected even for `count:0`. Omit the keyword to count all records at that level. Mock assertions accept `success`, `failure`, `denied`, `cancel`, `forwarded`, `unsupported` and `unavailable`. For example, use `{kind:"mock",api:"request",outcome:"unsupported",count:1}` for a strict-mode block.
- After a borrowed scenario changes Mock settings, check both configuration cleanup and `mock storage`. `restored` means the live checkpoint survived, `reseeded` restores only the configured initial values after context loss, and `detached` removes a temporary runtime mock. Preloading inserts the helper after the JS directive prologue and refuses unsafe edits. If residue inspection fails, upload returns `BRIDGE_CHECK_FAILED` even with the residue override. Check file types and permissions first.

## Devices, gestures and batch screenshots

Choose a preset or supply CSS dimensions (240–1440 per side) and DPR (1–4). The default is `iphone_14`. Presets are `iphone_se` (320), `android_compact` (360), `iphone_8` (375), `iphone_14` (390), `android_pixel` (412) and `iphone_max` (430). These are approximate layouts. Replace paths and selectors with your own.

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

- Changing device invalidates refs. Read `device.viewport` for the measured page area. Use snapshot coordinates in phone CSS pixels including the navigation offset. PNG dimensions are physical pixels. Use a locator or x/y, with both endpoints inside the page. Swipe directions are up/down/left/right. Duration is 50–5000 ms.
- `scroll` sends a wheel event over the target. Pull and load send downward and upward touch sequences. Move the list to its boundary first. `dispatched` reports delivery only. Check the returned snapshot or use `wait` for the app response. Keys target the current focus. Hiding the keyboard blurs it. Native keyboard geometry, OS gestures and hardware are outside this simulation.
- Safe area values are insets for the final orientation. Rotation alone selects the preset insets. Use CSS `var(--safe-area-inset-bottom)` and the corresponding top/left/right variables. Native CSS env() and cutouts may differ. After page readiness, dd mock system and screen defaults follow the measured device. Explicit mock results take precedence. Early startup calls may see fallback values.
- Batch captures 1–10 phone PNGs on the current route in a new subdirectory under `outputDir` (default OS temp). Check each item's `ok`, `filePath`, `pixelWidth`, `pixelHeight` or `error`, then `restored` and `restoreError`. The simulator attempts restoration even on failure. App resize handlers can change state. Allow enough client timeout for all waits. Screenshots include visible data.

## Local dd scenarios

Start the simulator, then configure the current session without changing the project. Pass `sessionId` to reject stale commands after a restart. Use synthetic values only. Trigger the corresponding page action before inspecting calls.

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

Supported mock methods follow. Parenthesized aliases share a rule with the canonical method. Every storage method also accepts a `Sync` suffix.

- `getAuthCode` (`requestAuthCode`), `getCorpId`, `getCorpInfo`, `getUserInfo` (`getAuthUserInfo`)
- `complexChoose`, `chooseContact` (`chooseUser`, `chooseUsers`), `chooseDepartments` (`chooseDepartment`)
- `getLocation`, `scan` (`scanCode`), `chooseImage` (`takePhoto`, `chooseAlbum`), `chooseFile` (`chooseFiles`), `uploadFile`
- `showToast`, `hideToast`, `confirm` (`showConfirm`), `showModal`, `actionSheet` (`showActionSheet`)
- `getNetworkType`, `getSystemInfo`, `getSystemInfoSync`, `getScreenInfo`, `getScreenInfoSync`
- `setStorage`, `getStorage`, `removeStorage`, `clearStorage`, `getStorageInfo`

- The default is `success`. A custom `result` replaces the success object. `denied`, `failure` and most `cancel` outcomes invoke fail with optional `error` overrides. Cancelling a confirmation or action sheet succeeds with `confirm: false` or `index: -1`. Callbacks run synchronously, success or fail followed by complete. Omitting callbacks returns a Promise. Sync methods return or throw. Storage accepts `{key,data}` and missing keys return `{data:null}`.
- Non-strict mode can forward `httpRequest/request`, `navigateTo/redirectTo/navigateBack/switchTab/reLaunch` and `setNavigationBar/setNavigationBarTitle` to available my APIs. These can send real requests. Strict mode blocks forwarding. Unknown calls are recorded and fail in both modes. Unknown calls without callbacks throw in strict mode. Direct my calls remain outside this policy.
- In non-strict mode without a showToast rule, `dd.showToast` passes all arguments and the return value through to `my.showToast` when available. Strict mode, an explicit rule such as `ding_mock({action:"configure",api:"showToast",outcome:"success"})`, or a missing platform method selects local simulation.
- Mock responses are synthetic. No real device, upload, login or native dialog is invoked by mocked methods. Paths use `mock://`. Explicit mock values do not resize the viewport. Default network state reflects offline mode. History retains 200 metadata entries without arguments or results. Reset one API to remove its override. Full reset clears history and storage and restores non-strict defaults. Stop ends the session.
- After reload or HMR, check `active/applied/strict/configured/bridgeState`. Recreated contexts receive rules and initial storage again. Runtime writes are ephemeral and early startup calls can precede reattachment.
- For startup dependencies, explicitly run `ding_mock({action:"install", projectPath})` before starting. This writes the default helper and a managed app.js import. Configure after launch. Manual `ding_log_bridge(install_dd_mock)` still works. Load mock before bridge and check `files.loadOrder` and `bridgeState`. Existing dd implementations are preserved.
- After stopping, run `ding_mock({action:"cleanup", projectPath})` for the mock and managed import, or `ding_log_bridge(cleanup)` for both helpers. Inspect `remainingScripts` and `remainingAppJsReferenceLines`. Unsigned legacy files, edits and manual imports require review. Upload blocks leftovers by default. Verify real authorization, permissions and hardware separately.

## Network and log diagnostics

Read `sessionId` from status after starting the simulator. Reproduce the issue and copy a `requestId` from list. Always reset after simulating failures.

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

- `cdp` captures page XHR, Fetch, images and media outside the simulator origin. Internal and collector traffic is excluded. `logic` wraps `my.request` and `my.httpRequest` inside the temporary minidev runtime without editing the app. Check `chrome` and `logicAPIs`. Early startup, reload gaps, unsupported APIs, native traffic and WebSockets may be missed.
- Existing dd mock calls forwarded to my can appear under `logic`. An explicitly installed and imported bridge also reports `dd.httpRequest` in a separate `bridge` session. Use `collector.sessionId` from `ding_log_bridge(status)`. One call can appear under two sources. Verify real-device behavior separately.
- Filter by `sessionId/path/method/status/source/failure/slow/since/limit`. Slow means ≥1000 ms. Failure types are `http/offline/timeout/cors/dns/refused/cancelled/transport`. Unconfirmed transport failures remain generic. Logs accept `sessionId/requestId/since/until`. A `requestId` match identifies the request. A `same_session_time_window` match only indicates proximity.
- Weak mode adds 100–10000 ms (default 800) before page dispatch or logic callback/Promise settlement. Offline blocks new covered requests. In-flight calls may finish. Other processes, system networking and devices are unaffected. Restart resets the profile.
- In-memory history holds up to 500 requests for 15 minutes, including stopped sessions. Clear without a session removes all records and their network issue logs. The log buffer holds up to 2000 entries. Only sanitized paths and metadata are recorded. Query values, headers and bodies are omitted. Console and bridge messages retain severity and recognized error categories only. Keep secrets out of paths.

## Simulator page controls

Use Node 22+ and local Chrome. Check `running` for the session and `ready` for rendered content. Use `status` or `get_route` for the visible page and `get_pages` for the logic runtime stack. Adapt these paths and selectors to your app.

```js
ding_simulator({ action: "start", projectPath, wait: { selector: ".list", timeoutMs: 20000 } })
ding_simulator({ action: "wait_hidden", text: "Loading" })
ding_interact({ action: "tap", parent: "#one", selector: ".item", attributes: { "data-id": "42" }, wait: { route: "pages/detail/index", text: "Detail" } })
ding_simulator({ action: "back", wait: { selector: ".list" } })
ding_simulator({ action: "navigate", page: "pages/detail/index", pageQuery: "id=77" })
ding_simulator({ action: "wait_for", text: "Saved", timeoutMs: 5000 })
ding_simulator({ action: "stop" })
```

- Pass `wait` to start, reload, navigate, back or an interaction. Routes match the complete path ignoring the leading slash. Selector and text must match the same element. Set `hidden: true` to wait for disappearance or departure from a route when only a route is specified. Page waits default to 10 seconds (15 on first start), capped at 60 seconds. Check `error.details.pageRoute` and the last available `snapshot` on timeout. Top-level start `timeoutMs` bounds the whole launch.
- Copy the latest versioned `ref` verbatim. Refresh the snapshot on `STALE_REF`, narrow `AMBIGUOUS_ELEMENT` candidates by parent or exact rendered DOM attributes, and check overlays or disabled controls on `NOT_ACTIONABLE`. Prefer CSS for class matching. Targets scroll into view automatically.
- Starting the same project without entry or browser overrides reuses the session. A subsequent `ding_dev_server(start)` shares its build, owned and released by `ding_simulator(stop)`. An independent dev worker cannot transfer its live build object. Stop it explicitly before starting the simulator.
- Check `buildPhase`, `compiledAt`, `rebuiltAt` and `hmrAt`. Only SDK hmr-done events populate the last field. Wait for the expected page content to confirm updates. Navigation and stack access require the local minidev rw_host debug interface. Use page taps if unavailable. Restart with start after a Chrome/CDP disconnect. Page state is lost.

### Verify the next save (0.3.1, unreleased)

On the target page, record a condition that is currently false. Save the file, then use the returned `data.baseline` in the second call.

```js
const before = await ding_simulator({action:"update_baseline", verify:{text:"Version B"}})
// Now save the AXML with the new text Version B
await ding_simulator({action:"wait_update", baseline:before.data.baseline, timeoutMs:10000})
```

- Read `status.update` for session-local build sequence, phase, mode, millisecond timestamps and document changes. Independent `ding_dev_server(status)` sessions expose build evidence only in `sessions[].update`. Saves may coalesce. Sequences count observed cycles and cannot detect writes without SDK events. Neither `patch` nor `hmrAt` proves rendering or state retention.
- Use `selector` and/or `text` for a visible element, optionally with `hidden:true` for disappearance. A unique selector supports `value` (input value or rendered text) or `style:{property:"background-color",equals:"rgb(34, 68, 102)"}`. For JS, take two baselines before saving. Wait on one without a condition, tap, then wait on the other with the expected result. Use synthetic, non-sensitive values.
- Waits default to 10 seconds and cap at 60. Only `contentVerified:true` in the wait result confirms two observations of the newly met condition. This cannot establish causality. Omitting verification returns `not_checked`. Regular builds require a new document. Patches can use the same document. Check `error.details.reason` for no update, pre-existing matches, superseded cycles or unmet conditions. A successful wait consumes its baseline. Keep up to 32 baselines per session for five minutes. Rebaseline after navigation, reload, restart or supersession. Refresh snapshot refs after updates.
- Cancelling a pending MCP wait releases that request without consuming the baseline. Reuse it before expiry unless another wait succeeded. After `unrelated_document`, take a new baseline. minidev has no build ID. Only a matching builder lifecycle sequence (`STARTING` then `COMPILING`) groups duplicate notifications as `sdk-pair`. Overlap, missing pairing evidence for duplicate starts or unmatched terminal events can set `restartRequired:true` (`restart_required`). Stop and start the owning simulator or independent dev server, then take a fresh baseline. Reloading or taking a baseline alone cannot reset this state. Normal rebuild verification uses a short Lyra teardown and new-frame window. After a failed build, use a baseline without expectations to check recovery. Simulator-owned macOS Chrome uses a temporary profile and `--use-mock-keychain`. Stopping the simulator also reaps its own Lyra process.


## Credentials

Precedence: explicit tool arguments > environment variables (`DINGTALK_MINIAPP_ID` + `DINGTALK_TOKEN`, or `DINGTALK_APP_KEY` + `DINGTALK_APP_SECRET`) > `ding.config.json` in the project root. See [ding.config.example.json](fixtures/sample-native-miniapp/ding.config.example.json). Tokens/secrets are redacted in all output and logs.

> **New DingTalk console (`/fe/ai`):** analysis, build and headless simulator work need no credentials. If your app lives in the new console and lacks the legacy `qyapi_alipay_eapp_base` permission, preview/upload via the Open Platform API may fail; use `ding_project_open` and sign in to the desktop IDE with your developer account instead.

## Headless simulator notes

- For dd at startup use `ding_mock(install)`. For later interactions use `ding_mock(configure)` after launch.
- It does not replace a real device: native components, real auth (`dd.getAuthCode`, etc.) and permission prompts still need device or desktop-IDE verification.
- The desktop IDE exposes no debugging port, so it is used only for preview/upload (`ding_project_open`), not automated.
- Tools read/write your project directory; `ding_release(upload)` performs a real upload, so confirm first.

## Known limitations

- Simulator verification was performed on macOS with Node 26.
- `minidev` is a third-party SDK; upgrades may require adjusting the workers in `src/workers/`.

## Testing

```bash
npm run typecheck && npm run build && npm test
npm run test:e2e:simulator   # real headless Chrome + minidev simulator
```

## Docs

- Phase 1 design: [docs/design/2026-12-31-dingtalk-miniapp-mcp-phase1-design.md](docs/design/2026-12-31-dingtalk-miniapp-mcp-phase1-design.md)
- Phase 2 design: [docs/design/2026-12-31-dingtalk-miniapp-mcp-phase2-design.md](docs/design/2026-12-31-dingtalk-miniapp-mcp-phase2-design.md)
- Implementation plans (history): [docs/plans/](docs/plans/)
- Architecture overview: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Skill: [SKILL.md (zh)](skills/dingtalk-miniprogram-dev/SKILL.md) / [SKILL.en.md](skills/dingtalk-miniprogram-dev/SKILL.en.md)

## Contributing & License

See [CONTRIBUTING.md](CONTRIBUTING.md) (bilingual). Licensed under [MIT](LICENSE).
