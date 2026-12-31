import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const FIXTURE_DIR = path.resolve(process.cwd(), 'fixtures/sample-native-miniapp');
const DIST_ENTRY = path.resolve(process.cwd(), 'dist/index.js');

async function ensureBuilt(): Promise<void> {
  try {
    await fs.access(DIST_ENTRY);
  } catch {
    const tscBin = path.resolve(process.cwd(), 'node_modules/typescript/bin/tsc');
    await execFileAsync(process.execPath, [tscBin]);
  }
}

describe('MCP stdio smoke test (compiled dist/index.js)', () => {
  it('communicates cleanly over stdio without stdout pollution', async () => {
    await ensureBuilt();

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [DIST_ENTRY],
    });
    const client = new Client({ name: 'stdio-smoke-client', version: '1.0.0' });

    await client.connect(transport);
    try {
      const listed = await client.listTools();
      expect(listed.tools).toHaveLength(14);

      const envRes = await client.callTool({
        name: 'ding_env_check',
        arguments: { projectPath: FIXTURE_DIR },
      });
      const envParsed = JSON.parse(
        (envRes.content as Array<{ type: string; text: string }>)[0].text,
      ) as { ok: boolean };
      expect(envParsed.ok).toBe(true);

      const res = await client.callTool({
        name: 'ding_project_analyze',
        arguments: { projectPath: FIXTURE_DIR },
      });
      const text = (res.content as Array<{ type: string; text: string }>)[0].text;
      const parsed = JSON.parse(text) as { ok: boolean; data: { summary: { errorCount: number } } };
      expect(parsed.ok).toBe(true);
      expect(parsed.data.summary.errorCount).toBe(0);
    } finally {
      await client.close();
    }
  });
});
