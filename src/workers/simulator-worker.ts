import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { CdpClient } from '../core/cdp-client.js';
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
const contextsByFrame = new Map<string, number>();
let lastElements: SimulatorElement[] = [];

function send(msg: WorkerToParentMessage): void {
  if (typeof process.send === 'function') {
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

async function loadMinidev(): Promise<{ api?: MinidevApiLike; loadError?: string }> {
  try {
    const pkgName: string = 'minidev';
    const mod = (await import(pkgName)) as Record<string, unknown>;
    const root =
      mod.default && typeof mod.default === 'object' ? (mod.default as Record<string, unknown>) : mod;
    const setSpinner = (mod.setSpinnerEnabled ?? root.setSpinnerEnabled) as
      | ((enabled: boolean) => void)
      | undefined;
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

async function resolveActivePageFrame(): Promise<{ frame: FrameInfo; contextId?: number }> {
  if (!cdp) throw new Error('Simulator is not running');
  const ft = await cdp.send<{ frameTree: FrameTreeNode }>('Page.getFrameTree');
  const frames = flattenFrameTree(ft.frameTree);
  const pageFrames = frames.filter((f) => (f.name && f.name.startsWith('/pages/')) || f.url.endsWith('/index.html'));
  const frame = pageFrames[pageFrames.length - 1] ?? frames[frames.length - 1];
  return { frame, contextId: contextsByFrame.get(frame.id) };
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
          if (isTarget) {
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
          if (!fallback && nextW > 200 && nextH > 300) {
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

async function captureSnapshot(maxElements = 80, includeAxTree = true): Promise<SimulatorSnapshot> {
  if (!cdp) throw new Error('Simulator is not running');
  const { frame, contextId } = await resolveActivePageFrame();
  const { ox, oy, scaleX, scaleY } = await getPageFrameOffset(frame.name);

  const evalRes = await cdp.send<{
    result?: { value?: { textContent: string; elements: SimulatorElement[] } };
  }>('Runtime.evaluate', {
    ...(contextId !== undefined ? { contextId } : {}),
    expression: `(() => {
      const OX = ${ox};
      const OY = ${oy};
      const SX = ${scaleX};
      const SY = ${scaleY};
      const MAX = ${Math.min(Math.max(maxElements, 1), 300)};
      const root = document.getElementById('__react-content') || document.body;
      const textContent = (root ? root.innerText : '').trim().slice(0, 4000);
      const elements = [];
      const seen = new Set();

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

      function isVisible(r) {
        return r.width > 0 && r.height > 0;
      }

      const nodes = root ? root.querySelectorAll('input, textarea, button, a, [id], [class]') : [];
      for (const el of nodes) {
        if (elements.length >= MAX) break;
        const tag = el.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style') continue;
        const r = el.getBoundingClientRect();
        if (!isVisible(r)) continue;

        const isInput = tag === 'input' || tag === 'textarea';
        const isButton = tag === 'button' || el.getAttribute('role') === 'button';
        const rawText = (el.innerText || '').trim();
        const hasDirectText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent && n.textContent.trim());
        const hasCustomIdOrClass = Boolean(el.id || (typeof el.className === 'string' && el.className.split(/\\s+/).some((c) => c && !c.startsWith('a-') && !c.startsWith('am-'))));

        if (!isInput && !isButton && !hasDirectText && !(hasCustomIdOrClass && rawText && el.children.length <= 2)) {
          continue;
        }

        const key = Math.round(r.left) + ':' + Math.round(r.top) + ':' + Math.round(r.width) + ':' + Math.round(r.height) + ':' + (isInput ? 'input' : rawText.slice(0, 40));
        if (seen.has(key)) continue;
        seen.add(key);

        const ref = 'e' + (elements.length + 1);
        elements.push({
          ref,
          role: inferRole(el),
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
      return { textContent, elements };
    })()`,
    returnByValue: true,
  });

  const val = evalRes.result?.value ?? { textContent: '', elements: [] };
  lastElements = val.elements;

  let axTree: Array<{ role: string; name: string }> | undefined;
  if (includeAxTree) {
    try {
      const ax = await cdp.send<{
        nodes?: Array<{ role?: { value?: string }; name?: { value?: string } }>;
      }>('Accessibility.getFullAXTree', { frameId: frame.id });
      axTree = (ax.nodes ?? [])
        .filter((n) => n.name?.value && n.role?.value !== 'InlineTextBox')
        .slice(0, 60)
        .map((n) => ({ role: n.role?.value ?? 'unknown', name: String(n.name?.value) }));
    } catch {
      axTree = undefined;
    }
  }

  return {
    pageRoute: frame.name || frame.url,
    textContent: val.textContent,
    elements: val.elements,
    ...(axTree ? { axTree } : {}),
  };
}

async function resolveElementForInteraction(opts: {
  ref?: string;
  selector?: string;
  text?: string;
  preferInput?: boolean;
}): Promise<SimulatorElement | undefined> {
  if (opts.ref) {
    const cached = lastElements.find((e) => e.ref === opts.ref);
    if (cached) return cached;
    await captureSnapshot(150, false);
    return lastElements.find((e) => e.ref === opts.ref);
  }

  if (!cdp) return undefined;
  const { frame, contextId } = await resolveActivePageFrame();
  const { ox, oy, scaleX, scaleY } = await getPageFrameOffset(frame.name);

  if (opts.selector) {
    const res = await cdp.send<{ result?: { value?: SimulatorElement | null } }>('Runtime.evaluate', {
      ...(contextId !== undefined ? { contextId } : {}),
      expression: `(() => {
        const sel = ${JSON.stringify(opts.selector)};
        const preferInput = ${Boolean(opts.preferInput)};
        let el = null;
        if (preferInput) {
          el = document.querySelector(sel + ' input, ' + sel + ' textarea') || document.querySelector(sel);
        } else {
          el = document.querySelector(sel);
        }
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        return {
          ref: 'sel',
          role: el.tagName.toLowerCase() === 'input' || el.tagName.toLowerCase() === 'textarea' ? 'textbox' : 'view',
          tag: el.tagName.toLowerCase(),
          text: (el.innerText || '').trim().slice(0, 120) || undefined,
          placeholder: el.getAttribute('placeholder') || undefined,
          id: el.id || undefined,
          selector: sel,
          rect: {
            x: Math.round((${ox} + r.left * ${scaleX}) * 100) / 100,
            y: Math.round((${oy} + r.top * ${scaleY}) * 100) / 100,
            width: Math.round(r.width * ${scaleX} * 100) / 100,
            height: Math.round(r.height * ${scaleY} * 100) / 100,
          },
        };
      })()`,
      returnByValue: true,
    });
    if (res.result?.value) return res.result.value;
  }

  if (opts.text) {
    const snap = await captureSnapshot(150, false);
    const needle = opts.text.trim().toLowerCase();
    const exact = snap.elements.find(
      (e) => e.text?.toLowerCase() === needle || e.placeholder?.toLowerCase() === needle,
    );
    if (exact) return exact;
    return snap.elements.find(
      (e) => e.text?.toLowerCase().includes(needle) || e.placeholder?.toLowerCase().includes(needle),
    );
  }

  return undefined;
}

async function cleanupResources(): Promise<void> {
  if (cdp) {
    cdp.close();
    cdp = undefined;
  }
  contextsByFrame.clear();
  lastElements = [];
  if (chromeProc && !chromeProc.killed) {
    chromeProc.kill('SIGKILL');
  }
  chromeProc = undefined;
  if (devServer) {
    try {
      await devServer.stop();
    } catch {
      // ignore stop errors
    }
    devServer = undefined;
  }
  if (chromeProfileDir) {
    await fs.rm(chromeProfileDir, { recursive: true, force: true }).catch(() => {});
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
    const build = await minidev.dev({ project: projectPath, hmr: true }, () => resolveDone?.());
    devServer = build.devServer;
    devServer?.once('done', () => resolveDone?.());
    await Promise.race([compileDone, new Promise((r) => setTimeout(r, 10_000))]);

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

    chromeProfileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ding-sim-chrome-'));
    chromeProc = spawn(
      chromePath,
      [
        '--headless=new',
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
        const targets = await httpGetJson<Array<{ type: string; webSocketDebuggerUrl?: string }>>(`${baseHttp}/json`);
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
    cdp.on('Runtime.executionContextCreated', (p) => {
      const ctx = p.context as { id?: number; auxData?: { frameId?: string; isDefault?: boolean } } | undefined;
      if (ctx?.id !== undefined && ctx.auxData?.frameId && ctx.auxData.isDefault) {
        contextsByFrame.set(ctx.auxData.frameId, ctx.id);
      }
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      const typeStr = String(p.type ?? 'log');
      const level =
        typeStr === 'error'
          ? 'error'
          : typeStr === 'warning' || typeStr === 'warn'
            ? 'warn'
            : typeStr === 'debug'
              ? 'debug'
              : 'info';
      const args = Array.isArray(p.args)
        ? (p.args as Array<{
            value?: unknown;
            description?: string;
            preview?: { properties?: Array<{ name?: string; value?: string }> };
          }>)
        : [];
      const msg = args
        .map((a) => {
          if (a.value !== undefined) return String(a.value);
          if (a.preview?.properties?.length) {
            const props = a.preview.properties
              .slice(0, 8)
              .map((prop) => `${prop.name}: ${prop.value}`)
              .join(', ');
            return `{ ${props} }`;
          }
          return a.description ?? '';
        })
        .join(' ');
      if (msg) {
        send({ id: activeCommandId, type: 'event', level, message: `[simulator] ${msg}` });
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      const details = p.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
      const msg = `${details?.text ?? 'Runtime exception'} ${details?.exception?.description ?? ''}`.trim();
      send({ id: activeCommandId, type: 'event', level: 'error', message: `[simulator exception] ${msg}` });
    });

    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('DOM.enable');
    await cdp.send('Accessibility.enable');
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });

    // Wait up to 8s for miniapp page content to mount
    let initialRoute: string | undefined;
    for (let i = 0; i < 16; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      try {
        const snap = await captureSnapshot(30, false);
        initialRoute = snap.pageRoute;
        if (snap.textContent.length > 0 || snap.elements.length > 0) {
          break;
        }
      } catch {
        // page frame still booting
      }
    }

    currentProjectPath = projectPath;
    currentSimulatorUrl = simUrl;
    currentChromePath = chromePath;
    startedAt = new Date().toISOString();

    const status: SimulatorStatus = {
      running: true,
      projectPath: currentProjectPath,
      simulatorUrl: currentSimulatorUrl,
      pageRoute: initialRoute,
      startedAt,
      chromePath: currentChromePath,
    };
    send({ id, type: 'result', ok: true, data: status });
  } catch (err) {
    await cleanupResources();
    send({
      id,
      type: 'result',
      ok: false,
      errorCode: 'SDK_ERROR',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  }
}

async function handleReload(id: string): Promise<void> {
  if (!cdp) {
    send({ id, type: 'result', ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: '模拟器尚未启动' });
    return;
  }
  try {
    contextsByFrame.clear();
    await cdp.send('Page.reload', { ignoreCache: true });
    await new Promise((r) => setTimeout(r, 2500));
    send({ id, type: 'result', ok: true, data: { reloaded: true } });
  } catch (err) {
    send({ id, type: 'result', ok: false, errorCode: 'SDK_ERROR', errorMessage: err instanceof Error ? err.message : String(err) });
  }
}

async function handleSnapshot(id: string, payload: Record<string, unknown>): Promise<void> {
  if (!cdp) {
    send({ id, type: 'result', ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: '模拟器尚未启动' });
    return;
  }
  try {
    const maxElements = typeof payload.maxElements === 'number' ? payload.maxElements : 80;
    const includeAxTree = payload.includeAxTree !== false;
    const snap = await captureSnapshot(maxElements, includeAxTree);
    send({ id, type: 'result', ok: true, data: snap });
  } catch (err) {
    send({ id, type: 'result', ok: false, errorCode: 'SDK_ERROR', errorMessage: err instanceof Error ? err.message : String(err) });
  }
}

async function handleInteract(id: string, payload: Record<string, unknown>): Promise<void> {
  if (!cdp) {
    send({ id, type: 'result', ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: '模拟器尚未启动' });
    return;
  }
  try {
    const action = String(payload.action) as 'tap' | 'input' | 'clear' | 'scroll';
    const ref = typeof payload.ref === 'string' ? payload.ref : undefined;
    const selector = typeof payload.selector === 'string' ? payload.selector : undefined;
    const text = typeof payload.text === 'string' ? payload.text : undefined;
    const value = typeof payload.value === 'string' ? payload.value : '';
    const deltaY = typeof payload.deltaY === 'number' ? payload.deltaY : 300;
    const waitAfterMs = typeof payload.waitAfterMs === 'number' ? payload.waitAfterMs : 400;
    const returnSnapshot = payload.returnSnapshot !== false;

    let matched: SimulatorElement | undefined;
    if (action !== 'scroll' || ref || selector || text) {
      matched = await resolveElementForInteraction({
        ref,
        selector,
        text,
        preferInput: action === 'input' || action === 'clear',
      });
      if (!matched && action !== 'scroll') {
        send({
          id,
          type: 'result',
          ok: false,
          errorCode: 'ELEMENT_NOT_FOUND',
          errorMessage: `未找到匹配元素 (${JSON.stringify({ ref, selector, text })})`,
          remediation: '先调用 ding_snapshot 查看当前页面的最新 ref、selector 和文本',
        });
        return;
      }
    }

    const cx = matched ? matched.rect.x + matched.rect.width / 2 : 200;
    const cy = matched ? matched.rect.y + matched.rect.height / 2 : 400;

    if (action === 'tap') {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else if (action === 'input') {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 120));
      await cdp.send('Input.insertText', { text: value });
    } else if (action === 'clear') {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 3 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 3 });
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

    if (waitAfterMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(waitAfterMs, 5000)));
    }

    const snapshot = returnSnapshot ? await captureSnapshot(80, false) : undefined;
    send({
      id,
      type: 'result',
      ok: true,
      data: { action, matchedElement: matched, ...(snapshot ? { snapshot } : {}) },
    });
  } catch (err) {
    send({ id, type: 'result', ok: false, errorCode: 'SDK_ERROR', errorMessage: err instanceof Error ? err.message : String(err) });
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
    send({ id, type: 'result', ok: false, errorCode: 'SIMULATOR_NOT_RUNNING', errorMessage: '模拟器尚未启动' });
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

    const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', {
      format: 'png',
      ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
    });
    const buf = Buffer.from(shot.data, 'base64');
    await fs.mkdir(path.dirname(savePath), { recursive: true });
    await fs.writeFile(savePath, buf);

    const res: SimulatorScreenshotResult = {
      filePath: savePath,
      bytes: buf.length,
      clipped: Boolean(clip),
      base64: shot.data,
      ...(clip ? { clip } : {}),
    };
    send({ id, type: 'result', ok: true, data: res });
  } catch (err) {
    send({ id, type: 'result', ok: false, errorCode: 'SDK_ERROR', errorMessage: err instanceof Error ? err.message : String(err) });
  }
}

process.on('message', (raw: ParentToWorkerMessage) => {
  if ('type' in raw && raw.type === 'shutdown') {
    void cleanupResources().finally(() => process.exit(0));
    return;
  }
  if ('command' in raw) {
    if (raw.command === 'start') void handleStart(raw.id, raw.payload);
    else if (raw.command === 'reload') void handleReload(raw.id);
    else if (raw.command === 'snapshot') void handleSnapshot(raw.id, raw.payload);
    else if (raw.command === 'interact') void handleInteract(raw.id, raw.payload);
    else if (raw.command === 'screenshot') void handleScreenshot(raw.id, raw.payload);
  }
});
