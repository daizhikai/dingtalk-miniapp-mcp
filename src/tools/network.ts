import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { failures } from '../core/network-store.js';
import { okResult, errorResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerNetworkTool(server: McpServer, ctx: ToolContext) {
  server.registerTool(
    'ding_network',
    {
      description:
        '查询模拟器或独立日志桥的脱敏请求元数据，按会话清理。weak 增加延迟，offline 模拟断网，reset 恢复。仅作用于当前模拟器。',
      inputSchema: {
        action: z.enum(['list', 'detail', 'clear', 'status', 'weak', 'offline', 'reset']),
        sessionId: z.string().min(1).max(100).optional(),
        requestId: z.string().uuid().optional(),
        path: z.string().max(300).optional(),
        method: z.string().max(12).optional(),
        status: z.number().int().min(100).max(599).optional(),
        failure: z.enum(failures).optional(),
        slow: z.boolean().optional(),
        source: z.enum(['logic', 'cdp', 'bridge']).optional(),
        since: z.string().datetime({ offset: true }).optional(),
        limit: z.number().int().min(1).max(500).optional(),
        latencyMs: z.number().int().min(100).max(10000).optional(),
      },
    },
    async ({ action, requestId, sessionId, latencyMs, ...filters }) =>
      ctx.serialize(async () => {
        const start = Date.now();
        const ok = (data: unknown) => okResult('ding_network', data, Date.now() - start);
        const invalid = (message: string) =>
          errorResult('ding_network', 'INVALID_INPUT', message, Date.now() - start);
        const sim = ctx.simulator.status();
        const query = ['list', 'detail', 'clear'].includes(action);
        if (!query && sessionId && sessionId !== sim.sessionId) return invalid('Session is not active');
        if (action === 'clear' && (requestId || Object.values(filters).some((v) => v !== undefined)))
          return invalid('Clear supports sessionId only');
        if (action === 'clear') return ok({ clearedCount: ctx.network.clear(sessionId) });
        if (sim.running && ctx.simulator.control) {
          const res = await ctx.simulator.control('network', {
            action: query ? 'status' : action,
            latencyMs,
          });
          if (!query)
            return res.ok
              ? ok(res.data)
              : errorResult(
                  'ding_network',
                  res.errorCode ?? 'SDK_ERROR',
                  'Network control unavailable',
                  Date.now() - start,
                );
        } else if (action === 'status') return ok({ running: false, profile: 'normal' });
        else if (!query)
          return errorResult('ding_network', 'SIMULATOR_NOT_RUNNING', 'Start simulator first', 0);
        if (action === 'detail') {
          const row = requestId && ctx.network.find(requestId, sessionId);
          return row ? ok(row) : invalid('Missing or expired request');
        }
        return ok(ctx.network.list({ ...filters, sessionId }));
      }),
  );
}
