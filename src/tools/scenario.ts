import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { diagnosticLabel } from '../utils/diagnostic.js';
import { aliases, methods, forwards } from '../core/dd-runtime.js';
import { writeReport, type Row, type Report } from '../core/scenario-report.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';
import type { SimulatorActionResult } from '../adapters/types.js';
import type { MeasuredDevice, WaitCondition } from '../types.js';
import { parseSteps, scenarioShape, type Scenario, type Step } from './scenario-schema.js';

class Failure extends Error {}
function unwrap<T>(res: SimulatorActionResult<T>) {
  if (!res.ok) throw new Failure(res.errorCode ?? 'SDK_ERROR');
  return res.data!;
}
type Calls = { calls?: { api: string; outcome: string; id: number; at: number }[]; active: boolean };
type Profile = { profile: string; latencyMs: number };
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function run(ctx: ToolContext, input: Scenario, steps: Step[]) {
  const sim = ctx.simulator;
  const start = Date.now(),
    deadline = start + (input.timeoutMs ?? 120000);
  const current = sim.status();
  const owned = !!input.projectPath;
  if (
    !sim.control ||
    (owned ? current.running : !current.running) ||
    (input.sessionId && input.sessionId !== current.sessionId)
  )
    throw new Failure('SESSION_CONFLICT');
  const project = await fs.realpath(input.projectPath ?? current.projectPath!);
  if (
    owned &&
    (!(await fs.stat(path.join(project, 'app.json'))).isFile() ||
      ctx.sessions.list().some((s) => s.status === 'running' && path.resolve(s.projectPath) === project))
  )
    throw new Failure('PROJECT_UNAVAILABLE');
  const base = path.resolve(input.outputDir ?? os.tmpdir());
  // Resolve existing ancestors before creating the directory, including symlinked parents.
  let ancestor = base;
  while (!(await fs.stat(ancestor).catch(() => undefined)) && ancestor !== path.dirname(ancestor))
    ancestor = path.dirname(ancestor);
  const realBase = path.resolve(await fs.realpath(ancestor), path.relative(ancestor, base));
  if (realBase === project || realBase.startsWith(project + path.sep))
    throw new Failure('OUTPUT_INSIDE_PROJECT');
  await fs.mkdir(realBase, { recursive: true });
  const dir = await fs.mkdtemp(path.join(realBase, 'ding-scenario-'));
  const report: Report = {
    startedAt: new Date(start).toISOString(),
    durationMs: 0,
    passed: false,
    session: owned ? 'new' : 'existing',
    cleanup: [],
    counts: { passed: 0, failed: 0, skipped: 0 },
    steps: steps.map((s, i) => ({
      index: i + 1,
      operation:
        s.type === 'assert' ? 'assert ' + s.expect.kind : s.type === 'interact' ? s.args.action : s.type,
      status: 'skipped',
      durationMs: 0,
    })),
  };
  const control = async <T = unknown>(command: string, payload: Record<string, unknown> = {}) =>
    unwrap(await sim.control!(command, payload)) as T;
  const mockCalls = () => control<Calls>('mock', { action: 'calls', limit: 200 });
  const plans = (type: Step['type']) => steps.some((s) => s.type === type);
  const useMock = plans('mock') || steps.some((s) => s.type === 'assert' && s.expect.kind === 'mock');
  let device: MeasuredDevice | undefined,
    network: Profile | undefined,
    checkpoint = false,
    started = false,
    baseline = 0;
  let sessionId = current.sessionId;
  const logId = ctx.logStore.query({ limit: 1 }).entries[0]?.id ?? 0;
  const existing = new Set(ctx.network.list({ sessionId, limit: 500 }).requests.map((n) => n.requestId));
  const requests = () =>
    ctx.network
      .list({ sessionId, limit: 500 })
      .requests.filter((n) => !existing.has(n.requestId) && n.started >= start);
  const logs = () => {
    const ids = new Set(requests().map((r) => r.requestId));
    return ctx.logStore
      .query({ sessionId, limit: 500 })
      .entries.filter((l) => l.id > logId && (!l.requestId || ids.has(l.requestId)));
  };
  let bytes = 0;
  async function capture(row: Row) {
    if (bytes >= 24 * 1024 * 1024) throw new Failure('IMAGE_BUDGET');
    const name = 'step-' + row.index + '.png';
    const shot = unwrap(await sim.screenshot({ savePath: path.join(dir, name) }));
    row.image = name;
    bytes += shot.bytes;
  }
  async function check(e: Extract<Step, { type: 'assert' }>['expect'], row: Row) {
    let n = 0;
    const count = 'count' in e ? e.count : undefined;
    const hidden = 'hidden' in e && e.hidden;
    const value = e.kind === 'element' && e.value !== undefined;
    row.expected =
      e.kind === 'route'
        ? hidden
          ? 'route differs'
          : 'route matches'
        : value
          ? 'one matching value'
          : hidden
            ? 'absent'
            : count !== undefined
              ? 'count = ' + count
              : 'count >= 1';
    // Only schema-enumerated metadata can be copied into evidence.
    const filter =
      e.kind === 'network'
        ? [e.method, e.status, e.failure, e.slow === undefined ? '' : e.slow ? 'slow' : 'not slow']
        : e.kind === 'mock'
          ? [methods.includes(e.api) || forwards.includes(e.api) ? e.api : '[unknown]', e.outcome]
          : e.kind === 'logs'
            ? [e.level, e.keyword]
            : [];
    if (filter.some(Boolean)) row.expected = filter.filter(Boolean).join(' ') + ' · ' + row.expected;
    if (e.kind === 'network') {
      await control('network', { action: 'status' });
      n = requests().filter(
        (r) =>
          (!e.path || r.path.includes(e.path)) &&
          (!e.status || r.status === e.status) &&
          (!e.failure || r.failure === e.failure) &&
          (!e.method || r.method === e.method) &&
          (e.slow === undefined || r.slow === e.slow),
      ).length;
    } else if (e.kind === 'logs') {
      n = logs().filter(
        (l) => l.level === e.level && (!e.keyword || diagnosticLabel(l.message) === e.keyword),
      ).length;
    } else if (e.kind === 'mock') {
      const m = await mockCalls();
      if (!m.active) throw new Failure('MOCK_INACTIVE');
      n = (m.calls ?? []).filter(
        (c) =>
          c.id > baseline &&
          c.at >= start &&
          (Object.hasOwn(aliases, c.api) ? aliases[c.api] : c.api) === e.api &&
          (!e.outcome || e.outcome === c.outcome),
      ).length;
    } else {
      const x = await control<{ routeMatches: boolean; count: number; valueMatches: boolean }>('observe', e);
      if (e.kind === 'route') {
        row.actual = x.routeMatches ? 'matched' : 'different route';
        return hidden ? !x.routeMatches : x.routeMatches;
      }
      n = x.count;
      if (value) {
        row.actual = 'count = ' + n + (n === 1 ? (x.valueMatches ? ', matched' : ', different value') : '');
        return n === 1 && x.valueMatches;
      }
    }
    row.actual = 'count = ' + n;
    return hidden ? n === 0 : count === undefined ? n > 0 : n === count;
  }
  async function execute(s: Step, row: Row, end: number) {
    const remaining = () => Math.max(1, end - Date.now());
    const bound = (wait?: WaitCondition) => ({
      ...wait,
      timeoutMs: Math.min(wait?.timeoutMs ?? 60000, remaining()),
    });
    switch (s.type) {
      case 'assert': {
        let matchedSince = 0;
        const stable =
          ('count' in s.expect && s.expect.count !== undefined) || ('hidden' in s.expect && s.expect.hidden);
        do {
          let matches = false;
          try {
            matches = await check(s.expect, row);
          } catch (err) {
            if (!(err instanceof Failure) || err.message !== 'SDK_ERROR') throw err;
            row.actual = 'observation unavailable';
          }
          if (matches) {
            matchedSince ||= Date.now();
            if (
              !stable ||
              Date.now() - matchedSince >= Math.min(250, (s.timeoutMs ?? input.stepTimeoutMs ?? 10000) / 2)
            )
              return;
          } else matchedSince = 0;
          await delay(Math.min(80, remaining()));
        } while (Date.now() < end);
        throw new Failure('ASSERTION_TIMEOUT');
      }
      case 'snapshot': {
        const snap = unwrap(await sim.snapshot({ includeAxTree: false }));
        row.actual = snap.elements.length + ' snapshot elements';
        break;
      }
      case 'screenshot':
        await capture(row);
        break;
      case 'interact': {
        const a = s.args;
        const duration =
          a.durationMs ??
          (a.action === 'long_press'
            ? 750
            : ['swipe', 'drag', 'pull_refresh', 'load_more'].includes(a.action)
              ? 350
              : 0);
        if (duration + (a.wait ? 0 : (a.waitAfterMs ?? 0)) > remaining()) throw new Failure('STEP_TIMEOUT');
        unwrap(
          await sim.interact({
            ...a,
            returnSnapshot: false,
            wait: a.wait
              ? {
                  ...a.wait,
                  timeoutMs: Math.max(1, Math.min(a.wait.timeoutMs ?? 60000, remaining() - duration)),
                }
              : undefined,
            waitAfterMs: Math.max(0, Math.min(a.waitAfterMs ?? 400, remaining() - duration)),
          }),
        );
        row.actual = 'dispatched';
        break;
      }
      case 'mock': {
        if (!owned && !checkpoint) {
          await control('mock', { action: 'checkpoint' });
          checkpoint = true;
        }
        const { api, result, error, strict, storage } = s;
        await control('mock', {
          action: 'configure',
          strict,
          storage,
          api,
          rule: api ? { outcome: s.outcome ?? (error ? 'failure' : 'success'), result, error } : undefined,
        });
        break;
      }
      case 'network':
        if (!owned && !network) network = await control<Profile>('network', { action: 'status' });
        await control('network', {
          action: s.profile === 'normal' ? 'reset' : s.profile,
          latencyMs: s.latencyMs,
        });
        break;
      case 'device':
        if (!owned && !device) device = (await control<{ device: MeasuredDevice }>('get_device')).device;
        await control('set_device', { device: s.device, wait: bound(s.wait) });
        break;
      case 'navigate':
        await control('navigate', { page: s.page, pageQuery: s.pageQuery, wait: bound(s.wait) });
        break;
      case 'back':
      case 'reload':
      case 'wait':
        await control(s.type === 'wait' ? 'wait_for' : s.type, { wait: bound(s.wait) });
        break;
    }
  }
  try {
    if (Date.now() >= deadline) throw new Failure('SCENARIO_TIMEOUT');
    if (owned) {
      started = true;
      const status = unwrap(
        await sim.start({
          projectPath: project,
          timeoutMs: Math.max(1, Math.min(60000, deadline - Date.now())),
        }),
      );
      sessionId = status.sessionId;
    }
    if (!sessionId) throw new Failure('SESSION_UNAVAILABLE');
    if (!owned) {
      if (useMock) {
        baseline = (await mockCalls()).calls?.at(-1)?.id ?? 0;
      }
    }
    for (const [i, s] of steps.entries()) {
      const row = report.steps[i],
        t = Date.now();
      if (t >= deadline) {
        report.failure = 'SCENARIO_TIMEOUT';
        break;
      }
      const end = Math.min(deadline, t + (s.timeoutMs ?? input.stepTimeoutMs ?? 10000));
      const known = new Set(requests().map((r) => r.requestId));
      const previous = ctx.logStore.query({ limit: 1 }).entries[0]?.id ?? 0;
      try {
        if (sim.status().sessionId !== sessionId) throw new Failure('SESSION_LOST');
        await execute(s, row, end);
        if (Date.now() > end) throw new Failure('STEP_TIMEOUT');
        row.status = 'passed';
      } catch (err) {
        row.status = 'failed';
        row.reason =
          Date.now() >= deadline
            ? 'SCENARIO_TIMEOUT'
            : err instanceof Failure
              ? err.message
              : 'OPERATION_FAILED';
      }
      if (
        !row.image &&
        (input.screenshots === 'all' || (input.screenshots === 'failure' && row.status === 'failed')) &&
        sim.status().sessionId === sessionId
      )
        await capture(row).catch(() => {
          row.captureFailed = true;
        });
      const recent = logs().filter((l) => l.id > previous);
      row.diagnostics = {
        labels: [
          ...new Set(
            recent
              .filter((l) => l.category !== 'network' && (l.level === 'error' || l.level === 'warn'))
              .map((l) => diagnosticLabel(l.message)),
          ),
        ].slice(0, 8),
        errors: recent.filter((l) => l.level === 'error').length,
        warnings: recent.filter((l) => l.level === 'warn').length,
        network: requests()
          .filter((r) => !known.has(r.requestId) && (r.slow || r.failure))
          .slice(0, 10)
          .map((r) =>
            [r.method, r.status, r.failure, r.slow ? 'slow' : '', r.durationMs + 'ms']
              .filter(Boolean)
              .join(' '),
          ),
      };
      row.durationMs = Date.now() - t;
      if (Date.now() >= deadline) {
        report.failure = 'SCENARIO_TIMEOUT';
        break;
      }
      if (row.status === 'failed' && !s.continueOnFailure) break;
    }
  } catch (err) {
    report.failure =
      Date.now() >= deadline ? 'SCENARIO_TIMEOUT' : err instanceof Failure ? err.message : 'SETUP_FAILED';
  } finally {
    const cleanup = async (label: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
        report.cleanup.push(label + ' OK');
      } catch {
        report.cleanup.push(label + ' FAILED');
        report.failure ??= 'CLEANUP_FAILED';
      }
    };
    if (started) await cleanup('stop', async () => unwrap(await sim.stop()));
    else if (!owned && sim.status().sessionId === sessionId) {
      if (checkpoint)
        await cleanup('mock', async () => {
          const result = await control<{ runtimeStorage: string }>('mock', { action: 'restore' });
          report.cleanup.push('mock storage ' + result.runtimeStorage);
        });
      if (network)
        await cleanup('network', () =>
          control('network', {
            action: network!.profile === 'normal' ? 'reset' : network!.profile,
            latencyMs: network!.latencyMs,
          }),
        );
      if (device) {
        const { viewport, ...original } = device;
        await cleanup('device', () => control('set_device', { device: original, wait: { timeoutMs: 5000 } }));
      }
    } else if (!owned) report.failure ??= 'SESSION_LOST';
  }
  for (const row of report.steps) report.counts[row.status]++;
  report.durationMs = Date.now() - start;
  report.passed = !report.failure && report.counts.passed === steps.length;
  return { ...report, ...(await writeReport(dir, report)) };
}
export function registerScenarioTool(server: McpServer, ctx: ToolContext) {
  server.registerTool(
    'ding_scenario',
    {
      description:
        '校验或运行本地多步模拟场景。传 projectPath 独占启动并停止，省略则借用当前会话。断言及证据见 HTML/JSON，检查 data.passed。截图默认关闭，screenshot 步骤显式授权截图。',
      inputSchema: scenarioShape,
    },
    async (input) => {
      const start = Date.now();
      const invalid = (reason: string) =>
        errorResult('ding_scenario', 'INVALID_INPUT', reason, Date.now() - start);
      if (input.projectPath && input.sessionId) return invalid('Choose projectPath or sessionId');
      if (JSON.stringify(input.steps).length > 512000) return invalid('Scenario too large');
      const parsed = parseSteps.safeParse(input.steps);
      if (!parsed.success && parsed.error.issues.some((issue) => issue.path.includes('keyword')))
        return invalid(
          'Unsupported log keyword: only exact retained diagnostic labels such as TypeError are observable',
        );
      if (!parsed.success)
        return invalid(
          'Invalid step(s): ' +
            [...new Set(parsed.error.issues.map((i) => Number(i.path[0]) + 1))].join(', '),
        );
      if (input.screenshots === 'off' && parsed.data.some((s) => s.type === 'screenshot'))
        return invalid('Explicit screenshot conflicts with screenshots off');
      if (input.action === 'validate')
        return okResult('ding_scenario', { valid: true, steps: parsed.data.length }, Date.now() - start);
      return ctx.serialize(async () => {
        try {
          return okResult('ding_scenario', await run(ctx, input, parsed.data), Date.now() - start);
        } catch (e) {
          return invalid(e instanceof Failure ? e.message : 'Scenario setup or report unavailable');
        }
      });
    },
  );
}
