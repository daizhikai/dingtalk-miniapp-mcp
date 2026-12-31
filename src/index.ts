#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

async function main(): Promise<void> {
  const { server, shutdown } = createServer();
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  const cleanupAndExit = async (code: number) => {
    if (shuttingDown) return;
    shuttingDown = true;
    await shutdown();
    process.exit(code);
  };

  process.on('SIGINT', () => void cleanupAndExit(0));
  process.on('SIGTERM', () => void cleanupAndExit(0));
  process.stdin.on('end', () => void cleanupAndExit(0));
  process.stdin.on('close', () => void cleanupAndExit(0));

  await server.connect(transport);
}

main().catch((err) => {
  console.error('[dingtalk-miniapp-mcp] fatal startup error:', err);
  process.exit(1);
});
