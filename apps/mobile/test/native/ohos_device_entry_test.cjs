const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require(require.resolve('typescript', {
  paths: [path.resolve(__dirname, '../../../../services/gateway')],
}));

const source = fs.readFileSync(path.resolve(
  __dirname, '../../ohos/entry/src/main/ets/entryability/EntryAbility.ets',
), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});

for (const type of ['2in1', 'tablet', 'phone', 'default']) {
  test(`${type} 按系统类型选择入口和安装插件`, () => {
    const exports = {};
    const plugins = [];
    const received = [];
    const forwarded = [];
    const authorizationUri = 'rcoding://harmony-install/authorization';
    const mocks = {
      '@ohos/flutter_ohos': { FlutterAbility: class {
        configureFlutterEngine() {}
        onCreate(want) { forwarded.push(['create', want]); }
        onNewWant(want) { forwarded.push(['new', want]); }
      } },
      '@kit.BasicServicesKit': { deviceInfo: { deviceType: type } },
      '../plugins/GeneratedPluginRegistrant': { GeneratedPluginRegistrant: { registerWith() {} } },
      '../install/HuaweiLoginCallback': { AUTH_RETURN_URI: authorizationUri },
      '../plugins/RcodexHarmonyFileOpenPlugin': { default: class {
        name = 'RcodexHarmonyFileOpenPlugin';
        acceptWant(want) {
          received.push(want);
          return want.action === 'ohos.want.action.viewData' && want.uri.startsWith('file://');
        }
      } },
    };
    vm.runInNewContext(outputText, {
      exports,
      require(id) {
        return mocks[id] ?? { default: class { name = id.split('/').pop(); } };
      },
    });
    const ability = new exports.default();
    ability.configureFlutterEngine({ getPlugins: () => ({ add: (plugin) => plugins.push(plugin.name) }) });

    const desktop = type === '2in1';
    assert.equal(ability.getDartEntrypointFunctionName(), desktop ? 'harmonyDesktopMain' : 'main');
    assert.equal(plugins.includes('RcodexDesktopWindowPlugin'), desktop);
    // 桌面和移动端共用完整安装链路，桌面只额外注册窗口壳插件。
    assert.equal(plugins.includes('RcodexHarmonyInstallPlugin'), true);
    assert.equal(plugins.includes('RcodexHarmonyFileOpenPlugin'), true);
    assert.ok(plugins.includes('RcodexSessionFilePlugin'));
    const cold = { action: 'ohos.want.action.viewData', uri: 'file://docs/cold.hap' };
    const warm = { action: 'ohos.want.action.viewData', uri: 'file://docs/warm.hap' };
    const home = { action: 'action.system.home' };
    ability.onCreate(cold, {});
    ability.onNewWant(warm, {});
    ability.onNewWant({ uri: authorizationUri }, {});
    ability.onNewWant({ uri: 'rcodex://harmony-install/authorization' }, {});
    ability.onNewWant(home, {});
    assert.deepEqual(received, [cold, warm, home]);
    assert.deepEqual(forwarded, [['create', cold], ['new', home]]);
  });
}
