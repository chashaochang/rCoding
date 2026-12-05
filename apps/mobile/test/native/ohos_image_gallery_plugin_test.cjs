// 执行：node --experimental-vm-modules apps/mobile/test/native/ohos_image_gallery_plugin_test.cjs
// 直接执行生产 ArkTS 插件；仅替换系统授权和文件 URI 边界，图片仍写入真实临时文件。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
// 复用仓库现有 TypeScript 开发依赖，无需给 App 引入运行时依赖。
const ts = require(require.resolve('typescript', {
  paths: [path.resolve(__dirname, '../../../../services/gateway')],
}));
const { test } = require('node:test');

const pluginPath = path.resolve(__dirname, '../../ohos/entry/src/main/ets/plugins/RcodexImageGalleryPlugin.ets');
const pluginCode = ts.transpileModule(fs.readFileSync(pluginPath, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ9kAAAAASUVORK5CYII=', 'base64');
const assetUri = 'file://media/Photo/1/test.png';

async function fixture(t, options = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rcodex-ohos-gallery-'));
  const cache = path.join(root, 'image-save');
  const source = path.join(cache, 'source.png');
  const album = path.join(root, 'album.png');
  await fsp.mkdir(cache);
  await fsp.writeFile(source, image);
  const handles = new Map();
  let dialogCount = 0;
  let responseCount = 0;
  let openCount = 0;
  t.after(async () => {
    for (const handle of handles.values()) await handle.close();
    await fsp.rm(root, { recursive: true, force: true });
  });

  const fileIo = {
    OpenMode: { READ_ONLY: 0, READ_WRITE: 2 },
    accessSync: fs.existsSync,
    lstatSync: fs.lstatSync,
    mkdirSync: (name, recursive) => fs.mkdirSync(name, { recursive }),
    open: async (name, mode) => {
      openCount += 1;
      if (options.failOpen) throw new Error('cannot open gallery asset');
      const handle = await fsp.open(name === assetUri ? album : name, mode === 2 ? 'r+' : 'r');
      handles.set(handle.fd, handle);
      return { fd: handle.fd };
    },
    copyFile: async (src, fd) => {
      if (options.failCopy) throw new Error('gallery write failed');
      assert.ok(handles.has(fd), '必须写入系统授权后打开的文件描述符');
      await fsp.copyFile(src, album);
      if (options.truncateCopy) await fsp.truncate(album, 0);
    },
    stat: async (name) => typeof name === 'number' ? handles.get(name).stat() : fsp.stat(name),
    close: async (file) => {
      const fd = typeof file === 'number' ? file : file.fd;
      await handles.get(fd).close();
      handles.delete(fd);
      if (options.failClose) throw new Error('gallery close failed');
    },
  };
  const photoAccessHelper = {
    PhotoType: { IMAGE: 1 },
    getPhotoAccessHelper: () => ({
      showAssetsCreationDialog: async (uris, configs) => {
        dialogCount += 1;
        assert.deepEqual(Array.from(uris), [`file://${source}`]);
        assert.equal(configs[0].fileNameExtension, 'png');
        if (options.cancel) return [];
        // 系统只创建并授权空资源；应用必须自行写入内容。
        await fsp.writeFile(album, Buffer.alloc(0));
        return [assetUri];
      },
    }),
  };
  const boundaryModules = {
    '@kit.AbilityKit': { common: {} },
    '@kit.BasicServicesKit': { BusinessError: Error },
    '@kit.CoreFileKit': { fileIo, fileUri: { getUriFromPath: (name) => `file://${name}` } },
    '@kit.MediaLibraryKit': { photoAccessHelper },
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
  plugin.onAttachedToAbility({ getAbility: () => ({ context: { cacheDir: root } }) });

  return {
    source, album, handles,
    dialogCount: () => dialogCount,
    openCount: () => openCount,
    responseCount: () => responseCount,
    save: () => new Promise((resolve) => {
      const args = { path: source, mimeType: 'image/png', fileName: 'test.png' };
      plugin.onMethodCall({ method: 'saveImage', argument: (key) => args[key] }, {
        success: (value) => { responseCount += 1; resolve({ ok: value, openHandles: handles.size }); },
        error: (code) => { responseCount += 1; resolve({ error: code }); },
      });
    }),
  };
}

test('允许保存后，真实图片字节写入相册并关闭文件后才返回成功', async (t) => {
  const f = await fixture(t);
  const result = await f.save();
  assert.equal(result.ok, true);
  assert.deepEqual(await fsp.readFile(f.album), image, '授权不是保存，必须写入完整图片');
  assert.equal(result.openHandles, 0);
  assert.equal(f.responseCount(), 1);
  assert.deepEqual(await fsp.readFile(f.source), image, '原图应保留到 Dart 收到保存结果');
});

for (const [name, option] of [
  ['打开相册文件失败', 'failOpen'],
  ['写入相册文件失败', 'failCopy'],
  ['图片写入不完整', 'truncateCopy'],
  ['关闭相册文件失败', 'failClose'],
]) {
  test(`${name}时不能误报成功，且释放已打开的文件`, async (t) => {
    const f = await fixture(t, { [option]: true });
    assert.equal((await f.save()).error, 'save_failed');
    assert.equal(f.handles.size, 0);
    assert.equal(f.responseCount(), 1);
  });
}

test('取消授权时不写入相册', async (t) => {
  const f = await fixture(t, { cancel: true });
  assert.equal((await f.save()).error, 'permission_denied');
  assert.equal(fs.existsSync(f.album), false);
  assert.equal(f.openCount(), 0);
});

test('超过 25 MiB 的图片在授权和写入前被拒绝', async (t) => {
  const f = await fixture(t);
  await fsp.truncate(f.source, 25 * 1024 * 1024 + 1);
  assert.equal((await f.save()).error, 'image_too_large');
  assert.equal(f.dialogCount(), 0);
  assert.equal(f.openCount(), 0);
});
