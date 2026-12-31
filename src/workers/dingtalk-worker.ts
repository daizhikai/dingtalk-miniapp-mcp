import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ParentToWorkerMessage, WorkerToParentMessage } from './protocol.js';

const execFileAsync = promisify(execFile);

function send(msg: WorkerToParentMessage): void {
  if (typeof process.send === 'function') {
    process.send(msg);
  }
}

async function loadOptionalModule(pkgName: string): Promise<Record<string, unknown> | undefined> {
  try {
    const mod = (await import(pkgName)) as Record<string, unknown>;
    return (mod.default as Record<string, unknown>) ?? mod;
  } catch {
    return undefined;
  }
}

async function handlePreview(id: string, payload: Record<string, unknown>): Promise<void> {
  const projectPath = String(payload.projectPath);
  const miniAppId = String(payload.miniAppId);
  const token = String(payload.token);
  const debug = Boolean(payload.debug);

  const sdk = await loadOptionalModule('dingtalk-miniapp-opensdk');
  if (sdk) {
    try {
      if (typeof sdk.setConfig === 'function') {
        (sdk.setConfig as (cfg: Record<string, unknown>) => void)({ appKey: miniAppId, appid: miniAppId, token });
      }
      const previewFn = (sdk.preview ?? sdk.miniPreview) as
        | ((opts: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>)
        | undefined;
      if (typeof previewFn === 'function') {
        const res = await previewFn({
          project: projectPath,
          projectPath,
          miniAppId,
          appid: miniAppId,
          token,
          debug,
        });
        send({
          id,
          type: 'result',
          ok: true,
          data: {
            debug,
            qrCodeUrl: typeof res?.qrCodeUrl === 'string' ? res.qrCodeUrl : undefined,
            rawSummary: JSON.stringify(res ?? { ok: true }),
          },
        });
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

  try {
    const args = ['preview', '--miniAppId', miniAppId, '--token', token, '--cwd', projectPath];
    if (debug) args.push('--debug');
    const { stdout, stderr } = await execFileAsync('ding', args, { maxBuffer: 10 * 1024 * 1024 });
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    const urlMatch = stdout.match(/https?:\/\/[^\s]+/);
    send({
      id,
      type: 'result',
      ok: true,
      data: {
        debug,
        qrCodeUrl: urlMatch?.[0],
        rawSummary: stdout.slice(-1000),
      },
    });
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: e.code === 'ENOENT' ? 'DEPENDENCY_MISSING' : 'SDK_ERROR',
      errorMessage:
        e.code === 'ENOENT'
          ? '未检测到 dingtalk-miniapp-opensdk 或全局 ding CLI'
          : e.stderr || e.message,
      remediation: '执行 npm i dingtalk-miniapp-opensdk 或 npm i -g dingtalk-design-cli 后重试',
    });
  }
}

async function handleUpload(id: string, payload: Record<string, unknown>): Promise<void> {
  const projectPath = String(payload.projectPath);
  const miniAppId = String(payload.miniAppId);
  const token = String(payload.token);
  const version = typeof payload.version === 'string' ? payload.version : undefined;
  const desc = typeof payload.desc === 'string' ? payload.desc : undefined;

  const sdk = await loadOptionalModule('dingtalk-miniapp-opensdk');
  if (sdk) {
    try {
      if (typeof sdk.setConfig === 'function') {
        (sdk.setConfig as (cfg: Record<string, unknown>) => void)({ appKey: miniAppId, appid: miniAppId, token });
      }
      const uploadFn = (sdk.miniUpload ?? sdk.upload) as
        | ((opts: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>)
        | undefined;
      if (typeof uploadFn === 'function') {
        const res = await uploadFn({
          project: projectPath,
          projectPath,
          miniAppId,
          appid: miniAppId,
          token,
          ...(version ? { version } : {}),
          ...(desc ? { desc } : {}),
        });
        send({
          id,
          type: 'result',
          ok: true,
          data: {
            version: typeof res?.version === 'string' ? res.version : version,
            rawSummary: JSON.stringify(res ?? { ok: true }),
          },
        });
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

  try {
    const args = ['upload', '--miniAppId', miniAppId, '--token', token, '--cwd', projectPath];
    const { stdout, stderr } = await execFileAsync('ding', args, { maxBuffer: 10 * 1024 * 1024 });
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    send({
      id,
      type: 'result',
      ok: true,
      data: { version, rawSummary: stdout.slice(-1000) },
    });
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: e.code === 'ENOENT' ? 'DEPENDENCY_MISSING' : 'SDK_ERROR',
      errorMessage:
        e.code === 'ENOENT'
          ? '未检测到 dingtalk-miniapp-opensdk 或全局 ding CLI'
          : e.stderr || e.message,
      remediation: '执行 npm i dingtalk-miniapp-opensdk 或 npm i -g dingtalk-design-cli 后重试',
    });
  }
}

process.on('message', (raw: ParentToWorkerMessage) => {
  if ('type' in raw && raw.type === 'shutdown') {
    process.exit(0);
  }
  if ('command' in raw) {
    if (raw.command === 'preview') {
      void handlePreview(raw.id, raw.payload);
    } else if (raw.command === 'upload') {
      void handleUpload(raw.id, raw.payload);
    }
  }
});
