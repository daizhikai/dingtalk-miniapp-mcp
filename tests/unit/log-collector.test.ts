import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { LogCollector } from '../../src/core/log-collector.js';
import { LogStore } from '../../src/core/log-store.js';

let collector: LogCollector | undefined;

function dispatchRequest(
  target: LogCollector,
  options: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve) => {
    const reqStream = Readable.from(options.body ? [Buffer.from(options.body, 'utf8')] : []);
    const req = Object.assign(reqStream, {
      method: options.method,
      url: options.url,
      headers: Object.fromEntries(
        Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
      ),
    });

    const respHeaders: Record<string, string> = {};
    let respBody = '';
    const res = {
      statusCode: 200,
      setHeader(name: string, value: string | number | readonly string[]) {
        respHeaders[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
        return this;
      },
      end(chunk?: string | Buffer) {
        if (chunk) respBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk;
        resolve({ status: this.statusCode, headers: respHeaders, body: respBody });
        return this;
      },
    };

    target.handleRequest(req, res as unknown as Parameters<LogCollector['handleRequest']>[1]);
  });
}

afterEach(async () => {
  if (collector) {
    await collector.stop();
    collector = undefined;
  }
});

describe('LogCollector', () => {
  it('binds loopback port idempotently and enforces X-Bridge-Token auth, 64KB limit, and redaction', async () => {
    const store = new LogStore(50);
    collector = new LogCollector(store);
    const info = await collector.start({ host: '127.0.0.1', port: 0 });
    expect(info.running).toBe(true);
    expect(info.port).toBeGreaterThan(0);

    // Idempotent start reuses existing server & token
    const second = await collector.start({ host: '127.0.0.1', port: 0 });
    expect(second.port).toBe(info.port);
    expect(second.sessionToken).toBe(info.sessionToken);

    // Health check & CORS preflight
    const health = await dispatchRequest(collector, { method: 'GET', url: '/health' });
    expect(health.status).toBe(200);
    const preflight = await dispatchRequest(collector, { method: 'OPTIONS', url: '/ingest' });
    expect(preflight.status).toBe(204);

    // Unauthorized request rejected
    const unauth = await dispatchRequest(collector, {
      method: 'POST',
      url: '/ingest',
      body: JSON.stringify({ level: 'error', message: 'should fail' }),
    });
    expect(unauth.status).toBe(401);

    // Oversize request rejected (> 64KB)
    const huge = await dispatchRequest(collector, {
      method: 'POST',
      url: '/ingest',
      headers: { 'X-Bridge-Token': info.sessionToken },
      body: JSON.stringify({ level: 'info', message: 'x'.repeat(70 * 1024) }),
    });
    expect(huge.status).toBe(413);

    // Invalid JSON rejected
    const badJson = await dispatchRequest(collector, {
      method: 'POST',
      url: '/ingest',
      headers: { 'X-Bridge-Token': info.sessionToken },
      body: '{not-json',
    });
    expect(badJson.status).toBe(400);

    // Valid request ingested and redacted
    const ok = await dispatchRequest(collector, {
      method: 'POST',
      url: '/ingest',
      headers: { 'X-Bridge-Token': info.sessionToken },
      body: JSON.stringify({
        level: 'error',
        category: 'console',
        message: 'runtime boom token=secret_abcd9999',
      }),
    });
    expect(ok.status).toBe(202);

    const queried = store.query({ source: 'runtime' });
    expect(queried.entries).toHaveLength(1);
    expect(queried.entries[0].message).not.toContain('secret_abcd9999');
    expect(collector.getStatus().receivedCount).toBe(1);
  });
});
