import fs from 'node:fs/promises';
import path from 'node:path';
import { maskSecret } from '../utils/redact.js';

export type CredentialSource = 'param' | 'env' | 'config' | 'missing';

export interface ResolvedCredentials {
  miniAppId?: string;
  miniAppIdSource: CredentialSource;
  token?: string;
  tokenMasked?: string;
  tokenSource: CredentialSource;
}

export interface ResolvedProjectConfig {
  projectPath: string;
  exists: boolean;
  hasAppJson: boolean;
  hasMiniProjectJson: boolean;
  hasDingConfig: boolean;
  miniProjectConfig?: Record<string, unknown>;
  dingConfig?: Record<string, unknown>;
  configParseErrors: string[];
  credentials: ResolvedCredentials;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readJsonSafe(
  filePath: string,
  errors: string[],
): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    errors.push(`${path.basename(filePath)} must contain a JSON object`);
    return undefined;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    errors.push(`Failed to parse ${path.basename(filePath)}: ${msg}`);
    return undefined;
  }
}

function asNonEmptyString(val: unknown): string | undefined {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

export async function resolveProjectConfig(
  rawProjectPath: string,
  overrides: { miniAppId?: string; token?: string } = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<ResolvedProjectConfig> {
  const projectPath = path.resolve(rawProjectPath);
  const exists = await fileExists(projectPath);
  const configParseErrors: string[] = [];

  if (!exists) {
    return {
      projectPath,
      exists: false,
      hasAppJson: false,
      hasMiniProjectJson: false,
      hasDingConfig: false,
      configParseErrors,
      credentials: {
        miniAppIdSource: 'missing',
        tokenSource: 'missing',
      },
    };
  }

  const appJsonPath = path.join(projectPath, 'app.json');
  const miniProjectPath = path.join(projectPath, 'mini.project.json');
  const dingConfigPath = path.join(projectPath, 'ding.config.json');

  const [hasAppJson, hasMiniProjectJson, hasDingConfig] = await Promise.all([
    fileExists(appJsonPath),
    fileExists(miniProjectPath),
    fileExists(dingConfigPath),
  ]);

  const miniProjectConfig = hasMiniProjectJson
    ? await readJsonSafe(miniProjectPath, configParseErrors)
    : undefined;
  const dingConfig = hasDingConfig
    ? await readJsonSafe(dingConfigPath, configParseErrors)
    : undefined;

  const cfgMiniAppId = asNonEmptyString(dingConfig?.miniAppId ?? dingConfig?.appid);
  const cfgToken = asNonEmptyString(dingConfig?.token);

  const paramMiniAppId = asNonEmptyString(overrides.miniAppId);
  const envMiniAppId = asNonEmptyString(env.DINGTALK_MINIAPP_ID);
  let miniAppId: string | undefined;
  let miniAppIdSource: CredentialSource = 'missing';
  if (paramMiniAppId) {
    miniAppId = paramMiniAppId;
    miniAppIdSource = 'param';
  } else if (envMiniAppId) {
    miniAppId = envMiniAppId;
    miniAppIdSource = 'env';
  } else if (cfgMiniAppId) {
    miniAppId = cfgMiniAppId;
    miniAppIdSource = 'config';
  }

  const paramToken = asNonEmptyString(overrides.token);
  const envToken = asNonEmptyString(env.DINGTALK_TOKEN);
  let token: string | undefined;
  let tokenSource: CredentialSource = 'missing';
  if (paramToken) {
    token = paramToken;
    tokenSource = 'param';
  } else if (envToken) {
    token = envToken;
    tokenSource = 'env';
  } else if (cfgToken) {
    token = cfgToken;
    tokenSource = 'config';
  }

  return {
    projectPath,
    exists: true,
    hasAppJson,
    hasMiniProjectJson,
    hasDingConfig,
    miniProjectConfig,
    dingConfig,
    configParseErrors,
    credentials: {
      miniAppId,
      miniAppIdSource,
      token,
      tokenMasked: token ? maskSecret(token) : undefined,
      tokenSource,
    },
  };
}
