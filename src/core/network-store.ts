import { randomUUID } from 'node:crypto';
import type { LogStore } from './log-store.js';

export const failures = [
  'http',
  'offline',
  'timeout',
  'cors',
  'dns',
  'refused',
  'cancelled',
  'transport',
] as const;
export type Failure = (typeof failures)[number];
export type Profile = 'normal' | 'weak' | 'offline';
export type Observation = {
  source: 'cdp' | 'logic' | 'bridge';
  path: string;
  method: string;
  started: number;
  durationMs: number;
  status?: number;
  failure?: Failure;
};
export type RequestRecord = Observation & {
  requestId: string;
  sessionId: string;
  timestamp: string;
  slow: boolean;
};
export interface Filters {
  sessionId?: string;
  path?: string;
  method?: string;
  status?: number;
  failure?: Failure;
  slow?: boolean;
  source?: Observation['source'];
  since?: string;
  limit?: number;
}

// Also serialized into the miniapp VM where URL is not available.
export function safePath(url: string) {
  const segments = url
    .split(/[?#]/, 1)[0]
    .replace(/^[a-z]+:\/\/[^/]*/i, '')
    .split('/')
    .filter(Boolean);
  return (
    '/' +
    segments
      .slice(0, 20)
      .map((s, i) =>
        /^(?:auth|password|secret|token|key|credentials?|session|bearer|code|access[_-]?token|api[_-]?key)$/i.test(
          segments[i - 1] || '',
        ) ||
        !/^[-a-zA-Z0-9_.]{1,40}$/.test(s) ||
        /\d{6}|[a-z0-9_-]{24}|(?:password|token|secret|api[-_]?key|bearer|session)[_.-]/i.test(s)
          ? '~'
          : s,
      )
      .join('/')
  );
}
export function methodName(value: unknown) {
  const method = String(value || 'GET').toUpperCase();
  return /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(method) ? method : 'OTHER';
}

export class NetworkStore {
  private rows: RequestRecord[] = [];
  private cleared = new Map<string, number>();
  constructor(private logs: LogStore) {}
  private prune() {
    const cutoff = Date.now() - 15 * 60000;
    this.rows = this.rows.filter((r) => r.started >= cutoff);
    for (const [key, time] of this.cleared) if (time < cutoff) this.cleared.delete(key);
  }
  append(sessionId: string, input: Observation) {
    this.prune();
    const now = Date.now();
    if (
      !Number.isFinite(input.started) ||
      input.started < now - 900000 ||
      input.started > now + 1000 ||
      input.started <= Math.max(this.cleared.get('*') ?? 0, this.cleared.get(sessionId) ?? 0)
    )
      return;
    const path = safePath(String(input.path));
    if (path === '/ingest') return;
    const code = Number(input.status);
    const status = Number.isInteger(code) && code >= 100 && code <= 599 ? code : undefined;
    const failure =
      input.failure && failures.includes(input.failure)
        ? input.failure
        : status && status >= 400
          ? 'http'
          : undefined;
    const durationMs = Math.max(0, Math.min(900000, Math.round(Number(input.durationMs) || 0)));
    const row: RequestRecord = {
      requestId: randomUUID(),
      sessionId,
      source: input.source,
      path,
      method: methodName(input.method),
      status,
      failure,
      durationMs,
      slow: durationMs >= 1000,
      started: input.started,
      timestamp: new Date(input.started).toISOString(),
    };
    this.rows.push(row);
    if (this.rows.length > 500) this.rows.shift();
    if (row.failure || row.slow)
      this.logs.append({
        sessionId,
        requestId: row.requestId,
        source: 'runtime',
        category: 'network',
        level: failure ? 'error' : 'warn',
        message: [row.method, path, status, failure, row.slow ? 'slow' : '', durationMs + 'ms']
          .filter(Boolean)
          .join(' '),
      });
  }
  list(f: Filters) {
    this.prune();
    const matches = this.rows.filter(
      (r) =>
        (!f.sessionId || r.sessionId === f.sessionId) &&
        (!f.path || r.path.includes(f.path)) &&
        (!f.method || r.method === f.method.toUpperCase()) &&
        (!f.status || r.status === f.status) &&
        (!f.source || r.source === f.source) &&
        (!f.failure || r.failure === f.failure) &&
        (f.slow === undefined || r.slow === f.slow) &&
        (!f.since || r.started >= Date.parse(f.since)),
    );
    return { matched: matches.length, requests: matches.slice(-(f.limit ?? 50)).reverse() };
  }
  find(id: string, sessionId?: string) {
    this.prune();
    return this.rows.find((r) => r.requestId === id && (!sessionId || r.sessionId === sessionId));
  }
  clear(sessionId?: string) {
    this.prune();
    const n = this.rows.length;
    this.rows = sessionId ? this.rows.filter((r) => r.sessionId !== sessionId) : [];
    this.cleared.set(sessionId ?? '*', Date.now());
    if (this.cleared.size > 512) this.cleared.delete(this.cleared.keys().next().value!);
    this.logs.clearNetwork(sessionId);
    return n - this.rows.length;
  }
}
