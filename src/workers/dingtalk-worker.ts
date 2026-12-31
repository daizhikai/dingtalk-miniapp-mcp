import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ParentToWorkerMessage, WorkerToParentMessage } from './protocol.js';

const execFileAsync = promisify(execFile);

interface DingtalkOpenSdkLike {
  setConfig: (cfg: { accessToken?: string; appKey?: string; appSecret?: string; host?: string }) => void;
  previewBuild?: (opts: {
    project: string;
    miniAppId: string;
    buildTarget: string;
    onProgressUpdate: (msg: { status?: string; data?: unknown }) => void;
  }) => Promise<string>;
  miniUpload?: (opts: {
    project: string;
    miniAppId: string;
    packageVersion?: string;
    onProgressUpdate: (msg: { status?: string; data?: unknown }) => void;
  }) => Promise<{ subApplicationType?: string; packageVersion?: string }>;
}

function send(msg: WorkerToParentMessage): void {
  if (typeof process.send === 'function') {
    process.send(msg);
  }
}

async function loadOpenSdk(): Promise<DingtalkOpenSdkLike | undefined> {
  try {
    const pkgName: string = 'dingtalk-miniapp-opensdk';
    const mod = (await import(pkgName)) as Record<string, unknown>;
    const candidate = (mod.sdk ??
      (mod.default as Record<string, unknown> | undefined)?.sdk ??
      mod.default ??
      mod) as DingtalkOpenSdkLike;
    if (candidate && typeof candidate.setConfig === 'function') {
      return candidate;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function configureSdk(sdk: DingtalkOpenSdkLike, payload: Record<string, unknown>): void {
  const token = typeof payload.token === 'string' && payload.token ? payload.token : undefined;
  const appKey = typeof payload.appKey === 'string' && payload.appKey ? payload.appKey : undefined;
  const appSecret = typeof payload.appSecret === 'string' && payload.appSecret ? payload.appSecret : undefined;

  if (appKey && appSecret) {
    sdk.setConfig({ appKey, appSecret });
  } else {
    sdk.setConfig({ accessToken: token });
  }
}

function buildSdkRemediation(message: string): string | undefined {
  if (/qyapi_alipay_eapp_base|subcode=60011/i.test(message)) {
    return '新版钉钉开放平台（/fe/ai）已不再对 appKey+appSecret 开放 qyapi_alipay_eapp_base 自助申请。建议改用 ding_project_open(projectPath, projectType: "dingtalk-biz") 在桌面「小程序开发者工具」中以开发者登录态预览/上传；或改传旧版开放平台持久 API Token。';
  }
  return undefined;
}

async function handlePreview(id: string, payload: Record<string, unknown>): Promise<void> {
  const projectPath = String(payload.projectPath);
  const miniAppId = String(payload.miniAppId);
  const token = typeof payload.token === 'string' ? payload.token : '';
  const debug = Boolean(payload.debug);

  const sdk = await loadOpenSdk();
  if (sdk && typeof sdk.previewBuild === 'function') {
    try {
      configureSdk(sdk, payload);
      const qrCodeUrl = await sdk.previewBuild({
        project: projectPath,
        miniAppId,
        buildTarget: debug ? 'RemoteX' : 'Preview',
        onProgressUpdate: (msg) => {
          send({
            id,
            type: 'event',
            level: 'info',
            message: `[dingtalk-opensdk preview] status=${msg?.status ?? 'unknown'}`,
            data: msg?.data,
          });
        },
      });
      send({
        id,
        type: 'result',
        ok: true,
        data: {
          debug,
          qrCodeUrl: typeof qrCodeUrl === 'string' && qrCodeUrl.length > 0 ? qrCodeUrl : undefined,
          rawSummary: `previewBuild finished (${debug ? 'RemoteX' : 'Preview'})`,
        },
      });
      return;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'SDK_ERROR',
        errorMessage,
        remediation: buildSdkRemediation(errorMessage),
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
    const urlMatch = stdout.match(/(?:https?|dingtalk):\/\/[^\s]+/);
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
  const token = typeof payload.token === 'string' ? payload.token : '';
  const version = typeof payload.version === 'string' ? payload.version : undefined;

  const sdk = await loadOpenSdk();
  if (sdk && typeof sdk.miniUpload === 'function') {
    try {
      configureSdk(sdk, payload);
      const res = await sdk.miniUpload({
        project: projectPath,
        miniAppId,
        ...(version ? { packageVersion: version } : {}),
        onProgressUpdate: (msg) => {
          send({
            id,
            type: 'event',
            level: 'info',
            message: `[dingtalk-opensdk upload] status=${msg?.status ?? 'unknown'}`,
            data: msg?.data,
          });
        },
      });
      send({
        id,
        type: 'result',
        ok: true,
        data: {
          version: res?.packageVersion ?? version,
          rawSummary: JSON.stringify(res ?? { ok: true }),
        },
      });
      return;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      send({
        id,
        type: 'result',
        ok: false,
        errorCode: 'SDK_ERROR',
        errorMessage,
        remediation: buildSdkRemediation(errorMessage),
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
