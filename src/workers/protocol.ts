import type { ErrorCode, LogLevel } from '../types.js';

export interface WorkerRequestMessage {
  id: string;
  command: string;
  payload: Record<string, unknown>;
}

export interface WorkerShutdownMessage {
  type: 'shutdown';
}

export type ParentToWorkerMessage = WorkerRequestMessage | WorkerShutdownMessage;

export interface WorkerEventMessage {
  id: string;
  type: 'event';
  compileContinuation?: boolean;
  buildEvent?: import('../core/build-progress.js').BuildEvent;
  network?: import('../core/network-store.js').Observation;
  level: LogLevel;
  message: string;
  data?: unknown;
}

export interface WorkerResultMessage {
  id: string;
  type: 'result';
  ok: boolean;
  data?: unknown;
  errorCode?: ErrorCode;
  errorMessage?: string;
  remediation?: string;
}

export type WorkerToParentMessage = WorkerEventMessage | WorkerResultMessage;
