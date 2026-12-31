import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { catalog, aliases, methods } from '../core/dd-runtime.js';
import { resolveProjectConfig } from '../core/project-config.js';
import { okResult, errorResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerMockTool(server: McpServer, ctx: ToolContext) {
  server.registerTool(
    'ding_mock',
    {
      description:
        '按模拟器会话配置本地 dd 合成结果，查看支持方法、脱敏调用和生效状态。install 显式添加启动脚本，cleanup 仅删除托管内容。',
      inputSchema: {
        action: z.enum(['status', 'configure', 'calls', 'clear_calls', 'reset', 'install', 'cleanup']),
        sessionId: z.string().min(1).optional(),
        projectPath: z.string().min(1).optional(),
        api: z.string().min(1).max(64).optional(),
        outcome: z.enum(['success', 'denied', 'cancel', 'failure']).optional(),
        result: z.record(z.unknown()).optional(),
        error: z.record(z.unknown()).optional(),
        strict: z.boolean().optional(),
        storage: z.record(z.unknown()).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args) =>
      ctx.serialize(async () => {
        const start = Date.now();
        const ok = (data: unknown) => okResult('ding_mock', data, Date.now() - start);
        const invalid = (msg: string) => errorResult('ding_mock', 'INVALID_INPUT', msg, Date.now() - start);
        const sim = ctx.simulator.status();
        const { action, projectPath, sessionId, strict, storage, outcome, result, error, limit } = args;
        if (sessionId && sessionId !== sim.sessionId) return invalid('Session is not active');
        const api =
          args.api && Object.prototype.hasOwnProperty.call(aliases, args.api) ? aliases[args.api] : args.api;
        if (api && !methods.includes(api)) return invalid('Unknown mock API. See status.catalog.');
        if ((outcome || result || error) && !api) return invalid('An api is required for an outcome');
        if (action !== 'configure' && (outcome || result || error || storage || strict !== undefined))
          return invalid('Use configure to set mock options');
        if (api && action !== 'configure' && action !== 'reset')
          return invalid('api applies to configure or reset');
        const mode = outcome || (error ? 'failure' : 'success');
        if ((result && mode !== 'success') || (error && mode === 'success'))
          return invalid('Result and error must match the outcome');
        if (
          (storage && Object.keys(storage).length > 256) ||
          JSON.stringify({ storage, result, error }).length > 65536
        )
          return invalid('Mock data too large');
        if (action === 'install' || action === 'cleanup') {
          if (!projectPath) return invalid('projectPath required');
          const cfg = await resolveProjectConfig(projectPath);
          if (!cfg.exists || !cfg.hasAppJson) return invalid('Invalid miniapp directory');
          try {
            const files =
              action === 'install'
                ? await ctx.logBridge.preload(cfg.projectPath)
                : await ctx.logBridge.cleanup(cfg.projectPath, true);
            return ok({ files, restartRequired: sim.running && sim.projectPath === cfg.projectPath });
          } catch {
            return invalid('Cannot modify this project safely. Check app.js and managed file ownership.');
          }
        }
        if (
          projectPath &&
          sim.running &&
          (await resolveProjectConfig(projectPath)).projectPath !== sim.projectPath
        )
          return invalid('Project does not match running simulator');
        const path = projectPath || sim.projectPath;
        const files = action === 'status' && path ? await ctx.logBridge.detectPresence(path) : undefined;
        if (!sim.running || !ctx.simulator.control) {
          if (action === 'status') return ok({ active: false, running: false, catalog, files });
          return errorResult('ding_mock', 'SIMULATOR_NOT_RUNNING', 'Start the simulator first', 0);
        }
        const res = await ctx.simulator.control('mock', {
          action,
          api,
          strict,
          storage,
          limit,
          rule: action === 'configure' && api ? { outcome: mode, result, error } : undefined,
        });
        if (!res.ok)
          return errorResult(
            'ding_mock',
            res.errorCode || 'SDK_ERROR',
            'Mock control unavailable. Check runtime readiness, script ownership, load order and configuration size.',
            Date.now() - start,
          );
        return ok({
          ...(res.data as object),
          sessionId: sim.sessionId,
          ...(action === 'status' ? { catalog, files, running: true } : {}),
        });
      }),
  );
}
