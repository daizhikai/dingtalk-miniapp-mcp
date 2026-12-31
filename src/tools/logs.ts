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
