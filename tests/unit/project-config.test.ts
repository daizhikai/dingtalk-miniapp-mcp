import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveProjectConfig } from '../../src/core/project-config.js';

const tempDirs: string[] = [];

async function makeTempProject(files: Record<string, string>): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-cfg-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('resolveProjectConfig', () => {
  it('applies precedence: explicit params > env vars > ding.config.json', async () => {
    const dir = await makeTempProject({
      'app.json': JSON.stringify({ pages: ['pages/index/index'] }),
      'ding.config.json': JSON.stringify({ appid: 'cfg-app', token: 'cfg-token-1111' }),
      'mini.project.json': JSON.stringify({ format: 2 }),
    });

    const fromConfig = await resolveProjectConfig(dir, {}, {});
    expect(fromConfig.credentials.miniAppId).toBe('cfg-app');
    expect(fromConfig.credentials.miniAppIdSource).toBe('config');
    expect(fromConfig.credentials.token).toBe('cfg-token-1111');
    expect(fromConfig.credentials.tokenMasked).toBe('****1111');

    const fromEnv = await resolveProjectConfig(
      dir,
      {},
      { DINGTALK_MINIAPP_ID: 'env-app', DINGTALK_TOKEN: 'env-token-2222' },
    );
    expect(fromEnv.credentials.miniAppId).toBe('env-app');
    expect(fromEnv.credentials.miniAppIdSource).toBe('env');
    expect(fromEnv.credentials.tokenSource).toBe('env');
    expect(fromEnv.credentials.tokenMasked).toBe('****2222');

    const fromParam = await resolveProjectConfig(
      dir,
      { miniAppId: 'param-app', token: 'param-token-3333' },
      { DINGTALK_MINIAPP_ID: 'env-app', DINGTALK_TOKEN: 'env-token-2222' },
    );
    expect(fromParam.credentials.miniAppId).toBe('param-app');
    expect(fromParam.credentials.miniAppIdSource).toBe('param');
    expect(fromParam.credentials.tokenSource).toBe('param');
  });

  it('reports invalid ding.config.json gracefully without throwing', async () => {
    const dir = await makeTempProject({
      'app.json': JSON.stringify({ pages: [] }),
      'ding.config.json': '{ invalid json',
    });

    const resolved = await resolveProjectConfig(dir, {}, {});
    expect(resolved.hasAppJson).toBe(true);
    expect(resolved.hasDingConfig).toBe(true);
    expect(resolved.configParseErrors.length).toBe(1);
    expect(resolved.credentials.miniAppIdSource).toBe('missing');
  });
});
