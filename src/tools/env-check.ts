import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveProjectConfig } from '../core/project-config.js';
import { okResult } from '../utils/response.js';
import type { ToolContext } from './context.js';

export function registerEnvCheckTool(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'ding_env_check',
    {
      description:
        '检查本机钉钉小程序研发环境（Node、小程序开发者工具 IDE、minidev、dingtalk-miniapp-opensdk/ding）及指定项目的配置与凭据就绪态（脱敏返回）',
      inputSchema: {
        projectPath: z.string().optional().describe('可选：原生钉钉小程序项目根目录路径'),
      },
    },
    async ({ projectPath }) => {
      const started = Date.now();
      const env = await ctx.envProbe.probe();
      const project = projectPath ? await resolveProjectConfig(projectPath) : undefined;

      const remediations: string[] = [];
      if (!env.minidevAvailable) {
        remediations.push('安装 minidev 以支持本地编译/DevServer/唤起 IDE：npm i -g minidev --registry=https://registry.npmmirror.com');
      }
      if (!env.dingtalkOpenSdkAvailable && !env.dingCliAvailable) {
        remediations.push('安装 dingtalk-miniapp-opensdk 或 dingtalk-design-cli 以支持钉钉预览与上传');
      }
      if (!env.ideInstalled) {
        remediations.push('如需桌面模拟器，请从支付宝/钉钉开放平台下载统一的「小程序开发者工具」');
      }
      if (project && !project.credentials.miniAppId) {
        remediations.push('配置 miniAppId：可在 ding.config.json 或环境变量 DINGTALK_MINIAPP_ID 中设置');
      }
      const hasProjectAuth = project
        ? Boolean(project.credentials.token || (project.credentials.appKey && project.credentials.appSecret))
        : true;
      if (project && !hasProjectAuth) {
        remediations.push('配置开放平台鉴权：在 ding.config.json 或环境变量中设置 DINGTALK_TOKEN（或 DINGTALK_APP_KEY + DINGTALK_APP_SECRET）');
      }

      const readyFor = {
        staticAnalyze: project ? project.exists && project.hasAppJson : true,
        compile: env.minidevAvailable,
        ideOpen: (env.minidevAvailable || env.dingCliAvailable) && env.ideInstalled,
        preview:
          (env.dingtalkOpenSdkAvailable || env.dingCliAvailable) &&
          (project ? Boolean(project.credentials.miniAppId && hasProjectAuth) : true),
        upload:
          (env.dingtalkOpenSdkAvailable || env.dingCliAvailable) &&
          (project ? Boolean(project.credentials.miniAppId && hasProjectAuth) : true),
      };

      const projectSummary = project
        ? {
            projectPath: project.projectPath,
            exists: project.exists,
            hasAppJson: project.hasAppJson,
            hasMiniProjectJson: project.hasMiniProjectJson,
            hasDingConfig: project.hasDingConfig,
            configParseErrors: project.configParseErrors,
            credentials: {
              miniAppId: project.credentials.miniAppId,
              miniAppIdSource: project.credentials.miniAppIdSource,
              tokenMasked: project.credentials.tokenMasked,
              tokenSource: project.credentials.tokenSource,
              appKey: project.credentials.appKey,
              appKeySource: project.credentials.appKeySource,
              appSecretMasked: project.credentials.appSecretMasked,
              appSecretSource: project.credentials.appSecretSource,
            },
          }
        : undefined;

      const secrets = [project?.credentials.token, project?.credentials.appSecret].filter(
        (s): s is string => Boolean(s),
      );

      return okResult(
        'ding_env_check',
        { environment: env, project: projectSummary, readyFor, remediations },
        Date.now() - started,
        secrets,
      );
    },
  );
}
