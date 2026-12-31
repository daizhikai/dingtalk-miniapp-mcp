import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  DingtalkAdapter,
  EnvironmentProbe,
  MinidevAdapter,
  SimulatorAdapter,
} from '../../src/adapters/types.js';
import { createServer } from '../../src/server.js';

const FIXTURE_DIR = path.resolve(process.cwd(), 'fixtures/sample-native-miniapp');
const tempDirs: string[] = [];

async function copyFixtureToTemp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-mcp-e2e-'));
  tempDirs.push(dir);
  await fs.cp(FIXTURE_DIR, dir, { recursive: true });
  return dir;
}

function createMockDeps(): {
  envProbe: EnvironmentProbe;
  minidev: MinidevAdapter;
  dingtalk: DingtalkAdapter;
  simulator: SimulatorAdapter;
} {
  let simRunning = false;
  let simProject: string | undefined;
  let cardText = 'Hello DingTalk MiniApp';

  return {
    envProbe: {
      probe: async () => ({
        nodeVersion: process.version,
        platform: process.platform,
        ideInstalled: true,
        idePath: '/Applications/小程序开发者工具.app',
        ideRunning: false,
        minidevAvailable: true,
        minidevVersion: '2.2.5',
        dingtalkOpenSdkAvailable: true,
        dingtalkOpenSdkVersion: '1.0.8',
        dingCliAvailable: false,
      }),
    },
    minidev: {
      compile: async ({ projectPath }) => ({ ok: true, outputPath: path.join(projectPath, 'dist') }),
      openIde: async () => ({ ok: true, launchedVia: 'minidev' }),
      startDevServer: async (projectPath, sessionId) => {
        let status: 'running' | 'stopped' = 'running';
        return {
          sessionId,
          projectPath,
          startedAt: new Date().toISOString(),
          getStatus: () => ({ status, lastBuildStatus: 'ready' }),
          stop: async () => {
            status = 'stopped';
          },
        };
      },
    },
    dingtalk: {
      preview: async ({ debug }) => ({
        ok: true,
        debug: Boolean(debug),
        qrCodeUrl: 'https://dingtalk.example/qr/preview-123',
      }),
      upload: async ({ version }) => ({
        ok: true,
        version: version ?? '0.0.1',
      }),
    },
    simulator: {
      start: async ({ projectPath }) => {
        simRunning = true;
        simProject = projectPath;
        return {
          ok: true,
          data: {
            running: true,
            projectPath,
            simulatorUrl: 'http://127.0.0.1:9001/',
            pageRoute: '/pages/index/index',
            startedAt: new Date().toISOString(),
          },
        };
      },
      stop: async () => {
        simRunning = false;
        simProject = undefined;
        return { ok: true, data: { stopped: true } };
      },
      status: () => ({
        running: simRunning,
        projectPath: simProject,
        pageRoute: simRunning ? '/pages/index/index' : undefined,
      }),
      reload: async () =>
        simRunning
          ? { ok: true, data: { reloaded: true } }
          : { ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: 'not running' },
      snapshot: async () =>
        simRunning
          ? {
              ok: true,
              data: {
                pageRoute: '/pages/index/index',
                textContent: cardText,
                elements: [
                  {
                    ref: 'e1',
                    role: 'view',
                    tag: 'div',
                    text: cardText,
                    selector: '.card',
                    rect: { x: 40, y: 150, width: 280, height: 48 },
                  },
                ],
                axTree: [{ role: 'StaticText', name: cardText }],
              },
            }
          : { ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: 'not running' },
      interact: async ({ action, selector, ref }) => {
        if (!simRunning) {
          return { ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: 'not running' };
        }
        if (action === 'tap' && (selector === '.card' || ref === 'e1')) {
          cardText = 'Clicked!';
          return {
            ok: true,
            data: {
              action: 'tap',
              matchedElement: {
                ref: 'e1',
                role: 'view',
                tag: 'div',
                text: 'Hello DingTalk MiniApp',
                selector: '.card',
                rect: { x: 40, y: 150, width: 280, height: 48 },
              },
              snapshot: {
                pageRoute: '/pages/index/index',
                textContent: cardText,
                elements: [
                  {
                    ref: 'e1',
                    role: 'view',
                    tag: 'div',
                    text: cardText,
                    selector: '.card',
                    rect: { x: 40, y: 150, width: 280, height: 48 },
                  },
                ],
              },
            },
          };
        }
        return { ok: false, errorCode: 'ELEMENT_NOT_FOUND', errorMessage: 'element not found' };
      },
      screenshot: async () =>
        simRunning
          ? {
              ok: true,
              data: {
                filePath: '/tmp/mock-shot.png',
                bytes: 68,
                clipped: true,
                base64:
                  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
              },
            }
          : { ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: 'not running' },
    },
  };
}

function parseEnvelope(result: { content: unknown }): Record<string, unknown> {
  const arr = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(arr[0].text ?? '{}') as Record<string, unknown>;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('MCP Server in-memory integration (all 14 tools)', () => {
  it('registers all 14 tools and completes Phase 1 + Phase 2 workflow including dd-mock upload guard', async () => {
    const projectDir = await copyFixtureToTemp();
    const { server, shutdown } = createServer(createMockDeps());
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'vitest-client', version: '1.0.0' });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name).sort();
      expect(names).toEqual([
        'ding_compile',
        'ding_dev_server',
        'ding_env_check',
        'ding_interact',
        'ding_log_bridge',
        'ding_logs',
        'ding_mock',
        'ding_network',
        'ding_project_analyze',
        'ding_project_open',
        'ding_release',
        'ding_scenario',
        'ding_simulator',
        'ding_snapshot',
      ]);

      // 1. env_check & analyze & open & compile & dev_server
      expect(
        parseEnvelope(await client.callTool({ name: 'ding_env_check', arguments: { projectPath: projectDir } })).ok,
      ).toBe(true);
      const analyzeRes = parseEnvelope(
        await client.callTool({ name: 'ding_project_analyze', arguments: { projectPath: projectDir } }),
      );
      expect((analyzeRes.data as { summary: { errorCount: number } }).summary.errorCount).toBe(0);
      expect(
        parseEnvelope(await client.callTool({ name: 'ding_project_open', arguments: { projectPath: projectDir } })).ok,
      ).toBe(true);
      expect(
        parseEnvelope(await client.callTool({ name: 'ding_compile', arguments: { projectPath: projectDir } })).ok,
      ).toBe(true);
      expect(
        parseEnvelope(
          await client.callTool({ name: 'ding_dev_server', arguments: { action: 'start', projectPath: projectDir } }),
        ).ok,
      ).toBe(true);
      expect(
        parseEnvelope(
          await client.callTool({ name: 'ding_dev_server', arguments: { action: 'stop', projectPath: projectDir } }),
        ).ok,
      ).toBe(true);

      // 2. Phase 2: simulator not running guard
      const snapBeforeStart = await client.callTool({ name: 'ding_snapshot', arguments: {} });
      expect(snapBeforeStart.isError).toBe(true);
      expect((parseEnvelope(snapBeforeStart).error as { code: string }).code).toBe('SIMULATOR_NOT_RUNNING');

      // Start simulator -> snapshot -> tap -> screenshot -> stop
      const simStart = parseEnvelope(
        await client.callTool({
          name: 'ding_simulator',
          arguments: { action: 'start', projectPath: projectDir },
        }),
      );
      expect(simStart.ok).toBe(true);

      const snap1 = parseEnvelope(await client.callTool({ name: 'ding_snapshot', arguments: {} }));
      expect(snap1.ok).toBe(true);
      expect((snap1.data as { textContent: string }).textContent).toBe('Hello DingTalk MiniApp');

      const tapRes = parseEnvelope(
        await client.callTool({ name: 'ding_interact', arguments: { action: 'tap', ref: 'e1' } }),
      );
      expect(tapRes.ok).toBe(true);
      expect((tapRes.data as { snapshot: { textContent: string } }).snapshot.textContent).toBe('Clicked!');

      const shotRes = await client.callTool({
        name: 'ding_simulator',
        arguments: { action: 'screenshot' },
      });
      const shotBlocks = shotRes.content as Array<{ type: string; mimeType?: string; data?: string }>;
      expect(shotBlocks).toHaveLength(2);
      expect(shotBlocks[1].type).toBe('image');
      expect(shotBlocks[1].mimeType).toBe('image/png');

      expect(
        parseEnvelope(await client.callTool({ name: 'ding_simulator', arguments: { action: 'stop' } })).ok,
      ).toBe(true);

      // 3. dd-mock install blocks upload until cleanup
      const ddMock = parseEnvelope(
        await client.callTool({
          name: 'ding_log_bridge',
          arguments: { action: 'install_dd_mock', projectPath: projectDir, authCode: 'code-123' },
        }),
      );
      expect(ddMock.ok).toBe(true);

      const blockedUpload = await client.callTool({
        name: 'ding_release',
        arguments: {
          action: 'upload',
          projectPath: projectDir,
          miniAppId: '500001',
          token: 'secret-tok-9999',
          version: '1.0.1',
        },
      });
      expect(blockedUpload.isError).toBe(true);
      expect((parseEnvelope(blockedUpload).error as { code: string }).code).toBe('BRIDGE_PRESENT_ON_UPLOAD');

      expect(
        parseEnvelope(
          await client.callTool({ name: 'ding_log_bridge', arguments: { action: 'cleanup', projectPath: projectDir } }),
        ).ok,
      ).toBe(true);

      // 4. preview & upload succeed after cleanup
      expect(
        parseEnvelope(
          await client.callTool({
            name: 'ding_release',
            arguments: {
              action: 'preview',
              projectPath: projectDir,
              miniAppId: '500001',
              token: 'secret-tok-9999',
              debug: true,
            },
          }),
        ).ok,
      ).toBe(true);
      expect(
        parseEnvelope(
          await client.callTool({
            name: 'ding_release',
            arguments: {
              action: 'upload',
              projectPath: projectDir,
              miniAppId: '500001',
              token: 'secret-tok-9999',
              version: '1.0.1',
            },
          }),
        ).ok,
      ).toBe(true);
    } finally {
      await client.close();
      await shutdown();
    }
  });

  it('returns DEPENDENCY_MISSING and redacts token on adapter failure', async () => {
    const projectDir = await copyFixtureToTemp();
    const deps = createMockDeps();
    deps.minidev.compile = async () => ({
      ok: false,
      errorCode: 'DEPENDENCY_MISSING',
      errorMessage: '未检测到 minidev CLI',
      remediation: 'npm i -g minidev',
    });
    deps.dingtalk.preview = async ({ token }) => ({
      ok: false,
      debug: false,
      errorCode: 'SDK_ERROR',
      errorMessage: `Upload gateway rejected --token ${token}`,
    });

    const { server, shutdown } = createServer(deps);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'vitest-err-client', version: '1.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const compFail = await client.callTool({
        name: 'ding_compile',
        arguments: { projectPath: projectDir },
      });
      expect(compFail.isError).toBe(true);
      expect((parseEnvelope(compFail).error as { code: string }).code).toBe('DEPENDENCY_MISSING');

      const previewFail = await client.callTool({
        name: 'ding_release',
        arguments: {
          action: 'preview',
          projectPath: projectDir,
          miniAppId: '500001',
          token: 'super-live-secret-5566',
        },
      });
      expect(previewFail.isError).toBe(true);
      const previewText = (previewFail.content as Array<{ type: string; text: string }>)[0].text;
      expect(previewText).not.toContain('super-live-secret-5566');
      expect(previewText).toContain('****5566');
    } finally {
      await client.close();
      await shutdown();
    }
  });
});
