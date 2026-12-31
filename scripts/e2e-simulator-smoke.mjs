import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const REPO = process.cwd();
const FIXTURE = path.resolve(REPO, 'fixtures/sample-native-miniapp');
const DIST_ENTRY = path.resolve(REPO, 'dist/index.js');

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-e2e-sim-'));
await fs.cp(FIXTURE, tmpDir, { recursive: true });
const shotPath = path.join(tmpDir, 'e2e-viewport.png');

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [DIST_ENTRY],
});
const client = new Client({ name: 'e2e-simulator-smoke', version: '1.0.0' });

function parseJson(res) {
  return JSON.parse(res.content[0].text);
}

try {
  await client.connect(transport);
  const listed = await client.listTools();
  assert.equal(listed.tools.length, 11, 'Expected 11 registered MCP tools');

  console.log('[E2E 1] Starting headless Web Simulator via ding_simulator...');
  const startEnv = parseJson(
    await client.callTool({
      name: 'ding_simulator',
      arguments: { action: 'start', projectPath: tmpDir },
    }),
  );
  assert.equal(startEnv.ok, true, `ding_simulator start failed: ${JSON.stringify(startEnv)}`);
  console.log('[E2E 1] Started:', startEnv.data.pageRoute, 'in', startEnv.meta.durationMs, 'ms');

  console.log('[E2E 2] Capturing semantic snapshot via ding_snapshot...');
  const snap1 = parseJson(await client.callTool({ name: 'ding_snapshot', arguments: {} }));
  assert.equal(snap1.ok, true);
  assert.ok(
    snap1.data.textContent.includes('Hello DingTalk MiniApp'),
    `Expected initial text in snapshot, got: ${snap1.data.textContent}`,
  );
  console.log('[E2E 2] Snapshot elements:', snap1.data.elements.length, 'text:', snap1.data.textContent);

  console.log('[E2E 3] Tapping .card via ding_interact...');
  const tapRes = parseJson(
    await client.callTool({
      name: 'ding_interact',
      arguments: { action: 'tap', selector: '.card', waitAfterMs: 600, returnSnapshot: true },
    }),
  );
  assert.equal(tapRes.ok, true, `ding_interact tap failed: ${JSON.stringify(tapRes)}`);
  assert.ok(
    tapRes.data.snapshot.textContent.includes('Clicked!'),
    `Expected "Clicked!" after tap, got: ${tapRes.data.snapshot.textContent}`,
  );
  console.log('[E2E 3] Verified DOM updated after tap:', tapRes.data.snapshot.textContent);

  console.log('[E2E 4] Taking clipped mobile viewport screenshot via ding_simulator...');
  const shotRaw = await client.callTool({
    name: 'ding_simulator',
    arguments: { action: 'screenshot', savePath: shotPath },
  });
  const shotEnv = parseJson(shotRaw);
  assert.equal(shotEnv.ok, true);
  assert.equal(shotEnv.data.clipped, true);
  assert.ok(shotEnv.data.bytes > 1000, 'Screenshot PNG should be non-empty');
  assert.equal(shotRaw.content[1]?.type, 'image');
  assert.equal(shotRaw.content[1]?.mimeType, 'image/png');
  console.log('[E2E 4] Clipped PNG saved:', shotEnv.data.bytes, 'bytes');

  console.log('[E2E 5] Stopping simulator cleanly...');
  const stopEnv = parseJson(
    await client.callTool({ name: 'ding_simulator', arguments: { action: 'stop' } }),
  );
  assert.equal(stopEnv.ok, true);
  console.log('[E2E] ALL PHASE 2 LIVE SIMULATOR CHECKS PASSED!');
} finally {
  await client.close().catch(() => {});
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}
