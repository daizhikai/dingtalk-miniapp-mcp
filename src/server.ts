import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { IsolatedDingtalkAdapter } from './adapters/dingtalk-adapter.js';
import { DefaultEnvironmentProbe } from './adapters/env-probe.js';
import { IsolatedMinidevAdapter } from './adapters/minidev-adapter.js';
import { IsolatedSimulatorAdapter } from './adapters/simulator-adapter.js';
import type {
  DingtalkAdapter,
  EnvironmentProbe,
  MinidevAdapter,
  SimulatorAdapter,
} from './adapters/types.js';
import { LogBridgeManager } from './core/log-bridge.js';
import { LogCollector } from './core/log-collector.js';
import { NetworkStore } from './core/network-store.js';
import { LogStore } from './core/log-store.js';
import { SessionManager } from './core/session-manager.js';
import type { ToolContext } from './tools/context.js';
import { registerAllTools } from './tools/register-all.js';

export interface CreateServerDeps {
  envProbe?: EnvironmentProbe;
  minidev?: MinidevAdapter;
  dingtalk?: DingtalkAdapter;
  simulator?: SimulatorAdapter;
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
  const network = new NetworkStore(logStore);
  const simulator = deps.simulator ?? new IsolatedSimulatorAdapter(logStore, network);
  const logCollector = new LogCollector(logStore, network);
  const logBridge = new LogBridgeManager();
  const sessions = new SessionManager(minidev);

  let tail = Promise.resolve();
  const context: ToolContext = {
    serialize(work) {
      const result = tail.then(work);
      tail = result.then(
        () => {},
        () => {},
      );
      return result;
    },
    envProbe,
    minidev,
    dingtalk,
    simulator,
    logStore,
    network,
    logCollector,
    logBridge,
    sessions,
  };

  const server = new McpServer({
    name: 'dingtalk-miniapp-mcp',
    version: '0.3.1',
  });

  registerAllTools(server, context);

  const shutdown = async () => {
    await Promise.allSettled([sessions.shutdownAll(), simulator.stop(), logCollector.stop()]);
  };

  return { server, context, shutdown };
}
