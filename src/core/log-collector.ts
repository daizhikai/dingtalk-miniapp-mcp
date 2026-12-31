import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LogLevel } from '../types.js';
import { maskSecret } from '../utils/redact.js';
import type { LogStore } from './log-store.js';

const MAX_BODY_BYTES = 64 * 1024;
const VALID_LEVELS = new Set<LogLevel>(['debug', 'info', 'warn', 'error']);

export interface CollectorStartInfo {
  running: true;
  host: string;
  port: number;
  ingestUrl: string;
  healthUrl: string;
  sessionToken: string;
  sessionTokenMasked: string;
}

export interface CollectorStatus {
  running: boolean;
  host?: string;
  port?: number;
  ingestUrl?: string;
  sessionTokenMasked?: string;
  receivedCount: number;
}

export class LogCollector {
  private readonly logStore: LogStore;
  private server?: http.Server;
  private host?: string;
  private port?: number;
  private sessionToken?: string;
  private receivedCount = 0;

  constructor(logStore: LogStore) {
    this.logStore = logStore;
  }

  getActiveSession(): CollectorStartInfo | undefined {
    if (!this.server || !this.host || !this.port || !this.sessionToken) return undefined;
    const urlHost = this.host === '0.0.0.0' ? '127.0.0.1' : this.host;
    return {
      running: true,
      host: this.host,
      port: this.port,
      ingestUrl: `http://${urlHost}:${this.port}/ingest`,
      healthUrl: `http://${urlHost}:${this.port}/health`,
      sessionToken: this.sessionToken,
      sessionTokenMasked: maskSecret(this.sessionToken),
    };
  }

  getStatus(): CollectorStatus {
    const active = this.getActiveSession();
    if (!active) {
      return { running: false, receivedCount: this.receivedCount };
    }
    return {
      running: true,
      host: active.host,
      port: active.port,
      ingestUrl: active.ingestUrl,
      sessionTokenMasked: active.sessionTokenMasked,
      receivedCount: this.receivedCount,
    };
  }

  handleRequest(
    req: Pick<http.IncomingMessage, 'method' | 'url' | 'headers' | 'on'>,
    res: Pick<http.ServerResponse, 'statusCode' | 'setHeader' | 'end'>,
  ): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Bridge-Token');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method !== 'POST' || req.url !== '/ingest') {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }

    const activeToken = this.sessionToken;
    const providedToken = req.headers['x-bridge-token'];
    if (!activeToken || providedToken !== activeToken) {
      res.statusCode = 401;
      res.end('Unauthorized');
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk: Buffer | string) => {
      if (aborted) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_BODY_BYTES) {
        aborted = true;
        res.statusCode = 413;
        res.end('Payload Too Large');
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (aborted) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const rawLevel = typeof parsed.level === 'string' ? (parsed.level as LogLevel) : 'info';
        const level: LogLevel = VALID_LEVELS.has(rawLevel) ? rawLevel : 'info';
        const message =
          typeof parsed.message === 'string'
            ? parsed.message
            : JSON.stringify(parsed.message ?? '');

        this.logStore.append(
          {
            source: 'runtime',
            level,
            category: typeof parsed.category === 'string' ? parsed.category : 'runtime',
            message,
            data: parsed.data,
          },
          [activeToken],
        );
        this.receivedCount += 1;
        res.statusCode = 202;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ accepted: true }));
      } catch {
        res.statusCode = 400;
        res.end('Bad Request');
      }
    });
  }

  async start(options: { host?: string; port?: number } = {}): Promise<CollectorStartInfo> {
    const existing = this.getActiveSession();
    if (existing) {
      return existing;
    }

    const host = options.host ?? '127.0.0.1';
    const port = options.port ?? 0;
    const sessionToken = crypto.randomBytes(16).toString('hex');
    this.sessionToken = sessionToken;

    const server = http.createServer((req, res) => {
      this.handleRequest(req, res);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
    } catch (err) {
      this.sessionToken = undefined;
      throw err;
    }

    const address = server.address() as AddressInfo;
    this.server = server;
    this.host = host;
    this.port = address.port;

    return this.getActiveSession()!;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = undefined;
    this.host = undefined;
    this.port = undefined;
    this.sessionToken = undefined;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}
