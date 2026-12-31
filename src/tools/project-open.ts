import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

const PROJECT_TYPES = [
  'dingtalk-biz',
  'dingtalk-biz-custom',
  'dingtalk-biz-isv',
  'dingtalk-biz-worktab-plugin',
  'dingtalk-personal',
] as const;

export function registerProjectOpenTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_project_open',
    {
      description: '通过 minidev ide（或 ding dev ide 兜底）唤起统一版小程序开发者工具并打开指定钉钉小程序项目',
      inputSchema: {
        projectPath: z.string().describe('原生钉钉小程序项目根目录路径'),
        projectType: z.enum(PROJECT_TYPES).optional().describe('钉钉项目类型，默认 dingtalk-biz'),
        lite: z.boolean().optional().describe('是否以 Lite 模式启动 IDE'),
        appPath: z.string().optional().describe('可选：显式指定桌面 IDE 安装路径'),
      },
    },
    async ({ projectPath, projectType, lite, appPath }) => {
      const started = Date.now();
      const cfg = await resolveProjectConfig(projectPath);
      if (!cfg.exists || !cfg.hasAppJson) {
        return errorResult(
          'ding_project_open',
          'INVALID_PROJECT',
          `无效的钉钉小程序项目目录（缺少目录或 app.json）: ${cfg.projectPath}`,
          Date.now() - started,
        );
      }

      const res = await ctx.minidev.openIde({
        projectPath: cfg.projectPath,
        projectType: projectType ?? 'dingtalk-biz',
        lite,
        appPath,
      });

      if (!res.ok) {
        return errorResult(
          'ding_project_open',
          res.errorCode ?? 'SDK_ERROR',
          res.errorMessage ?? '无法打开小程序开发者工具',
          Date.now() - started,
          { remediation: res.remediation },
        );
      }

      return okResult(
        'ding_project_open',
        { projectPath: cfg.projectPath, projectType: projectType ?? 'dingtalk-biz', launchedVia: res.launchedVia },
        Date.now() - started,
      );
    },
  );
}
