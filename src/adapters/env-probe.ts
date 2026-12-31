import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import type { EnvironmentProbe, EnvProbeResult } from './types.js';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

const MAC_IDE_PATHS = [
  '/Applications/小程序开发者工具.app',
  '/Applications/支付宝小程序开发者工具.app',
  '/Applications/MiniProgramStudio.app',
];

const WIN_IDE_PATHS = [
  'C:\\Program Files\\小程序开发者工具\\小程序开发者工具.exe',
  'C:\\Program Files (x86)\\小程序开发者工具\\小程序开发者工具.exe',
];

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function runQuickCommand(cmd: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: 4000 });
    return stdout.trim();
  } catch {
    return undefined;
  }
}

function canResolvePackage(pkgName: string): boolean {
  try {
    require.resolve(pkgName);
    return true;
  } catch {
    return false;
  }
}

export class DefaultEnvironmentProbe implements EnvironmentProbe {
  async probe(): Promise<EnvProbeResult> {
    const candidates =
      process.platform === 'darwin'
        ? MAC_IDE_PATHS
        : process.platform === 'win32'
          ? WIN_IDE_PATHS
          : [];
    let idePath: string | undefined;
    for (const candidate of candidates) {
      if (await pathExists(candidate)) {
        idePath = candidate;
        break;
      }
    }

    let ideRunning = false;
    if (process.platform === 'darwin' || process.platform === 'linux') {
      const psOut = await runQuickCommand('ps', ['-ax', '-o', 'comm=']);
      if (psOut) {
        ideRunning = /小程序开发者工具|MiniProgramStudio/i.test(psOut);
      }
    }

    const [minidevCliVer, dingCliVer] = await Promise.all([
      runQuickCommand('minidev', ['-v']),
      runQuickCommand('ding', ['-v']),
    ]);

    const minidevPkg = canResolvePackage('minidev');
    const opensdkPkg = canResolvePackage('dingtalk-miniapp-opensdk');

    return {
      nodeVersion: process.version,
      platform: process.platform,
      ideInstalled: Boolean(idePath),
      idePath,
      ideRunning,
      minidevAvailable: minidevPkg || Boolean(minidevCliVer),
      minidevVersion: minidevCliVer,
      dingtalkOpenSdkAvailable: opensdkPkg,
      dingCliAvailable: Boolean(dingCliVer),
      dingCliVersion: dingCliVer,
    };
  }
}
