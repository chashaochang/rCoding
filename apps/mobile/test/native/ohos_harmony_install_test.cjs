const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require(require.resolve('typescript', { paths: [path.resolve(__dirname, '../../../../services/gateway')] }));
const source = path.resolve(__dirname, '../../ohos/entry/src/main/ets/install');

async function load(name, mocks = {}, globals = {}) {
  const context = vm.createContext({ console, setTimeout, clearTimeout, ArrayBuffer, Uint8Array, ...globals });
  const cache = new Map();
  async function moduleFor(name) {
    if (cache.has(name)) return cache.get(name);
    if (mocks[name]) {
      const values = mocks[name];
      const module = new vm.SyntheticModule(Object.keys(values), function () {
        for (const [key, value] of Object.entries(values)) this.setExport(key, value);
      }, { context });
      cache.set(name, module); return module;
    }
    if (name.startsWith('@kit.') || name === 'librcodex_install.so') {
      const values = name === '@kit.ArkTS' ? { util: {} } : name === '@kit.AbilityKit' ? { common: {} }
        : name === '@kit.NetworkKit' ? { socket: {}, http: {} }
        : name === '@kit.CryptoArchitectureKit' ? { cryptoFramework: {} } : {};
      const module = new vm.SyntheticModule(Object.keys(values), function () {
        for (const [key, value] of Object.entries(values)) this.setExport(key, value);
      }, { context }); cache.set(name, module); return module;
    }
    const file = path.join(source, name.replace(/^\.\//, '') + '.ets');
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText;
    const module = new vm.SourceTextModule(code, { context }); cache.set(name, module);
    await module.link(moduleFor); return module;
  }
  const entry = await moduleFor(name); await entry.evaluate(); return entry.namespace;
}

const loginCode = 'a'.repeat(64);
function callback(body = 'tempToken=token123', overrides = {}, code = loginCode) {
  body += '&code=' + code;
  const headers = {
    Host: '127.0.0.1:23456', Origin: 'https://cn.devecostudio.huawei.com',
    'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': String(body.length), ...overrides,
  };
  return 'POST /callback HTTP/1.1\r\n' + Object.entries(headers).filter(([,v]) => v !== undefined)
    .map(([k,v]) => k + ': ' + v).join('\r\n') + '\r\n\r\n' + body;
}

test('华为回调只接受固定来源、有界且完整的正文', async () => {
  const { parseLoginRequest: parse } = await load('HuaweiAuthorization');
  assert.equal(parse(callback(), 23456, loginCode).token, 'token123');
  assert.equal(parse(callback().slice(0, -3), 23456, loginCode), undefined);
  for (const raw of [callback('', { Origin: 'https://evil.example' }),
    callback('', { Host: 'evil.example' }), callback('tempToken=a&tempToken=b'),
    callback('', { 'Transfer-Encoding': 'chunked' }), callback('', { 'Content-Length': '1000000' }),
    callback('tempToken=%ZZ'), 'x'.repeat(16385), callback() + 'extra']) {
    assert.throws(() => parse(raw, 23456, loginCode));
  }
});

test('预检不授权账号；显式取消不能当成登录成功', async () => {
  const { parseLoginRequest: parse } = await load('HuaweiAuthorization');
  const preflight = callback().replace('POST ', 'OPTIONS ');
  assert.equal(parse(preflight, 23456, loginCode).preflight, true);
  assert.equal(parse(preflight, 23456, loginCode).token, '');
  assert.equal(parse(callback('quit=1'), 23456, loginCode).cancelled, true);
});

test('登录回调拒绝重复 HTTP 头，防止正文长度解释不一致', async () => {
  const { parseLoginRequest: parse } = await load('HuaweiAuthorization');
  assert.throws(() => parse(callback().replace('\r\n\r\n', '\r\nContent-Length: 1\r\n\r\n'), 23456, loginCode));
});

test('真实 localhost /callback 表单与回传 code 匹配，IPv6 和缺失 Origin 均有会话校验', async () => {
  const { parseLoginRequest: parse } = await load('HuaweiAuthorization');
  for (const host of ['localhost:23456', '[::1]:23456']) {
    assert.equal(parse(callback('tempToken=token123&siteId=CN', { Host: host }), 23456, loginCode).token, 'token123');
  }
  for (const origin of [undefined, 'null']) {
    assert.equal(parse(callback('tempToken=token123', { Origin: origin }), 23456, loginCode).token, 'token123');
    assert.throws(() => parse(callback('tempToken=token123', { Origin: origin }, 'b'.repeat(64)), 23456, loginCode));
  }
  assert.throws(() => parse(callback('quit=1', {}, 'b'.repeat(64)), 23456, loginCode));
  assert.throws(() => parse(callback('tempToken=token123&code=duplicate'), 23456, loginCode));
  assert.throws(() => parse(callback('tempToken=token123&quit=1'), 23456, loginCode));
  assert.throws(() => parse(callback().replace('/callback ', '/callback/evil '), 23456, loginCode));
  assert.equal(parse(callback().replace('/callback ', '/ '), 23456, loginCode).token, 'token123');
});

test('GET 导航回调不依赖 Origin，但必须匹配本次 code 且不混合正文', async () => {
  const { parseLoginRequest: parse } = await load('HuaweiAuthorization');
  const raw = 'GET /callback?tempToken=token123&code=' + loginCode + ' HTTP/1.1\r\nHost: localhost:23456\r\n\r\n';
  assert.equal(parse(raw, 23456, loginCode).token, 'token123');
  assert.throws(() => parse(raw, 23456, 'b'.repeat(64)));
  assert.throws(() => parse(raw.replace('Host:', 'Origin: https://evil.example\r\nHost:'), 23456, loginCode));
  assert.throws(() => parse(raw + 'extra', 23456, loginCode));
});

const arkUtil = {
  TextEncoder: class { encodeInto(value) { return new TextEncoder().encode(value); } },
  TextDecoder: class { decodeToString(value) { return new TextDecoder().decode(value); } },
};

test('成功页提供无凭据返回链接和自动跳转，中文正文长度正确且不缓存', async () => {
  const { loginResponse, AUTH_RETURN_URI } = await load('HuaweiLoginCallback', { '@kit.ArkTS': { util: arkUtil } });
  for (const phase of ['success', 'cancelled', 'failed']) {
    const response = loginResponse(phase);
    const divider = response.indexOf('\r\n\r\n');
    assert.equal(Number(/Content-Length: (\d+)/.exec(response)[1]), Buffer.byteLength(response.slice(divider + 4)));
    assert.ok(response.includes('Cache-Control: no-store'));
    assert.ok(response.includes('Referrer-Policy: no-referrer'));
    assert.ok(response.includes('href="' + AUTH_RETURN_URI + '"'));
    assert.ok(!response.includes('tempToken') && !response.includes(loginCode));
    assert.equal(response.includes('setTimeout'), phase === 'success');
  }
});

async function loginFixture(options = {}) {
  const servers = [], timers = new Map(), calls = [], requests = [];
  let timerId = 0, ready;
  const started = new Promise(resolve => { ready = resolve; });
  const socket = { constructTCPSocketServerInstance: () => {
    const row = { address: null, handler: null, closed: false,
      async listen(address) { row.address = address; if (address.family === 2 && options.noIPv6) throw Error('unsupported'); },
      on(event, handler) { assert.equal(event, 'connect'); row.handler = handler; },
      async close() { row.closed = true; },
    }; servers.push(row); return row;
  } };
  const account = { userId: 'test-user', teamId: 'test-team', nickName: '测试账号', accessToken: 'test-access-token-long' };
  const http = { json: async (url) => {
    calls.push(url);
    if (options.exchangeWait) await options.exchangeWait;
    if (options.exchangeFails) throw Error('secret-error-url-with-token');
    return url.includes('temptoken/check') ? { token: 'test-jwt-token-long' } : { userInfo: account };
  }, epochMillis: (await load('HuaweiApiData')).epochMillis };
  const { HuaweiAuthorization } = await load('HuaweiAuthorization', {
    '@kit.NetworkKit': { socket }, '@kit.ArkTS': { util: arkUtil },
    '@kit.CryptoArchitectureKit': { cryptoFramework: { createRandom: () => ({ generateRandomSync: size => ({ data: new Uint8Array(size).fill(0xaa) }) }) } },
    './HuaweiHttp': { HuaweiHttp: http, HuaweiSession: class {} },
  }, { setTimeout: (callback, delay) => { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout: id => timers.delete(id) });
  const auth = new HuaweiAuthorization();
  const result = auth.login({ startAbility: async want => { requests.push(want); ready(); } });
  result.catch(() => {});
  await started;
  const url = new URL(requests[0].uri);
  const port = Number(url.searchParams.get('port'));
  assert.equal(url.searchParams.get('code'), loginCode);
  function connect(serverIndex = 0) {
    const messages = [];
    const connection = { handler: null, closed: false, messages,
      on(event, handler) { assert.equal(event, 'message'); this.handler = handler; },
      async send({ data }) { messages.push(data); if (options.sendFails) throw Error('browser closed'); },
      async close() { this.closed = true; },
    };
    servers[serverIndex].handler(connection);
    return connection;
  }
  return { auth, result, calls, requests, servers, timers, connect,
    request: body => callback(body, { Host: 'localhost:' + port }),
    send: (connection, raw) => connection.handler({ message: new TextEncoder().encode(raw).buffer }),
  };
}

test('浏览器实际 POST /callback 完成账号核验，双 loopback 监听关闭并只交换一次', async () => {
  const f = await loginFixture();
  assert.deepEqual(f.servers.map(row => row.address.address), ['127.0.0.1', '::1']);
  const connection = f.connect(1);
  const raw = f.request('tempToken=token123&siteId=CN');
  await f.send(connection, raw.slice(0, -5));
  assert.equal(f.calls.length, 0);
  await f.send(connection, raw.slice(-5));
  assert.equal((await f.result).userId, 'test-user');
  await f.send(connection, raw);
  assert.equal(f.calls.length, 2);
  assert.ok(connection.messages[0].includes('华为账号授权成功'));
  assert.ok(f.servers.every(row => row.closed));
});

test('浏览器响应失败不丢失已核验账号，IPv6 不可用时仍可授权', async () => {
  const f = await loginFixture({ noIPv6: true, sendFails: true });
  await f.send(f.connect(), f.request('tempToken=token123'));
  assert.equal((await f.result).userId, 'test-user');
  assert.ok(f.servers.every(row => row.closed));
});

test('非法回调返回受控错误页面且不终止授权；取消关闭所有监听', async () => {
  const f = await loginFixture();
  const connection = f.connect();
  await f.send(connection, f.request('tempToken=token123').replace('/callback ', '/wrong '));
  assert.equal(f.calls.length, 0);
  assert.ok(connection.messages[0].startsWith('HTTP/1.1 400'));
  f.auth.cancel();
  await assert.rejects(f.result, /取消/);
  assert.ok(f.servers.every(row => row.closed));
});

test('取消后的迟到交换结果不会恢复账号或显示成功页', async () => {
  let release;
  const exchangeWait = new Promise(resolve => { release = resolve; });
  const f = await loginFixture({ exchangeWait });
  const connection = f.connect();
  const receiving = f.send(connection, f.request('tempToken=token123'));
  await Promise.resolve(); f.auth.cancel();
  await assert.rejects(f.result, /取消/);
  release(); await receiving;
  assert.ok(!connection.messages.some(row => row.includes('授权成功')));
});

test('页面取消返回明确提示，释放监听、空闲连接及全部定时器', async () => {
  const f = await loginFixture();
  const idle = f.connect();
  const connection = f.connect();
  await f.send(connection, f.request('quit=quit'));
  await assert.rejects(f.result, /取消/);
  assert.equal(f.calls.length, 0);
  assert.ok(connection.messages[0].includes('已取消授权'));
  assert.ok(idle.closed && connection.closed && f.servers.every(row => row.closed));
  assert.equal(f.timers.size, 0);
});

test('交换失败返回不含凭据的错误页，结束会话并清理资源', async () => {
  const f = await loginFixture({ exchangeFails: true });
  const connection = f.connect();
  await f.send(connection, f.request('tempToken=secret-token'));
  await assert.rejects(f.result, error => /授权未完成/.test(error.message) && !/secret/.test(error.message));
  assert.ok(connection.messages[0].includes('授权未完成'));
  assert.ok(!connection.messages[0].includes('secret'));
  assert.ok(f.servers.every(row => row.closed));
  assert.equal(f.timers.size, 0);
});

test('授权超时清除全部连接和定时器，迟到回调不触发账号交换', async () => {
  const f = await loginFixture();
  const connection = f.connect();
  const deadline = [...f.timers.values()].find(row => row.delay === 180000);
  deadline.callback();
  await assert.rejects(f.result, /超时/);
  await f.send(connection, f.request('tempToken=token123'));
  assert.equal(f.calls.length, 0);
  assert.ok(connection.closed && f.servers.every(row => row.closed));
  assert.equal(f.timers.size, 0);
});

test('连接限额与慢请求超时受控，单次大分片在解码前拒绝', async () => {
  const f = await loginFixture();
  const connections = Array.from({ length: 17 }, () => f.connect());
  assert.equal(connections[16].closed, true);
  const idleTimer = [...f.timers.values()].find(row => row.delay === 10000);
  idleTimer.callback();
  assert.equal(connections[0].closed, true);
  await f.send(connections[1], '汉'.repeat(6000));
  assert.equal(connections[1].closed, true);
  assert.ok(connections[1].messages[0].startsWith('HTTP/1.1 400'));
  assert.equal(f.calls.length, 0);
  f.auth.cancel();
  await assert.rejects(f.result, /取消/);
  assert.equal(f.timers.size, 0);
});

test('成功页脚本清除浏览器查询凭据后尝试返回，历史 API 不可用仍保留跳转', async () => {
  const { loginResponse, AUTH_RETURN_URI } = await load('HuaweiLoginCallback', { '@kit.ArkTS': { util: arkUtil } });
  const script = /<script>([\s\S]*)<\/script>/.exec(loginResponse('success'))[1];
  for (const historyFails of [false, true]) {
    const paths = [], delays = [], location = { href: '' };
    vm.runInNewContext(script, {
      history: { replaceState: (_, __, target) => { paths.push(target); if (historyFails) throw Error('disabled'); } },
      location, setTimeout: (callback, delay) => { delays.push(delay); callback(); },
    });
    assert.deepEqual(paths, ['/callback']);
    assert.deepEqual(delays, [200]);
    assert.equal(location.href, AUTH_RETURN_URI);
    assert.ok(!location.href.includes('?'));
  }
});

test('浏览器返回复用 EntryAbility，拦截无凭据返回链接并保留其他 Want 分发', async () => {
  const { AUTH_RETURN_URI } = await load('HuaweiLoginCallback');
  assert.equal(AUTH_RETURN_URI, 'rcoding://harmony-install/authorization');
  const legacyUri = 'rcodex://harmony-install/authorization';
  const manifest = JSON.parse(fs.readFileSync(path.join(source, '../../module.json5'), 'utf8'));
  const ability = manifest.module.abilities.find(row => row.name === 'EntryAbility');
  assert.equal(ability.launchType, 'singleton');
  for (const returnUri of [AUTH_RETURN_URI, legacyUri]) {
    assert.ok(ability.skills.some(skill => skill.actions.includes('ohos.want.action.viewData') &&
      skill.entities.includes('entity.system.browsable') && skill.uris.some(uri =>
        uri.scheme + '://' + uri.host + '/' + uri.path === returnUri)));
  }
  const calls = [];
  class FlutterAbility { onNewWant(want, params) { calls.push({ want, params }); } }
  const { default: EntryAbility } = await load('../entryability/EntryAbility', {
    '@ohos/flutter_ohos': { FlutterAbility },
    '@kit.BasicServicesKit': { deviceInfo: { deviceType: 'phone' } },
    '../install/HuaweiLoginCallback': { AUTH_RETURN_URI },
    '../plugins/GeneratedPluginRegistrant': { GeneratedPluginRegistrant: class {} },
    '../plugins/RcodexHarmonyFileOpenPlugin': { default: class { acceptWant() { return false; } } },
    ...Object.fromEntries(['RcodexBackgroundGuardController', 'RcodexBackgroundGuardPlugin', 'RcodexImageGalleryPlugin',
      'RcodexDesktopWindowPlugin', 'RcodexHarmonyInstallPlugin', 'RcodexSessionFilePlugin', 'RcodexSoundCuePlugin', 'RcodexWidgetPlugin',
      'wakelock/WakelockPlugin'].map(name => ['../plugins/' + name, { default: class {} }])),
  });
  const entry = new EntryAbility();
  entry.onNewWant({ uri: AUTH_RETURN_URI }, {});
  entry.onNewWant({ uri: legacyUri }, {});
  assert.equal(calls.length, 0);
  const otherWant = { uri: 'rcoding://another-route' };
  entry.onNewWant(otherWant, {});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].want, otherWant);
});

test('凭据请求禁跨域及重定向，证书下载不携带账号头', async () => {
  const calls = [];
  const http = { RequestMethod: { GET: 'GET', POST: 'POST' }, HttpDataType: { ARRAY_BUFFER: 1 },
    createHttp: () => ({ destroy() {}, request: async (url, options) => {
      calls.push({ url, options });
      return { responseCode: 200, result: options.expectDataType ? new ArrayBuffer(128) : '{"ret":{"code":0}}' };
    } }),
  };
  const { HuaweiHttp, isTrustedHuaweiDownloadUrl } = await load('HuaweiHttp', { '@kit.NetworkKit': { http } });
  for (const url of [
    'https://download.dbankcdn.com/cert',
    'https://object-storage.hicloud.com/cert',
    'https://obs.cn-north-4.myhuaweicloud.com/cert',
    'https://nsp-appgallery-agcfs-drcn.obs.cn-north-2.myhuaweicloud.cn/cert',
    'https://developer.huawei.com/cert',
    'https://connect-api.cloud.huawei.com/cert',
    'https://download.dbankcdn.cn:443/cert',
  ]) assert.equal(isTrustedHuaweiDownloadUrl(url), true, url);
  for (const url of [
    'http://download.dbankcdn.com/cert',
    'https://evil-huawei.com/cert',
    'https://huawei.com.evil.example/cert',
    'https://myhuaweicloud.cn.evil.example/cert',
    'https://user:pass@huawei.com/cert',
    'https://huawei.com:8443/cert',
  ]) assert.equal(isTrustedHuaweiDownloadUrl(url), false, url);
  await assert.rejects(HuaweiHttp.json('https://evil.example/api', { oauth2Token: 'secret' }));
  await assert.rejects(HuaweiHttp.download('https://huawei.com.evil.example/cert'));
  assert.equal(calls.length, 0);
  await HuaweiHttp.json('https://connect-api.cloud.huawei.com/api/cert', { oauth2Token: 'secret' });
  await HuaweiHttp.download('https://example.myhuaweicloud.com/cert');
  assert.equal(calls[0].options.maxRedirects, 0);
  assert.equal(calls[1].options.maxRedirects, 0);
  assert.equal(calls[1].options.header, undefined);
});

test('账号错误不会把服务器回显的令牌送到 UI', async () => {
  const http = { RequestMethod: { GET: 'GET', POST: 'POST' }, createHttp: () => ({ destroy() {},
    request: async () => ({ responseCode: 200, result: '{"ret":{"code":123,"msg":"secret_token"}}' }) }) };
  const { HuaweiHttp } = await load('HuaweiHttp', { '@kit.NetworkKit': { http } });
  await assert.rejects(HuaweiHttp.json('https://connect-api.cloud.huawei.com/api/cert'), error =>
    error.message.includes('123') && !error.message.includes('secret_token'));
});

test('网络异常与非法 JSON 不会泄露签名链接或账号令牌', async () => {
  let malformed = false;
  const http = { RequestMethod: { GET: 'GET', POST: 'POST' }, HttpDataType: { ARRAY_BUFFER: 1 },
    createHttp: () => ({ destroy() {}, request: async () => {
      if (malformed) return { responseCode: 200, result: 'secret_token_invalid_json' };
      throw Error('request failed https://example.huawei.com/?token=secret_token');
    } }) };
  const { HuaweiHttp } = await load('HuaweiHttp', { '@kit.NetworkKit': { http } });
  const sanitized = error => !error.message.includes('secret_token') && !error.message.includes('https:');
  await assert.rejects(HuaweiHttp.json('https://connect-api.cloud.huawei.com/api/cert'), sanitized);
  await assert.rejects(HuaweiHttp.download('https://example.huawei.com/cert'), sanitized);
  malformed = true;
  await assert.rejects(HuaweiHttp.json('https://connect-api.cloud.huawei.com/api/cert'), sanitized);
});

async function signingFixture(options = {}) {
  const files = new Map();
  const calls = [];
  const downloads = [];
  const udid = 'a'.repeat(64);
  const profile = { type: 'debug', 'bundle-info': { 'bundle-name': 'com.example.app' },
    'validity': { 'not-before': 1, 'not-after': 4102444800 }, 'debug-info': { 'device-ids': [udid] },
    acls: { 'allowed-acls': [] } };
  class Rejection extends Error {
    constructor(message, sessionExpired = false) { super(message); this.sessionExpired = sessionExpired; }
  }
  const row = { id: '123456789012345678901', certType: 1,
    ...(options.officialDownloadFields ? {} : { certObjectId: 'cert-object' }),
    ...(options.officialDownloadFields ? { certDownloadUrl: 'https://download.dbankcdn.cn/cert' } : {}) };
  const forcedRefreshes = [];
  const http = {
    epochMillis: (await load('HuaweiApiData')).epochMillis,
    refreshSession: async (session, force) => {
      if (force) { forcedRefreshes.push(force); session.accessToken = 'refreshed-token'; }
    },
    json: async (url, headers, body) => {
      calls.push({ url, headers, body });
      if (options.rejectCode && (options.alwaysReject || calls.length === 1)) {
        throw new Rejection('rejected', options.rejectCode === 401);
      }
      if (url.endsWith('/cert/list')) return { certList: options.rows ?? (options.existing ? [row] : []) };
      if (url.endsWith('/publish/v2/cert/delete')) {
        assert.equal(body.certIds.join(','), options.deleteId ?? selectedCert.id);
        if (options.deleteRejected) throw new Rejection('delete rejected');
        return { ret: { code: 0 } };
      }
      if (url.endsWith('/cert/add')) {
        assert.match(body.csr, /^-----BEGIN CERTIFICATE REQUEST-----/);
        assert.ok(!JSON.stringify(body).includes('PRIVATE KEY'));
        if (options.uncertain) throw Error('network timeout');
        if (options.rejected) throw new Rejection('quota');
        return { harmonyCert: row };
      }
      if (url.endsWith('/objects/url/reapply')) return { urlsInfo: [{ newUrl: 'https://example.myhuaweicloud.com/cert' }] };
      if (url.includes('/device/list')) return { list: [{ udid, id: 'device-id' }] };
      if (url.endsWith('/provision/add')) {
        return options.officialDownloadFields
          ? { provisionInfo: { provisionDownloadUrl: 'https://download.dbankcdn.cn/profile' } }
          : { provisionInfo: { provisionFileUrl: 'https://example.myhuaweicloud.com/profile' } };
      }
      throw Error('unexpected endpoint: ' + url);
    },
    download: async url => { downloads.push(url); if (options.downloadFails) throw Error('download failed'); return new ArrayBuffer(128); },
  };
  const core = { root: '/sandbox', run: async (operation) => {
    if (operation === 'identity') {
      files.set('/sandbox/' + prefix + '.pem', 'private-key');
      return { csr: '-----BEGIN CERTIFICATE REQUEST-----\npublic-csr' };
    }
    if (operation === 'certificate') return { matches: !options.mismatch };
    if (operation === 'profile') return options.invalidProfile ? { ...profile, type: 'release' } : profile;
    throw Error(operation);
  }, writeMaterial: (name, bytes) => files.set('/sandbox/' + name, bytes),
  removeMaterial: name => files.delete('/sandbox/' + name) };
  const crypto = require('node:crypto');
  const prefix = 'identity-' + crypto.createHash('sha256').update('user:team').digest('hex');
  if (options.localKey) files.set('/sandbox/' + prefix + '.pem', 'private-key');
  const { HuaweiSigning, validDeviceProfile, cloudId } = await load('HuaweiSigning', {
    '@kit.CoreFileKit': { fileIo: { accessSync: (path) => files.has(path), unlinkSync: (path) => files.delete(path) } },
    '@kit.CryptoArchitectureKit': { cryptoFramework: { createMd: () => {
      const hash = crypto.createHash('sha256');
      return { update: async ({ data }) => { hash.update(data); }, digest: async () => ({ data: hash.digest() }) };
    } } },
    '@kit.ArkTS': { util: { TextEncoder: class { encodeInto(value) { return new TextEncoder().encode(value); } } } },
    './HuaweiHttp': { HuaweiHttp: http, HuaweiSession: class {}, HuaweiApiRejection: Rejection },
    './NativeInstallCore': { NativeInstallCore: class {} },
  });
  const service = new HuaweiSigning({ accessToken: 'account-token', userId: 'user', teamId: 'team' }, core,
    () => { if (options.cancelAfterList && calls.some(row => row.url.endsWith('/cert/list'))) throw Error('cancelled'); });
  return { calls, files, profile, udid, validDeviceProfile, cloudId, downloads, forcedRefreshes,
    acknowledge: () => service.acknowledgeUncertainRequest(),
    list: () => service.listDebugCertificates(), validate: id => service.validateDebugCertificate(id),
    delete: id => service.deleteDebugCertificate(id),
    prepare: (selectedId = '') => service.prepare({ bundleName: 'com.example.app', permissions: ['ohos.permission.INTERNET'] }, udid, selectedId) };
}

test('已有配对证书不重复申请，普通网络权限不冒充 ACL 申请', async () => {
  const f = await signingFixture({ existing: true });
  const result = await f.prepare();
  assert.ok(result.key.endsWith('.pem'));
  assert.ok(!f.calls.some(row => row.url.endsWith('/cert/add')));
  const create = f.calls.find(row => row.url.endsWith('/provision/add'));
  assert.equal(create.body.aclPermissionList.length, 0);
  const count = f.calls.filter(row => row.url.endsWith('/provision/add')).length;
  await f.prepare();
  assert.equal(f.calls.filter(row => row.url.endsWith('/provision/add')).length, count, '有效 Profile 必须复用');
});

test('现有证书下载失败时停止，不能把失败当作无证书并新申请', async () => {
  const f = await signingFixture({ existing: true, downloadFails: true });
  await assert.rejects(f.prepare(), /download failed/);
  assert.ok(f.calls.some(row => row.url.endsWith('/objects/url/reapply')));
  assert.ok(!f.calls.some(row => row.url.endsWith('/cert/add')));
});

test('证书申请超时保留待核对标记，下次不能重复占用名额', async () => {
  const f = await signingFixture({ uncertain: true });
  await assert.rejects(f.prepare());
  assert.ok([...f.files.keys()].some(name => name.endsWith('.pending')));
  await assert.rejects(f.prepare());
  assert.equal(f.calls.filter(row => row.url.endsWith('/cert/add')).length, 1);
  await f.acknowledge();
  assert.ok(![...f.files.keys()].some(name => name.endsWith('.pending')));
  assert.ok(!f.calls.some(row => row.url.includes('/delete')));
  await assert.rejects(f.prepare(), error =>
    /华为服务请求失败/.test(error.message) && !error.message.includes('network timeout'));
  assert.equal(f.calls.filter(row => row.url.endsWith('/cert/add')).length, 2);
});

test('没有文件对象标识时兼容证书和 Profile 直链字段', async () => {
  const f = await signingFixture({ officialDownloadFields: true });
  const result = await f.prepare();
  assert.ok(result.certificate.endsWith('.cer'));
  assert.ok(!f.calls.some(row => row.url.endsWith('/objects/url/reapply')));
  const profileRequest = f.calls.find(row => row.url.endsWith('/provision/add'));
  assert.ok(profileRequest);
});

test('取消后不继续发起新的云端签名申请', async () => {
  const f = await signingFixture({ cancelAfterList: true });
  await assert.rejects(f.prepare(), /cancelled/);
  assert.ok(!f.calls.some(row => row.url.endsWith('/cert/add')));
  assert.ok(![...f.files.keys()].some(name => name.endsWith('.pending')));
});

test('华为明确拒绝申请后允许用户修复权限或额度再重试', async () => {
  const f = await signingFixture({ rejected: true });
  await assert.rejects(f.prepare(), /quota/);
  assert.equal(f.calls.filter(row => row.url.endsWith('/cert/add')).length, 1);
  assert.ok(![...f.files.keys()].some(name => name.endsWith('.pending')));
});

test('Profile 应用、设备、有效期和 ACL 全部核对；大编号不经过浮点截断', async () => {
  const f = await signingFixture();
  assert.equal(f.validDeviceProfile(f.profile, 'com.example.app', f.udid, []), true);
  assert.equal(f.validDeviceProfile(f.profile, 'com.other.app', f.udid, []), false);
  assert.equal(f.validDeviceProfile(f.profile, 'com.example.app', 'other', []), false);
  assert.equal(f.validDeviceProfile(f.profile, 'com.example.app', f.udid, ['ohos.permission.READ_CONTACTS']), false);
  assert.equal(f.validDeviceProfile({ ...f.profile, validity: { 'not-after': 1 } }, 'com.example.app', f.udid, []), false);
  assert.equal(f.cloudId('123456789012345678901'), '123456789012345678901');
  assert.throws(() => f.cloudId(123456789012345678901));
});

test('19 位数字编号保留原始精度，字符串/日期/对象下载字段单独解析', async () => {
  const { parseHuaweiJson, epochMillis, downloadLink } = await load('HuaweiApiData');
  const data = parseHuaweiJson('{"id":9999999999999999999,"text":"id:1234567890123456789\\\"ok","safe":123,"float":1.23e4}');
  assert.equal(data.id, '9999999999999999999');
  assert.equal(data.safe, 123); assert.equal(data.float, 12300);
  assert.equal(data.text, 'id:1234567890123456789"ok');
  for (const raw of ['{"id":0123456789012345678}', '{"id":+1234567890123456789}', 'null', '[]']) {
    assert.throws(() => parseHuaweiJson(raw));
  }
  assert.equal(epochMillis('2027-01-01'), Date.parse('2027-01-01'));
  assert.equal(epochMillis(1800000000), 1800000000000);
  assert.equal(epochMillis('1800000000000'), 1800000000000);
  assert.equal(downloadLink({ newUrl: ' https://download.dbankcdn.cn/cert ' }), 'https://download.dbankcdn.cn/cert');
  assert.equal(downloadLink({ other: 'secret' }), '');
});

function httpBoundary(responder) {
  const calls = [];
  const http = { RequestMethod: { GET: 'GET', POST: 'POST' }, HttpDataType: { ARRAY_BUFFER: 1 },
    createHttp: () => ({ destroy() {}, request: async (url, options) => {
      calls.push({ url, options }); return responder(url, options);
    } }) };
  return { http, calls };
}

test('刷新按需节流，更新 accessToken/JWT，不在每个列表请求重复续期', async () => {
  const b = httpBoundary(() => ({ responseCode: 200, result: JSON.stringify({ status: true,
    token: 'refreshed-jwt-token', userInfo: { userId: 'u', accessToken: 'refreshed-access-token', expiresAt: 1900000000 } }) }));
  const { HuaweiHttp, HuaweiSession } = await load('HuaweiHttp', { '@kit.NetworkKit': { http: b.http } });
  const session = Object.assign(new HuaweiSession(), { userId: 'u', teamId: 'u', jwtToken: 'saved-jwt-token-long', accessToken: 'old-access-token-long' });
  await HuaweiHttp.refreshSession(session);
  assert.equal(session.accessToken, 'refreshed-access-token');
  assert.equal(session.jwtToken, 'refreshed-jwt-token');
  assert.equal(session.accessTokenExpiresAt, 1900000000000);
  assert.equal(b.calls[0].options.header.refresh, 'true');
  for (let i = 0; i < 10; i++) await HuaweiHttp.refreshSession(session);
  assert.equal(b.calls.length, 1);
  session.accessTokenExpiresAt = Date.now() + 1000;
  session.lastRefreshAt = Date.now() - 61000;
  await HuaweiHttp.refreshSession(session);
  assert.equal(b.calls.length, 2);
});

for (const [label, response, expired] of [
  ['HTTP401', { responseCode: 401, result: '' }, true],
  ['业务401', { responseCode: 200, result: '{"ret":{"code":401}}' }, true],
  ['HTTP403', { responseCode: 403, result: '' }, false],
  ['HTTP429', { responseCode: 429, result: '' }, false],
  ['业务额度错误', { responseCode: 200, result: '{"ret":{"code":123,"msg":"secret"}}' }, false],
]) {
  test(label + ' 与会话失效正确分类，不把权限/额度/限流误当成登录过期', async () => {
    const b = httpBoundary(() => response);
    const { HuaweiHttp, HuaweiApiRejection } = await load('HuaweiHttp', { '@kit.NetworkKit': { http: b.http } });
    await assert.rejects(HuaweiHttp.json('https://connect-api.cloud.huawei.com/api/test'), error =>
      error instanceof HuaweiApiRejection && error.sessionExpired === expired && !error.message.includes('secret'));
  });
}

test('status:false 和身份变化确认为授权失效，暂时缺少令牌不删除已有登录', async () => {
  for (const payload of [{ status: false }, { status: 'false' },
    { userInfo: { userId: 'other', accessToken: 'refreshed-access-token' } },
    { userInfo: { userId: 'u', teamId: 'other', accessToken: 'refreshed-access-token' } },
    { status: true, userInfo: {} }]) {
    const b = httpBoundary(() => ({ responseCode: 200, result: JSON.stringify(payload) }));
    const { HuaweiHttp, HuaweiSession, HuaweiApiRejection } = await load('HuaweiHttp', { '@kit.NetworkKit': { http: b.http } });
    const session = Object.assign(new HuaweiSession(), { userId: 'u', teamId: 't', jwtToken: 'saved-jwt-token-long', accessToken: 'saved-access-token-long' });
    await assert.rejects(HuaweiHttp.refreshSession(session), error => payload.userInfo &&
      Object.keys(payload.userInfo).length === 0 ? !(error instanceof HuaweiApiRejection) : error.sessionExpired === true);
    assert.equal(session.accessToken, 'saved-access-token-long');
  }
});

test('整条编码 URL 可还原，正常签名查询原样传输；恶意地址只显示主机不泄露 query', async () => {
  const b = httpBoundary(() => ({ responseCode: 200, result: new ArrayBuffer(128) }));
  const { HuaweiHttp, isTrustedHuaweiDownloadUrl } = await load('HuaweiHttp', { '@kit.NetworkKit': { http: b.http } });
  const url = 'https://download.dbankcdn.cn/cert?signature=a%2Fb%2Bc%3D&x=1';
  await HuaweiHttp.download(url);
  await HuaweiHttp.download(encodeURIComponent(url));
  await HuaweiHttp.download('//download.dbankcdn.cn/cert');
  assert.equal(b.calls[0].url, url); assert.equal(b.calls[1].url, url);
  assert.equal(b.calls[2].url, 'https://download.dbankcdn.cn/cert');
  for (const bad of ['https://huawei.com\\@evil.example/cert', 'https://huawei.com.evil.example/cert?token=secret',
    'https://huawei.com/\ncert', 'https://huawei.com/' + 'a'.repeat(16384)]) {
    assert.equal(isTrustedHuaweiDownloadUrl(bad), false);
    await assert.rejects(HuaweiHttp.download(bad), error => !error.message.includes('secret') && !error.message.includes('/cert'));
  }
  await assert.rejects(HuaweiHttp.download(''), /未返回/);
  assert.equal(b.calls.length, 3);
});

const selectedCert = { id: '9999999999999999999', certType: 1, certName: '我的调试证书',
  expireTime: '2027-12-01', certObjectId: 'selected-object' };

test('手动选择只下载指定证书，Profile 使用完整 ID，临时探针会清理', async () => {
  const f = await signingFixture({ rows: [{ ...selectedCert, id: 'other' }, selectedCert], localKey: true });
  assert.equal((await f.validate(selectedCert.id)).id, selectedCert.id);
  assert.equal(f.downloads.length, 1);
  assert.equal(f.calls.find(row => row.url.endsWith('/objects/url/reapply')).body.sourceUrls, 'selected-object');
  assert.ok(![...f.files.keys()].some(name => name.includes('probe')));
  await f.prepare(selectedCert.id);
  assert.equal(f.calls.find(row => row.url.endsWith('/provision/add')).body.certList[0], selectedCert.id);
  assert.ok(!f.calls.some(row => row.url.endsWith('/cert/add')));
});

test('所选证书缺失/过期/不配对或没有私钥时，不申请新证书、不保留探针', async () => {
  for (const options of [{ rows: [] },
    { rows: [{ ...selectedCert, expireTime: 1 }] },
    { rows: [selectedCert], mismatch: true },
    { rows: [selectedCert], localKey: false }]) {
    const f = await signingFixture({ localKey: true, ...options });
    await assert.rejects(f.validate(selectedCert.id));
    assert.ok(!f.calls.some(row => row.url.endsWith('/cert/add')));
    assert.ok(![...f.files.keys()].some(name => name.includes('probe')));
  }
});

test('手动指定过期或不配对证书时停止安装，不回退申请', async () => {
  for (const options of [{ rows: [{ ...selectedCert, expireTime: 1 }] },
    { rows: [selectedCert], mismatch: true }, { rows: [] }]) {
    const f = await signingFixture(options);
    await assert.rejects(f.prepare(selectedCert.id));
    assert.ok(!f.calls.some(row => row.url.endsWith('/cert/add')));
  }
});

test('列表过滤调试证书并保留日期；大列表有边界，自动模式最多扫描20张', async () => {
  const f = await signingFixture({ rows: [selectedCert, { ...selectedCert, id: 'old', expireTime: 1 }, { certType: 2 }] });
  const rows = await f.list();
  assert.equal(rows.length, 2); assert.equal(rows[0].name, selectedCert.certName);
  assert.equal(rows[0].expireTime, Date.parse(selectedCert.expireTime));
  assert.equal(rows[1].expired, true); assert.equal(f.downloads.length, 0);
  const large = await signingFixture({ rows: Array.from({ length: 101 }, () => selectedCert) });
  await assert.rejects(large.list());
  const many = await signingFixture({ rows: Array.from({ length: 21 }, () => selectedCert) });
  await assert.rejects(many.prepare(), /先选择/); assert.equal(many.downloads.length, 0);
});

test('删除只接受已核对的调试证书，并向华为发送单个完整 ID', async () => {
  const f = await signingFixture({ rows: [selectedCert] });
  await f.delete(selectedCert.id);
  const deletion = f.calls.find(row => row.url.endsWith('/publish/v2/cert/delete'));
  assert.ok(deletion);
  assert.equal(deletion.body.certIds.join(','), selectedCert.id);
  assert.equal(deletion.headers.oauth2Token, 'account-token');
  await assert.rejects(f.delete('invalid/id'), /有效/);
  await assert.rejects(f.delete('missing'), /不存在/);
  assert.equal(f.calls.filter(row => row.url.endsWith('/publish/v2/cert/delete')).length, 1);
});

test('删除失败不被当成成功，云端拒绝时不追加删除请求', async () => {
  const f = await signingFixture({ rows: [selectedCert], deleteRejected: true });
  await assert.rejects(f.delete(selectedCert.id), /delete rejected/);
  assert.equal(f.calls.filter(row => row.url.endsWith('/publish/v2/cert/delete')).length, 1);
});

test('证书文件对象换取新链接优先于列表中的旧链接和非URL字段', async () => {
  const f = await signingFixture({ rows: [{ ...selectedCert, certDownloadUrl: { bad: 'not-url' }, certUrl: '/stale/cert' }] });
  await f.prepare(selectedCert.id);
  assert.equal(f.downloads[0], 'https://example.myhuaweicloud.com/cert');
});

test('401 只续期重试一次；403/429/额度不刷新重试', async () => {
  for (const code of [401, 403, 429, 123]) {
    const f = await signingFixture({ rejectCode: code });
    if (code === 401) {
      await f.list(); assert.equal(f.forcedRefreshes.length, 1); assert.equal(f.calls.length, 2);
      assert.equal(f.calls[1].headers.oauth2Token, 'refreshed-token');
    } else {
      await assert.rejects(f.list()); assert.equal(f.forcedRefreshes.length, 0); assert.equal(f.calls.length, 1);
    }
  }
  const f = await signingFixture({ rejectCode: 401, alwaysReject: true });
  await assert.rejects(f.list()); assert.equal(f.forcedRefreshes.length, 1); assert.equal(f.calls.length, 2);
});

async function pluginFixture(options = {}) {
  const files = options.files ?? new Map();
  const runs = [], writes = [];
  const { HuaweiSession, HuaweiApiRejection, HuaweiHttp } = await load('HuaweiHttp');
  class Core {
    root = '/sandbox';
    readTextMaterial(name) { if (options.settingsReadFails && name.includes('settings')) throw Error('read failed'); return files.get(name) ?? ''; }
    writeMaterial(name, bytes) { writes.push(name); files.set(name, new TextDecoder().decode(bytes)); }
    removeMaterial(name) { files.delete(name); }
    async run(name) { runs.push(name); return { udid: 'local-device' }; }
  }
  class Signing {
    constructor(session) { this.session = session; }
    async listDebugCertificates() {
      if (options.rejection) throw new HuaweiApiRejection('受控错误', options.rejection === 401);
      if (options.refresh) { this.session.accessToken = 'refreshed-access-token'; this.session.lastRefreshAt = Date.now(); }
      return [{ id: selectedCert.id, name: selectedCert.certName, expireTime: Date.parse(selectedCert.expireTime), expired: false }];
    }
    async validateDebugCertificate(id) {
      if (options.invalidSelection) throw Error('所选证书与本机私钥不匹配');
      return { id, name: selectedCert.certName, expireTime: Date.parse(selectedCert.expireTime), expired: false };
    }
    async deleteDebugCertificate(id) {
      if (options.deleteFailure) throw Error('删除被拒绝');
      if (options.deletedId && options.deletedId !== id) throw Error('证书不存在');
    }
  }
  const { default: Plugin } = await load('../plugins/RcodexHarmonyInstallPlugin', {
    '@kit.AbilityKit': { common: {}, bundleManager: {} },
    '@kit.CoreFileKit': { fileIo: { accessSync: () => false } },
    '@kit.ArkTS': { util: arkUtil },
    '@ohos/flutter_ohos': Object.fromEntries(['AbilityAware', 'AbilityPluginBinding', 'FlutterPlugin',
      'FlutterPluginBinding', 'MethodCall', 'MethodCallHandler', 'MethodChannel', 'MethodResult'].map(name => [name, class {}])),
    '../install/NativeInstallCore': { NativeInstallCore: Core },
    '../install/HuaweiAuthorization': { HuaweiAuthorization: class { cancel() {} } },
    '../install/HuaweiHttp': { HuaweiSession, HuaweiApiRejection, HuaweiHttp },
    '../install/HuaweiSigning': { HuaweiSigning: Signing },
    './RcodexBackgroundGuardController': { default: { getInstance: () => ({ attachContext() {} }) } },
  });
  const plugin = new Plugin();
  plugin.onAttachedToAbility({ getAbility: () => ({ context: {} }) });
  return { files, runs, writes, invoke: (method, args = {}) => new Promise(resolve => {
    plugin.onMethodCall({ method, argument: key => args[key] }, {
      success: value => resolve({ value }), error: (code, message) => resolve({ code, message }), notImplemented: () => resolve({}) });
  }), state: () => JSON.parse(plugin.state()) };
}

function persistedFiles() {
  return new Map([
    ['huawei-session.json', JSON.stringify({ userId: 'u', teamId: 't', displayName: '已保存账号',
      jwtToken: 'saved-jwt-token-long', accessToken: 'saved-access-token-long', lastRefreshAt: Date.now() })],
    ['harmony-install-settings.json', JSON.stringify({ port: 45678, certificateAccountId: 'u', certificateTeamId: 't',
      certificateId: selectedCert.id, certificateName: selectedCert.certName, certificateExpiresAt: 0 })],
  ]);
}

test('重启恢复端口/账号/所选证书；坏设置或读取失败不清账号，团队不匹配不恢复证书', async () => {
  const f = await pluginFixture({ files: persistedFiles() });
  assert.equal(f.state().port, 45678); assert.equal(f.state().account, '已保存账号');
  assert.equal(f.state().certificateId, selectedCert.id);
  for (const options of [{ corrupt: true }, { settingsReadFails: true }, { otherTeam: true }]) {
    const files = persistedFiles();
    if (options.corrupt) files.set('harmony-install-settings.json', '{invalid');
    if (options.otherTeam) files.set('harmony-install-settings.json', JSON.stringify({ certificateAccountId: 'u', certificateTeamId: 'other', certificateId: selectedCert.id }));
    const f = await pluginFixture({ files, ...options });
    assert.equal(f.state().account, '已保存账号'); assert.equal(f.state().certificateId, '');
    assert.ok(files.has('huawei-session.json'));
  }
});

test('插件只有确认会话失效才清登录，普通错误保存账号；续期结果会持久化', async () => {
  for (const rejection of [401, 403, 429, 123]) {
    const f = await pluginFixture({ files: persistedFiles(), rejection });
    await f.invoke('listCertificates');
    assert.equal(f.files.has('huawei-session.json'), rejection !== 401);
    assert.equal(f.state().account.length > 0, rejection !== 401);
  }
  const f = await pluginFixture({ files: persistedFiles(), refresh: true });
  await f.invoke('listCertificates');
  assert.equal(JSON.parse(f.files.get('huawei-session.json')).accessToken, 'refreshed-access-token');
  const restored = await pluginFixture({ files: f.files });
  assert.equal(restored.state().account, '已保存账号');
});

test('选择失败不改当前项；自动模式清空选择并落盘；列表不重复写令牌、不切断连接', async () => {
  const f = await pluginFixture({ files: persistedFiles(), invalidSelection: true });
  await f.invoke('connect', { port: 45678 });
  await f.invoke('selectCertificate', { id: 'other' });
  assert.equal(f.state().certificateId, selectedCert.id); assert.equal(f.state().connected, true);
  await f.invoke('listCertificates');
  const count = f.writes.filter(name => name === 'huawei-session.json').length;
  await f.invoke('listCertificates');
  assert.equal(f.writes.filter(name => name === 'huawei-session.json').length, count);
  assert.equal(f.runs.filter(name => name === 'disconnect').length, 0);
  await f.invoke('selectCertificate', { id: '' });
  assert.equal(f.state().certificateId, '');
  const restored = await pluginFixture({ files: f.files }); assert.equal(restored.state().certificateId, '');
  assert.ok(!JSON.stringify(f.state()).includes('token'));
});

test('删除当前证书后清空当前选择并持久化，删除失败保留原选择', async () => {
  const f = await pluginFixture({ files: persistedFiles(), deletedId: selectedCert.id });
  await f.invoke('deleteCertificate', { id: selectedCert.id });
  assert.equal(f.state().certificateId, '');
  const settings = JSON.parse(f.files.get('harmony-install-settings.json'));
  assert.equal(settings.certificateId, '');

  const failed = await pluginFixture({ files: persistedFiles(), deleteFailure: true });
  await failed.invoke('deleteCertificate', { id: selectedCert.id });
  assert.equal(failed.state().certificateId, selectedCert.id);
});

test('未授权时不能删除调试证书', async () => {
  const f = await pluginFixture();
  const result = await f.invoke('deleteCertificate', { id: selectedCert.id });
  assert.equal(result.code, 'failed');
  assert.match(result.message, /授权/);
});
