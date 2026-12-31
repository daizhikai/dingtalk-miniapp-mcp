import { channel } from 'node:diagnostics_channel';
import type { ChildProcess } from 'node:child_process';
import { CdpClient } from '../core/cdp-client.js';

// minidev renders in Chrome but runs my.* in its own rw_host Node child.
// Pair its inherited stderr announcement with the actual child PID before use.
let host: ChildProcess | undefined;
let endpoint: string | undefined;
channel('child_process').subscribe((message) => {
  const child = (message as { process: ChildProcess }).process;
  child.once('spawn', () => {
    if (
      child.spawnargs.some(
        (arg) => arg.endsWith('/minidev/lib/rw_host.js') || arg.endsWith('\\minidev\\lib\\rw_host.js'),
      )
    ) {
      disconnect();
      host = child;
    }
  });
});
export function setEndpoint(url: string) {
  if (/^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+$/.test(url) && endpoint !== url) {
    disconnect();
    endpoint = url;
  }
}
export function stopRuntime() {
  disconnect();
  if (host?.exitCode === null && !host.signalCode && !host.killed) host.kill();
  host = undefined;
  endpoint = undefined;
}
let connection: CdpClient | undefined;
let ready: Promise<void> | undefined;
const contexts = new Set<number>();
let appContext: number | undefined;
let onConsole: ((type: string, message: string) => void) | undefined;
export function observeConsole(fn: (type: string, message: string) => void) {
  onConsole = fn;
}
function disconnect() {
  const previous = connection;
  connection = undefined;
  ready = undefined;
  appContext = undefined;
  contexts.clear();
  previous?.close();
}
export async function withLogic<T>(
  run: (evaluate: (expression: string) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  if (!endpoint || !host?.pid || host.exitCode !== null || host.signalCode || host.killed)
    throw Error('minidev logic worker unavailable');
  const client = connection ?? new CdpClient(endpoint);
  const evaluate = async (expression: string, contextId?: number) => {
    const reply = await client.send<{ result: { value?: unknown }; exceptionDetails?: unknown }>(
      'Runtime.evaluate',
      { contextId, expression, returnByValue: true },
      2500,
    );
    if (reply.exceptionDetails) throw Error('Miniapp runtime evaluation failed');
    return reply.result.value;
  };
  if (!connection) {
    connection = client;
    client.on('Runtime.executionContextCreated', (p) => {
      if (connection === client) contexts.add((p.context as { id: number }).id);
    });
    client.on('Runtime.executionContextDestroyed', (p) => {
      if (connection === client) contexts.delete(Number(p.executionContextId));
    });
    client.on('Runtime.consoleAPICalled', (p) => {
      if (connection !== client || !appContext || p.executionContextId !== appContext) return;
      const first = Array.isArray(p.args) ? p.args[0] : undefined;
      onConsole?.(String(p.type), typeof first?.value === 'string' ? first.value : '');
    });
    client.on('Runtime.exceptionThrown', (p) => {
      const details = p.exceptionDetails as {
        executionContextId?: number;
        exception?: { className?: string };
      };
      if (connection === client && appContext && details.executionContextId === appContext)
        onConsole?.('error', details.exception?.className || 'Error');
    });
    client.on('disconnected', () => {
      if (connection === client) disconnect();
    });
    ready = (async () => {
      await client.send('Runtime.enable', {}, 2500);
      if ((await evaluate('process.pid')) !== host?.pid) throw Error('Unexpected minidev worker');
    })();
  }
  try {
    await ready;
  } catch (error) {
    if (connection === client) disconnect();
    throw error;
  }
  for (const id of [...contexts].reverse()) {
    if (!(await evaluate('typeof getCurrentPages==="function" && typeof my==="object"', id))) continue;
    appContext = id;
    return run((expression) => evaluate(expression, id));
  }
  throw Error('No active miniapp logic context');
}
export async function runtimePages(command: string, url?: string) {
  return withLogic(async (evaluate) => {
    const pages = (await evaluate('getCurrentPages().map(p=>p.route||p.__route__)')) as string[];
    if (command === 'navigate') await evaluate('void my.navigateTo({url:' + JSON.stringify(url) + '})');
    if (command === 'back') {
      if (pages.length < 2) throw Error('Already at root page');
      await evaluate('void my.navigateBack({delta:1})');
    }
    return pages;
  });
}
