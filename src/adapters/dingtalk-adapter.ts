import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LogStore } from '../core/log-store.js';
import type {
  DingtalkAdapter,
  PreviewOptions,
  PreviewResult,
  UploadOptions,
  UploadResult,
} from './types.js';
import { runIsolatedWorkerTask } from './worker-runner.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.resolve(THIS_DIR, '../workers/dingtalk-worker.js');

export class IsolatedDingtalkAdapter implements DingtalkAdapter {
  private readonly logStore: LogStore;

  constructor(logStore: LogStore) {
    this.logStore = logStore;
  }

  async preview(options: PreviewOptions): Promise<PreviewResult> {
    const secrets = [options.token, options.appSecret].filter((s): s is string => Boolean(s));
    const res = await runIsolatedWorkerTask<Partial<PreviewResult>>({
      workerPath: WORKER_PATH,
      command: 'preview',
      payload: {
        projectPath: options.projectPath,
        miniAppId: options.miniAppId,
        token: options.token,
        appKey: options.appKey,
        appSecret: options.appSecret,
        debug: options.debug ?? false,
      },
      logStore: this.logStore,
      logSource: 'build',
      secrets,
      timeoutMs: options.timeoutMs ?? 180_000,
    });

    if (!res.ok) {
      return {
        ok: false,
        debug: options.debug ?? false,
        errorCode: (res.errorCode as PreviewResult['errorCode']) ?? 'SDK_ERROR',
        errorMessage: res.errorMessage,
        remediation: res.remediation,
      };
    }

    return {
      ok: true,
      debug: options.debug ?? false,
      qrCodeUrl: res.data?.qrCodeUrl,
      qrCodeAscii: res.data?.qrCodeAscii,
      qrCodeImagePath: res.data?.qrCodeImagePath,
      rawSummary: res.data?.rawSummary,
    };
  }

  async upload(options: UploadOptions): Promise<UploadResult> {
    const secrets = [options.token, options.appSecret].filter((s): s is string => Boolean(s));
    const res = await runIsolatedWorkerTask<Partial<UploadResult>>({
      workerPath: WORKER_PATH,
      command: 'upload',
      payload: {
        projectPath: options.projectPath,
        miniAppId: options.miniAppId,
        token: options.token,
        appKey: options.appKey,
        appSecret: options.appSecret,
        version: options.version,
        desc: options.desc,
      },
      logStore: this.logStore,
      logSource: 'build',
      secrets,
      timeoutMs: options.timeoutMs ?? 180_000,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorCode: (res.errorCode as UploadResult['errorCode']) ?? 'SDK_ERROR',
        errorMessage: res.errorMessage,
        remediation: res.remediation,
      };
    }

    return {
      ok: true,
      version: res.data?.version ?? options.version,
      rawSummary: res.data?.rawSummary,
    };
  }
}
