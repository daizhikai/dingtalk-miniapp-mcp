import type { CdpClient } from '../core/cdp-client.js';
import { safePath, methodName, type Observation, type Profile, type Failure } from '../core/network-store.js';

type Event = Record<string, unknown>;
interface FrameTree {
  frame: Event;
  childFrames?: FrameTree[];
}
type Pending = Observation & { clock: number };
function reason(event: Event): Failure {
  if (event.corsErrorStatus) return 'cors';
  if (event.canceled) return 'cancelled';
  switch (event.errorText) {
    case 'net::ERR_CONNECTION_TIMED_OUT':
    case 'net::ERR_TIMED_OUT':
      return 'timeout';
    case 'net::ERR_INTERNET_DISCONNECTED':
      return 'offline';
    case 'net::ERR_NAME_NOT_RESOLVED':
      return 'dns';
    case 'net::ERR_CONNECTION_REFUSED':
      return 'refused';
    default:
      return 'transport';
  }
}

export class BrowserNetwork {
  private frames = new Set<string>();
  private pending = new Map<string, Pending>();
  private delayed = new Map<string, NodeJS.Timeout>();
  private active = false;
  get available() {
    return this.active;
  }
  private profile: Profile = 'normal';
  private latencyMs = 0;
  constructor(
    private cdp: CdpClient,
    private origin: string,
    private report: (o: Observation) => void,
  ) {}
  hasFrame(frame: string) {
    return this.frames.has(frame);
  }
  private frame(f: Event) {
    const id = String(f.id);
    if (String(f.name ?? '').startsWith('/')) this.frames.add(id);
    else this.frames.delete(id);
  }
  private eligible(p: Event) {
    if (
      !this.frames.has(String(p.frameId)) ||
      !['XHR', 'Fetch', 'Image', 'Media'].includes(String(p.type ?? p.resourceType))
    )
      return false;
    try {
      const u = new URL((p.request as { url: string }).url);
      return (
        /^https?:$/.test(u.protocol) &&
        u.origin !== this.origin &&
        !/^\/(ingest|loggw\/|bugme\/|p\/h5data\/|p\/alertserver\/)/.test(u.pathname)
      );
    } catch {
      return false;
    }
  }
  async start() {
    const c = this.cdp;
    c.on('Page.frameNavigated', (p) => this.frame(p.frame as Event));
    c.on('Page.frameDetached', (p) => this.frames.delete(String(p.frameId)));
    const walk = (n: FrameTree) => {
      this.frame(n.frame);
      n.childFrames?.forEach(walk);
    };
    const tree = await c.send<{ frameTree: FrameTree }>('Page.getFrameTree');
    walk(tree.frameTree);
    c.on('Network.requestWillBeSent', (p) => {
      const key = String(p.requestId);
      if (p.redirectResponse) this.finish(p, Number((p.redirectResponse as Event).status));
      if (!this.eligible(p)) return;
      const request = p.request as { url: string; method: string };
      if (this.pending.size >= 500) this.pending.delete(this.pending.keys().next().value!);
      this.pending.set(key, {
        source: 'cdp',
        path: safePath(request.url),
        method: methodName(request.method),
        started: Date.now(),
        durationMs: 0,
        clock: Number(p.timestamp),
      });
    });
    c.on('Network.responseReceived', (p) => {
      const row = this.pending.get(String(p.requestId));
      if (row) row.status = Number((p.response as Event).status);
    });
    c.on('Network.loadingFinished', (p) => this.finish(p));
    c.on('Network.loadingFailed', (p) => this.finish(p, undefined, reason(p)));
    c.on('Fetch.requestPaused', (p) => this.pause(p));
    await c.send('Network.enable', { maxPostDataSize: 0 });
    this.active = true;
  }
  private finish(p: Event, status?: number, failure?: Failure) {
    const id = String(p.requestId),
      row = this.pending.get(id);
    if (!row) return;
    this.pending.delete(id);
    const { clock, ...data } = row;
    this.report({
      ...data,
      status: status ?? row.status,
      failure,
      durationMs: (Number(p.timestamp) - clock) * 1000,
    });
  }
  private release(requestId: string, offline = false) {
    this.delayed.delete(requestId);
    void this.cdp
      .send(
        offline ? 'Fetch.failRequest' : 'Fetch.continueRequest',
        offline ? { requestId, errorReason: 'InternetDisconnected' } : { requestId },
      )
      .catch(() => {});
  }
  private pause(p: Event) {
    const id = String(p.requestId);
    // Fetch may attribute the paused request to the outer simulator frame.
    // Its networkId joins it to the application request already selected by Network.
    if ((!this.pending.has(String(p.networkId)) && !this.eligible(p)) || this.profile === 'normal')
      return this.release(id);
    if (this.profile === 'offline') return this.release(id, true);
    if (this.delayed.size >= 500) return this.release(id);
    this.delayed.set(
      id,
      setTimeout(() => this.release(id), this.latencyMs),
    );
  }
  async set(profile: Profile, latencyMs: number) {
    if (!this.active) throw Error('Chrome network monitoring unavailable');
    if (this.profile === 'normal' && profile !== 'normal')
      await this.cdp.send('Fetch.enable', {
        patterns: ['XHR', 'Fetch', 'Image', 'Media'].map((resourceType) => ({
          resourceType,
          requestStage: 'Request',
        })),
      });
    if (profile === 'normal' && this.profile !== 'normal') await this.cdp.send('Fetch.disable');
    this.profile = profile;
    this.latencyMs = latencyMs;
    for (const [id, timer] of this.delayed) {
      clearTimeout(timer);
      if (profile !== 'normal') this.release(id, profile === 'offline');
    }
    this.delayed.clear();
  }
  dispose() {
    for (const timer of this.delayed.values()) clearTimeout(timer);
    this.delayed.clear();
    this.pending.clear();
    this.frames.clear();
    this.active = false;
  }
}
