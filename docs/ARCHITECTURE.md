# Architecture overview

(Detailed Chinese design docs: [phase 1](design/2026-12-31-dingtalk-miniapp-mcp-phase1-design.md), [phase 2](design/2026-12-31-dingtalk-miniapp-mcp-phase2-design.md).)

## Principles
- **Thin MCP, fat Skill.** Only 11 aggregated tools; workflow knowledge lives in the Skill.
- **Subprocess isolation.** `minidev`, the Open Platform SDK and Chrome CDP run in workers under `src/workers/`, talking to the server via structured messages. Nothing but JSON-RPC may touch the server's stdout.
- **Explicit and revocable dev helpers.** `log-bridge.js` / `dd-mock.js` are generated into `.dingtalk-dev-mcp/` of the user's project, never auto-injected, and guarded at upload time.
- **Redaction by default.** Tokens/secrets are masked in every response and log (`src/utils/redact.ts`).

## Layout
- `src/server.ts`, `src/tools/` - MCP server and tool registration (zod schemas, unified result envelope).
- `src/core/` - static analyzer, project config/credentials, log store, log bridge generators.
- `src/adapters/` - worker runner and SDK/CLI adapters.
- `src/workers/` - `minidev-worker`, `simulator-worker` (headless Chrome via CDP), `dingtalk-worker` (Open Platform preview/upload).
- `skills/` - companion Skill (zh canonical, en edition).
- `tests/`, `scripts/e2e-simulator-smoke.mjs`, `fixtures/` - unit/protocol tests and a live simulator e2e.

## Web Simulator flow
`ding_simulator start` → `minidev.devWebSimulator` serves the project → headless Chrome opens it over CDP → `ding_snapshot` reads DOM/AXTree inside the nested page iframe → `ding_interact` converts element rects to real touch events (accounting for the iframe's CSS scale) → `screenshot` clips the full phone frame. Console output and exceptions stream into the runtime log store.
