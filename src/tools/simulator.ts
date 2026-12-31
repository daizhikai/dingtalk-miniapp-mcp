import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { deviceSchema } from '../core/device.js';
import { waitSchema } from './wait.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okImageResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerSimulatorTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_simulator',
    {
      description:
        '管理无头 Web 模拟器会话（minidev devWebSimulator + 本地无头 Chrome CDP）：支持 start / stop / status / reload / screenshot / update_baseline / wait_update / wait_for / wait_hidden / navigate / back / get_route / get_pages / set_device / get_device / reset_device / batch_screenshot（默认裁切纯手机视口并返回图像块与文件路径），运行期间自动采集页面控制台与异常日志',
      inputSchema: {
        action: z
          .enum([
            'start',
            'stop',
            'status',
            'reload',
            'screenshot',
            'update_baseline',
            'wait_update',
            'wait_for',
            'wait_hidden',
            'navigate',
            'back',
            'get_route',
            'get_pages',
            'set_device',
            'get_device',
            'reset_device',
            'batch_screenshot',
          ])
          .describe('模拟器控制动作'),
        device: deviceSchema.optional().describe('start / set_device 的设备，安全区域为最终方向的四边内缩量'),
        devices: z
          .array(deviceSchema)
          .min(1)
          .max(10)
          .optional()
          .describe('batch_screenshot 逐项返回 PNG 文件路径及尺寸，完成后尝试恢复原设备'),
        outputDir: z.string().min(1).optional(),
        baseline: z.string().uuid().optional().describe('wait_update uses the ID from update_baseline'),
        verify: z
          .object({
            text: z.string().trim().min(1).max(1024).optional(),
            selector: z.string().trim().min(1).max(512).optional(),
            hidden: z.boolean().optional(),
            value: z.string().max(1024).optional(),
            style: z
              .object({
                property: z.string().regex(/^[a-z-]{1,64}$/),
                equals: z.string().trim().min(1).max(256),
              })
              .strict()
              .optional(),
          })
          .strict()
          .refine(
            (v) =>
              Boolean(v.text || v.selector) &&
              (!(v.style || v.value !== undefined) || Boolean(v.selector && !v.hidden)),
          )
          .optional()
          .describe('Only for update_baseline. Verify a transition after the next build.'),
        wait: waitSchema.optional(),
        route: z.string().min(1).optional(),
        selector: z.string().min(1).optional(),
        text: z.string().min(1).optional(),
        projectPath: z.string().optional().describe('action="start" 时必填：原生钉钉小程序项目根目录路径'),
        page: z.string().optional().describe('启动或 navigate 的页面路径，如 pages/index/index'),
        pageQuery: z.string().optional().describe('可选：启动或 navigate 的页面参数，如 id=1&from=test'),
        chromePath: z.string().optional().describe('可选：显式指定 Chrome / Chromium 可执行文件路径'),
        clipMode: z
          .enum(['phone', 'page', 'full'])
          .optional()
          .describe(
            '仅 screenshot 有效：phone(默认，含顶栏导航+页面+底栏TabBar完整手机视图)、page(仅内层页面区)、full(含右侧DevTools整窗)',
          ),
        fullFrame: z.boolean().optional().describe('兼容参数：true 等效于 clipMode="full"'),
        savePath: z.string().optional().describe('仅 screenshot 有效：自定义 PNG 保存路径'),
        timeoutMs: z.number().int().positive().optional().describe('启动或页面操作的超时毫秒数'),
      },
    },
    async (
      {
        action,
        baseline,
        verify,
        device,
        devices,
        outputDir,
        wait,
        route,
        selector,
        text,
        projectPath,
        page,
        pageQuery,
        chromePath,
        clipMode,
        fullFrame,
        savePath,
        timeoutMs,
      },
      extra,
    ) => {
      if (action === 'update_baseline' || action === 'wait_update') {
        if (
          !ctx.simulator.control ||
          (action === 'wait_update' ? !baseline || verify : baseline) ||
          wait ||
          text ||
          route ||
          selector
        )
          return errorResult(
            'ding_simulator',
            'INVALID_INPUT',
            'Set verify on update_baseline, then pass baseline to wait_update',
            0,
          );
        const started = Date.now();
        const res = await ctx.simulator.control(
          action,
          {
            baseline,
            verify,
            wait: { timeoutMs: Math.min(timeoutMs ?? 10000, 60000) },
          },
          extra.signal,
        );
        return res.ok
          ? okResult('ding_simulator', res.data, Date.now() - started)
          : errorResult(
              'ding_simulator',
              res.errorCode ?? 'SDK_ERROR',
              'Update check did not complete',
              Date.now() - started,
              { details: res.data },
            );
      }
      return ctx.serialize(async () => {
        const started = Date.now();
        if ((action === 'set_device' && !device) || (action === 'batch_screenshot' && !devices))
          return errorResult('ding_simulator', 'INVALID_INPUT', 'Missing device or devices', 0);
        if (!ctx.simulator.control && !['start', 'stop', 'status', 'reload', 'screenshot'].includes(action))
          return errorResult('ding_simulator', 'INVALID_INPUT', 'Adapter does not support page controls', 0);
        if (
          ctx.simulator.control &&
          !['start', 'stop', 'screenshot'].includes(action) &&
          (action !== 'status' || ctx.simulator.status().running)
        ) {
          if (action === 'navigate' && !page)
            return errorResult('ding_simulator', 'INVALID_INPUT', 'navigate requires page', 0);
          const condition = {
            route,
            selector,
            text,
            timeoutMs: Math.min(timeoutMs ?? 10000, 60000),
            ...wait,
          };
          if (action === 'wait_hidden') condition.hidden = true;
          if (condition.hidden && !condition.route && !condition.selector && !condition.text)
            return errorResult('ding_simulator', 'INVALID_INPUT', 'Missing hidden target', 0);
          const res = await ctx.simulator.control(action, {
            page,
            pageQuery,
            wait: condition,
            device,
            devices,
            outputDir,
          });
          return res.ok
            ? okResult('ding_simulator', res.data, Date.now() - started)
            : errorResult(
                'ding_simulator',
                res.errorCode ?? 'SDK_ERROR',
                res.errorMessage ?? action,
                Date.now() - started,
                { details: res.data },
              );
        }
        if (action === 'status') {
          return okResult('ding_simulator', ctx.simulator.status(), Date.now() - started);
        }

        if (action === 'stop') {
          const res = await ctx.simulator.stop();
          return okResult('ding_simulator', res.data ?? { stopped: true }, Date.now() - started);
        }

        if (action === 'reload') {
          const res = await ctx.simulator.reload();
          if (!res.ok) {
            return errorResult(
              'ding_simulator',
              res.errorCode ?? 'SDK_ERROR',
              res.errorMessage ?? '刷新模拟器失败',
              Date.now() - started,
              { details: res.data, remediation: res.remediation },
            );
          }
          return okResult('ding_simulator', res.data ?? { reloaded: true }, Date.now() - started);
        }

        if (action === 'screenshot') {
          const res = await ctx.simulator.screenshot({ clipMode, fullFrame, savePath });
          if (!res.ok || !res.data) {
            return errorResult(
              'ding_simulator',
              res.errorCode ?? 'SDK_ERROR',
              res.errorMessage ?? '模拟器截屏失败',
              Date.now() - started,
              { details: res.data, remediation: res.remediation },
            );
          }
          const { base64, ...metaData } = res.data;
          return okImageResult('ding_simulator', metaData, base64, 'image/png', Date.now() - started);
        }

        if (!projectPath) {
          return errorResult(
            'ding_simulator',
            'INVALID_INPUT',
            'action="start" 时必须提供 projectPath',
            Date.now() - started,
          );
        }

        const cfg = await resolveProjectConfig(projectPath);
        if (!cfg.exists || !cfg.hasAppJson) {
          return errorResult(
            'ding_simulator',
            'INVALID_PROJECT',
            `无效的钉钉小程序项目目录（缺少目录或 app.json）: ${cfg.projectPath}`,
            Date.now() - started,
          );
        }

        const current = ctx.simulator.status();
        if (
          current.running &&
          current.projectPath === cfg.projectPath &&
          !page &&
          !pageQuery &&
          !chromePath &&
          ctx.simulator.control
        ) {
          const reused = await ctx.simulator.control(device ? 'set_device' : wait ? 'wait_for' : 'status', {
            wait,
            device,
          });
          if (!reused.ok)
            return errorResult(
              'ding_simulator',
              reused.errorCode ?? 'SDK_ERROR',
              reused.errorMessage ?? 'Reuse failed',
              Date.now() - started,
              { details: reused.data },
            );
          return okResult(
            'ding_simulator',
            { ...current, ...(reused.data as object), reused: true },
            Date.now() - started,
          );
        }
        if (ctx.sessions.list().some((s) => s.projectPath === cfg.projectPath && s.status === 'running'))
          return errorResult(
            'ding_simulator',
            'INVALID_INPUT',
            'Independent dev server owns this project. Stop it explicitly before starting the simulator.',
            Date.now() - started,
          );
        if (current.running) await ctx.simulator.stop();
        const res = await ctx.simulator.start({
          projectPath: cfg.projectPath,
          device,
          page,
          pageQuery,
          chromePath,
          wait,
          timeoutMs,
        });

        if (!res.ok || !res.data) {
          return errorResult(
            'ding_simulator',
            res.errorCode ?? 'SDK_ERROR',
            res.errorMessage ?? '启动 Web 模拟器失败',
            Date.now() - started,
            { details: res.data, remediation: res.remediation },
          );
        }

        return okResult('ding_simulator', res.data, Date.now() - started);
      });
    },
  );
}
