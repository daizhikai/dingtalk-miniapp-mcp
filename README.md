# dingtalk-miniapp-mcp

**English** | [简体中文](README.zh-CN.md)

A local `stdio` MCP Server plus a companion Skill for developing **native DingTalk Mini Programs (AXML / ACSS / JS / JSON)** with AI agents. Unofficial community project, not affiliated with DingTalk / Alibaba.

Design: **thin MCP + fat Skill**, with subprocess isolation.
- **Thin MCP (11 aggregated tools).** External builders, the Open Platform SDK and headless Chrome CDP all run in isolated worker subprocesses, so progress bars and ANSI output never corrupt the MCP `stdio` JSON-RPC channel.
- **Three capability layers**
  - **Zero-dependency core:** static analyzer (page file sets, component references, WeChat-syntax misuse, subpackages, size checks) and revocable dev-only runtime helpers `log-bridge.js` / `dd-mock.js`.
  - **Local dev + headless simulator (`minidev` + Chrome CDP):** build, HMR dev server, open the desktop IDE, render in a headless Web Simulator, semantic snapshots (AXTree + `ref` ids), real tap/input/scroll, phone-frame screenshots (top nav bar and bottom TabBar included), runtime log capture.
  - **DingTalk Open Platform (`dingtalk-miniapp-opensdk` / `ding` CLI fallback):** `accessToken` or `appKey + appSecret`; device preview (with `debug: true` remote-debug code) and upload (guarded against dev-script leftovers).
- **Fat Skill:** [skills/dingtalk-miniprogram-dev/SKILL.md](skills/dingtalk-miniprogram-dev/SKILL.md) encodes the debugging SOP and safety gates (currently written in Chinese).

---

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

## The 11 tools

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
| `ding_logs` | Query, cluster-analyze or clear build and runtime logs |
| `ding_log_bridge` | Local `127.0.0.1` log receiver; generate and cleanly remove `log-bridge.js` / `dd-mock.js` |
| `ding_release` | Device preview (`preview`) and upload (`upload`, with dev-leftover guard) via the Open Platform |

---

## Credentials

Precedence: explicit tool arguments > environment variables (`DINGTALK_MINIAPP_ID` + `DINGTALK_TOKEN`, or `DINGTALK_APP_KEY` + `DINGTALK_APP_SECRET`) > `ding.config.json` in the project root. See [ding.config.example.json](fixtures/sample-native-miniapp/ding.config.example.json). Tokens/secrets are redacted in all output and logs.

> **New DingTalk console (`/fe/ai`):** analysis, build and headless simulator work need no credentials. If your app lives in the new console and lacks the legacy `qyapi_alipay_eapp_base` permission, preview/upload via the Open Platform API may fail; use `ding_project_open` and sign in to the desktop IDE with your developer account instead.

## Headless simulator notes

- The simulator runs on the Alipay kernel (`my=true, dd=false`). If your code calls `dd.*`, run `ding_log_bridge({ action: "install_dd_mock" })`, temporarily `require('./.dingtalk-dev-mcp/dd-mock.js')` at the top of `app.js`, and run `cleanup` (and remove the line) afterwards.
- It does not replace a real device: native components, real auth (`dd.getAuthCode`, etc.) and permission prompts still need device or desktop-IDE verification.
- The desktop IDE exposes no debugging port, so it is used only for preview/upload (`ding_project_open`), not automated.
- Tools read/write your project directory; `ding_release(upload)` performs a real upload, so confirm first.

## Known limitations

- Verified only on macOS with Node 18+.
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
