import type {
  DingtalkProjectType,
  ErrorCode,
  SimulatorElement,
  SimulatorScreenshotResult,
  SimulatorSnapshot,
  SimulatorStatus,
} from '../types.js';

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
  getStatus(): {
    status: 'running' | 'stopped' | 'error';
    update?: import('../core/build-progress.js').BuildStatus;
    lastBuildStatus: string;
  };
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

export interface SimulatorActionResult<T = unknown> {
  ok: boolean;
  data?: T;
  errorCode?: ErrorCode;
  errorMessage?: string;
  remediation?: string;
}

export interface SimulatorStartOptions {
  device?: import('../core/device.js').DeviceInput;
  wait?: import('../types.js').WaitCondition;
  projectPath: string;
  page?: string;
  pageQuery?: string;
  chromePath?: string;
  timeoutMs?: number;
}

export interface SimulatorInteractOptions {
  wait?: import('../types.js').WaitCondition;
  parent?: string;
  attributes?: Record<string, string>;
  action:
    | 'tap'
    | 'input'
    | 'clear'
    | 'scroll'
    | 'long_press'
    | 'swipe'
    | 'drag'
    | 'pull_refresh'
    | 'load_more'
    | 'hide_keyboard'
    | 'key';
  ref?: string;
  selector?: string;
  text?: string;
  value?: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  durationMs?: number;
  distance?: number;
  direction?: string;
  key?: string;
  deltaY?: number;
  waitAfterMs?: number;
  returnSnapshot?: boolean;
}

export interface SimulatorInteractResult {
  action: SimulatorInteractOptions['action'];
  dispatched?: boolean;
  matchedElement?: SimulatorElement;
  snapshot?: SimulatorSnapshot;
}

export interface SimulatorAdapter {
  start(options: SimulatorStartOptions): Promise<SimulatorActionResult<SimulatorStatus>>;
  stop(): Promise<SimulatorActionResult<{ stopped: boolean }>>;
  status(): SimulatorStatus;
  control?(command: string, payload: Record<string, unknown>, signal?: AbortSignal): Promise<SimulatorActionResult>;
  reload(): Promise<SimulatorActionResult<{ reloaded: boolean }>>;
  snapshot(options?: {
    maxElements?: number;
    includeAxTree?: boolean;
  }): Promise<SimulatorActionResult<SimulatorSnapshot>>;
  interact(options: SimulatorInteractOptions): Promise<SimulatorActionResult<SimulatorInteractResult>>;
  screenshot(options?: {
    clipMode?: 'phone' | 'page' | 'full';
    fullFrame?: boolean;
    savePath?: string;
  }): Promise<SimulatorActionResult<SimulatorScreenshotResult>>;
}
