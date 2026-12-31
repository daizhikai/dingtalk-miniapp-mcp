import { catalog, createDd, type MockConfig, type MockRule } from '../core/dd-runtime.js';
import { withLogic } from './mini-runtime.js';

type Options = {
  action: string;
  api?: string;
  strict?: boolean;
  rule?: MockRule;
  storage?: Record<string, unknown>;
  limit?: number;
};
const defaults = (): MockConfig => ({ strict: false, rules: {}, storage: {} });
const json = (value: unknown) => 'JSON.parse(' + JSON.stringify(JSON.stringify(value)) + ')';

export class MockSession {
  screen?: Record<string, unknown>;
  private config = defaults();
  private revision = 0;
  private enabled = false;
  private sequence = 0;
  private history: Array<{ id: number; at: number; api: string; outcome: string; known: boolean }> = [];

  private saved?: { config: MockConfig; enabled: boolean; active: boolean };
  private tail = Promise.resolve();
  run(command: Options) {
    const result = this.tail.then(() => this.apply(command));
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  async refresh() {
    if (this.enabled || this.screen) await this.run({ action: 'refresh' }).catch(() => {});
  }
  private async apply({ action, api, rule, storage, strict, limit }: Options) {
    if (action === 'checkpoint' || action === 'restore') {
      const saved = this.saved;
      const control =
        'typeof globalThis.__dingMockControl==="function"&&globalThis.__dingMockControl.dingVersion===3';
      if (action === 'checkpoint') {
        const state = await withLogic(
          async (evaluate) =>
            (await evaluate(control + '?globalThis.__dingMockControl({checkpoint:true}):{absent:true}')) as {
              absent?: boolean;
              saved?: boolean;
            },
        );
        if (!state.absent && !state.saved) throw Error('Unsupported mock checkpoint');
        this.saved = { config: this.config, enabled: this.enabled, active: !!state.saved };
        return { ok: true };
      }
      if (!saved) throw Error('No mock checkpoint');
      // Host configuration survives reload. Only the original VM can restore live storage.
      const revision = this.revision + 1;
      this.config = saved.config;
      this.enabled = saved.enabled;
      this.revision = revision;
      const runtimeStorage = await withLogic(async (evaluate) => {
        if (!saved.active) {
          if (await evaluate(control)) await evaluate('globalThis.__dingMockControl({detach:true})');
          if (await evaluate(control)) throw Error('Mock detach failed');
          return 'detached';
        }
        if (!(await evaluate(control)) && saved.enabled)
          await evaluate('(' + createDd.toString() + ')(globalThis,my,' + json(catalog) + ',{},"runtime")');
        if (!(await evaluate(control))) throw Error('Mock context unavailable');
        const restored = await evaluate('globalThis.__dingMockControl({restore:true}).restored===true');
        const config = saved.config;
        await evaluate('globalThis.__dingMockControl(' + json({ config, revision, seed: !restored }) + ')');
        const verified = await evaluate(
          'globalThis.__dingMockControl(' + json({ verify: config, revision }) + ').verified===true',
        );
        if (!verified) throw Error('Mock verification failed');
        return restored ? 'restored' : 'reseeded';
      });
      this.saved = undefined;
      return { ok: true, runtimeStorage };
    }
    const reset = action === 'reset';
    const change = reset || action === 'configure';
    const next = reset && !api ? defaults() : { ...this.config, rules: { ...this.config.rules } };
    if (api && reset) delete next.rules[api];
    if (strict !== undefined) next.strict = strict;
    if (storage) next.storage = storage;
    if (api && rule) next.rules[api] = rule;
    if (JSON.stringify(next).length > 65536) throw Error('Mock configuration exceeds 64 KiB');
    const revision = this.revision + Number(change);
    const enable = this.enabled || action === 'configure';
    const cmd = {
      revision,
      seed: !!storage || (reset && !api),
      clear: action === 'clear_calls' || (reset && !api),
      drain: true,
    };
    const control =
      'typeof globalThis.__dingMockControl==="function"&&globalThis.__dingMockControl.dingVersion===3';
    const result = await withLogic(async (evaluate) => {
      if (this.screen) await evaluate('globalThis.__dingScreen=' + json(this.screen) + ';true');
      if (enable) {
        const current = await evaluate(control + '?globalThis.__dingMockControl({}).revision:null');
        if (current === null)
          await evaluate('(' + createDd.toString() + ')(globalThis,my,' + json(catalog) + ',{},"runtime")');
        if (current !== revision) Object.assign(cmd, { config: next });
      }
      if (reset) Object.assign(cmd, { config: next });
      return (await evaluate(
        control +
          '?globalThis.__dingMockControl(' +
          json(cmd) +
          '):{active:false,reason:typeof globalThis.dd==="undefined"?"not_loaded":"existing_dd"}',
      )) as { active: boolean; revision?: number; origin?: string; calls?: MockSession['history'] };
    });
    if (cmd.clear) this.history = [];
    for (const call of result.calls || []) {
      this.history.push({
        id: ++this.sequence,
        api: call.api,
        at: call.at,
        outcome: call.outcome,
        known: call.known,
      });
    }
    this.history = this.history.slice(-200);
    if (reset && !result.active && !this.enabled) return { active: false, configured: [], callCount: 0 };
    if (change && !result.active)
      throw Error('Cannot replace an existing dd implementation. Check the mock load order.');
    if (change) {
      this.config = next;
      this.revision = revision;
      this.enabled = true;
    }
    const configured = Object.entries(this.config.rules).map(([api, r]) => ({
      api,
      outcome: r.outcome,
      custom: !!(r.result || r.error),
    }));
    return {
      ...result,
      callCount: this.history.length,
      calls: action === 'calls' ? this.history.slice(-(limit || 50)) : undefined,
      configured,
      applied: result.active && (!this.enabled || result.revision === this.revision),
    };
  }
}
