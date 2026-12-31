import fs from 'node:fs/promises';
import path from 'node:path';

export const BRIDGE_DIR_NAME = '.dingtalk-dev-mcp';
export const BRIDGE_FILE_NAME = 'log-bridge.js';

export interface BridgePresence {
  bridgeFileExists: boolean;
  bridgeFilePath: string;
  appJsReferenceLines: number[];
}

export class LogBridgeManager {
  getBridgePaths(projectPath: string): { dirPath: string; filePath: string; relativeRequire: string } {
    const absProject = path.resolve(projectPath);
    const dirPath = path.join(absProject, BRIDGE_DIR_NAME);
    const filePath = path.join(dirPath, BRIDGE_FILE_NAME);
    return {
      dirPath,
      filePath,
      relativeRequire: `./${BRIDGE_DIR_NAME}/log-bridge`,
    };
  }

  generateSnippet(ingestUrl: string, sessionToken: string): string {
    return `/* AUTO-GENERATED DEV-ONLY LOG BRIDGE by dingtalk-dev-mcp. DO NOT SHIP TO PRODUCTION. */
(function () {
  if (typeof globalThis !== 'undefined' && globalThis.__DINGTALK_DEV_MCP_BRIDGE__) {
    return;
  }
  var INGEST_URL = ${JSON.stringify(ingestUrl)};
  var BRIDGE_TOKEN = ${JSON.stringify(sessionToken)};

  function safeStringify(args) {
    try {
      var parts = [];
      for (var i = 0; i < args.length; i++) {
        var item = args[i];
        if (typeof item === 'string') parts.push(item);
        else if (item instanceof Error) parts.push(item.stack || item.message);
        else parts.push(JSON.stringify(item));
      }
      return parts.join(' ');
    } catch (_e) {
      return '[unserializable log]';
    }
  }

  var rawRequest = null;
  if (typeof dd !== 'undefined' && typeof dd.httpRequest === 'function') {
    rawRequest = dd.httpRequest.bind(dd);
  } else if (typeof my !== 'undefined' && typeof my.request === 'function') {
    rawRequest = my.request.bind(my);
  }

  function sendLog(level, category, message, data) {
    if (!rawRequest) return;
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
    } catch (_e) {}
  }

  ['debug', 'log', 'info', 'warn', 'error'].forEach(function (method) {
    if (typeof console === 'undefined' || typeof console[method] !== 'function') return;
    var orig = console[method].bind(console);
    console[method] = function () {
      var level = method === 'log' ? 'info' : method;
      sendLog(level, 'console', safeStringify(arguments));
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
          sendLog('info', 'network', (opts.method || 'GET') + ' ' + opts.url + ' -> ' + (res && res.status), {
            durationMs: Date.now() - started,
            status: res && res.status
          });
          if (typeof opts.success === 'function') opts.success(res);
        },
        fail: function (err) {
          sendLog('error', 'network', (opts.method || 'GET') + ' ' + opts.url + ' FAILED: ' + safeStringify([err]), {
            durationMs: Date.now() - started
          });
          if (typeof opts.fail === 'function') opts.fail(err);
        }
      });
      return origHttp(wrapped);
    };
  }

  var api = {
    captureError: function (err) {
      sendLog('error', 'app.onError', safeStringify([err]));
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

  async installFile(
    projectPath: string,
    collectorInfo: { ingestUrl: string; sessionToken: string },
  ): Promise<{ filePath: string; integrationSnippet: string }> {
    const { dirPath, filePath, relativeRequire } = this.getBridgePaths(projectPath);
    await fs.mkdir(dirPath, { recursive: true });
    await fs.writeFile(
      filePath,
      this.generateSnippet(collectorInfo.ingestUrl, collectorInfo.sessionToken),
      'utf8',
    );
    return {
      filePath,
      integrationSnippet: `const __bridge = require('${relativeRequire}');\n// 在 App({ onError(err) { __bridge.captureError(err); } }) 中可选上报未捕获异常`,
    };
  }

  async detectPresence(projectPath: string): Promise<BridgePresence> {
    const absProject = path.resolve(projectPath);
    const { filePath } = this.getBridgePaths(absProject);
    let bridgeFileExists = false;
    try {
      await fs.access(filePath);
      bridgeFileExists = true;
    } catch {
      bridgeFileExists = false;
    }

    const appJsReferenceLines: number[] = [];
    const appJsPath = path.join(absProject, 'app.js');
    try {
      const content = await fs.readFile(appJsPath, 'utf8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes('log-bridge')) {
          appJsReferenceLines.push(idx + 1);
        }
      });
    } catch {
      // app.js may not exist
    }

    return {
      bridgeFileExists,
      bridgeFilePath: filePath,
      appJsReferenceLines,
    };
  }

  async cleanup(projectPath: string): Promise<{
    removedBridgeFile: boolean;
    remainingAppJsReferenceLines: number[];
  }> {
    const absProject = path.resolve(projectPath);
    const { dirPath, filePath } = this.getBridgePaths(absProject);
    let removedBridgeFile = false;
    try {
      await fs.unlink(filePath);
      removedBridgeFile = true;
      const leftover = await fs.readdir(dirPath);
      if (leftover.length === 0) {
        await fs.rmdir(dirPath);
      }
    } catch {
      removedBridgeFile = false;
    }

    const presence = await this.detectPresence(absProject);
    return {
      removedBridgeFile,
      remainingAppJsReferenceLines: presence.appJsReferenceLines,
    };
  }
}
