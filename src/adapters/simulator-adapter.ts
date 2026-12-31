import { diagnosticLabel } from '../utils/diagnostic.js';
import { fork, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LogStore } from '../core/log-store.js';
import type { ErrorCode, SimulatorScreenshotResult, SimulatorSnapshot, SimulatorStatus } from '../types.js';
import type { WorkerToParentMessage } from '../workers/protocol.js';
import type {
  SimulatorActionResult,
  SimulatorAdapter,
  SimulatorInteractOptions,
  SimulatorInteractResult,
  SimulatorStartOptions,
} from './types.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.resolve(THIS_DIR, '../workers/simulator-worker.js');

interface PendingRequest {
  resolve: (res: SimulatorActionResult<unknown>) => void;
  timer: NodeJS.Timeout;
}

export class IsolatedSimulatorAdapter implements SimulatorAdapter {
  private readonly logStore: LogStore;
  private child?: ChildProcess;
  private pending = new Map<string, PendingRequest>();
  private cachedStatus: SimulatorStatus = { running: false };

  constructor(
    logStore: LogStore,
    private network?: import('../core/network-store.js').NetworkStore,
  ) {
    this.logStore = logStore;
  }

  status(): SimulatorStatus {
    if (!this.child || this.child.exitCode !== null || this.child.killed) {
      this.cachedStatus = { running: false };
    }
    return { ...this.cachedStatus };
  }

  private ensureWorker(): ChildProcess {
    if (this.child && this.child.exitCode === null && !this.child.killed) {
      return this.child;
    }

    const sessionId = crypto.randomUUID();
    const child = fork(WORKER_PATH, [], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      execArgv: [],
      // A private POSIX group bounds cleanup even if the worker itself crashes.
      detached: process.platform !== 'win32',
    });

    const pipeLines = (stream: NodeJS.ReadableStream | null, level: 'info' | 'warn') => {
      if (!stream) return;
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        buf += chunk;
        const lines = buf.split(/\r?\n/);
        buf = (lines.pop() ?? '').slice(-4096);
        for (const line of lines) {
          const endpoint =
            level === 'warn' &&
            line.match(/^Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+)\s*$/);
          if (endpoint && child.connected) {
            child.send({ type: 'endpoint', url: endpoint[1] });
            continue;
          }
          if (/^Debugger (attached|ending|listening)|^For help, see:/.test(line)) continue;
          const label = diagnosticLabel(line);
          if (label !== '[message omitted]') {
            this.logStore.append({ source: 'build', sessionId, level, message: label });
          }
        }
      });
    };

    pipeLines(child.stdout, 'info');
    pipeLines(child.stderr, 'warn');

    child.on('message', (raw: unknown) => {
      const msg = raw as WorkerToParentMessage;
      if (!msg || child !== this.child) return;
      if (msg.type === 'event') {
        if (msg.network) {
          this.network?.append(sessionId, msg.network);
          return;
        }
        this.logStore.append({
          source: 'runtime',
          sessionId,
          level: msg.level,
          category: 'simulator',
          message: msg.message,
        });
        return;
      }
      if (msg.type === 'result' && this.pending.has(msg.id)) {
        const req = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        clearTimeout(req.timer);
        if (
          msg.data &&
          typeof msg.data === 'object' &&
          ('running' in msg.data || 'contentVerified' in msg.data)
        )
          Object.assign(msg.data, { sessionId });
        req.resolve({
          ok: msg.ok,
          data: msg.data,
          errorCode: msg.errorCode,
          errorMessage: msg.errorMessage,
          remediation: msg.remediation,
        });
      }
    });

    child.on('exit', (code) => {
      if (process.platform !== 'win32' && child.pid && child.pid > 1) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
            this.logStore.append({
              source: 'runtime',
              level: 'warn',
              sessionId,
              message: 'Simulator group cleanup failed',
            });
        }
      }
      if (this.child !== child) return;
      this.child = undefined;
      this.cachedStatus = { running: false };
      for (const [id, req] of this.pending.entries()) {
        clearTimeout(req.timer);
        req.resolve({
          ok: false,
          errorCode: 'SDK_ERROR',
          errorMessage: `Simulator worker exited unexpectedly (code ${code ?? 'unknown'})`,
        });
        this.pending.delete(id);
      }
    });

    this.child = child;
    return child;
  }

  private sendCommand<T>(
    command: string,
    payload: Record<string, unknown>,
    timeoutMs = 30_000,
    signal?: AbortSignal,
  ): Promise<SimulatorActionResult<T>> {
    const child = this.ensureWorker();
    const id = crypto.randomUUID();
    return new Promise<SimulatorActionResult<T>>((finish) => {
      const resolve = (result: SimulatorActionResult<T>) => {
        signal?.removeEventListener('abort', cancel);
        finish(result);
      };
      const cancel = () => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        if (child.connected) child.send({ type: 'cancel', id }, () => {});
        resolve({ ok: false, errorCode: 'SDK_ERROR', errorMessage: 'Cancelled' });
      };
      const timer = setTimeout(() => {
        this.pending.delete(id);
        void this.stop().then(() =>
          resolve({
            ok: false,
            errorCode: 'TIMEOUT' as ErrorCode,
            errorMessage: `Simulator command "${command}" timed out after ${timeoutMs}ms`,
          }),
        );
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (res) => {
          if (command === 'wait_update' && res.ok && child.connected)
            child.send({ type: 'accepted', id }, () => {});
          resolve(res as SimulatorActionResult<T>);
        },
        timer,
      });
      if (signal?.aborted) return cancel();
      signal?.addEventListener('abort', cancel, { once: true });
      child.send({ id, command, payload }, (err) => {
        if (!err || !this.pending.delete(id)) return;
        clearTimeout(timer);
        resolve({ ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: err.message });
      });
    });
  }

  async start(options: SimulatorStartOptions): Promise<SimulatorActionResult<SimulatorStatus>> {
    const res = await this.sendCommand<SimulatorStatus>(
      'start',
      {
        projectPath: options.projectPath,
        device: options.device,
        page: options.page,
        pageQuery: options.pageQuery,
        chromePath: options.chromePath,
        wait: options.wait,
      },
      options.timeoutMs ?? 60_000 + (options.wait?.timeoutMs ?? 0),
    );
    if (res.ok && res.data) {
      this.cachedStatus = res.data;
    } else {
      await this.stop();
    }
    return res;
  }

  async stop(): Promise<SimulatorActionResult<{ stopped: boolean }>> {
    const child = this.child;
    this.cachedStatus = { running: false };
    if (!child || child.exitCode !== null || child.killed) {
      this.child = undefined;
      return { ok: true, data: { stopped: true } };
    }

    if (child.connected) child.send({ type: 'shutdown' });
    await new Promise<void>((resolve) => {
      const force = setTimeout(() => {
        if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
        setTimeout(resolve, 500).unref();
      }, 4000);
      child.once('exit', () => {
        clearTimeout(force);
        resolve();
      });
    });
    if (this.child === child) this.child = undefined;
    return { ok: true, data: { stopped: true } };
  }

  async control(
    command: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<SimulatorActionResult> {
    if (!this.status().running)
      return { ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: 'Start simulator first' };
    const wait = payload.wait as { timeoutMs?: number };
    const res = await this.sendCommand(
      command,
      payload,
      command === 'batch_screenshot' && Array.isArray(payload.devices)
        ? 30000 + payload.devices.length * (20000 + (wait?.timeoutMs ?? 10000))
        : (command === 'set_device' || command === 'reset_device' ? 35000 : 20000) +
            (wait?.timeoutMs ?? 10000),
      signal,
    );
    if (res.ok && command === 'status') this.cachedStatus = res.data as SimulatorStatus;
    return res;
  }
  async reload(): Promise<SimulatorActionResult<{ reloaded: boolean }>> {
    if (!this.status().running) {
      return {
        ok: false,
        errorCode: 'SIMULATOR_NOT_RUNNING',
        errorMessage: 'Web 模拟器尚未启动，请先调用 ding_simulator(action: "start")',
      };
    }
    return this.sendCommand<{ reloaded: boolean }>('reload', {}, 20_000);
  }

  async snapshot(
    options: { maxElements?: number; includeAxTree?: boolean } = {},
  ): Promise<SimulatorActionResult<SimulatorSnapshot>> {
    if (!this.status().running) {
      return {
        ok: false,
        errorCode: 'SIMULATOR_NOT_RUNNING',
        errorMessage: 'Web 模拟器尚未启动，请先调用 ding_simulator(action: "start")',
      };
    }
    const res = await this.sendCommand<SimulatorSnapshot>(
      'snapshot',
      {
        maxElements: options.maxElements ?? 80,
        includeAxTree: options.includeAxTree ?? true,
      },
      20_000,
    );
    if (res.ok && res.data?.pageRoute) {
      this.cachedStatus.pageRoute = res.data.pageRoute;
    }
    return res;
  }

  async interact(options: SimulatorInteractOptions): Promise<SimulatorActionResult<SimulatorInteractResult>> {
    if (!this.status().running) {
      return {
        ok: false,
        errorCode: 'SIMULATOR_NOT_RUNNING',
        errorMessage: 'Web 模拟器尚未启动，请先调用 ding_simulator(action: "start")',
      };
    }
    return this.sendCommand<SimulatorInteractResult>(
      'interact',
      options as unknown as Record<string, unknown>,
      25000 + (options.wait?.timeoutMs ?? 0),
    );
  }

  async screenshot(
    options: { clipMode?: 'phone' | 'page' | 'full'; fullFrame?: boolean; savePath?: string } = {},
  ): Promise<SimulatorActionResult<SimulatorScreenshotResult>> {
    if (!this.status().running) {
      return {
        ok: false,
        errorCode: 'SIMULATOR_NOT_RUNNING',
        errorMessage: 'Web 模拟器尚未启动，请先调用 ding_simulator(action: "start")',
      };
    }
    const clipMode = options.clipMode ?? (options.fullFrame ? 'full' : 'phone');
    return this.sendCommand<SimulatorScreenshotResult>(
      'screenshot',
      {
        clipMode,
        fullFrame: clipMode === 'full',
        savePath: options.savePath,
      },
      20_000,
    );
  }
}
