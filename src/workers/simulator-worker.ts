import { observeCompileStages } from '../core/build-progress.js';
import { UpdateWatch, type Expectation } from './update-watch.js';
import { gesture, inside } from './touch.js';
import type { SimulatorInteractOptions } from '../adapters/types.js';
import { resolveDevice, type Device, type DeviceInput } from '../core/device.js';
import { layoutPage } from './device-layout.js';
import { diagnosticLabel } from '../utils/diagnostic.js';
import { MockSession } from './mock-session.js';
import { BrowserNetwork } from './browser-network.js';
import { LogicNetwork } from './logic-network.js';
import type { Observation, Profile } from '../core/network-store.js';
import { randomUUID } from 'node:crypto';
import { locate, pageVisible, renderedContent } from './page-dom.js';
import { observeConsole, runtimePages, stopRuntime, setEndpoint } from './mini-runtime.js';
import type { ErrorCode, WaitCondition } from '../types.js';
import { channel } from 'node:diagnostics_channel';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { CdpClient, cdpCancellation } from '../core/cdp-client.js';
import { findChromeExecutable } from '../core/chrome-finder.js';
import type {
  SimulatorElement,
  SimulatorRect,
  SimulatorScreenshotResult,
  SimulatorSnapshot,
  SimulatorStatus,
} from '../types.js';
import type { ParentToWorkerMessage, WorkerToParentMessage } from './protocol.js';

interface MinidevDevServerLike {
  on(event: string, listener: (...args: unknown[]) => void): void;
  once(event: string, listener: (...args: unknown[]) => void): void;
  stop(): Promise<void>;
}

interface MinidevApiLike {
  dev?: (
    opts: Record<string, unknown>,
    onDone?: () => void,
  ) => Promise<{ devServer?: MinidevDevServerLike; dist?: string }>;
  devWebSimulator?: (
    opts: Record<string, unknown>,
    build?: unknown,
  ) => Promise<{ bundled?: string; separated?: { simulator?: string; devtool?: string } }>;
}

interface FrameInfo {
  id: string;
  name?: string;
  url: string;
}

interface FrameTreeNode {
  frame: FrameInfo;
  childFrames?: FrameTreeNode[];
}

let devServer: MinidevDevServerLike | undefined;
let chromeProc: ChildProcess | undefined;
let chromeProfileDir: string | undefined;
let cdp: CdpClient | undefined;
let currentProjectPath: string | undefined;
let currentSimulatorUrl: string | undefined;
let currentChromePath: string | undefined;
let startedAt: string | undefined;
let activeCommandId = 'simulator';
const mocks = new MockSession();
let browserNetwork: BrowserNetwork | undefined;
let logicNetwork: LogicNetwork | undefined;
function reportNetwork(network: Observation) {
  if (!closing) send({ id: activeCommandId, type: 'event', level: 'info', message: 'network', network });
}
const contextsByFrame = new Map<string, number>();
let lastElements: SimulatorElement[] = [];
let lastSnapshot: SimulatorSnapshot | undefined;

function send(msg: WorkerToParentMessage): void {
  if (process.connected && typeof process.send === 'function') {
    process.send(msg);
  }
}

function httpGetJson<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T);
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

const compileContinuation = observeCompileStages();

async function loadMinidev(): Promise<{ api?: MinidevApiLike; loadError?: string }> {
  try {
    const pkgName: string = 'minidev';
    const mod = (await import(pkgName)) as Record<string, unknown>;
    const root =
      mod.default && typeof mod.default === 'object' ? (mod.default as Record<string, unknown>) : mod;
    const setSpinner = (mod.setSpinnerEnabled ?? root.setSpinnerEnabled) as
      ((enabled: boolean) => void) | undefined;
    if (typeof setSpinner === 'function') setSpinner(false);

    for (const c of [mod.minidev, root.minidev, root.default, mod.default, mod]) {
      if (c && typeof c === 'object') {
        const api = c as MinidevApiLike;
        if (typeof api.dev === 'function' && typeof api.devWebSimulator === 'function') {
          return { api };
        }
      }
    }
    return {};
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException;
    if (e.code !== 'ERR_MODULE_NOT_FOUND' && e.code !== 'MODULE_NOT_FOUND') {
      return { loadError: err instanceof Error ? err.message : String(err) };
    }
    return {};
  }
}

function flattenFrameTree(node: FrameTreeNode, out: FrameInfo[] = []): FrameInfo[] {
  out.push(node.frame);
  for (const child of node.childFrames ?? []) {
    flattenFrameTree(child, out);
  }
  return out;
}

let device = resolveDevice();
let measured: SimulatorStatus['device'];
async function changeMetrics(next: Device) {
  if (!cdp) throw Error('Simulator unavailable');
  lastElements = [];
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: Math.max(1280, next.width + 400),
    height: Math.max(900, next.height),
    mobile: false,
    deviceScaleFactor: next.dpr,
    screenWidth: next.width,
    screenHeight: next.height,
    screenOrientation: {
      type: next.orientation + 'Primary',
      angle: next.orientation === 'portrait' ? 0 : 90,
    },
  });
  device = next;
  measured = undefined;
}
async function measure(contextId: number) {
  const result = await cdp!.send<{ result: { value?: Awaited<ReturnType<typeof layoutPage>> } }>(
    'Runtime.evaluate',
    {
      contextId,
      expression: '(' + layoutPage.toString() + ')(' + JSON.stringify(device) + ')',
      awaitPromise: true,
      returnByValue: true,
    },
  );
  const viewport = result.result.value;
  if (
    !viewport ||
    viewport.width !== device.width ||
    Math.abs(viewport.dpr - device.dpr) > 0.01 ||
    Math.abs(viewport.x) > 0.5 ||
    viewport.y >= device.height ||
    viewport.y + viewport.renderHeight <= 0 ||
    viewport.height < 1 ||
    Math.abs(viewport.renderWidth - device.width) > 1 ||
    Math.abs(viewport.renderHeight - viewport.height) > 1
  )
    throw Error('Lyra viewport not ready ' + JSON.stringify(viewport));
  const { width, height, dpr, safeArea: s } = device;
  const screen = {
    screenWidth: width,
    screenHeight: height,
    windowWidth: viewport.width,
    windowHeight: viewport.height,
    pixelRatio: dpr,
    statusBarHeight: s.top,
    safeArea: {
      ...s,
      right: width - s.right,
      bottom: height - s.bottom,
      width: width - s.left - s.right,
      height: height - s.top - s.bottom,
    },
    safeAreaInsets: s,
    deviceOrientation: device.orientation,
  };
  if (JSON.stringify(mocks.screen) !== JSON.stringify(screen)) {
    mocks.screen = screen;
    await mocks.refresh();
  }
  measured = { ...device, viewport };
}
async function switchDevice(next: Device, wait: WaitCondition) {
  await changeMetrics(next);
  return waitPage(wait);
}
async function batch(payload: Record<string, unknown>, wait: WaitCondition) {
  const original = device;
  const route = (await resolveActivePageFrame()).frame.name;
  if (!route) throw Error('No active page route');
  if (wait.route && normalize(wait.route) !== normalize(route))
    throw new PageError('INVALID_INPUT', { pageRoute: route }, 'Batch requires the current route');
  const base = payload.outputDir ? path.resolve(String(payload.outputDir)) : os.tmpdir();
  await fs.mkdir(base, { recursive: true });
  const directory = await fs.mkdtemp(path.join(base, 'ding-screens-'));
  const items = [];
  let restored = false,
    restoreError;
  try {
    for (const [i, input] of (payload.devices as DeviceInput[]).entries()) {
      try {
        const snap = await switchDevice(resolveDevice(input), { ...wait, route });
        await cdp!.send('Runtime.evaluate', {
          contextId: (await resolveActivePageFrame()).contextId,
          expression:
            'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))',
          awaitPromise: true,
        });
        if ((await resolveActivePageFrame()).frame.name !== route) throw Error('Page changed');
        const clip = await getPhonePanelClip();
        if (!clip || clip.width !== device.width || clip.height !== device.height)
          throw Error('Phone panel size mismatch');
        const filePath = path.join(directory, i + 1 + '-' + device.width + 'x' + device.height + '.png');
        const png = await capturePng(filePath, clip, true);
        if ((await resolveActivePageFrame()).frame.name !== route) {
          await fs.unlink(filePath);
          throw Error('Page changed');
        }
        items.push({ ok: true, device: measured, pageRoute: snap.pageRoute, filePath, ...png.dimensions });
      } catch (e) {
        items.push({
          ok: false,
          input,
          pageRoute: (await resolveActivePageFrame().catch(() => undefined))?.frame.name ?? route,
          activeDevice: measured,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  } finally {
    try {
      await switchDevice(original, { timeoutMs: 10000 });
      restored = true;
    } catch (e) {
      restoreError = String(e);
    }
  }
  return { directory, items, restored, restoreError, device: measured };
}
async function capturePng(filePath: string, clip?: SimulatorRect, exclusive = false) {
  const shot = await cdp!.send<{ data: string }>('Page.captureScreenshot', {
    format: 'png',
    ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
  });
  const buf = Buffer.from(shot.data, 'base64');
  const dimensions = { pixelWidth: buf.readUInt32BE(16), pixelHeight: buf.readUInt32BE(20) };
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, buf, { flag: exclusive ? 'wx' : 'w' });
  return { dimensions, bytes: buf.length, base64: shot.data };
}
async function resolveActivePageFrame() {
  if (!cdp) throw Error('Not running');
  const ft = await cdp.send<{ frameTree: FrameTreeNode }>('Page.getFrameTree');
  for (const frame of flattenFrameTree(ft.frameTree).reverse()) {
    const contextId = contextsByFrame.get(frame.id);
    if (!contextId || !frame.name?.startsWith('/')) continue;
    const response = await cdp.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
      contextId,
      expression: '(' + pageVisible.toString() + ')()',
      returnByValue: true,
    });
    if (response.result.value) {
      await measure(contextId);
      updates.observe(contextId, frame.name);
      return { frame, contextId };
    }
  }
  throw Error('No visible miniapp frame');
}
async function getPageFrameOffset(
  pageName?: string,
): Promise<{ ox: number; oy: number; scaleX: number; scaleY: number; clip?: SimulatorRect }> {
  if (!cdp) return { ox: 0, oy: 0, scaleX: 1, scaleY: 1 };
  const evalRes = await cdp.send<{
    result?: { value?: { ox: number; oy: number; scaleX: number; scaleY: number; clip?: SimulatorRect } };
  }>('Runtime.evaluate', {
    expression: `(() => {
      const targetName = ${JSON.stringify(pageName ?? '')};
      function walk(doc, ox, oy, sx, sy) {
        let fallback = null;
        for (const ifr of doc.querySelectorAll('iframe')) {
          const r = ifr.getBoundingClientRect();
          const iw = ifr.offsetWidth || r.width || 1;
          const ih = ifr.offsetHeight || r.height || 1;
          const nextOx = ox + r.left * sx;
          const nextOy = oy + r.top * sy;
          const nextW = r.width * sx;
          const nextH = r.height * sy;
          const nextSx = nextW / iw;
          const nextSy = nextH / ih;
          const isTarget = targetName ? ifr.name === targetName : Boolean(ifr.name && ifr.name.startsWith('/pages/'));
          if (isTarget && doc.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===ifr) {
            return {
              ox: nextOx,
              oy: nextOy,
              scaleX: nextSx,
              scaleY: nextSy,
              clip: { x: nextOx, y: nextOy, width: nextW, height: nextH }
            };
          }
          try {
            if (ifr.contentDocument) {
              const nested = walk(ifr.contentDocument, nextOx, nextOy, nextSx, nextSy);
              if (nested) return nested;
            }
          } catch {}
          if (!targetName && !fallback && nextW > 200 && nextH > 300) {
            fallback = {
              ox: nextOx,
              oy: nextOy,
              scaleX: nextSx,
              scaleY: nextSy,
              clip: { x: nextOx, y: nextOy, width: nextW, height: nextH }
            };
          }
        }
        return fallback;
      }
      return walk(document, 0, 0, 1, 1) || { ox: 0, oy: 0, scaleX: 1, scaleY: 1 };
    })()`,
    returnByValue: true,
  });
  return evalRes.result?.value ?? { ox: 0, oy: 0, scaleX: 1, scaleY: 1 };
}

async function captureSnapshot(
  maxElements = 80,
  includeAxTree = true,
  publish = true,
): Promise<SimulatorSnapshot> {
  if (!cdp) throw new Error('Simulator is not running');
  const { frame, contextId } = await resolveActivePageFrame();
  const { ox, oy, scaleX, scaleY } = await getPageFrameOffset(frame.name);

  const version = randomUUID();
  const evalRes = await cdp.send<{
    result?: { value?: { mounted: boolean; textContent: string; elements: SimulatorElement[] } };
  }>('Runtime.evaluate', {
    ...(contextId !== undefined ? { contextId } : {}),
    expression: `(() => {
      const OX = ${ox};
      const OY = ${oy};
      const SX = ${scaleX};
      const SY = ${scaleY};
      const MAX = ${Math.min(Math.max(maxElements, 1), 300)};
      const root = document.getElementById('__react-content') || document.body;
      const rendered=(${renderedContent.toString()})(false, true);
      const textContent = (root ? rendered.text(root) : '').slice(0, 4000);
      const elements = [];
      const seen = new Set();
      if (${publish}) window.__dingRefs = new Map();

      function buildSelector(el) {
        if (el.id) return '#' + CSS.escape(el.id);
        const cls = typeof el.className === 'string'
          ? el.className.trim().split(/\\s+/).filter((c) => c && !c.startsWith('a-') && !c.startsWith('am-'))
          : [];
        if (cls.length > 0) return '.' + CSS.escape(cls[0]);
        return el.tagName.toLowerCase();
      }

      function inferRole(el) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea') return 'textbox';
        if (tag === 'button' || el.getAttribute('role') === 'button') return 'button';
        if (tag === 'a') return 'link';
        if (tag === 'img' || tag === 'a-image') return 'image';
        return 'view';
      }

      const nodes = root ? root.querySelectorAll('input, textarea, button, a, [id], [class]') : [];
      for (const el of nodes) {
        if (elements.length >= MAX) break;
        const tag = el.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style') continue;
        const r = el.getBoundingClientRect();
        if (!rendered.visible(el)) continue;

        const isInput = tag === 'input' || tag === 'textarea';
        const isButton = tag === 'button' || el.getAttribute('role') === 'button';
        const rawText = rendered.text(el);
        const hasDirectText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent && n.textContent.trim());
        const hasCustomIdOrClass = Boolean(el.id || (typeof el.className === 'string' && el.className.split(/\\s+/).some((c) => c && !c.startsWith('a-') && !c.startsWith('am-'))));

        if (!isInput && !isButton && !hasDirectText && !(hasCustomIdOrClass && rawText && el.children.length <= 2)) {
          continue;
        }

        const key = Math.round(r.left) + ':' + Math.round(r.top) + ':' + Math.round(r.width) + ':' + Math.round(r.height) + ':' + (isInput ? 'input' : rawText.slice(0, 40));
        if (seen.has(key)) continue;
        seen.add(key);

        const ref = 'e' + (elements.length + 1) + '@${version}';
        if (${publish}) window.__dingRefs.set(ref, { el, signature: el.outerHTML });
        elements.push({
          ref,
          role: inferRole(el),
          uncertainClip: rendered.uncertain(el) || rendered.uncertainText(el) || undefined,
          tag,
          text: rawText ? rawText.slice(0, 120) : undefined,
          placeholder: el.getAttribute('placeholder') || undefined,
          value: isInput ? String(el.value || '') : undefined,
          id: el.id || undefined,
          className: typeof el.className === 'string' && el.className.trim() ? el.className.trim() : undefined,
          selector: buildSelector(el),
          rect: {
            x: Math.round((OX + r.left * SX) * 100) / 100,
            y: Math.round((OY + r.top * SY) * 100) / 100,
            width: Math.round(r.width * SX * 100) / 100,
            height: Math.round(r.height * SY * 100) / 100,
          },
        });
      }
      return { mounted: !!document.getElementById('__react-content')?.firstElementChild, textContent, elements };
    })()`,
    returnByValue: true,
  });

  const val = evalRes.result?.value ?? { mounted: false, textContent: '', elements: [] };
  if (publish) lastElements = val.elements;

  let axTree: Array<{ role: string; name: string }> | undefined;
  if (includeAxTree) {
    try {
      const ax = await cdp.send<{
        nodes?: Array<{ role?: { value?: string }; name?: { value?: string } }>;
      }>('Accessibility.getFullAXTree', { frameId: frame.id });
      const exposed = [val.textContent, ...val.elements.flatMap((e) => [e.text, e.placeholder, e.value])]
        .filter(Boolean)
        .join('\n')
        .replace(/\s+/g, ' ');
      axTree = (ax.nodes ?? [])
        .filter(
          (n) =>
            n.name?.value &&
            n.role?.value !== 'InlineTextBox' &&
            exposed.includes(String(n.name.value).replace(/\s+/g, ' ')),
        )
        .slice(0, 60)
        .map((n) => ({ role: n.role?.value ?? 'unknown', name: String(n.name?.value) }));
    } catch {
      axTree = undefined;
    }
  }

  lastSnapshot = {
    device: measured,
    mounted: val.mounted,
    version,
    pageRoute: frame.name || frame.url,
    textContent: val.textContent,
    elements: val.elements,
    ...(axTree ? { axTree } : {}),
  };
  return lastSnapshot;
}

class PageError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly details: unknown,
    message: string = code,
  ) {
    super(message);
  }
}
function fail(id: string, err: unknown) {
  send({
    id,
    type: 'result',
    ok: false,
    errorCode: err instanceof PageError ? err.code : 'SDK_ERROR',
    errorMessage: err instanceof Error ? err.message : String(err),
    data: err instanceof PageError ? err.details : undefined,
  });
}
const buildState: Partial<SimulatorStatus> = { buildOwner: 'simulator', buildPhase: 'compiling' };
function compiled() {
  if (buildState.compiledAt && buildState.buildPhase === 'compiling')
    buildState.rebuiltAt = new Date().toISOString();
  buildState.compiledAt = new Date().toISOString();
  buildState.buildPhase = 'done';
  delete buildState.buildError;
  lastElements = [];
}
async function inspect(contextId: number, opts: Record<string, unknown>, checkOnly: boolean) {
  const response = await cdp!.send<{
    result: { value?: Awaited<ReturnType<typeof locate>> };
    exceptionDetails?: unknown;
  }>('Runtime.evaluate', {
    contextId,
    expression:
      '(' +
      locate.toString() +
      ')(' +
      JSON.stringify(opts) +
      ',' +
      checkOnly +
      ',(' +
      renderedContent.toString() +
      ')(' +
      !checkOnly +
      '))',
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails || !response.result.value) {
    if (checkOnly && !opts.selector) throw Error('Page context is changing');
    throw new PageError('INVALID_INPUT', {}, 'Invalid locator or page context');
  }
  if (response.result.value.uncertainClip) throw new Error('uncertain_clip');
  return response.result.value;
}
async function resolveElementForInteraction(opts: Record<string, unknown>): Promise<SimulatorElement> {
  const saved = opts.ref ? lastElements.find((e) => e.ref === opts.ref) : undefined;
  if (opts.ref && !saved) throw new PageError('STALE_REF', { ref: opts.ref });
  const { frame, contextId } = await resolveActivePageFrame();
  const result = await inspect(contextId, opts, false);
  if (result.error) throw new PageError(result.error, { candidates: result.candidates, ref: opts.ref });
  if (!result.node) throw Error('Missing element');
  const { ox, oy, scaleX, scaleY, clip } = await getPageFrameOffset(frame.name);
  if (!clip || (saved && !lastElements.includes(saved))) throw new PageError('STALE_REF', {});
  if ((await resolveActivePageFrame()).contextId !== contextId) throw new PageError('STALE_REF', {});
  const { rect, tag, text } = result.node;
  return {
    ...(saved ?? { ref: '', selector: String(opts.selector ?? ''), role: tag, tag, text }),
    rect: {
      x: ox + rect.x * scaleX,
      y: oy + rect.y * scaleY,
      width: rect.width * scaleX,
      height: rect.height * scaleY,
    },
  };
}
const normalize = (route: string) => route.split('?')[0].replace(/^\//, '');
async function waitPage(condition: WaitCondition = {}, previous?: number) {
  const end = Date.now() + (condition.timeoutMs ?? 10000);
  const connection = cdp!;
  connection.deadline = end;
  try {
    let snapshot: SimulatorSnapshot | undefined, lastError: string | undefined;
    do {
      try {
        const { contextId } = await resolveActivePageFrame();
        snapshot = await captureSnapshot(80, false, false);
        const ready = !!(
          snapshot.textContent ||
          snapshot.elements.length ||
          (condition.hidden && snapshot.mounted)
        );
        const routeMatches = !condition.route || normalize(snapshot.pageRoute) === normalize(condition.route);
        const target =
          condition.selector || condition.text
            ? (await inspect(contextId, { selector: condition.selector, text: condition.text }, true)).found
            : true;
        const match = condition.hidden
          ? condition.selector || condition.text
            ? routeMatches && !target
            : !routeMatches
          : routeMatches && target;
        if (
          (ready || (condition.selector && target)) &&
          match &&
          contextId !== previous &&
          (await resolveActivePageFrame()).contextId === contextId
        ) {
          const fresh = await captureSnapshot(80, false);
          if (
            fresh.pageRoute === snapshot.pageRoute &&
            fresh.textContent === snapshot.textContent &&
            (await resolveActivePageFrame()).contextId === contextId
          )
            return fresh;
        }
      } catch (e) {
        if (e instanceof PageError) throw e;
        lastError = String(e);
      }
      await new Promise((r) => setTimeout(r, Math.min(100, Math.max(0, end - Date.now()))));
    } while (Date.now() < end);
    throw new PageError(
      'TIMEOUT',
      {
        condition,
        pageRoute: snapshot?.pageRoute ?? null,
        snapshot: snapshot ?? lastSnapshot,
        historical: !snapshot && !!lastSnapshot,
        lastError,
      },
      'Page condition timed out',
    );
  } finally {
    connection.deadline = undefined;
  }
}
const born = new Map<number, number>();
// Bind the first replacement page to Lyra's worker teardown and a fresh
// iframe. A context created later (including a same-frame reload) cannot
// claim a historical build. Do not store socket payloads or URLs.
function trackReplacement(connection: CdpClient) {
  const attached = new Set<string>();
  const candidates = new Map<string, number>();
  let teardown = -1;
  let claimed = -1;
  connection.on('Network.webSocketFrameReceived', ({ response }) => {
    const raw = (response as { payloadData?: string })?.payloadData;
    if (!raw || raw.length > 512 || !raw.includes('"Destroy"')) return;
    try {
      const msg = JSON.parse(raw);
      const b = updates.build;
      if (
        msg.direction === 'proxy2engine' &&
        msg.type === 'Destroy' &&
        msg.response === true &&
        b.phase === 'done' &&
        b.mode === 'build' &&
        b.finished &&
        Date.now() - b.finished <= 1500
      )
        teardown = b.sequence;
    } catch {
      /* not a Lyra control message */
    }
  });
  connection.on('Page.frameAttached', ({ frameId }) => {
    if (typeof frameId === 'string') attached.add(frameId);
  });
  connection.on('Page.frameDetached', ({ frameId }) => {
    attached.delete(String(frameId));
    candidates.delete(String(frameId));
  });
  connection.on('Page.frameNavigated', ({ frame }) => {
    const { id, name } = frame as FrameInfo;
    candidates.delete(id);
    if (!name?.startsWith('/') || !attached.delete(id)) return;
    const b = updates.build;
    if (
      b.phase !== 'done' ||
      b.mode !== 'build' ||
      !b.finished ||
      b.uncertain ||
      claimed === b.sequence ||
      Date.now() - b.finished > 2500
    )
      return;
    // Lyra has already destroyed the engine on a failed build. A fresh
    // frame during repair may only establish readiness, never content.
    if (teardown !== b.sequence && !(b.recovering && Date.now() - b.finished <= 1500)) return;
    claimed = b.sequence;
    candidates.set(id, teardown === b.sequence ? b.sequence : -b.sequence - 1);
  });
  return (frameId: string) => {
    const sequence = candidates.get(frameId);
    candidates.delete(frameId);
    return sequence ?? -1;
  };
}

const updates = new UpdateWatch(async (expect) => {
  const { frame, contextId } = await resolveActivePageFrame();
  const snap = await captureSnapshot(1, false, false);
  const check = expect ? await inspect(contextId, { ...expect }, true) : undefined;
  if ((await resolveActivePageFrame()).contextId !== contextId || (expect && check?.count === undefined))
    throw Error('Page changing');
  return {
    context: contextId,
    born: born.get(contextId) ?? -1,
    route: frame.name!,
    ready: Boolean(snap.mounted || snap.textContent || snap.elements.length),
    ambiguous: Boolean((expect?.style || expect?.value !== undefined) && (check?.count ?? 0) > 1),
    matched: !expect
      ? undefined
      : expect.hidden
        ? !check?.found
        : Boolean(
            check?.found &&
            (!expect.style || check.styleMatches) &&
            (expect.value === undefined || check.valueMatches),
          ),
  };
});

const waiting = new Map<string, AbortController>();
async function waitUpdate(id: string, payload: Record<string, unknown>) {
  const controller = new AbortController();
  waiting.set(id, controller);
  try {
    return await cdpCancellation.run(controller.signal, () =>
      updates.wait(
        String(payload.baseline),
        (payload.wait as WaitCondition).timeoutMs!,
        id,
        controller.signal,
      ),
    );
  } finally {
    waiting.delete(id);
    controller.abort();
  }
}

async function control(id: string, command: string, payload: Record<string, unknown>) {
  if (command === 'update_baseline' || command === 'wait_update') {
    const data =
      command === 'update_baseline'
        ? await updates
            .baseline(payload.verify as Expectation | undefined)
            .catch((error) => ({
              reason:
                error instanceof Error && error.message === 'uncertain_clip'
                  ? 'uncertain_clip'
                  : 'invalid_target_or_unavailable_page',
            }))
        : await waitUpdate(id, payload);
    if ('reason' in data && data.reason) {
      const code =
        data.reason === 'build_failed'
          ? 'BUILD_FAILED'
          : [
                'build_pending',
                'no_update',
                'page_unavailable',
                'page_not_ready',
                'old_document',
                'settling',
                'expectation_unmet',
              ].includes(data.reason)
            ? 'TIMEOUT'
            : 'INVALID_INPUT';
      throw new PageError(code, data);
    }
    send({ id, type: 'result', ok: true, data });
    return;
  }
  if (command === 'observe') {
    const { contextId, frame } = await resolveActivePageFrame();
    const check = await inspect(contextId, payload, true);
    if (check.count === undefined || (await resolveActivePageFrame()).contextId !== contextId)
      throw Error('Page changing');
    send({
      id,
      type: 'result',
      ok: true,
      data: {
        count: check.count,
        valueMatches: check.valueMatches,
        routeMatches: !!frame.name && normalize(frame.name) === normalize(String(payload.route ?? '')),
      },
    });
    return;
  }
  if (command === 'mock') {
    const data = await mocks.run(payload as { action: string });
    send({ id, type: 'result', ok: true, data });
    return;
  }
  if (command === 'network') {
    if (!browserNetwork || !logicNetwork) throw Error('Network unavailable');
    if (payload.action !== 'status') {
      const profile = (payload.action === 'reset' ? 'normal' : payload.action) as Profile;
      const latency = profile === 'weak' ? Number(payload.latencyMs ?? 800) : 0;
      await browserNetwork.set(profile, latency);
      logicNetwork.profile = profile;
      logicNetwork.latencyMs = latency;
    }
    await logicNetwork.sync();
    send({
      id,
      type: 'result',
      ok: true,
      data: {
        running: true,
        profile: logicNetwork.profile,
        latencyMs: logicNetwork.latencyMs,
        logicAPIs: logicNetwork.supported,
        chrome: browserNetwork.available,
      },
    });
    return;
  }
  const wait = { ...(payload.wait as WaitCondition) };
  if (command === 'batch_screenshot') {
    send({ id, type: 'result', ok: true, data: await batch(payload, wait) });
    return;
  }
  if (command === 'set_device' || command === 'reset_device') {
    const original = device;
    try {
      const input = payload.device as DeviceInput;
      const next =
        command === 'reset_device'
          ? resolveDevice()
          : resolveDevice(
              !input.preset && !input.width && !input.height
                ? {
                    ...device,
                    ...input,
                    ...(input.orientation && input.orientation !== device.orientation
                      ? { safeArea: input.safeArea }
                      : {}),
                  }
                : input,
            );
      const snapshot = await switchDevice(next, wait);
      send({
        id,
        type: 'result',
        ok: true,
        data: { ready: true, device: measured, pageRoute: snapshot.pageRoute, snapshot },
      });
    } catch (e) {
      if (original !== device) await switchDevice(original, {});
      throw e;
    }
    return;
  }
  if (command === 'get_device') {
    const { frame } = await resolveActivePageFrame();
    send({ id, type: 'result', ok: true, data: { device: measured, pageRoute: frame.name } });
    return;
  }
  if (command === 'status' || command === 'get_route') {
    let snap: SimulatorSnapshot | undefined;
    try {
      snap = await captureSnapshot(30, false, false);
    } catch {}
    send({
      id,
      type: 'result',
      ok: true,
      data: {
        ...buildState,
        update: updates.status(!!snap),
        device: snap?.device,
        running: !!cdp,
        ready: !!(snap?.elements.length || snap?.textContent || snap?.mounted),
        pageRoute: snap?.pageRoute,
        projectPath: currentProjectPath,
        chromePath: currentChromePath,
        simulatorUrl: currentSimulatorUrl,
        startedAt,
      },
    });
    return;
  }
  let previous: number | undefined;
  if (command === 'get_pages' || command === 'navigate' || command === 'back') {
    const page = String(payload.page ?? '');
    if (
      command === 'navigate' &&
      (!/^\/?[\w.-]+(?:\/[\w.-]+)*$/.test(page) || page.split('/').some((s) => s === '.' || s === '..'))
    )
      throw new PageError('INVALID_INPUT', {}, 'Expected a local page path');
    previous = (await resolveActivePageFrame()).contextId;
    if (command !== 'get_pages') updates.navigate();
    const pages = await runtimePages(
      command,
      '/' + normalize(page) + (payload.pageQuery ? '?' + payload.pageQuery : ''),
    );
    if (command === 'get_pages') {
      send({
        id,
        type: 'result',
        ok: true,
        data: { pages: pages.map((p) => '/' + normalize(p)), pageRoute: '/' + normalize(pages.at(-1) ?? '') },
      });
      return;
    }
    wait.route ??= command === 'navigate' ? page : pages.at(-2);
  }
  if (command === 'reload') {
    updates.navigate();
    previous = (await resolveActivePageFrame().catch(() => undefined))?.contextId;
    contextsByFrame.clear();
    lastElements = [];
    await cdp!.send('Page.reload', { ignoreCache: true });
  }
  const snapshot = await waitPage(wait, previous);
  await mocks.refresh();
  send({
    id,
    type: 'result',
    ok: true,
    data: {
      ready: true,
      pageRoute: snapshot.pageRoute,
      snapshot,
      ...(command === 'reload' ? { reloaded: true } : {}),
    },
  });
}
// minidev 2.2.5 returns URLs, not a launcher disposal handle. This process
// runs a single simulator only. Track the actual children, never names or ports.
const children = new Set<ChildProcess>();
channel('child_process').subscribe((message) => {
  const child = (message as { process: ChildProcess }).process;
  child.once('spawn', () => {
    children.add(child);
    child.once('exit', () => children.delete(child));
    if (closing) child.kill('SIGTERM');
  });
});

async function stopHelpers() {
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    }
    const until = Date.now() + 350;
    while (children.size && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    if (!children.size) break;
  }
}

let cleaning: Promise<void> | undefined;
function cleanupResources() {
  return (cleaning ??= disposeResources().finally(() => {
    cleaning = undefined;
  }));
}
async function disposeResources(): Promise<void> {
  lastSnapshot = undefined;
  browserNetwork?.dispose();
  logicNetwork?.dispose();
  browserNetwork = undefined;
  logicNetwork = undefined;
  stopRuntime();
  if (cdp) {
    cdp.close();
    cdp = undefined;
  }
  contextsByFrame.clear();
  lastElements = [];
  if (chromeProc && !chromeProc.killed && chromeProc.exitCode === null && !chromeProc.signalCode) {
    const proc = chromeProc;
    await new Promise<void>((resolve) => {
      proc.once('exit', () => resolve());
      proc.kill('SIGTERM');
      setTimeout(() => {
        if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGKILL');
        resolve();
      }, 900).unref();
    });
  }
  chromeProc = undefined;
  if (devServer) {
    try {
      await Promise.race([devServer.stop(), new Promise((r) => setTimeout(r, 1200).unref())]);
    } catch {
      // ignore stop errors
    }
    devServer = undefined;
  }
  await stopHelpers();
  if (chromeProfileDir) {
    await fs.rm(chromeProfileDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    chromeProfileDir = undefined;
  }
  currentProjectPath = undefined;
  currentSimulatorUrl = undefined;
  startedAt = undefined;
}

async function handleStart(id: string, payload: Record<string, unknown>): Promise<void> {
  activeCommandId = id;
  const projectPath = String(payload.projectPath);
  const page = typeof payload.page === 'string' ? payload.page : undefined;
  const pageQuery = typeof payload.pageQuery === 'string' ? payload.pageQuery : undefined;
  const requestedChrome = typeof payload.chromePath === 'string' ? payload.chromePath : undefined;

  await cleanupResources();

  const chromePath = await findChromeExecutable(requestedChrome);
  if (!chromePath) {
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: 'CHROME_NOT_FOUND',
      errorMessage: '未找到可用的 Google Chrome / Chromium 可执行文件',
      remediation: '安装 Google Chrome 或通过环境变量 CHROME_PATH / 参数 chromePath 显式指定浏览器路径',
    });
    return;
  }

  const { api: minidev, loadError } = await loadMinidev();
  if (!minidev || !minidev.dev || !minidev.devWebSimulator) {
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: loadError ? 'SDK_ERROR' : 'DEPENDENCY_MISSING',
      errorMessage: loadError
        ? `加载 minidev SDK 失败: ${loadError}`
        : '未检测到 minidev SDK（Web 模拟器需要本地 minidev 依赖）',
      remediation: '执行 npm i minidev 后重试',
    });
    return;
  }

  try {
    let resolveDone: (() => void) | undefined;
    const compileDone = new Promise<void>((r) => {
      resolveDone = r;
    });
    if (closing) return;
    const build = await minidev.dev({ project: projectPath, hmr: true }, () => {
      if (!devServer) compiled();
      resolveDone?.();
    });
    devServer = build.devServer;
    for (const event of ['compile', 'hmr-compiling'] as const)
      devServer?.on(event, () => {
        updates.event(event, event === 'compile' && compileContinuation());
        buildState.buildPhase = 'compiling';
        delete buildState.buildError;
        lastElements = [];
      });
    devServer?.on('done', (result) => {
      if ((result as { success?: boolean })?.success === false) {
        updates.event('error');
        buildState.buildPhase = 'error';
        buildState.buildError = 'error';
        lastElements = [];
        return;
      }
      updates.event('done');
      compiled();
      resolveDone?.();
    });
    devServer?.on('hmr-done', () => {
      updates.event('hmr-done');
      buildState.buildPhase = 'done';
      buildState.hmrAt = buildState.compiledAt = new Date().toISOString();
      delete buildState.buildError;
      lastElements = [];
    });
    for (const event of ['error', 'hmr-error'] as const)
      devServer?.on(event, () => {
        updates.event(event);
        buildState.buildPhase = 'error';
        buildState.buildError = event;
        lastElements = [];
      });
    await Promise.race([compileDone, new Promise((r) => setTimeout(r, 10_000))]);

    if (closing) return;
    const sim = await minidev.devWebSimulator(
      {
        autoOpen: false,
        clientType: 'alipay',
        ...(page ? { page } : {}),
        ...(pageQuery ? { pageQuery } : {}),
      },
      build,
    );
    const simUrl = sim.bundled;
    if (!simUrl) {
      throw new Error('minidev.devWebSimulator did not return a bundled simulator URL');
    }

    if (closing) return;
    chromeProfileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-sim-chrome-'));
    if (closing) {
      await fs.rm(chromeProfileDir, { recursive: true, force: true });
      return;
    }
    chromeProc = spawn(
      chromePath,
      [
        '--headless=new',
        ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
        '--remote-debugging-port=0',
        `--user-data-dir=${chromeProfileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        '--window-size=1280,900',
        simUrl,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    const wsBrowser = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for Chrome DevTools port')), 15_000);
      chromeProc?.stderr?.on('data', (chunk: Buffer) => {
        const m = chunk.toString('utf8').match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      chromeProc?.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      chromeProc?.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Chrome exited prematurely with code ${code ?? 'unknown'}`));
      });
    });

    const baseHttp = wsBrowser.replace(/^ws:/, 'http:').replace(/\/devtools\/.*$/, '');
    let pageTarget: { type: string; webSocketDebuggerUrl?: string } | undefined;
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setTimeout(r, 300));
      try {
        const targets = await httpGetJson<Array<{ type: string; webSocketDebuggerUrl?: string }>>(
          `${baseHttp}/json`,
        );
        pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (pageTarget) break;
      } catch {
        // retry
      }
    }
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Could not find Chrome page target for Web Simulator');
    }

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    const connection = cdp;
    const disconnected = () => {
      if (cdp === connection) shutdown();
    };
    cdp.on('disconnected', disconnected);
    chromeProc.once('exit', disconnected);
    const claim = trackReplacement(connection);
    cdp.on('Runtime.executionContextsCleared', () => {
      born.clear();
      contextsByFrame.clear();
      lastElements = [];
    });
    cdp.on('Runtime.executionContextDestroyed', (p) => {
      born.delete(Number(p.executionContextId));
      for (const [k, v] of contextsByFrame) if (v === p.executionContextId) contextsByFrame.delete(k);
    });
    cdp.on('Runtime.executionContextCreated', (p) => {
      const ctx = p.context as
        { id?: number; auxData?: { frameId?: string; isDefault?: boolean } } | undefined;
      if (ctx?.id !== undefined && ctx.auxData?.frameId && ctx.auxData.isDefault) {
        born.set(ctx.id, claim(ctx.auxData.frameId));
        contextsByFrame.set(ctx.auxData.frameId, ctx.id);
      }
    });
    observeConsole((type, message) =>
      send({
        id: activeCommandId,
        type: 'event',
        level: type === 'error' ? 'error' : type === 'warning' || type === 'warn' ? 'warn' : 'info',
        message: '[logic] ' + diagnosticLabel(message),
      }),
    );
    const isPageContext = (id: unknown) =>
      Array.from(contextsByFrame).some(
        ([frame, context]) => context === id && browserNetwork?.hasFrame(frame),
      );
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (!isPageContext(p.executionContextId)) return;
      const typeStr = String(p.type ?? 'log');
      const level =
        typeStr === 'error'
          ? 'error'
          : typeStr === 'warning' || typeStr === 'warn'
            ? 'warn'
            : typeStr === 'debug'
              ? 'debug'
              : 'info';
      const first = Array.isArray(p.args) ? p.args[0] : undefined;
      const msg = diagnosticLabel(typeof first?.value === 'string' ? first.value : '[object]');
      if (msg) {
        send({ id: activeCommandId, type: 'event', level, message: `[simulator] ${msg}` });
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      if (!isPageContext((p.exceptionDetails as { executionContextId?: number })?.executionContextId)) return;
      const details = p.exceptionDetails as
        { text?: string; exception?: { description?: string } } | undefined;
      const msg = `${details?.text ?? 'Runtime exception'} ${details?.exception?.description ?? ''}`.trim();
      send({
        id: activeCommandId,
        type: 'event',
        level: 'error',
        message: `[simulator exception] ${diagnosticLabel(msg)}`,
      });
    });

    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    browserNetwork = new BrowserNetwork(cdp, new URL(simUrl).origin, reportNetwork);
    await browserNetwork
      .start()
      .catch(() => send({ id, type: 'event', level: 'warn', message: 'Network monitoring unavailable' }));
    logicNetwork = new LogicNetwork(reportNetwork, () => mocks.refresh());
    logicNetwork.start();
    await cdp.send('DOM.enable');
    await cdp.send('Accessibility.enable');
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });

    await changeMetrics(resolveDevice(payload.device as DeviceInput));
    let initial: SimulatorSnapshot | undefined;
    try {
      initial = await waitPage({ timeoutMs: 15000, route: page, ...(payload.wait as WaitCondition) });
    } catch (err) {
      if (payload.wait || page || !(err instanceof PageError)) throw err;
      send({
        id,
        type: 'event',
        level: 'warn',
        message: 'Page not ready. Use wait_for to retry.',
        data: err.details,
      });
    }
    await logicNetwork.sync();
    currentProjectPath = projectPath;
    currentSimulatorUrl = simUrl;
    currentChromePath = chromePath;
    startedAt = new Date().toISOString();

    const status: SimulatorStatus = {
      running: true,
      projectPath: currentProjectPath,
      simulatorUrl: currentSimulatorUrl,
      ...buildState,
      update: updates.status(!!initial),
      device: measured,
      ready: !!initial,
      pageRoute: initial?.pageRoute,
      startedAt,
      chromePath: currentChromePath,
    };
    send({ id, type: 'result', ok: true, data: status });
  } catch (err) {
    await cleanupResources();
    if (err instanceof PageError) return fail(id, err);
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: 'SDK_ERROR',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  }
}

async function handleSnapshot(id: string, payload: Record<string, unknown>): Promise<void> {
  if (!cdp) {
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: 'SIMULATOR_NOT_RUNNING',
      errorMessage: '模拟器尚未启动',
    });
    return;
  }
  try {
    const maxElements = typeof payload.maxElements === 'number' ? payload.maxElements : 80;
    const includeAxTree = payload.includeAxTree !== false;
    const snap = await captureSnapshot(maxElements, includeAxTree);
    send({ id, type: 'result', ok: true, data: snap });
  } catch (err) {
    fail(id, err);
  }
}

async function handleInteract(id: string, payload: Record<string, unknown>): Promise<void> {
  if (!cdp) {
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: 'SIMULATOR_NOT_RUNNING',
      errorMessage: '模拟器尚未启动',
    });
    return;
  }
  try {
    const action = String(payload.action) as SimulatorInteractOptions['action'];
    const ref = typeof payload.ref === 'string' ? payload.ref : undefined;
    const selector = typeof payload.selector === 'string' ? payload.selector : undefined;
    const text = typeof payload.text === 'string' ? payload.text : undefined;
    const value = typeof payload.value === 'string' ? payload.value : '';
    const deltaY = typeof payload.deltaY === 'number' ? payload.deltaY : 300;
    const waitAfterMs = typeof payload.waitAfterMs === 'number' ? payload.waitAfterMs : 400;
    const returnSnapshot = payload.returnSnapshot !== false;

    let matched: SimulatorElement | undefined;
    const { contextId, frame } = await resolveActivePageFrame();
    if (ref || selector || text || Object.keys(payload.attributes ?? {}).length)
      matched = await resolveElementForInteraction(payload);
    const { clip } = await getPageFrameOffset(frame.name);
    if (!clip || (await resolveActivePageFrame()).contextId !== contextId)
      throw new PageError('STALE_REF', {});
    // A pull gesture may temporarily displace the frame. Only target its visible intersection.
    const bottom = Math.min(device.height, clip.y + clip.height);
    clip.y = Math.max(0, clip.y);
    clip.height = bottom - clip.y;
    const box = matched?.rect ?? clip;
    const cx = Number(payload.x ?? box.x + box.width / 2),
      cy = Number(payload.y ?? box.y + box.height / 2);
    const bounds = () => new PageError('INVALID_INPUT', { clip }, 'Coordinates outside visible page');
    if (!inside(clip, cx, cy)) throw bounds();
    if (['tap', 'long_press', 'drag', 'swipe', 'pull_refresh', 'load_more'].includes(action)) {
      if (!(await gesture(cdp, payload as unknown as SimulatorInteractOptions, clip, cx, cy))) throw bounds();
    } else if (action === 'hide_keyboard') {
      await cdp.send('Runtime.evaluate', { contextId, expression: 'document.activeElement?.blur()' });
    } else if (action === 'key') {
      for (const type of ['keyDown', 'keyUp'])
        await cdp.send('Input.dispatchKeyEvent', {
          type,
          key: payload.key,
          code: payload.key,
          windowsVirtualKeyCode: (
            {
              Enter: 13,
              Tab: 9,
              Escape: 27,
              Backspace: 8,
              ArrowLeft: 37,
              ArrowUp: 38,
              ArrowRight: 39,
              ArrowDown: 40,
            } as Record<string, number>
          )[String(payload.key)],
        });
    } else if (action === 'input') {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: cx,
        y: cy,
        button: 'left',
        clickCount: 1,
      });
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: cx,
        y: cy,
        button: 'left',
        clickCount: 1,
      });
      await new Promise((r) => setTimeout(r, 120));
      await cdp.send('Input.insertText', { text: value });
    } else if (action === 'clear') {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: cx,
        y: cy,
        button: 'left',
        clickCount: 3,
      });
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: cx,
        y: cy,
        button: 'left',
        clickCount: 3,
      });
      await new Promise((r) => setTimeout(r, 80));
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace' });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace' });
    } else if (action === 'scroll') {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: cx,
        y: cy,
        deltaX: 0,
        deltaY,
      });
    }

    if (!payload.wait && waitAfterMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(waitAfterMs, 5000)));
    }

    const waited = payload.wait
      ? await waitPage(payload.wait as WaitCondition).catch((e) => {
          if (e instanceof PageError)
            throw new PageError(e.code, { ...(e.details as object), action, dispatched: true }, e.message);
          throw e;
        })
      : undefined;
    const snapshot = returnSnapshot ? (waited ?? (await captureSnapshot(80, false))) : undefined;
    send({
      id,
      type: 'result',
      ok: true,
      data: { action, dispatched: true, matchedElement: matched, ...(snapshot ? { snapshot } : {}) },
    });
  } catch (err) {
    fail(id, err);
  }
}

async function getPhonePanelClip(): Promise<SimulatorRect | undefined> {
  if (!cdp) return undefined;
  const evalRes = await cdp.send<{ result?: { value?: SimulatorRect | null } }>('Runtime.evaluate', {
    expression: `(() => {
      for (const ifr of document.querySelectorAll('iframe')) {
        const src = ifr.src || '';
        const name = ifr.name || '';
        if (src.includes('/lyra/index.html') || name.includes('lyra')) {
          const r = ifr.getBoundingClientRect();
          if (r.width > 100 && r.height > 200) {
            return { x: r.left, y: r.top, width: r.width, height: r.height };
          }
        }
      }
      return null;
    })()`,
    returnByValue: true,
  });
  return evalRes.result?.value ?? undefined;
}

async function handleScreenshot(id: string, payload: Record<string, unknown>): Promise<void> {
  if (!cdp) {
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: 'SIMULATOR_NOT_RUNNING',
      errorMessage: '模拟器尚未启动',
    });
    return;
  }
  try {
    const clipMode =
      payload.clipMode === 'page' || payload.clipMode === 'full' || payload.clipMode === 'phone'
        ? payload.clipMode
        : payload.fullFrame
          ? 'full'
          : 'phone';
    const savePath =
      typeof payload.savePath === 'string' && payload.savePath.trim()
        ? path.resolve(payload.savePath)
        : path.join(os.tmpdir(), `dingtalk-sim-${Date.now()}.png`);

    let clip: SimulatorRect | undefined;
    if (clipMode !== 'full') await resolveActivePageFrame();
    if (clipMode === 'phone') {
      clip = await getPhonePanelClip();
      if (!clip) {
        const { frame } = await resolveActivePageFrame();
        clip = (await getPageFrameOffset(frame.name)).clip;
      }
    } else if (clipMode === 'page') {
      const { frame } = await resolveActivePageFrame();
      clip = (await getPageFrameOffset(frame.name)).clip;
    }

    if (clipMode !== 'full' && !clip) throw Error('Page clip unavailable');
    const { bytes, base64, dimensions } = await capturePng(savePath, clip);
    const res = {
      filePath: savePath,
      device: measured,
      ...dimensions,
      bytes,
      clipped: Boolean(clip),
      base64,
      ...(clip ? { clip } : {}),
    };
    send({ id, type: 'result', ok: true, data: res });
  } catch (err) {
    fail(id, err);
  }
}

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  for (const controller of waiting.values()) controller.abort();
  void cleanupResources().finally(() => process.exit(0));
}
process.on('disconnect', shutdown);
process.on('SIGTERM', shutdown);
process.on(
  'message',
  (
    raw:
      ParentToWorkerMessage | { type: 'endpoint'; url: string } | { type: 'cancel' | 'accepted'; id: string },
  ) => {
    if ('type' in raw) {
      if (raw.type === 'endpoint') setEndpoint(raw.url);
      else if (raw.type === 'shutdown') shutdown();
      else {
        if (raw.type === 'cancel') waiting.get(raw.id)?.abort();
        updates.settle(raw.id, raw.type === 'accepted');
      }
      return;
    }
    if (closing) return;
    const { command, id, payload } = raw;
    const handler =
      command === 'start'
        ? handleStart
        : command === 'snapshot'
          ? handleSnapshot
          : command === 'interact'
            ? handleInteract
            : command === 'screenshot'
              ? handleScreenshot
              : undefined;
    void (handler ? handler(id, payload) : control(id, command, payload)).catch((err) => fail(id, err));
  },
);
