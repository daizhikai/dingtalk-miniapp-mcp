import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerLogBridgeTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_log_bridge',
    {
      description:
        '管理本地运行时日志接收器（默认 127.0.0.1 + X-Bridge-Token）与显式可撤回的 dev 态脚本（.dingtalk-dev-mcp/log-bridge.js 与 .dingtalk-dev-mcp/dd-mock.js）',
      inputSchema: {
        action: z
          .enum(['start_collector', 'stop_collector', 'status', 'install_file', 'install_dd_mock', 'cleanup'])
          .describe('Log Bridge / dd-mock 操作类型'),
        projectPath: z
          .string()
          .optional()
          .describe('install_file / install_dd_mock / cleanup 时必填；status 可选'),
        host: z
          .string()
          .optional()
          .describe('start_collector 监听地址，默认 127.0.0.1（真机局域网调试可显式传 0.0.0.0）'),
        port: z
          .number()
          .int()
          .min(0)
          .max(65535)
          .optional()
          .describe('start_collector 监听端口，默认 0 随机分配'),
        authCode: z
          .string()
          .optional()
          .describe('仅 install_dd_mock 有效：自定义 dd.getAuthCode 返回的 mock authCode'),
        corpId: z
          .string()
          .optional()
          .describe('仅 install_dd_mock 有效：自定义 dd.corpId / dd.getCorpId 返回值'),
      },
    },
    async ({ action, projectPath, host, port, authCode, corpId }) =>
      ctx.serialize(async () => {
        const started = Date.now();
        if (action === 'start_collector') {
          const info = await ctx.logCollector.start({ host, port });
          return okResult(
            'ding_log_bridge',
            {
              running: info.running,
              host: info.host,
              sessionId: info.sessionId,
              port: info.port,
              ingestUrl: info.ingestUrl,
              healthUrl: info.healthUrl,
              sessionTokenMasked: info.sessionTokenMasked,
            },
            Date.now() - started,
            [info.sessionToken],
          );
        }

        if (action === 'stop_collector') {
          await ctx.logCollector.stop();
          return okResult('ding_log_bridge', { running: false }, Date.now() - started);
        }

        if (action === 'status') {
          const collector = ctx.logCollector.getStatus();
          const presence = projectPath ? await ctx.logBridge.detectPresence(projectPath) : undefined;
          return okResult('ding_log_bridge', { collector, projectBridge: presence }, Date.now() - started);
        }

        if (!projectPath) {
          return errorResult(
            'ding_log_bridge',
            'INVALID_INPUT',
            `action="${action}" 时必须提供 projectPath`,
            Date.now() - started,
          );
        }

        const cfg = await resolveProjectConfig(projectPath);
        if (!cfg.exists) {
          return errorResult(
            'ding_log_bridge',
            'INVALID_PROJECT',
            `项目目录不存在: ${cfg.projectPath}`,
            Date.now() - started,
          );
        }

        if (action === 'install_file') {
          const active = ctx.logCollector.getActiveSession();
          if (!active) {
            return errorResult(
              'ding_log_bridge',
              'COLLECTOR_NOT_RUNNING',
              '本地 Log Collector 尚未启动，无法生成绑定会话 Token 的桥接文件',
              Date.now() - started,
              { remediation: '先调用 ding_log_bridge(action: "start_collector")，再调用 install_file' },
            );
          }
          const installed = await ctx.logBridge.installFile(cfg.projectPath, {
            ingestUrl: active.ingestUrl,
            sessionToken: active.sessionToken,
          });
          return okResult(
            'ding_log_bridge',
            {
              filePath: installed.filePath,
              ingestUrl: active.ingestUrl,
              integrationSnippet: installed.integrationSnippet,
              note: '工具未自动修改 app.js；开发调试结束后请务必调用 ding_log_bridge(action: "cleanup") 并移除 app.js 中的引入行',
            },
            Date.now() - started,
            [active.sessionToken],
          );
        }

        if (action === 'install_dd_mock') {
          const installed = await ctx.logBridge.installDdMock(cfg.projectPath, { authCode, corpId });
          return okResult(
            'ding_log_bridge',
            {
              filePath: installed.filePath,
              integrationSnippet: installed.integrationSnippet,
              note: '用于本地 Web 模拟器（my=true, dd=false）兼容 dd.* 调用；发版前请务必执行 ding_log_bridge(action: "cleanup") 并移除 app.js 中的引入行',
            },
            Date.now() - started,
          );
        }

        const cleaned = await ctx.logBridge.cleanup(cfg.projectPath);
        return okResult('ding_log_bridge', cleaned, Date.now() - started);
      }),
  );
}
