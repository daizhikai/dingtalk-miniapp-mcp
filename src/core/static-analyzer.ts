import fs from 'node:fs/promises';
import path from 'node:path';
import type { StaticAnalysisIssue, StaticAnalysisReport } from '../types.js';

const MAIN_PACKAGE_WARN_BYTES = 2 * 1024 * 1024;
const TOTAL_PACKAGE_WARN_BYTES = 8 * 1024 * 1024;
const IGNORED_DIRS = new Set(['node_modules', '.git', '.dingtalk-dev-mcp', 'dist']);

const WECHAT_AXML_PATTERNS: Array<{ regex: RegExp; hint: string }> = [
  { regex: /\bwx:(if|elif|else|for|for-item|for-index|key)\b/, hint: '钉钉/支付宝小程序应使用 a:if / a:for 等 a:* 指令' },
  { regex: /\bbind(tap|input|change|confirm|submit)\b/, hint: '钉钉/支付宝小程序事件应使用 onTap / onInput 等驼峰写法' },
  { regex: /\bcatch(tap|input|change)\b/, hint: '钉钉/支付宝小程序阻止冒泡事件应使用 catchTap 等驼峰写法' },
];

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readJsonFile(
  fullPath: string,
  relFile: string,
  issues: StaticAnalysisIssue[],
): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = await fs.readFile(fullPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      issues.push({
        severity: 'error',
        rule: 'invalid-json',
        file: relFile,
        message: `${relFile} 顶层必须是 JSON 对象`,
      });
      return undefined;
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    issues.push({
      severity: 'error',
      rule: 'invalid-json',
      file: relFile,
      message: `${relFile} JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`,
    });
    return undefined;
  }
}

async function scanAxmlPitfalls(
  fullPath: string,
  relFile: string,
  issues: StaticAnalysisIssue[],
): Promise<void> {
  const content = await fs.readFile(fullPath, 'utf8');
  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    for (const pattern of WECHAT_AXML_PATTERNS) {
      const match = line.match(pattern.regex);
      if (match) {
        issues.push({
          severity: 'warning',
          rule: 'wechat-axml-syntax',
          file: relFile,
          line: idx + 1,
          message: `检测到微信小程序语法 "${match[0]}"`,
          suggestion: pattern.hint,
        });
      }
    }
  }
}

async function calculateDirectorySize(
  dir: string,
  excludedRoots: Set<string> = new Set(),
): Promise<number> {
  let total = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (excludedRoots.has(full)) continue;
    if (entry.isDirectory()) {
      total += await calculateDirectorySize(full, excludedRoots);
    } else if (entry.isFile()) {
      const stat = await fs.stat(full);
      total += stat.size;
    }
  }
  return total;
}

function resolveComponentBasePath(
  projectPath: string,
  ownerJsonPath: string,
  compPath: string,
): string {
  if (compPath.startsWith('/')) {
    return path.join(projectPath, compPath.slice(1));
  }
  return path.resolve(path.dirname(ownerJsonPath), compPath);
}

export async function analyzeMiniAppProject(rawProjectPath: string): Promise<StaticAnalysisReport> {
  const projectPath = path.resolve(rawProjectPath);
  const issues: StaticAnalysisIssue[] = [];
  const discoveredComponents = new Set<string>();
  const checkedJsonFiles = new Set<string>();

  const projectExists = await exists(projectPath);
  if (!projectExists) {
    issues.push({
      severity: 'error',
      rule: 'project-not-found',
      file: '.',
      message: `项目目录不存在: ${projectPath}`,
    });
    return {
      projectPath,
      summary: {
        errorCount: 1,
        warningCount: 0,
        infoCount: 0,
        pageCount: 0,
        subPackageCount: 0,
        componentCount: 0,
        estimatedTotalBytes: 0,
        estimatedMainPackageBytes: 0,
        bridgeDetected: false,
      },
      issues,
    };
  }

  // 1. Root files check
  const appJsonPath = path.join(projectPath, 'app.json');
  const appJsPath = path.join(projectPath, 'app.js');
  const miniProjectPath = path.join(projectPath, 'mini.project.json');
  const dingConfigPath = path.join(projectPath, 'ding.config.json');

  if (!(await exists(appJsPath))) {
    issues.push({
      severity: 'error',
      rule: 'missing-root-file',
      file: 'app.js',
      message: '缺少项目入口文件 app.js',
    });
  }

  if (!(await exists(miniProjectPath))) {
    issues.push({
      severity: 'warning',
      rule: 'missing-mini-project-json',
      file: 'mini.project.json',
      message: '缺少 mini.project.json，可能影响 minidev/IDE 编译选项识别',
    });
  } else {
    await readJsonFile(miniProjectPath, 'mini.project.json', issues);
  }

  if (await exists(dingConfigPath)) {
    await readJsonFile(dingConfigPath, 'ding.config.json', issues);
  }

  let appJson: Record<string, unknown> | undefined;
  if (!(await exists(appJsonPath))) {
    issues.push({
      severity: 'error',
      rule: 'missing-root-file',
      file: 'app.json',
      message: '缺少项目配置文件 app.json',
    });
  } else {
    appJson = await readJsonFile(appJsonPath, 'app.json', issues);
  }

  // Helper to validate usingComponents recursively
  async function validateUsingComponents(ownerJsonFullPath: string, parsedJson: Record<string, unknown>): Promise<void> {
    if (checkedJsonFiles.has(ownerJsonFullPath)) return;
    checkedJsonFiles.add(ownerJsonFullPath);

    const using = parsedJson.usingComponents;
    if (!using || typeof using !== 'object' || Array.isArray(using)) return;

    const ownerRel = path.relative(projectPath, ownerJsonFullPath);
    for (const [tagName, target] of Object.entries(using as Record<string, unknown>)) {
      if (typeof target !== 'string' || !target.trim()) continue;
      // Ignore npm bare module imports (no leading '.' or '/')
      if (!target.startsWith('.') && !target.startsWith('/')) continue;

      const base = resolveComponentBasePath(projectPath, ownerJsonFullPath, target);
      const axml = `${base}.axml`;
      const js = `${base}.js`;
      const jsonFile = `${base}.json`;

      const hasAxml = await exists(axml);
      const hasJs = await exists(js);
      if (!hasAxml || !hasJs) {
        issues.push({
          severity: 'error',
          rule: 'missing-component',
          file: ownerRel,
          message: `组件 "${tagName}" 引用路径 "${target}" 缺失必要文件（需存在 .axml 与 .js）`,
          suggestion: `检查路径 ${path.relative(projectPath, base)}.{axml,js}`,
        });
        continue;
      }

      discoveredComponents.add(base);
      await scanAxmlPitfalls(axml, path.relative(projectPath, axml), issues);
      if (await exists(jsonFile)) {
        const compJson = await readJsonFile(jsonFile, path.relative(projectPath, jsonFile), issues);
        if (compJson) {
          await validateUsingComponents(jsonFile, compJson);
        }
      }
    }
  }

  // 2. Pages & subPackages validation
  const allPages: string[] = [];
  const subPackageRoots = new Set<string>();
  let subPackageCount = 0;

  if (appJson) {
    await validateUsingComponents(appJsonPath, appJson);

    if (Array.isArray(appJson.pages)) {
      for (const p of appJson.pages) {
        if (typeof p === 'string' && p.trim()) {
          allPages.push(p.trim());
        }
      }
    } else {
      issues.push({
        severity: 'error',
        rule: 'invalid-app-pages',
        file: 'app.json',
        message: 'app.json 缺少有效的 pages 数组',
      });
    }

    const rawSubs = appJson.subPackages ?? appJson.subpackages;
    if (Array.isArray(rawSubs)) {
      for (const sub of rawSubs) {
        if (!sub || typeof sub !== 'object') continue;
        const subObj = sub as Record<string, unknown>;
        const root = typeof subObj.root === 'string' ? subObj.root.trim().replace(/^\/|\/$/g, '') : '';
        if (!root) continue;
        subPackageCount += 1;
        subPackageRoots.add(path.join(projectPath, root));
        if (Array.isArray(subObj.pages)) {
          for (const sp of subObj.pages) {
            if (typeof sp === 'string' && sp.trim()) {
              allPages.push(`${root}/${sp.trim().replace(/^\//, '')}`);
            }
          }
        }
      }
    }

    // 3. tabBar check
    const tabBar = appJson.tabBar as Record<string, unknown> | undefined;
    if (tabBar && typeof tabBar === 'object') {
      if (Array.isArray(tabBar.list) && !Array.isArray(tabBar.items)) {
        issues.push({
          severity: 'warning',
          rule: 'wechat-tabbar-list',
          file: 'app.json',
          message: 'app.json 的 tabBar 使用了微信规范的 "list" 字段',
          suggestion: '钉钉/支付宝小程序应使用 "tabBar.items"（并配合 pagePath / name / icon / activeIcon）',
        });
      }
      if (Array.isArray(tabBar.items)) {
        for (const item of tabBar.items) {
          if (!item || typeof item !== 'object') continue;
          const it = item as Record<string, unknown>;
          if (typeof it.pagePath === 'string' && !allPages.includes(it.pagePath)) {
            issues.push({
              severity: 'error',
              rule: 'tabbar-page-missing',
              file: 'app.json',
              message: `tabBar.items 中的 pagePath "${it.pagePath}" 未在 pages 中注册`,
            });
          }
          for (const iconKey of ['icon', 'activeIcon'] as const) {
            const iconVal = it[iconKey];
            if (typeof iconVal === 'string' && iconVal.trim() && !/^https?:\/\//.test(iconVal)) {
              const iconFull = path.join(projectPath, iconVal.replace(/^\//, ''));
              if (!(await exists(iconFull))) {
                issues.push({
                  severity: 'error',
                  rule: 'tabbar-icon-missing',
                  file: 'app.json',
                  message: `tabBar.items 中的 ${iconKey} 图标文件不存在: ${iconVal}`,
                });
              }
            }
          }
        }
      }
    }
  }

  for (const page of allPages) {
    const base = path.join(projectPath, page);
    const axml = `${base}.axml`;
    const js = `${base}.js`;
    const acss = `${base}.acss`;
    const jsonFile = `${base}.json`;

    if (!(await exists(axml))) {
      issues.push({
        severity: 'error',
        rule: 'missing-page-file',
        file: `${page}.axml`,
        message: `页面 "${page}" 缺失模板文件 ${page}.axml`,
      });
    } else {
      await scanAxmlPitfalls(axml, `${page}.axml`, issues);
    }

    if (!(await exists(js))) {
      issues.push({
        severity: 'error',
        rule: 'missing-page-file',
        file: `${page}.js`,
        message: `页面 "${page}" 缺失逻辑文件 ${page}.js`,
      });
    }

    if (!(await exists(acss))) {
      issues.push({
        severity: 'warning',
        rule: 'missing-page-optional-file',
        file: `${page}.acss`,
        message: `页面 "${page}" 缺少样式文件 ${page}.acss`,
      });
    }

    if (!(await exists(jsonFile))) {
      issues.push({
        severity: 'warning',
        rule: 'missing-page-optional-file',
        file: `${page}.json`,
        message: `页面 "${page}" 缺少配置文件 ${page}.json`,
      });
    } else {
      const pageJson = await readJsonFile(jsonFile, `${page}.json`, issues);
      if (pageJson) {
        await validateUsingComponents(jsonFile, pageJson);
      }
    }
  }

  // 4. Bridge / dd-mock leftover detection
  const bridgeFile = path.join(projectPath, '.dingtalk-dev-mcp', 'log-bridge.js');
  const ddMockFile = path.join(projectPath, '.dingtalk-dev-mcp', 'dd-mock.js');
  let bridgeDetected = (await exists(bridgeFile)) || (await exists(ddMockFile));
  if (await exists(bridgeFile)) {
    issues.push({
      severity: 'info',
      rule: 'bridge-file-present',
      file: '.dingtalk-dev-mcp/log-bridge.js',
      message: '检测到开发态 Log Bridge 文件，上传发布前请先执行 ding_log_bridge(action: "cleanup")',
    });
  }
  if (await exists(ddMockFile)) {
    issues.push({
      severity: 'info',
      rule: 'dd-mock-file-present',
      file: '.dingtalk-dev-mcp/dd-mock.js',
      message: '检测到开发态 dd-mock.js 文件，上传发布前请先执行 ding_log_bridge(action: "cleanup")',
    });
  }
  if (await exists(appJsPath)) {
    const appJsContent = await fs.readFile(appJsPath, 'utf8');
    if (appJsContent.includes('log-bridge') || appJsContent.includes('dd-mock')) {
      bridgeDetected = true;
      issues.push({
        severity: 'info',
        rule: 'bridge-reference-in-appjs',
        file: 'app.js',
        message: 'app.js 中包含 log-bridge 或 dd-mock 引用，发版前请移除',
      });
    }
  }

  // 5. Package size estimation
  const estimatedTotalBytes = await calculateDirectorySize(projectPath);
  const estimatedMainPackageBytes = await calculateDirectorySize(projectPath, subPackageRoots);
  if (estimatedMainPackageBytes > MAIN_PACKAGE_WARN_BYTES) {
    issues.push({
      severity: 'warning',
      rule: 'main-package-oversize',
      file: '.',
      message: `主包估算体积约 ${(estimatedMainPackageBytes / 1024 / 1024).toFixed(2)} MB，超过 2MB 建议阈值`,
      suggestion: '考虑将非首屏页面拆入 subPackages 分包或压缩静态资源',
    });
  }
  if (estimatedTotalBytes > TOTAL_PACKAGE_WARN_BYTES) {
    issues.push({
      severity: 'warning',
      rule: 'total-package-oversize',
      file: '.',
      message: `项目估算总体积约 ${(estimatedTotalBytes / 1024 / 1024).toFixed(2)} MB，超过 8MB 建议阈值`,
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  return {
    projectPath,
    summary: {
      errorCount,
      warningCount,
      infoCount,
      pageCount: allPages.length,
      subPackageCount,
      componentCount: discoveredComponents.size,
      estimatedTotalBytes,
      estimatedMainPackageBytes,
      bridgeDetected,
    },
    issues,
  };
}
