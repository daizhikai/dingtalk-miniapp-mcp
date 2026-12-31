import fs from 'node:fs/promises';
import path from 'node:path';

export const BRIDGE_DIR_NAME = '.dingtalk-dev-mcp';
export const BRIDGE_FILE_NAME = 'log-bridge.js';
export const DD_MOCK_FILE_NAME = 'dd-mock.js';

export interface BridgePresence {
  bridgeFileExists: boolean;
  bridgeFilePath: string;
  ddMockFileExists: boolean;
  ddMockFilePath: string;
  appJsReferenceLines: number[];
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

  generateDdMockSnippet(options: DdMockOptions = {}): string {
    const authCode = options.authCode ?? 'mock-dingtalk-auth-code';
    const corpId = options.corpId ?? 'ding-mock-corp-id';
    const userInfo = options.userInfo ?? { userId: 'mock-user-001', name: 'Mock Developer' };

    return `/* AUTO-GENERATED DEV-ONLY DD.* MOCK by dingtalk-miniapp-mcp. DO NOT SHIP TO PRODUCTION. */
(function () {
  var root = typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this);
  if (root && typeof root.dd !== 'undefined') {
    return;
  }
  var MOCK_AUTH_CODE = ${JSON.stringify(authCode)};
  var MOCK_CORP_ID = ${JSON.stringify(corpId)};
  var MOCK_USER_INFO = ${JSON.stringify(userInfo)};
  var myRef = root && typeof root.my !== 'undefined' ? root.my : {};

  function invokeCallback(opts, payload) {
    if (opts && typeof opts.success === 'function') opts.success(payload);
    if (opts && typeof opts.complete === 'function') opts.complete(payload);
  }

  var ddShim = {
    __isMock: true,
    corpId: MOCK_CORP_ID,
    httpRequest: function (opts) {
      if (typeof myRef.request === 'function') return myRef.request(opts);
      if (typeof myRef.httpRequest === 'function') return myRef.httpRequest(opts);
      invokeCallback(opts, { status: 200, data: {} });
    },
    getAuthCode: function (opts) {
      invokeCallback(opts, { authCode: MOCK_AUTH_CODE });
    },
    getCorpId: function (opts) {
      invokeCallback(opts, { corpId: MOCK_CORP_ID });
    },
    complexChoose: function (opts) {
      invokeCallback(opts, {
        selectedCount: 1,
        users: [{ userId: MOCK_USER_INFO.userId || 'mock-user-001', name: MOCK_USER_INFO.name || 'Mock Developer' }],
        departments: []
      });
    },
    setNavigationBar: function (opts) {
      if (typeof myRef.setNavigationBar === 'function') return myRef.setNavigationBar(opts);
      invokeCallback(opts, {});
    }
  };

  var ddProxy = typeof Proxy === 'function'
    ? new Proxy(ddShim, {
        get: function (target, prop) {
          if (prop in target) return target[prop];
          if (myRef && prop in myRef) {
            var val = myRef[prop];
            return typeof val === 'function' ? val.bind(myRef) : val;
          }
          return function (opts) {
            invokeCallback(opts, {});
          };
        }
      })
    : ddShim;

  if (root) {
    root.dd = ddProxy;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ddProxy;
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

  async installDdMock(
    projectPath: string,
    options: DdMockOptions = {},
  ): Promise<{ filePath: string; integrationSnippet: string }> {
    const { dirPath, ddMockFilePath, ddMockRelativeRequire } = this.getBridgePaths(projectPath);
    await fs.mkdir(dirPath, { recursive: true });
    await fs.writeFile(ddMockFilePath, this.generateDdMockSnippet(options), 'utf8');
    return {
      filePath: ddMockFilePath,
      integrationSnippet: `require('${ddMockRelativeRequire}'); // 放在 app.js 最顶部，仅用于本地 Web 模拟器调试，发版前务必移除`,
    };
  }

  async detectPresence(projectPath: string): Promise<BridgePresence> {
    const absProject = path.resolve(projectPath);
    const { filePath, ddMockFilePath } = this.getBridgePaths(absProject);
    const exists = async (p: string) => {
      try {
        await fs.access(p);
        return true;
      } catch {
        return false;
      }
    };

    const [bridgeFileExists, ddMockFileExists] = await Promise.all([
      exists(filePath),
      exists(ddMockFilePath),
    ]);

    const appJsReferenceLines: number[] = [];
    const appJsPath = path.join(absProject, 'app.js');
    try {
      const content = await fs.readFile(appJsPath, 'utf8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes('log-bridge') || line.includes('dd-mock')) {
          appJsReferenceLines.push(idx + 1);
        }
      });
    } catch {
      // app.js may not exist
    }

    return {
      bridgeFileExists,
      bridgeFilePath: filePath,
      ddMockFileExists,
      ddMockFilePath,
      appJsReferenceLines,
    };
  }

  async cleanup(projectPath: string): Promise<{
    removedBridgeFile: boolean;
    removedDdMockFile: boolean;
    remainingAppJsReferenceLines: number[];
  }> {
    const absProject = path.resolve(projectPath);
    const { dirPath, filePath, ddMockFilePath } = this.getBridgePaths(absProject);
    const removeOne = async (p: string): Promise<boolean> => {
      try {
        await fs.unlink(p);
        return true;
      } catch {
        return false;
      }
    };

    const removedBridgeFile = await removeOne(filePath);
    const removedDdMockFile = await removeOne(ddMockFilePath);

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
    };
  }
}
