import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerInteractTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_interact',
    {
      description:
        '在无头 Web 模拟器中对小程序页面执行真实触控点击（tap）、输入（input）、清空（clear）或滚动（scroll），支持按 ref / selector / text 定位，默认操作后直接返回最新语义快照',
      inputSchema: {
        action: z.enum(['tap', 'input', 'clear', 'scroll']).describe('交互动作类型'),
        ref: z.string().optional().describe('来自 ding_snapshot 的元素编号，如 e1、e2'),
        selector: z.string().optional().describe('CSS 选择器，如 .card、#name-input'),
        text: z.string().optional().describe('元素可见文本或 placeholder 匹配'),
        value: z.string().optional().describe('action="input" 时必填：要输入的文本'),
        deltaY: z.number().optional().describe('action="scroll" 时的垂直滚动像素，默认 300'),
        waitAfterMs: z.number().int().min(0).max(5000).optional().describe('操作后等待渲染毫秒数，默认 400'),
        returnSnapshot: z.boolean().optional().describe('操作后是否附带最新页面快照，默认 true'),
      },
    },
    async ({ action, ref, selector, text, value, deltaY, waitAfterMs, returnSnapshot }) => {
      const started = Date.now();
      if (action !== 'scroll' && !ref && !selector && !text) {
        return errorResult(
          'ding_interact',
          'INVALID_INPUT',
          `action="${action}" 时必须提供 ref、selector 或 text 之一以定位目标元素`,
          Date.now() - started,
        );
      }
      if (action === 'input' && typeof value !== 'string') {
        return errorResult(
          'ding_interact',
          'INVALID_INPUT',
          'action="input" 时必须提供 value 文本',
          Date.now() - started,
        );
      }

      const res = await ctx.simulator.interact({
        action,
        ref,
        selector,
        text,
        value,
        deltaY,
        waitAfterMs,
        returnSnapshot,
      });

      if (!res.ok || !res.data) {
        return errorResult(
          'ding_interact',
          res.errorCode ?? 'SDK_ERROR',
          res.errorMessage ?? '模拟器交互操作失败',
          Date.now() - started,
          { remediation: res.remediation },
        );
      }

      return okResult('ding_interact', res.data, Date.now() - started);
    },
  );
}
