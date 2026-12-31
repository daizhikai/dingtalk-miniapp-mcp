import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runIsolatedWorkerTask } from '../../src/adapters/worker-runner.js';
import { LogStore } from '../../src/core/log-store.js';

const tempDirs: string[] = [];

async function writeFakeWorker(code: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-worker-'));
  tempDirs.push(dir);
  const file = path.join(dir, 'fake-worker.mjs');
  await fs.writeFile(file, code, 'utf8');
  return file;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('runIsolatedWorkerTask', () => {
  it('isolates noisy ANSI stdout/stderr into LogStore, redacts secrets, and returns clean IPC result', async () => {
    const workerPath = await writeFakeWorker(`
      process.on('message', (msg) => {
        console.log('\\x1b[32mNOISY PROGRESS\\x1b[0m --token super_secret_8899');
        console.error('\\x1b[31mWARN LINE\\x1b[0m');
        process.send({
          id: msg.id,
          type: 'result',
          ok: true,
          data: { built: true, output: '/tmp/out' }
        });
      });
    `);

    const store = new LogStore(50);
    const res = await runIsolatedWorkerTask<{ built: boolean; output: string }>({
      workerPath,
      command: 'build',
      payload: {},
      logStore: store,
      logSource: 'build',
      secrets: ['super_secret_8899'],
      timeoutMs: 5000,
    });

    expect(res.ok).toBe(true);
    expect(res.data).toEqual({ built: true, output: '/tmp/out' });

    const logs = store.query({ source: 'build' }).entries;
    expect(logs.some((l) => l.message.includes('NOISY PROGRESS'))).toBe(true);
    expect(logs.every((l) => !l.message.includes('super_secret_8899'))).toBe(true);
    expect(logs.every((l) => !l.message.includes('\u001b['))).toBe(true);
  });

  it('kills hung worker cleanly on timeout and returns TIMEOUT error', async () => {
    const workerPath = await writeFakeWorker(`
      process.on('message', () => {
        setInterval(() => {}, 1000);
      });
    `);

    const store = new LogStore(50);
    const res = await runIsolatedWorkerTask({
      workerPath,
      command: 'build',
      payload: {},
      logStore: store,
      logSource: 'build',
      timeoutMs: 300,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('TIMEOUT');
  });
});
