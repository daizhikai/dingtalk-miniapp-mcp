import type {
  DingtalkAdapter,
  EnvironmentProbe,
  MinidevAdapter,
  SimulatorAdapter,
} from '../adapters/types.js';
import type { LogBridgeManager } from '../core/log-bridge.js';
import type { LogCollector } from '../core/log-collector.js';
import type { LogStore } from '../core/log-store.js';
import type { SessionManager } from '../core/session-manager.js';

export interface ToolContext {
  network: import('../core/network-store.js').NetworkStore;
  serialize<T>(work: () => Promise<T>): Promise<T>;
  envProbe: EnvironmentProbe;
  minidev: MinidevAdapter;
  dingtalk: DingtalkAdapter;
  simulator: SimulatorAdapter;
  logStore: LogStore;
  logCollector: LogCollector;
  logBridge: LogBridgeManager;
  sessions: SessionManager;
}
