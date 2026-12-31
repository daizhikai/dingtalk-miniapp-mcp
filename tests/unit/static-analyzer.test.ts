import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeMiniAppProject } from '../../src/core/static-analyzer.js';

const FIXTURE_DIR = path.resolve(process.cwd(), 'fixtures/sample-native-miniapp');
const tempDirs: string[] = [];

async function createTempMiniApp(files: Record<string, string>): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-static-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('analyzeMiniAppProject', () => {
  it('passes cleanly with zero errors and zero warnings on the sample fixture', async () => {
    const report = await analyzeMiniAppProject(FIXTURE_DIR);
    expect(report.summary.errorCount).toBe(0);
    expect(report.summary.warningCount).toBe(0);
    expect(report.summary.pageCount).toBe(1);
    expect(report.summary.componentCount).toBe(1);
    expect(report.summary.bridgeDetected).toBe(false);
  });

  it('detects missing page files, dangling components, WeChat syntax pitfalls, and bridge leftovers', async () => {
    const dir = await createTempMiniApp({
      'app.json': JSON.stringify({
        pages: ['pages/index/index', 'pages/missing/index'],
        tabBar: {
          list: [{ pagePath: 'pages/index/index' }],
        },
        subPackages: [
          {
            root: 'pkgA',
            pages: ['detail/index'],
          },
        ],
      }),
      'app.js': `require('./.dingtalk-dev-mcp/log-bridge');\nApp({});`,
      '.dingtalk-dev-mcp/log-bridge.js': '// bridge',
      'pages/index/index.axml': '<view wx:if="{{ok}}" bindtap="go">Hi</view>',
      'pages/index/index.js': 'Page({});',
      'pages/index/index.json': JSON.stringify({
        usingComponents: {
          'ghost-btn': '/components/ghost-btn/index',
        },
      }),
      'pkgA/detail/index.axml': '<view>detail</view>',
      'pkgA/detail/index.js': 'Page({});',
      'pkgA/detail/index.acss': '',
      'pkgA/detail/index.json': '{}',
    });

    const report = await analyzeMiniAppProject(dir);
    const rules = report.issues.map((i) => i.rule);

    expect(report.summary.errorCount).toBeGreaterThanOrEqual(3);
    expect(rules).toContain('missing-page-file');
    expect(rules).toContain('missing-component');
    expect(rules).toContain('wechat-tabbar-list');
    expect(rules).toContain('wechat-axml-syntax');
    expect(rules).toContain('bridge-file-present');
    expect(report.summary.bridgeDetected).toBe(true);
    expect(report.summary.subPackageCount).toBe(1);
  });

  it('reports invalid JSON in app.json', async () => {
    const dir = await createTempMiniApp({
      'app.json': '{ bad json',
      'app.js': 'App({});',
    });
    const report = await analyzeMiniAppProject(dir);
    expect(report.issues.some((i) => i.rule === 'invalid-json' && i.file === 'app.json')).toBe(true);
  });
});
