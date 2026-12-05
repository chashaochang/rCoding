// 执行：node --experimental-vm-modules apps/mobile/test/native/ohos_session_file_plugin_test.cjs
// 直接执行生产 ArkTS 插件；系统文件选择器使用边界替身，文件复制仍写入真实临时文件。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require(require.resolve('typescript', {
  paths: [path.resolve(__dirname, '../../../../services/gateway')],
}));
const { test } = require('node:test');

const pluginPath = path.resolve(
  __dirname,
  '../../ohos/entry/src/main/ets/plugins/RcodexSessionFilePlugin.ets',
);
const pluginCode = ts.transpileModule(fs.readFileSync(pluginPath, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const targetUri = 'file://docs/download.bin';

async function fixture(t, options = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rcodex-ohos-file-'));
  const cacheDir = path.join(root, 'cache');
  const tempDir = path.join(root, 'temp');
  const filesDir = path.join(root, 'files');
  const sourceDir = path.join(tempDir, 'rcodex-download-1');
  const source = path.join(sourceDir, 'source.bin');
  const target = path.join(root, 'download.bin');
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 17, 0x5a);
  await Promise.all([
    fsp.mkdir(cacheDir),
    fsp.mkdir(sourceDir, { recursive: true }),
    fsp.mkdir(filesDir),
  ]);
  await fsp.writeFile(source, bytes);
  const handles = new Map();
  let pickerCount = 0;
  let responseCount = 0;
  let unlinkCount = 0;
  let acquired = 0;
  let released = 0;
  const notices = [];
  t.after(async () => {
    for (const handle of handles.values()) await handle.close();
    await fsp.rm(root, { recursive: true, force: true });
  });

  const fileIo = {
    OpenMode: { READ_WRITE: 2, CREATE: 4, TRUNC: 8 },
    lstatSync: fs.lstatSync,
    open: async (name) => {
      if (options.failOpen) throw new Error('cannot open target');
      const handle = await fsp.open(name === targetUri ? target : name, 'w+');
      handles.set(handle.fd, handle);
      return { fd: handle.fd };
    },
    copyFile: async (src, fd) => {
      if (options.failCopy) throw new Error('copy failed');
      assert.ok(handles.has(fd), '必须写入系统选择器授权的文件描述符');
      await fsp.copyFile(src, target);
      if (options.truncateCopy) await fsp.truncate(target, 1);
    },
    fsync: async () => {},
    stat: async (name) => typeof name === 'number' ? handles.get(name).stat() : fsp.stat(name),
    close: async (file) => {
      const fd = typeof file === 'number' ? file : file.fd;
      const handle = handles.get(fd);
      if (handle != null) {
        await handle.close();
        handles.delete(fd);
      }
      if (options.failClose) throw new Error('close failed');
    },
    unlink: async (name) => {
      unlinkCount += 1;
      await fsp.rm(name === targetUri ? target : name, { force: true });
    },
  };
  class DocumentViewPicker {
    async save(saveOptions) {
      pickerCount += 1;
      assert.deepEqual(Array.from(saveOptions.newFileNames), ['download.bin']);
      if (options.cancel) return [];
      return [targetUri];
    }
  }
  const boundaryModules = {
    './RcodexBackgroundGuardController': { default: {
      getInstance: () => ({
        attachContext: () => {},
        acquireDataTransferLease: async () => { acquired++; return !options.denyBackground; },
        releaseDataTransferLease: async () => { released++; },
      }),
    } },
    './RcodexDownloadNotificationService': { default: class {
      attachContext() {}
      async begin(id, fileName) { notices.push(['begin', id, fileName]); }
      async update(id, received, total, speed) { notices.push(['update', id, received, total, speed]); }
      async finish(id, outcome) { notices.push(['finish', id, outcome]); }
    } },
    '@kit.AbilityKit': { common: {} },
    '@kit.BasicServicesKit': { BusinessError: Error },
    '@kit.CoreFileKit': {
      fileIo,
      picker: { DocumentSaveOptions: class {}, DocumentViewPicker },
    },
    '@ohos/flutter_ohos': Object.fromEntries([
      'AbilityAware', 'AbilityPluginBinding', 'FlutterPlugin', 'FlutterPluginBinding',
      'MethodCall', 'MethodCallHandler', 'MethodChannel', 'MethodResult',
    ].map((name) => [name, class {}])),
  };
  const context = vm.createContext({ console });
  const module = new vm.SourceTextModule(pluginCode, { context, identifier: pluginPath });
  await module.link((specifier) => {
    const exports = boundaryModules[specifier];
    assert.ok(exports, `未声明的系统依赖：${specifier}`);
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, { context });
  });
  await module.evaluate();
  const plugin = new module.namespace.default();
  plugin.onAttachedToAbility({
    getAbility: () => ({ context: { cacheDir, tempDir, filesDir } }),
  });

  return {
    acquired: () => acquired,
    released: () => released,
    notices,
    invoke: (method, args) => new Promise((resolve) => {
      plugin.onMethodCall({ method, argument: (key) => args[key] }, {
        success: (value) => resolve(value),
        error: (code) => resolve({ error: code }),
      });
    }),
    source,
    target,
    bytes,
    handles,
    pickerCount: () => pickerCount,
    responseCount: () => responseCount,
    unlinkCount: () => unlinkCount,
    save: (sourcePath = source, fileName = 'download.bin') => new Promise((resolve) => {
      const args = { path: sourcePath, fileName };
      plugin.onMethodCall({ method: 'saveFile', argument: (key) => args[key] }, {
        success: (value) => { responseCount += 1; resolve({ ok: value }); },
        error: (code) => { responseCount += 1; resolve({ error: code }); },
      });
    }),
  };
}

test('后台下载按 taskId 关联进度和终态，重复结束不释放其他任务', async (t) => {
  const f = await fixture(t);
  assert.equal(await f.invoke('beginBackgroundDownload', { taskId: 'a', fileName: 'a.bin' }), true);
  await f.invoke('beginBackgroundDownload', { taskId: 'b', fileName: 'b.bin' });
  await f.invoke('updateBackgroundDownload', { taskId: 'a', received: 80, total: 100, bytesPerSecond: 12.5 });
  await f.invoke('endBackgroundDownload', { taskId: 'a', outcome: 'completed' });
  await f.invoke('endBackgroundDownload', { taskId: 'a', outcome: 'completed' });
  assert.equal(f.acquired(), 2);
  assert.equal(f.released(), 1);
  await f.invoke('endBackgroundDownload', { taskId: 'b', outcome: 'cancelled' });
  assert.equal(f.released(), 2);
  assert.deepEqual(f.notices, [
    ['begin', 'a', 'a.bin'], ['begin', 'b', 'b.bin'],
    ['update', 'a', 80, 100, 12.5], ['finish', 'a', 'completed'], ['finish', 'b', 'cancelled'],
  ]);
});

test('后台保活未获准仍处理通知，结束不释放未取得的租约', async (t) => {
  const f = await fixture(t, { denyBackground: true });
  assert.equal(await f.invoke('beginBackgroundDownload', { taskId: 'a', fileName: 'a.bin' }), false);
  await f.invoke('endBackgroundDownload', { taskId: 'a', outcome: 'failed' });
  assert.equal(f.released(), 0);
  assert.deepEqual(f.notices, [['begin', 'a', 'a.bin'], ['finish', 'a', 'failed']]);
});

test('系统选择目标后按路径复制大文件，关闭文件后才返回成功', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.save()).ok, true);
  assert.deepEqual(await fsp.readFile(f.target), f.bytes);
  assert.equal(f.handles.size, 0);
  assert.equal(f.responseCount(), 1);
});

test('用户取消保存时返回 false 且不创建目标文件', async (t) => {
  const f = await fixture(t, { cancel: true });
  assert.equal((await f.save()).ok, false);
  assert.equal(fs.existsSync(f.target), false);
  assert.equal(f.handles.size, 0);
});

test('拒绝导出应用沙箱外文件', async (t) => {
  const f = await fixture(t);
  const outside = path.join(
    path.dirname(path.dirname(path.dirname(f.source))),
    'outside.bin',
  );
  await fsp.writeFile(outside, Buffer.from('outside'));
  assert.equal((await f.save(outside)).error, 'invalid_path');
  assert.equal(f.pickerCount(), 0);
});

for (const [name, option] of [
  ['打开目标失败', 'failOpen'],
  ['复制失败', 'failCopy'],
  ['复制不完整', 'truncateCopy'],
  ['关闭失败', 'failClose'],
]) {
  test(`${name}时不能误报成功，并清理残缺文件`, async (t) => {
    const f = await fixture(t, { [option]: true });
    assert.equal((await f.save()).error, 'save_failed');
    assert.equal(f.handles.size, 0);
    assert.equal(fs.existsSync(f.target), false);
    assert.equal(f.unlinkCount(), 1);
  });
}
