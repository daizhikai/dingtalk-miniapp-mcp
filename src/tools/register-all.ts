import { registerScenarioTool } from './scenario.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolContext } from './context.js';
import { registerCompileTool } from './compile.js';
import { registerDevServerTool } from './dev-server.js';
import { registerEnvCheckTool } from './env-check.js';
import { registerInteractTool } from './interact.js';
import { registerLogBridgeTool } from './log-bridge.js';
import { registerMockTool } from './mock.js';
import { registerNetworkTool } from './network.js';
import { registerLogsTool } from './logs.js';
import { registerProjectAnalyzeTool } from './project-analyze.js';
import { registerProjectOpenTool } from './project-open.js';
import { registerReleaseTool } from './release.js';
import { registerSimulatorTool } from './simulator.js';
import { registerSnapshotTool } from './snapshot.js';

export function registerAllTools(server: McpServer, ctx: ToolContext): void {
  registerEnvCheckTool(server, ctx);
  registerProjectAnalyzeTool(server);
  registerProjectOpenTool(server, ctx);
  registerCompileTool(server, ctx);
  registerDevServerTool(server, ctx);
  registerLogsTool(server, ctx);
  registerNetworkTool(server, ctx);
  registerMockTool(server, ctx);
  registerLogBridgeTool(server, ctx);
  registerReleaseTool(server, ctx);
  registerSimulatorTool(server, ctx);
  registerSnapshotTool(server, ctx);
  registerInteractTool(server, ctx);
  registerScenarioTool(server, ctx);
}
