import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { LogBridgeManager } from '../../src/core/log-bridge.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-bridge-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('LogBridgeManager', () => {
  it('installs valid JS bridge file, detects presence and app.js references, and cleans up', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(path.join(dir, 'app.js'), "require('./.dingtalk-dev-mcp/log-bridge');\nApp({});\n", 'utf8');

    const mgr = new LogBridgeManager();
    const installed = await mgr.installFile(dir, {
      ingestUrl: 'http://127.0.0.1:45678/ingest',
      sessionToken: 'tok-test-1234',
    });

    const content = await fs.readFile(installed.filePath, 'utf8');
    expect(() => new vm.Script(content)).not.toThrow();
    expect(content).toContain('http://127.0.0.1:45678/ingest');
    expect(content).toContain('tok-test-1234');

    const presence = await mgr.detectPresence(dir);
    expect(presence.bridgeFileExists).toBe(true);
    expect(presence.ddMockFileExists).toBe(false);
    expect(presence.appJsReferenceLines).toEqual([1]);

    const cleaned = await mgr.cleanup(dir);
    expect(cleaned.removedBridgeFile).toBe(true);
    expect(cleaned.remainingAppJsReferenceLines).toEqual([1]);

    const afterPresence = await mgr.detectPresence(dir);
    expect(afterPresence.bridgeFileExists).toBe(false);
  });

  it('generates working dd-mock.js that proxies my.* and mocks dd.getAuthCode, and cleans up cleanly', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(path.join(dir, 'app.js'), "require('./.dingtalk-dev-mcp/dd-mock');\nApp({});\n", 'utf8');

    const mgr = new LogBridgeManager();
    const installed = await mgr.installDdMock(dir, {
      authCode: 'custom-code-999',
      corpId: 'corp-xyz',
    });

    const content = await fs.readFile(installed.filePath, 'utf8');
    const calls: string[] = [];
    const sandbox: Record<string, unknown> = {
      my: {
        request: (opts: { url: string; success?: (r: unknown) => void }) => {
          calls.push(`my.request:${opts.url}`);
          opts.success?.({ status: 200 });
        },
        showToast: (opts: { content: string }) => {
          calls.push(`my.showToast:${opts.content}`);
        },
      },
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(content, sandbox);

    const dd = sandbox.dd as Record<string, (opts: Record<string, unknown>) => void>;
    expect(dd).toBeDefined();

    let authResult: unknown;
    dd.getAuthCode({ success: (res: unknown) => (authResult = res) });
    expect(authResult).toEqual({ authCode: 'custom-code-999' });

    dd.httpRequest({ url: 'https://api.example.com/ping' });
    dd.showToast({ content: 'hello' });
    expect(calls).toEqual(['my.request:https://api.example.com/ping', 'my.showToast:hello']);

    const presence = await mgr.detectPresence(dir);
    expect(presence.ddMockFileExists).toBe(true);
    expect(presence.appJsReferenceLines).toEqual([1]);

    const cleaned = await mgr.cleanup(dir);
    expect(cleaned.removedDdMockFile).toBe(true);
  });
});
