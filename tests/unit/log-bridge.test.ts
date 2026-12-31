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
    // Verify generated snippet parses as valid JS
    expect(() => new vm.Script(content)).not.toThrow();
    expect(content).toContain('http://127.0.0.1:45678/ingest');
    expect(content).toContain('tok-test-1234');

    const presence = await mgr.detectPresence(dir);
    expect(presence.bridgeFileExists).toBe(true);
    expect(presence.appJsReferenceLines).toEqual([1]);

    const cleaned = await mgr.cleanup(dir);
    expect(cleaned.removedBridgeFile).toBe(true);
    expect(cleaned.remainingAppJsReferenceLines).toEqual([1]);

    const afterPresence = await mgr.detectPresence(dir);
    expect(afterPresence.bridgeFileExists).toBe(false);
  });
});
