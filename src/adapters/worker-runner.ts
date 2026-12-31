import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import type { LogStore } from '../core/log-store.js';
import type { ErrorCode, LogSource } from '../types.js';
import type { WorkerToParentMessage } from '../workers/protocol.js';

export interface RunWorkerOptions {
  workerPath: string;
  command: string;
  payload: Record<string, unknown>;
  logStore: LogStore;
  logSource: LogSource;
  secrets?: string[];
  timeoutMs?: number;
  sessionId?: string;
}

export interface RunWorkerResult<T = unknown> {
  ok: boolean;
  data?: T;
  errorCode?: ErrorCode;
  errorMessage?: string;
  remediation?: string;
}

function attachLineReader(
  stream: NodeJS.ReadableStream | null,
  onLine: (line: string) => void,
): void {
  if (!stream) return;
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim().length > 0) onLine(line);
    }
  });
  stream.on('end', () => {
    if (buffer.trim().length > 0) onLine(buffer);
  });
}

export function runIsolatedWorkerTask<T = unknown>(
  options: RunWorkerOptions,
): Promise<RunWorkerResult<T>> {
  const {
    workerPath,
    command,
    payload,
    logStore,
    logSource,
    secrets = [],
    timeoutMs = 120_000,
    sessionId,
  } = options;

  return new Promise<RunWorkerResult<T>>((resolve) => {
    const id = crypto.randomUUID();
    let settled = false;

    const child = fork(workerPath, [], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      execArgv: [],
    });

    const finish = (result: RunWorkerResult<T>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null && !child.killed) {
        child.kill('SIGTERM');
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      if (child.exitCode === null && !child.killed) {
        child.kill('SIGKILL');
      }
      finish({
        ok: false,
        errorCode: 'TIMEOUT',
        errorMessage: `Worker command "${command}" timed out after ${timeoutMs}ms`,
        remediation: '检查网络连通性或适当调大 timeoutMs 重试',
      });
    }, timeoutMs);

    attachLineReader(child.stdout, (line) => {
      const level = /\b(error\[|SyntaxError:|Module build failed|build error)\b/i.test(line) ? 'error' : 'info';
      logStore.append({ source: logSource, level, message: line, sessionId }, secrets);
    });
    attachLineReader(child.stderr, (line) => {
      const isNodeNoise = /ExperimentalWarning:|--trace-warnings|DeprecationWarning:/i.test(line);
      const level = isNodeNoise ? 'debug' : /\b(error\[|SyntaxError:|Error:|Module build failed)\b/i.test(line) ? 'error' : 'warn';
      logStore.append({ source: logSource, level, message: line, sessionId }, secrets);
    });

    child.on('message', (rawMsg: unknown) => {
      const msg = rawMsg as WorkerToParentMessage;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'event') {
        logStore.append(
          { source: logSource, level: msg.level, message: msg.message, data: msg.data, sessionId },
          secrets,
        );
      } else if (msg.type === 'result') {
        finish({
          ok: msg.ok,
          data: msg.data as T | undefined,
          errorCode: msg.errorCode,
          errorMessage: msg.errorMessage,
          remediation: msg.remediation,
        });
      }
    });

    child.on('error', (err) => {
      finish({
        ok: false,
        errorCode: 'SDK_ERROR',
        errorMessage: `Failed to spawn worker: ${err.message}`,
      });
    });

    child.on('exit', (code) => {
      if (!settled) {
        finish({
          ok: false,
          errorCode: 'SDK_ERROR',
          errorMessage: `Worker exited unexpectedly with code ${code ?? 'unknown'}`,
        });
      }
    });

    child.send({ id, command, payload });
  });
}
