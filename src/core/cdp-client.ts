import { AsyncLocalStorage } from 'node:async_hooks';

// Independent page probes may share one socket with interactive commands.
export const cdpCancellation = new AsyncLocalStorage<AbortSignal>();

export interface CdpSocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(event: 'open' | 'close', listener: () => void): void;
  addEventListener(event: 'error', listener: (err: unknown) => void): void;
  addEventListener(event: 'message', listener: (ev: { data: unknown }) => void): void;
}

export type CdpSocketFactory = (wsUrl: string) => CdpSocketLike;

interface PendingCall {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

function defaultSocketFactory(wsUrl: string): CdpSocketLike {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Global WebSocket is unavailable in this Node.js runtime (requires Node >= 22)');
  }
  return new globalThis.WebSocket(wsUrl) as unknown as CdpSocketLike;
}

export class CdpClient {
  private readonly socket: CdpSocketLike;
  private readonly ready: Promise<void>;
  private readonly pending = new Map<number, PendingCall>();
  private readonly listeners = new Map<string, Array<(params: Record<string, unknown>) => void>>();
  private nextId = 1;
  // The simulator serializes operations. Bound all CDP reads in one page wait.
  deadline?: number;
  private closed = false;

  constructor(wsUrl: string, factory: CdpSocketFactory = defaultSocketFactory) {
    this.socket = factory(wsUrl);
    this.ready = new Promise<void>((resolve, reject) => {
      this.socket.addEventListener('open', () => resolve());
      this.socket.addEventListener('error', (err) => {
        const error = err instanceof Error ? err : new Error(`CDP WebSocket error: ${String(err)}`);
        reject(error);
      });
    });

    this.socket.addEventListener('message', (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
        const call = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        clearTimeout(call.timer);
        if (msg.error && typeof msg.error === 'object') {
          const errObj = msg.error as { message?: string; code?: number };
          call.reject(new Error(errObj.message ?? `CDP error code ${errObj.code ?? 'unknown'}`));
        } else {
          call.resolve((msg.result as Record<string, unknown>) ?? {});
        }
        return;
      }

      if (typeof msg.method === 'string') {
        const handlers = this.listeners.get(msg.method);
        if (!handlers) return;
        const params = (msg.params as Record<string, unknown>) ?? {};
        for (const fn of handlers) {
          fn(params);
        }
      }
    });

    this.socket.addEventListener('close', () => {
      this.closed = true;
      for (const listener of this.listeners.get('disconnected') ?? []) listener({});
      for (const [id, call] of this.pending.entries()) {
        clearTimeout(call.timer);
        call.reject(new Error('CDP connection closed'));
        this.pending.delete(id);
      }
    });
  }

  on(method: string, listener: (params: Record<string, unknown>) => void): void {
    const arr = this.listeners.get(method) ?? [];
    arr.push(listener);
    this.listeners.set(method, arr);
  }

  async send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15_000,
  ): Promise<T> {
    if (this.closed) {
      throw new Error('CDP connection is already closed');
    }
    await this.ready;
    if (this.deadline !== undefined && !method.startsWith('Fetch.')) {
      timeoutMs = Math.min(timeoutMs, this.deadline - Date.now());
      if (timeoutMs <= 0) throw Error('Page wait deadline reached');
    }
    const signal = cdpCancellation.getStore();
    signal?.throwIfAborted();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const cancel = () => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        reject(Error('Cancelled'));
      };
      signal?.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        this.pending.delete(id);
        reject(new Error(`CDP command "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => {
          signal?.removeEventListener('abort', cancel);
          resolve(val as T);
        },
        reject: (err) => {
          signal?.removeEventListener('abort', cancel);
          reject(err);
        },
        timer,
      });

      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const [id, call] of this.pending.entries()) {
      clearTimeout(call.timer);
      call.reject(new Error('CDP client closed'));
      this.pending.delete(id);
    }
    try {
      this.socket.close();
    } catch {
      // ignore close errors
    }
  }
}
