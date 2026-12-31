import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { errorResult, okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerReleaseTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_release',
    {
      description:
        '基于 dingtalk-miniapp-opensdk（或 ding CLI 兜底）执行钉钉真机预览（preview，支持 debug 真机调试码）或上传代码包到钉钉开放平台（upload，内置 Log Bridge 残留防误传拦截）',
      inputSchema: {
        action: z.enum(['preview', 'upload']).describe('preview 生成预览/真机调试码；upload 上传开发版本'),
        projectPath: z.string().describe('原生钉钉小程序项目根目录路径'),
        debug: z.boolean().optional().describe('仅 preview 有效：true 生成真机远程调试二维码'),
        version: z.string().optional().describe('仅 upload 有效：版本号（可选）'),
        desc: z.string().optional().describe('仅 upload 有效：版本描述（可选）'),
        miniAppId: z.string().optional().describe('可选：覆盖环境变量或 ding.config.json 中的 miniAppId'),
        token: z.string().optional().describe('可选：覆盖环境变量或 ding.config.json 中的开放平台 accessToken/token'),
        appKey: z.string().optional().describe('可选：钉钉开放平台 appKey（配合 appSecret 使用，替代 token）'),
        appSecret: z.string().optional().describe('可选：钉钉开放平台 appSecret（配合 appKey 使用，替代 token）'),
        allowBridgeOnUpload: z.boolean().optional().describe('默认 false；仅排查特殊场景时可显式放行含 bridge 的上传'),
        timeoutMs: z.number().int().positive().optional().describe('超时时间（毫秒），默认 180000'),
      },
    },
    async ({ action, projectPath, debug, version, desc, miniAppId, token, appKey, appSecret, allowBridgeOnUpload, timeoutMs }) => {
      const started = Date.now();
      const cfg = await resolveProjectConfig(projectPath, { miniAppId, token, appKey, appSecret });
      const secrets = [cfg.credentials.token, cfg.credentials.appSecret].filter((s): s is string => Boolean(s));

      if (!cfg.exists || !cfg.hasAppJson) {
        return errorResult(
          'ding_release',
          'INVALID_PROJECT',
          `无效的钉钉小程序项目目录（缺少目录或 app.json）: ${cfg.projectPath}`,
          Date.now() - started,
          {},
          secrets,
        );
      }

      const hasAuth = Boolean(cfg.credentials.token || (cfg.credentials.appKey && cfg.credentials.appSecret));
      if (!cfg.credentials.miniAppId || !hasAuth) {
        const missing: string[] = [];
        if (!cfg.credentials.miniAppId) missing.push('miniAppId (DINGTALK_MINIAPP_ID)');
        if (!hasAuth) missing.push('token (DINGTALK_TOKEN) 或 appKey+appSecret (DINGTALK_APP_KEY + DINGTALK_APP_SECRET)');
        return errorResult(
          'ding_release',
          'CREDENTIAL_MISSING',
          `缺少钉钉开放平台凭据: ${missing.join(', ')}`,
          Date.now() - started,
          { remediation: '请通过工具入参、环境变量或项目根目录 ding.config.json 提供 miniAppId 与 token（或 appKey + appSecret）' },
          secrets,
        );
      }

      if (action === 'upload') {
        const presence = await ctx.logBridge.detectPresence(cfg.projectPath).catch(() => undefined);
        if (!presence) {
          return errorResult(
            'ding_release',
            'BRIDGE_CHECK_FAILED',
            '无法确认开发脚本及 app.js 引用是否已清理，上传已拦截',
            Date.now() - started,
            { remediation: '请检查 app.js 和 .dingtalk-dev-mcp 的文件类型与读取权限后重试' },
            secrets,
          );
        }
        if (!allowBridgeOnUpload && (presence.bridgeFileExists || presence.ddMockFileExists || presence.appJsReferenceLines.length > 0)) {
          return errorResult(
            'ding_release',
            'BRIDGE_PRESENT_ON_UPLOAD',
            '上传前检测到开发态 Log Bridge / dd-mock 残留文件或 app.js 引用，已拦截以防调试代码发布上线',
            Date.now() - started,
            {
              remediation: '请先执行 ding_log_bridge(action: "cleanup") 并移除 app.js 中的 log-bridge / dd-mock 引用后重试',
              details: presence,
            },
            secrets,
          );
        }
      }

      if (action === 'preview') {
        const res = await ctx.dingtalk.preview({
          projectPath: cfg.projectPath,
          miniAppId: cfg.credentials.miniAppId,
          token: cfg.credentials.token,
          appKey: cfg.credentials.appKey,
          appSecret: cfg.credentials.appSecret,
          debug: debug ?? false,
          timeoutMs,
        });
        if (!res.ok) {
          return errorResult(
            'ding_release',
            res.errorCode ?? 'SDK_ERROR',
            res.errorMessage ?? '生成钉钉预览二维码失败',
            Date.now() - started,
            { remediation: res.remediation },
            secrets,
          );
        }
        return okResult(
          'ding_release',
          {
            action: 'preview',
            miniAppId: cfg.credentials.miniAppId,
            debug: res.debug,
            qrCodeUrl: res.qrCodeUrl,
            qrCodeAscii: res.qrCodeAscii,
            qrCodeImagePath: res.qrCodeImagePath,
            rawSummary: res.rawSummary,
          },
          Date.now() - started,
          secrets,
        );
      }

      const up = await ctx.dingtalk.upload({
        projectPath: cfg.projectPath,
        miniAppId: cfg.credentials.miniAppId,
        token: cfg.credentials.token,
        appKey: cfg.credentials.appKey,
        appSecret: cfg.credentials.appSecret,
        version,
        desc,
        timeoutMs,
      });
      if (!up.ok) {
        return errorResult(
          'ding_release',
          up.errorCode ?? 'SDK_ERROR',
          up.errorMessage ?? '上传钉钉小程序代码失败',
          Date.now() - started,
          { remediation: up.remediation },
          secrets,
        );
      }
      return okResult(
        'ding_release',
        {
          action: 'upload',
          miniAppId: cfg.credentials.miniAppId,
          version: up.version,
          rawSummary: up.rawSummary,
        },
        Date.now() - started,
        secrets,
      );
    },
  );
}
