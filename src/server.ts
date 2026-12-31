import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { IsolatedDingtalkAdapter } from './adapters/dingtalk-adapter.js';
import { DefaultEnvironmentProbe } from './adapters/env-probe.js';
import { IsolatedMinidevAdapter } from './adapters/minidev-adapter.js';
import type { DingtalkAdapter, EnvironmentProbe, MinidevAdapter } from './adapters/types.js';
import { LogBridgeManager } from './core/log-bridge.js';
import { LogCollector } from './core/log-collector.js';
import { LogStore } from './core/log-store.js';
import { SessionManager } from './core/session-manager.js';
import type { ToolContext } from './tools/context.js';
import { registerAllTools } from './tools/register-all.js';

export interface CreateServerDeps {
  envProbe?: EnvironmentProbe;
  minidev?: MinidevAdapter;
  dingtalk?: DingtalkAdapter;
  logStore?: LogStore;
}

export function createServer(deps: CreateServerDeps = {}): {
  server: McpServer;
  context: ToolContext;
  shutdown: () => Promise<void>;
} {
  const logStore = deps.logStore ?? new LogStore(2000);
  const envProbe = deps.envProbe ?? new DefaultEnvironmentProbe();
  const minidev = deps.minidev ?? new IsolatedMinidevAdapter(logStore);
  const dingtalk = deps.dingtalk ?? new IsolatedDingtalkAdapter(logStore);
  const logCollector = new LogCollector(logStore);
  const logBridge = new LogBridgeManager();
  const sessions = new SessionManager(minidev);

  const context: ToolContext = {
    envProbe,
    minidev,
    dingtalk,
    logStore,
    logCollector,
    logBridge,
    sessions,
  };

  const server = new McpServer({
    name: 'dingtalk-dev-mcp',
    version: '0.1.0',
  });

  registerAllTools(server, context);

  const shutdown = async () => {
    await Promise.allSettled([sessions.shutdownAll(), logCollector.stop()]);
  };

  return { server, context, shutdown };
}
