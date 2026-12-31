import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okImageResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerSimulatorTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_simulator',
    {
      description:
        '管理无头 Web 模拟器会话（minidev devWebSimulator + 本地无头 Chrome CDP）：支持 start / stop / status / reload / screenshot（默认裁切纯手机视口并返回图像块与文件路径），运行期间自动采集页面控制台与异常日志',
      inputSchema: {
        action: z.enum(['start', 'stop', 'status', 'reload', 'screenshot']).describe('模拟器控制动作'),
        projectPath: z.string().optional().describe('action="start" 时必填：原生钉钉小程序项目根目录路径'),
        page: z.string().optional().describe('可选：启动入口页面路径，如 pages/index/index'),
        pageQuery: z.string().optional().describe('可选：启动页面参数，如 id=1&from=test'),
        chromePath: z.string().optional().describe('可选：显式指定 Chrome / Chromium 可执行文件路径'),
        clipMode: z
          .enum(['phone', 'page', 'full'])
          .optional()
          .describe('仅 screenshot 有效：phone(默认，含顶栏导航+页面+底栏TabBar完整手机视图)、page(仅内层页面区)、full(含右侧DevTools整窗)'),
        fullFrame: z.boolean().optional().describe('兼容参数：true 等效于 clipMode="full"'),
        savePath: z.string().optional().describe('仅 screenshot 有效：自定义 PNG 保存路径'),
        timeoutMs: z.number().int().positive().optional().describe('仅 start 有效：启动超时毫秒数，默认 60000'),
      },
    },
    async ({ action, projectPath, page, pageQuery, chromePath, clipMode, fullFrame, savePath, timeoutMs }) => {
      const started = Date.now();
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
            { remediation: res.remediation },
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
            { remediation: res.remediation },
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

      const res = await ctx.simulator.start({
        projectPath: cfg.projectPath,
        page,
        pageQuery,
        chromePath,
        timeoutMs,
      });

      if (!res.ok || !res.data) {
        return errorResult(
          'ding_simulator',
          res.errorCode ?? 'SDK_ERROR',
          res.errorMessage ?? '启动 Web 模拟器失败',
          Date.now() - started,
          { remediation: res.remediation },
        );
      }

      return okResult('ding_simulator', res.data, Date.now() - started);
    },
  );
}
