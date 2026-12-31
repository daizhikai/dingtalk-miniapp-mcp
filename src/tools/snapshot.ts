import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerSnapshotTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_snapshot',
    {
      description:
        '获取当前 Web 模拟器小程序页面的语义快照：返回活跃页面路由、可见文本、带版本化 ref的可交互元素列表及 Accessibility Tree',
      inputSchema: {
        maxElements: z.number().int().min(1).max(300).optional().describe('最多返回元素数量，默认 80'),
        includeAxTree: z.boolean().optional().describe('是否附带精简 Accessibility Tree，默认 true'),
      },
    },
    async ({ maxElements, includeAxTree }) =>
      ctx.serialize(async () => {
        const started = Date.now();
        const res = await ctx.simulator.snapshot({ maxElements, includeAxTree });
        if (!res.ok || !res.data) {
          return errorResult(
            'ding_snapshot',
            res.errorCode ?? 'SDK_ERROR',
            res.errorMessage ?? '获取页面语义快照失败',
            Date.now() - started,
            { remediation: res.remediation },
          );
        }
        return okResult('ding_snapshot', res.data, Date.now() - started);
      }),
  );
}
