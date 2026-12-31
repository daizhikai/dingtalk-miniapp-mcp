import type { ErrorCode, ToolEnvelope } from '../types.js';
import { stripAnsi } from './ansi.js';
import { redactObject, redactText } from './redact.js';

export type ToolContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface TextToolResult {
  [key: string]: unknown;
  content: ToolContentBlock[];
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

export function okImageResult<T>(
  tool: string,
  data: T,
  imageBase64: string,
  mimeType: string,
  durationMs: number,
  secrets: string[] = [],
): TextToolResult {
  const envelope: ToolEnvelope<T> = {
    ok: true,
    data: redactObject(data, secrets),
    meta: { tool, durationMs: Math.max(0, Math.round(durationMs)) },
  };
  return {
    content: [
      { type: 'text', text: JSON.stringify(envelope, null, 2) },
      { type: 'image', data: imageBase64, mimeType },
    ],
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
      message: redactText(stripAnsi(message), secrets),
      ...(options.remediation ? { remediation: redactText(stripAnsi(options.remediation), secrets) } : {}),
      ...(options.details !== undefined ? { details: redactObject(options.details, secrets) } : {}),
    },
    meta: { tool, durationMs: Math.max(0, Math.round(durationMs)) },
  };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(envelope, null, 2) }],
  };
}
