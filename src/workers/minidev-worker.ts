import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { ParentToWorkerMessage, WorkerToParentMessage } from './protocol.js';

const execFileAsync = promisify(execFile);
let activeDevChild: ChildProcess | undefined;

function send(msg: WorkerToParentMessage): void {
  if (typeof process.send === 'function') {
    process.send(msg);
  }
}

async function loadOptionalModule(pkgName: string): Promise<Record<string, unknown> | undefined> {
  try {
    const mod = (await import(pkgName)) as Record<string, unknown>;
    return (mod.minidev as Record<string, unknown>) ?? (mod.default as Record<string, unknown>) ?? mod;
  } catch {
    return undefined;
  }
}

async function handleBuild(id: string, payload: Record<string, unknown>): Promise<void> {
  const project = String(payload.projectPath);
  const output = typeof payload.output === 'string' ? payload.output : undefined;
  const minify = Boolean(payload.minify);

  const minidev = await loadOptionalModule('minidev');
  if (minidev && typeof minidev.build === 'function') {
    try {
      const result = await (minidev.build as (opts: Record<string, unknown>) => Promise<unknown>)({
        project,
        ...(output ? { output } : {}),
        minify,
      });
      send({ id, type: 'result', ok: true, data: { outputPath: output ?? `${project}/dist`, raw: result } });
      return;
    } catch (err) {
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'BUILD_FAILED',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  try {
    const args = ['build', '-p', project];
    if (output) args.push('--output', output);
    if (minify) args.push('--minify');
    const { stdout, stderr } = await execFileAsync('minidev', args, { maxBuffer: 10 * 1024 * 1024 });
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    send({ id, type: 'result', ok: true, data: { outputPath: output ?? `${project}/dist` } });
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    if (e.code === 'ENOENT') {
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'DEPENDENCY_MISSING',
        errorMessage: '未检测到 minidev SDK 或全局 minidev CLI',
        remediation: '执行 npm i -g minidev --registry=https://registry.npmmirror.com 后重试',
      });
      return;
    }
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: 'BUILD_FAILED',
      errorMessage: e.stderr || e.stdout || e.message,
    });
  }
}

async function handleOpenIde(id: string, payload: Record<string, unknown>): Promise<void> {
  const project = String(payload.projectPath);
  const projectType = String(payload.projectType ?? 'dingtalk-biz');
  const lite = Boolean(payload.lite);
  const appPath = typeof payload.appPath === 'string' ? payload.appPath : undefined;

  const args = ['ide', '-p', project, '--project-type', projectType];
  if (lite) args.push('--lite');
  if (appPath) args.push('--app-path', appPath);

  try {
    await execFileAsync('minidev', args, { timeout: 30_000 });
    send({ id, type: 'result', ok: true, data: { launchedVia: 'minidev' } });
    return;
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException;
    if (e.code !== 'ENOENT') {
      send({ id, type: 'result', ok: false, errorCode: 'SDK_ERROR', errorMessage: e.message });
      return;
    }
  }

  try {
    await execFileAsync('ding', ['dev', 'ide'], { cwd: project, timeout: 30_000 });
    send({ id, type: 'result', ok: true, data: { launchedVia: 'ding-cli' } });
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException;
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: e.code === 'ENOENT' ? 'DEPENDENCY_MISSING' : 'SDK_ERROR',
      errorMessage: e.code === 'ENOENT' ? '未检测到 minidev 或 ding CLI，无法自动唤起 IDE' : e.message,
      remediation: '安装 minidev（npm i -g minidev）并安装统一版「小程序开发者工具」',
    });
  }
}

function handleDevStart(id: string, payload: Record<string, unknown>): void {
  const project = String(payload.projectPath);
  const child = spawn('minidev', ['dev', '-p', project], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  activeDevChild = child;

  child.stdout?.on('data', (d: Buffer) => {
    const msg = d.toString('utf8').trim();
    if (msg) send({ id, type: 'event', level: 'info', message: msg });
  });
  child.stderr?.on('data', (d: Buffer) => {
    const msg = d.toString('utf8').trim();
    if (msg) send({ id, type: 'event', level: 'warn', message: msg });
  });
  child.on('error', (err: NodeJS.ErrnoException) => {
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: err.code === 'ENOENT' ? 'DEPENDENCY_MISSING' : 'SDK_ERROR',
      errorMessage: err.code === 'ENOENT' ? '未检测到 minidev CLI，无法启动 DevServer' : err.message,
      remediation: '执行 npm i -g minidev --registry=https://registry.npmmirror.com',
    });
  });
  child.on('spawn', () => {
    send({ id, type: 'result', ok: true, data: { started: true, pid: child.pid } });
  });
}

process.on('message', (raw: ParentToWorkerMessage) => {
  if ('type' in raw && raw.type === 'shutdown') {
    if (activeDevChild && !activeDevChild.killed) {
      activeDevChild.kill('SIGTERM');
    }
    process.exit(0);
  }
  if ('command' in raw) {
    if (raw.command === 'build') {
      void handleBuild(raw.id, raw.payload);
    } else if (raw.command === 'open_ide') {
      void handleOpenIde(raw.id, raw.payload);
    } else if (raw.command === 'dev_start') {
      handleDevStart(raw.id, raw.payload);
    }
  }
});
