import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerDevServerTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_dev_server',
    {
      description:
        '管理本地 minidev dev 热更新开发会话（start / stop / status），自动将编译与 HMR 日志持续采集到 LogStore',
      inputSchema: {
        action: z.enum(['start', 'stop', 'status']).describe('会话控制动作'),
        projectPath: z.string().optional().describe('start 时必填；stop 不传则停止全部活跃会话'),
      },
    },
    async ({ action, projectPath }) =>
      ctx.serialize(async () => {
        const started = Date.now();
        if (action === 'status' && ctx.simulator.status().running) {
          await ctx.simulator.control?.('status', {});
        }
        const sim = ctx.simulator.status();
        const shared = sim.running
          ? {
              owner: 'simulator',
              update: sim.update,
              simulatorSessionId: sim.sessionId,
              sessionId: 'simulator',
              projectPath: sim.projectPath,
              startedAt: sim.startedAt,
              status: 'running',
              lastBuildStatus: sim.buildPhase ?? 'pending',
            }
          : undefined;
        if (action === 'status') {
          return okResult(
            'ding_dev_server',
            { sessions: ctx.sessions.list(), simulatorBuild: shared },
            Date.now() - started,
          );
        }

        if (action === 'stop') {
          const stoppedSessionIds = await ctx.sessions.stop(projectPath);
          return okResult(
            'ding_dev_server',
            { stoppedSessionIds, activeSessions: ctx.sessions.list() },
            Date.now() - started,
          );
        }

        if (!projectPath) {
          return errorResult(
            'ding_dev_server',
            'INVALID_INPUT',
            'action="start" 时必须提供 projectPath',
            Date.now() - started,
          );
        }

        const cfg = await resolveProjectConfig(projectPath);
        if (!cfg.exists || !cfg.hasAppJson) {
          return errorResult(
            'ding_dev_server',
            'INVALID_PROJECT',
            `无效的钉钉小程序项目目录: ${cfg.projectPath}`,
            Date.now() - started,
          );
        }

        try {
          if (shared && shared.projectPath === cfg.projectPath)
            return okResult(
              'ding_dev_server',
              { reused: true, owner: 'simulator', session: shared },
              Date.now() - started,
            );
          const startedRes = await ctx.sessions.start(cfg.projectPath);
          return okResult('ding_dev_server', startedRes, Date.now() - started);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const code = msg.includes('未检测到 minidev') ? 'DEPENDENCY_MISSING' : 'SDK_ERROR';
          return errorResult('ding_dev_server', code, msg, Date.now() - started, {
            remediation:
              code === 'DEPENDENCY_MISSING'
                ? '执行 npm i -g minidev --registry=https://registry.npmmirror.com'
                : undefined,
          });
        }
      }),
  );
}
