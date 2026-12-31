import { describe, expect, it } from 'vitest';
import { stripAnsi } from '../../src/utils/ansi.js';
import { maskSecret, redactObject, redactText } from '../../src/utils/redact.js';
import { errorResult, okResult } from '../../src/utils/response.js';

describe('ansi & redaction utilities', () => {
  it('strips ANSI color codes cleanly', () => {
    const raw = '\u001b[32mBuild success\u001b[0m in \u001b[1;33m1.2s\u001b[0m';
    expect(stripAnsi(raw)).toBe('Build success in 1.2s');
  });

  it('masks explicit secret tokens keeping only last 4 chars', () => {
    expect(maskSecret('super-secret-token-9876')).toBe('****9876');
    expect(maskSecret('abcd')).toBe('****');
    expect(maskSecret('')).toBe('****');
  });

  it('redacts explicit tokens and common token patterns in text', () => {
    const token = 'dt_live_secret_token_abcd1234';
    const raw = `ding preview --token ${token} && url=https://x.test?token=inline_9999&a=1 {"token":"json_secret_5678"} X-Bridge-Token: bridge_xyz999`;
    const cleaned = redactText(raw, [token]);
    expect(cleaned).not.toContain(token);
    expect(cleaned).not.toContain('inline_9999');
    expect(cleaned).not.toContain('json_secret_5678');
    expect(cleaned).not.toContain('bridge_xyz999');
    expect(cleaned).toContain('****1234');
  });

  it('deeply redacts secrets inside nested objects', () => {
    const obj = {
      ok: true,
      nested: { message: 'failed with token=abcdef123456', list: ['--token mySecret7788'] },
    };
    const safe = redactObject(obj, ['mySecret7788']);
    expect(JSON.stringify(safe)).not.toContain('abcdef123456');
    expect(JSON.stringify(safe)).not.toContain('mySecret7788');
  });

  it('wraps okResult and errorResult in uniform MCP CallToolResult envelopes', () => {
    const ok = okResult('ding_env_check', { ready: true }, 12);
    expect(ok.isError).toBeUndefined();
    const parsedOk = JSON.parse(ok.content[0].text);
    expect(parsedOk).toEqual({
      ok: true,
      data: { ready: true },
      meta: { tool: 'ding_env_check', durationMs: 12 },
    });

    const err = errorResult(
      'ding_release',
      'CREDENTIAL_MISSING',
      'Missing token for --token secret_123456',
      5,
      { remediation: 'Set DINGTALK_TOKEN' },
      ['secret_123456'],
    );
    expect(err.isError).toBe(true);
    const parsedErr = JSON.parse(err.content[0].text);
    expect(parsedErr.ok).toBe(false);
    expect(parsedErr.error.code).toBe('CREDENTIAL_MISSING');
    expect(parsedErr.error.message).not.toContain('secret_123456');
  });
});
