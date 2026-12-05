const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require(require.resolve('typescript', {
  paths: [path.resolve(__dirname, '../../../../services/gateway')],
}));

const petSource = fs.readFileSync(path.resolve(
  __dirname,
  '../../ohos/entry/src/main/ets/desktop/RcodexDesktopPet.ets',
), 'utf8');
const petWindowSource = fs.readFileSync(path.resolve(
  __dirname,
  '../../ohos/entry/src/main/ets/desktop/RcodexDesktopPetWindowController.ets',
), 'utf8');
const petPageSource = fs.readFileSync(path.resolve(
  __dirname,
  '../../ohos/entry/src/main/ets/pages/DesktopPet.ets',
), 'utf8');
const gatewayConsoleSource = fs.readFileSync(path.resolve(
  __dirname,
  '../../../../services/gateway/src/console-assets/console.js',
), 'utf8');
const gatewayConsoleScreenSource = fs.readFileSync(path.resolve(
  __dirname,
  '../../lib/screens/gateway_console_screen.dart',
), 'utf8');

function load(file, modules = {}, globals = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, '../../ohos/entry/src/main/ets', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    require(id) {
      assert.ok(id in modules, `Unexpected dependency: ${id}`);
      return modules[id];
    },
    ...globals,
  });
  return exports;
}

const contract = load('desktop/DesktopWindowContract.ets');

test('桌面宠物阻止图片拖拽并保持浮窗透明', () => {
  assert.ok((petSource.match(/\.draggable\(false\)/g) ?? []).length >= 2);
  assert.match(petSource, /\.onMouse\(\(event: MouseEvent\)/);
  assert.match(petSource, /event\.action === MouseAction\.Press/);
  assert.match(petSource, /event\.action === MouseAction\.Release/);
  assert.match(petSource, /event\.button === MouseButton\.Left/);
  assert.match(petSource, /moveWindowToGlobalDisplay/);
  assert.match(petSource, /getWindowProperties\(\)/);
  assert.match(petSource, /windowRect/);
  assert.match(petSource, /globalDisplayX/);
  assert.match(petSource, /DragCoordinateMode/);
  assert.match(petSource, /释放事件就是最后一个可靠指针位置/);
  assert.match(petSource, /DRAG_START_THRESHOLD/);
  assert.match(petSource, /pointer\.PointerStyle\.HAND_OPEN/);
  assert.match(petSource, /pointer\.PointerStyle\.HAND_GRABBING/);
  assert.match(petSource, /LONG_PRESS_FEEDBACK_DELAY/);
  assert.doesNotMatch(petSource, /\.startMoving\(/);
  assert.match(petSource, /\.responseRegion\(\{/);
  assert.match(petSource, /PET_IMAGE_PADDING/);
  assert.match(petSource, /\.width\(DESKTOP_PET_WINDOW_WIDTH\)/);
  assert.match(petSource, /\.height\(DESKTOP_PET_WINDOW_HEIGHT\)/);
  assert.match(petWindowSource, /await petWindow\.setUIContent\(DESKTOP_PET_PAGE\)/);
  assert.match(petWindowSource, /uiContext\.vp2px\(DESKTOP_PET_WINDOW_WIDTH\)/);
  assert.match(petWindowSource, /uiContext\.vp2px\(DESKTOP_PET_WINDOW_HEIGHT\)/);
  assert.match(petSource, /PET_IMAGE_SIZE = 180/);
  assert.match(petSource, /PET_IMAGE_PADDING = 10/);
  assert.match(petSource, /vp2px/);
  assert.doesNotMatch(petSource, /\.onTouch\(/);
  assert.doesNotMatch(petWindowSource, /enableDrag\(true\)/);
  assert.doesNotMatch(petSource, /\.bindMenu\(/);
  assert.doesNotMatch(petSource, /bubbleVisible/);
  assert.match(petWindowSource, /setWindowLayoutFullScreen\(false\)/);
  assert.match(petSource, /moveWindowToGlobalDisplay\(position\.x, position\.y\)/);
  assert.match(petWindowSource, /this\.applyTransparentSurface\(petWindow\)/);
  assert.ok(
    petWindowSource.indexOf('await petWindow.setUIContent(DESKTOP_PET_PAGE)') <
      petWindowSource.indexOf('await this.configureWindow(petWindow, position)') &&
      petWindowSource.indexOf('await this.configureWindow(petWindow, position)') <
      petWindowSource.indexOf('this.applyTransparentSurface(petWindow)'),
  );
  assert.match(petWindowSource, /setWindowBackgroundColor\('#00000000'\)/);
  assert.match(petPageSource, /\.backgroundColor\(Color\.Transparent\)/);
});

test('桌宠状态从当前会话实时同步到原生浮窗', () => {
  assert.match(gatewayConsoleSource, /globalThis\.RcodexDesktopState/);
  assert.match(gatewayConsoleSource, /globalThis\.RcodexDesktopPublishState = publishDesktopSessionState/);
  assert.match(gatewayConsoleSource, /publishDesktopSessionState\(\);\n  const session = selectedSession\(\);/);
  assert.match(gatewayConsoleSource, /\["running", "starting"\]\.includes\(session\?\.status\)/);
  assert.match(gatewayConsoleSource, /pendingInput \|\| \["waiting-approval", "waiting-input"\]/);
  assert.match(gatewayConsoleSource, /\["failed", "cancelled"\]\.includes\(session\?\.status\)/);
  assert.match(gatewayConsoleScreenSource, /addJavaScriptChannel\(\s*'RcodexDesktopState'/s);
  assert.match(gatewayConsoleScreenSource, /RcodexDesktopPublishState\?\.\(\)/);
});

test('隐藏系统标题时保留三键位置，缩放后使用新的避让尺寸', () => {
  const decorChanges = [];
  const insets = contract.integrateWindowTitle({
    setWindowDecorVisible: (visible) => decorChanges.push(visible),
    getWindowDecorVisible: () => false,
    getTitleButtonRect: () => ({ right: 6.5, top: 4, width: 111, height: 28 }),
  });
  assert.deepEqual(decorChanges, [false]);
  assert.equal(insets.right, 126);
  assert.equal(insets.height, 40);
  const maximized = contract.DesktopTitleInsets.fromRect({
    right: 12, top: 5, width: 132, height: 42,
  });
  assert.equal(maximized.right, 152);
  assert.equal(maximized.height, 47);
});

for (const failure of ['empty', 'unsupported', 'stillVisible']) {
  test(`${failure} 时保留系统标题栏和窗口按钮`, () => {
    const decorChanges = [];
    const insets = contract.integrateWindowTitle({
      setWindowDecorVisible(visible) {
        decorChanges.push(visible);
        if (!visible && failure === 'unsupported') throw new Error('not supported');
      },
      getWindowDecorVisible: () => failure === 'stillVisible',
      getTitleButtonRect: () => ({ right: 0, top: 0, width: 0, height: 0 }),
    });
    assert.equal(insets, undefined);
    assert.deepEqual(decorChanges, [false, true]);
  });
}

function pluginFixture() {
  const messages = [];
  const state = new Map();
  const listeners = new Map();
  let petToggleCount = 0;
  const mod = load('plugins/RcodexDesktopWindowPlugin.ets', {
    '../desktop/DesktopWindowContract': contract,
    '../desktop/RcodexDesktopPetWindowController': {
      default: class {
        show() { return Promise.resolve(); }
        restoreVisibility() { return Promise.resolve(); }
        hide() { return Promise.resolve(); }
        toggle() {
          petToggleCount++;
          return Promise.resolve();
        }
        destroy() { return Promise.resolve(); }
        setState() {}
      },
    },
    '@kit.BasicServicesKit': {
      deviceInfo: { deviceType: '2in1' },
    },
    '@ohos/flutter_ohos': {
      MethodChannel: class {
        setMethodCallHandler() {}
        invokeMethod(method, args) {
          messages.push([method, args]);
        }
      },
    },
  }, {
    AppStorage: { setOrCreate: (key, value) => state.set(key, value) },
  });
  const plugin = new mod.default();
  plugin.onAttachedToEngine({ getBinaryMessenger() {} });
  plugin.onAttachedToAbility({
    getAbility: () => ({
      context: {
        eventHub: {
          on(event, handler) {
            assert.ok([
              contract.DESKTOP_ACTION_EVENT,
              contract.DESKTOP_PET_ACTION_EVENT,
            ].includes(event));
            listeners.set(event, handler);
          },
          off(event, handler) {
            assert.equal(handler, listeners.get(event));
            listeners.delete(event);
          },
        },
      },
    }),
  });
  function call(method, args = {}) {
    return new Promise((resolve) => {
      plugin.onMethodCall({ method, argument: (key) => args[key] }, {
        success: (value) => resolve({ value }),
        error: (code) => resolve({ code }),
        notImplemented: () => resolve({ unsupported: true }),
      });
    });
  }
  return {
    plugin, call, state, messages,
    emit: (action) => listeners.get(contract.DESKTOP_ACTION_EVENT)?.(action),
    petToggleCount: () => petToggleCount,
  };
}

test('只转发窗口操作，桌面宠物动作由原生浮窗处理', async () => {
  const { plugin, call, emit, state, messages, petToggleCount } = pluginFixture();
  await call('setToolbarState', {
    namespace: '工作区',
    toolOpen: true,
    petTitle: '当前会话',
    petUnreadCount: 2,
    token: 'not forwarded',
  });
  assert.equal(state.get(contract.DESKTOP_NAMESPACE_KEY), '工作区');
  assert.equal(state.get(contract.DESKTOP_TOOL_OPEN_KEY), true);
  assert.equal(state.get(contract.DESKTOP_CAN_GO_BACK_KEY), false);
  assert.equal(state.get(contract.DESKTOP_CAN_GO_FORWARD_KEY), false);
  assert.equal(state.get(contract.DESKTOP_APP_UPDATE_KEY), false);
  assert.equal(state.get(contract.DESKTOP_PET_TITLE_KEY), '当前会话');
  assert.equal(state.get(contract.DESKTOP_PET_UNREAD_COUNT_KEY), 2);
  assert.equal(state.get(contract.DESKTOP_USER_INITIALS_KEY), 'rC');
  assert.equal(state.size, 10);
  for (const method of [
    'back',
    'forward',
    'refresh',
    'gateway',
    'install',
    'appUpdate',
    'settings',
    'logout',
    'pet',
    'shell',
  ]) emit(method);
  assert.deepEqual(messages, [
    ['back', null],
    ['forward', null],
    ['refresh', null],
    ['gateway', null],
    ['install', null],
    ['appUpdate', null],
    ['settings', null],
    ['logout', null],
  ]);
  assert.equal(petToggleCount(), 1);
  assert.deepEqual(await call('install'), { unsupported: true });
  assert.deepEqual(await call('pickInstallPackage'), { unsupported: true });
  plugin.onDetachedFromAbility();
  emit('install');
  assert.equal(messages.length, 8);
  assert.equal(state.get(contract.DESKTOP_NAMESPACE_KEY), '');
});
