import type { Observation, Profile } from '../core/network-store.js';
import { safePath, methodName } from '../core/network-store.js';
import { withLogic } from './mini-runtime.js';

type Options = {
  url: string;
  method?: string;
  success?: (res: Reply) => void;
  fail?: (res: Reply) => void;
  complete?: (res: Reply) => void;
};
type Reply = { status?: number; statusCode?: number; errorMessage?: string; error?: number };
type API = Record<string, (options: Options) => unknown>;
type State = { profile: Profile; latency: number; queue: Observation[]; wrapped: API };
declare const my: API;
// Serialized into the isolated miniapp VM. Only bounded metadata crosses CDP.
function observe(profile: Profile, latency: number, pathOf: typeof safePath, methodOf: typeof methodName) {
  const root = globalThis as typeof globalThis & { __dingNetwork?: State };
  const state: State = (root.__dingNetwork ??= { profile, latency, queue: [], wrapped: {} });
  state.profile = profile;
  state.latency = latency;
  for (const key of ['request', 'httpRequest']) {
    const raw = my[key];
    if (typeof raw !== 'function' || raw === state.wrapped[key]) continue;
    const wrapper = function (this: unknown, opts: Options) {
      if (!opts || typeof opts.url !== 'string' || /\/ingest(?:[?#]|$)/.test(opts.url))
        return raw.call(this, opts);
      const path = pathOf(opts.url),
        method = methodOf(opts.method),
        started = Date.now();
      const mode = state.profile,
        delay = state.latency;
      let settled = false;
      function finish(res: Reply, failed: boolean) {
        if (settled) return;
        settled = true;
        const status = Number(res?.status ?? res?.statusCode) || undefined;
        const failure =
          mode === 'offline'
            ? 'offline'
            : !failed || (status && status >= 400)
              ? undefined
              : /\b(timeout|timed out|ETIMEDOUT)\b/i.test(String(res?.errorMessage))
                ? 'timeout'
                : 'transport';
        if (state.queue.length >= 250) state.queue.shift();
        state.queue.push({
          source: 'logic',
          method,
          path,
          started,
          status,
          failure,
          durationMs: Date.now() - started,
        });
      }
      const invoke = (type: 'success' | 'fail' | 'complete', res: Reply) => {
        if (type !== 'complete') finish(res, type === 'fail');
        opts[type]?.(res);
      };
      const promiseMode = !opts.success && !opts.fail && !opts.complete;
      if (mode === 'offline') {
        const error = { error: 19, errorMessage: 'offline' };
        if (promiseMode) {
          finish(error, true);
          return Promise.reject(error);
        }
        setTimeout(() => {
          try {
            invoke('fail', error);
          } finally {
            invoke('complete', error);
          }
        }, 0);
        return { abort() {} };
      }
      if (promiseMode) {
        let result: Promise<Reply>;
        try {
          result = raw.call(this, opts) as Promise<Reply>;
        } catch (err) {
          finish({}, true);
          throw err;
        }
        if (!result || typeof result.then !== 'function') return result;
        const settle = async (value: Reply, failed: boolean) => {
          if (mode === 'weak') await new Promise((resolve) => setTimeout(resolve, delay));
          finish(value, failed);
          if (failed) throw value;
          return value;
        };
        return result.then(
          (value) => settle(value, false),
          (err) => settle(err, true),
        );
      }
      const next = { ...opts };
      for (const type of ['success', 'fail', 'complete'] as const)
        next[type] = (res: Reply) => {
          if (mode === 'weak') setTimeout(() => invoke(type, res), delay);
          else invoke(type, res);
        };
      try {
        return raw.call(this, next);
      } catch (err) {
        finish({}, true);
        throw err;
      }
    };
    try {
      my[key] = wrapper;
      if (my[key] === wrapper) state.wrapped[key] = wrapper;
    } catch {}
  }
  return { supported: Object.keys(state.wrapped), rows: state.queue.splice(0) };
}

export class LogicNetwork {
  private timer?: NodeJS.Timeout;
  private busy?: Promise<void>;
  private closed = false;
  profile: Profile = 'normal';
  latencyMs = 0;
  supported: string[] = [];
  constructor(
    private report: (row: Observation) => void,
    private refreshMock: () => Promise<void>,
  ) {}
  start() {
    this.timer = setInterval(() => {
      if (!this.busy) void this.sync();
    }, 400);
  }
  async sync() {
    if (this.busy) await this.busy;
    if (this.closed) return;
    const expression =
      '(' +
      observe.toString() +
      ')(' +
      JSON.stringify(this.profile) +
      ',' +
      this.latencyMs +
      ',' +
      safePath.toString() +
      ',' +
      methodName.toString() +
      ')';
    this.busy = withLogic(async (evaluate) => {
      const result = (await evaluate(expression)) as { supported: string[]; rows: Observation[] };
      if (this.closed) return;
      this.supported = result.supported.filter((s) => s === 'request' || s === 'httpRequest');
      for (const row of result.rows.slice(0, 250)) {
        if (
          typeof row.path !== 'string' ||
          typeof row.method !== 'string' ||
          typeof row.started !== 'number' ||
          typeof row.durationMs !== 'number'
        )
          continue;
        this.report({
          source: 'logic',
          path: safePath(row.path),
          method: methodName(row.method),
          started: row.started,
          durationMs: row.durationMs,
          status: typeof row.status === 'number' ? row.status : undefined,
          failure: row.failure,
        });
      }
    })
      .then(() => this.refreshMock())
      .catch(() => {
        this.supported = [];
      })
      .finally(() => {
        this.busy = undefined;
      });
    await this.busy;
  }
  dispose() {
    this.closed = true;
    clearInterval(this.timer);
  }
}
