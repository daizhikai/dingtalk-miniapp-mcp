import { describe, expect, it } from 'vitest';
import { CdpClient, type CdpSocketLike } from '../../src/core/cdp-client.js';

class MockCdpSocket implements CdpSocketLike {
  sent: string[] = [];
  private listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  addEventListener(event: string, listener: (...args: unknown[]) => void): void {
    const arr = this.listeners.get(event) ?? [];
    arr.push(listener);
    this.listeners.set(event, arr);
  }

  emit(event: string, ...args: unknown[]): void {
    for (const fn of this.listeners.get(event) ?? []) {
      fn(...args);
    }
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.emit('close');
  }
}

describe('CdpClient', () => {
  it('matches JSON-RPC requests/responses, dispatches CDP events, and propagates errors', async () => {
    const sock = new MockCdpSocket();
    const client = new CdpClient('ws://127.0.0.1:9222/page/1', () => sock);
    const events: Record<string, unknown>[] = [];
    client.on('Runtime.consoleAPICalled', (p) => events.push(p));

    // Simulate WebSocket open
    sock.emit('open');

    const callPromise = client.send<{ frameTree: { id: string } }>('Page.getFrameTree', { foo: 1 });
    await Promise.resolve();
    const parsedReq = JSON.parse(sock.sent[0]) as { id: number; method: string; params: Record<string, unknown> };
    expect(parsedReq.method).toBe('Page.getFrameTree');
    expect(parsedReq.params).toEqual({ foo: 1 });

    // Deliver event + response
    sock.emit('message', {
      data: JSON.stringify({ method: 'Runtime.consoleAPICalled', params: { type: 'log' } }),
    });
    sock.emit('message', {
      data: JSON.stringify({ id: parsedReq.id, result: { frameTree: { id: 'F1' } } }),
    });

    const result = await callPromise;
    expect(result.frameTree.id).toBe('F1');
    expect(events).toEqual([{ type: 'log' }]);

    // Error response propagation
    const failPromise = client.send('DOM.badMethod');
    await Promise.resolve();
    const failReq = JSON.parse(sock.sent[1]) as { id: number };
    sock.emit('message', {
      data: JSON.stringify({ id: failReq.id, error: { code: -32601, message: 'Method not found' } }),
    });
    await expect(failPromise).rejects.toThrow('Method not found');

    client.close();
  });
});
