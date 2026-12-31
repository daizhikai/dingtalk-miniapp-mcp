import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerLogsTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_logs',
    {
      description: '按会话、时间或请求筛选及分析构建与运行日志，correlate 区分同一请求和同时段事件',
      inputSchema: {
        action: z.enum(['get', 'analyze', 'clear', 'correlate']).describe('日志操作类型'),
        source: z.enum(['all', 'build', 'runtime']).optional().describe('日志来源过滤，默认 all'),
        level: z.enum(['all', 'debug', 'info', 'warn', 'error']).optional().describe('级别过滤，默认 all'),
        keyword: z.string().optional().describe('关键词过滤'),
        sessionId: z.string().min(1).max(100).optional(),
        requestId: z.string().uuid().optional(),
        until: z.string().datetime({ offset: true }).optional(),
        windowMs: z.number().int().min(0).max(30000).optional(),
        since: z.string().optional().describe('ISO 时间戳起点过滤'),
        limit: z.number().int().min(1).max(500).optional().describe('返回条数上限，默认 50'),
      },
    },
    async ({
      action,
      source,
      level,
      keyword,
      since,
      limit,
      sessionId,
      requestId,
      until,
      windowMs = 1500,
    }) => {
      const started = Date.now();
      if (action === 'correlate') {
        const row = requestId && ctx.network.find(requestId, sessionId);
        if (!row) return errorResult('ding_logs', 'INVALID_INPUT', 'Missing or expired request', 0);
        const entries = ctx.logStore.query({
          sessionId: row.sessionId,
          source: 'runtime',
          since: new Date(row.started - windowMs).toISOString(),
          until: new Date(row.started + row.durationMs + windowMs).toISOString(),
          limit: 500,
        }).entries;
        const exact = ctx.logStore.query({ sessionId: row.sessionId, requestId: row.requestId }).entries;
        const related = [...exact, ...entries.filter((e) => !e.requestId).reverse()].map((e) => ({
          ...e,
          basis: e.requestId ? 'requestId' : 'same_session_time_window',
        }));
        return okResult(
          'ding_logs',
          {
            request: row,
            windowMs,
            related: related.slice(0, limit ?? 50),
            note: 'Time proximity does not establish causation.',
          },
          Date.now() - started,
        );
      }
      if (action === 'clear') {
        if (requestId)
          return errorResult('ding_logs', 'INVALID_INPUT', 'Clear supports sessionId and source only', 0);
        const clearedCount = ctx.logStore.clear(source ?? 'all', sessionId);
        return okResult('ding_logs', { clearedCount, source: source ?? 'all' }, Date.now() - started);
      }
      if (action === 'analyze') {
        const analysis = ctx.logStore.analyze({
          source: source ?? 'all',
          since,
          until,
          sessionId,
          requestId,
        });
        return okResult('ding_logs', analysis, Date.now() - started);
      }
      const result = ctx.logStore.query({
        source,
        level,
        keyword,
        since,
        limit,
        sessionId,
        requestId,
        until,
      });
      return okResult('ding_logs', result, Date.now() - started);
    },
  );
}
