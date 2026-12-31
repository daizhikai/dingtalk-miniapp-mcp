import { channel } from 'node:diagnostics_channel';
import type { ChildProcess } from 'node:child_process';

// Worker-local evidence for minidev 2.2.5. The public compile callback has
// no arguments. Inspect only the lifecycle discriminator, never file data.
export function observeCompileStages() {
  let owner: ChildProcess | undefined;
  const notifications: boolean[] = [];
  let started = false;
  channel('child_process').subscribe((message) => {
    const child = (message as { process: ChildProcess }).process;
    child.once('spawn', () => {
      if (!child.connected || !/(^|[\\/])mini-pkg-builder(?:\.exe)?$/.test(child.spawnfile)) return;
      child.prependListener('message', (msg: { channel?: string; payload?: { type?: string } }) => {
        if (msg?.channel !== 'lifecycle') return;
        const type = msg.payload?.type;
        // SDK hooks run asynchronously. Both lifecycle messages may arrive
        // before either callback, so never infer the stage from wall time.
        if (type === 'STARTING' || type === 'COMPILING') {
          notifications.push(type === 'COMPILING' && child === owner && started);
          if (notifications.length > 2) notifications.splice(0, notifications.length, false, false);
        } else if (type !== 'SEND') notifications.length = 0;
        owner = child;
        started = type === 'STARTING';
      });
    });
  });
  return () => notifications.shift() === true;
}

// SDK callbacks describe build cycles, not individual filesystem writes.
// minidev can emit two compile starts for a single build.
export type BuildEvent = 'compile' | 'hmr-compiling' | 'done' | 'hmr-done' | 'error' | 'hmr-error';

export class BuildProgress {
  sequence = 0;
  phase: 'unknown' | 'compiling' | 'done' | 'error' = 'unknown';
  mode: 'unknown' | 'build' | 'patch' = 'unknown';
  started?: number;
  finished?: number;
  failure?: BuildEvent;
  uncertain = false;
  pairedStart = false;
  recovering = false;
  // Without build IDs a terminal cannot drain an ambiguous stream safely.
  // Only a new worker/session creates a new attribution boundary.
  restartRequired = false;

  event(event: BuildEvent, sdkPair = false) {
    const start = event === 'compile' || event === 'hmr-compiling';
    // One failed compile may emit both error and done({success:false}).
    if (!start && this.phase === 'error' && this.failure === event && !this.uncertain) return;
    const now = Date.now();
    const mode = event.startsWith('hmr-') ? 'patch' : 'build';
    if (this.phase === 'compiling') {
      if (sdkPair && event === 'compile' && this.mode === 'build' && !this.pairedStart && !this.uncertain) {
        this.pairedStart = true;
        return;
      }
      if (start || mode !== this.mode) this.restartRequired = true;
    } else {
      if ((!start && this.phase !== 'unknown') || sdkPair) this.restartRequired = true;
      this.sequence++;
      this.pairedStart = false;
      this.recovering = this.phase === 'error';
      this.started = start ? now : undefined;
    }
    this.uncertain = this.restartRequired || this.started === undefined;
    this.mode = mode;
    this.failure = event.endsWith('error') ? event : undefined;
    this.phase = start ? 'compiling' : this.failure ? 'error' : 'done';
    this.finished = start ? undefined : now;
  }

  snapshot() {
    return {
      sequence: this.sequence,
      restartRequired: this.restartRequired,
      phase: this.phase,
      mode: this.mode,
      correlation: this.uncertain || !this.started ? 'unknown' : this.pairedStart ? 'sdk-pair' : 'observed',
      changeEvidence: this.started ? 'compile-event' : 'unknown',
      startedAt: this.started,
      completedAt: this.finished,
      durationMs: this.started ? (this.finished ?? Date.now()) - this.started : undefined,
      failure: this.failure,
    };
  }
}

export type BuildStatus = ReturnType<BuildProgress['snapshot']>;
