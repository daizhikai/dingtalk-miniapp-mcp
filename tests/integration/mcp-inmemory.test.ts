import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { DingtalkAdapter, EnvironmentProbe, MinidevAdapter } from '../../src/adapters/types.js';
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
} {
  return {
    envProbe: {
      probe: async () => ({
        nodeVersion: process.version,
        platform: process.platform,
        ideInstalled: true,
        idePath: '/Applications/小程序开发者工具.app',
        ideRunning: false,
        minidevAvailable: true,
        minidevVersion: '1.8.0',
        dingtalkOpenSdkAvailable: true,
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
  };
}

function parseEnvelope(result: { content: unknown }): Record<string, unknown> {
  const arr = result.content as Array<{ type: string; text: string }>;
  return JSON.parse(arr[0].text) as Record<string, unknown>;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('MCP Server in-memory integration (all 8 tools)', () => {
  it('registers exactly 8 tools and completes full Phase 1 workflow including upload bridge guard', async () => {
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
        'ding_log_bridge',
        'ding_logs',
        'ding_project_analyze',
        'ding_project_open',
        'ding_release',
      ]);

      // 1. env_check
      const envRes = parseEnvelope(
        await client.callTool({ name: 'ding_env_check', arguments: { projectPath: projectDir } }),
      );
      expect(envRes.ok).toBe(true);

      // 2. project_analyze
      const analyzeRes = parseEnvelope(
        await client.callTool({ name: 'ding_project_analyze', arguments: { projectPath: projectDir } }),
      );
      expect(analyzeRes.ok).toBe(true);
      expect((analyzeRes.data as { summary: { errorCount: number } }).summary.errorCount).toBe(0);

      // 3. project_open
      const openRes = parseEnvelope(
        await client.callTool({ name: 'ding_project_open', arguments: { projectPath: projectDir } }),
      );
      expect(openRes.ok).toBe(true);

      // 4. compile
      const compileRes = parseEnvelope(
        await client.callTool({ name: 'ding_compile', arguments: { projectPath: projectDir } }),
      );
      expect(compileRes.ok).toBe(true);

      // 5. dev_server start -> status -> stop
      const devStart = parseEnvelope(
        await client.callTool({ name: 'ding_dev_server', arguments: { action: 'start', projectPath: projectDir } }),
      );
      expect(devStart.ok).toBe(true);
      const devStatus = parseEnvelope(
        await client.callTool({ name: 'ding_dev_server', arguments: { action: 'status' } }),
      );
      expect((devStatus.data as { sessions: unknown[] }).sessions).toHaveLength(1);
      const devStop = parseEnvelope(
        await client.callTool({ name: 'ding_dev_server', arguments: { action: 'stop', projectPath: projectDir } }),
      );
      expect(devStop.ok).toBe(true);

      // 6. log_bridge install before start fails with COLLECTOR_NOT_RUNNING
      const preInstall = await client.callTool({
        name: 'ding_log_bridge',
        arguments: { action: 'install_file', projectPath: projectDir },
      });
      expect(preInstall.isError).toBe(true);
      expect((parseEnvelope(preInstall).error as { code: string }).code).toBe('COLLECTOR_NOT_RUNNING');

      // start -> install -> upload blocked -> cleanup -> upload succeeds
      const colStart = parseEnvelope(
        await client.callTool({ name: 'ding_log_bridge', arguments: { action: 'start_collector' } }),
      );
      expect(colStart.ok).toBe(true);

      const bridgeInstall = parseEnvelope(
        await client.callTool({
          name: 'ding_log_bridge',
          arguments: { action: 'install_file', projectPath: projectDir },
        }),
      );
      expect(bridgeInstall.ok).toBe(true);

      // Release without credentials returns CREDENTIAL_MISSING
      const missingCred = await client.callTool({
        name: 'ding_release',
        arguments: { action: 'preview', projectPath: projectDir },
      });
      expect(missingCred.isError).toBe(true);
      expect((parseEnvelope(missingCred).error as { code: string }).code).toBe('CREDENTIAL_MISSING');

      // Upload blocked while bridge exists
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
      const blockedEnv = parseEnvelope(blockedUpload);
      expect((blockedEnv.error as { code: string }).code).toBe('BRIDGE_PRESENT_ON_UPLOAD');

      // Cleanup bridge
      const cleaned = parseEnvelope(
        await client.callTool({ name: 'ding_log_bridge', arguments: { action: 'cleanup', projectPath: projectDir } }),
      );
      expect(cleaned.ok).toBe(true);

      // Preview & Upload succeed
      const preview = parseEnvelope(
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
      );
      expect(preview.ok).toBe(true);

      const upload = parseEnvelope(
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
      );
      expect(upload.ok).toBe(true);

      // 7. logs get, analyze, clear
      const logsRes = parseEnvelope(
        await client.callTool({ name: 'ding_logs', arguments: { action: 'analyze' } }),
      );
      expect(logsRes.ok).toBe(true);
      const logsClear = parseEnvelope(
        await client.callTool({ name: 'ding_logs', arguments: { action: 'clear' } }),
      );
      expect(logsClear.ok).toBe(true);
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
      const compEnv = parseEnvelope(compFail);
      expect((compEnv.error as { code: string; remediation?: string }).code).toBe('DEPENDENCY_MISSING');
      expect((compEnv.error as { remediation?: string }).remediation).toContain('minidev');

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
