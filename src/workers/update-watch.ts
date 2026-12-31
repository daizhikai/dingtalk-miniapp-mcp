import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { BuildProgress } from '../core/build-progress.js';

export interface Expectation {
  selector?: string;
  text?: string;
  hidden?: boolean;
  value?: string;
  style?: { property: string; equals: string };
}
interface Page {
  context: number;
  route: string;
  ready: boolean;
  matched?: boolean;
  ambiguous?: boolean;
  born: number;
}
interface Baseline {
  sequence: number;
  page: Page;
  expect?: Expectation;
  expires: number;
  navigation: number;
  expiry: NodeJS.Timeout;
  patchBefore?: boolean;
  reserved?: string;
}

export class UpdateWatch {
  readonly build = new BuildProgress();
  private navigation = 0;
  private baselines = new Map<string, Baseline>();
  private last?: Pick<Page, 'context' | 'route'>;
  private origin?: Pick<Page, 'context' | 'route'>;
  constructor(private readonly read: (expect?: Expectation) => Promise<Page>) {}

  navigate() {
    this.navigation++;
    this.last = this.origin = undefined;
  }

  observe(context: number, route: string) {
    this.last = { context, route };
  }

  event(event: Parameters<BuildProgress['event']>[0], sdkPair = false) {
    const sequence = this.build.sequence;
    this.build.event(event, sdkPair);
    if (sequence === this.build.sequence) return;
    this.origin = this.last;
    // A timer or user input may have satisfied a condition since the baseline.
    // For in-place patches confirm it was still false before patch completion.
    if (event === 'hmr-compiling') {
      for (const base of this.baselines.values()) {
        if (
          base.sequence !== sequence ||
          !base.expect ||
          base.page.matched ||
          base.navigation !== this.navigation
        )
          continue;
        void this.read(base.expect)
          .then((page) => {
            if (
              this.build.phase === 'compiling' &&
              this.build.sequence === sequence + 1 &&
              page.context === base.page.context &&
              page.ready &&
              !page.ambiguous
            )
              base.patchBefore = page.matched;
          })
          .catch(() => undefined);
      }
    }
  }

  status(visible: boolean) {
    const page = visible ? this.last : undefined;
    return {
      ...this.build.snapshot(),
      document:
        !page || !this.origin || this.origin.route !== page.route
          ? 'unknown'
          : page.context === this.origin.context
            ? 'same'
            : 'changed',
      contentVerified: false,
      verification: 'not_checked',
    };
  }

  async baseline(expect?: Expectation) {
    if (this.build.restartRequired) return { reason: 'restart_required' };
    const { sequence, phase } = this.build;
    const navigation = this.navigation;
    if (phase === 'compiling') return { reason: 'build_in_progress' };
    const page: Page = await this.read(expect).catch((error) => {
      // An error overlay can hide the previous page. Only observe recovery,
      // never claim a content transition without a readable precondition.
      if (!expect && phase === 'error' && this.last) return { ...this.last, born: -1, ready: false };
      throw error;
    });
    if (
      (!page.ready && (expect || phase !== 'error')) ||
      sequence !== this.build.sequence ||
      navigation !== this.navigation
    )
      return { reason: 'page_changing' };
    if (page.ambiguous) return { reason: 'ambiguous_target' };
    const baseline = randomUUID();
    const expires = Date.now() + 300000;
    if (this.baselines.size >= 32) {
      const oldest = this.baselines.keys().next().value!;
      clearTimeout(this.baselines.get(oldest)!.expiry);
      this.baselines.delete(oldest);
    }
    const expiry = setTimeout(() => this.baselines.delete(baseline), 300000).unref();
    this.baselines.set(baseline, { sequence, page, navigation, expect, expires, expiry });
    return { baseline, expires, sequence, initiallyMatched: page.matched, contentVerified: false };
  }

  // Consume only after the adapter accepts this particular response. A cancel
  // can cross a result in flight over IPC.
  settle(id: string, accepted: boolean) {
    for (const [key, base] of this.baselines) {
      if (base.reserved !== id) continue;
      if (accepted) {
        clearTimeout(base.expiry);
        this.baselines.delete(key);
      } else base.reserved = undefined;
    }
  }

  async wait(baseline: string, timeoutMs: number, id: string, signal: AbortSignal) {
    const base = this.baselines.get(baseline);
    const end = Date.now() + timeoutMs;
    const build = this.build;
    let ready: boolean | undefined;
    let document = 'unknown';
    let firstMatch: number | undefined;
    let reason = 'no_update';
    const result = (verification: string, failure?: string) => ({
      ...build.snapshot(),
      document,
      ready,
      verification,
      contentVerified: verification === 'verified',
      reason: failure,
      baselineSequence: base?.sequence,
    });
    if (!base) return result('unknown', 'invalid_or_expired_baseline');
    while (Date.now() < end) {
      signal.throwIfAborted();
      if (base.expires <= Date.now() || !this.baselines.has(baseline)) {
        this.baselines.delete(baseline);
        return result('unknown', 'invalid_or_expired_baseline');
      }
      if (base.navigation !== this.navigation) return result('unknown', 'navigation_or_reload');
      if (build.restartRequired) return result('unknown', 'restart_required');
      if (build.sequence > base.sequence + 1) return result('unknown', 'superseded');
      if (build.sequence > base.sequence) {
        if (build.uncertain) return result('unknown', 'ambiguous_build');
        if (build.phase === 'error') return result('failed', 'build_failed');
        reason = 'build_pending';
        if (build.phase === 'done') {
          if (build.started === undefined) return result('unknown', 'missing_start_event');
          reason = 'page_unavailable';
          ready = undefined;
          // No global CDP deadline: a concurrent status read must remain independent.
          let timer: NodeJS.Timeout | undefined;
          const page = await Promise.race([
            this.read(base.expect).catch((error) => {
              if (error instanceof Error && error.message === 'uncertain_clip') reason = 'uncertain_clip';
              return undefined;
            }),
            new Promise<undefined>((resolve) => {
              timer = setTimeout(() => resolve(undefined), Math.max(0, end - Date.now()));
            }),
          ]).finally(() => clearTimeout(timer));
          signal.throwIfAborted();
          if (reason === 'uncertain_clip') return result('unknown', reason);
          if (Date.now() >= end) break;
          if (
            build.sequence !== base.sequence + 1 ||
            base.navigation !== this.navigation ||
            !this.baselines.has(baseline)
          )
            continue;
          if (page) {
            if (page.route !== base.page.route) return result('unknown', 'route_changed');
            const changed = page.context !== base.page.context;
            document = changed ? 'changed' : 'same';
            const repair = !base.expect && build.recovering && page.born === -build.sequence - 1;
            if (changed && (build.mode !== 'build' || (!repair && page.born !== build.sequence)))
              return result('unknown', 'unrelated_document');
            ready = page.ready;
            if (ready && (changed || build.mode === 'patch')) {
              if (base.page.matched || (!changed && base.patchBefore))
                return result('unknown', 'already_matched');
              if (!changed && base.expect && page.matched && base.patchBefore === undefined)
                return result('unknown', 'patch_precondition_unknown');
              reason = page.ambiguous ? 'ambiguous_target' : 'expectation_unmet';
              if (!base.expect || page.matched) {
                // Allow a second terminal or a fast follow-up build to invalidate this candidate.
                if (firstMatch === page.context && Date.now() - build.finished! >= 300) {
                  signal.throwIfAborted();
                  if (base.reserved) return result('unknown', 'baseline_in_use');
                  base.reserved = id;
                  return result(base.expect ? 'verified' : 'not_checked');
                }
                firstMatch = page.context;
                reason = 'settling';
              } else firstMatch = undefined;
            } else {
              firstMatch = undefined;
              reason = ready ? 'old_document' : 'page_not_ready';
            }
          } else firstMatch = undefined;
        }
      }
      await delay(Math.min(120, Math.max(0, end - Date.now())), undefined, { signal });
    }
    return result(reason === 'expectation_unmet' ? 'failed' : 'unknown', reason);
  }
}
