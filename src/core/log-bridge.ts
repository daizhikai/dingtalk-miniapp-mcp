import { parse } from 'acorn';
import { safePath, methodName } from './network-store.js';
import { diagnosticLabel } from '../utils/diagnostic.js';
import fs from 'node:fs/promises';
import path from 'node:path';

import { catalog, createDd } from './dd-runtime.js';
import { createHash, randomUUID } from 'node:crypto';

const managedRequire = "require('./.dingtalk-dev-mcp/dd-mock'); // dingtalk-miniapp-mcp:managed";
// Parse the whole prologue so comments, ASI, escaped strings and inline directives
// retain their original meaning. Offsets are JS string offsets, including the BOM.
function insertionPoint(text: string) {
  const bom = Number(text.startsWith('\uFEFF'));
  const source = text.slice(bom);
  const options = { ecmaVersion: 'latest', allowHashBang: true } as const;
  let program;
  try {
    program = parse(source, { ...options, sourceType: 'script' });
  } catch {
    program = parse(source, { ...options, sourceType: 'module' });
  }
  for (const node of program.body) {
    if (!('directive' in node && typeof node.directive === 'string')) return bom + node.start;
  }
  // No following statement. Refuse ambiguous end-of-line comments/unterminated directives.
  if (source && !/[;\n\r]\s*$/.test(source)) throw Error('No safe insertion point');
  return text.length;
}
function insertManaged(text: string) {
  const at = insertionPoint(text);
  const newline = text.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  const next = text.slice(0, at) + managedRequire + newline + text.slice(at);
  if (insertionPoint(next) !== at) throw Error('Unsafe preload');
  return next;
}
function removeManaged(text: string) {
  const at = text.indexOf(managedRequire);
  if (at < 0) return text;
  if (text.indexOf(managedRequire, at + 1) >= 0 || insertionPoint(text) !== at)
    throw Error('Ambiguous managed reference');
  const after = text.slice(at + managedRequire.length);
  const newline = after.match(/^(?:\r\n|\r|\n)/)?.[0];
  if (!newline) throw Error('Edited managed reference');
  return text.slice(0, at) + after.slice(newline.length);
}
const fingerprint = (content: string) => createHash('sha256').update(content).digest('hex');
function signed(content: string) {
  return '// dingtalk-miniapp-mcp ' + fingerprint(content) + '\n' + content;
}
async function readRegular(file: string) {
  const stat = await fs.lstat(file).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
    return undefined;
  });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Not a regular project file');
  const bytes = await fs.readFile(file);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw Error('Expected UTF-8');
  return { text, mode: stat.mode };
}
async function checkDirectory(dir: string) {
  const stat = await fs.lstat(dir).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
    return undefined;
  });
  if (stat && !stat.isDirectory()) throw Error('Not a managed directory');
}
async function replace(file: string, before: { text: string; mode: number } | undefined, text: string) {
  if (!before) {
    await fs.writeFile(file, text, { flag: 'wx', mode: 0o600 });
    return;
  }
  const temp = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temp, text, { flag: 'wx', mode: before.mode });
  try {
    if ((await readRegular(file))?.text !== before.text) throw Error('File changed');
    await fs.rename(temp, file);
  } finally {
    await fs.unlink(temp).catch(() => {});
  }
}
async function writeGenerated(dir: string, file: string, content: string) {
  await checkDirectory(dir);
  await fs.mkdir(dir, { recursive: true });
  const old = await readRegular(file);
  if (old && !owned(old.text)) throw Error('Existing or edited helper preserved');
  await replace(file, old, signed(content));
}
function owned(text: string) {
  return text === signed(text.slice(text.indexOf('\n') + 1));
}

async function removeOwned(file: string) {
  const old = await readRegular(file);
  if (!old || !owned(old.text)) return false;
  await fs.unlink(file);
  return true;
}
export const BRIDGE_DIR_NAME = '.dingtalk-dev-mcp';
export const BRIDGE_FILE_NAME = 'log-bridge.js';
export const DD_MOCK_FILE_NAME = 'dd-mock.js';

export interface BridgePresence {
  bridgeFileExists: boolean;
  bridgeFilePath: string;
  ddMockFileExists: boolean;
  ddMockFilePath: string;
  appJsReferenceLines: number[];
  loadOrder: 'missing' | 'mock_first' | 'bridge_first';
  managedReference: boolean;
  missingScripts: string[];
  unreferencedScripts: string[];
}

export interface DdMockOptions {
  authCode?: string;
  corpId?: string;
  userInfo?: Record<string, unknown>;
}

export class LogBridgeManager {
  getBridgePaths(projectPath: string): {
    dirPath: string;
    filePath: string;
    ddMockFilePath: string;
    relativeRequire: string;
    ddMockRelativeRequire: string;
  } {
    const absProject = path.resolve(projectPath);
    const dirPath = path.join(absProject, BRIDGE_DIR_NAME);
    const filePath = path.join(dirPath, BRIDGE_FILE_NAME);
    const ddMockFilePath = path.join(dirPath, DD_MOCK_FILE_NAME);
    return {
      dirPath,
      filePath,
      ddMockFilePath,
      relativeRequire: `./${BRIDGE_DIR_NAME}/log-bridge`,
      ddMockRelativeRequire: `./${BRIDGE_DIR_NAME}/dd-mock`,
    };
  }

  generateSnippet(ingestUrl: string, sessionToken: string): string {
    return `/* AUTO-GENERATED DEV-ONLY LOG BRIDGE by dingtalk-miniapp-mcp. DO NOT SHIP TO PRODUCTION. */
(function () {
  if (typeof globalThis !== 'undefined' && globalThis.__DINGTALK_DEV_MCP_BRIDGE__) {
    return;
  }
  var INGEST_URL = ${JSON.stringify(ingestUrl)};
  var BRIDGE_TOKEN = ${JSON.stringify(sessionToken)};

  var pathOf=${safePath.toString()};
 var methodOf=${methodName.toString()};
 var label=${diagnosticLabel.toString()};
  var rawRequest = null;
  if (typeof dd !== 'undefined' && typeof dd.httpRequest === 'function') {
    rawRequest = dd.httpRequest.bind(dd);
  } else if (typeof my !== 'undefined' && typeof my.request === 'function') {
    rawRequest = my.request.bind(my);
  }

  var sending = false;
  function sendLog(level, category, message, data) {
    if (!rawRequest || sending) return;
    sending = true;
    try {
      rawRequest({
        url: INGEST_URL,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Token': BRIDGE_TOKEN
        },
        data: JSON.stringify({
          level: level,
          category: category,
          message: String(message || ''),
          data: data
        }),
        dataType: 'json',
        fail: function () {}
      });
    } catch (_e) {} finally { sending = false; }
  }

  // The simulator already captures console events. Its request implementation
  // logs its own traffic, so forwarding those messages would feed back.
  if (!(typeof dd !== 'undefined' && dd.__isMock)) ['debug', 'log', 'info', 'warn', 'error'].forEach(function (method) {
    if (typeof console === 'undefined' || typeof console[method] !== 'function') return;
    var orig = console[method].bind(console);
    console[method] = function () {
      var level = method === 'log' ? 'info' : method;
      sendLog(level, 'console', label(typeof arguments[0] === 'string' ? arguments[0] : '[object]'));
      return orig.apply(console, arguments);
    };
  });

  if (typeof dd !== 'undefined' && typeof dd.httpRequest === 'function') {
    var origHttp = dd.httpRequest.bind(dd);
    dd.httpRequest = function (opts) {
      if (!opts || opts.url === INGEST_URL) {
        return origHttp(opts);
      }
      var started = Date.now();
      var wrapped = Object.assign({}, opts, {
        success: function (res) {
          sendLog('info', 'network', 'request', { path:pathOf(String(opts.url)),method:methodOf(opts.method),
            durationMs: Date.now() - started,
            status: Number(res && (res.status || res.statusCode)) || undefined
          });
          if (typeof opts.success === 'function') opts.success(res);
        },
        fail: function (err) {
          sendLog('error', 'network', 'failure', {path:pathOf(String(opts.url)),method:methodOf(opts.method),failed:true,status:Number(err && (err.status || err.statusCode)) || undefined,
            durationMs: Date.now() - started
          });
          if (typeof opts.fail === 'function') opts.fail(err);
        }
      });
      return origHttp(wrapped);
    };
  }

  var api = {
    mockAtInstall: typeof dd !== 'undefined' && !!dd.__isMock,
    captureError: function (err) {
      sendLog('error', 'app.onError', label(String(err)));
    }
  };
  if (typeof globalThis !== 'undefined') {
    globalThis.__DINGTALK_DEV_MCP_BRIDGE__ = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
`;
  }

  generateDdMockSnippet(options: DdMockOptions = {}): string {
    return `/* AUTO-GENERATED DEV-ONLY DD MOCK. DO NOT SHIP. */
(function(){
var root=typeof globalThis!=='undefined'?globalThis:self;
(${createDd.toString()})(root,typeof my!=='undefined'?my:{},${JSON.stringify(catalog)},${JSON.stringify(options)},'script');
if(typeof module!=='undefined'&&module.exports)module.exports=root.dd;
})();\n`;
  }

  async preload(projectPath: string) {
    const app = path.resolve(projectPath, 'app.js');
    const before = await readRegular(app);
    if (!before) throw Error('Missing app.js');
    const { dirPath, ddMockFilePath } = this.getBridgePaths(projectPath);
    await checkDirectory(dirPath);
    const old = await readRegular(ddMockFilePath);
    if (old && !owned(old.text)) throw Error('Existing file preserved');
    const already = before.text.includes(managedRequire);
    if (already) removeManaged(before.text); // Confirm it is a real, unedited prologue insertion.
    if (!already && before.text.includes('dd-mock')) throw Error('Existing reference preserved');
    const next = already ? before.text : insertManaged(before.text);
    if (!old) await this.installDdMock(projectPath, {});
    try {
      if (!already) await replace(app, before, next);
    } catch (err) {
      if (!old) await removeOwned(ddMockFilePath);
      throw err;
    }
    return this.detectPresence(projectPath);
  }

  async installFile(
    projectPath: string,
    collectorInfo: { ingestUrl: string; sessionToken: string },
  ): Promise<{ filePath: string; integrationSnippet: string }> {
    const { dirPath, filePath, relativeRequire } = this.getBridgePaths(projectPath);
    await writeGenerated(
      dirPath,
      filePath,
      this.generateSnippet(collectorInfo.ingestUrl, collectorInfo.sessionToken),
    );
    return {
      filePath,
      integrationSnippet: `const __bridge = require('${relativeRequire}');\n// 在 App({ onError(err) { __bridge.captureError(err); } }) 中可选上报未捕获异常`,
    };
  }

  async installDdMock(
    projectPath: string,
    options: DdMockOptions = {},
  ): Promise<{ filePath: string; integrationSnippet: string }> {
    const { dirPath, ddMockFilePath, ddMockRelativeRequire } = this.getBridgePaths(projectPath);
    await writeGenerated(dirPath, ddMockFilePath, this.generateDdMockSnippet(options));
    return {
      filePath: ddMockFilePath,
      integrationSnippet: `require('${ddMockRelativeRequire}'); // 放在 app.js 最顶部，仅用于本地 Web 模拟器调试，发版前务必移除`,
    };
  }

  async detectPresence(projectPath: string): Promise<BridgePresence> {
    const absProject = path.resolve(projectPath);
    const { dirPath, filePath, ddMockFilePath } = this.getBridgePaths(absProject);
    await checkDirectory(dirPath);
    const exists = async (p: string) => {
      try {
        await fs.lstat(p);
        return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('Cannot verify helper files');
        return false;
      }
    };

    const [bridgeFileExists, ddMockFileExists] = await Promise.all([
      exists(filePath),
      exists(ddMockFilePath),
    ]);

    const appJsReferenceLines: number[] = [];
    let mock = -1,
      bridge = -1,
      managedReference = false;
    const appJsPath = path.join(absProject, 'app.js');
    try {
      const content = (await readRegular(appJsPath))?.text ?? '';
      managedReference = content.includes(managedRequire);
      mock = content.indexOf('dd-mock');
      bridge = content.indexOf('log-bridge');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes('log-bridge') || line.includes('dd-mock')) {
          appJsReferenceLines.push(idx + 1);
        }
      });
    } catch {
      throw Error('Cannot verify app.js references');
    }

    return {
      bridgeFileExists,
      bridgeFilePath: filePath,
      ddMockFileExists,
      ddMockFilePath,
      appJsReferenceLines,
      managedReference,
      loadOrder: mock < 0 ? 'missing' : bridge < 0 || mock < bridge ? 'mock_first' : 'bridge_first',
      unreferencedScripts: [
        ...(mock < 0 && ddMockFileExists ? ['dd-mock'] : []),
        ...(bridge < 0 && bridgeFileExists ? ['log-bridge'] : []),
      ],
      missingScripts: [
        ...(mock >= 0 && !ddMockFileExists ? ['dd-mock'] : []),
        ...(bridge >= 0 && !bridgeFileExists ? ['log-bridge'] : []),
      ],
    };
  }

  async cleanup(
    projectPath: string,
    mockOnly = false,
  ): Promise<{
    removedBridgeFile: boolean;
    removedDdMockFile: boolean;
    remainingAppJsReferenceLines: number[];
    remainingScripts: string[];
  }> {
    const absProject = path.resolve(projectPath);
    const { dirPath, filePath, ddMockFilePath } = this.getBridgePaths(absProject);
    await checkDirectory(dirPath);
    const app = path.join(absProject, 'app.js');
    const current = await readRegular(app);
    if (current) {
      const next = removeManaged(current.text);
      if (next !== current.text) await replace(app, current, next);
    }
    const removedBridgeFile = mockOnly ? false : await removeOwned(filePath);
    const removedDdMockFile = await removeOwned(ddMockFilePath);
    try {
      const leftover = await fs.readdir(dirPath);
      if (leftover.length === 0) {
        await fs.rmdir(dirPath);
      }
    } catch {
      // dir may not exist
    }

    const presence = await this.detectPresence(absProject);
    return {
      removedBridgeFile,
      removedDdMockFile,
      remainingAppJsReferenceLines: presence.appJsReferenceLines,
      remainingScripts: [
        ...(presence.ddMockFileExists ? ['dd-mock'] : []),
        ...(presence.bridgeFileExists ? ['log-bridge'] : []),
      ],
    };
  }
}
