// The same runtime is evaluated in the simulator VM and bundled into the
// optional startup script. Keep it self-contained and compatible with minidev.
export const mockOutcomes = [
  'success',
  'failure',
  'cancel',
  'denied',
  'forwarded',
  'unsupported',
  'unavailable',
] as const;
export type MockOutcome = (typeof mockOutcomes)[number];
export type MockRule = {
  outcome: 'success' | 'denied' | 'cancel' | 'failure';
  result?: Record<string, unknown>;
  error?: Record<string, unknown>;
};
export type MockConfig = {
  strict: boolean;
  rules: Record<string, MockRule>;
  storage: Record<string, unknown>;
};
export const aliases: Record<string, string> = {
  requestAuthCode: 'getAuthCode',
  getAuthUserInfo: 'getUserInfo',
  chooseUser: 'chooseContact',
  chooseUsers: 'chooseContact',
  chooseDepartment: 'chooseDepartments',
  scanCode: 'scan',
  chooseFiles: 'chooseFile',
  takePhoto: 'chooseImage',
  chooseAlbum: 'chooseImage',
  showActionSheet: 'actionSheet',
  showConfirm: 'confirm',
};
export const methods = [
  'getAuthCode',
  'getCorpId',
  'getCorpInfo',
  'getUserInfo',
  'complexChoose',
  'chooseContact',
  'chooseDepartments',
  'getLocation',
  'scan',
  'chooseImage',
  'chooseFile',
  'uploadFile',
  'showToast',
  'hideToast',
  'confirm',
  'showModal',
  'actionSheet',
  'getSystemInfo',
  'getSystemInfoSync',
  'getNetworkType',
  'getScreenInfo',
  'getScreenInfoSync',
  ...['setStorage', 'getStorage', 'removeStorage', 'clearStorage', 'getStorageInfo'].flatMap((k) => [
    k,
    k + 'Sync',
  ]),
];
export const forwards = [
  'httpRequest',
  'request',
  'navigateTo',
  'redirectTo',
  'navigateBack',
  'switchTab',
  'reLaunch',
  'setNavigationBar',
  'setNavigationBarTitle',
];
export const catalog = { methods, aliases, forwards };
type Dictionary = Record<string, any>;
type Defaults = { authCode?: string; corpId?: string; userInfo?: Record<string, unknown> };
export function createDd(
  root: Dictionary,
  platform: Dictionary,
  spec: typeof catalog,
  defaults: Defaults,
  origin: string,
) {
  if (typeof root.dd !== 'undefined' || typeof root.__dingMockControl !== 'undefined') return false;
  const own = (o: Dictionary, k: string) => Object.prototype.hasOwnProperty.call(o, k);
  const copy = (v: any) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const code = defaults.authCode || 'mock-dingtalk-auth-code';
  const corpId = defaults.corpId || 'ding-mock-corp-id';
  const user = defaults.userInfo || { userId: 'mock-user-001', name: 'Mock Developer' };
  const department = { id: 'mock-dept-001', deptId: 'mock-dept-001', name: 'Demo Department' };
  const screen = {
    windowWidth: 375,
    windowHeight: 667,
    screenWidth: 375,
    screenHeight: 667,
    pixelRatio: 2,
    statusBarHeight: 20,
  };
  let config: MockConfig = { strict: false, rules: {}, storage: {} };
  let storage: Dictionary = Object.create(null);
  let revision = -1;
  const calls: Dictionary[] = [];
  let seq = 0;
  const record = (api: string, outcome: MockOutcome, known = true) => {
    const safe =
      known ||
      (/^[a-zA-Z][a-zA-Z0-9]{0,39}$/.test(api) &&
        !/(secret|password|token|bearer|credential|\d{5})/i.test(api));
    if (calls.length >= 200) calls.shift();
    calls.push({ id: ++seq, at: Date.now(), api: safe ? api : '[unknown]', outcome, known });
  };
  const resultFor = (name: string, opts: Dictionary) => {
    const key = String(opts.key || '');
    const base = name.replace(/Sync$/, '');
    if (/^(set|get|remove)Storage$/.test(base) && !key) throw Error('INVALID_KEY');
    switch (base) {
      case 'getAuthCode':
        return { authCode: code };
      case 'getCorpId':
        return { corpId };
      case 'getCorpInfo':
        return { corpId, corpName: 'Demo Company' };
      case 'getUserInfo':
        return user;
      case 'complexChoose':
        return { selectedCount: 2, users: [user], departments: [department] };
      case 'chooseContact':
        return { selectedCount: 1, users: [user], contacts: [user] };
      case 'chooseDepartments':
        return { selectedCount: 1, departments: [department] };
      case 'getLocation':
        return { latitude: 0, longitude: 0, accuracy: 10, address: 'Demo location' };
      case 'scan':
        return { code: 'DEMO-QR', result: 'DEMO-QR', scanType: 'QR_CODE' };
      case 'chooseImage':
        return {
          filePaths: ['mock://image.jpg'],
          tempFilePaths: ['mock://image.jpg'],
          apFilePaths: ['mock://image.jpg'],
        };
      case 'chooseFile':
        return {
          files: [{ name: 'demo.txt', size: 12, path: 'mock://demo.txt', filePath: 'mock://demo.txt' }],
          filePaths: ['mock://demo.txt'],
        };
      case 'uploadFile':
        return { statusCode: 200, status: 200, data: '{"fileId":"mock-file"}' };
      case 'showToast':
      case 'hideToast':
        return {};
      case 'confirm':
        return { confirm: true };
      case 'showModal':
        return { confirm: true, cancel: false };
      case 'actionSheet':
        return { index: 0, tapIndex: 0 };
      case 'getScreenInfo':
        return root.__dingScreen || screen;
      case 'getSystemInfo':
        return Object.assign(
          { platform: 'devtools', model: 'Demo', system: 'Mock OS', language: 'zh_CN', version: '1.0' },
          root.__dingScreen || screen,
        );
      case 'getNetworkType': {
        const offline = root.__dingNetwork && root.__dingNetwork.profile === 'offline';
        return { networkType: offline ? 'NONE' : 'WIFI', networkAvailable: !offline };
      }
      case 'setStorage': {
        const value = copy(opts.data);
        if (!own(storage, key) && Object.keys(storage).length >= 256) throw Error('STORAGE_FULL');
        const next = Object.assign(Object.create(null), storage);
        next[key] = value;
        if (JSON.stringify(next).length > 262144) throw Error('STORAGE_FULL');
        storage = next;
        return {};
      }
      case 'getStorage':
        return { data: own(storage, key) ? storage[key] : null };
      case 'removeStorage':
        delete storage[key];
        return {};
      case 'clearStorage':
        storage = Object.create(null);
        return {};
      case 'getStorageInfo':
        return {
          keys: Object.keys(storage),
          currentSize: Math.ceil(JSON.stringify(storage).length / 1024),
          limitSize: 256,
        };
      default:
        throw Error('UNSUPPORTED');
    }
  };
  function invoke(api: string, opts: Dictionary = {}) {
    const name = own(spec.aliases, api) ? spec.aliases[api] : api;
    const known = spec.methods.indexOf(name) >= 0;
    const rule = own(config.rules, name) ? config.rules[name] : undefined;
    const sync = /Sync$/.test(name);
    if (!known && spec.forwards.indexOf(api) >= 0 && !config.strict) {
      const fn = api === 'httpRequest' ? platform.request || platform.httpRequest : platform[api];
      if (typeof fn === 'function') {
        record(api, 'forwarded');
        return fn.call(platform, opts);
      }
    }
    let outcome: MockOutcome = known
      ? rule
        ? rule.outcome
        : 'success'
      : config.strict
        ? 'unsupported'
        : 'unavailable';
    let success = outcome === 'success';
    let payload: Dictionary;
    if (success) {
      try {
        payload = resultFor(name, opts);
        if (rule && rule.result) payload = rule.result;
      } catch (_error) {
        success = false;
        outcome = 'failure';
        payload = { error: 2, errorMessage: 'Mock storage operation failed' };
      }
    } else if (outcome === 'cancel' && ['confirm', 'showModal', 'actionSheet'].indexOf(name) >= 0) {
      success = true;
      payload = name === 'actionSheet' ? { index: -1, tapIndex: -1 } : { confirm: false, cancel: true };
    } else {
      const error = outcome === 'cancel' ? 11 : outcome === 'denied' ? 4 : known ? 3 : 1;
      payload = Object.assign(
        { error, errorMessage: outcome, errMsg: api + ':' + outcome },
        (rule && rule.error) || {},
      );
    }
    record(api, outcome, known || spec.forwards.indexOf(api) >= 0);
    const value = copy(payload);
    if (sync) {
      if (!success) throw Object.assign(Error('Mock API failed'), value);
      return value;
    }
    const callback = success ? opts.success : opts.fail;
    if (
      typeof callback === 'function' ||
      typeof opts.success === 'function' ||
      typeof opts.fail === 'function' ||
      typeof opts.complete === 'function'
    ) {
      try {
        if (typeof callback === 'function') callback(value);
      } finally {
        if (typeof opts.complete === 'function') opts.complete(value);
      }
      return;
    }
    if (!known && config.strict) throw Error('Unsupported dd API');
    if (success) return Promise.resolve(value);
    return Promise.reject(value);
  }
  const target: Dictionary = { __isMock: true, corpId };
  const proxy = new Proxy(target, {
    get(obj, key) {
      if (typeof key !== 'string' || key === 'then') return undefined;
      if (own(obj, key)) return obj[key];
      if (key === 'showToast') {
        // Check at call time so cached methods follow session rule changes.
        return (...args: unknown[]) => {
          if (!config.strict && !own(config.rules, key)) {
            const toast = platform.showToast;
            if (typeof toast === 'function') {
              record(key, 'forwarded');
              return toast.apply(platform, args);
            }
          }
          return invoke(key, args[0] as Dictionary);
        };
      }
      return (opts: Dictionary) => invoke(key, opts);
    },
  });
  root.dd = proxy;
  if (root.dd !== proxy) return false;
  let checkpoint: { storage: Dictionary; config: MockConfig; revision: number } | undefined;
  root.__dingMockControl = (cmd: Dictionary) => {
    if (root.dd !== proxy) return { active: false, reason: 'replaced' };
    if (cmd.verify)
      return { verified: revision === cmd.revision && JSON.stringify(config) === JSON.stringify(cmd.verify) };
    if (cmd.checkpoint) {
      checkpoint = { storage: copy(storage), config, revision };
      return { active: true, saved: true };
    }
    if (cmd.restore) {
      if (!checkpoint) return { active: true, restored: false };
      storage = Object.assign(Object.create(null), checkpoint.storage);
      config = checkpoint.config;
      revision = checkpoint.revision;
      checkpoint = undefined;
      return { active: true, restored: true };
    }
    if (cmd.detach && origin === 'runtime') {
      delete root.dd;
      delete root.__dingMockControl;
      return { restored: true };
    }
    if (cmd.config && revision !== cmd.revision) {
      if (cmd.seed || (revision < 0 && Object.keys(cmd.config.storage).length))
        storage = Object.assign(Object.create(null), copy(cmd.config.storage));
      config = cmd.config;
      revision = cmd.revision;
    }
    if (cmd.clear) calls.length = 0;
    const bridge = root.__DINGTALK_DEV_MCP_BRIDGE__;
    const bridgeState = !bridge ? 'absent' : bridge.mockAtInstall ? 'mock_first' : 'bridge_first';
    return {
      active: true,
      origin,
      revision,
      bridgeState,
      strict: config.strict,
      storageCount: Object.keys(storage).length,
      callCount: calls.length,
      calls: cmd.drain ? calls.splice(0) : undefined,
    };
  };
  root.__dingMockControl.dingVersion = 3;
  return true;
}
