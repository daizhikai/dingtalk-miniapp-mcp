import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerCompileTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_compile',
    {
      description: '在隔离子进程中编译原生钉钉小程序（minidev build），返回结构化构建结果与产物路径',
      inputSchema: {
        projectPath: z.string().describe('原生钉钉小程序项目根目录路径'),
        output: z.string().optional().describe('可选：构建产物输出目录'),
        minify: z.boolean().optional().describe('是否开启代码压缩，默认 false'),
        timeoutMs: z.number().int().positive().optional().describe('构建超时时间（毫秒），默认 120000'),
      },
    },
    async ({ projectPath, output, minify, timeoutMs }) => {
      const started = Date.now();
      const cfg = await resolveProjectConfig(projectPath);
      if (!cfg.exists || !cfg.hasAppJson) {
        return errorResult(
          'ding_compile',
          'INVALID_PROJECT',
          `无效的钉钉小程序项目目录（缺少目录或 app.json）: ${cfg.projectPath}`,
          Date.now() - started,
        );
      }

      const res = await ctx.minidev.compile({
        projectPath: cfg.projectPath,
        output,
        minify,
        timeoutMs,
      });

      if (!res.ok) {
        return errorResult(
          'ding_compile',
          res.errorCode ?? 'BUILD_FAILED',
          res.errorMessage ?? '小程序编译失败',
          Date.now() - started,
          { remediation: res.remediation ?? '可调用 ding_logs(action: "analyze", source: "build") 查看详细错误聚类' },
        );
      }

      return okResult(
        'ding_compile',
        { projectPath: cfg.projectPath, outputPath: res.outputPath, warnings: res.warnings ?? [] },
        Date.now() - started,
      );
    },
  );
}
