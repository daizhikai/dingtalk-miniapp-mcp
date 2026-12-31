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
  requestId?: string;
  timestamp?: string;
}

export interface LogQueryOptions {
  sessionId?: string;
  until?: string;
  requestId?: string;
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
    match: (e) =>
      e.category !== 'network' &&
      /\b(401|403|unauthorized|invalid token|getAuthCode|auth fail|鉴权失败)\b/i.test(e.message),
    suggestion: '检查钉钉免登授权流程、miniAppId/token 配置或服务端权限范围',
  },
  {
    category: 'network_error',
    match: (e) =>
      e.category === 'network' ||
      /\b(httpRequest|my\.request|ECONNREFUSED|ETIMEDOUT|timeout|502|503|504|network error|域名不在白名单)\b/i.test(
        e.message,
      ),
    suggestion: '按 requestId 检查状态码、耗时与失败分类，时间相近的日志仅供参考',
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
    match: (e) =>
      (e.source === 'build' && e.level === 'error' && /compile|syntax/i.test(e.message)) ||
      /error\[Parse\]|Failed to compile|Module build failed|\b(SyntaxError|AXML|ACSS|compile failed|编译失败)\b/i.test(
        e.message,
      ),
    suggestion: '根据报错行号检查 AXML/ACSS/JS 语法及 JSON 合法性后重新编译',
  },
  {
    category: 'js_runtime_exception',
    match: (e) =>
      /\b(TypeError|ReferenceError|RangeError|Unhandled|is not a function|Cannot read propert)\b/i.test(
        e.message,
      ),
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
      requestId: input.requestId,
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
      if (options.sessionId && e.sessionId !== options.sessionId) return false;
      if (options.requestId && e.requestId !== options.requestId) return false;
      if (options.until && Date.parse(e.timestamp) > Date.parse(options.until)) return false;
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

  analyze(options: LogQueryOptions = {}): {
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
      if (options.sessionId && e.sessionId !== options.sessionId) return false;
      if (options.requestId && e.requestId !== options.requestId) return false;
      if (options.until && Date.parse(e.timestamp) > Date.parse(options.until)) return false;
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

  clearNetwork(sessionId?: string) {
    this.entries = this.entries.filter((e) => !e.requestId || (!!sessionId && sessionId !== e.sessionId));
  }
  clear(source: 'all' | LogSource = 'all', sessionId?: string): number {
    const before = this.entries.length;
    if (source === 'all' && !sessionId) {
      this.entries = [];
      return before;
    }
    this.entries = this.entries.filter(
      (e) => (source !== 'all' && e.source !== source) || (!!sessionId && sessionId !== e.sessionId),
    );
    return before - this.entries.length;
  }
}
