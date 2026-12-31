import type { DingtalkProjectType } from '../types.js';

export interface EnvProbeResult {
  nodeVersion: string;
  platform: NodeJS.Platform;
  ideInstalled: boolean;
  idePath?: string;
  ideRunning: boolean;
  minidevAvailable: boolean;
  minidevVersion?: string;
  dingtalkOpenSdkAvailable: boolean;
  dingtalkOpenSdkVersion?: string;
  dingCliAvailable: boolean;
  dingCliVersion?: string;
}

export interface EnvironmentProbe {
  probe(): Promise<EnvProbeResult>;
}

export interface CompileOptions {
  projectPath: string;
  output?: string;
  minify?: boolean;
  timeoutMs?: number;
}

export interface CompileResult {
  ok: boolean;
  outputPath?: string;
  errors?: string[];
  warnings?: string[];
  errorCode?: 'DEPENDENCY_MISSING' | 'BUILD_FAILED' | 'SDK_ERROR' | 'TIMEOUT';
  errorMessage?: string;
  remediation?: string;
}

export interface OpenIdeOptions {
  projectPath: string;
  projectType: DingtalkProjectType;
  lite?: boolean;
  appPath?: string;
}

export interface OpenIdeResult {
  ok: boolean;
  launchedVia?: 'minidev' | 'ding-cli';
  errorCode?: 'DEPENDENCY_MISSING' | 'SDK_ERROR' | 'TIMEOUT';
  errorMessage?: string;
  remediation?: string;
}

export interface DevSessionHandle {
  sessionId: string;
  projectPath: string;
  startedAt: string;
  getStatus(): { status: 'running' | 'stopped' | 'error'; lastBuildStatus: string };
  stop(): Promise<void>;
}

export interface MinidevAdapter {
  compile(options: CompileOptions): Promise<CompileResult>;
  openIde(options: OpenIdeOptions): Promise<OpenIdeResult>;
  startDevServer(projectPath: string, sessionId: string): Promise<DevSessionHandle>;
}

export interface PreviewOptions {
  projectPath: string;
  miniAppId: string;
  token?: string;
  appKey?: string;
  appSecret?: string;
  debug?: boolean;
  timeoutMs?: number;
}

export interface PreviewResult {
  ok: boolean;
  debug: boolean;
  qrCodeUrl?: string;
  qrCodeAscii?: string;
  qrCodeImagePath?: string;
  rawSummary?: string;
  errorCode?: 'DEPENDENCY_MISSING' | 'SDK_ERROR' | 'TIMEOUT';
  errorMessage?: string;
  remediation?: string;
}

export interface UploadOptions {
  projectPath: string;
  miniAppId: string;
  token?: string;
  appKey?: string;
  appSecret?: string;
  version?: string;
  desc?: string;
  timeoutMs?: number;
}

export interface UploadResult {
  ok: boolean;
  version?: string;
  rawSummary?: string;
  errorCode?: 'DEPENDENCY_MISSING' | 'SDK_ERROR' | 'TIMEOUT';
  errorMessage?: string;
  remediation?: string;
}

export interface DingtalkAdapter {
  preview(options: PreviewOptions): Promise<PreviewResult>;
  upload(options: UploadOptions): Promise<UploadResult>;
}
