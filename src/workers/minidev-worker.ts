import { observeCompileStages } from '../core/build-progress.js';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { ParentToWorkerMessage, WorkerToParentMessage } from './protocol.js';

const execFileAsync = promisify(execFile);

const compileContinuation = observeCompileStages();

interface MinidevDevServerLike {
  on(event: string, listener: (...args: unknown[]) => void): void;
  stop(): Promise<void>;
}

interface MinidevApiLike {
  build?: (opts: Record<string, unknown>) => Promise<{ dist?: string; result?: Record<string, unknown> }>;
  dev?: (opts: Record<string, unknown>) => Promise<{ devServer?: MinidevDevServerLike; dist?: string }>;
  startIde?: (opts: Record<string, unknown>) => Promise<void>;
}

let activeDevChild: ChildProcess | undefined;
let activeDevServer: MinidevDevServerLike | undefined;

function send(msg: WorkerToParentMessage): void {
  if (typeof process.send === 'function') {
    process.send(msg);
  }
}

async function loadMinidevModule(): Promise<{ api?: MinidevApiLike; loadError?: string }> {
  try {
    const pkgName: string = 'minidev';
    const mod = (await import(pkgName)) as Record<string, unknown>;
    const root = (mod.default && typeof mod.default === 'object' ? (mod.default as Record<string, unknown>) : mod);
    const setSpinner = (mod.setSpinnerEnabled ?? root.setSpinnerEnabled) as
      | ((enabled: boolean) => void)
      | undefined;
    if (typeof setSpinner === 'function') {
      setSpinner(false);
    }
    const candidates = [mod.minidev, root.minidev, root.default, mod.default, mod];
    for (const c of candidates) {
      if (c && typeof c === 'object') {
        const api = c as MinidevApiLike;
        if (typeof api.build === 'function' || typeof api.dev === 'function') {
          return { api };
        }
      }
    }
    return {};
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException;
    if (e.code !== 'ERR_MODULE_NOT_FOUND' && e.code !== 'MODULE_NOT_FOUND') {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[minidev-worker] failed to load minidev module:', msg);
      return { loadError: msg };
    }
    return {};
  }
}

async function handleBuild(id: string, payload: Record<string, unknown>): Promise<void> {
  const project = String(payload.projectPath);
  const output = typeof payload.output === 'string' ? payload.output : undefined;
  const minify = Boolean(payload.minify);

  const { api: minidev, loadError } = await loadMinidevModule();
  if (minidev && typeof minidev.build === 'function') {
    try {
      const built = await minidev.build({
        project,
        ...(output ? { output } : {}),
        minify,
      });
      const resultObj = built?.result;
      const outPath =
        built?.dist ??
        (typeof resultObj?.outPath === 'string' ? resultObj.outPath : undefined) ??
        output ??
        `${project}/dist`;
      send({
        id,
        type: 'result',
        ok: true,
        data: {
          outputPath: outPath,
          size: typeof resultObj?.size === 'number' ? resultObj.size : undefined,
          tarFilePath: typeof resultObj?.tarFilePath === 'string' ? resultObj.tarFilePath : undefined,
        },
      });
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
        errorCode: loadError ? 'SDK_ERROR' : 'DEPENDENCY_MISSING',
        errorMessage: loadError
          ? `加载 minidev SDK 失败: ${loadError}`
          : '未检测到 minidev SDK 或全局 minidev CLI',
        remediation: loadError
          ? '检查 ~/.minidev 目录读写权限或 Node 版本兼容性'
          : '执行 npm i -g minidev --registry=https://registry.npmmirror.com 后重试',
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

  const { api: minidev } = await loadMinidevModule();
  if (minidev && typeof minidev.startIde === 'function') {
    try {
      await minidev.startIde({
        project,
        projectType,
        lite,
        ...(appPath ? { appPath } : {}),
      });
      send({ id, type: 'result', ok: true, data: { launchedVia: 'minidev' } });
      return;
    } catch (err) {
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'SDK_ERROR',
        errorMessage: err instanceof Error ? err.message : String(err),
        remediation: '确认本机已安装统一版「小程序开发者工具」，或通过 appPath 参数显式指定路径',
      });
      return;
    }
  }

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

async function handleDevStart(id: string, payload: Record<string, unknown>): Promise<void> {
  const project = String(payload.projectPath);

  const { api: minidev } = await loadMinidevModule();
  if (minidev && typeof minidev.dev === 'function') {
    try {
      const built = await minidev.dev({ project, hmr: true });
      const devServer = built?.devServer;
      if (devServer) {
        activeDevServer = devServer;
        for (const event of ['compile', 'hmr-compiling', 'done', 'hmr-done', 'error', 'hmr-error'] as const) {
          devServer.on(event, (result) => {
            const buildEvent = event === 'done' && (result as { success?: boolean })?.success === false
              ? 'error' : event;
            const labels: Record<typeof event, string> = {
              compile: 'compile started',
              'hmr-compiling': 'hmr started',
              done: 'compile done',
              'hmr-done': 'hmr done',
              error: 'error',
              'hmr-error': 'hmr-error',
            };
            send({
              id,
              type: 'event',
              buildEvent,
              compileContinuation: event === 'compile' && compileContinuation(),
              level: buildEvent.endsWith('error') ? 'error' : 'info',
              message: '[minidev dev] ' + labels[buildEvent],
            });
          });
        }
        devServer.on('log', (data: unknown) => {
          const line = String(data ?? '').trim();
          if (line) send({ id, type: 'event', level: 'info', message: line });
        });
        send({ id, type: 'result', ok: true, data: { started: true, dist: built.dist } });
        return;
      }
    } catch (err) {
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'SDK_ERROR',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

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
    void (async () => {
      if (activeDevServer) {
        try {
          await activeDevServer.stop();
        } catch {
          // ignore stop error on shutdown
        }
      }
      if (activeDevChild && !activeDevChild.killed) {
        activeDevChild.kill('SIGTERM');
      }
      process.exit(0);
    })();
    return;
  }
  if ('command' in raw) {
    if (raw.command === 'build') {
      void handleBuild(raw.id, raw.payload);
    } else if (raw.command === 'open_ide') {
      void handleOpenIde(raw.id, raw.payload);
    } else if (raw.command === 'dev_start') {
      void handleDevStart(raw.id, raw.payload);
    }
  }
});
