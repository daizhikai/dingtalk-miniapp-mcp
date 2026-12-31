import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { analyzeMiniAppProject } from '../core/static-analyzer.js';
import { errorResult, okResult } from '../utils/response.js';

export function registerProjectAnalyzeTool(server: McpServer): void {
  server.registerTool(
    'ding_project_analyze',
    {
      description:
        '零外部依赖静态分析原生钉钉小程序项目：校验 app.json、页面四件套、usingComponents、分包、微信语法误用、估算包体积及 Log Bridge 残留',
      inputSchema: {
        projectPath: z.string().describe('原生钉钉小程序项目根目录路径'),
      },
    },
    async ({ projectPath }) => {
      const started = Date.now();
      const report = await analyzeMiniAppProject(projectPath);
      if (report.issues.some((i) => i.rule === 'project-not-found')) {
        return errorResult('ding_project_analyze', 'INVALID_PROJECT', `项目目录不存在: ${report.projectPath}`, Date.now() - started);
      }
      return okResult('ding_project_analyze', report, Date.now() - started);
    },
  );
}
