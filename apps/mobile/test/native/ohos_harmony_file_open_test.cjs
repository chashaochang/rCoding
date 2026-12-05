// 执行生产 ArkTS，通过真实临时文件验证有界读写、生命周期与错误回收。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require(require.resolve('typescript', {
  paths: [path.resolve(__dirname, '../../../../services/gateway')],
}));

const sourcePath = path.resolve(__dirname,
  '../../ohos/entry/src/main/ets/plugins/RcodexHarmonyFileOpenPlugin.ets');
const code = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const uri = 'file://docs/%E6%B5%8B%E8%AF%95.HAP';
const want = (value = uri) => ({ action: 'ohos.want.action.viewData', uri: value });

async function fixture(t, options = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rcodex-hap-open-'));
  const cacheDir = path.join(root, 'cache');
  const source = path.join(root, 'source.hap');
  const cacheRoot = path.join(cacheDir, 'harmony-file-open');
  await fsp.mkdir(cacheDir);
  const bytes = Buffer.alloc(3 * 1024 * 1024 + 17, 0x5a);
  await fsp.writeFile(source, bytes);
  if (options.symlink) await fsp.symlink(root, cacheRoot);
  if (options.stale) {
    await fsp.mkdir(cacheRoot);
    await fsp.writeFile(path.join(cacheRoot, 'incoming.part'), 'stale');
    await fsp.writeFile(path.join(cacheRoot, 'incoming.hap'), 'stale');
    await fsp.writeFile(path.join(cacheDir, 'unrelated.txt'), 'keep');
  }
  const handles = new Map(), opened = [], notices = [], logs = [];
  let maxBuffer = 0, totalRead = 0, sourceFd = -1, readCalls = 0;
  t.after(async () => {
    for (const handle of handles.values()) await handle.close();
    await fsp.rm(root, { recursive: true, force: true });
  });
  const fileIo = {
    OpenMode: { READ_ONLY: 1, CREATE: 2, READ_WRITE: 4, TRUNC: 8, NOFOLLOW: 16 },
    accessSync: fs.existsSync,
    mkdirSync: fs.mkdirSync,
    lstatSync: fs.lstatSync,
    unlinkSync: fs.unlinkSync,
    open: async (name, mode) => {
      opened.push(name);
      if (!name.startsWith('file://')) assert.ok(mode & 16);
      if (options.denied && name.startsWith('file://')) throw Error('permission denied: secret uri');
      const handle = await fsp.open(name.startsWith('file://') ? source : name, mode === 1 ? 'r' : 'w+');
      handles.set(handle.fd, handle);
      if (name.startsWith('file://')) sourceFd = handle.fd;
      return { fd: handle.fd };
    },
    stat: async (fd) => {
      const stat = typeof fd === 'number' ? await handles.get(fd).stat() : await fsp.stat(fd);
      if (fd === sourceFd && options.size !== undefined) {
        return { size: options.size, isFile: () => !options.directory };
      }
      return stat;
    },
    read: async (fd, buffer, { length }) => {
      readCalls++;
      if (options.beforeRead) await options.beforeRead(readCalls);
      maxBuffer = Math.max(maxBuffer, buffer.byteLength);
      if (options.failRead) throw Error('read failed with private path');
      if (options.growing && totalRead >= bytes.length) {
        totalRead++;
        return 1;
      }
      const count = options.shortRead ? Math.min(77777, length) : length;
      const { bytesRead } = await handles.get(fd).read(Buffer.from(buffer), 0, count, null);
      totalRead += bytesRead;
      return bytesRead;
    },
    write: async (fd, buffer, { length }) => {
      maxBuffer = Math.max(maxBuffer, buffer.byteLength);
      if (options.zeroWrite) return 0;
      const count = options.shortWrite ? Math.min(55555, length) : length;
      const { bytesWritten } = await handles.get(fd).write(Buffer.from(buffer), 0, count, null);
      return bytesWritten;
    },
    fsync: async fd => handles.get(fd).sync(),
    rename: fsp.rename,
    close: async file => {
      const handle = handles.get(file.fd);
      await handle.close();
      handles.delete(file.fd);
    },
  };
  class MethodChannel {
    setMethodCallHandler() {}
    invokeMethod(method) { notices.push(method); }
  }
  const mocks = {
    '@kit.CoreFileKit': {
      fileIo,
      fileUri: { FileUri: class {
        constructor(value) { this.name = decodeURIComponent(new URL(value).pathname.split('/').pop()); }
      } },
      statfs: { getFreeSize: async () => options.free ?? 10 * 1024 ** 3 },
    },
    '@ohos/flutter_ohos': { MethodChannel },
  };
  const exports = {};
  vm.runInNewContext(code, {
    exports, ArrayBuffer,
    console: { info: value => logs.push(value) },
    require: id => { assert.ok(mocks[id], id); return mocks[id]; },
  });
  const plugin = new exports.default();
  plugin.onAttachedToEngine({ getBinaryMessenger() {} });
  const attach = () => plugin.onAttachedToAbility({ getAbility: () => ({ context: { cacheDir } }) });
  if (!options.cold) attach();
  const invoke = method => new Promise((resolve, reject) => {
    plugin.onMethodCall({ method }, {
      success: value => resolve(value === null ? null : JSON.parse(value)),
      error: reject,
      notImplemented: () => reject(Error('unimplemented')),
    });
  });
  return {
    plugin, attach, invoke, opened, notices, logs, handles, bytes, cacheDir, cacheRoot,
    metrics: () => ({ maxBuffer, totalRead, readCalls }),
    take: () => invoke('takePendingPackage'),
    release: () => invoke('releasePackage'),
  };
}

test('HAP 文件关联只注册单文件 FileOpen，并保留授权链接', () => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    '../../ohos/entry/src/main/module.json5'), 'utf8'));
  const ability = manifest.module.abilities[0];
  assert.equal(ability.launchType, 'singleton');
  const fileSkill = ability.skills.find(skill => skill.uris?.some(row => row.linkFeature === 'FileOpen'));
  assert.deepEqual(fileSkill.uris, [{
    scheme: 'file', type: 'openharmony.hap', linkFeature: 'FileOpen', maxFileSupported: 1,
  }]);
  assert.ok(ability.skills.some(skill => skill.uris?.some(row => row.scheme === 'rcodex')));
});

test('冷启动 Want 在通道就绪前暂存，按 URI 导入，释放后可再次打开', async t => {
  const f = await fixture(t, { cold: true });
  assert.equal(f.plugin.acceptWant(want()), true);
  assert.deepEqual(f.notices, []);
  assert.equal(await f.take(), null);
  f.attach();
  assert.deepEqual(f.notices, ['available']);
  const value = await f.take();
  assert.equal(value.name, '测试.HAP');
  assert.deepEqual(await fsp.readFile(value.path), f.bytes);
  assert.equal(f.opened[0], uri);
  assert.equal(await f.take(), null);
  assert.equal(f.handles.size, 0);
  await f.release();
  assert.equal(fs.existsSync(value.path), false);
  f.plugin.acceptWant(want());
  assert.ok((await f.take()).path);
});

test('热启动支持 stream，重复事件不重复导入，其他文件在页面关闭前提示忙', async t => {
  const f = await fixture(t);
  await f.take();
  f.plugin.acceptWant({ action: 'ohos.want.action.viewData', parameters: { 'ability.params.stream': [uri] } });
  f.plugin.acceptWant(want());
  const value = await f.take();
  f.plugin.acceptWant(want());
  assert.equal(await f.take(), null);
  f.plugin.acceptWant(want('file://docs/other.hap'));
  assert.deepEqual(await f.take(), { error: 'busy' });
  assert.deepEqual(await fsp.readFile(value.path), f.bytes);
  assert.equal(f.opened.filter(row => row.startsWith('file://')).length, 1);
});

test('拒绝多文件和非 HAP，忽略其他 action、网络和授权链接', async t => {
  const f = await fixture(t);
  for (const value of [
    { action: 'ohos.want.action.viewData', parameters: { 'ability.params.stream': [uri, uri] } },
    { ...want(), parameters: { 'ability.params.stream': ['file://docs/b.hap'] } },
  ]) {
    assert.equal(f.plugin.acceptWant(value), true);
    assert.deepEqual(await f.take(), { error: 'multiple' });
  }
  for (const value of ['file://docs/a.txt', 'file://docs/%00.hap', 'file://docs/%ZZ.hap', 'file://docs/' + 'a'.repeat(8192)]) {
    f.plugin.acceptWant(want(value));
    assert.deepEqual(await f.take(), { error: 'invalid' });
  }
  for (const value of [want('https://example.org/a.hap'), { uri }, want('rcodex://harmony-install/authorization')]) {
    assert.equal(f.plugin.acceptWant(value), false);
  }
  assert.deepEqual(f.opened, []);
});

for (const [name, options, error] of [
  ['空包', { size: 0 }, 'size'],
  ['超大包', { size: 1024 ** 3 + 1 }, 'size'],
  ['目录', { size: 10, directory: true }, 'size'],
  ['空间不足', { free: 1 }, 'space'],
  ['URI 授权失效', { denied: true }, 'read_failed'],
  ['读取失败', { failRead: true }, 'read_failed'],
  ['短写无进展', { zeroWrite: true }, 'read_failed'],
  ['源文件增长', { growing: true }, 'changed'],
  ['源文件截断', { size: 4 * 1024 * 1024 }, 'changed'],
  ['缓存目录为链接', { symlink: true }, 'read_failed'],
]) {
  test(`${name} 关闭描述符并清理残留，失败消息不含 URI`, async t => {
    const f = await fixture(t, options);
    f.plugin.acceptWant(want());
    assert.deepEqual(await f.take(), { error });
    assert.equal(f.handles.size, 0);
    assert.equal(fs.existsSync(path.join(f.cacheRoot, 'incoming.part')), false);
    assert.equal(fs.existsSync(path.join(f.cacheRoot, 'incoming.hap')), false);
    assert.ok(f.logs.every(line => !line.includes(uri) && !line.includes(f.cacheDir)));
  });
}

test('短读短写仍完整导入，缓冲上限 1 MiB，无整包通道传输', async t => {
  const f = await fixture(t, { shortRead: true, shortWrite: true });
  f.plugin.acceptWant(want());
  const value = await f.take();
  assert.deepEqual(await fsp.readFile(value.path), f.bytes);
  assert.equal(f.metrics().maxBuffer, 1024 * 1024);
  assert.equal(f.metrics().totalRead, f.bytes.length);
  assert.ok(JSON.stringify(value).length < 1024);
});

test('导入期间重复 Want 和并发取件不追加复制，销毁后取消并回收', async t => {
  let resume, started;
  const waiting = new Promise(resolve => { resume = resolve; });
  const reading = new Promise(resolve => { started = resolve; });
  const f = await fixture(t, { beforeRead: async count => {
    if (count === 1) { started(); await waiting; }
  } });
  f.plugin.acceptWant(want());
  const pending = f.take();
  await reading;
  f.plugin.acceptWant(want());
  assert.equal(await f.take(), null);
  f.plugin.acceptWant(want('file://docs/b.hap'));
  assert.deepEqual(await f.take(), { error: 'busy' });
  f.plugin.onDetachedFromAbility();
  resume();
  assert.deepEqual(await pending, { error: 'cancelled' });
  assert.equal(f.handles.size, 0);
  assert.equal(fs.existsSync(path.join(f.cacheRoot, 'incoming.part')), false);
});

test('启动只清理本功能的固定缓存文件', async t => {
  const f = await fixture(t, { stale: true });
  assert.deepEqual(await fsp.readdir(f.cacheRoot), []);
  assert.equal(await fsp.readFile(path.join(f.cacheDir, 'unrelated.txt'), 'utf8'), 'keep');
});
