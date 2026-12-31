import type { ErrorCode, ToolEnvelope } from '../types.js';
import { redactObject, redactText } from './redact.js';

export interface TextToolResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export function okResult<T>(
  tool: string,
  data: T,
  durationMs: number,
  secrets: string[] = [],
): TextToolResult {
  const envelope: ToolEnvelope<T> = {
    ok: true,
    data: redactObject(data, secrets),
    meta: { tool, durationMs: Math.max(0, Math.round(durationMs)) },
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(envelope, null, 2) }],
  };
}

export function errorResult(
  tool: string,
  code: ErrorCode,
  message: string,
  durationMs: number,
  options: { remediation?: string; details?: unknown } = {},
  secrets: string[] = [],
): TextToolResult {
  const envelope: ToolEnvelope = {
    ok: false,
    error: {
      code,
      message: redactText(message, secrets),
      ...(options.remediation ? { remediation: redactText(options.remediation, secrets) } : {}),
      ...(options.details !== undefined ? { details: redactObject(options.details, secrets) } : {}),
    },
    meta: { tool, durationMs: Math.max(0, Math.round(durationMs)) },
  };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(envelope, null, 2) }],
  };
}
