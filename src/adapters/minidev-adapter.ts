import { BuildProgress } from '../core/build-progress.js';
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LogStore } from '../core/log-store.js';
import type { WorkerToParentMessage } from '../workers/protocol.js';
import type {
  CompileOptions,
  CompileResult,
  DevSessionHandle,
  MinidevAdapter,
  OpenIdeOptions,
  OpenIdeResult,
} from './types.js';
import { runIsolatedWorkerTask } from './worker-runner.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.resolve(THIS_DIR, '../workers/minidev-worker.js');

export class IsolatedMinidevAdapter implements MinidevAdapter {
  private readonly logStore: LogStore;

  constructor(logStore: LogStore) {
    this.logStore = logStore;
  }

  async compile(options: CompileOptions): Promise<CompileResult> {
    const res = await runIsolatedWorkerTask<{ outputPath?: string }>({
      workerPath: WORKER_PATH,
      command: 'build',
      payload: {
        projectPath: options.projectPath,
        output: options.output,
        minify: options.minify ?? false,
      },
      logStore: this.logStore,
      logSource: 'build',
      timeoutMs: options.timeoutMs ?? 120_000,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorCode: (res.errorCode as CompileResult['errorCode']) ?? 'BUILD_FAILED',
        errorMessage: res.errorMessage,
        remediation: res.remediation,
      };
    }

    return {
      ok: true,
      outputPath: res.data?.outputPath,
    };
  }

  async openIde(options: OpenIdeOptions): Promise<OpenIdeResult> {
    const res = await runIsolatedWorkerTask<{ launchedVia?: 'minidev' | 'ding-cli' }>({
      workerPath: WORKER_PATH,
      command: 'open_ide',
      payload: {
        projectPath: options.projectPath,
        projectType: options.projectType,
        lite: options.lite ?? false,
        appPath: options.appPath,
      },
      logStore: this.logStore,
      logSource: 'build',
      timeoutMs: 35_000,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorCode: (res.errorCode as OpenIdeResult['errorCode']) ?? 'SDK_ERROR',
        errorMessage: res.errorMessage,
        remediation: res.remediation,
      };
    }

    return {
      ok: true,
      launchedVia: res.data?.launchedVia,
    };
  }

  async startDevServer(projectPath: string, sessionId: string): Promise<DevSessionHandle> {
    const id = crypto.randomUUID();
    const child = fork(WORKER_PATH, [], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      execArgv: [],
    });

    let status: 'running' | 'stopped' | 'error' = 'running';
    const build = new BuildProgress();
    let lastBuildStatus = 'starting';
    const startedAt = new Date().toISOString();

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Timed out starting minidev dev server'));
      }, 15_000);

      child.on('message', (raw: unknown) => {
        const msg = raw as WorkerToParentMessage;
        if (!msg || msg.id !== id) return;
        if (msg.type === 'event') {
          this.logStore.append({
            source: 'build',
            level: msg.level,
            message: msg.message,
            sessionId,
          });
          if (msg.buildEvent) {
            build.event(msg.buildEvent, msg.compileContinuation);
            lastBuildStatus = build.phase === 'done' ? 'ready' : build.phase;
          } else if (build.sequence === 0 && /error|fail/i.test(msg.message)) lastBuildStatus = 'error';
          else if (build.sequence === 0 && /done|success|ready|compiled/i.test(msg.message)) lastBuildStatus = 'ready';
        } else if (msg.type === 'result') {
          clearTimeout(timer);
          if (msg.ok) {
            if (!build.sequence) lastBuildStatus = 'running';
            resolve();
          } else {
            status = 'error';
            child.kill('SIGTERM');
            reject(new Error(msg.errorMessage ?? 'Failed to start dev server'));
          }
        }
      });

      child.on('exit', () => {
        if (status === 'running') status = 'stopped';
      });

      child.send({ id, command: 'dev_start', payload: { projectPath } });
    });

    return {
      sessionId,
      projectPath,
      startedAt,
      getStatus: () => ({ status, lastBuildStatus, update: build.snapshot() }),
      stop: async () => {
        status = 'stopped';
        if (child.exitCode !== null || child.killed) return;
        child.send({ type: 'shutdown' });
        await new Promise<void>((resolve) => {
          const force = setTimeout(() => {
            if (child.exitCode === null) child.kill('SIGKILL');
            resolve();
          }, 3000);
          child.once('exit', () => {
            clearTimeout(force);
            resolve();
          });
        });
      },
    };
  }
}
