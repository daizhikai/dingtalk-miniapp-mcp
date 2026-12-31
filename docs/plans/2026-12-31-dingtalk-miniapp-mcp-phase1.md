# dingtalk-miniapp-mcp Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `dingtalk-miniapp-mcp` Phase 1 — a local `stdio` MCP Server (8 aggregated tools) with subprocess-isolated `minidev` and `dingtalk-miniapp-opensdk` adapters, zero-dependency static analyzer, explicit `127.0.0.1` runtime Log Bridge, companion fat Skill (`skills/dingtalk-miniprogram-dev/SKILL.md`), native DingTalk mini-program fixture, and full Vitest unit/adapter/MCP-protocol test coverage.

**Architecture:** Four-layer decoupled TypeScript ESM architecture: (1) thin Tool Layer exposing 8 high-cohesion MCP tools returning a uniform JSON envelope; (2) pure Core Services (`ProjectConfigResolver`, `StaticAnalyzer`, `LogStore`, `LogCollector`, `LogBridgeManager`, `SessionManager`); (3) subprocess-isolated Adapters + Workers (`minidev-worker`, `dingtalk-worker`) communicating over Node IPC with stdout/stderr strictly redirected into `LogStore` so MCP `stdio` JSON-RPC is never polluted; (4) fat Skill SOP guiding AI tool order and safety rules.

**Tech Stack:** Node.js >= 18 (ESM), TypeScript (`strict`, `NodeNext`), `@modelcontextprotocol/sdk`, `zod`, `vitest`. Optional runtime toolchains: `minidev`, `dingtalk-miniapp-opensdk`, `ding` CLI.

---

## File Map & Responsibilities

- `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`: Project tooling, ESM build (`tsc`), `vitest` test scripts, bin entry (`dist/index.js`).
- `fixtures/sample-native-miniapp/**`: Minimal valid native DingTalk mini-program fixture for offline tests and smoke runs.
- `src/types.ts`: Shared `ErrorCode`, `ToolEnvelope`, log/analysis/config/adapter domain types.
- `src/utils/ansi.ts`: Strip ANSI escape sequences from worker stdout/stderr.
- `src/utils/redact.ts`: Mask explicit secrets and common token patterns across strings and objects.
- `src/utils/response.ts`: Build uniform MCP `CallToolResult` envelopes (`okResult`, `errorResult`) with automatic redaction.
- `src/core/project-config.ts`: Resolve `mini.project.json`, `ding.config.json`, `app.json`, and credential precedence (`params > env > ding.config.json`).
- `src/core/static-analyzer.ts`: Zero-dependency static analyzer for native DingTalk mini-program files, JSON validity, page 4-files, `usingComponents`, WeChat syntax pitfalls, subPackages, size estimates, and leftover bridge detection.
- `src/core/log-store.ts`: Fixed-capacity ring buffer (`2000` entries default) with multi-filter queries and rule-based error clustering (`analyze`).
- `src/core/log-collector.ts`: Local `http.Server` (default `127.0.0.1`, random port, `X-Bridge-Token` auth, 64KB body cap, CORS preflight) ingesting runtime logs into `LogStore`.
- `src/core/log-bridge.ts`: Generate `.dingtalk-dev-mcp/log-bridge.js`, detect presence/references in `app.js`, and remove cleanly on `cleanup`.
- `src/workers/protocol.ts`: Typed parent ↔ worker IPC message schemas.
- `src/adapters/types.ts`: `EnvironmentProbe`, `MinidevAdapter`, `DingtalkAdapter` interfaces.
- `src/adapters/worker-runner.ts`: Generic `child_process.fork` isolation runner with ANSI stripping, redaction, timeout termination, and streaming `LogStore` capture.
- `src/adapters/env-probe.ts`: Detect Node, macOS/Windows IDE install paths & running processes, `minidev`, `dingtalk-miniapp-opensdk`, and `ding` CLI.
- `src/workers/minidev-worker.ts` & `src/adapters/minidev-adapter.ts`: Isolated `minidev` (`build`, `dev`, `ide`) execution with CLI fallback.
- `src/workers/dingtalk-worker.ts` & `src/adapters/dingtalk-adapter.ts`: Isolated `dingtalk-miniapp-opensdk` (`preview`, `upload`) execution with `ding` CLI fallback.
- `src/core/session-manager.ts`: Manage persistent `minidev dev` worker sessions with idempotent start and clean shutdown.
- `src/tools/*.ts`: 8 aggregated MCP tools (`env-check`, `project-analyze`, `project-open`, `compile`, `dev-server`, `logs`, `log-bridge`, `release`) + `register-all.ts`.
- `src/server.ts` & `src/index.ts`: `createServer(deps)` factory for DI/testing + `stdio` executable entrypoint with `SIGINT`/`SIGTERM`/`stdin` cleanup.
- `skills/dingtalk-miniprogram-dev/SKILL.md` & `README.md`: Companion fat Skill SOP and usage/configuration documentation.

---

### Task 1: Project Scaffolding & Native Mini-Program Fixture

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `.gitignore`
- Create: `fixtures/sample-native-miniapp/app.json`
- Create: `fixtures/sample-native-miniapp/app.js`
- Create: `fixtures/sample-native-miniapp/app.acss`
- Create: `fixtures/sample-native-miniapp/mini.project.json`
- Create: `fixtures/sample-native-miniapp/ding.config.example.json`
- Create: `fixtures/sample-native-miniapp/pages/index/index.axml`
- Create: `fixtures/sample-native-miniapp/pages/index/index.acss`
- Create: `fixtures/sample-native-miniapp/pages/index/index.js`
- Create: `fixtures/sample-native-miniapp/pages/index/index.json`
- Create: `fixtures/sample-native-miniapp/components/greeting-card/index.axml`
- Create: `fixtures/sample-native-miniapp/components/greeting-card/index.acss`
- Create: `fixtures/sample-native-miniapp/components/greeting-card/index.js`
- Create: `fixtures/sample-native-miniapp/components/greeting-card/index.json`

- [ ] **Step 1: Create `package.json`, `tsconfig.json`, `vitest.config.ts`, and `.gitignore`**

`package.json`:
```json
{
  "name": "dingtalk-miniapp-mcp",
  "version": "0.1.0",
  "description": "Local stdio MCP Server and Skill for native DingTalk Mini Program development (Phase 1)",
  "type": "module",
  "main": "dist/index.js",
  "bin": {
    "dingtalk-miniapp-mcp": "dist/index.js"
  },
  "engines": {
    "node": ">=18.0.0"
  },
  "scripts": {
    "build": "tsc",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.12.1",
    "zod": "^3.25.0"
  },
  "devDependencies": {
    "@types/node": "^22.15.0",
    "typescript": "^5.8.3",
    "vitest": "^3.1.4"
  }
}
```

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "sourceMap": true
  },
  "include": ["src/**/*.ts"],
  "exclude": ["node_modules", "dist", "tests", "fixtures"]
}
```

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 15000,
  },
});
```

`.gitignore`:
```text
node_modules/
dist/
coverage/
.dingtalk-dev-mcp/
*.log
.DS_Store
```

- [ ] **Step 2: Create the minimal native DingTalk mini-program fixture**

`fixtures/sample-native-miniapp/app.json`:
```json
{
  "pages": [
    "pages/index/index"
  ],
  "window": {
    "defaultTitle": "钉钉示例小程序"
  }
}
```

`fixtures/sample-native-miniapp/app.js`:
```js
App({
  onLaunch() {
    console.info('Sample DingTalk MiniApp launched');
  },
  onError(err) {
    console.error('App error:', err);
  }
});
```

`fixtures/sample-native-miniapp/app.acss`:
```css
page {
  background-color: #f7f8fa;
  font-family: -apple-system, BlinkMacSystemFont, sans-serif;
}
```

`fixtures/sample-native-miniapp/mini.project.json`:
```json
{
  "format": 2,
  "compileOptions": {
    "component2": true,
    "typescript": false
  }
}
```

`fixtures/sample-native-miniapp/ding.config.example.json`:
```json
{
  "type": "mp",
  "miniAppId": "5000000000000000",
  "token": "replace-with-your-dingtalk-open-platform-token",
  "desktop": true
}
```

`fixtures/sample-native-miniapp/pages/index/index.json`:
```json
{
  "defaultTitle": "首页",
  "usingComponents": {
    "greeting-card": "/components/greeting-card/index"
  }
}
```

`fixtures/sample-native-miniapp/pages/index/index.axml`:
```xml
<view class="container">
  <greeting-card title="{{title}}" onAction="handleAction" />
</view>
```

`fixtures/sample-native-miniapp/pages/index/index.acss`:
```css
.container {
  padding: 24rpx;
}
```

`fixtures/sample-native-miniapp/pages/index/index.js`:
```js
Page({
  data: {
    title: 'Hello DingTalk MiniApp'
  },
  handleAction() {
    this.setData({ title: 'Clicked!' });
  }
});
```

`fixtures/sample-native-miniapp/components/greeting-card/index.json`:
```json
{
  "component": true
}
```

`fixtures/sample-native-miniapp/components/greeting-card/index.axml`:
```xml
<view class="card" onTap="onTapCard">
  <text>{{title}}</text>
</view>
```

`fixtures/sample-native-miniapp/components/greeting-card/index.acss`:
```css
.card {
  padding: 20rpx;
  background: #ffffff;
  border-radius: 12rpx;
}
```

`fixtures/sample-native-miniapp/components/greeting-card/index.js`:
```js
Component({
  props: {
    title: '',
    onAction: () => {}
  },
  methods: {
    onTapCard() {
      this.props.onAction();
    }
  }
});
```

- [ ] **Step 3: Install npm dependencies and verify tooling**

Run: `npm install` (note: requires network access)
Expected: Installs `@modelcontextprotocol/sdk`, `zod`, `typescript`, `vitest`, `@types/node` cleanly and creates `package-lock.json`.

- [ ] **Step 4: Commit scaffolding and fixture**

```bash
git add package.json package-lock.json tsconfig.json vitest.config.ts .gitignore fixtures/
git commit -m "chore: scaffold typescript project and native dingtalk miniapp fixture"
```

---

### Task 2: Domain Types, ANSI Cleaner, Token Redactor & Envelope Helpers

**Files:**
- Create: `src/types.ts`
- Create: `src/utils/ansi.ts`
- Create: `src/utils/redact.ts`
- Create: `src/utils/response.ts`
- Test: `tests/unit/redact.test.ts`

- [ ] **Step 1: Write the failing test `tests/unit/redact.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { stripAnsi } from '../../src/utils/ansi.js';
import { maskSecret, redactObject, redactText } from '../../src/utils/redact.js';
import { errorResult, okResult } from '../../src/utils/response.js';

describe('ansi & redaction utilities', () => {
  it('strips ANSI color codes cleanly', () => {
    const raw = '\u001b[32mBuild success\u001b[0m in \u001b[1;33m1.2s\u001b[0m';
    expect(stripAnsi(raw)).toBe('Build success in 1.2s');
  });

  it('masks explicit secret tokens keeping only last 4 chars', () => {
    expect(maskSecret('super-secret-token-9876')).toBe('****9876');
    expect(maskSecret('abcd')).toBe('****');
    expect(maskSecret('')).toBe('****');
  });

  it('redacts explicit tokens and common token patterns in text', () => {
    const token = 'dt_live_secret_token_abcd1234';
    const raw = `ding preview --token ${token} && url=https://x.test?token=inline_9999&a=1 {"token":"json_secret_5678"} X-Bridge-Token: bridge_xyz999`;
    const cleaned = redactText(raw, [token]);
    expect(cleaned).not.toContain(token);
    expect(cleaned).not.toContain('inline_9999');
    expect(cleaned).not.toContain('json_secret_5678');
    expect(cleaned).not.toContain('bridge_xyz999');
    expect(cleaned).toContain('****1234');
  });

  it('deeply redacts secrets inside nested objects', () => {
    const obj = {
      ok: true,
      nested: { message: 'failed with token=abcdef123456', list: ['--token mySecret7788'] },
    };
    const safe = redactObject(obj, ['mySecret7788']);
    expect(JSON.stringify(safe)).not.toContain('abcdef123456');
    expect(JSON.stringify(safe)).not.toContain('mySecret7788');
  });

  it('wraps okResult and errorResult in uniform MCP CallToolResult envelopes', () => {
    const ok = okResult('ding_env_check', { ready: true }, 12);
    expect(ok.isError).toBeUndefined();
    const parsedOk = JSON.parse(ok.content[0].text);
    expect(parsedOk).toEqual({
      ok: true,
      data: { ready: true },
      meta: { tool: 'ding_env_check', durationMs: 12 },
    });

    const err = errorResult(
      'ding_release',
      'CREDENTIAL_MISSING',
      'Missing token for --token secret_123456',
      5,
      { remediation: 'Set DINGTALK_TOKEN' },
      ['secret_123456'],
    );
    expect(err.isError).toBe(true);
    const parsedErr = JSON.parse(err.content[0].text);
    expect(parsedErr.ok).toBe(false);
    expect(parsedErr.error.code).toBe('CREDENTIAL_MISSING');
    expect(parsedErr.error.message).not.toContain('secret_123456');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/redact.test.ts`
Expected: FAIL because `src/utils/ansi.ts`, `src/utils/redact.ts`, and `src/utils/response.ts` do not exist.

- [ ] **Step 3: Implement `src/types.ts`, `src/utils/ansi.ts`, `src/utils/redact.ts`, and `src/utils/response.ts`**

`src/types.ts`:
```ts
export type ErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_PROJECT'
  | 'DEPENDENCY_MISSING'
  | 'CREDENTIAL_MISSING'
  | 'BUILD_FAILED'
  | 'SDK_ERROR'
  | 'TIMEOUT'
  | 'COLLECTOR_NOT_RUNNING'
  | 'BRIDGE_PRESENT_ON_UPLOAD';

export interface ToolErrorBody {
  code: ErrorCode;
  message: string;
  remediation?: string;
  details?: unknown;
}

export interface ToolEnvelope<T = unknown> {
  ok: boolean;
  data?: T;
  error?: ToolErrorBody;
  meta: {
    tool: string;
    durationMs: number;
  };
}

export type DingtalkProjectType =
  | 'dingtalk-biz'
  | 'dingtalk-biz-custom'
  | 'dingtalk-biz-isv'
  | 'dingtalk-biz-worktab-plugin'
  | 'dingtalk-personal';

export type LogSource = 'build' | 'runtime';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  id: number;
  timestamp: string;
  source: LogSource;
  level: LogLevel;
  category?: string;
  message: string;
  data?: unknown;
  sessionId?: string;
}

export type AnalysisSeverity = 'error' | 'warning' | 'info';

export interface StaticAnalysisIssue {
  severity: AnalysisSeverity;
  rule: string;
  file: string;
  line?: number;
  message: string;
  suggestion?: string;
}

export interface StaticAnalysisReport {
  projectPath: string;
  summary: {
    errorCount: number;
    warningCount: number;
    infoCount: number;
    pageCount: number;
    subPackageCount: number;
    componentCount: number;
    estimatedTotalBytes: number;
    estimatedMainPackageBytes: number;
    bridgeDetected: boolean;
  };
  issues: StaticAnalysisIssue[];
}
```

`src/utils/ansi.ts`:
```ts
const ANSI_REGEX =
  // eslint-disable-next-line no-control-regex
  /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]/g;

export function stripAnsi(input: string): string {
  return input.replace(ANSI_REGEX, '');
}
```

`src/utils/redact.ts`:
```ts
export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 4) {
    return '****';
  }
  return `****${trimmed.slice(-4)}`;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function redactText(text: string, explicitSecrets: string[] = []): string {
  let result = text;

  for (const secret of explicitSecrets) {
    if (!secret || secret.length < 4) continue;
    result = result.replace(new RegExp(escapeRegExp(secret), 'g'), maskSecret(secret));
  }

  // CLI flag forms: --token value or --token=value
  result = result.replace(/(--token(?:=|\s+))([^\s"'&]+)/gi, (_m, prefix: string, val: string) => {
    return `${prefix}${maskSecret(val)}`;
  });

  // Query or key=value forms: token=value
  result = result.replace(/(\btoken=)([^\s"'&;]+)/gi, (_m, prefix: string, val: string) => {
    return `${prefix}${maskSecret(val)}`;
  });

  // JSON key forms: "token": "value"
  result = result.replace(/("token"\s*:\s*")([^"]+)(")/gi, (_m, p1: string, val: string, p3: string) => {
    return `${p1}${maskSecret(val)}${p3}`;
  });

  // Header forms: X-Bridge-Token: value
  result = result.replace(/(X-Bridge-Token\s*:\s*)([^\s"',}]+)/gi, (_m, prefix: string, val: string) => {
    return `${prefix}${maskSecret(val)}`;
  });

  return result;
}

export function redactObject<T>(value: T, explicitSecrets: string[] = []): T {
  if (typeof value === 'string') {
    return redactText(value, explicitSecrets) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, explicitSecrets)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.toLowerCase() === 'token' && typeof v === 'string') {
        out[k] = maskSecret(v);
      } else {
        out[k] = redactObject(v, explicitSecrets);
      }
    }
    return out as T;
  }
  return value;
}
```

`src/utils/response.ts`:
```ts
import type { ErrorCode, ToolEnvelope } from '../types.js';
import { redactObject, redactText } from './redact.js';

export interface TextToolResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export function okResult<T>(
  tool: string,
  data: T,
  durationMs: number,
  secrets: string[] = [],
): TextToolResult {
  const envelope: ToolEnvelope<T> = {
    ok: true,
    data: redactObject(data, secrets),
    meta: { tool, durationMs: Math.max(0, Math.round(durationMs)) },
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(envelope, null, 2) }],
  };
}

export function errorResult(
  tool: string,
  code: ErrorCode,
  message: string,
  durationMs: number,
  options: { remediation?: string; details?: unknown } = {},
  secrets: string[] = [],
): TextToolResult {
  const envelope: ToolEnvelope = {
    ok: false,
    error: {
      code,
      message: redactText(message, secrets),
      ...(options.remediation ? { remediation: redactText(options.remediation, secrets) } : {}),
      ...(options.details !== undefined ? { details: redactObject(options.details, secrets) } : {}),
    },
    meta: { tool, durationMs: Math.max(0, Math.round(durationMs)) },
  };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(envelope, null, 2) }],
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/redact.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/utils/ tests/unit/redact.test.ts
git commit -m "feat: add domain types, ANSI stripper, token redactor, and response envelope helpers"
```

---

### Task 3: Project Config & Credential Resolver

**Files:**
- Create: `src/core/project-config.ts`
- Test: `tests/unit/project-config.test.ts`

- [ ] **Step 1: Write the failing test `tests/unit/project-config.test.ts`**

```ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveProjectConfig } from '../../src/core/project-config.js';

const tempDirs: string[] = [];

async function makeTempProject(files: Record<string, string>): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-cfg-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('resolveProjectConfig', () => {
  it('applies precedence: explicit params > env vars > ding.config.json', async () => {
    const dir = await makeTempProject({
      'app.json': JSON.stringify({ pages: ['pages/index/index'] }),
      'ding.config.json': JSON.stringify({ appid: 'cfg-app', token: 'cfg-token-1111' }),
      'mini.project.json': JSON.stringify({ format: 2 }),
    });

    const fromConfig = await resolveProjectConfig(dir, {}, {});
    expect(fromConfig.credentials.miniAppId).toBe('cfg-app');
    expect(fromConfig.credentials.miniAppIdSource).toBe('config');
    expect(fromConfig.credentials.token).toBe('cfg-token-1111');
    expect(fromConfig.credentials.tokenMasked).toBe('****1111');

    const fromEnv = await resolveProjectConfig(
      dir,
      {},
      { DINGTALK_MINIAPP_ID: 'env-app', DINGTALK_TOKEN: 'env-token-2222' },
    );
    expect(fromEnv.credentials.miniAppId).toBe('env-app');
    expect(fromEnv.credentials.miniAppIdSource).toBe('env');
    expect(fromEnv.credentials.tokenSource).toBe('env');
    expect(fromEnv.credentials.tokenMasked).toBe('****2222');

    const fromParam = await resolveProjectConfig(
      dir,
      { miniAppId: 'param-app', token: 'param-token-3333' },
      { DINGTALK_MINIAPP_ID: 'env-app', DINGTALK_TOKEN: 'env-token-2222' },
    );
    expect(fromParam.credentials.miniAppId).toBe('param-app');
    expect(fromParam.credentials.miniAppIdSource).toBe('param');
    expect(fromParam.credentials.tokenSource).toBe('param');
  });

  it('reports invalid ding.config.json gracefully without throwing', async () => {
    const dir = await makeTempProject({
      'app.json': JSON.stringify({ pages: [] }),
      'ding.config.json': '{ invalid json',
    });

    const resolved = await resolveProjectConfig(dir, {}, {});
    expect(resolved.hasAppJson).toBe(true);
    expect(resolved.hasDingConfig).toBe(true);
    expect(resolved.configParseErrors.length).toBe(1);
    expect(resolved.credentials.miniAppIdSource).toBe('missing');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/project-config.test.ts`
Expected: FAIL because `src/core/project-config.ts` does not exist.

- [ ] **Step 3: Implement `src/core/project-config.ts`**

```ts
import fs from 'node:fs/promises';
import path from 'node:path';
import { maskSecret } from '../utils/redact.js';

export type CredentialSource = 'param' | 'env' | 'config' | 'missing';

export interface ResolvedCredentials {
  miniAppId?: string;
  miniAppIdSource: CredentialSource;
  token?: string;
  tokenMasked?: string;
  tokenSource: CredentialSource;
}

export interface ResolvedProjectConfig {
  projectPath: string;
  exists: boolean;
  hasAppJson: boolean;
  hasMiniProjectJson: boolean;
  hasDingConfig: boolean;
  miniProjectConfig?: Record<string, unknown>;
  dingConfig?: Record<string, unknown>;
  configParseErrors: string[];
  credentials: ResolvedCredentials;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readJsonSafe(
  filePath: string,
  errors: string[],
): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    errors.push(`${path.basename(filePath)} must contain a JSON object`);
    return undefined;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    errors.push(`Failed to parse ${path.basename(filePath)}: ${msg}`);
    return undefined;
  }
}

function asNonEmptyString(val: unknown): string | undefined {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

export async function resolveProjectConfig(
  rawProjectPath: string,
  overrides: { miniAppId?: string; token?: string } = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<ResolvedProjectConfig> {
  const projectPath = path.resolve(rawProjectPath);
  const exists = await fileExists(projectPath);
  const configParseErrors: string[] = [];

  if (!exists) {
    return {
      projectPath,
      exists: false,
      hasAppJson: false,
      hasMiniProjectJson: false,
      hasDingConfig: false,
      configParseErrors,
      credentials: {
        miniAppIdSource: 'missing',
        tokenSource: 'missing',
      },
    };
  }

  const appJsonPath = path.join(projectPath, 'app.json');
  const miniProjectPath = path.join(projectPath, 'mini.project.json');
  const dingConfigPath = path.join(projectPath, 'ding.config.json');

  const [hasAppJson, hasMiniProjectJson, hasDingConfig] = await Promise.all([
    fileExists(appJsonPath),
    fileExists(miniProjectPath),
    fileExists(dingConfigPath),
  ]);

  const miniProjectConfig = hasMiniProjectJson
    ? await readJsonSafe(miniProjectPath, configParseErrors)
    : undefined;
  const dingConfig = hasDingConfig
    ? await readJsonSafe(dingConfigPath, configParseErrors)
    : undefined;

  const cfgMiniAppId = asNonEmptyString(dingConfig?.miniAppId ?? dingConfig?.appid);
  const cfgToken = asNonEmptyString(dingConfig?.token);

  const paramMiniAppId = asNonEmptyString(overrides.miniAppId);
  const envMiniAppId = asNonEmptyString(env.DINGTALK_MINIAPP_ID);
  let miniAppId: string | undefined;
  let miniAppIdSource: CredentialSource = 'missing';
  if (paramMiniAppId) {
    miniAppId = paramMiniAppId;
    miniAppIdSource = 'param';
  } else if (envMiniAppId) {
    miniAppId = envMiniAppId;
    miniAppIdSource = 'env';
  } else if (cfgMiniAppId) {
    miniAppId = cfgMiniAppId;
    miniAppIdSource = 'config';
  }

  const paramToken = asNonEmptyString(overrides.token);
  const envToken = asNonEmptyString(env.DINGTALK_TOKEN);
  let token: string | undefined;
  let tokenSource: CredentialSource = 'missing';
  if (paramToken) {
    token = paramToken;
    tokenSource = 'param';
  } else if (envToken) {
    token = envToken;
    tokenSource = 'env';
  } else if (cfgToken) {
    token = cfgToken;
    tokenSource = 'config';
  }

  return {
    projectPath,
    exists: true,
    hasAppJson,
    hasMiniProjectJson,
    hasDingConfig,
    miniProjectConfig,
    dingConfig,
    configParseErrors,
    credentials: {
      miniAppId,
      miniAppIdSource,
      token,
      tokenMasked: token ? maskSecret(token) : undefined,
      tokenSource,
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/project-config.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/core/project-config.ts tests/unit/project-config.test.ts
git commit -m "feat: add project config and credential precedence resolver"
```

---

### Task 4: Native DingTalk Mini-Program Static Analyzer

**Files:**
- Create: `src/core/static-analyzer.ts`
- Test: `tests/unit/static-analyzer.test.ts`

- [ ] **Step 1: Write the failing test `tests/unit/static-analyzer.test.ts`**

```ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeMiniAppProject } from '../../src/core/static-analyzer.js';

const FIXTURE_DIR = path.resolve(process.cwd(), 'fixtures/sample-native-miniapp');
const tempDirs: string[] = [];

async function createTempMiniApp(files: Record<string, string>): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-static-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('analyzeMiniAppProject', () => {
  it('passes cleanly with zero errors and zero warnings on the sample fixture', async () => {
    const report = await analyzeMiniAppProject(FIXTURE_DIR);
    expect(report.summary.errorCount).toBe(0);
    expect(report.summary.warningCount).toBe(0);
    expect(report.summary.pageCount).toBe(1);
    expect(report.summary.componentCount).toBe(1);
    expect(report.summary.bridgeDetected).toBe(false);
  });

  it('detects missing page files, dangling components, WeChat syntax pitfalls, and bridge leftovers', async () => {
    const dir = await createTempMiniApp({
      'app.json': JSON.stringify({
        pages: ['pages/index/index', 'pages/missing/index'],
        tabBar: {
          list: [{ pagePath: 'pages/index/index' }],
        },
        subPackages: [
          {
            root: 'pkgA',
            pages: ['detail/index'],
          },
        ],
      }),
      'app.js': `require('./.dingtalk-dev-mcp/log-bridge');\nApp({});`,
      '.dingtalk-dev-mcp/log-bridge.js': '// bridge',
      'pages/index/index.axml': '<view wx:if="{{ok}}" bindtap="go">Hi</view>',
      'pages/index/index.js': 'Page({});',
      'pages/index/index.json': JSON.stringify({
        usingComponents: {
          'ghost-btn': '/components/ghost-btn/index',
        },
      }),
      'pkgA/detail/index.axml': '<view>detail</view>',
      'pkgA/detail/index.js': 'Page({});',
      'pkgA/detail/index.acss': '',
      'pkgA/detail/index.json': '{}',
    });

    const report = await analyzeMiniAppProject(dir);
    const rules = report.issues.map((i) => i.rule);

    expect(report.summary.errorCount).toBeGreaterThanOrEqual(3);
    expect(rules).toContain('missing-page-file');
    expect(rules).toContain('missing-component');
    expect(rules).toContain('wechat-tabbar-list');
    expect(rules).toContain('wechat-axml-syntax');
    expect(rules).toContain('bridge-file-present');
    expect(report.summary.bridgeDetected).toBe(true);
    expect(report.summary.subPackageCount).toBe(1);
  });

  it('reports invalid JSON in app.json', async () => {
    const dir = await createTempMiniApp({
      'app.json': '{ bad json',
      'app.js': 'App({});',
    });
    const report = await analyzeMiniAppProject(dir);
    expect(report.issues.some((i) => i.rule === 'invalid-json' && i.file === 'app.json')).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/static-analyzer.test.ts`
Expected: FAIL because `src/core/static-analyzer.ts` does not exist.

- [ ] **Step 3: Implement `src/core/static-analyzer.ts`**

```ts
import fs from 'node:fs/promises';
import path from 'node:path';
import type { StaticAnalysisIssue, StaticAnalysisReport } from '../types.js';

const MAIN_PACKAGE_WARN_BYTES = 2 * 1024 * 1024;
const TOTAL_PACKAGE_WARN_BYTES = 8 * 1024 * 1024;
const IGNORED_DIRS = new Set(['node_modules', '.git', '.dingtalk-dev-mcp', 'dist']);

const WECHAT_AXML_PATTERNS: Array<{ regex: RegExp; hint: string }> = [
  { regex: /\bwx:(if|elif|else|for|for-item|for-index|key)\b/, hint: '钉钉/支付宝小程序应使用 a:if / a:for 等 a:* 指令' },
  { regex: /\bbind(tap|input|change|confirm|submit)\b/, hint: '钉钉/支付宝小程序事件应使用 onTap / onInput 等驼峰写法' },
  { regex: /\bcatch(tap|input|change)\b/, hint: '钉钉/支付宝小程序阻止冒泡事件应使用 catchTap 等驼峰写法' },
];

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readJsonFile(
  fullPath: string,
  relFile: string,
  issues: StaticAnalysisIssue[],
): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = await fs.readFile(fullPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      issues.push({
        severity: 'error',
        rule: 'invalid-json',
        file: relFile,
        message: `${relFile} 顶层必须是 JSON 对象`,
      });
      return undefined;
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    issues.push({
      severity: 'error',
      rule: 'invalid-json',
      file: relFile,
      message: `${relFile} JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`,
    });
    return undefined;
  }
}

async function scanAxmlPitfalls(
  fullPath: string,
  relFile: string,
  issues: StaticAnalysisIssue[],
): Promise<void> {
  const content = await fs.readFile(fullPath, 'utf8');
  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    for (const pattern of WECHAT_AXML_PATTERNS) {
      const match = line.match(pattern.regex);
      if (match) {
        issues.push({
          severity: 'warning',
          rule: 'wechat-axml-syntax',
          file: relFile,
          line: idx + 1,
          message: `检测到微信小程序语法 "${match[0]}"`,
          suggestion: pattern.hint,
        });
      }
    }
  }
}

async function calculateDirectorySize(
  dir: string,
  excludedRoots: Set<string> = new Set(),
): Promise<number> {
  let total = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (excludedRoots.has(full)) continue;
    if (entry.isDirectory()) {
      total += await calculateDirectorySize(full, excludedRoots);
    } else if (entry.isFile()) {
      const stat = await fs.stat(full);
      total += stat.size;
    }
  }
  return total;
}

function resolveComponentBasePath(
  projectPath: string,
  ownerJsonPath: string,
  compPath: string,
): string {
  if (compPath.startsWith('/')) {
    return path.join(projectPath, compPath.slice(1));
  }
  return path.resolve(path.dirname(ownerJsonPath), compPath);
}

export async function analyzeMiniAppProject(rawProjectPath: string): Promise<StaticAnalysisReport> {
  const projectPath = path.resolve(rawProjectPath);
  const issues: StaticAnalysisIssue[] = [];
  const discoveredComponents = new Set<string>();
  const checkedJsonFiles = new Set<string>();

  const projectExists = await exists(projectPath);
  if (!projectExists) {
    issues.push({
      severity: 'error',
      rule: 'project-not-found',
      file: '.',
      message: `项目目录不存在: ${projectPath}`,
    });
    return {
      projectPath,
      summary: {
        errorCount: 1,
        warningCount: 0,
        infoCount: 0,
        pageCount: 0,
        subPackageCount: 0,
        componentCount: 0,
        estimatedTotalBytes: 0,
        estimatedMainPackageBytes: 0,
        bridgeDetected: false,
      },
      issues,
    };
  }

  // 1. Root files check
  const appJsonPath = path.join(projectPath, 'app.json');
  const appJsPath = path.join(projectPath, 'app.js');
  const miniProjectPath = path.join(projectPath, 'mini.project.json');
  const dingConfigPath = path.join(projectPath, 'ding.config.json');

  if (!(await exists(appJsPath))) {
    issues.push({
      severity: 'error',
      rule: 'missing-root-file',
      file: 'app.js',
      message: '缺少项目入口文件 app.js',
    });
  }

  if (!(await exists(miniProjectPath))) {
    issues.push({
      severity: 'warning',
      rule: 'missing-mini-project-json',
      file: 'mini.project.json',
      message: '缺少 mini.project.json，可能影响 minidev/IDE 编译选项识别',
    });
  } else {
    await readJsonFile(miniProjectPath, 'mini.project.json', issues);
  }

  if (await exists(dingConfigPath)) {
    await readJsonFile(dingConfigPath, 'ding.config.json', issues);
  }

  let appJson: Record<string, unknown> | undefined;
  if (!(await exists(appJsonPath))) {
    issues.push({
      severity: 'error',
      rule: 'missing-root-file',
      file: 'app.json',
      message: '缺少项目配置文件 app.json',
    });
  } else {
    appJson = await readJsonFile(appJsonPath, 'app.json', issues);
  }

  // Helper to validate usingComponents recursively
  async function validateUsingComponents(ownerJsonFullPath: string, parsedJson: Record<string, unknown>): Promise<void> {
    if (checkedJsonFiles.has(ownerJsonFullPath)) return;
    checkedJsonFiles.add(ownerJsonFullPath);

    const using = parsedJson.usingComponents;
    if (!using || typeof using !== 'object' || Array.isArray(using)) return;

    const ownerRel = path.relative(projectPath, ownerJsonFullPath);
    for (const [tagName, target] of Object.entries(using as Record<string, unknown>)) {
      if (typeof target !== 'string' || !target.trim()) continue;
      // Ignore npm bare module imports (no leading '.' or '/')
      if (!target.startsWith('.') && !target.startsWith('/')) continue;

      const base = resolveComponentBasePath(projectPath, ownerJsonFullPath, target);
      const axml = `${base}.axml`;
      const js = `${base}.js`;
      const jsonFile = `${base}.json`;

      const hasAxml = await exists(axml);
      const hasJs = await exists(js);
      if (!hasAxml || !hasJs) {
        issues.push({
          severity: 'error',
          rule: 'missing-component',
          file: ownerRel,
          message: `组件 "${tagName}" 引用路径 "${target}" 缺失必要文件（需存在 .axml 与 .js）`,
          suggestion: `检查路径 ${path.relative(projectPath, base)}.{axml,js}`,
        });
        continue;
      }

      discoveredComponents.add(base);
      await scanAxmlPitfalls(axml, path.relative(projectPath, axml), issues);
      if (await exists(jsonFile)) {
        const compJson = await readJsonFile(jsonFile, path.relative(projectPath, jsonFile), issues);
        if (compJson) {
          await validateUsingComponents(jsonFile, compJson);
        }
      }
    }
  }

  // 2. Pages & subPackages validation
  const allPages: string[] = [];
  const subPackageRoots = new Set<string>();
  let subPackageCount = 0;

  if (appJson) {
    await validateUsingComponents(appJsonPath, appJson);

    if (Array.isArray(appJson.pages)) {
      for (const p of appJson.pages) {
        if (typeof p === 'string' && p.trim()) {
          allPages.push(p.trim());
        }
      }
    } else {
      issues.push({
        severity: 'error',
        rule: 'invalid-app-pages',
        file: 'app.json',
        message: 'app.json 缺少有效的 pages 数组',
      });
    }

    const rawSubs = appJson.subPackages ?? appJson.subpackages;
    if (Array.isArray(rawSubs)) {
      for (const sub of rawSubs) {
        if (!sub || typeof sub !== 'object') continue;
        const subObj = sub as Record<string, unknown>;
        const root = typeof subObj.root === 'string' ? subObj.root.trim().replace(/^\/|\/$/g, '') : '';
        if (!root) continue;
        subPackageCount += 1;
        subPackageRoots.add(path.join(projectPath, root));
        if (Array.isArray(subObj.pages)) {
          for (const sp of subObj.pages) {
            if (typeof sp === 'string' && sp.trim()) {
              allPages.push(`${root}/${sp.trim().replace(/^\//, '')}`);
            }
          }
        }
      }
    }

    // 3. tabBar check
    const tabBar = appJson.tabBar as Record<string, unknown> | undefined;
    if (tabBar && typeof tabBar === 'object') {
      if (Array.isArray(tabBar.list) && !Array.isArray(tabBar.items)) {
        issues.push({
          severity: 'warning',
          rule: 'wechat-tabbar-list',
          file: 'app.json',
          message: 'app.json 的 tabBar 使用了微信规范的 "list" 字段',
          suggestion: '钉钉/支付宝小程序应使用 "tabBar.items"（并配合 pagePath / name / icon / activeIcon）',
        });
      }
      if (Array.isArray(tabBar.items)) {
        for (const item of tabBar.items) {
          if (!item || typeof item !== 'object') continue;
          const it = item as Record<string, unknown>;
          if (typeof it.pagePath === 'string' && !allPages.includes(it.pagePath)) {
            issues.push({
              severity: 'error',
              rule: 'tabbar-page-missing',
              file: 'app.json',
              message: `tabBar.items 中的 pagePath "${it.pagePath}" 未在 pages 中注册`,
            });
          }
          for (const iconKey of ['icon', 'activeIcon'] as const) {
            const iconVal = it[iconKey];
            if (typeof iconVal === 'string' && iconVal.trim() && !/^https?:\/\//.test(iconVal)) {
              const iconFull = path.join(projectPath, iconVal.replace(/^\//, ''));
              if (!(await exists(iconFull))) {
                issues.push({
                  severity: 'error',
                  rule: 'tabbar-icon-missing',
                  file: 'app.json',
                  message: `tabBar.items 中的 ${iconKey} 图标文件不存在: ${iconVal}`,
                });
              }
            }
          }
        }
      }
    }
  }

  for (const page of allPages) {
    const base = path.join(projectPath, page);
    const axml = `${base}.axml`;
    const js = `${base}.js`;
    const acss = `${base}.acss`;
    const jsonFile = `${base}.json`;

    if (!(await exists(axml))) {
      issues.push({
        severity: 'error',
        rule: 'missing-page-file',
        file: `${page}.axml`,
        message: `页面 "${page}" 缺失模板文件 ${page}.axml`,
      });
    } else {
      await scanAxmlPitfalls(axml, `${page}.axml`, issues);
    }

    if (!(await exists(js))) {
      issues.push({
        severity: 'error',
        rule: 'missing-page-file',
        file: `${page}.js`,
        message: `页面 "${page}" 缺失逻辑文件 ${page}.js`,
      });
    }

    if (!(await exists(acss))) {
      issues.push({
        severity: 'warning',
        rule: 'missing-page-optional-file',
        file: `${page}.acss`,
        message: `页面 "${page}" 缺少样式文件 ${page}.acss`,
      });
    }

    if (!(await exists(jsonFile))) {
      issues.push({
        severity: 'warning',
        rule: 'missing-page-optional-file',
        file: `${page}.json`,
        message: `页面 "${page}" 缺少配置文件 ${page}.json`,
      });
    } else {
      const pageJson = await readJsonFile(jsonFile, `${page}.json`, issues);
      if (pageJson) {
        await validateUsingComponents(jsonFile, pageJson);
      }
    }
  }

  // 4. Bridge leftover detection
  const bridgeFile = path.join(projectPath, '.dingtalk-dev-mcp', 'log-bridge.js');
  let bridgeDetected = await exists(bridgeFile);
  if (bridgeDetected) {
    issues.push({
      severity: 'info',
      rule: 'bridge-file-present',
      file: '.dingtalk-dev-mcp/log-bridge.js',
      message: '检测到开发态 Log Bridge 文件，上传发布前请先执行 ding_log_bridge(action: "cleanup")',
    });
  }
  if (await exists(appJsPath)) {
    const appJsContent = await fs.readFile(appJsPath, 'utf8');
    if (appJsContent.includes('log-bridge')) {
      bridgeDetected = true;
      issues.push({
        severity: 'info',
        rule: 'bridge-reference-in-appjs',
        file: 'app.js',
        message: 'app.js 中包含 log-bridge 引用，发版前请移除',
      });
    }
  }

  // 5. Package size estimation
  const estimatedTotalBytes = await calculateDirectorySize(projectPath);
  const estimatedMainPackageBytes = await calculateDirectorySize(projectPath, subPackageRoots);
  if (estimatedMainPackageBytes > MAIN_PACKAGE_WARN_BYTES) {
    issues.push({
      severity: 'warning',
      rule: 'main-package-oversize',
      file: '.',
      message: `主包估算体积约 ${(estimatedMainPackageBytes / 1024 / 1024).toFixed(2)} MB，超过 2MB 建议阈值`,
      suggestion: '考虑将非首屏页面拆入 subPackages 分包或压缩静态资源',
    });
  }
  if (estimatedTotalBytes > TOTAL_PACKAGE_WARN_BYTES) {
    issues.push({
      severity: 'warning',
      rule: 'total-package-oversize',
      file: '.',
      message: `项目估算总体积约 ${(estimatedTotalBytes / 1024 / 1024).toFixed(2)} MB，超过 8MB 建议阈值`,
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  return {
    projectPath,
    summary: {
      errorCount,
      warningCount,
      infoCount,
      pageCount: allPages.length,
      subPackageCount,
      componentCount: discoveredComponents.size,
      estimatedTotalBytes,
      estimatedMainPackageBytes,
      bridgeDetected,
    },
    issues,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/static-analyzer.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/core/static-analyzer.ts tests/unit/static-analyzer.test.ts
git commit -m "feat: add zero-dependency native dingtalk miniapp static analyzer"
```

---

### Task 5: Ring-Buffer Log Store & Error Clustering Analyzer

**Files:**
- Create: `src/core/log-store.ts`
- Test: `tests/unit/log-store.test.ts`

- [ ] **Step 1: Write the failing test `tests/unit/log-store.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { LogStore } from '../../src/core/log-store.js';

describe('LogStore', () => {
  it('enforces ring buffer capacity and filters by source, level, keyword, and limit', () => {
    const store = new LogStore(3);
    store.append({ source: 'build', level: 'info', message: 'start build' });
    store.append({ source: 'build', level: 'error', message: 'AXML syntax error in index.axml' });
    store.append({ source: 'runtime', level: 'warn', message: 'dd.httpRequest slow' });
    store.append({ source: 'runtime', level: 'error', message: 'TypeError: Cannot read properties of undefined' });

    const all = store.query({});
    expect(all.totalStored).toBe(3);
    expect(all.entries.map((e) => e.message)).not.toContain('start build');

    const runtimeErrors = store.query({ source: 'runtime', level: 'error', keyword: 'TypeError' });
    expect(runtimeErrors.entries).toHaveLength(1);
    expect(runtimeErrors.entries[0].source).toBe('runtime');
  });

  it('clusters errors and warnings by diagnostic category', () => {
    const store = new LogStore(50);
    store.append({ source: 'build', level: 'error', message: 'SyntaxError: Unexpected token in app.js' });
    store.append({ source: 'runtime', level: 'error', message: 'TypeError: foo is not a function' });
    store.append({ source: 'runtime', level: 'error', message: 'dd.getAuthCode fail: errCode 401 unauthorized' });
    store.append({ source: 'runtime', level: 'error', message: 'dd.httpRequest failed status 502 timeout' });

    const analysis = store.analyze({ source: 'all' });
    const categories = analysis.clusters.map((c) => c.category);
    expect(categories).toContain('compile_syntax');
    expect(categories).toContain('js_runtime_exception');
    expect(categories).toContain('auth_error');
    expect(categories).toContain('network_error');
    expect(analysis.totalIssues).toBe(4);
  });

  it('clears logs selectively by source', () => {
    const store = new LogStore(10);
    store.append({ source: 'build', level: 'info', message: 'b1' });
    store.append({ source: 'runtime', level: 'info', message: 'r1' });

    const cleared = store.clear('build');
    expect(cleared).toBe(1);
    expect(store.query({}).entries).toHaveLength(1);
    expect(store.query({}).entries[0].source).toBe('runtime');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/log-store.test.ts`
Expected: FAIL because `src/core/log-store.ts` does not exist.

- [ ] **Step 3: Implement `src/core/log-store.ts`**

```ts
import type { LogEntry, LogLevel, LogSource } from '../types.js';
import { stripAnsi } from '../utils/ansi.js';
import { redactObject, redactText } from '../utils/redact.js';

export interface AppendLogInput {
  source: LogSource;
  level: LogLevel;
  message: string;
  category?: string;
  data?: unknown;
  sessionId?: string;
  timestamp?: string;
}

export interface LogQueryOptions {
  source?: 'all' | LogSource;
  level?: 'all' | LogLevel;
  keyword?: string;
  since?: string;
  limit?: number;
}

export interface ErrorCluster {
  category:
    | 'compile_syntax'
    | 'missing_file_or_component'
    | 'js_runtime_exception'
    | 'dd_jsapi_error'
    | 'network_error'
    | 'auth_error'
    | 'other';
  count: number;
  firstSeen: string;
  lastSeen: string;
  samples: string[];
  suggestion: string;
}

const CLUSTER_RULES: Array<{
  category: ErrorCluster['category'];
  match: (entry: LogEntry) => boolean;
  suggestion: string;
}> = [
  {
    category: 'auth_error',
    match: (e) => /\b(401|403|unauthorized|invalid token|getAuthCode|auth fail|鉴权失败)\b/i.test(e.message),
    suggestion: '检查钉钉免登授权流程、miniAppId/token 配置或服务端权限范围',
  },
  {
    category: 'network_error',
    match: (e) => /\b(httpRequest|my\.request|ECONNREFUSED|ETIMEDOUT|timeout|502|503|504|network error|域名不在白名单)\b/i.test(e.message),
    suggestion: '检查接口域名是否配置在钉钉开发者后台安全域名白名单中，以及后端服务连通性',
  },
  {
    category: 'dd_jsapi_error',
    match: (e) => /\bdd\.[a-zA-Z0-9_]+|jsapi/i.test(e.message),
    suggestion: '核对钉钉 JSAPI 入参格式、基础库版本支持情况及客户端容器权限',
  },
  {
    category: 'missing_file_or_component',
    match: (e) => /\b(ENOENT|not found|cannot find module|找不到组件|文件不存在)\b/i.test(e.message),
    suggestion: '先运行 ding_project_analyze 检查 pages 与 usingComponents 路径配置',
  },
  {
    category: 'compile_syntax',
    match: (e) => e.source === 'build' || /\b(SyntaxError|AXML|ACSS|compile failed|编译失败)\b/i.test(e.message),
    suggestion: '根据报错行号检查 AXML/ACSS/JS 语法及 JSON 合法性后重新编译',
  },
  {
    category: 'js_runtime_exception',
    match: (e) => /\b(TypeError|ReferenceError|RangeError|Unhandled|is not a function|Cannot read propert)\b/i.test(e.message),
    suggestion: '检查页面 data 初始化、异步回调空值保护与 this 指向',
  },
];

export class LogStore {
  private readonly maxEntries: number;
  private entries: LogEntry[] = [];
  private nextId = 1;

  constructor(maxEntries = 2000) {
    this.maxEntries = maxEntries;
  }

  append(input: AppendLogInput, secrets: string[] = []): LogEntry {
    const entry: LogEntry = {
      id: this.nextId++,
      timestamp: input.timestamp ?? new Date().toISOString(),
      source: input.source,
      level: input.level,
      category: input.category,
      message: redactText(stripAnsi(input.message), secrets),
      ...(input.data !== undefined ? { data: redactObject(input.data, secrets) } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
    return entry;
  }

  query(options: LogQueryOptions = {}): { totalStored: number; matched: number; entries: LogEntry[] } {
    const source = options.source ?? 'all';
    const level = options.level ?? 'all';
    const keyword = options.keyword?.trim().toLowerCase();
    const sinceMs = options.since ? Date.parse(options.since) : Number.NaN;
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);

    const filtered = this.entries.filter((e) => {
      if (source !== 'all' && e.source !== source) return false;
      if (level !== 'all' && e.level !== level) return false;
      if (!Number.isNaN(sinceMs) && Date.parse(e.timestamp) < sinceMs) return false;
      if (keyword && !e.message.toLowerCase().includes(keyword)) return false;
      return true;
    });

    return {
      totalStored: this.entries.length,
      matched: filtered.length,
      entries: filtered.slice(-limit),
    };
  }

  analyze(options: { source?: 'all' | LogSource; since?: string } = {}): {
    totalIssues: number;
    errorCount: number;
    warnCount: number;
    clusters: ErrorCluster[];
  } {
    const source = options.source ?? 'all';
    const sinceMs = options.since ? Date.parse(options.since) : Number.NaN;

    const relevant = this.entries.filter((e) => {
      if (e.level !== 'error' && e.level !== 'warn') return false;
      if (source !== 'all' && e.source !== source) return false;
      if (!Number.isNaN(sinceMs) && Date.parse(e.timestamp) < sinceMs) return false;
      return true;
    });

    const clusterMap = new Map<ErrorCluster['category'], ErrorCluster>();
    for (const entry of relevant) {
      const rule = CLUSTER_RULES.find((r) => r.match(entry));
      const category: ErrorCluster['category'] = rule?.category ?? 'other';
      const suggestion = rule?.suggestion ?? '结合完整日志上下文与堆栈进一步排查';

      const existing = clusterMap.get(category);
      if (!existing) {
        clusterMap.set(category, {
          category,
          count: 1,
          firstSeen: entry.timestamp,
          lastSeen: entry.timestamp,
          samples: [entry.message],
          suggestion,
        });
      } else {
        existing.count += 1;
        existing.lastSeen = entry.timestamp;
        if (existing.samples.length < 3 && !existing.samples.includes(entry.message)) {
          existing.samples.push(entry.message);
        }
      }
    }

    const clusters = Array.from(clusterMap.values()).sort((a, b) => b.count - a.count);
    return {
      totalIssues: relevant.length,
      errorCount: relevant.filter((e) => e.level === 'error').length,
      warnCount: relevant.filter((e) => e.level === 'warn').length,
      clusters,
    };
  }

  clear(source: 'all' | LogSource = 'all'): number {
    const before = this.entries.length;
    if (source === 'all') {
      this.entries = [];
      return before;
    }
    this.entries = this.entries.filter((e) => e.source !== source);
    return before - this.entries.length;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/log-store.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/core/log-store.ts tests/unit/log-store.test.ts
git commit -m "feat: add ring-buffer LogStore with diagnostic error clustering"
```

---

### Task 6: Local HTTP Log Collector & Explicit Dev Log Bridge Manager

**Files:**
- Create: `src/core/log-collector.ts`
- Create: `src/core/log-bridge.ts`
- Test: `tests/unit/log-collector.test.ts`
- Test: `tests/unit/log-bridge.test.ts`

- [ ] **Step 1: Write failing tests `tests/unit/log-collector.test.ts` and `tests/unit/log-bridge.test.ts`**

`tests/unit/log-collector.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { LogCollector } from '../../src/core/log-collector.js';
import { LogStore } from '../../src/core/log-store.js';

let collector: LogCollector | undefined;

afterEach(async () => {
  if (collector) {
    await collector.stop();
    collector = undefined;
  }
});

describe('LogCollector', () => {
  it('enforces X-Bridge-Token auth, 64KB payload limit, and ingests runtime logs', async () => {
    const store = new LogStore(50);
    collector = new LogCollector(store);
    const info = await collector.start({ host: '127.0.0.1', port: 0 });

    // Unauthorized request rejected
    const unauth = await fetch(info.ingestUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: 'error', message: 'should fail' }),
    });
    expect(unauth.status).toBe(401);

    // Oversize request rejected (> 64KB)
    const huge = await fetch(info.ingestUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': info.sessionToken,
      },
      body: JSON.stringify({ level: 'info', message: 'x'.repeat(70 * 1024) }),
    });
    expect(huge.status).toBe(413);

    // Valid request ingested and redacted
    const ok = await fetch(info.ingestUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': info.sessionToken,
      },
      body: JSON.stringify({
        level: 'error',
        category: 'console',
        message: 'runtime boom token=secret_abcd9999',
      }),
    });
    expect(ok.status).toBe(202);

    const queried = store.query({ source: 'runtime' });
    expect(queried.entries).toHaveLength(1);
    expect(queried.entries[0].message).not.toContain('secret_abcd9999');
    expect(collector.getStatus().receivedCount).toBe(1);
  });
});
```

`tests/unit/log-bridge.test.ts`:
```ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { LogBridgeManager } from '../../src/core/log-bridge.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-bridge-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('LogBridgeManager', () => {
  it('installs valid JS bridge file, detects presence and app.js references, and cleans up', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(path.join(dir, 'app.js'), "require('./.dingtalk-dev-mcp/log-bridge');\nApp({});\n", 'utf8');

    const mgr = new LogBridgeManager();
    const installed = await mgr.installFile(dir, {
      ingestUrl: 'http://127.0.0.1:45678/ingest',
      sessionToken: 'tok-test-1234',
    });

    const content = await fs.readFile(installed.filePath, 'utf8');
    // Verify generated snippet parses as valid JS
    expect(() => new vm.Script(content)).not.toThrow();
    expect(content).toContain('http://127.0.0.1:45678/ingest');
    expect(content).toContain('tok-test-1234');

    const presence = await mgr.detectPresence(dir);
    expect(presence.bridgeFileExists).toBe(true);
    expect(presence.appJsReferenceLines).toEqual([1]);

    const cleaned = await mgr.cleanup(dir);
    expect(cleaned.removedBridgeFile).toBe(true);
    expect(cleaned.remainingAppJsReferenceLines).toEqual([1]);

    const afterPresence = await mgr.detectPresence(dir);
    expect(afterPresence.bridgeFileExists).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/log-collector.test.ts tests/unit/log-bridge.test.ts`
Expected: FAIL because `src/core/log-collector.ts` and `src/core/log-bridge.ts` do not exist.

- [ ] **Step 3: Implement `src/core/log-collector.ts` and `src/core/log-bridge.ts`**

`src/core/log-collector.ts`:
```ts
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LogLevel } from '../types.js';
import { maskSecret } from '../utils/redact.js';
import type { LogStore } from './log-store.js';

const MAX_BODY_BYTES = 64 * 1024;
const VALID_LEVELS = new Set<LogLevel>(['debug', 'info', 'warn', 'error']);

export interface CollectorStartInfo {
  running: true;
  host: string;
  port: number;
  ingestUrl: string;
  healthUrl: string;
  sessionToken: string;
  sessionTokenMasked: string;
}

export interface CollectorStatus {
  running: boolean;
  host?: string;
  port?: number;
  ingestUrl?: string;
  sessionTokenMasked?: string;
  receivedCount: number;
}

export class LogCollector {
  private readonly logStore: LogStore;
  private server?: http.Server;
  private host?: string;
  private port?: number;
  private sessionToken?: string;
  private receivedCount = 0;

  constructor(logStore: LogStore) {
    this.logStore = logStore;
  }

  getActiveSession(): CollectorStartInfo | undefined {
    if (!this.server || !this.host || !this.port || !this.sessionToken) return undefined;
    const urlHost = this.host === '0.0.0.0' ? '127.0.0.1' : this.host;
    return {
      running: true,
      host: this.host,
      port: this.port,
      ingestUrl: `http://${urlHost}:${this.port}/ingest`,
      healthUrl: `http://${urlHost}:${this.port}/health`,
      sessionToken: this.sessionToken,
      sessionTokenMasked: maskSecret(this.sessionToken),
    };
  }

  getStatus(): CollectorStatus {
    const active = this.getActiveSession();
    if (!active) {
      return { running: false, receivedCount: this.receivedCount };
    }
    return {
      running: true,
      host: active.host,
      port: active.port,
      ingestUrl: active.ingestUrl,
      sessionTokenMasked: active.sessionTokenMasked,
      receivedCount: this.receivedCount,
    };
  }

  async start(options: { host?: string; port?: number } = {}): Promise<CollectorStartInfo> {
    const existing = this.getActiveSession();
    if (existing) {
      return existing;
    }

    const host = options.host ?? '127.0.0.1';
    const port = options.port ?? 0;
    const sessionToken = crypto.randomBytes(16).toString('hex');

    const server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Bridge-Token');
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');

      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      if (req.method === 'GET' && req.url === '/health') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (req.method !== 'POST' || req.url !== '/ingest') {
        res.statusCode = 404;
        res.end('Not Found');
        return;
      }

      const providedToken = req.headers['x-bridge-token'];
      if (providedToken !== sessionToken) {
        res.statusCode = 401;
        res.end('Unauthorized');
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let aborted = false;

      req.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_BODY_BYTES) {
          aborted = true;
          res.statusCode = 413;
          res.end('Payload Too Large');
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        if (aborted) return;
        try {
          const raw = Buffer.concat(chunks).toString('utf8');
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          const rawLevel = typeof parsed.level === 'string' ? (parsed.level as LogLevel) : 'info';
          const level: LogLevel = VALID_LEVELS.has(rawLevel) ? rawLevel : 'info';
          const message =
            typeof parsed.message === 'string'
              ? parsed.message
              : JSON.stringify(parsed.message ?? '');

          this.logStore.append(
            {
              source: 'runtime',
              level,
              category: typeof parsed.category === 'string' ? parsed.category : 'runtime',
              message,
              data: parsed.data,
            },
            [sessionToken],
          );
          this.receivedCount += 1;
          res.statusCode = 202;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ accepted: true }));
        } catch {
          res.statusCode = 400;
          res.end('Bad Request');
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });

    const address = server.address() as AddressInfo;
    this.server = server;
    this.host = host;
    this.port = address.port;
    this.sessionToken = sessionToken;

    return this.getActiveSession()!;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = undefined;
    this.host = undefined;
    this.port = undefined;
    this.sessionToken = undefined;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}
```

`src/core/log-bridge.ts`:
```ts
import fs from 'node:fs/promises';
import path from 'node:path';

export const BRIDGE_DIR_NAME = '.dingtalk-dev-mcp';
export const BRIDGE_FILE_NAME = 'log-bridge.js';

export interface BridgePresence {
  bridgeFileExists: boolean;
  bridgeFilePath: string;
  appJsReferenceLines: number[];
}

export class LogBridgeManager {
  getBridgePaths(projectPath: string): { dirPath: string; filePath: string; relativeRequire: string } {
    const absProject = path.resolve(projectPath);
    const dirPath = path.join(absProject, BRIDGE_DIR_NAME);
    const filePath = path.join(dirPath, BRIDGE_FILE_NAME);
    return {
      dirPath,
      filePath,
      relativeRequire: `./${BRIDGE_DIR_NAME}/log-bridge`,
    };
  }

  generateSnippet(ingestUrl: string, sessionToken: string): string {
    return `/* AUTO-GENERATED DEV-ONLY LOG BRIDGE by dingtalk-miniapp-mcp. DO NOT SHIP TO PRODUCTION. */
(function () {
  if (typeof globalThis !== 'undefined' && globalThis.__DINGTALK_DEV_MCP_BRIDGE__) {
    return;
  }
  var INGEST_URL = ${JSON.stringify(ingestUrl)};
  var BRIDGE_TOKEN = ${JSON.stringify(sessionToken)};

  function safeStringify(args) {
    try {
      var parts = [];
      for (var i = 0; i < args.length; i++) {
        var item = args[i];
        if (typeof item === 'string') parts.push(item);
        else if (item instanceof Error) parts.push(item.stack || item.message);
        else parts.push(JSON.stringify(item));
      }
      return parts.join(' ');
    } catch (_e) {
      return '[unserializable log]';
    }
  }

  var rawRequest = null;
  if (typeof dd !== 'undefined' && typeof dd.httpRequest === 'function') {
    rawRequest = dd.httpRequest.bind(dd);
  } else if (typeof my !== 'undefined' && typeof my.request === 'function') {
    rawRequest = my.request.bind(my);
  }

  function sendLog(level, category, message, data) {
    if (!rawRequest) return;
    try {
      rawRequest({
        url: INGEST_URL,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Token': BRIDGE_TOKEN
        },
        data: JSON.stringify({
          level: level,
          category: category,
          message: String(message || ''),
          data: data
        }),
        dataType: 'json',
        fail: function () {}
      });
    } catch (_e) {}
  }

  ['debug', 'log', 'info', 'warn', 'error'].forEach(function (method) {
    if (typeof console === 'undefined' || typeof console[method] !== 'function') return;
    var orig = console[method].bind(console);
    console[method] = function () {
      var level = method === 'log' ? 'info' : method;
      sendLog(level, 'console', safeStringify(arguments));
      return orig.apply(console, arguments);
    };
  });

  if (typeof dd !== 'undefined' && typeof dd.httpRequest === 'function') {
    var origHttp = dd.httpRequest.bind(dd);
    dd.httpRequest = function (opts) {
      if (!opts || opts.url === INGEST_URL) {
        return origHttp(opts);
      }
      var started = Date.now();
      var wrapped = Object.assign({}, opts, {
        success: function (res) {
          sendLog('info', 'network', (opts.method || 'GET') + ' ' + opts.url + ' -> ' + (res && res.status), {
            durationMs: Date.now() - started,
            status: res && res.status
          });
          if (typeof opts.success === 'function') opts.success(res);
        },
        fail: function (err) {
          sendLog('error', 'network', (opts.method || 'GET') + ' ' + opts.url + ' FAILED: ' + safeStringify([err]), {
            durationMs: Date.now() - started
          });
          if (typeof opts.fail === 'function') opts.fail(err);
        }
      });
      return origHttp(wrapped);
    };
  }

  var api = {
    captureError: function (err) {
      sendLog('error', 'app.onError', safeStringify([err]));
    }
  };
  if (typeof globalThis !== 'undefined') {
    globalThis.__DINGTALK_DEV_MCP_BRIDGE__ = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
`;
  }

  async installFile(
    projectPath: string,
    collectorInfo: { ingestUrl: string; sessionToken: string },
  ): Promise<{ filePath: string; integrationSnippet: string }> {
    const { dirPath, filePath, relativeRequire } = this.getBridgePaths(projectPath);
    await fs.mkdir(dirPath, { recursive: true });
    await fs.writeFile(
      filePath,
      this.generateSnippet(collectorInfo.ingestUrl, collectorInfo.sessionToken),
      'utf8',
    );
    return {
      filePath,
      integrationSnippet: `const __bridge = require('${relativeRequire}');\n// 在 App({ onError(err) { __bridge.captureError(err); } }) 中可选上报未捕获异常`,
    };
  }

  async detectPresence(projectPath: string): Promise<BridgePresence> {
    const absProject = path.resolve(projectPath);
    const { filePath } = this.getBridgePaths(absProject);
    let bridgeFileExists = false;
    try {
      await fs.access(filePath);
      bridgeFileExists = true;
    } catch {
      bridgeFileExists = false;
    }

    const appJsReferenceLines: number[] = [];
    const appJsPath = path.join(absProject, 'app.js');
    try {
      const content = await fs.readFile(appJsPath, 'utf8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes('log-bridge')) {
          appJsReferenceLines.push(idx + 1);
        }
      });
    } catch {
      // app.js may not exist
    }

    return {
      bridgeFileExists,
      bridgeFilePath: filePath,
      appJsReferenceLines,
    };
  }

  async cleanup(projectPath: string): Promise<{
    removedBridgeFile: boolean;
    remainingAppJsReferenceLines: number[];
  }> {
    const absProject = path.resolve(projectPath);
    const { dirPath, filePath } = this.getBridgePaths(absProject);
    let removedBridgeFile = false;
    try {
      await fs.unlink(filePath);
      removedBridgeFile = true;
      const leftover = await fs.readdir(dirPath);
      if (leftover.length === 0) {
        await fs.rmdir(dirPath);
      }
    } catch {
      removedBridgeFile = false;
    }

    const presence = await this.detectPresence(absProject);
    return {
      removedBridgeFile,
      remainingAppJsReferenceLines: presence.appJsReferenceLines,
    };
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/log-collector.test.ts tests/unit/log-bridge.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/core/log-collector.ts src/core/log-bridge.ts tests/unit/log-collector.test.ts tests/unit/log-bridge.test.ts
git commit -m "feat: add local HTTP LogCollector and explicit dev LogBridgeManager"
```

---

### Task 7: Worker Isolation Protocol, Adapters, Environment Probe & SessionManager

**Files:**
- Create: `src/workers/protocol.ts`
- Create: `src/adapters/types.ts`
- Create: `src/adapters/worker-runner.ts`
- Create: `src/adapters/env-probe.ts`
- Create: `src/workers/minidev-worker.ts`
- Create: `src/adapters/minidev-adapter.ts`
- Create: `src/workers/dingtalk-worker.ts`
- Create: `src/adapters/dingtalk-adapter.ts`
- Create: `src/core/session-manager.ts`
- Test: `tests/adapter/worker-isolation.test.ts`

- [ ] **Step 1: Write the failing test `tests/adapter/worker-isolation.test.ts`**

```ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runIsolatedWorkerTask } from '../../src/adapters/worker-runner.js';
import { LogStore } from '../../src/core/log-store.js';

const tempDirs: string[] = [];

async function writeFakeWorker(code: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-worker-'));
  tempDirs.push(dir);
  const file = path.join(dir, 'fake-worker.mjs');
  await fs.writeFile(file, code, 'utf8');
  return file;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('runIsolatedWorkerTask', () => {
  it('isolates noisy ANSI stdout/stderr into LogStore, redacts secrets, and returns clean IPC result', async () => {
    const workerPath = await writeFakeWorker(`
      process.on('message', (msg) => {
        console.log('\\x1b[32mNOISY PROGRESS\\x1b[0m --token super_secret_8899');
        console.error('\\x1b[31mWARN LINE\\x1b[0m');
        process.send({
          id: msg.id,
          type: 'result',
          ok: true,
          data: { built: true, output: '/tmp/out' }
        });
      });
    `);

    const store = new LogStore(50);
    const res = await runIsolatedWorkerTask<{ built: boolean; output: string }>({
      workerPath,
      command: 'build',
      payload: {},
      logStore: store,
      logSource: 'build',
      secrets: ['super_secret_8899'],
      timeoutMs: 5000,
    });

    expect(res.ok).toBe(true);
    expect(res.data).toEqual({ built: true, output: '/tmp/out' });

    const logs = store.query({ source: 'build' }).entries;
    expect(logs.some((l) => l.message.includes('NOISY PROGRESS'))).toBe(true);
    expect(logs.every((l) => !l.message.includes('super_secret_8899'))).toBe(true);
    expect(logs.every((l) => !l.message.includes('\u001b['))).toBe(true);
  });

  it('kills hung worker cleanly on timeout and returns TIMEOUT error', async () => {
    const workerPath = await writeFakeWorker(`
      process.on('message', () => {
        setInterval(() => {}, 1000);
      });
    `);

    const store = new LogStore(50);
    const res = await runIsolatedWorkerTask({
      workerPath,
      command: 'build',
      payload: {},
      logStore: store,
      logSource: 'build',
      timeoutMs: 300,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('TIMEOUT');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/adapter/worker-isolation.test.ts`
Expected: FAIL because `src/adapters/worker-runner.ts` does not exist.

- [ ] **Step 3: Implement worker protocol, runner, adapter interfaces, env-probe, minidev/dingtalk workers & adapters, and SessionManager**

`src/workers/protocol.ts`:
```ts
import type { ErrorCode, LogLevel } from '../types.js';

export interface WorkerRequestMessage {
  id: string;
  command: string;
  payload: Record<string, unknown>;
}

export interface WorkerShutdownMessage {
  type: 'shutdown';
}

export type ParentToWorkerMessage = WorkerRequestMessage | WorkerShutdownMessage;

export interface WorkerEventMessage {
  id: string;
  type: 'event';
  level: LogLevel;
  message: string;
  data?: unknown;
}

export interface WorkerResultMessage {
  id: string;
  type: 'result';
  ok: boolean;
  data?: unknown;
  errorCode?: ErrorCode;
  errorMessage?: string;
  remediation?: string;
}

export type WorkerToParentMessage = WorkerEventMessage | WorkerResultMessage;
```

`src/adapters/types.ts`:
```ts
import type { DingtalkProjectType } from '../types.js';

export interface EnvProbeResult {
  nodeVersion: string;
  platform: NodeJS.Platform;
  ideInstalled: boolean;
  idePath?: string;
  ideRunning: boolean;
  minidevAvailable: boolean;
  minidevVersion?: string;
  dingtalkOpenSdkAvailable: boolean;
  dingCliAvailable: boolean;
  dingCliVersion?: string;
}

export interface EnvironmentProbe {
  probe(): Promise<EnvProbeResult>;
}

export interface CompileOptions {
  projectPath: string;
  output?: string;
  minify?: boolean;
  timeoutMs?: number;
}

export interface CompileResult {
  ok: boolean;
  outputPath?: string;
  errors?: string[];
  warnings?: string[];
  errorCode?: 'DEPENDENCY_MISSING' | 'BUILD_FAILED' | 'SDK_ERROR' | 'TIMEOUT';
  errorMessage?: string;
  remediation?: string;
}

export interface OpenIdeOptions {
  projectPath: string;
  projectType: DingtalkProjectType;
  lite?: boolean;
  appPath?: string;
}

export interface OpenIdeResult {
  ok: boolean;
  launchedVia?: 'minidev' | 'ding-cli';
  errorCode?: 'DEPENDENCY_MISSING' | 'SDK_ERROR' | 'TIMEOUT';
  errorMessage?: string;
  remediation?: string;
}

export interface DevSessionHandle {
  sessionId: string;
  projectPath: string;
  startedAt: string;
  getStatus(): { status: 'running' | 'stopped' | 'error'; lastBuildStatus: string };
  stop(): Promise<void>;
}

export interface MinidevAdapter {
  compile(options: CompileOptions): Promise<CompileResult>;
  openIde(options: OpenIdeOptions): Promise<OpenIdeResult>;
  startDevServer(projectPath: string, sessionId: string): Promise<DevSessionHandle>;
}

export interface PreviewOptions {
  projectPath: string;
  miniAppId: string;
  token: string;
  debug?: boolean;
  timeoutMs?: number;
}

export interface PreviewResult {
  ok: boolean;
  debug: boolean;
  qrCodeUrl?: string;
  qrCodeAscii?: string;
  qrCodeImagePath?: string;
  rawSummary?: string;
  errorCode?: 'DEPENDENCY_MISSING' | 'SDK_ERROR' | 'TIMEOUT';
  errorMessage?: string;
  remediation?: string;
}

export interface UploadOptions {
  projectPath: string;
  miniAppId: string;
  token: string;
  version?: string;
  desc?: string;
  timeoutMs?: number;
}

export interface UploadResult {
  ok: boolean;
  version?: string;
  rawSummary?: string;
  errorCode?: 'DEPENDENCY_MISSING' | 'SDK_ERROR' | 'TIMEOUT';
  errorMessage?: string;
  remediation?: string;
}

export interface DingtalkAdapter {
  preview(options: PreviewOptions): Promise<PreviewResult>;
  upload(options: UploadOptions): Promise<UploadResult>;
}
```

`src/adapters/worker-runner.ts`:
```ts
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import type { LogStore } from '../core/log-store.js';
import type { ErrorCode, LogSource } from '../types.js';
import type { WorkerToParentMessage } from '../workers/protocol.js';

export interface RunWorkerOptions {
  workerPath: string;
  command: string;
  payload: Record<string, unknown>;
  logStore: LogStore;
  logSource: LogSource;
  secrets?: string[];
  timeoutMs?: number;
  sessionId?: string;
}

export interface RunWorkerResult<T = unknown> {
  ok: boolean;
  data?: T;
  errorCode?: ErrorCode;
  errorMessage?: string;
  remediation?: string;
}

function attachLineReader(
  stream: NodeJS.ReadableStream | null,
  onLine: (line: string) => void,
): void {
  if (!stream) return;
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim().length > 0) onLine(line);
    }
  });
  stream.on('end', () => {
    if (buffer.trim().length > 0) onLine(buffer);
  });
}

export function runIsolatedWorkerTask<T = unknown>(
  options: RunWorkerOptions,
): Promise<RunWorkerResult<T>> {
  const {
    workerPath,
    command,
    payload,
    logStore,
    logSource,
    secrets = [],
    timeoutMs = 120_000,
    sessionId,
  } = options;

  return new Promise<RunWorkerResult<T>>((resolve) => {
    const id = crypto.randomUUID();
    let settled = false;

    const child = fork(workerPath, [], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      execArgv: [],
    });

    const finish = (result: RunWorkerResult<T>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null && !child.killed) {
        child.kill('SIGTERM');
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      if (child.exitCode === null && !child.killed) {
        child.kill('SIGKILL');
      }
      finish({
        ok: false,
        errorCode: 'TIMEOUT',
        errorMessage: `Worker command "${command}" timed out after ${timeoutMs}ms`,
        remediation: '检查网络连通性或适当调大 timeoutMs 重试',
      });
    }, timeoutMs);

    attachLineReader(child.stdout, (line) => {
      logStore.append({ source: logSource, level: 'info', message: line, sessionId }, secrets);
    });
    attachLineReader(child.stderr, (line) => {
      logStore.append({ source: logSource, level: 'warn', message: line, sessionId }, secrets);
    });

    child.on('message', (rawMsg: unknown) => {
      const msg = rawMsg as WorkerToParentMessage;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'event') {
        logStore.append(
          { source: logSource, level: msg.level, message: msg.message, data: msg.data, sessionId },
          secrets,
        );
      } else if (msg.type === 'result') {
        finish({
          ok: msg.ok,
          data: msg.data as T | undefined,
          errorCode: msg.errorCode,
          errorMessage: msg.errorMessage,
          remediation: msg.remediation,
        });
      }
    });

    child.on('error', (err) => {
      finish({
        ok: false,
        errorCode: 'SDK_ERROR',
        errorMessage: `Failed to spawn worker: ${err.message}`,
      });
    });

    child.on('exit', (code) => {
      if (!settled) {
        finish({
          ok: false,
          errorCode: 'SDK_ERROR',
          errorMessage: `Worker exited unexpectedly with code ${code ?? 'unknown'}`,
        });
      }
    });

    child.send({ id, command, payload });
  });
}
```

`src/adapters/env-probe.ts`:
```ts
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import type { EnvironmentProbe, EnvProbeResult } from './types.js';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

const MAC_IDE_PATHS = [
  '/Applications/小程序开发者工具.app',
  '/Applications/支付宝小程序开发者工具.app',
  '/Applications/MiniProgramStudio.app',
];

const WIN_IDE_PATHS = [
  'C:\\Program Files\\小程序开发者工具\\小程序开发者工具.exe',
  'C:\\Program Files (x86)\\小程序开发者工具\\小程序开发者工具.exe',
];

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function runQuickCommand(cmd: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: 4000 });
    return stdout.trim();
  } catch {
    return undefined;
  }
}

function canResolvePackage(pkgName: string): boolean {
  try {
    require.resolve(pkgName);
    return true;
  } catch {
    return false;
  }
}

export class DefaultEnvironmentProbe implements EnvironmentProbe {
  async probe(): Promise<EnvProbeResult> {
    const candidates = process.platform === 'darwin' ? MAC_IDE_PATHS : process.platform === 'win32' ? WIN_IDE_PATHS : [];
    let idePath: string | undefined;
    for (const candidate of candidates) {
      if (await pathExists(candidate)) {
        idePath = candidate;
        break;
      }
    }

    let ideRunning = false;
    if (process.platform === 'darwin' || process.platform === 'linux') {
      const psOut = await runQuickCommand('ps', ['-ax', '-o', 'comm=']);
      if (psOut) {
        ideRunning = /小程序开发者工具|MiniProgramStudio/i.test(psOut);
      }
    }

    const [minidevCliVer, dingCliVer] = await Promise.all([
      runQuickCommand('minidev', ['-v']),
      runQuickCommand('ding', ['-v']),
    ]);

    const minidevPkg = canResolvePackage('minidev');
    const opensdkPkg = canResolvePackage('dingtalk-miniapp-opensdk');

    return {
      nodeVersion: process.version,
      platform: process.platform,
      ideInstalled: Boolean(idePath),
      idePath,
      ideRunning,
      minidevAvailable: minidevPkg || Boolean(minidevCliVer),
      minidevVersion: minidevCliVer,
      dingtalkOpenSdkAvailable: opensdkPkg,
      dingCliAvailable: Boolean(dingCliVer),
      dingCliVersion: dingCliVer,
    };
  }
}
```

`src/workers/minidev-worker.ts`:
```ts
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { ParentToWorkerMessage, WorkerToParentMessage } from './protocol.js';

const execFileAsync = promisify(execFile);
let activeDevChild: ChildProcess | undefined;

function send(msg: WorkerToParentMessage): void {
  if (typeof process.send === 'function') {
    process.send(msg);
  }
}

async function loadMinidevModule(): Promise<Record<string, unknown> | undefined> {
  try {
    const mod = (await import('minidev')) as Record<string, unknown>;
    return (mod.minidev as Record<string, unknown>) ?? mod;
  } catch {
    return undefined;
  }
}

async function handleBuild(id: string, payload: Record<string, unknown>): Promise<void> {
  const project = String(payload.projectPath);
  const output = typeof payload.output === 'string' ? payload.output : undefined;
  const minify = Boolean(payload.minify);

  const minidev = await loadMinidevModule();
  if (minidev && typeof minidev.build === 'function') {
    try {
      const result = await (minidev.build as (opts: Record<string, unknown>) => Promise<unknown>)({
        project,
        ...(output ? { output } : {}),
        minify,
      });
      send({ id, type: 'result', ok: true, data: { outputPath: output ?? `${project}/dist`, raw: result } });
      return;
    } catch (err) {
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'BUILD_FAILED',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  // CLI fallback
  try {
    const args = ['build', '-p', project];
    if (output) args.push('--output', output);
    if (minify) args.push('--minify');
    const { stdout, stderr } = await execFileAsync('minidev', args, { maxBuffer: 10 * 1024 * 1024 });
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    send({ id, type: 'result', ok: true, data: { outputPath: output ?? `${project}/dist` } });
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    if (e.code === 'ENOENT') {
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'DEPENDENCY_MISSING',
        errorMessage: '未检测到 minidev SDK 或全局 minidev CLI',
        remediation: '执行 npm i -g minidev --registry=https://registry.npmmirror.com 后重试',
      });
      return;
    }
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: 'BUILD_FAILED',
      errorMessage: e.stderr || e.stdout || e.message,
    });
  }
}

async function handleOpenIde(id: string, payload: Record<string, unknown>): Promise<void> {
  const project = String(payload.projectPath);
  const projectType = String(payload.projectType ?? 'dingtalk-biz');
  const lite = Boolean(payload.lite);
  const appPath = typeof payload.appPath === 'string' ? payload.appPath : undefined;

  const args = ['ide', '-p', project, '--project-type', projectType];
  if (lite) args.push('--lite');
  if (appPath) args.push('--app-path', appPath);

  try {
    await execFileAsync('minidev', args, { timeout: 30_000 });
    send({ id, type: 'result', ok: true, data: { launchedVia: 'minidev' } });
    return;
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException;
    if (e.code !== 'ENOENT') {
      send({ id, type: 'result', ok: false, errorCode: 'SDK_ERROR', errorMessage: e.message });
      return;
    }
  }

  // Fallback to ding dev ide
  try {
    await execFileAsync('ding', ['dev', 'ide'], { cwd: project, timeout: 30_000 });
    send({ id, type: 'result', ok: true, data: { launchedVia: 'ding-cli' } });
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException;
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: e.code === 'ENOENT' ? 'DEPENDENCY_MISSING' : 'SDK_ERROR',
      errorMessage: e.code === 'ENOENT' ? '未检测到 minidev 或 ding CLI，无法自动唤起 IDE' : e.message,
      remediation: '安装 minidev（npm i -g minidev）并安装统一版「小程序开发者工具」',
    });
  }
}

function handleDevStart(id: string, payload: Record<string, unknown>): void {
  const project = String(payload.projectPath);
  const child = spawn('minidev', ['dev', '-p', project], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  activeDevChild = child;

  child.stdout?.on('data', (d: Buffer) => {
    send({ id, type: 'event', level: 'info', message: d.toString('utf8').trim() });
  });
  child.stderr?.on('data', (d: Buffer) => {
    send({ id, type: 'event', level: 'warn', message: d.toString('utf8').trim() });
  });
  child.on('error', (err: NodeJS.ErrnoException) => {
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: err.code === 'ENOENT' ? 'DEPENDENCY_MISSING' : 'SDK_ERROR',
      errorMessage: err.code === 'ENOENT' ? '未检测到 minidev CLI，无法启动 DevServer' : err.message,
      remediation: '执行 npm i -g minidev --registry=https://registry.npmmirror.com',
    });
  });
  child.on('spawn', () => {
    send({ id, type: 'result', ok: true, data: { started: true, pid: child.pid } });
  });
}

process.on('message', (raw: ParentToWorkerMessage) => {
  if ('type' in raw && raw.type === 'shutdown') {
    if (activeDevChild && !activeDevChild.killed) {
      activeDevChild.kill('SIGTERM');
    }
    process.exit(0);
  }
  if ('command' in raw) {
    if (raw.command === 'build') {
      void handleBuild(raw.id, raw.payload);
    } else if (raw.command === 'open_ide') {
      void handleOpenIde(raw.id, raw.payload);
    } else if (raw.command === 'dev_start') {
      handleDevStart(raw.id, raw.payload);
    }
  }
});
```

`src/adapters/minidev-adapter.ts`:
```ts
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LogStore } from '../core/log-store.js';
import type { WorkerToParentMessage } from '../workers/protocol.js';
import type {
  CompileOptions,
  CompileResult,
  DevSessionHandle,
  MinidevAdapter,
  OpenIdeOptions,
  OpenIdeResult,
} from './types.js';
import { runIsolatedWorkerTask } from './worker-runner.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.resolve(THIS_DIR, '../workers/minidev-worker.js');

export class IsolatedMinidevAdapter implements MinidevAdapter {
  private readonly logStore: LogStore;

  constructor(logStore: LogStore) {
    this.logStore = logStore;
  }

  async compile(options: CompileOptions): Promise<CompileResult> {
    const res = await runIsolatedWorkerTask<{ outputPath?: string }>({
      workerPath: WORKER_PATH,
      command: 'build',
      payload: {
        projectPath: options.projectPath,
        output: options.output,
        minify: options.minify ?? false,
      },
      logStore: this.logStore,
      logSource: 'build',
      timeoutMs: options.timeoutMs ?? 120_000,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorCode: (res.errorCode as CompileResult['errorCode']) ?? 'BUILD_FAILED',
        errorMessage: res.errorMessage,
        remediation: res.remediation,
      };
    }

    return {
      ok: true,
      outputPath: res.data?.outputPath,
    };
  }

  async openIde(options: OpenIdeOptions): Promise<OpenIdeResult> {
    const res = await runIsolatedWorkerTask<{ launchedVia?: 'minidev' | 'ding-cli' }>({
      workerPath: WORKER_PATH,
      command: 'open_ide',
      payload: {
        projectPath: options.projectPath,
        projectType: options.projectType,
        lite: options.lite ?? false,
        appPath: options.appPath,
      },
      logStore: this.logStore,
      logSource: 'build',
      timeoutMs: 35_000,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorCode: (res.errorCode as OpenIdeResult['errorCode']) ?? 'SDK_ERROR',
        errorMessage: res.errorMessage,
        remediation: res.remediation,
      };
    }

    return {
      ok: true,
      launchedVia: res.data?.launchedVia,
    };
  }

  async startDevServer(projectPath: string, sessionId: string): Promise<DevSessionHandle> {
    const id = crypto.randomUUID();
    const child = fork(WORKER_PATH, [], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      execArgv: [],
    });

    let status: 'running' | 'stopped' | 'error' = 'running';
    let lastBuildStatus = 'starting';
    const startedAt = new Date().toISOString();

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Timed out starting minidev dev server'));
      }, 15_000);

      child.on('message', (raw: unknown) => {
        const msg = raw as WorkerToParentMessage;
        if (!msg || msg.id !== id) return;
        if (msg.type === 'event') {
          this.logStore.append({
            source: 'build',
            level: msg.level,
            message: msg.message,
            sessionId,
          });
          if (/error|fail/i.test(msg.message)) lastBuildStatus = 'error';
          else if (/done|success|ready|compiled/i.test(msg.message)) lastBuildStatus = 'ready';
        } else if (msg.type === 'result') {
          clearTimeout(timer);
          if (msg.ok) {
            lastBuildStatus = 'running';
            resolve();
          } else {
            status = 'error';
            child.kill('SIGTERM');
            reject(new Error(msg.errorMessage ?? 'Failed to start dev server'));
          }
        }
      });

      child.on('exit', () => {
        if (status === 'running') status = 'stopped';
      });

      child.send({ id, command: 'dev_start', payload: { projectPath } });
    });

    return {
      sessionId,
      projectPath,
      startedAt,
      getStatus: () => ({ status, lastBuildStatus }),
      stop: async () => {
        status = 'stopped';
        if (child.exitCode !== null || child.killed) return;
        child.send({ type: 'shutdown' });
        await new Promise<void>((resolve) => {
          const force = setTimeout(() => {
            if (child.exitCode === null) child.kill('SIGKILL');
            resolve();
          }, 3000);
          child.once('exit', () => {
            clearTimeout(force);
            resolve();
          });
        });
      },
    };
  }
}
```

`src/workers/dingtalk-worker.ts`:
```ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ParentToWorkerMessage, WorkerToParentMessage } from './protocol.js';

const execFileAsync = promisify(execFile);

function send(msg: WorkerToParentMessage): void {
  if (typeof process.send === 'function') {
    process.send(msg);
  }
}

async function loadOpenSdk(): Promise<Record<string, unknown> | undefined> {
  try {
    const mod = (await import('dingtalk-miniapp-opensdk')) as Record<string, unknown>;
    return (mod.default as Record<string, unknown>) ?? mod;
  } catch {
    return undefined;
  }
}

async function handlePreview(id: string, payload: Record<string, unknown>): Promise<void> {
  const projectPath = String(payload.projectPath);
  const miniAppId = String(payload.miniAppId);
  const token = String(payload.token);
  const debug = Boolean(payload.debug);

  const sdk = await loadOpenSdk();
  if (sdk) {
    try {
      if (typeof sdk.setConfig === 'function') {
        (sdk.setConfig as (cfg: Record<string, unknown>) => void)({ appKey: miniAppId, appid: miniAppId, token });
      }
      const previewFn = (sdk.preview ?? sdk.miniPreview) as
        | ((opts: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>)
        | undefined;
      if (typeof previewFn === 'function') {
        const res = await previewFn({
          project: projectPath,
          projectPath,
          miniAppId,
          appid: miniAppId,
          token,
          debug,
        });
        send({
          id,
          type: 'result',
          ok: true,
          data: {
            debug,
            qrCodeUrl: typeof res?.qrCodeUrl === 'string' ? res.qrCodeUrl : undefined,
            rawSummary: JSON.stringify(res ?? { ok: true }),
          },
        });
        return;
      }
    } catch (err) {
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'SDK_ERROR',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  // Fallback to ding CLI
  try {
    const args = ['preview', '--miniAppId', miniAppId, '--token', token, '--cwd', projectPath];
    if (debug) args.push('--debug');
    const { stdout, stderr } = await execFileAsync('ding', args, { maxBuffer: 10 * 1024 * 1024 });
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    const urlMatch = stdout.match(/https?:\/\/[^\s]+/);
    send({
      id,
      type: 'result',
      ok: true,
      data: {
        debug,
        qrCodeUrl: urlMatch?.[0],
        rawSummary: stdout.slice(-1000),
      },
    });
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: e.code === 'ENOENT' ? 'DEPENDENCY_MISSING' : 'SDK_ERROR',
      errorMessage:
        e.code === 'ENOENT'
          ? '未检测到 dingtalk-miniapp-opensdk 或全局 ding CLI'
          : e.stderr || e.message,
      remediation: '执行 npm i dingtalk-miniapp-opensdk 或 npm i -g dingtalk-design-cli 后重试',
    });
  }
}

async function handleUpload(id: string, payload: Record<string, unknown>): Promise<void> {
  const projectPath = String(payload.projectPath);
  const miniAppId = String(payload.miniAppId);
  const token = String(payload.token);
  const version = typeof payload.version === 'string' ? payload.version : undefined;
  const desc = typeof payload.desc === 'string' ? payload.desc : undefined;

  const sdk = await loadOpenSdk();
  if (sdk) {
    try {
      if (typeof sdk.setConfig === 'function') {
        (sdk.setConfig as (cfg: Record<string, unknown>) => void)({ appKey: miniAppId, appid: miniAppId, token });
      }
      const uploadFn = (sdk.miniUpload ?? sdk.upload) as
        | ((opts: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>)
        | undefined;
      if (typeof uploadFn === 'function') {
        const res = await uploadFn({
          project: projectPath,
          projectPath,
          miniAppId,
          appid: miniAppId,
          token,
          ...(version ? { version } : {}),
          ...(desc ? { desc } : {}),
        });
        send({
          id,
          type: 'result',
          ok: true,
          data: {
            version: typeof res?.version === 'string' ? res.version : version,
            rawSummary: JSON.stringify(res ?? { ok: true }),
          },
        });
        return;
      }
    } catch (err) {
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'SDK_ERROR',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  // Fallback to ding CLI
  try {
    const args = ['upload', '--miniAppId', miniAppId, '--token', token, '--cwd', projectPath];
    const { stdout, stderr } = await execFileAsync('ding', args, { maxBuffer: 10 * 1024 * 1024 });
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    send({
      id,
      type: 'result',
      ok: true,
      data: { version, rawSummary: stdout.slice(-1000) },
    });
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: e.code === 'ENOENT' ? 'DEPENDENCY_MISSING' : 'SDK_ERROR',
      errorMessage:
        e.code === 'ENOENT'
          ? '未检测到 dingtalk-miniapp-opensdk 或全局 ding CLI'
          : e.stderr || e.message,
      remediation: '执行 npm i dingtalk-miniapp-opensdk 或 npm i -g dingtalk-design-cli 后重试',
    });
  }
}

process.on('message', (raw: ParentToWorkerMessage) => {
  if ('type' in raw && raw.type === 'shutdown') {
    process.exit(0);
  }
  if ('command' in raw) {
    if (raw.command === 'preview') {
      void handlePreview(raw.id, raw.payload);
    } else if (raw.command === 'upload') {
      void handleUpload(raw.id, raw.payload);
    }
  }
});
```

`src/adapters/dingtalk-adapter.ts`:
```ts
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LogStore } from '../core/log-store.js';
import type {
  DingtalkAdapter,
  PreviewOptions,
  PreviewResult,
  UploadOptions,
  UploadResult,
} from './types.js';
import { runIsolatedWorkerTask } from './worker-runner.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.resolve(THIS_DIR, '../workers/dingtalk-worker.js');

export class IsolatedDingtalkAdapter implements DingtalkAdapter {
  private readonly logStore: LogStore;

  constructor(logStore: LogStore) {
    this.logStore = logStore;
  }

  async preview(options: PreviewOptions): Promise<PreviewResult> {
    const res = await runIsolatedWorkerTask<Partial<PreviewResult>>({
      workerPath: WORKER_PATH,
      command: 'preview',
      payload: {
        projectPath: options.projectPath,
        miniAppId: options.miniAppId,
        token: options.token,
        debug: options.debug ?? false,
      },
      logStore: this.logStore,
      logSource: 'build',
      secrets: [options.token],
      timeoutMs: options.timeoutMs ?? 180_000,
    });

    if (!res.ok) {
      return {
        ok: false,
        debug: options.debug ?? false,
        errorCode: (res.errorCode as PreviewResult['errorCode']) ?? 'SDK_ERROR',
        errorMessage: res.errorMessage,
        remediation: res.remediation,
      };
    }

    return {
      ok: true,
      debug: options.debug ?? false,
      qrCodeUrl: res.data?.qrCodeUrl,
      qrCodeAscii: res.data?.qrCodeAscii,
      qrCodeImagePath: res.data?.qrCodeImagePath,
      rawSummary: res.data?.rawSummary,
    };
  }

  async upload(options: UploadOptions): Promise<UploadResult> {
    const res = await runIsolatedWorkerTask<Partial<UploadResult>>({
      workerPath: WORKER_PATH,
      command: 'upload',
      payload: {
        projectPath: options.projectPath,
        miniAppId: options.miniAppId,
        token: options.token,
        version: options.version,
        desc: options.desc,
      },
      logStore: this.logStore,
      logSource: 'build',
      secrets: [options.token],
      timeoutMs: options.timeoutMs ?? 180_000,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorCode: (res.errorCode as UploadResult['errorCode']) ?? 'SDK_ERROR',
        errorMessage: res.errorMessage,
        remediation: res.remediation,
      };
    }

    return {
      ok: true,
      version: res.data?.version ?? options.version,
      rawSummary: res.data?.rawSummary,
    };
  }
}
```

`src/core/session-manager.ts`:
```ts
import crypto from 'node:crypto';
import path from 'node:path';
import type { DevSessionHandle, MinidevAdapter } from '../adapters/types.js';

export interface SessionInfo {
  sessionId: string;
  projectPath: string;
  startedAt: string;
  status: 'running' | 'stopped' | 'error';
  lastBuildStatus: string;
}

export class SessionManager {
  private readonly minidev: MinidevAdapter;
  private readonly sessions = new Map<string, DevSessionHandle>();

  constructor(minidev: MinidevAdapter) {
    this.minidev = minidev;
  }

  async start(rawProjectPath: string): Promise<{ reused: boolean; session: SessionInfo }> {
    const projectPath = path.resolve(rawProjectPath);
    const existing = this.sessions.get(projectPath);
    if (existing && existing.getStatus().status === 'running') {
      return { reused: true, session: this.toInfo(existing) };
    }

    const sessionId = `dev-${crypto.randomBytes(4).toString('hex')}`;
    const handle = await this.minidev.startDevServer(projectPath, sessionId);
    this.sessions.set(projectPath, handle);
    return { reused: false, session: this.toInfo(handle) };
  }

  async stop(rawProjectPath?: string): Promise<string[]> {
    if (rawProjectPath) {
      const projectPath = path.resolve(rawProjectPath);
      const handle = this.sessions.get(projectPath);
      if (!handle) return [];
      await handle.stop();
      this.sessions.delete(projectPath);
      return [handle.sessionId];
    }

    const stopped: string[] = [];
    for (const [key, handle] of this.sessions.entries()) {
      await handle.stop();
      stopped.push(handle.sessionId);
      this.sessions.delete(key);
    }
    return stopped;
  }

  list(): SessionInfo[] {
    return Array.from(this.sessions.values()).map((h) => this.toInfo(h));
  }

  async shutdownAll(): Promise<void> {
    await this.stop();
  }

  private toInfo(handle: DevSessionHandle): SessionInfo {
    const st = handle.getStatus();
    return {
      sessionId: handle.sessionId,
      projectPath: handle.projectPath,
      startedAt: handle.startedAt,
      status: st.status,
      lastBuildStatus: st.lastBuildStatus,
    };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/adapter/worker-isolation.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/workers/ src/adapters/ src/core/session-manager.ts tests/adapter/worker-isolation.test.ts
git commit -m "feat: add subprocess-isolated workers, adapters, env probe, and SessionManager"
```

---

### Task 8: 8 MCP Tools, `createServer` Factory, CLI Stdio Entrypoint & Integration Tests

**Files:**
- Create: `src/tools/context.ts`
- Create: `src/tools/env-check.ts`
- Create: `src/tools/project-analyze.ts`
- Create: `src/tools/project-open.ts`
- Create: `src/tools/compile.ts`
- Create: `src/tools/dev-server.ts`
- Create: `src/tools/logs.ts`
- Create: `src/tools/log-bridge.ts`
- Create: `src/tools/release.ts`
- Create: `src/tools/register-all.ts`
- Create: `src/server.ts`
- Create: `src/index.ts`
- Test: `tests/integration/mcp-inmemory.test.ts`
- Test: `tests/integration/mcp-stdio-smoke.test.ts`

- [ ] **Step 1: Write failing integration tests `tests/integration/mcp-inmemory.test.ts` and `tests/integration/mcp-stdio-smoke.test.ts`**

`tests/integration/mcp-inmemory.test.ts`:
```ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { DingtalkAdapter, EnvironmentProbe, MinidevAdapter } from '../../src/adapters/types.js';
import { createServer } from '../../src/server.js';

const FIXTURE_DIR = path.resolve(process.cwd(), 'fixtures/sample-native-miniapp');
const tempDirs: string[] = [];

async function copyFixtureToTemp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-mcp-e2e-'));
  tempDirs.push(dir);
  await fs.cp(FIXTURE_DIR, dir, { recursive: true });
  return dir;
}

function createMockDeps(): {
  envProbe: EnvironmentProbe;
  minidev: MinidevAdapter;
  dingtalk: DingtalkAdapter;
} {
  return {
    envProbe: {
      probe: async () => ({
        nodeVersion: process.version,
        platform: process.platform,
        ideInstalled: true,
        idePath: '/Applications/小程序开发者工具.app',
        ideRunning: false,
        minidevAvailable: true,
        minidevVersion: '1.8.0',
        dingtalkOpenSdkAvailable: true,
        dingCliAvailable: false,
      }),
    },
    minidev: {
      compile: async ({ projectPath }) => ({ ok: true, outputPath: path.join(projectPath, 'dist') }),
      openIde: async () => ({ ok: true, launchedVia: 'minidev' }),
      startDevServer: async (projectPath, sessionId) => {
        let status: 'running' | 'stopped' = 'running';
        return {
          sessionId,
          projectPath,
          startedAt: new Date().toISOString(),
          getStatus: () => ({ status, lastBuildStatus: 'ready' }),
          stop: async () => {
            status = 'stopped';
          },
        };
      },
    },
    dingtalk: {
      preview: async ({ debug }) => ({
        ok: true,
        debug: Boolean(debug),
        qrCodeUrl: 'https://dingtalk.example/qr/preview-123',
      }),
      upload: async ({ version }) => ({
        ok: true,
        version: version ?? '0.0.1',
      }),
    },
  };
}

function parseEnvelope(result: { content: unknown }): Record<string, unknown> {
  const arr = result.content as Array<{ type: string; text: string }>;
  return JSON.parse(arr[0].text) as Record<string, unknown>;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('MCP Server in-memory integration (all 8 tools)', () => {
  it('registers exactly 8 tools and completes full Phase 1 workflow including upload bridge guard', async () => {
    const projectDir = await copyFixtureToTemp();
    const { server, shutdown } = createServer(createMockDeps());
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'vitest-client', version: '1.0.0' });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name).sort();
      expect(names).toEqual([
        'ding_compile',
        'ding_dev_server',
        'ding_env_check',
        'ding_log_bridge',
        'ding_logs',
        'ding_project_analyze',
        'ding_project_open',
        'ding_release',
      ]);

      // 1. env_check
      const envRes = parseEnvelope(await client.callTool({ name: 'ding_env_check', arguments: { projectPath: projectDir } }));
      expect(envRes.ok).toBe(true);

      // 2. project_analyze
      const analyzeRes = parseEnvelope(
        await client.callTool({ name: 'ding_project_analyze', arguments: { projectPath: projectDir } }),
      );
      expect(analyzeRes.ok).toBe(true);
      expect((analyzeRes.data as { summary: { errorCount: number } }).summary.errorCount).toBe(0);

      // 3. project_open
      const openRes = parseEnvelope(
        await client.callTool({ name: 'ding_project_open', arguments: { projectPath: projectDir } }),
      );
      expect(openRes.ok).toBe(true);

      // 4. compile
      const compileRes = parseEnvelope(
        await client.callTool({ name: 'ding_compile', arguments: { projectPath: projectDir } }),
      );
      expect(compileRes.ok).toBe(true);

      // 5. dev_server start -> status -> stop
      const devStart = parseEnvelope(
        await client.callTool({ name: 'ding_dev_server', arguments: { action: 'start', projectPath: projectDir } }),
      );
      expect(devStart.ok).toBe(true);
      const devStop = parseEnvelope(
        await client.callTool({ name: 'ding_dev_server', arguments: { action: 'stop', projectPath: projectDir } }),
      );
      expect(devStop.ok).toBe(true);

      // 6. log_bridge start -> install -> upload blocked -> cleanup -> upload succeeds
      const colStart = parseEnvelope(
        await client.callTool({ name: 'ding_log_bridge', arguments: { action: 'start_collector' } }),
      );
      expect(colStart.ok).toBe(true);

      const bridgeInstall = parseEnvelope(
        await client.callTool({
          name: 'ding_log_bridge',
          arguments: { action: 'install_file', projectPath: projectDir },
        }),
      );
      expect(bridgeInstall.ok).toBe(true);

      // Upload blocked while bridge exists
      const blockedUpload = await client.callTool({
        name: 'ding_release',
        arguments: {
          action: 'upload',
          projectPath: projectDir,
          miniAppId: '500001',
          token: 'secret-tok-9999',
          version: '1.0.1',
        },
      });
      expect(blockedUpload.isError).toBe(true);
      const blockedEnv = parseEnvelope(blockedUpload);
      expect((blockedEnv.error as { code: string }).code).toBe('BRIDGE_PRESENT_ON_UPLOAD');

      // Cleanup bridge
      const cleaned = parseEnvelope(
        await client.callTool({ name: 'ding_log_bridge', arguments: { action: 'cleanup', projectPath: projectDir } }),
      );
      expect(cleaned.ok).toBe(true);

      // Preview & Upload succeed
      const preview = parseEnvelope(
        await client.callTool({
          name: 'ding_release',
          arguments: {
            action: 'preview',
            projectPath: projectDir,
            miniAppId: '500001',
            token: 'secret-tok-9999',
            debug: true,
          },
        }),
      );
      expect(preview.ok).toBe(true);

      const upload = parseEnvelope(
        await client.callTool({
          name: 'ding_release',
          arguments: {
            action: 'upload',
            projectPath: projectDir,
            miniAppId: '500001',
            token: 'secret-tok-9999',
            version: '1.0.1',
          },
        }),
      );
      expect(upload.ok).toBe(true);

      // 7. logs get & analyze
      const logsRes = parseEnvelope(
        await client.callTool({ name: 'ding_logs', arguments: { action: 'analyze' } }),
      );
      expect(logsRes.ok).toBe(true);
    } finally {
      await client.close();
      await shutdown();
    }
  });
});
```

`tests/integration/mcp-stdio-smoke.test.ts`:
```ts
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const FIXTURE_DIR = path.resolve(process.cwd(), 'fixtures/sample-native-miniapp');

describe('MCP stdio smoke test (compiled dist/index.js)', () => {
  it('communicates cleanly over stdio without stdout pollution', async () => {
    await execFileAsync('npm', ['run', 'build']);

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.resolve(process.cwd(), 'dist/index.js')],
    });
    const client = new Client({ name: 'stdio-smoke-client', version: '1.0.0' });

    await client.connect(transport);
    try {
      const listed = await client.listTools();
      expect(listed.tools).toHaveLength(8);

      const res = await client.callTool({
        name: 'ding_project_analyze',
        arguments: { projectPath: FIXTURE_DIR },
      });
      const text = (res.content as Array<{ type: string; text: string }>)[0].text;
      const parsed = JSON.parse(text) as { ok: boolean; data: { summary: { errorCount: number } } };
      expect(parsed.ok).toBe(true);
      expect(parsed.data.summary.errorCount).toBe(0);
    } finally {
      await client.close();
    }
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/integration/mcp-inmemory.test.ts`
Expected: FAIL because `src/server.ts` and `src/tools/*` do not exist.

- [ ] **Step 3: Implement `src/tools/*`, `src/server.ts`, and `src/index.ts`**

`src/tools/context.ts`:
```ts
import type { DingtalkAdapter, EnvironmentProbe, MinidevAdapter } from '../adapters/types.js';
import type { LogBridgeManager } from '../core/log-bridge.js';
import type { LogCollector } from '../core/log-collector.js';
import type { LogStore } from '../core/log-store.js';
import type { SessionManager } from '../core/session-manager.js';

export interface ToolContext {
  envProbe: EnvironmentProbe;
  minidev: MinidevAdapter;
  dingtalk: DingtalkAdapter;
  logStore: LogStore;
  logCollector: LogCollector;
  logBridge: LogBridgeManager;
  sessions: SessionManager;
}
```

`src/tools/env-check.ts`:
```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerEnvCheckTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_env_check',
    {
      description:
        '检查本机钉钉小程序研发环境（Node、小程序开发者工具 IDE、minidev、dingtalk-miniapp-opensdk/ding）及指定项目的配置与凭据就绪态（脱敏返回）',
      inputSchema: {
        projectPath: z.string().optional().describe('可选：原生钉钉小程序项目根目录路径'),
      },
    },
    async ({ projectPath }) => {
      const started = Date.now();
      const env = await ctx.envProbe.probe();
      const project = projectPath ? await resolveProjectConfig(projectPath) : undefined;

      const remediations: string[] = [];
      if (!env.minidevAvailable) {
        remediations.push('安装 minidev 以支持本地编译/DevServer/唤起 IDE：npm i -g minidev --registry=https://registry.npmmirror.com');
      }
      if (!env.dingtalkOpenSdkAvailable && !env.dingCliAvailable) {
        remediations.push('安装 dingtalk-miniapp-opensdk 或 dingtalk-design-cli 以支持钉钉预览与上传');
      }
      if (!env.ideInstalled) {
        remediations.push('如需桌面模拟器，请从支付宝/钉钉开放平台下载统一的「小程序开发者工具」');
      }
      if (project && !project.credentials.miniAppId) {
        remediations.push('配置 miniAppId：可在 ding.config.json 或环境变量 DINGTALK_MINIAPP_ID 中设置');
      }
      if (project && !project.credentials.token) {
        remediations.push('配置开放平台 token：可在 ding.config.json 或环境变量 DINGTALK_TOKEN 中设置');
      }

      const readyFor = {
        staticAnalyze: project ? project.exists && project.hasAppJson : true,
        compile: env.minidevAvailable,
        ideOpen: (env.minidevAvailable || env.dingCliAvailable) && env.ideInstalled,
        preview:
          (env.dingtalkOpenSdkAvailable || env.dingCliAvailable) &&
          (project ? Boolean(project.credentials.miniAppId && project.credentials.token) : true),
        upload:
          (env.dingtalkOpenSdkAvailable || env.dingCliAvailable) &&
          (project ? Boolean(project.credentials.miniAppId && project.credentials.token) : true),
      };

      const projectSummary = project
        ? {
            projectPath: project.projectPath,
            exists: project.exists,
            hasAppJson: project.hasAppJson,
            hasMiniProjectJson: project.hasMiniProjectJson,
            hasDingConfig: project.hasDingConfig,
            configParseErrors: project.configParseErrors,
            credentials: {
              miniAppId: project.credentials.miniAppId,
              miniAppIdSource: project.credentials.miniAppIdSource,
              tokenMasked: project.credentials.tokenMasked,
              tokenSource: project.credentials.tokenSource,
            },
          }
        : undefined;

      return okResult(
        'ding_env_check',
        { environment: env, project: projectSummary, readyFor, remediations },
        Date.now() - started,
        project?.credentials.token ? [project.credentials.token] : [],
      );
    },
  );
}
```

`src/tools/project-analyze.ts`:
```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { analyzeMiniAppProject } from '../core/static-analyzer.js';
import { errorResult, okResult } from '../utils/response.js';

export function registerProjectAnalyzeTool(server: McpServer): void {
  server.registerTool(
    'ding_project_analyze',
    {
      description:
        '零外部依赖静态分析原生钉钉小程序项目：校验 app.json、页面四件套、usingComponents、分包、微信语法误用、估算包体积及 Log Bridge 残留',
      inputSchema: {
        projectPath: z.string().describe('原生钉钉小程序项目根目录路径'),
      },
    },
    async ({ projectPath }) => {
      const started = Date.now();
      const report = await analyzeMiniAppProject(projectPath);
      if (report.issues.some((i) => i.rule === 'project-not-found')) {
        return errorResult('ding_project_analyze', 'INVALID_PROJECT', `项目目录不存在: ${report.projectPath}`, Date.now() - started);
      }
      return okResult('ding_project_analyze', report, Date.now() - started);
    },
  );
}
```

`src/tools/project-open.ts`:
```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

const PROJECT_TYPES = [
  'dingtalk-biz',
  'dingtalk-biz-custom',
  'dingtalk-biz-isv',
  'dingtalk-biz-worktab-plugin',
  'dingtalk-personal',
] as const;

export function registerProjectOpenTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_project_open',
    {
      description: '通过 minidev ide（或 ding dev ide 兜底）唤起统一版小程序开发者工具并打开指定钉钉小程序项目',
      inputSchema: {
        projectPath: z.string().describe('原生钉钉小程序项目根目录路径'),
        projectType: z.enum(PROJECT_TYPES).optional().describe('钉钉项目类型，默认 dingtalk-biz'),
        lite: z.boolean().optional().describe('是否以 Lite 模式启动 IDE'),
        appPath: z.string().optional().describe('可选：显式指定桌面 IDE 安装路径'),
      },
    },
    async ({ projectPath, projectType, lite, appPath }) => {
      const started = Date.now();
      const cfg = await resolveProjectConfig(projectPath);
      if (!cfg.exists || !cfg.hasAppJson) {
        return errorResult(
          'ding_project_open',
          'INVALID_PROJECT',
          `无效的钉钉小程序项目目录（缺少目录或 app.json）: ${cfg.projectPath}`,
          Date.now() - started,
        );
      }

      const res = await ctx.minidev.openIde({
        projectPath: cfg.projectPath,
        projectType: projectType ?? 'dingtalk-biz',
        lite,
        appPath,
      });

      if (!res.ok) {
        return errorResult(
          'ding_project_open',
          res.errorCode ?? 'SDK_ERROR',
          res.errorMessage ?? '无法打开小程序开发者工具',
          Date.now() - started,
          { remediation: res.remediation },
        );
      }

      return okResult(
        'ding_project_open',
        { projectPath: cfg.projectPath, projectType: projectType ?? 'dingtalk-biz', launchedVia: res.launchedVia },
        Date.now() - started,
      );
    },
  );
}
```

`src/tools/compile.ts`:
```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerCompileTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_compile',
    {
      description: '在隔离子进程中编译原生钉钉小程序（minidev build），返回结构化构建结果与产物路径',
      inputSchema: {
        projectPath: z.string().describe('原生钉钉小程序项目根目录路径'),
        output: z.string().optional().describe('可选：构建产物输出目录'),
        minify: z.boolean().optional().describe('是否开启代码压缩，默认 false'),
        timeoutMs: z.number().int().positive().optional().describe('构建超时时间（毫秒），默认 120000'),
      },
    },
    async ({ projectPath, output, minify, timeoutMs }) => {
      const started = Date.now();
      const cfg = await resolveProjectConfig(projectPath);
      if (!cfg.exists || !cfg.hasAppJson) {
        return errorResult(
          'ding_compile',
          'INVALID_PROJECT',
          `无效的钉钉小程序项目目录（缺少目录或 app.json）: ${cfg.projectPath}`,
          Date.now() - started,
        );
      }

      const res = await ctx.minidev.compile({
        projectPath: cfg.projectPath,
        output,
        minify,
        timeoutMs,
      });

      if (!res.ok) {
        return errorResult(
          'ding_compile',
          res.errorCode ?? 'BUILD_FAILED',
          res.errorMessage ?? '小程序编译失败',
          Date.now() - started,
          { remediation: res.remediation ?? '可调用 ding_logs(action: "analyze", source: "build") 查看详细错误聚类' },
        );
      }

      return okResult(
        'ding_compile',
        { projectPath: cfg.projectPath, outputPath: res.outputPath, warnings: res.warnings ?? [] },
        Date.now() - started,
      );
    },
  );
}
```

`src/tools/dev-server.ts`:
```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerDevServerTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_dev_server',
    {
      description: '管理本地 minidev dev 热更新开发会话（start / stop / status），自动将编译与 HMR 日志持续采集到 LogStore',
      inputSchema: {
        action: z.enum(['start', 'stop', 'status']).describe('会话控制动作'),
        projectPath: z.string().optional().describe('start 时必填；stop 不传则停止全部活跃会话'),
      },
    },
    async ({ action, projectPath }) => {
      const started = Date.now();
      if (action === 'status') {
        return okResult('ding_dev_server', { sessions: ctx.sessions.list() }, Date.now() - started);
      }

      if (action === 'stop') {
        const stoppedSessionIds = await ctx.sessions.stop(projectPath);
        return okResult('ding_dev_server', { stoppedSessionIds, activeSessions: ctx.sessions.list() }, Date.now() - started);
      }

      if (!projectPath) {
        return errorResult('ding_dev_server', 'INVALID_INPUT', 'action="start" 时必须提供 projectPath', Date.now() - started);
      }

      const cfg = await resolveProjectConfig(projectPath);
      if (!cfg.exists || !cfg.hasAppJson) {
        return errorResult('ding_dev_server', 'INVALID_PROJECT', `无效的钉钉小程序项目目录: ${cfg.projectPath}`, Date.now() - started);
      }

      try {
        const startedRes = await ctx.sessions.start(cfg.projectPath);
        return okResult('ding_dev_server', startedRes, Date.now() - started);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const code = msg.includes('未检测到 minidev') ? 'DEPENDENCY_MISSING' : 'SDK_ERROR';
        return errorResult('ding_dev_server', code, msg, Date.now() - started, {
          remediation: code === 'DEPENDENCY_MISSING' ? '执行 npm i -g minidev --registry=https://registry.npmmirror.com' : undefined,
        });
      }
    },
  );
}
```

`src/tools/logs.ts`:
```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerLogsTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_logs',
    {
      description: '查询、智能聚类分析或清空构建日志（build）与运行时 Log Bridge 日志（runtime）',
      inputSchema: {
        action: z.enum(['get', 'analyze', 'clear']).describe('日志操作类型'),
        source: z.enum(['all', 'build', 'runtime']).optional().describe('日志来源过滤，默认 all'),
        level: z.enum(['all', 'debug', 'info', 'warn', 'error']).optional().describe('级别过滤，默认 all'),
        keyword: z.string().optional().describe('关键词过滤'),
        since: z.string().optional().describe('ISO 时间戳起点过滤'),
        limit: z.number().int().min(1).max(500).optional().describe('返回条数上限，默认 50'),
      },
    },
    async ({ action, source, level, keyword, since, limit }) => {
      const started = Date.now();
      if (action === 'clear') {
        const clearedCount = ctx.logStore.clear(source ?? 'all');
        return okResult('ding_logs', { clearedCount, source: source ?? 'all' }, Date.now() - started);
      }
      if (action === 'analyze') {
        const analysis = ctx.logStore.analyze({ source: source ?? 'all', since });
        return okResult('ding_logs', analysis, Date.now() - started);
      }
      const result = ctx.logStore.query({ source, level, keyword, since, limit });
      return okResult('ding_logs', result, Date.now() - started);
    },
  );
}
```

`src/tools/log-bridge.ts`:
```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerLogBridgeTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_log_bridge',
    {
      description:
        '管理本地运行时日志接收器（默认 127.0.0.1 + X-Bridge-Token）与显式可撤回的 dev 态 .dingtalk-dev-mcp/log-bridge.js 文件',
      inputSchema: {
        action: z
          .enum(['start_collector', 'stop_collector', 'status', 'install_file', 'cleanup'])
          .describe('Log Bridge 操作类型'),
        projectPath: z.string().optional().describe('install_file / cleanup 时必填；status 可选'),
        host: z.string().optional().describe('start_collector 监听地址，默认 127.0.0.1（真机局域网调试可显式传 0.0.0.0）'),
        port: z.number().int().min(0).max(65535).optional().describe('start_collector 监听端口，默认 0 随机分配'),
      },
    },
    async ({ action, projectPath, host, port }) => {
      const started = Date.now();
      if (action === 'start_collector') {
        const info = await ctx.logCollector.start({ host, port });
        return okResult(
          'ding_log_bridge',
          {
            running: info.running,
            host: info.host,
            port: info.port,
            ingestUrl: info.ingestUrl,
            healthUrl: info.healthUrl,
            sessionTokenMasked: info.sessionTokenMasked,
          },
          Date.now() - started,
          [info.sessionToken],
        );
      }

      if (action === 'stop_collector') {
        await ctx.logCollector.stop();
        return okResult('ding_log_bridge', { running: false }, Date.now() - started);
      }

      if (action === 'status') {
        const collector = ctx.logCollector.getStatus();
        const presence = projectPath ? await ctx.logBridge.detectPresence(projectPath) : undefined;
        return okResult('ding_log_bridge', { collector, projectBridge: presence }, Date.now() - started);
      }

      if (!projectPath) {
        return errorResult('ding_log_bridge', 'INVALID_INPUT', `action="${action}" 时必须提供 projectPath`, Date.now() - started);
      }

      const cfg = await resolveProjectConfig(projectPath);
      if (!cfg.exists) {
        return errorResult('ding_log_bridge', 'INVALID_PROJECT', `项目目录不存在: ${cfg.projectPath}`, Date.now() - started);
      }

      if (action === 'install_file') {
        const active = ctx.logCollector.getActiveSession();
        if (!active) {
          return errorResult(
            'ding_log_bridge',
            'COLLECTOR_NOT_RUNNING',
            '本地 Log Collector 尚未启动，无法生成绑定会话 Token 的桥接文件',
            Date.now() - started,
            { remediation: '先调用 ding_log_bridge(action: "start_collector")，再调用 install_file' },
          );
        }
        const installed = await ctx.logBridge.installFile(cfg.projectPath, {
          ingestUrl: active.ingestUrl,
          sessionToken: active.sessionToken,
        });
        return okResult(
          'ding_log_bridge',
          {
            filePath: installed.filePath,
            ingestUrl: active.ingestUrl,
            integrationSnippet: installed.integrationSnippet,
            note: '工具未自动修改 app.js；开发调试结束后请务必调用 ding_log_bridge(action: "cleanup") 并移除 app.js 中的引入行',
          },
          Date.now() - started,
          [active.sessionToken],
        );
      }

      const cleaned = await ctx.logBridge.cleanup(cfg.projectPath);
      return okResult('ding_log_bridge', cleaned, Date.now() - started);
    },
  );
}
```

`src/tools/release.ts`:
```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerReleaseTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_release',
    {
      description:
        '基于 dingtalk-miniapp-opensdk（或 ding CLI 兜底）执行钉钉真机预览（preview，支持 debug 真机调试码）或上传代码包到钉钉开放平台（upload，内置 Log Bridge 残留防误传拦截）',
      inputSchema: {
        action: z.enum(['preview', 'upload']).describe('preview 生成预览/真机调试码；upload 上传开发版本'),
        projectPath: z.string().describe('原生钉钉小程序项目根目录路径'),
        debug: z.boolean().optional().describe('仅 preview 有效：true 生成真机远程调试二维码'),
        version: z.string().optional().describe('仅 upload 有效：版本号（可选）'),
        desc: z.string().optional().describe('仅 upload 有效：版本描述（可选）'),
        miniAppId: z.string().optional().describe('可选：覆盖环境变量或 ding.config.json 中的 miniAppId'),
        token: z.string().optional().describe('可选：覆盖环境变量或 ding.config.json 中的开放平台 token'),
        allowBridgeOnUpload: z.boolean().optional().describe('默认 false；仅排查特殊场景时可显式放行含 bridge 的上传'),
        timeoutMs: z.number().int().positive().optional().describe('超时时间（毫秒），默认 180000'),
      },
    },
    async ({ action, projectPath, debug, version, desc, miniAppId, token, allowBridgeOnUpload, timeoutMs }) => {
      const started = Date.now();
      const cfg = await resolveProjectConfig(projectPath, { miniAppId, token });
      const secrets = cfg.credentials.token ? [cfg.credentials.token] : [];

      if (!cfg.exists || !cfg.hasAppJson) {
        return errorResult(
          'ding_release',
          'INVALID_PROJECT',
          `无效的钉钉小程序项目目录（缺少目录或 app.json）: ${cfg.projectPath}`,
          Date.now() - started,
          {},
          secrets,
        );
      }

      if (!cfg.credentials.miniAppId || !cfg.credentials.token) {
        const missing: string[] = [];
        if (!cfg.credentials.miniAppId) missing.push('miniAppId (DINGTALK_MINIAPP_ID)');
        if (!cfg.credentials.token) missing.push('token (DINGTALK_TOKEN)');
        return errorResult(
          'ding_release',
          'CREDENTIAL_MISSING',
          `缺少钉钉开放平台凭据: ${missing.join(', ')}`,
          Date.now() - started,
          { remediation: '请通过工具入参、环境变量或项目根目录 ding.config.json 提供 miniAppId 与 token' },
          secrets,
        );
      }

      if (action === 'upload' && !allowBridgeOnUpload) {
        const presence = await ctx.logBridge.detectPresence(cfg.projectPath);
        if (presence.bridgeFileExists || presence.appJsReferenceLines.length > 0) {
          return errorResult(
            'ding_release',
            'BRIDGE_PRESENT_ON_UPLOAD',
            '上传前检测到开发态 Log Bridge 残留文件或 app.js 引用，已拦截以防调试代码发布上线',
            Date.now() - started,
            {
              remediation: '请先执行 ding_log_bridge(action: "cleanup") 并移除 app.js 中的 log-bridge 引用后重试',
              details: presence,
            },
            secrets,
          );
        }
      }

      if (action === 'preview') {
        const res = await ctx.dingtalk.preview({
          projectPath: cfg.projectPath,
          miniAppId: cfg.credentials.miniAppId,
          token: cfg.credentials.token,
          debug: debug ?? false,
          timeoutMs,
        });
        if (!res.ok) {
          return errorResult(
            'ding_release',
            res.errorCode ?? 'SDK_ERROR',
            res.errorMessage ?? '生成钉钉预览二维码失败',
            Date.now() - started,
            { remediation: res.remediation },
            secrets,
          );
        }
        return okResult(
          'ding_release',
          {
            action: 'preview',
            miniAppId: cfg.credentials.miniAppId,
            debug: res.debug,
            qrCodeUrl: res.qrCodeUrl,
            qrCodeAscii: res.qrCodeAscii,
            qrCodeImagePath: res.qrCodeImagePath,
            rawSummary: res.rawSummary,
          },
          Date.now() - started,
          secrets,
        );
      }

      const up = await ctx.dingtalk.upload({
        projectPath: cfg.projectPath,
        miniAppId: cfg.credentials.miniAppId,
        token: cfg.credentials.token,
        version,
        desc,
        timeoutMs,
      });
      if (!up.ok) {
        return errorResult(
          'ding_release',
          up.errorCode ?? 'SDK_ERROR',
          up.errorMessage ?? '上传钉钉小程序代码失败',
          Date.now() - started,
          { remediation: up.remediation },
          secrets,
        );
      }
      return okResult(
        'ding_release',
        {
          action: 'upload',
          miniAppId: cfg.credentials.miniAppId,
          version: up.version,
          rawSummary: up.rawSummary,
        },
        Date.now() - started,
        secrets,
      );
    },
  );
}
```

`src/tools/register-all.ts`:
```ts
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolContext } from './context.js';
import { registerCompileTool } from './compile.js';
import { registerDevServerTool } from './dev-server.js';
import { registerEnvCheckTool } from './env-check.js';
import { registerLogBridgeTool } from './log-bridge.js';
import { registerLogsTool } from './logs.js';
import { registerProjectAnalyzeTool } from './project-analyze.js';
import { registerProjectOpenTool } from './project-open.js';
import { registerReleaseTool } from './release.js';

export function registerAllTools(server: McpServer, ctx: ToolContext): void {
  registerEnvCheckTool(server, ctx);
  registerProjectAnalyzeTool(server);
  registerProjectOpenTool(server, ctx);
  registerCompileTool(server, ctx);
  registerDevServerTool(server, ctx);
  registerLogsTool(server, ctx);
  registerLogBridgeTool(server, ctx);
  registerReleaseTool(server, ctx);
}
```

`src/server.ts`:
```ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { IsolatedDingtalkAdapter } from './adapters/dingtalk-adapter.js';
import { DefaultEnvironmentProbe } from './adapters/env-probe.js';
import { IsolatedMinidevAdapter } from './adapters/minidev-adapter.js';
import type { DingtalkAdapter, EnvironmentProbe, MinidevAdapter } from './adapters/types.js';
import { LogBridgeManager } from './core/log-bridge.js';
import { LogCollector } from './core/log-collector.js';
import { LogStore } from './core/log-store.js';
import { SessionManager } from './core/session-manager.js';
import type { ToolContext } from './tools/context.js';
import { registerAllTools } from './tools/register-all.js';

export interface CreateServerDeps {
  envProbe?: EnvironmentProbe;
  minidev?: MinidevAdapter;
  dingtalk?: DingtalkAdapter;
  logStore?: LogStore;
}

export function createServer(deps: CreateServerDeps = {}): {
  server: McpServer;
  context: ToolContext;
  shutdown: () => Promise<void>;
} {
  const logStore = deps.logStore ?? new LogStore(2000);
  const envProbe = deps.envProbe ?? new DefaultEnvironmentProbe();
  const minidev = deps.minidev ?? new IsolatedMinidevAdapter(logStore);
  const dingtalk = deps.dingtalk ?? new IsolatedDingtalkAdapter(logStore);
  const logCollector = new LogCollector(logStore);
  const logBridge = new LogBridgeManager();
  const sessions = new SessionManager(minidev);

  const context: ToolContext = {
    envProbe,
    minidev,
    dingtalk,
    logStore,
    logCollector,
    logBridge,
    sessions,
  };

  const server = new McpServer({
    name: 'dingtalk-miniapp-mcp',
    version: '0.1.0',
  });

  registerAllTools(server, context);

  const shutdown = async () => {
    await Promise.allSettled([sessions.shutdownAll(), logCollector.stop()]);
  };

  return { server, context, shutdown };
}
```

`src/index.ts`:
```ts
#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

async function main(): Promise<void> {
  const { server, shutdown } = createServer();
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  const cleanupAndExit = async (code: number) => {
    if (shuttingDown) return;
    shuttingDown = true;
    await shutdown();
    process.exit(code);
  };

  process.on('SIGINT', () => void cleanupAndExit(0));
  process.on('SIGTERM', () => void cleanupAndExit(0));
  process.stdin.on('end', () => void cleanupAndExit(0));
  process.stdin.on('close', () => void cleanupAndExit(0));

  await server.connect(transport);
}

main().catch((err) => {
  console.error('[dingtalk-miniapp-mcp] fatal startup error:', err);
  process.exit(1);
});
```

- [ ] **Step 4: Run build and integration tests to verify everything passes**

Run: `npm run build && npx vitest run tests/integration/mcp-inmemory.test.ts tests/integration/mcp-stdio-smoke.test.ts`
Expected: TypeScript builds with 0 errors and both integration test files PASS.

- [ ] **Step 5: Commit**

```bash
git add src/tools/ src/server.ts src/index.ts tests/integration/
git commit -m "feat: implement all 8 MCP tools, stdio entrypoint, and protocol integration tests"
```

---

### Task 9: Companion Fat Skill, README & Final Full Verification

**Files:**
- Create: `skills/dingtalk-miniprogram-dev/SKILL.md`
- Create: `README.md`

- [ ] **Step 1: Create `skills/dingtalk-miniprogram-dev/SKILL.md`**

Write the complete companion Skill document containing:
- YAML frontmatter (`name: dingtalk-miniprogram-dev`, clear trigger `description`)
- Exact tool quick-reference matching all 8 implemented tools (`ding_env_check`, `ding_project_analyze`, `ding_project_open`, `ding_compile`, `ding_dev_server`, `ding_logs`, `ding_log_bridge`, `ding_release`)
- Mandatory SOP sequence (`env_check` → `project_analyze` → `compile` / `dev_server` → optional `log_bridge` + `logs(analyze)` → `log_bridge(cleanup)` → `release(preview)` → user confirmation → `release(upload)`)
- Credential configuration cheatsheet (`DINGTALK_MINIAPP_ID`, `DINGTALK_TOKEN`, `ding.config.json`) & `projectType` table (`dingtalk-biz` etc.)
- Explicit Phase 1 boundaries (no simulator tap/input/snapshot; hand off QR preview to human for visual/native `dd.*` checks) and common error-code remediation table matching all 9 `ErrorCode` values.

- [ ] **Step 2: Create `README.md`**

Write concise project documentation covering:
- Architecture summary ("瘦 MCP + 胖 Skill", dual base `minidev` + `dingtalk-miniapp-opensdk`)
- Installation & build (`npm install && npm run build`)
- MCP client configuration snippet (`mcpServers` JSON for Claude Code / Cursor / Antigravity)
- Environment variables (`DINGTALK_MINIAPP_ID`, `DINGTALK_TOKEN`) & `ding.config.json` format
- All 8 tools summary table & Skill path (`skills/dingtalk-miniprogram-dev/SKILL.md`)
- Testing instructions (`npm test`).

- [ ] **Step 3: Run full verification suite**

Run: `npm run typecheck && npm run build && npm test`
Expected: Zero TypeScript errors, clean `dist/` build, and 100% of unit, adapter isolation, in-memory MCP, and stdio smoke tests PASS.

- [ ] **Step 4: Commit Skill and README**

```bash
git add skills/dingtalk-miniprogram-dev/SKILL.md README.md
git commit -m "docs: add companion dingtalk-miniprogram-dev Skill and README"
```
