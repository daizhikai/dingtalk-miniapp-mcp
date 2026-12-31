export type ErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_PROJECT'
  | 'DEPENDENCY_MISSING'
  | 'CREDENTIAL_MISSING'
  | 'BUILD_FAILED'
  | 'SDK_ERROR'
  | 'TIMEOUT'
  | 'COLLECTOR_NOT_RUNNING'
  | 'BRIDGE_CHECK_FAILED'
  | 'BRIDGE_PRESENT_ON_UPLOAD'
  | 'SIMULATOR_NOT_RUNNING'
  | 'STALE_REF'
  | 'AMBIGUOUS_ELEMENT'
  | 'NOT_ACTIONABLE'
  | 'ELEMENT_NOT_FOUND'
  | 'CHROME_NOT_FOUND';

export interface ToolErrorBody {
  code: ErrorCode;
  message: string;
  remediation?: string;
  details?: unknown;
}

export interface ToolEnvelope<T = unknown> {
  ok: boolean;
  data?: T;
  error?: ToolErrorBody;
  meta: {
    tool: string;
    durationMs: number;
  };
}

export type DingtalkProjectType =
  | 'dingtalk-biz'
  | 'dingtalk-biz-custom'
  | 'dingtalk-biz-isv'
  | 'dingtalk-biz-worktab-plugin'
  | 'dingtalk-personal';

export type LogSource = 'build' | 'runtime';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  requestId?: string;
  id: number;
  timestamp: string;
  source: LogSource;
  level: LogLevel;
  category?: string;
  message: string;
  data?: unknown;
  sessionId?: string;
}

export type AnalysisSeverity = 'error' | 'warning' | 'info';

export interface StaticAnalysisIssue {
  severity: AnalysisSeverity;
  rule: string;
  file: string;
  line?: number;
  message: string;
  suggestion?: string;
}

export interface StaticAnalysisReport {
  projectPath: string;
  summary: {
    errorCount: number;
    warningCount: number;
    infoCount: number;
    pageCount: number;
    subPackageCount: number;
    componentCount: number;
    estimatedTotalBytes: number;
    estimatedMainPackageBytes: number;
    bridgeDetected: boolean;
  };
  issues: StaticAnalysisIssue[];
}

export interface SimulatorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SimulatorElement {
  uncertainClip?: boolean;
  ref: string;
  role: string;
  tag: string;
  text?: string;
  placeholder?: string;
  value?: string;
  id?: string;
  className?: string;
  selector: string;
  rect: SimulatorRect;
}

export type MeasuredDevice = import('./core/device.js').Device & {
  viewport: SimulatorRect & { dpr: number; renderWidth: number; renderHeight: number };
};
export interface SimulatorSnapshot {
  device?: MeasuredDevice;
  mounted?: boolean;
  version?: string;
  pageRoute: string;
  textContent: string;
  elements: SimulatorElement[];
  axTree?: Array<{ role: string; name: string }>;
}

export interface WaitCondition {
  route?: string;
  selector?: string;
  text?: string;
  hidden?: boolean;
  timeoutMs?: number;
}
export interface SimulatorStatus {
  update?: import('./core/build-progress.js').BuildStatus;
  device?: MeasuredDevice;
  sessionId?: string;
  buildPhase?: 'compiling' | 'done' | 'error';
  ready?: boolean;
  buildOwner?: 'simulator';
  compiledAt?: string;
  rebuiltAt?: string;
  hmrAt?: string;
  buildError?: string;
  running: boolean;
  projectPath?: string;
  simulatorUrl?: string;
  pageRoute?: string;
  startedAt?: string;
  chromePath?: string;
}

export interface SimulatorScreenshotResult {
  device?: MeasuredDevice;
  pixelWidth?: number;
  pixelHeight?: number;
  filePath: string;
  bytes: number;
  clipped: boolean;
  base64: string;
  clip?: SimulatorRect;
}
