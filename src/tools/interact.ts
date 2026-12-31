import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { waitSchema } from './wait.js';
import { z } from 'zod';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export const interactionShape = {
  action: z
    .enum([
      'tap',
      'input',
      'clear',
      'scroll',
      'long_press',
      'swipe',
      'drag',
      'pull_refresh',
      'load_more',
      'hide_keyboard',
      'key',
    ])
    .describe('交互动作类型'),
  wait: waitSchema.optional(),
  parent: z.string().min(1).optional(),
  attributes: z.record(z.string()).optional(),
  ref: z.string().optional().describe('来自 ding_snapshot 的元素编号，请原样传入版本化 ref'),
  selector: z.string().optional().describe('CSS 选择器，如 .card、#name-input'),
  text: z.string().optional().describe('元素可见文本或 placeholder 匹配'),
  value: z.string().optional().describe('action="input" 时必填：要输入的文本'),
  x: z.number().finite().optional().describe('与 y 一起传入手机 CSS 坐标，沿用快照坐标，含顶栏偏移'),
  y: z.number().finite().optional(),
  toX: z.number().finite().optional(),
  toY: z.number().finite().optional(),
  durationMs: z.number().int().min(50).max(5000).optional(),
  distance: z.number().positive().max(2000).optional(),
  direction: z.enum(['up', 'down', 'left', 'right']).optional(),
  key: z
    .enum(['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'])
    .optional(),
  deltaY: z.number().optional().describe('action="scroll" 时的垂直滚动像素，默认 300'),
  waitAfterMs: z.number().int().min(0).max(5000).optional().describe('操作后等待渲染毫秒数，默认 400'),
  returnSnapshot: z.boolean().optional().describe('操作后是否附带最新页面快照，默认 true'),
};
export function validTarget({
  action,
  ref,
  selector,
  text,
  attributes,
  x,
  y,
  toX,
  toY,
  key,
  direction,
}: z.infer<typeof interactionObject>) {
  const target = !!(ref || selector || text || Object.keys(attributes ?? {}).length);
  return !(
    (['key', 'hide_keyboard'].includes(action) && (target || x !== undefined)) ||
    (x === undefined) !== (y === undefined) ||
    (target && x !== undefined) ||
    (!target && x === undefined && ['input', 'clear', 'tap', 'long_press', 'drag'].includes(action)) ||
    (action === 'drag' && (toX === undefined || toY === undefined)) ||
    (action === 'key' && !key) ||
    (action === 'swipe' && !direction)
  );
}
export const interactionObject = z.object(interactionShape);
export function registerInteractTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_interact',
    {
      description:
        '在无头 Web 模拟器中对小程序页面执行真实触控点击（tap）、输入（input）、清空（clear）、滚动（scroll）、长按、滑动、拖拽、下拉刷新、上拉加载或键盘操作，支持按 ref / selector / text 或 parent + attributes 定位，可用 wait 等待页面条件，默认操作后直接返回最新语义快照',
      inputSchema: interactionShape,
    },
    async ({
      action,
      x,
      y,
      toX,
      toY,
      durationMs,
      distance,
      direction,
      key,
      wait,
      parent,
      attributes,
      ref,
      selector,
      text,
      value,
      deltaY,
      waitAfterMs,
      returnSnapshot,
    }) =>
      ctx.serialize(async () => {
        const started = Date.now();
        if (!validTarget({ action, ref, selector, text, attributes, x, y, toX, toY, key, direction }))
          return errorResult(
            'ding_interact',
            'INVALID_INPUT',
            'Use one locator or x/y pair. Drag needs toX/toY, swipe needs direction, key needs key.',
            0,
          );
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
          x,
          y,
          toX,
          toY,
          durationMs,
          distance,
          direction,
          key,
          wait,
          parent,
          attributes,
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
            { details: res.data, remediation: res.remediation },
          );
        }

        return okResult('ding_interact', res.data, Date.now() - started);
      }),
  );
}
