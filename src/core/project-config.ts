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
  appKey?: string;
  appKeySource: CredentialSource;
  appSecret?: string;
  appSecretMasked?: string;
  appSecretSource: CredentialSource;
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
  overrides: { miniAppId?: string; token?: string; appKey?: string; appSecret?: string } = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<ResolvedProjectConfig> {
  const resolvedPath = path.resolve(rawProjectPath);
  const exists = await fileExists(resolvedPath);
  const projectPath = exists ? await fs.realpath(resolvedPath).catch(() => resolvedPath) : resolvedPath;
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
        appKeySource: 'missing',
        appSecretSource: 'missing',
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
  const cfgToken = asNonEmptyString(dingConfig?.token ?? dingConfig?.accessToken);
  const cfgAppKey = asNonEmptyString(dingConfig?.appKey);
  const cfgAppSecret = asNonEmptyString(dingConfig?.appSecret);

  const pick = (
    paramVal: string | undefined,
    envVal: string | undefined,
    cfgVal: string | undefined,
  ): { value?: string; source: CredentialSource } => {
    if (paramVal) return { value: paramVal, source: 'param' };
    if (envVal) return { value: envVal, source: 'env' };
    if (cfgVal) return { value: cfgVal, source: 'config' };
    return { source: 'missing' };
  };

  const miniAppIdRes = pick(asNonEmptyString(overrides.miniAppId), asNonEmptyString(env.DINGTALK_MINIAPP_ID), cfgMiniAppId);
  const tokenRes = pick(asNonEmptyString(overrides.token), asNonEmptyString(env.DINGTALK_TOKEN), cfgToken);
  const appKeyRes = pick(asNonEmptyString(overrides.appKey), asNonEmptyString(env.DINGTALK_APP_KEY), cfgAppKey);
  const appSecretRes = pick(asNonEmptyString(overrides.appSecret), asNonEmptyString(env.DINGTALK_APP_SECRET), cfgAppSecret);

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
      miniAppId: miniAppIdRes.value,
      miniAppIdSource: miniAppIdRes.source,
      token: tokenRes.value,
      tokenMasked: tokenRes.value ? maskSecret(tokenRes.value) : undefined,
      tokenSource: tokenRes.source,
      appKey: appKeyRes.value,
      appKeySource: appKeyRes.source,
      appSecret: appSecretRes.value,
      appSecretMasked: appSecretRes.value ? maskSecret(appSecretRes.value) : undefined,
      appSecretSource: appSecretRes.source,
    },
  };
}
