export type ErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_PROJECT'
  | 'DEPENDENCY_MISSING'
  | 'CREDENTIAL_MISSING'
  | 'BUILD_FAILED'
  | 'SDK_ERROR'
  | 'TIMEOUT'
  | 'COLLECTOR_NOT_RUNNING'
  | 'BRIDGE_PRESENT_ON_UPLOAD'
  | 'SIMULATOR_NOT_RUNNING'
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

export interface SimulatorSnapshot {
  pageRoute: string;
  textContent: string;
  elements: SimulatorElement[];
  axTree?: Array<{ role: string; name: string }>;
}

export interface SimulatorStatus {
  running: boolean;
  projectPath?: string;
  simulatorUrl?: string;
  pageRoute?: string;
  startedAt?: string;
  chromePath?: string;
}

export interface SimulatorScreenshotResult {
  filePath: string;
  bytes: number;
  clipped: boolean;
  base64: string;
  clip?: SimulatorRect;
}
