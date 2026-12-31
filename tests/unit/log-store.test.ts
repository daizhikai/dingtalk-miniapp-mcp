import { describe, expect, it } from 'vitest';
import { LogStore } from '../../src/core/log-store.js';

describe('LogStore', () => {
  it('enforces ring buffer capacity and filters by source, level, keyword, and limit', () => {
    const store = new LogStore(3);
    store.append({ source: 'build', level: 'info', message: 'start build' });
    store.append({ source: 'build', level: 'error', message: 'AXML syntax error in index.axml' });
    store.append({ source: 'runtime', level: 'warn', message: 'dd.httpRequest slow' });
    store.append({ source: 'runtime', level: 'error', message: 'TypeError: Cannot read properties of undefined' });

    const all = store.query({});
    expect(all.totalStored).toBe(3);
    expect(all.entries.map((e) => e.message)).not.toContain('start build');

    const runtimeErrors = store.query({ source: 'runtime', level: 'error', keyword: 'TypeError' });
    expect(runtimeErrors.entries).toHaveLength(1);
    expect(runtimeErrors.entries[0].source).toBe('runtime');
  });

  it('clusters errors and warnings by diagnostic category', () => {
    const store = new LogStore(50);
    store.append({ source: 'build', level: 'error', message: 'SyntaxError: Unexpected token in app.js' });
    store.append({ source: 'runtime', level: 'error', message: 'TypeError: foo is not a function' });
    store.append({ source: 'runtime', level: 'error', message: 'dd.getAuthCode fail: errCode 401 unauthorized' });
    store.append({ source: 'runtime', level: 'error', message: 'dd.httpRequest failed status 502 timeout' });

    const analysis = store.analyze({ source: 'all' });
    const categories = analysis.clusters.map((c) => c.category);
    expect(categories).toContain('compile_syntax');
    expect(categories).toContain('js_runtime_exception');
    expect(categories).toContain('auth_error');
    expect(categories).toContain('network_error');
    expect(analysis.totalIssues).toBe(4);
  });

  it('clears logs selectively by source', () => {
    const store = new LogStore(10);
    store.append({ source: 'build', level: 'info', message: 'b1' });
    store.append({ source: 'runtime', level: 'info', message: 'r1' });

    const cleared = store.clear('build');
    expect(cleared).toBe(1);
    expect(store.query({}).entries).toHaveLength(1);
    expect(store.query({}).entries[0].source).toBe('runtime');
  });
});
