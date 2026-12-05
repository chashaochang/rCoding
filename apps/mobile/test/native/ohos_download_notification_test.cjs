// node --experimental-vm-modules apps/mobile/test/native/ohos_download_notification_test.cjs
// 直接执行生产 ArkTS，替换系统通知边界；原生类型约束另由真实 HAP 编译验证。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require(require.resolve('typescript', {
  paths: [path.resolve(__dirname, '../../../../services/gateway')],
}));
const file = path.resolve(__dirname, '../../ohos/entry/src/main/ets/plugins/RcodexDownloadNotificationService.ets');
const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;

async function fixture(options = {}) {
  const published = [];
  const cancelled = [];
  const events = [];
  let templateQueries = 0;
  let wantQueries = 0;
  let templateAttempts = 0;
  const modules = {
    '@kit.AbilityKit': {
      wantAgent: {
        OperationType: { START_ABILITY: 1 },
        WantAgentFlags: { UPDATE_PRESENT_FLAG: 1 },
        getWantAgent: async () => { wantQueries++; return { target: 'EntryAbility' }; },
      },
    },
    '@kit.NotificationKit': { notificationManager: {
      ContentType: { NOTIFICATION_CONTENT_BASIC_TEXT: 0 },
      SlotType: { OTHER_TYPES: 65535 },
      isNotificationEnabled: async () => options.enabled !== false,
      isSupportTemplate: async () => { templateQueries++; return options.template !== false; },
      publish: async (request) => {
        if (request.template) {
          templateAttempts++;
          if (options.rejectTemplate) throw new Error('unsupported');
        }
        if (options.block && published.length === 1) await options.block;
        if (options.rejectAll) throw new Error('denied');
        published.push(JSON.parse(JSON.stringify(request)));
        events.push(`publish:${request.content.normal.title}`);
      },
      cancel: async (id) => { cancelled.push(id); events.push('cancel'); },
    } },
    '@ohos/flutter_ohos': { Log: { w() {} } },
  };
  const context = vm.createContext({ console });
  const module = new vm.SourceTextModule(code, { context });
  await module.link((specifier) => {
    const values = modules[specifier];
    assert.ok(values, specifier);
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [name, value] of Object.entries(values)) this.setExport(name, value);
    }, { context });
  });
  await module.evaluate();
  const service = new module.namespace.default();
  service.attachContext({ applicationInfo: { name: 'test.bundle' } });
  return { service, published, cancelled, events,
    templateQueries: () => templateQueries, wantQueries: () => wantQueries,
    templateAttempts: () => templateAttempts };
}

test('下载模板展示文件名、百分比和大小，刷新同一静音通知', async () => {
  const f = await fixture();
  await f.service.begin('a', 'large.bin');
  await f.service.update('a', 80 * 1024 * 1024, 100 * 1024 * 1024, 2.5 * 1024 * 1024);
  const notification = f.published.at(-1);
  assert.equal(notification.id, f.published[0].id);
  assert.equal(notification.template.name, 'downloadTemplate');
  assert.equal(notification.template.data.fileName, 'large.bin');
  assert.equal(notification.template.data.progressValue, 80);
  assert.match(notification.content.normal.title, /80%/);
  assert.match(notification.content.normal.title, /2.5 MB\/s/);
  assert.match(notification.template.data.title, /2.5 MB\/s/);
  assert.match(notification.content.normal.text, /80.0 MB \/ 100.0 MB/);
  assert.deepEqual(notification.notificationFlags, { soundEnabled: 2, vibrationEnabled: 2, bannerEnabled: 2 });
  assert.equal(notification.tapDismissed, false);
  assert.equal(notification.isAlertOnce, true);
  assert.equal(notification.wantAgent.target, 'EntryAbility');
  await f.service.update('a', 70, 100 * 1024 * 1024);
  assert.equal(f.published.at(-1).template.data.progressValue, 80);
  await f.service.update('a', 100 * 1024 * 1024, 100 * 1024 * 1024);
  assert.equal(f.published.at(-1).template.data.progressValue, 99);
  await f.service.finish('a', 'completed');
  assert.equal(f.published.at(-1).template, undefined);
  assert.equal(f.published.at(-1).content.normal.title, '下载完成');
  assert.doesNotMatch(f.published.at(-1).content.normal.text, /\/s/);
  assert.match(f.published.at(-1).content.normal.text, /返回 App 完成保存/);
  assert.equal(f.published.at(-1).tapDismissed, true);
  assert.ok(f.published.at(-1).autoDeletedTime > Date.now());
  assert.equal(f.templateQueries(), 1);
  assert.equal(f.wantQueries(), 1);
});

test('未知总长显示已下载量，不支持模板显示文字百分比', async () => {
  const f = await fixture({ template: false });
  await f.service.begin('a', 'a.bin');
  await f.service.update('a', 2048, 0, 512 * 1024);
  assert.match(f.published.at(-1).content.normal.text, /已下载 2.0 KB/);
  assert.doesNotMatch(f.published.at(-1).content.normal.title, /%/);
  assert.match(f.published.at(-1).content.normal.title, /512.0 KB\/s/);
  await f.service.update('a', 2048, 4096);
  assert.match(f.published.at(-1).content.normal.title, /50%/);
  assert.equal(f.published.at(-1).template, undefined);
});

test('系统拒绝模板后自动降级，之后不重复尝试模板', async () => {
  const f = await fixture({ rejectTemplate: true });
  await f.service.begin('a', 'a.bin');
  await f.service.update('a', 50, 100);
  await f.service.update('a', 60, 100, 123);
  assert.equal(f.templateAttempts(), 1);
  assert.match(f.published.at(-1).content.normal.title, /60%/);
  assert.match(f.published.at(-1).content.normal.title, /123 B\/s/);
  assert.equal(f.published.at(-1).template, undefined);
});

test('速度归零、非法数值及缺省参数安全显示，不遗留旧速度', async () => {
  const f = await fixture();
  await f.service.begin('a', 'a.bin');
  assert.match(f.published.at(-1).content.normal.title, /0 B\/s/);
  for (const speed of [0, -10, NaN, Infinity, undefined]) {
    await f.service.update('a', 50, 100, speed);
    assert.match(f.published.at(-1).content.normal.title, /0 B\/s/);
  }
});

test('通知权限关闭或发布异常不向下载链路抛出', async () => {
  for (const options of [{ enabled: false }, { rejectAll: true }]) {
    const f = await fixture(options);
    await f.service.begin('a', 'a.bin');
    await f.service.update('a', 10, 100);
    await f.service.finish('a', 'completed');
    assert.equal(f.published.length, 0);
  }
});

test('取消等待在途发布完成，迟到进度不能复活通知', async () => {
  let resolve;
  const block = new Promise((r) => { resolve = r; });
  const f = await fixture({ block });
  await f.service.begin('a', 'a.bin');
  const update = f.service.update('a', 80, 100);
  const finish = f.service.finish('a', 'cancelled');
  await f.service.update('a', 90, 100);
  assert.equal(f.cancelled.length, 0);
  resolve();
  await Promise.all([update, finish]);
  assert.equal(f.events.at(-1), 'cancel');
  assert.equal(f.published.length, 2);
  await f.service.update('a', 100, 100);
  await f.service.finish('a', 'completed');
  assert.equal(f.published.length, 2);
});

test('通知槽位隔离且最多八条，任务结束后槽位可复用', async () => {
  const f = await fixture();
  for (let i = 0; i < 9; i++) await f.service.begin(String(i), `${i}.bin`);
  assert.equal(f.published.length, 8);
  assert.equal(new Set(f.published.map((p) => p.id)).size, 8);
  await f.service.finish('0', 'failed');
  assert.equal(f.published.at(-1).content.normal.title, '下载失败');
  await f.service.begin('next', 'next.bin');
  assert.equal(f.published.at(-1).id, f.published[0].id);
});
