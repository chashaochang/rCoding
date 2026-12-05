// node --experimental-vm-modules apps/mobile/test/native/ohos_harmony_connection_test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require(require.resolve('typescript', { paths: [path.resolve(__dirname, '../../../../services/gateway')] }));
const root = path.resolve(__dirname, '../../ohos/entry/src/main/ets');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function fixture(options = {}) {
  const files = new Map([['harmony-install-settings.json', '{"port":45678}']]);
  const calls = [], writes = [], removed = [], timers = new Map();
  let timerId = 0, leases = 0;
  const selfName = 'org.rcoding.mobile';
  class Core {
    root = '/sandbox';
    readTextMaterial(name) { return files.get(name); }
    writeMaterial(name, data) { writes.push(name); files.set(name, new TextDecoder().decode(data)); }
    removeMaterial(name) { files.delete(name); }
    async importPackage() { return 'package-test.hap'; }
    removePackage(name) { removed.push(name); }
    async run(name, args = {}) {
      calls.push({ name, args });
      if (options.run) {
        const result = await options.run(name, args);
        if (result !== undefined) return result;
      }
      if (name === 'inspect') return { bundleName: options.self ? selfName : 'com.example.other', versionCode: 239 };
      return { udid: 'local-device' };
    }
  }
  class ApiRejection extends Error {}
  const mocks = {
    '@kit.AbilityKit': { common: {}, bundleManager: {
      BundleFlag: { GET_BUNDLE_INFO_DEFAULT: 0 },
      getBundleInfoForSelfSync: () => ({ name: selfName, versionCode: 238 }),
    } },
    '@kit.CoreFileKit': { fileIo: { accessSync: () => false } },
    '@kit.ArkTS': { util: { TextEncoder: class { encodeInto(v) { return new TextEncoder().encode(v); } } } },
    '@ohos/flutter_ohos': Object.fromEntries(['AbilityAware', 'AbilityPluginBinding', 'FlutterPlugin',
      'FlutterPluginBinding', 'MethodCall', 'MethodCallHandler', 'MethodChannel', 'MethodResult'].map(n => [n, class {}])),
    '../install/NativeInstallCore': { NativeInstallCore: Core },
    '../install/HuaweiAuthorization': { HuaweiAuthorization: class { cancel() {} } },
    '../install/HuaweiHttp': { HuaweiSession: class {}, HuaweiApiRejection: ApiRejection, HuaweiHttp: {} },
    '../install/HuaweiSigning': { HuaweiSigning: class {
      async prepare() { calls.push({ name: 'prepare', args: {} }); return { key: 'key', certificate: 'cert', profile: 'profile' }; }
    } },
    './RcodexBackgroundGuardController': { default: { getInstance: () => ({
      attachContext() {}, async acquireDataTransferLease() { leases++; return true; },
      async releaseDataTransferLease() { leases--; },
    }) } },
  };
  const context = vm.createContext({ console, ArrayBuffer, Uint8Array,
    setTimeout(callback, delay) { assert.equal(delay, 180000); timers.set(++timerId, callback); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  });
  const modules = new Map();
  async function load(name) {
    if (modules.has(name)) return modules.get(name);
    let module;
    if (mocks[name]) {
      module = new vm.SyntheticModule(Object.keys(mocks[name]), function () {
        for (const [key, value] of Object.entries(mocks[name])) this.setExport(key, value);
      }, { context });
    } else {
      const file = name.includes('Confirmation') ? 'install/HarmonySelfUpdateConfirmation.ets' : 'plugins/RcodexHarmonyInstallPlugin.ets';
      const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
      }).outputText;
      module = new vm.SourceTextModule(code, { context });
      modules.set(name, module);
      await module.link(load);
    }
    modules.set(name, module);
    return module;
  }
  const module = await load('plugin');
  await module.evaluate();
  const plugin = new module.namespace.default();
  plugin.onAttachedToAbility({ getAbility: () => ({ context: {} }) });
  if (options.account) plugin.account = { userId: 'test-user', displayName: '账号', accessToken: '', jwtToken: '' };
  return { plugin, calls, files, writes, removed, timers, leases: () => leases,
    state: () => JSON.parse(plugin.state()),
    invoke: (method, args = {}) => new Promise(resolve => plugin.onMethodCall({ method, argument: key => args[key] }, {
      success: value => resolve({ value }), error: (code, message) => resolve({ code, message }),
      notImplemented: () => resolve({ code: 'notImplemented' }),
    })),
  };
}

async function waitFor(check) {
  for (let i = 0; i < 30; i++) { if (check()) return; await tick(); }
  assert.ok(check(), '未到达预期阶段');
}
const installArgs = { confirmed: true, path: '/sandbox/file.hap', extension: 'hap', port: 45678, resign: false };

test('自动连接复用同端口同设备，恢复前台只探测、不重连或重复写配置', async () => {
  const f = await fixture();
  await f.invoke('ensureConnected', { port: 45678 });
  await f.invoke('ensureConnected', { port: 45678 });
  assert.deepEqual(f.calls.map(x => x.name), ['connect', 'udid']);
  assert.equal(f.writes.length, 0);
  await f.invoke('ensureConnected', { port: 56789 });
  assert.equal(f.calls.at(-1).args.port, 56789);
  assert.equal(f.state().port, 56789);
  assert.equal(f.writes.filter(x => x.includes('settings')).length, 1);
});

test('探测失败只重连一次；连接失败清状态和资源，不覆盖上次有效端口', async () => {
  let broken = false;
  const f = await fixture({ run(name) { if (name === 'udid') throw Error('连接已失效'); if (broken && name === 'connect') throw Error('端口不可用'); } });
  await f.invoke('ensureConnected', { port: 45678 });
  await f.invoke('ensureConnected', { port: 45678 });
  assert.deepEqual(f.calls.map(x => x.name), ['connect', 'udid', 'connect']);
  broken = true;
  const result = await f.invoke('ensureConnected', { port: 56789 });
  await tick();
  assert.equal(result.code, 'failed');
  assert.equal(f.state().connected, false);
  assert.equal(f.state().port, 45678);
  assert.equal(f.calls.at(-1).name, 'disconnect');
});

test('无效端口不发HDC请求；繁忙时拒绝并发，取消后迟到连接不能恢复状态', async () => {
  let finish;
  const f = await fixture({ run: name => name === 'connect' ? new Promise(resolve => { finish = resolve; }) : undefined });
  assert.equal((await f.invoke('ensureConnected', { port: 12 })).code, 'failed');
  await tick();
  assert.ok(!f.calls.some(x => x.name === 'connect'));
  const operation = f.invoke('ensureConnected', { port: 45678 });
  assert.equal((await f.invoke('ensureConnected', { port: 45678 })).code, 'busy');
  await f.invoke('cancel');
  finish({ udid: 'local-device' });
  assert.equal((await operation).code, 'cancelled');
  await tick();
  assert.equal(f.state().connected, false);
  assert.equal(f.state().busy, false);
});

test('自动连接不抹掉自身更新成功或上次结果待确认提示', async () => {
  const f = await fixture();
  for (const phase of ['success', 'interrupted']) {
    f.plugin.phase = phase; f.plugin.message = '原安装结果';
    await f.invoke('ensureConnected', { port: 45678 });
    assert.equal(f.state().phase, phase); assert.equal(f.state().message, '原安装结果');
  }
});

test('安装使用本次输入端口；普通应用不弹自身更新确认，完成后释放连接和临时包', async () => {
  const f = await fixture();
  const result = await f.invoke('install', { ...installArgs, port: 56789 });
  await tick();
  assert.equal(result.code, undefined);
  assert.equal(f.calls.find(x => x.name === 'connect').args.port, 56789);
  assert.ok(f.calls.some(x => x.name === 'install'));
  assert.equal(f.state().selfUpdateRequestId, 0);
  assert.equal(f.state().connected, false);
  assert.equal(f.leases(), 0); assert.ok(f.removed.includes('package-test.hap'));
});

test('自身更新在签名验签后暂停；请求编号匹配且明确确认后才提交系统安装', async () => {
  const f = await fixture({ self: true, account: true });
  const operation = f.invoke('install', { ...installArgs, resign: true });
  await waitFor(() => f.state().selfUpdateRequestId > 0);
  const id = f.state().selfUpdateRequestId;
  assert.deepEqual(f.calls.map(x => x.name), ['inspect', 'connect', 'prepare', 'sign', 'verify']);
  assert.equal(f.files.has('last-install.json'), false);
  assert.equal((await f.invoke('confirmSelfUpdate', { requestId: id + 1, confirmed: true })).code, 'expired');
  assert.equal(f.state().selfUpdateRequestId, id);
  await f.invoke('confirmSelfUpdate', { requestId: id, confirmed: true });
  await operation; await tick();
  assert.deepEqual(f.calls.slice(-3).map(x => x.name), ['udid', 'install', 'disconnect']);
  assert.equal(f.timers.size, 0); assert.equal(f.leases(), 0);
  assert.ok(f.removed.includes('package-test-signed.hap'));
});

test('自身更新拒绝、操作取消、超时及能力解绑均不安装，清理计时器和临时包', async () => {
  for (const mode of ['reject', 'cancel', 'timeout', 'detach']) {
    const f = await fixture({ self: true });
    const operation = f.invoke('install', installArgs);
    await waitFor(() => f.state().selfUpdateRequestId > 0);
    const requestId = f.state().selfUpdateRequestId;
    if (mode === 'reject') await f.invoke('confirmSelfUpdate', { requestId, confirmed: false });
    if (mode === 'cancel') await f.invoke('cancel');
    if (mode === 'timeout') [...f.timers.values()][0]();
    if (mode === 'detach') f.plugin.onDetachedFromAbility();
    assert.equal((await operation).code, 'cancelled'); await tick();
    assert.ok(!f.calls.some(x => x.name === 'install'));
    assert.equal(f.files.has('last-install.json'), false);
    assert.equal(f.timers.size, 0); assert.equal(f.leases(), 0);
    assert.equal(f.state().busy, false); assert.equal(f.state().connected, false);
    assert.ok(f.removed.includes('package-test.hap'));
    assert.equal((await f.invoke('confirmSelfUpdate', { requestId, confirmed: true })).code, 'expired');
  }
});

test('签名失败不弹自身更新确认，不写安装日志', async () => {
  const f = await fixture({ self: true, account: true, run(name) { if (name === 'sign') throw Error('签名失败'); } });
  assert.equal((await f.invoke('install', { ...installArgs, resign: true })).code, 'failed'); await tick();
  assert.equal(f.state().selfUpdateRequestId, 0); assert.equal(f.timers.size, 0);
  assert.ok(!f.calls.some(x => x.name === 'install')); assert.equal(f.files.has('last-install.json'), false);
});
